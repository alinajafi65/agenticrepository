import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Headphones,
  Loader2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Send,
  Sparkles,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import {
  ACTIVITY_TYPE_META,
  type Assignment,
  type FeedbackDraft,
  type Submission,
} from '../types';
import {
  generateSlaDiagnosticDraft,
  getOrCreateNeuralAudioUrl,
  lookupContextualWordDefinition,
  runAgenticPedagogyPipeline,
  stripLeakedTeacherPrompt,
  type AdaptiveMicroDrill,
  type NarratorVoiceName,
} from '../utils/agenticEngine';
import { evaluateRemediationFallback } from '../utils/cohort';
import { resolveStoryIllustration } from '../utils/storyMedia';

interface ListeningWorkspaceProps {
  assignment: Assignment;
  studentId: string;
  studentName: string;
  existingSubmission?: Submission;
  onBack: () => void;
  onSubmitAnswers: (submission: Submission) => Promise<void> | void;
  onSaveFeedbackDraft?: (draft: FeedbackDraft) => Promise<void> | void;
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  setPlaybackRate: (rate: number) => void;
  destroy: () => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        element: HTMLElement | string,
        options: {
          videoId: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (event: { target: YTPlayerInstance }) => void;
            onStateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
          };
        }
      ) => YTPlayerInstance;
      PlayerState?: {
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

type ResolvedVideoMedia =
  | {
      kind: 'youtube';
      videoId: string;
      externalUrl: string;
      providerLabel: string;
      parsedStart?: number;
      parsedEnd?: number;
    }
  | {
      kind: 'ted_embed';
      embedUrl: string;
      externalUrl: string;
      providerLabel: string;
    };

function resolveVideoMedia(assignment: Assignment): ResolvedVideoMedia | null {
  const rawUrl = (assignment.audioUrl ?? '').trim();

  if (assignment.videoId && assignment.videoId.trim()) {
    const cleanId = assignment.videoId.trim();
    return {
      kind: 'youtube',
      videoId: cleanId,
      externalUrl: rawUrl.startsWith('http')
        ? rawUrl
        : `https://www.youtube.com/watch?v=${cleanId}`,
      providerLabel: assignment.attribution || 'TED / TED-Ed Video',
    };
  }

  if (!rawUrl) return null;

  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();

    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtu.be' ||
      host === 'youtube-nocookie.com'
    ) {
      const videoId =
        host === 'youtu.be'
          ? parsed.pathname.split('/').filter(Boolean)[0] ?? ''
          : parsed.pathname.startsWith('/embed/') || parsed.pathname.startsWith('/shorts/')
            ? parsed.pathname.split('/')[2] ?? ''
            : parsed.searchParams.get('v') ?? '';
      if (!videoId) return null;

      const parsedStart = Number(parsed.searchParams.get('start') || parsed.searchParams.get('t') || 0);
      const parsedEnd = Number(parsed.searchParams.get('end') || 0);
      return {
        kind: 'youtube',
        videoId,
        externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
        providerLabel: assignment.attribution || 'TED-Ed / YouTube Video',
        parsedStart: Number.isFinite(parsedStart) && parsedStart > 0 ? parsedStart : undefined,
        parsedEnd: Number.isFinite(parsedEnd) && parsedEnd > 0 ? parsedEnd : undefined,
      };
    }

    if (host === 'ted.com' || host === 'embed.ted.com') {
      const match = parsed.pathname.replace(/\/+$/, '').match(/^\/talks\/([^/?#]+)/);
      if (!match) return null;
      const slug = match[1];
      return {
        kind: 'ted_embed',
        embedUrl: `https://embed.ted.com/talks/${slug}`,
        externalUrl: `https://www.ted.com/talks/${slug}`,
        providerLabel: assignment.attribution || 'TED Talk Video',
      };
    }
  } catch {
    return null;
  }

  return null;
}

function getBestNaturalBrowserVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const en = voices.filter((v) => /^en(-|_)/i.test(v.lang));
  const pool = en.length ? en : voices;
  const score = (v: SpeechSynthesisVoice) => {
    const n = v.name.toLowerCase();
    let s = 0;
    if (n.includes('natural')) s += 100;
    if (n.includes('online')) s += 60;
    if (n.includes('neural') || n.includes('premium') || n.includes('enhanced')) s += 70;
    if (
      ['ava', 'andrew', 'jenny', 'aria', 'sonia', 'brian', 'emma', 'samantha', 'daniel'].some((x) =>
        n.includes(x)
      )
    ) {
      s += 45;
    }
    if (n.includes('google uk english') || n.includes('google us english')) s += 30;
    if (n.includes('espeak') || n.includes('david') || n.includes('zira')) s -= 80;
    return s;
  };
  return [...pool].sort((a, b) => score(b) - score(a))[0] ?? null;
}

function safeStoryIllustration(assignment: Assignment): string {
  try {
    return resolveStoryIllustration(assignment) || '';
  } catch {
    return '';
  }
}

export function ListeningWorkspace({
  assignment: initialAssignment,
  studentId,
  studentName,
  existingSubmission,
  onBack,
  onSubmitAnswers,
  onSaveFeedbackDraft,
}: ListeningWorkspaceProps) {
  const [assignmentOverride, setAssignmentOverride] = useState<Assignment | null>(null);
  const assignment = assignmentOverride ?? initialAssignment;
  const videoMedia = useMemo(() => resolveVideoMedia(assignment), [assignment]);
  const [useAudioFallback, setUseAudioFallback] = useState<boolean>(false);

  const isVideoMode = Boolean(videoMedia) && !useAudioFallback;
  const isYouTubePlayer = videoMedia?.kind === 'youtube' && !useAudioFallback;

  const clipStart = Math.max(
    0,
    assignment.startSeconds ?? (videoMedia?.kind === 'youtube' ? videoMedia.parsedStart ?? 0 : 0)
  );
  const rawEnd =
    assignment.endSeconds ?? (videoMedia?.kind === 'youtube' ? videoMedia.parsedEnd : undefined);
  const clipEnd = rawEnd && rawEnd > clipStart ? rawEnd : undefined;

  const preListening = assignment.preListening;
  const hasPreListening = Boolean(preListening) && preListening?.enabled !== false;
  const canViewTranscript =
    assignment.transcriptPolicy !== 'teacher_only' ||
    Boolean(existingSubmission?.transcriptHintAllowed);

  const [stage, setStage] = useState<'pre' | 'listen' | 'post'>(
    hasPreListening ? 'pre' : 'listen'
  );
  const [preNotes, setPreNotes] = useState<string>(
    existingSubmission?.answers.preNotes ?? ''
  );
  const [showTranscript, setShowTranscript] = useState<boolean>(canViewTranscript);

  // YouTube IFrame Player state (for TED / TED-Ed Talks)
  const ytContainerRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const [ytReady, setYtReady] = useState<boolean>(false);

  // Audio playback, sentence jump, & A–B Loop state
  const htmlAudioRef = useRef<HTMLAudioElement | null>(null);
  const stopFlagRef = useRef<boolean>(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [narratorVoice, setNarratorVoice] = useState<NarratorVoiceName>(
    (assignment.narratorVoice as NarratorVoiceName) || 'Aoede'
  );
  const [audioSourceLabel, setAudioSourceLabel] = useState<string>('');
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(
    existingSubmission?.playbackSpeedUsed ?? 1.0
  );
  const [fullReplayCount, setFullReplayCount] = useState<number>(
    existingSubmission?.fullReplayCount ?? existingSubmission?.replayCount ?? 0
  );
  const [sentenceLoopCount, setSentenceLoopCount] = useState<number>(
    existingSubmission?.sentenceLoopCount ?? 0
  );
  const [pauseResumeCount, setPauseResumeCount] = useState<number>(
    existingSubmission?.pauseResumeCount ?? 0
  );
  const [activeSentenceIdx, setActiveSentenceIdx] = useState<number>(0);
  const [loopSentenceIdx, setLoopSentenceIdx] = useState<number | null>(null);
  const [secondsListened, setSecondsListened] = useState<number>(
    (existingSubmission?.minutesListened ?? 0) * 60
  );

  // Click-to-define micro-scaffold popover state
  const [selectedGloss, setSelectedGloss] = useState<{
    word: string;
    pos: string;
    definition: string;
    example: string;
  } | null>(null);
  const [loadingGloss, setLoadingGloss] = useState<boolean>(false);

  // Post-listening student responses
  const [compAnswers, setCompAnswers] = useState<Record<string, string>>(
    existingSubmission?.answers.comprehension ?? {}
  );
  const [clozeAnswers, setClozeAnswers] = useState<Record<string, string>>(
    existingSubmission?.answers.cloze ?? {}
  );
  const [gistAnswer, setGistAnswer] = useState<string>(
    existingSubmission?.answers.gist ?? ''
  );
  const [mainIdeaAnswer, setMainIdeaAnswer] = useState<string>(
    existingSubmission?.answers.mainIdea ?? ''
  );
  const [reflectionAnswer, setReflectionAnswer] = useState<string>(
    existingSubmission?.answers.reflection ?? ''
  );
  const [customAnswers, setCustomAnswers] = useState<Record<string, string>>(
    existingSubmission?.answers.custom ?? {}
  );
  const [submittedNotice, setSubmittedNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [diagnosing, setDiagnosing] = useState(false);
  const [microDrill, setMicroDrill] = useState<AdaptiveMicroDrill | null>(null);
  const [quickCheckAnswer, setQuickCheckAnswer] = useState('');
  const [quickCheckPassed, setQuickCheckPassed] = useState<boolean | null>(null);
  const [quickCheckFeedback, setQuickCheckFeedback] = useState<string>('');
  const [checkingQuickCheck, setCheckingQuickCheck] = useState(false);
  const microDrillRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (microDrill) {
      microDrillRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [microDrill]);

  const transcriptSentences = useMemo(() => {
    const raw = (assignment.excerptText ?? '').trim();
    if (!raw) return [];
    const parts = raw.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [raw];
    return parts.map((s) => s.trim()).filter(Boolean);
  }, [assignment.excerptText]);

  const sentenceCharWeights = useMemo(() => {
    const total = Math.max(
      1,
      transcriptSentences.reduce((acc, s) => acc + s.length, 0)
    );
    let cursor = 0;
    return transcriptSentences.map((s) => {
      const startRatio = cursor / total;
      cursor += s.length;
      const endRatio = cursor / total;
      return { startRatio, endRatio };
    });
  }, [transcriptSentences]);

  const headerIllustration = useMemo(() => safeStoryIllustration(assignment), [assignment]);

  useEffect(() => {
    setUseAudioFallback(false);
    setShowTranscript(canViewTranscript);
    setAssignmentOverride(null);
  }, [canViewTranscript, initialAssignment.id]);

  // Initialize YouTube IFrame API player when in Stage 2 of a YouTube/TED-Ed lesson
  useEffect(() => {
    if (!isYouTubePlayer || videoMedia?.kind !== 'youtube' || stage !== 'listen') {
      return;
    }

    let cancelled = false;
    setYtReady(false);

    const mountPlayer = () => {
      if (cancelled || !ytContainerRef.current || !window.YT?.Player) return;
      try {
        ytPlayerRef.current?.destroy();
      } catch {
        // ignore cleanup error
      }
      ytPlayerRef.current = new window.YT.Player(ytContainerRef.current, {
        videoId: videoMedia.videoId,
        playerVars: {
          rel: 0,
          modestbranding: 1,
          cc_load_policy: 1,
          start: clipStart,
          ...(clipEnd ? { end: clipEnd } : {}),
        },
        events: {
          onReady: (ev) => {
            if (cancelled) return;
            setYtReady(true);
            try {
              ev.target.setPlaybackRate(playbackSpeed);
            } catch {
              // ignore unsupported rate
            }
          },
          onStateChange: (ev) => {
            if (cancelled) return;
            const playingCode = window.YT?.PlayerState?.PLAYING ?? 1;
            const endedCode = window.YT?.PlayerState?.ENDED ?? 0;
            if (ev.data === playingCode) {
              setIsPlaying(true);
            } else {
              setIsPlaying(false);
              if (ev.data === endedCode) {
                setFullReplayCount((c) => Math.max(1, c));
              }
            }
          },
        },
      });
    };

    if (window.YT?.Player) {
      mountPlayer();
    } else {
      const existingScript = document.querySelector(
        'script[src="https://www.youtube.com/iframe_api"]'
      );
      if (!existingScript) {
        const tag = document.createElement('script');
        tag.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(tag);
      }
      const prevReady = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        prevReady?.();
        mountPlayer();
      };
    }

    return () => {
      cancelled = true;
      setIsPlaying(false);
      try {
        ytPlayerRef.current?.destroy();
        ytPlayerRef.current = null;
      } catch {
        // ignore
      }
    };
  }, [isYouTubePlayer, videoMedia, stage, clipStart, clipEnd]);

  useEffect(() => {
    if (!isPlaying) return;
    const interval = window.setInterval(() => {
      setSecondsListened((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isPlaying]);

  useEffect(() => {
    return () => stopAllAudio();
  }, [assignment.id]);

  function stopAllAudio() {
    stopFlagRef.current = true;
    if (ytPlayerRef.current && ytReady) {
      try {
        ytPlayerRef.current.pauseVideo();
      } catch {
        // ignore
      }
    }
    if (htmlAudioRef.current) {
      htmlAudioRef.current.pause();
      htmlAudioRef.current.src = '';
      htmlAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsPlaying(false);
    setAudioSourceLabel('');
  }

  async function startNaturalPlayback(
    startSentenceIndex = 0,
    singleSentenceLoop: number | null = loopSentenceIdx,
    playReason: 'full' | 'resume' | 'loop' | 'jump' = 'full'
  ) {
    stopAllAudio();
    stopFlagRef.current = false;
    setIsPlaying(true);

    if (playReason === 'full') {
      setFullReplayCount((c) => c + 1);
    } else if (playReason === 'resume') {
      setPauseResumeCount((c) => c + 1);
    } else if (playReason === 'loop') {
      setSentenceLoopCount((c) => c + 1);
    }

    setAudioSourceLabel('Loading studio narration…');

    const tryHtmlAudio = (src: string, label: string): Promise<boolean> =>
      new Promise((resolve) => {
        if (stopFlagRef.current) return resolve(false);
        const audio = new Audio(src);
        audio.playbackRate = playbackSpeed;
        htmlAudioRef.current = audio;

        audio.onloadedmetadata = () => {
          if (audio.duration > 0 && startSentenceIndex > 0) {
            const weight = sentenceCharWeights[startSentenceIndex];
            if (weight) audio.currentTime = weight.startRatio * audio.duration;
          }
        };

        audio.ontimeupdate = () => {
          if (!audio.duration || Number.isNaN(audio.duration)) return;
          const ratio = audio.currentTime / audio.duration;

          if (singleSentenceLoop !== null && sentenceCharWeights[singleSentenceLoop]) {
            const { startRatio, endRatio } = sentenceCharWeights[singleSentenceLoop];
            setActiveSentenceIdx(singleSentenceLoop);
            if (ratio >= endRatio) {
              audio.currentTime = startRatio * audio.duration;
              setSentenceLoopCount((c) => c + 1);
            }
            return;
          }

          const idx = Math.min(
            transcriptSentences.length - 1,
            Math.max(
              0,
              sentenceCharWeights.findIndex((w) => ratio >= w.startRatio && ratio <= w.endRatio)
            )
          );
          setActiveSentenceIdx(idx >= 0 ? idx : 0);
        };

        audio.onended = () => {
          if (!stopFlagRef.current) {
            setIsPlaying(false);
            setActiveSentenceIdx(0);
            setAudioSourceLabel('');
          }
        };

        audio
          .play()
          .then(() => {
            setAudioSourceLabel(label);
            resolve(true);
          })
          .catch(() => resolve(false));
      });

    // Only stream assignment.audioUrl directly when it is NOT a TED/YouTube webpage URL
    if (!videoMedia && assignment.audioUrl && assignment.audioUrl.trim().startsWith('http')) {
      const ok = await tryHtmlAudio(assignment.audioUrl.trim(), 'Studio Narrator (Stream)');
      if (ok) return;
    }

    const neuralUrl = await getOrCreateNeuralAudioUrl(
      assignment.excerptText,
      narratorVoice,
      assignment.cefrLevel
    );
    if (neuralUrl && !stopFlagRef.current) {
      const ok = await tryHtmlAudio(neuralUrl, `Neural Studio Voice (${narratorVoice})`);
      if (ok) return;
    }

    if (!stopFlagRef.current && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const speakSentence = (idx: number) => {
        if (stopFlagRef.current) return;
        if (singleSentenceLoop !== null && idx !== singleSentenceLoop) {
          idx = singleSentenceLoop;
        }
        if (idx >= transcriptSentences.length) {
          setIsPlaying(false);
          setActiveSentenceIdx(0);
          setAudioSourceLabel('');
          return;
        }

        setActiveSentenceIdx(idx);
        const utter = new SpeechSynthesisUtterance(transcriptSentences[idx]);
        const best = getBestNaturalBrowserVoice();
        if (best) {
          utter.voice = best;
          setAudioSourceLabel(
            `Natural Voice (${best.name.replace(/Microsoft |Google /g, '')})`
          );
        } else {
          setAudioSourceLabel('Browser Voice');
        }
        utter.lang = 'en-US';
        utter.rate = Math.max(0.75, Math.min(1.4, playbackSpeed * 0.96));
        utter.pitch = 1.02;

        utter.onend = () => {
          if (stopFlagRef.current) return;
          if (singleSentenceLoop !== null) {
            setSentenceLoopCount((c) => c + 1);
            window.setTimeout(() => speakSentence(singleSentenceLoop), 320);
          } else {
            window.setTimeout(() => speakSentence(idx + 1), 220);
          }
        };
        utter.onerror = () => {
          if (!stopFlagRef.current) {
            setIsPlaying(false);
            setAudioSourceLabel('');
          }
        };

        window.speechSynthesis.speak(utter);
      };

      speakSentence(singleSentenceLoop !== null ? singleSentenceLoop : startSentenceIndex);
    } else if (!stopFlagRef.current) {
      setIsPlaying(false);
      setAudioSourceLabel('Audio unavailable in this browser');
    }
  }

  function handleTogglePlay() {
    if (isYouTubePlayer && ytPlayerRef.current && ytReady) {
      if (isPlaying) {
        ytPlayerRef.current.pauseVideo();
      } else {
        setPauseResumeCount((c) => c + 1);
        ytPlayerRef.current.playVideo();
      }
      return;
    }

    if (isPlaying) {
      stopAllAudio();
    } else {
      const reason =
        loopSentenceIdx !== null ? 'loop' : activeSentenceIdx === 0 ? 'full' : 'resume';
      startNaturalPlayback(activeSentenceIdx, loopSentenceIdx, reason);
    }
  }

  function handleReplayFromStart() {
    if (isYouTubePlayer && ytPlayerRef.current && ytReady) {
      setFullReplayCount((c) => c + 1);
      ytPlayerRef.current.seekTo(clipStart, true);
      ytPlayerRef.current.playVideo();
      return;
    }

    setLoopSentenceIdx(null);
    setActiveSentenceIdx(0);
    startNaturalPlayback(0, null, 'full');
  }

  function handleRewindTenSeconds() {
    if (!isYouTubePlayer || !ytPlayerRef.current || !ytReady) return;
    try {
      const cur = ytPlayerRef.current.getCurrentTime();
      const target = Math.max(clipStart, cur - 10);
      setSentenceLoopCount((c) => c + 1);
      ytPlayerRef.current.seekTo(target, true);
      ytPlayerRef.current.playVideo();
    } catch {
      // ignore
    }
  }

  function handleJumpToSentence(idx: number) {
    setActiveSentenceIdx(idx);
    startNaturalPlayback(idx, loopSentenceIdx, loopSentenceIdx !== null ? 'loop' : 'jump');
  }

  function handleToggleSentenceLoop(idx: number) {
    if (loopSentenceIdx === idx) {
      setLoopSentenceIdx(null);
      if (isPlaying) startNaturalPlayback(idx, null, 'jump');
    } else {
      setLoopSentenceIdx(idx);
      setActiveSentenceIdx(idx);
      startNaturalPlayback(idx, idx, 'loop');
    }
  }

  async function handleWordClick(rawToken: string, sentence: string) {
    const clean = rawToken.replace(/^[^a-zA-Z'-]+|[^a-zA-Z'-]+$/g, '').trim();
    if (!clean || clean.length < 2) return;
    setLoadingGloss(true);
    try {
      const gloss = await lookupContextualWordDefinition({
        word: clean,
        sentence,
        cefrLevel: assignment.cefrLevel,
      });
      setSelectedGloss({
        word: gloss.word,
        pos: gloss.partOfSpeech,
        definition: gloss.definition,
        example: gloss.example,
      });
    } finally {
      setLoadingGloss(false);
    }
  }

  function handleSpeedChange(nextSpeed: number) {
    setPlaybackSpeed(nextSpeed);
    if (isYouTubePlayer && ytPlayerRef.current && ytReady) {
      try {
        ytPlayerRef.current.setPlaybackRate(nextSpeed);
      } catch {
        // ignore
      }
    }
    if (htmlAudioRef.current) {
      htmlAudioRef.current.playbackRate = nextSpeed;
    }
  }

  function getCurrentObjectiveScore(): number | undefined {
    let total = 0;
    let correct = 0;
    for (const activity of assignment.activities ?? []) {
      for (const item of activity.clozeItems ?? []) {
        total += 1;
        const answer = (clozeAnswers[item.id] ?? '').trim().toLowerCase().replace(/[.!?]+$/, '');
        if (answer && answer === item.answer.trim().toLowerCase().replace(/[.!?]+$/, '')) {
          correct += 1;
        }
      }
      for (const question of activity.questions ?? []) {
        if (question.format !== 'multiple_choice' || !question.correctAnswer) continue;
        total += 1;
        if ((compAnswers[question.id] ?? '').trim() === question.correctAnswer.trim()) correct += 1;
      }
    }
    return total > 0 ? Math.round((correct / total) * 100) : undefined;
  }

  async function runLearnerDiagnosis(scorePercent?: number, steering?: string) {
    setDiagnosing(true);
    try {
      const responses: Record<string, string> = {
        ...compAnswers,
        ...clozeAnswers,
        gist: gistAnswer,
        mainIdea: mainIdeaAnswer,
        reflection: reflectionAnswer,
        ...(preNotes ? { preNotes } : {}),
        ...customAnswers,
      };
      const result = await runAgenticPedagogyPipeline({
        text: assignment.excerptText,
        title: assignment.title,
        author: assignment.author,
        cefrLevel: assignment.cefrLevel,
        mode: assignment.mode,
        topic: assignment.topic,
        responses,
        activities: assignment.activities,
        scorePercent:
          scorePercent ??
          (existingSubmission?.autoScore !== undefined && existingSubmission.autoScore >= 0
            ? existingSubmission.autoScore
            : getCurrentObjectiveScore()),
        replayCount: fullReplayCount,
        steeringDirectives: steering,
      });
      setMicroDrill(result.diagnostic);
      setQuickCheckAnswer('');
      setQuickCheckPassed(null);
      setSubmittedNotice(
        `Agent diagnosis complete: ${result.diagnostic.category}. Review the micro-drill below.`
      );
    } finally {
      setDiagnosing(false);
    }
  }

  async function playDrillPhrase(phrase: string) {
    stopAllAudio();
    const neuralUrl = await getOrCreateNeuralAudioUrl(
      phrase,
      narratorVoice,
      microDrill?.recommendedCefr ?? assignment.cefrLevel
    );
    if (neuralUrl) {
      const audio = new Audio(neuralUrl);
      htmlAudioRef.current = audio;
      audio.onended = () => setIsPlaying(false);
      audio.onerror = () => setIsPlaying(false);
      try {
        await audio.play();
        setAudioSourceLabel(`Remediation chunk · ${narratorVoice}`);
        setIsPlaying(true);
        return;
      } catch {
        htmlAudioRef.current = null;
      }
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const utterance = new SpeechSynthesisUtterance(phrase);
      utterance.lang = 'en-US';
      utterance.rate = Math.max(0.75, Math.min(1.2, playbackSpeed));
      utterance.onend = () => setIsPlaying(false);
      setIsPlaying(true);
      setAudioSourceLabel('Remediation chunk · Browser Voice');
      window.speechSynthesis.speak(utterance);
    }
  }

  async function applyAgentNextStep() {
    if (!microDrill) return;
    setDiagnosing(true);
    try {
      const nextLevel = assignment.cefrLevel === 'A1' ? 'A1' : microDrill.recommendedCefr;
      const result = await runAgenticPedagogyPipeline({
        text: assignment.excerptText,
        title: assignment.title,
        author: assignment.author,
        cefrLevel: nextLevel,
        mode: assignment.mode,
        topic: assignment.topic,
      });
      setAssignmentOverride({
        ...assignment,
        cefrLevel: nextLevel,
        audioUrl: '',
        sourceType: 'custom',
        sourceLabel: `Agent-adapted passage · CEFR ${nextLevel}`,
        videoId: undefined,
        startSeconds: undefined,
        endSeconds: undefined,
        attribution: undefined,
        excerptText: result.calibratedText,
        preListening: result.lesson.preListening,
        whileListeningChecks: result.whileListeningChecks,
        activities: result.lesson.activities,
        activityTypes: result.lesson.recommendedActivityTypes,
        updatedAt: new Date().toISOString(),
      });
      setMicroDrill(null);
      setQuickCheckAnswer('');
      setQuickCheckPassed(null);
      setStage('listen');
      setSubmittedNotice(`Passage adapted to CEFR ${nextLevel} (${microDrill.recommendedDirection}).`);
    } finally {
      setDiagnosing(false);
    }
  }

  async function checkMicroDrillAnswer() {
    if (!microDrill) return;
    const answer = quickCheckAnswer.trim();
    if (!answer) {
      setQuickCheckPassed(false);
      setQuickCheckFeedback('Write a short listening cue you will use before checking.');
      return;
    }
    setCheckingQuickCheck(true);
    try {
      const resp = await fetch('/api/gemini/check-remediation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: microDrill.quickCheck.prompt,
          expectedAnswer: microDrill.quickCheck.expectedAnswer,
          scaffoldingHint: microDrill.scaffoldingHint,
          studentAnswer: answer,
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          fallback?: boolean;
          passed?: boolean;
          feedback?: string;
        };
        if (!data.fallback && typeof data.passed === 'boolean') {
          setQuickCheckPassed(data.passed);
          setQuickCheckFeedback(
            data.feedback?.trim() ||
              (data.passed
                ? 'Good work — you identified a useful listening cue.'
                : `Try again. Hint: ${microDrill.scaffoldingHint}`)
          );
          return;
        }
      }
      const fallback = evaluateRemediationFallback(
        answer,
        microDrill.scaffoldingHint,
        microDrill.quickCheck.expectedAnswer
      );
      setQuickCheckPassed(fallback.passed);
      setQuickCheckFeedback(fallback.feedback);
    } catch {
      const fallback = evaluateRemediationFallback(
        answer,
        microDrill.scaffoldingHint,
        microDrill.quickCheck.expectedAnswer
      );
      setQuickCheckPassed(fallback.passed);
      setQuickCheckFeedback(fallback.feedback);
    } finally {
      setCheckingQuickCheck(false);
    }
  }

  async function handleFinishAndSubmit() {
    stopAllAudio();
    setSubmitting(true);
    setSubmittedNotice(null);
    try {
      let totalObjective = 0;
      let correctObjective = 0;

      for (const act of assignment.activities ?? []) {
        if (act.clozeItems) {
          for (const item of act.clozeItems) {
            totalObjective += 1;
            const given = (clozeAnswers[item.id] ?? '').trim().toLowerCase();
            if (given && given === item.answer.trim().toLowerCase()) {
              correctObjective += 1;
            }
          }
        }
        if (act.questions) {
          for (const q of act.questions) {
            if (q.format === 'multiple_choice' && q.correctAnswer) {
              totalObjective += 1;
              if ((compAnswers[q.id] ?? '').trim() === q.correctAnswer.trim()) {
                correctObjective += 1;
              }
            }
          }
        }
      }

      const effectiveFullReplays = Math.max(1, fullReplayCount);
      const now = new Date().toISOString();
      const submission: Submission = {
        id: existingSubmission?.id ?? `sub_${assignment.id}_${studentId}`,
        assignmentId: assignment.id,
        teacherId: assignment.teacherId,
        studentId,
        studentName,
        mode: assignment.mode,
        preListeningCompleted: true,
        replayCount: effectiveFullReplays,
        fullReplayCount: effectiveFullReplays,
        sentenceLoopCount,
        pauseResumeCount,
        playbackSpeedUsed: playbackSpeed,
        minutesListened: Math.max(1, Math.round(secondsListened / 60)),
        answers: {
          preNotes: preNotes.trim(),
          comprehension: compAnswers,
          cloze: clozeAnswers,
          gist: gistAnswer,
          mainIdea: mainIdeaAnswer,
          reflection: reflectionAnswer,
          custom: customAnswers,
        },
        autoScore:
          totalObjective > 0 ? Math.round((correctObjective / totalObjective) * 100) : -1,
        status: existingSubmission?.status === 'feedback_ready' ? 'feedback_ready' : 'completed',
        transcriptHintAllowed: existingSubmission?.transcriptHintAllowed,
        submittedAt: existingSubmission?.submittedAt ?? now,
        updatedAt: now,
      };

      setMicroDrill(null);
      setQuickCheckAnswer('');
      setQuickCheckPassed(null);
      await runLearnerDiagnosis(submission.autoScore >= 0 ? submission.autoScore : undefined);
      await onSubmitAnswers(submission);

      const diagnosticDraft = await generateSlaDiagnosticDraft({
        assignment: {
          title: assignment.title,
          cefrLevel: assignment.cefrLevel,
          mode: assignment.mode,
          topic: assignment.topic,
          activities: assignment.activities,
        },
        student: { displayName: studentName, cefrLevel: assignment.cefrLevel },
        responses: {
          ...compAnswers,
          ...clozeAnswers,
          gist: gistAnswer,
          mainIdea: mainIdeaAnswer,
          reflection: reflectionAnswer,
          ...customAnswers,
        },
        scorePercent: submission.autoScore >= 0 ? submission.autoScore : undefined,
        replayCount: submission.replayCount,
        transcriptUsed: showTranscript,
      });
      if (onSaveFeedbackDraft) {
        const now = new Date().toISOString();
        await onSaveFeedbackDraft({
          submissionId: submission.id,
          assignmentId: assignment.id,
          teacherId: assignment.teacherId,
          studentId,
          draftFeedback: diagnosticDraft.summary,
          strengths: diagnosticDraft.strengths,
          growthAreas: diagnosticDraft.areasForGrowth,
          recommendTranscriptHint: false,
          transcriptHintReason: '',
          nextStepRecommendation: {
            title: assignment.title,
            author: assignment.author,
            cefrLevel: diagnosticDraft.recommendedCefr,
            mode: assignment.mode,
            topic: assignment.topic,
            rationale: diagnosticDraft.nextSteps.join(' '),
          },
          status: 'pending_review',
          createdAt: now,
          updatedAt: now,
        });
      }
      setSubmittedNotice('Responses submitted for teacher review.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E3E6EC] pb-5">
        <button
          type="button"
          onClick={() => {
            stopAllAudio();
            onBack();
          }}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#525B6B] hover:text-[#141923] cursor-pointer"
        >
          <ArrowLeft aria-hidden="true" className="w-4 h-4" />
          Back to My Lessons
        </button>

        <div className="inline-flex p-1 rounded-xl bg-white border border-[#E3E6EC] gap-1">
          {hasPreListening && (
            <button
              type="button"
              onClick={() => setStage('pre')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                stage === 'pre' ? 'bg-[#244372] text-white' : 'text-[#525B6B]'
              }`}
            >
              1. Pre-Listening
            </button>
          )}
          <button
            type="button"
            onClick={() => setStage('listen')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              stage === 'listen' ? 'bg-[#244372] text-white' : 'text-[#525B6B]'
            }`}
          >
            {hasPreListening
              ? isVideoMode
                ? '2. TED Video & Study Notes'
                : '2. Audio & Live Transcript'
              : isVideoMode
                ? '1. TED Video & Study Notes'
                : '1. Audio & Live Transcript'}
          </button>
          <button
            type="button"
            onClick={() => setStage('post')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              stage === 'post' ? 'bg-[#244372] text-white' : 'text-[#525B6B]'
            }`}
          >
            {hasPreListening ? '3. Post-Listening Tasks' : '2. Post-Listening Tasks'}
          </button>
        </div>
      </div>

      {/* Lesson Header Card */}
      <div className="bg-white border border-[#E3E6EC] rounded-xl p-6 flex flex-col sm:flex-row gap-5 items-center">
        {headerIllustration ? (
          <img
            src={headerIllustration}
            alt={`Scene for ${assignment.title}`}
            className="w-full sm:w-44 aspect-video object-cover rounded-lg border border-[#E3E6EC]"
          />
        ) : (
          <div className="w-full sm:w-44 aspect-video rounded-lg border border-[#E3E6EC] bg-[#F6F7F9]" />
        )}
        <div className="space-y-1 flex-1">
          <p className="text-xs font-mono text-[#525B6B]">
            {videoMedia ? 'TED VIDEO · ' : ''}CEFR {assignment.cefrLevel} · {assignment.mode} ·{' '}
            {assignment.durationMinutes} min
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#141923]">
            {assignment.title}
          </h1>
          <p className="text-xs text-[#525B6B]">
            {assignment.author} · {assignment.topic}
          </p>
        </div>
      </div>

      {/* STAGE 1: PRE-LISTENING */}
      {stage === 'pre' && hasPreListening && preListening && (
        <div className="bg-white border border-[#E3E6EC] rounded-xl p-6 sm:p-8 space-y-6">
          <div>
            <span className="text-xs font-semibold text-[#244372]">
              {preListening.strategy}
            </span>
            <h2 className="font-display text-2xl font-semibold text-[#141923] mt-1">
              {stripLeakedTeacherPrompt(preListening.title) || 'Pre-Listening Warm-Up'}
            </h2>
          </div>

          <div className="p-4 rounded-xl bg-[#F6F7F9] border border-[#E3E6EC] text-sm text-[#141923] whitespace-pre-line leading-relaxed">
            {stripLeakedTeacherPrompt(preListening.prompt)}
          </div>

          {(preListening.keyVocabulary?.length ?? 0) > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#525B6B]">Key Vocabulary Cues</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(preListening.keyVocabulary ?? []).map((v, idx) => (
                  <div
                    key={`${v.term}-${idx}`}
                    className="p-3 rounded-lg bg-[#EDF2F8]/60 border border-[#C8D6EC] text-xs"
                  >
                    <strong className="text-[#244372] block text-sm">{v.term}</strong>
                    <span className="text-[#141923]">{v.definition}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#525B6B] mb-1.5">
              Your Warm-Up Notes &amp; Predictions (optional)
            </label>
            <textarea
              rows={3}
              value={preNotes}
              onChange={(e) => setPreNotes(e.target.value)}
              placeholder="Jot down your predictions or warm-up responses before listening…"
              className="w-full p-3 rounded-lg border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setStage('listen')}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] cursor-pointer"
            >
              {isVideoMode ? 'Proceed to TED Video' : 'Proceed to Audio & Live Transcript'}
              <ArrowRight aria-hidden="true" className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* STAGE 2: TED VIDEO PLAYER OR AUDIO PLAYER + COMPANION TRANSCRIPT */}
      {stage === 'listen' && (
        <div className="bg-white border border-[#E3E6EC] rounded-xl p-6 sm:p-8 space-y-6">
          {assignment.whileListeningChecks && assignment.whileListeningChecks.length > 0 && (
            <div className="p-4 rounded-xl bg-[#EDF2F8]/70 border border-[#C8D6EC] space-y-2">
              <span className="text-xs font-semibold text-[#244372]">While-Listening Checks</span>
              {assignment.whileListeningChecks.map((check) => (
                <p key={check} className="text-xs text-[#141923]">
                  {check}
                </p>
              ))}
            </div>
          )}

          {videoMedia && (
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E3E6EC]">
              <div className="inline-flex p-1 rounded-lg bg-[#F0F2F5]">
                <button
                  type="button"
                  onClick={() => {
                    stopAllAudio();
                    setUseAudioFallback(false);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    !useAudioFallback ? 'bg-[#244372] text-white' : 'text-[#525B6B]'
                  }`}
                >
                  <Video aria-hidden="true" className="w-3.5 h-3.5" />
                  TED Video Player
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopAllAudio();
                    setUseAudioFallback(true);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    useAudioFallback ? 'bg-[#244372] text-white' : 'text-[#525B6B]'
                  }`}
                >
                  <Headphones aria-hidden="true" className="w-3.5 h-3.5" />
                  Read-Aloud Audio
                </button>
              </div>

              <a
                href={videoMedia.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#244372] bg-[#EDF2F8] border border-[#CBD1DC] rounded-lg hover:bg-[#DFE8F4]"
              >
                <ExternalLink aria-hidden="true" className="w-3.5 h-3.5" />
                Open on TED / YouTube
              </a>
            </div>
          )}

          {isVideoMode && videoMedia && (
            <div className="space-y-2.5">
              <div className="w-full aspect-video rounded-xl overflow-hidden border border-[#CBD1DC] bg-black">
                {videoMedia.kind === 'youtube' ? (
                  <div ref={ytContainerRef} className="w-full h-full" />
                ) : (
                  <iframe
                    src={videoMedia.embedUrl}
                    title={assignment.title}
                    className="w-full h-full border-0"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                    allowFullScreen
                  />
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#525B6B]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#B91C1C]">
                  <Video aria-hidden="true" className="w-3.5 h-3.5" />
                  {videoMedia.providerLabel}
                </span>
                <span className="font-mono">
                  Assigned Segment: {clipStart}s{clipEnd ? ` – ${clipEnd}s` : ' – Full Talk'}
                </span>
              </div>
              <p className="text-xs text-[#525B6B] bg-[#F6F7F9] border border-[#E3E6EC] rounded-lg px-3.5 py-2.5">
                If the video embed is blocked in your browser, use{' '}
                <a
                  href={videoMedia.externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-[#244372] underline underline-offset-4"
                >
                  Open on TED / YouTube
                </a>{' '}
                or switch to{' '}
                <button
                  type="button"
                  onClick={() => {
                    stopAllAudio();
                    setUseAudioFallback(true);
                  }}
                  className="font-medium text-[#244372] underline underline-offset-4 cursor-pointer"
                >
                  Read-Aloud Audio
                </button>{' '}
                for sentence-by-sentence looping.
              </p>
            </div>
          )}

          {(!isVideoMode || isYouTubePlayer) && (
            <div className="flex flex-wrap items-center justify-between gap-4 p-5 rounded-xl bg-[#F6F7F9] border border-[#E3E6EC]">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] cursor-pointer"
                >
                  {isPlaying ? (
                    <>
                      <Pause aria-hidden="true" className="w-4 h-4" />
                      {isYouTubePlayer ? 'Pause Video' : 'Pause Audio'}
                    </>
                  ) : (
                    <>
                      <Play aria-hidden="true" className="w-4 h-4" />
                      {isYouTubePlayer ? 'Play Video' : 'Play Audio'}
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleReplayFromStart}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-[#141923] bg-white border border-[#CBD1DC] rounded-lg hover:bg-[#EDF2F8] cursor-pointer"
                >
                  <RotateCcw aria-hidden="true" className="w-3.5 h-3.5" />
                  Restart Clip
                </button>

                {isYouTubePlayer && (
                  <button
                    type="button"
                    onClick={handleRewindTenSeconds}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-[#0F766E] bg-white border border-[#B7E1DA] rounded-lg hover:bg-[#EAF5F3] cursor-pointer"
                  >
                    <Repeat aria-hidden="true" className="w-3.5 h-3.5" />
                    Loop Last 10s
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                {!isYouTubePlayer && (!assignment.audioUrl || Boolean(videoMedia)) && (
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#CBD1DC] bg-white">
                    <Headphones aria-hidden="true" className="w-3.5 h-3.5 text-[#244372]" />
                    <select
                      aria-label="Narrator voice"
                      value={narratorVoice}
                      onChange={(e) => {
                        stopAllAudio();
                        setNarratorVoice(e.target.value as NarratorVoiceName);
                      }}
                      className="bg-transparent font-medium text-[#141923] focus:outline-none cursor-pointer"
                    >
                      <option value="Aoede">Aoede (Warm)</option>
                      <option value="Kore">Kore (Clear)</option>
                      <option value="Puck">Puck (Expressive)</option>
                      <option value="Charon">Charon (Deep)</option>
                    </select>
                  </div>
                )}

                <span className="inline-flex items-center gap-1 font-mono text-[#525B6B]">
                  <Volume2 aria-hidden="true" className="w-3.5 h-3.5 text-[#244372]" />
                  Full Replays: <strong>{fullReplayCount}</strong>
                </span>

                {sentenceLoopCount > 0 && (
                  <span className="inline-flex items-center gap-1 font-mono text-[#525B6B]">
                    <Repeat aria-hidden="true" className="w-3.5 h-3.5 text-[#0F766E]" />
                    Micro-Loops: <strong>{sentenceLoopCount}</strong>
                  </span>
                )}

                <div className="inline-flex rounded-lg border border-[#CBD1DC] bg-white overflow-hidden">
                  {[0.75, 1.0, 1.25].map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => handleSpeedChange(spd)}
                      className={`px-2.5 py-1.5 font-mono text-xs cursor-pointer ${
                        playbackSpeed === spd
                          ? 'bg-[#244372] text-white'
                          : 'text-[#525B6B] hover:text-[#141923]'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {audioSourceLabel && (
              <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#EAF5F3] border border-[#B7E1DA] text-xs font-medium text-[#0F766E]">
                <Volume2 aria-hidden="true" className="w-3.5 h-3.5" />
                Playing via: {audioSourceLabel}
              </span>
            )}
            {loopSentenceIdx !== null && !isVideoMode && (
              <button
                type="button"
                onClick={() => setLoopSentenceIdx(null)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FEF3C7] border border-[#F59E0B] text-xs font-semibold text-[#92400E] cursor-pointer"
              >
                <Repeat aria-hidden="true" className="w-3.5 h-3.5" />
                A–B Looping Sentence {loopSentenceIdx + 1} (Click to Exit Loop)
              </button>
            )}
          </div>

          {canViewTranscript ? (
            <div className="rounded-xl border border-[#B7E1DA] bg-[#EAF5F3]/40 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#0F766E]">
                    <FileText aria-hidden="true" className="w-4 h-4" />
                    {isVideoMode
                      ? 'Companion Lecture Overview & Vocabulary Glosses'
                      : 'Interactive Synchronized Transcript'}
                  </span>
                  <p className="text-[11px] text-[#525B6B] mt-0.5">
                    {isVideoMode
                      ? 'Click any word below for an instant contextual definition while watching the talk.'
                      : 'Click any word for an instant contextual definition, or use Play / Loop on any sentence.'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setShowTranscript((prev) => {
                      const next = !prev;
                      if (!next) {
                        setSelectedGloss(null);
                        setLoadingGloss(false);
                      }
                      return next;
                    });
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] underline underline-offset-4 cursor-pointer"
                >
                  {showTranscript ? (
                    <>
                      <EyeOff aria-hidden="true" className="w-3.5 h-3.5" />
                      {isVideoMode ? 'Hide Study Notes' : 'Hide Transcript'}
                    </>
                  ) : (
                    <>
                      <Eye aria-hidden="true" className="w-3.5 h-3.5" />
                      {isVideoMode ? 'Show Study Notes' : 'Show Transcript'}
                    </>
                  )}
                </button>
              </div>

              {(loadingGloss || selectedGloss) && (
                <div className="p-3.5 rounded-xl bg-white border border-[#244372]/30 shadow-xs flex items-start justify-between gap-3">
                  {loadingGloss ? (
                    <span className="inline-flex items-center gap-2 text-xs text-[#525B6B]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#244372]" />
                      Looking up contextual gloss…
                    </span>
                  ) : (
                    selectedGloss && (
                      <div className="space-y-0.5 text-xs">
                        <div className="flex items-center gap-2">
                          <strong className="text-sm text-[#244372]">{selectedGloss.word}</strong>
                          <span className="px-2 py-0.5 rounded bg-[#EDF2F8] font-mono text-[10px] text-[#244372]">
                            {selectedGloss.pos}
                          </span>
                        </div>
                        <p className="text-[#141923] leading-relaxed">
                          {selectedGloss.definition}
                        </p>
                      </div>
                    )
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedGloss(null)}
                    aria-label="Close definition"
                    className="text-[#525B6B] hover:text-[#141923] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {showTranscript && (
                <div className="space-y-2">
                  {transcriptSentences.map((sentence, idx) => {
                    const isCurrent = !isVideoMode && isPlaying && idx === activeSentenceIdx;
                    const isLooping = !isVideoMode && loopSentenceIdx === idx;
                    const tokens = sentence.split(/(\s+)/);

                    return (
                      <div
                        key={`sent-${idx}`}
                        className={`p-3 rounded-lg border text-sm leading-relaxed flex flex-col sm:flex-row sm:items-start justify-between gap-3 transition-colors ${
                          isLooping
                            ? 'bg-[#FEF3C7]/70 border-[#F59E0B]'
                            : isCurrent
                              ? 'bg-white border-[#244372] shadow-xs'
                              : 'bg-white/80 border-[#D5E6E2]'
                        }`}
                      >
                        <div className="flex-1">
                          {tokens.map((tok, tIdx) => {
                            if (/^\s+$/.test(tok)) {
                              return <span key={tIdx}>{tok}</span>;
                            }
                            return (
                              <button
                                key={tIdx}
                                type="button"
                                onClick={() => handleWordClick(tok, sentence)}
                                className="hover:bg-[#EDF2F8] hover:text-[#244372] rounded px-0.5 transition-colors cursor-pointer text-left"
                              >
                                {tok}
                              </button>
                            );
                          })}
                        </div>

                        {!isVideoMode && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleJumpToSentence(idx)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#F6F7F9] border border-[#CBD1DC] text-[11px] font-medium text-[#141923] hover:bg-[#EDF2F8] cursor-pointer"
                            >
                              <Play aria-hidden="true" className="w-3 h-3" />
                              #{idx + 1}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleSentenceLoop(idx)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                                isLooping
                                  ? 'bg-[#F59E0B] border-[#D97706] text-white'
                                  : 'bg-white border-[#CBD1DC] text-[#525B6B] hover:text-[#141923]'
                              }`}
                            >
                              <Repeat aria-hidden="true" className="w-3 h-3" />
                              {isLooping ? 'Looping' : 'Loop'}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-[#E3E6EC] bg-[#F6F7F9] p-4 text-xs text-[#525B6B] flex items-center gap-2">
              <Sparkles aria-hidden="true" className="w-4 h-4 text-[#244372] shrink-0" />
              <span>
                Media-first decoding mode is active. Your teacher can unlock written study notes
                after reviewing your submission if needed.
              </span>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setStage('post')}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] cursor-pointer"
            >
              Proceed to Post-Listening Tasks
              <ArrowRight aria-hidden="true" className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* STAGE 3: POST-LISTENING TASKS */}
      {stage === 'post' && (
        <div className="bg-white border border-[#E3E6EC] rounded-xl p-6 sm:p-8 space-y-6">
          <div className="border-b border-[#E3E6EC] pb-4">
            <h2 className="font-display text-2xl font-semibold text-[#141923]">
              Post-Listening Tasks
            </h2>
            <p className="text-xs text-[#525B6B] mt-1">
              Complete the activities below. Your responses and listening telemetry will be sent to
              your teacher for SLA-informed feedback.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={diagnosing}
              onClick={() => void runLearnerDiagnosis()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#244372] rounded-lg disabled:opacity-50 cursor-pointer"
            >
              {diagnosing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              Diagnose &amp; Adapt
            </button>
            <button
              type="button"
              disabled={diagnosing}
              onClick={() => void runLearnerDiagnosis(undefined, 'Need scaffolding: focus on weak forms and connected speech.')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#244372] bg-[#EDF2F8] border border-[#C8D6EC] rounded-lg disabled:opacity-50 cursor-pointer"
            >
              <Headphones className="w-3.5 h-3.5" />
              Need Scaffolding
            </button>
          </div>

          {(assignment.activities ?? []).map((act) => {
            const meta = ACTIVITY_TYPE_META[act.type];

            return (
              <div
                key={act.id}
                className="p-5 rounded-xl bg-[#F6F7F9] border border-[#E3E6EC] space-y-4"
              >
                <div>
                  <span className="text-[11px] font-mono uppercase text-[#244372]">
                    {meta?.label ?? act.type}
                  </span>
                  <h3 className="font-display text-lg font-semibold text-[#141923]">
                    {stripLeakedTeacherPrompt(act.title) || meta?.label || act.title}
                  </h3>
                  <p className="text-xs text-[#525B6B]">
                    {stripLeakedTeacherPrompt(act.instructions)}
                  </p>
                </div>

                {act.questions?.map((q, qIdx) => (
                  <div
                    key={q.id}
                    className="bg-white border border-[#E3E6EC] rounded-lg p-4 space-y-2.5"
                  >
                    <p className="text-sm font-medium text-[#141923]">
                      {qIdx + 1}. {q.question}
                    </p>
                    {q.format === 'multiple_choice' && q.options?.length ? (
                      <div className="space-y-1.5">
                        {q.options.map((opt) => (
                          <label
                            key={opt}
                            className="flex items-center gap-2 text-xs text-[#141923] cursor-pointer"
                          >
                            <input
                              type="radio"
                              name={q.id}
                              checked={(compAnswers[q.id] ?? '') === opt}
                              onChange={() =>
                                setCompAnswers((prev) => ({ ...prev, [q.id]: opt }))
                              }
                            />
                            <span>{opt}</span>
                          </label>
                        ))}
                      </div>
                    ) : (
                      <input
                        type="text"
                        value={compAnswers[q.id] ?? ''}
                        onChange={(e) =>
                          setCompAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                        }
                        placeholder="Type your answer…"
                        className="w-full h-9 px-3 rounded-lg border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
                      />
                    )}
                  </div>
                ))}

                {act.clozeItems?.map((item, cIdx) => (
                  <div
                    key={item.id}
                    className="bg-white border border-[#E3E6EC] rounded-lg p-4 space-y-2"
                  >
                    <p className="text-sm text-[#141923]">
                      {cIdx + 1}. {item.sentenceWithBlank}
                    </p>
                    {item.hint && (
                      <p className="text-[11px] text-[#525B6B]">Hint: {item.hint}</p>
                    )}
                    <input
                      type="text"
                      value={clozeAnswers[item.id] ?? ''}
                      onChange={(e) =>
                        setClozeAnswers((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      placeholder="Missing word…"
                      className="w-full max-w-sm h-9 px-3 rounded-lg border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
                    />
                  </div>
                ))}

                {act.type === 'gist' && (
                  <textarea
                    rows={3}
                    value={gistAnswer}
                    onChange={(e) => setGistAnswer(e.target.value)}
                    placeholder={
                      stripLeakedTeacherPrompt(act.prompt || '') ||
                      'Summarize the overall mood, tone, or gist…'
                    }
                    className="w-full p-3 rounded-lg bg-white border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
                  />
                )}

                {act.type === 'mainIdea' && (
                  <textarea
                    rows={3}
                    value={mainIdeaAnswer}
                    onChange={(e) => setMainIdeaAnswer(e.target.value)}
                    placeholder={
                      stripLeakedTeacherPrompt(act.prompt || '') ||
                      'State the central argument or turning point…'
                    }
                    className="w-full p-3 rounded-lg bg-white border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
                  />
                )}

                {act.type === 'reflection' && (
                  <textarea
                    rows={4}
                    value={reflectionAnswer}
                    onChange={(e) => setReflectionAnswer(e.target.value)}
                    placeholder={
                      stripLeakedTeacherPrompt(act.prompt || '') ||
                      'Note your impressions, pace, and new vocabulary noticed…'
                    }
                    className="w-full p-3 rounded-lg bg-white border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
                  />
                )}

                {act.type === 'custom' &&
                  !act.questions?.length &&
                  !act.clozeItems?.length && (
                    <textarea
                      rows={3}
                      value={customAnswers[act.id] ?? ''}
                      onChange={(e) =>
                        setCustomAnswers((prev) => ({ ...prev, [act.id]: e.target.value }))
                      }
                      placeholder={
                        stripLeakedTeacherPrompt(act.prompt || '') ||
                        'Write your response for this co-designed task…'
                      }
                      className="w-full p-3 rounded-lg bg-white border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
                    />
                  )}
              </div>
            );
          })}

          {microDrill && (
            <div
              ref={microDrillRef}
              className="p-5 rounded-xl bg-[#EAF5F3]/60 border border-[#B7E1DA] space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="inline-flex px-2.5 py-1 rounded-full bg-white border border-[#B7E1DA] text-[10px] font-semibold text-[#0F766E]">
                    Autonomous Remediation Micro-Drill
                  </span>
                  <h3 className="mt-2 text-sm font-semibold text-[#141923]">
                    Diagnosed: {microDrill.category}
                  </h3>
                  <p className="text-xs text-[#525B6B] mt-1">{microDrill.scaffoldingHint}</p>
                </div>
                <button
                  type="button"
                  disabled={diagnosing}
                  onClick={() => void applyAgentNextStep()}
                  className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-[#0F766E] rounded-lg shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {diagnosing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowRight className="w-3.5 h-3.5" />}
                  Apply Agent Next-Step (Step to {microDrill.recommendedCefr})
                </button>
              </div>
              <div className="space-y-2">
                <p className="text-[11px] font-semibold text-[#0F766E]">Target listening chunks</p>
                {microDrill.targetPhrases.map((phrase, index) => (
                  <div
                    key={`${phrase}_${index}`}
                    className="flex items-center justify-between gap-3 p-3 rounded-lg bg-white border border-[#D5E6E2] text-xs text-[#141923]"
                  >
                    <span>{phrase}</span>
                    <button
                      type="button"
                      onClick={() => void playDrillPhrase(phrase)}
                      aria-label={`Play listening chunk ${index + 1}`}
                      className="inline-flex shrink-0 items-center gap-1 px-2.5 py-1 rounded-md bg-[#EDF2F8] text-[#244372] font-medium cursor-pointer"
                    >
                      <Play aria-hidden="true" className="w-3 h-3" />
                      Play
                    </button>
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                <label className="block text-[11px] font-semibold text-[#0F766E]">
                  Quick remediation check: {microDrill.quickCheck.prompt}
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={quickCheckAnswer}
                    onChange={(event) => {
                      setQuickCheckAnswer(event.target.value);
                      setQuickCheckPassed(null);
                      setQuickCheckFeedback('');
                    }}
                    className="flex-1 h-9 px-3 rounded-lg border border-[#CBD1DC] text-xs"
                    placeholder="Write the listening cue you will use..."
                  />
                  <button
                    type="button"
                    disabled={checkingQuickCheck}
                    onClick={() => void checkMicroDrillAnswer()}
                    className="inline-flex items-center justify-center gap-1.5 px-3 h-9 rounded-lg border border-[#B7E1DA] text-xs font-medium text-[#0F766E] bg-white disabled:opacity-60 cursor-pointer"
                  >
                    {checkingQuickCheck ? (
                      <>
                        <Loader2 aria-hidden="true" className="w-3.5 h-3.5 animate-spin" />
                        Checking…
                      </>
                    ) : (
                      'Check'
                    )}
                  </button>
                </div>
                {quickCheckPassed !== null && (
                  <p className={`text-xs font-medium ${quickCheckPassed ? 'text-[#0F766E]' : 'text-[#92400E]'}`}>
                    {quickCheckFeedback ||
                      (quickCheckPassed
                        ? 'Good work — you identified a useful cue.'
                        : `Try again. Hint: ${microDrill.scaffoldingHint}`)}
                  </p>
                )}
              </div>
            </div>
          )}

          {submittedNotice && (
            <div className="flex items-center gap-2 p-3.5 rounded-lg bg-[#EAF5F3] border border-[#B7E1DA] text-xs font-medium text-[#0F766E]">
              <CheckCircle2 aria-hidden="true" className="w-4 h-4 shrink-0" />
              <span>{submittedNotice}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={() => setStage('listen')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-[#525B6B] bg-white border border-[#CBD1DC] rounded-lg hover:text-[#141923] cursor-pointer"
            >
              <ArrowLeft aria-hidden="true" className="w-4 h-4" />
              {isVideoMode ? 'Back to TED Video' : 'Back to Audio'}
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={handleFinishAndSubmit}
              className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] disabled:opacity-60 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin" />
                  Submitting…
                </>
              ) : (
                <>
                  <Send aria-hidden="true" className="w-4 h-4" />
                  Submit Responses
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export default ListeningWorkspace;