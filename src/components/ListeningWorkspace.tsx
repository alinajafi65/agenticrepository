import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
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
  type ApprovedFeedback,
  type Assignment,
  type BreakdownTag,
  type FeedbackDraft,
  type RubricGrade,
  type Submission,
} from '../types';
import {
  createLocalRemediationDrill,
  generateSlaDiagnosticDraft,
  getOrCreateNeuralAudioUrl,
  lookupContextualWordDefinition,
  runAgenticPedagogyPipeline,
  stripLeakedTeacherPrompt,
  type AdaptiveMicroDrill,
  type NarratorVoiceName,
} from '../utils/agenticEngine';
import {
  gradeOpenResponseFallback,
  gradeRemediationFallback,
} from '../utils/cohort';
import {
  formatBreakdownTag,
  inferBreakdownTags,
  isBreakdownTag,
  scorePreNotes,
  sentenceKeyWords,
} from '../utils/learnerMemory';
import { resolveStoryIllustration } from '../utils/storyMedia';
import {
  buildYouTubeClipShortUrl,
  buildYouTubeThumbnailUrl,
} from '../utils/sourceText';
import { getSubmissionSecondsListened } from '../utils/studioLogic';
import { resolveAnimatedEmbedSource } from '../utils/animatedEmbed';
import { getSlaPhaseMeta } from '../utils/slaTaxonomy';
import { useAgentStatus } from '../context/AgentStatusContext';
import { BookChaptersView } from './BookChaptersView';
import {
  assignmentToBookOption,
  ensurePreListeningPlan,
  getModeAwareActivityLabel,
  isChapterizedBookAssignment,
  maskTargetWordsInChunk,
  resolveAssignmentDurationAndMode,
  sanitizeMcQuestionOptions,
  sanitizeTruncatedExcerpt,
  sanitizeVocabItems,
} from '../utils/studentQa';
import {
  formatResumeBannerLabel,
  loadBookProgress,
} from '../utils/chapterProgress';

interface ListeningWorkspaceProps {
  assignment: Assignment;
  studentId: string;
  studentName: string;
  existingSubmission?: Submission;
  approvedFeedback?: ApprovedFeedback;
  onBack: () => void;
  onSubmitAnswers: (submission: Submission) => Promise<void> | void;
  onSaveFeedbackDraft?: (draft: FeedbackDraft) => Promise<void> | void;
  onLogBreakdownTag?: (studentId: string, tag: BreakdownTag) => void;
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
          host?: string;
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
      externalLabel: string;
      parsedStart?: number;
      parsedEnd?: number;
    }
  | {
      kind: 'ted_embed';
      embedUrl: string;
      externalUrl: string;
      providerLabel: string;
      externalLabel: string;
    }
  | {
      kind: 'iframe_embed';
      embedUrl: string;
      externalUrl: string;
      providerLabel: string;
      externalLabel: string;
    }
  | {
      kind: 'mp4';
      videoUrl: string;
      externalUrl: string;
      providerLabel: string;
      externalLabel: string;
    };

function defaultVideoProviderLabel(sourceType?: string, embedType?: string): string {
  if (sourceType === 'animated') return 'Blender Open Movie · Creative Commons';
  if (sourceType === 'nasa') return 'NASA Image and Video Library (Public Domain)';
  if (sourceType === 'voa') return 'VOA Learning English';
  if (embedType === 'archive') return 'Internet Archive · Archive Mirror';
  if (embedType === 'vimeo') return 'Vimeo Video';
  if (embedType === 'peertube') return 'PeerTube Video';
  return sourceType === 'ted' ? 'TED Talk Video' : 'Video Source';
}

function externalVideoLabel(assignment: Assignment, embedType?: string): string {
  if (assignment.sourceType === 'nasa') return 'View on NASA ↗';
  if (assignment.sourceType === 'voa') return 'Open on VOA Learning English ↗';
  if (assignment.sourceType === 'animated') {
    return assignment.sourcePageUrl ? 'Open on Wikimedia Commons ↗' : 'Open Original Video ↗';
  }
  if (embedType === 'archive') return 'Open on Internet Archive ↗';
  if (embedType === 'vimeo') return 'Watch directly on Vimeo ↗';
  if (embedType === 'peertube') return 'Open on PeerTube ↗';
  return 'Open Original Video ↗';
}

function resolveVideoMedia(assignment: Assignment): ResolvedVideoMedia | null {
  const rawUrl = (assignment.audioUrl ?? '').trim();
  const rawVideo = (assignment.videoUrl ?? '').trim();

  // Native video and iframe embeds: Animated Stories, NASA, VOA, and custom
  // links (Internet Archive, PeerTube, Vimeo, direct MP4/WebM).
  if (assignment.embedType) {
    const source = resolveAnimatedEmbedSource(
      assignment.embedType,
      rawVideo || assignment.embedUrl || rawUrl,
      assignment.embedUrl || rawVideo || rawUrl
    );
    if (source) {
      const providerLabel =
        assignment.attribution ||
        defaultVideoProviderLabel(assignment.sourceType, assignment.embedType);
      const externalUrl =
        assignment.sourcePageUrl ||
        (source.kind === 'mp4' ? source.videoUrl : source.embedUrl);
      const externalLabel = externalVideoLabel(assignment, assignment.embedType);
      if (source.kind === 'iframe') {
        return {
          kind: 'iframe_embed',
          embedUrl: source.embedUrl,
          externalUrl,
          providerLabel,
          externalLabel,
        };
      }
      return {
        kind: 'mp4',
        videoUrl: source.videoUrl,
        externalUrl,
        providerLabel,
        externalLabel,
      };
    }
  }

  let parsedUrl: URL | null = null;
  if (rawUrl) {
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      parsedUrl = null;
    }
  }
  const host = parsedUrl ? parsedUrl.hostname.replace(/^www\./, '').toLowerCase() : '';

  // Standard TED talks use TED's native player. Check before YouTube videoId
  // so a TED talk with a YouTube backup link still embeds on TED.
  const explicitTedEmbed = (assignment.embedUrl ?? '').trim();
  if (/^https:\/\/embed\.ted\.com\/talks\//i.test(explicitTedEmbed)) {
    const slugMatch = explicitTedEmbed.match(/\/talks\/([^/?#]+)/i);
    if (slugMatch?.[1]) {
      return {
        kind: 'ted_embed',
        embedUrl: `https://embed.ted.com/talks/${slugMatch[1]}?language=en`,
        externalUrl: `https://www.ted.com/talks/${slugMatch[1]}`,
        providerLabel: assignment.attribution || 'TED Talk Video',
        externalLabel: 'Watch on TED.com ↗',
      };
    }
  }

  if (parsedUrl && (host === 'ted.com' || host === 'embed.ted.com')) {
    const match = parsedUrl.pathname.replace(/\/+$/, '').match(/^\/talks\/([^/?#]+)/);
    if (match?.[1]) {
      const slug = match[1];
      return {
        kind: 'ted_embed',
        embedUrl: `https://embed.ted.com/talks/${slug}?language=en`,
        externalUrl: `https://www.ted.com/talks/${slug}`,
        providerLabel: assignment.attribution || 'TED Talk Video',
        externalLabel: 'Watch on TED.com ↗',
      };
    }
  }

  if (
    parsedUrl &&
    (host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtu.be' ||
      host === 'youtube-nocookie.com')
  ) {
    const videoId =
      host === 'youtu.be'
        ? parsedUrl.pathname.split('/').filter(Boolean)[0] ?? ''
        : parsedUrl.pathname.startsWith('/embed/') || parsedUrl.pathname.startsWith('/shorts/')
          ? parsedUrl.pathname.split('/')[2] ?? ''
          : parsedUrl.searchParams.get('v') ?? '';
    if (videoId) {
      const parsedStart = Number(parsedUrl.searchParams.get('start') || parsedUrl.searchParams.get('t') || 0);
      const parsedEnd = Number(parsedUrl.searchParams.get('end') || 0);
      return {
        kind: 'youtube',
        videoId,
        externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
        providerLabel: assignment.attribution || 'TED-Ed / YouTube Video',
        externalLabel: 'Watch directly on YouTube ↗',
        parsedStart: Number.isFinite(parsedStart) && parsedStart > 0 ? parsedStart : undefined,
        parsedEnd: Number.isFinite(parsedEnd) && parsedEnd > 0 ? parsedEnd : undefined,
      };
    }
  }

  if (assignment.videoId && assignment.videoId.trim()) {
    const cleanId = assignment.videoId.trim();
    return {
      kind: 'youtube',
      videoId: cleanId,
      externalUrl: rawUrl.startsWith('http')
        ? rawUrl
        : `https://www.youtube.com/watch?v=${cleanId}`,
      providerLabel: assignment.attribution || 'TED / TED-Ed Video',
      externalLabel: 'Watch directly on YouTube ↗',
    };
  }

  // Direct MP4/WebM URL pasted without an explicit embed type.
  const directCandidate = rawVideo || rawUrl;
  if (/\.(mp4|webm)(\?|$)/i.test(directCandidate)) {
    return {
      kind: 'mp4',
      videoUrl: directCandidate,
      externalUrl: assignment.sourcePageUrl || directCandidate,
      providerLabel: assignment.attribution || defaultVideoProviderLabel(assignment.sourceType),
      externalLabel: externalVideoLabel(assignment),
    };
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
  approvedFeedback,
  onBack,
  onSubmitAnswers,
  onSaveFeedbackDraft,
  onLogBreakdownTag,
}: ListeningWorkspaceProps) {
  const [assignmentOverride, setAssignmentOverride] = useState<Assignment | null>(null);
  const assignment = assignmentOverride ?? initialAssignment;
  const videoMedia = useMemo(() => resolveVideoMedia(assignment), [assignment]);
  const [useAudioFallback, setUseAudioFallback] = useState<boolean>(false);

  const isVideoMode = Boolean(videoMedia) && !useAudioFallback;
  const isYouTubePlayer = videoMedia?.kind === 'youtube' && !useAudioFallback;
  const isMp4Player = videoMedia?.kind === 'mp4' && !useAudioFallback;
  const isAnimatedVideo =
    (videoMedia?.kind === 'iframe_embed' || videoMedia?.kind === 'mp4') &&
    assignment.sourceType === 'animated';
  const hasCompanionScript =
    Boolean(videoMedia) &&
    (isAnimatedVideo ||
      assignment.sourceType === 'nasa' ||
      assignment.sourceType === 'voa' ||
      assignment.embedType === 'archive' ||
      assignment.embedType === 'vimeo' ||
      assignment.embedType === 'peertube');
  const videoHeading =
    assignment.sourceType === 'animated'
      ? 'Animated Story'
      : assignment.sourceType === 'nasa'
        ? 'NASA Video'
        : assignment.sourceType === 'voa'
          ? 'VOA Lesson'
          : videoMedia?.kind === 'ted_embed' || videoMedia?.kind === 'youtube'
            ? 'TED Video'
            : 'Video';

  const clipStart = Math.max(
    0,
    assignment.startSeconds ?? (videoMedia?.kind === 'youtube' ? videoMedia.parsedStart ?? 0 : 0)
  );
  const rawEnd =
    assignment.endSeconds ?? (videoMedia?.kind === 'youtube' ? videoMedia.parsedEnd : undefined);
  const clipEnd = rawEnd && rawEnd > clipStart ? rawEnd : undefined;

  const { setAgentStatus, resetAgentStatus } = useAgentStatus();
  const safeExcerptText = useMemo(
    () => sanitizeTruncatedExcerpt(assignment.excerptText),
    [assignment.excerptText]
  );
  const preListening = useMemo(
    () => ensurePreListeningPlan(assignment),
    [assignment]
  );
  const durationInfo = useMemo(
    () => resolveAssignmentDurationAndMode(assignment),
    [assignment]
  );
  const isChapterizedBook = useMemo(
    () => isChapterizedBookAssignment(assignment),
    [assignment]
  );
  const [chaptersOpen, setChaptersOpen] = useState(false);
  const bookProgress = useMemo(
    () =>
      isChapterizedBook
        ? loadBookProgress(studentId, assignment.bookId || assignment.id)
        : null,
    [isChapterizedBook, studentId, assignment.bookId, assignment.id, chaptersOpen]
  );
  const clozeTargetWords = useMemo(() => {
    const words: string[] = [];
    for (const act of assignment.activities ?? []) {
      for (const item of act.clozeItems ?? []) {
        if (item.answer && item.answer.trim()) words.push(item.answer.trim());
      }
    }
    return words;
  }, [assignment.activities]);

  useEffect(() => {
    resetAgentStatus();
  }, [assignment.id, resetAgentStatus]);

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
  const mp4VideoRef = useRef<HTMLVideoElement | null>(null);
  const lastMp4TimeRef = useRef<number>(0);
  const stopFlagRef = useRef<boolean>(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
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
  const [sentenceReplayCounts, setSentenceReplayCounts] = useState<Record<string, number>>(
    existingSubmission?.sentenceReplayCounts ?? {}
  );
  const [slowSpeedSelections, setSlowSpeedSelections] = useState<number>(
    existingSubmission?.slowSpeedSelections ?? 0
  );
  const [nudgeDismissedKey, setNudgeDismissedKey] = useState<string>('');
  const [agentNextStepApplied, setAgentNextStepApplied] = useState<boolean>(
    existingSubmission?.agentNextStepApplied ?? false
  );
  const [activeSentenceIdx, setActiveSentenceIdx] = useState<number>(0);
  const [loopSentenceIdx, setLoopSentenceIdx] = useState<number | null>(null);
  const initialSecondsListened = getSubmissionSecondsListened(existingSubmission?.minutesListened);
  const [secondsListened, setSecondsListened] = useState<number>(initialSecondsListened);
  const accumulatedListenMsRef = useRef<number>(initialSecondsListened * 1000);
  const activePlayStartMsRef = useRef<number | null>(null);
  const maxAudioProgressRef = useRef<number>(
    existingSubmission?.audioProgressPercent ?? 0
  );
  const transcriptCheckedRef = useRef<boolean>(
    Boolean(existingSubmission?.transcriptUsed)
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
  const replayCountedForRunRef = useRef<boolean>(false);
  const [customAnswers, setCustomAnswers] = useState<Record<string, string>>(
    existingSubmission?.answers.custom ?? {}
  );

  // Sync saved answers when existingSubmission loads or changes
  useEffect(() => {
    if (!existingSubmission) return;
    setCompAnswers(existingSubmission.answers.comprehension ?? {});
    setClozeAnswers(existingSubmission.answers.cloze ?? {});
    setGistAnswer(existingSubmission.answers.gist ?? '');
    setMainIdeaAnswer(existingSubmission.answers.mainIdea ?? '');
    setReflectionAnswer(existingSubmission.answers.reflection ?? '');
    setCustomAnswers(existingSubmission.answers.custom ?? {});
    setPreNotes(existingSubmission.answers.preNotes ?? '');
  }, [existingSubmission?.id, existingSubmission?.updatedAt]);
  const [submittedNotice, setSubmittedNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [diagnosing, setDiagnosing] = useState(false);
  const [microDrill, setMicroDrill] = useState<AdaptiveMicroDrill | null>(null);
  const [quickCheckAnswer, setQuickCheckAnswer] = useState('');
  const [quickCheckPassed, setQuickCheckPassed] = useState<boolean | null>(null);
  const [quickCheckFeedback, setQuickCheckFeedback] = useState<string>('');
  const [quickCheckRubric, setQuickCheckRubric] = useState<RubricGrade | null>(null);
  const [checkingQuickCheck, setCheckingQuickCheck] = useState(false);
  const [diagnosedTag, setDiagnosedTag] = useState<BreakdownTag | null>(null);
  const [scaffoldingOpen, setScaffoldingOpen] = useState(false);
  const [scaffoldingStep, setScaffoldingStep] = useState<1 | 2 | 3>(1);
  const microDrillRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (microDrill) {
      microDrillRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [microDrill]);

  const transcriptSentences = useMemo(() => {
    const raw = (safeExcerptText ?? '').trim();
    if (!raw) return [];
    const parts = raw.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [raw];
    return parts.map((s) => s.trim()).filter(Boolean);
  }, [safeExcerptText]);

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
        host: 'https://www.youtube-nocookie.com',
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
              const mountedIframe = ytContainerRef.current?.querySelector('iframe');
              if (mountedIframe) {
                mountedIframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
              }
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
              startActiveTimer();
              setIsPlaying(true);
            } else {
              pauseActiveTimer();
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
      pauseActiveTimer();
      setIsPlaying(false);
      try {
        ytPlayerRef.current?.destroy();
        ytPlayerRef.current = null;
      } catch {
        // ignore
      }
    };
  }, [isYouTubePlayer, videoMedia, stage, clipStart, clipEnd]);

  function startActiveTimer() {
    if (activePlayStartMsRef.current === null) {
      activePlayStartMsRef.current = Date.now();
    }
  }

  function pauseActiveTimer() {
    if (activePlayStartMsRef.current !== null) {
      accumulatedListenMsRef.current += Math.max(0, Date.now() - activePlayStartMsRef.current);
      activePlayStartMsRef.current = null;
    }
    setSecondsListened(Math.round(accumulatedListenMsRef.current / 1000));
  }

  function getExactActiveSeconds(): number {
    const liveMs =
      activePlayStartMsRef.current !== null
        ? Math.max(0, Date.now() - activePlayStartMsRef.current)
        : 0;
    return Math.max(0, Math.round((accumulatedListenMsRef.current + liveMs) / 1000));
  }

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (activePlayStartMsRef.current !== null) {
        const liveMs = Math.max(0, Date.now() - activePlayStartMsRef.current);
        setSecondsListened(Math.round((accumulatedListenMsRef.current + liveMs) / 1000));
      }
    }, 500);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    return () => stopAllAudio();
  }, [assignment.id]);

  function stopAllAudio() {
    stopFlagRef.current = true;
    pauseActiveTimer();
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
    if (mp4VideoRef.current) {
      mp4VideoRef.current.pause();
      lastMp4TimeRef.current = mp4VideoRef.current.currentTime;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsLoadingAudio(false);
    setIsPlaying(false);
    setAudioSourceLabel('');
  }

  function handleMp4Play() {
    const video = mp4VideoRef.current;
    if (!video) return;
    if (clipEnd && video.currentTime >= clipEnd) {
      video.currentTime = clipStart;
    } else if (clipStart > 0 && video.currentTime < clipStart) {
      video.currentTime = clipStart;
    }
    lastMp4TimeRef.current = video.currentTime;
    setIsPlaying(true);
    startActiveTimer();
    if (video.currentTime <= clipStart + 1) {
      setFullReplayCount((c) => c + 1);
    }
  }

  function handleMp4Pause() {
    const video = mp4VideoRef.current;
    pauseActiveTimer();
    setIsPlaying(false);
    if (video && !video.ended) {
      setPauseResumeCount((c) => c + 1);
    }
  }

  function handleMp4Ended() {
    pauseActiveTimer();
    setIsPlaying(false);
    setFullReplayCount((c) => Math.max(1, c));
    setActiveSentenceIdx(0);
  }

  function handleMp4TimeUpdate() {
    const video = mp4VideoRef.current;
    if (!video) return;
    const current = video.currentTime;
    lastMp4TimeRef.current = current;

    if (clipEnd && current >= clipEnd) {
      video.pause();
      setIsPlaying(false);
      setActiveSentenceIdx(0);
      return;
    }
    if (clipStart > 0 && current < clipStart) {
      video.currentTime = clipStart;
      lastMp4TimeRef.current = clipStart;
      return;
    }
    const duration = video.duration;
    if (duration && Number.isFinite(duration)) {
      const ratio = Math.min(1, Math.max(0, current / duration));
      const idx = Math.min(
        transcriptSentences.length - 1,
        Math.max(
          0,
          sentenceCharWeights.findIndex((w) => ratio >= w.startRatio && ratio <= w.endRatio)
        )
      );
      setActiveSentenceIdx(idx >= 0 ? idx : 0);
    }
  }

  async function startNaturalPlayback(
    startSentenceIndex = 0,
    singleSentenceLoop: number | null = loopSentenceIdx,
    playReason: 'full' | 'resume' | 'loop' | 'jump' = 'full'
  ) {
    stopAllAudio();
    stopFlagRef.current = false;
    replayCountedForRunRef.current = false;
    setIsLoadingAudio(true);

    const recordActualPlayStart = () => {
      if (replayCountedForRunRef.current) return;
      replayCountedForRunRef.current = true;
      if (playReason === 'full') {
        setFullReplayCount((c) => c + 1);
      } else if (playReason === 'resume') {
        setPauseResumeCount((c) => c + 1);
      } else if (playReason === 'loop') {
        setSentenceLoopCount((c) => c + 1);
      }
    };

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

        audio.onplaying = () => {
          if (stopFlagRef.current) return;
          recordActualPlayStart();
          setIsLoadingAudio(false);
          setIsPlaying(true);
          setAgentStatus('Read-Aloud', 'Playing audio…', 'working');
          startActiveTimer();
        };

        audio.onpause = () => {
          pauseActiveTimer();
          setAgentStatus('Studio Guide', 'Standby · Ready to help', 'idle');
        };

        audio.onwaiting = () => {
          pauseActiveTimer();
        };

        audio.onerror = () => {
          pauseActiveTimer();
          if (!stopFlagRef.current) {
            setIsLoadingAudio(false);
            setIsPlaying(false);
          }
        };

        audio.ontimeupdate = () => {
          if (!audio.duration || Number.isNaN(audio.duration)) return;
          const ratio = audio.currentTime / audio.duration;
          const pct = Math.min(100, Math.round(ratio * 100));
          if (pct > maxAudioProgressRef.current) {
            maxAudioProgressRef.current = pct;
          }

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
          pauseActiveTimer();
          setAgentStatus('Studio Guide', 'Standby · Ready to help', 'idle');
          if (!stopFlagRef.current) {
            maxAudioProgressRef.current = 100;
            setIsLoadingAudio(false);
            setIsPlaying(false);
            setActiveSentenceIdx(0);
            setAudioSourceLabel('');
          }
        };

        audio
          .play()
          .then(() => {
            if (!stopFlagRef.current) {
              setIsLoadingAudio(false);
              setIsPlaying(true);
              setAudioSourceLabel(label);
              startActiveTimer();
            }
            resolve(true);
          })
          .catch(() => {
            pauseActiveTimer();
            resolve(false);
          });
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
          pauseActiveTimer();
          setAgentStatus('Studio Guide', 'Standby · Ready to help', 'idle');
          maxAudioProgressRef.current = 100;
          setIsLoadingAudio(false);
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

        utter.onstart = () => {
          if (stopFlagRef.current) return;
          recordActualPlayStart();
          setIsLoadingAudio(false);
          setIsPlaying(true);
          setAgentStatus('Read-Aloud', 'Playing audio…', 'working');
          startActiveTimer();
        };

        utter.onend = () => {
          pauseActiveTimer();
          if (stopFlagRef.current) return;
          const pct = Math.min(
            100,
            Math.round(((idx + 1) / Math.max(1, transcriptSentences.length)) * 100)
          );
          if (pct > maxAudioProgressRef.current) {
            maxAudioProgressRef.current = pct;
          }
          if (singleSentenceLoop !== null) {
            setSentenceLoopCount((c) => c + 1);
            window.setTimeout(() => speakSentence(singleSentenceLoop), 320);
          } else {
            window.setTimeout(() => speakSentence(idx + 1), 220);
          }
        };
        utter.onerror = () => {
          pauseActiveTimer();
          if (!stopFlagRef.current) {
            setIsLoadingAudio(false);
            setIsPlaying(false);
            setAudioSourceLabel('');
          }
        };

        window.speechSynthesis.speak(utter);
      };

      speakSentence(singleSentenceLoop !== null ? singleSentenceLoop : startSentenceIndex);
    } else if (!stopFlagRef.current) {
      pauseActiveTimer();
      setIsLoadingAudio(false);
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

    if (isMp4Player && mp4VideoRef.current) {
      if (mp4VideoRef.current.paused) {
        setPauseResumeCount((c) => c + 1);
        void mp4VideoRef.current.play();
      } else {
        mp4VideoRef.current.pause();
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

    if (isMp4Player && mp4VideoRef.current) {
      const video = mp4VideoRef.current;
      video.currentTime = clipStart;
      lastMp4TimeRef.current = clipStart;
      setFullReplayCount((c) => c + 1);
      void video.play();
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
    setSentenceReplayCounts((prev) => ({
      ...prev,
      [String(idx)]: (prev[String(idx)] ?? 0) + 1,
    }));
    setActiveSentenceIdx(idx);
    startNaturalPlayback(idx, loopSentenceIdx, loopSentenceIdx !== null ? 'loop' : 'jump');
  }

  function handleToggleSentenceLoop(idx: number) {
    if (loopSentenceIdx === idx) {
      setLoopSentenceIdx(null);
      if (isPlaying) startNaturalPlayback(idx, null, 'jump');
    } else {
      setSentenceReplayCounts((prev) => ({
        ...prev,
        [String(idx)]: (prev[String(idx)] ?? 0) + 1,
      }));
      setLoopSentenceIdx(idx);
      setActiveSentenceIdx(idx);
      startNaturalPlayback(idx, idx, 'loop');
    }
  }

  async function handleWordClick(rawToken: string, sentence: string) {
    const clean = rawToken.replace(/^[^a-zA-Z'-]+|[^a-zA-Z'-]+$/g, '').trim();
    if (!clean || clean.length < 2) return;
    transcriptCheckedRef.current = true;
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
    if (nextSpeed <= 0.75) {
      setSlowSpeedSelections((prev) => prev + 1);
    }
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
    if (mp4VideoRef.current) {
      mp4VideoRef.current.playbackRate = nextSpeed;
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
    setAgentStatus('SLA Agent', 'Diagnosing listening breakdown…', 'working');
    const responses: Record<string, string> = {
      ...compAnswers,
      ...clozeAnswers,
      gist: gistAnswer,
      mainIdea: mainIdeaAnswer,
      reflection: reflectionAnswer,
      ...(preNotes ? { preNotes } : {}),
      ...customAnswers,
    };
    const effectiveScore =
      scorePercent ??
      (existingSubmission?.autoScore !== undefined && existingSubmission.autoScore >= 0
        ? existingSubmission.autoScore
        : getCurrentObjectiveScore());
    const buildLocalFallback = () =>
      createLocalRemediationDrill({
        text: assignment.excerptText,
        cefrLevel: assignment.cefrLevel,
        responses,
        activities: assignment.activities,
        scorePercent: effectiveScore,
        replayCount: fullReplayCount,
        steering,
      });
    let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        runAgenticPedagogyPipeline({
          text: assignment.excerptText,
          title: assignment.title,
          author: assignment.author,
          cefrLevel: assignment.cefrLevel,
          mode: assignment.mode,
          topic: assignment.topic,
          responses,
          activities: assignment.activities,
          scorePercent: effectiveScore,
          replayCount: fullReplayCount,
          steeringDirectives: steering,
        }),
        new Promise<null>((resolve) => {
          fallbackTimer = setTimeout(() => resolve(null), 8000);
        }),
      ]);
      const diagnostic = result?.diagnostic ?? buildLocalFallback();
      const cat = diagnostic.category.toLowerCase();
      const tag: BreakdownTag =
        diagnostic.breakdownTag && isBreakdownTag(diagnostic.breakdownTag)
          ? diagnostic.breakdownTag
          : cat.includes('lexical')
            ? 'lexical_gap'
            : cat.includes('phonological') || cat.includes('connected')
              ? slowSpeedSelections >= 2
                ? 'weak_forms'
                : 'connected_speech'
              : 'inference';
      setDiagnosedTag(tag);
      onLogBreakdownTag?.(studentId, tag);
      setMicroDrill(diagnostic);
      setAgentStatus('SLA Agent', `Ready · ${formatBreakdownTag(tag)}`, 'ready');
      setSubmittedNotice(
        result
          ? `Agent diagnosis complete: ${diagnostic.category}. Review the micro-drill below.`
          : `Local diagnosis ready: ${diagnostic.category}. Review the micro-drill below.`
      );
    } catch {
      const fallback = buildLocalFallback();
      const cat = fallback.category.toLowerCase();
      const tag: BreakdownTag =
        fallback.breakdownTag && isBreakdownTag(fallback.breakdownTag)
          ? fallback.breakdownTag
          : cat.includes('lexical')
            ? 'lexical_gap'
            : cat.includes('phonological') || cat.includes('connected')
              ? slowSpeedSelections >= 2
                ? 'weak_forms'
                : 'connected_speech'
              : 'inference';
      setDiagnosedTag(tag);
      onLogBreakdownTag?.(studentId, tag);
      setMicroDrill(fallback);
      setAgentStatus('SLA Agent', `Ready · ${formatBreakdownTag(tag)}`, 'ready');
      setSubmittedNotice(
        `Local diagnosis ready: ${fallback.category}. Review the micro-drill below.`
      );
    } finally {
      if (fallbackTimer !== undefined) clearTimeout(fallbackTimer);
      setQuickCheckAnswer('');
      setQuickCheckPassed(null);
      setQuickCheckFeedback('');
      setQuickCheckRubric(null);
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
      audio.onplaying = () => {
        startActiveTimer();
        setIsPlaying(true);
      };
      audio.onpause = () => pauseActiveTimer();
      audio.onwaiting = () => pauseActiveTimer();
      audio.onended = () => {
        pauseActiveTimer();
        setIsPlaying(false);
      };
      audio.onerror = () => {
        pauseActiveTimer();
        setIsPlaying(false);
      };
      try {
        await audio.play();
        setAudioSourceLabel(`Remediation chunk · ${narratorVoice}`);
        startActiveTimer();
        setIsPlaying(true);
        return;
      } catch {
        pauseActiveTimer();
        htmlAudioRef.current = null;
      }
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const utterance = new SpeechSynthesisUtterance(phrase);
      utterance.lang = 'en-US';
      utterance.rate = Math.max(0.75, Math.min(1.2, playbackSpeed));
      utterance.onstart = () => {
        startActiveTimer();
        setIsPlaying(true);
      };
      utterance.onend = () => {
        pauseActiveTimer();
        setIsPlaying(false);
      };
      utterance.onerror = () => {
        pauseActiveTimer();
        setIsPlaying(false);
      };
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
        embedType: undefined,
        embedUrl: undefined,
        videoUrl: undefined,
        sourcePageUrl: undefined,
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
      setAgentNextStepApplied(true);
      setMicroDrill(null);
      setQuickCheckAnswer('');
      setQuickCheckPassed(null);
      setQuickCheckRubric(null);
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
      const hint = 'Write a short listening cue you will use before checking.';
      setQuickCheckPassed(false);
      setQuickCheckFeedback(hint);
      setQuickCheckRubric({
        mastered: false,
        misconceptionTag: 'inference',
        targetedHint: hint,
      });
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
          mastered?: boolean;
          misconceptionTag?: string;
          targetedHint?: string;
        };
        if (
          !data.fallback &&
          (typeof data.mastered === 'boolean' || typeof data.passed === 'boolean')
        ) {
          const mastered =
            typeof data.mastered === 'boolean' ? data.mastered : Boolean(data.passed);
          const hint =
            data.targetedHint?.trim() ||
            data.feedback?.trim() ||
            (mastered
              ? 'Good work — you identified a useful listening cue.'
              : `Try again. Hint: ${microDrill.scaffoldingHint}`);
          setQuickCheckPassed(mastered);
          setQuickCheckFeedback(hint);
          setQuickCheckRubric({
            mastered,
            misconceptionTag: mastered ? '' : String(data.misconceptionTag ?? 'inference'),
            targetedHint: hint,
          });
          return;
        }
      }
      const fallback = gradeRemediationFallback(
        answer,
        microDrill.scaffoldingHint,
        microDrill.quickCheck.expectedAnswer
      );
      setQuickCheckPassed(fallback.mastered);
      setQuickCheckFeedback(fallback.targetedHint);
      setQuickCheckRubric(fallback);
    } catch {
      const fallback = gradeRemediationFallback(
        answer,
        microDrill.scaffoldingHint,
        microDrill.quickCheck.expectedAnswer
      );
      setQuickCheckPassed(fallback.mastered);
      setQuickCheckFeedback(fallback.targetedHint);
      setQuickCheckRubric(fallback);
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
      let clozeMisses = 0;

      const openItems: Array<{ id: string; prompt: string; expectedAnswer: string; answer: string }> =
        [];

      for (const act of assignment.activities ?? []) {
        if (act.clozeItems) {
          for (const item of act.clozeItems) {
            totalObjective += 1;
            const given = (clozeAnswers[item.id] ?? '').trim().toLowerCase();
            if (given && given === item.answer.trim().toLowerCase()) {
              correctObjective += 1;
            } else {
              clozeMisses += 1;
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
            } else if ((compAnswers[q.id] ?? '').trim()) {
              openItems.push({
                id: q.id,
                prompt: q.question,
                expectedAnswer: q.correctAnswer ?? '',
                answer: compAnswers[q.id].trim(),
              });
            }
          }
        }
        if (act.type === 'gist' && gistAnswer.trim()) {
          openItems.push({
            id: 'gist',
            prompt: act.instructions || 'Summarize the gist of the listening passage.',
            expectedAnswer: '',
            answer: gistAnswer.trim(),
          });
        }
        if (act.type === 'mainIdea' && mainIdeaAnswer.trim()) {
          openItems.push({
            id: 'mainIdea',
            prompt: act.instructions || 'Identify the speaker’s main idea.',
            expectedAnswer: '',
            answer: mainIdeaAnswer.trim(),
          });
        }
        if (act.type === 'reflection' && reflectionAnswer.trim()) {
          openItems.push({
            id: 'reflection',
            prompt: act.instructions || 'Reflect on what you heard.',
            expectedAnswer: '',
            answer: reflectionAnswer.trim(),
          });
        }
        if (
          !act.questions?.length &&
          !act.clozeItems?.length &&
          act.type !== 'gist' &&
          act.type !== 'mainIdea' &&
          act.type !== 'reflection' &&
          (compAnswers[act.id] ?? customAnswers[act.id] ?? '').trim()
        ) {
          openItems.push({
            id: act.id,
            prompt: act.instructions || act.title,
            expectedAnswer: '',
            answer: (compAnswers[act.id] ?? customAnswers[act.id] ?? '').trim(),
          });
        }
      }

      const openResponseGrades: RubricGrade[] = await Promise.all(
        openItems.slice(0, 6).map(async (item) => {
          try {
            const resp = await fetch('/api/gemini/grade-open', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: item.id,
                prompt: item.prompt,
                expectedAnswer: item.expectedAnswer,
                studentAnswer: item.answer,
              }),
            });
            if (resp.ok) {
              const data = (await resp.json()) as {
                fallback?: boolean;
                mastered?: boolean;
                misconceptionTag?: string;
                targetedHint?: string;
              };
              if (!data.fallback && typeof data.mastered === 'boolean') {
                return {
                  id: item.id,
                  mastered: data.mastered,
                  misconceptionTag: data.mastered ? '' : String(data.misconceptionTag ?? 'inference'),
                  targetedHint:
                    data.targetedHint?.trim() ||
                    (data.mastered
                      ? 'Clear understanding shown.'
                      : 'Add one specific detail from the passage.'),
                };
              }
            }
          } catch {
            // Use local fallback rubric
          }
          const fb = gradeOpenResponseFallback(item.answer, item.prompt, item.expectedAnswer);
          return { id: item.id, ...fb };
        })
      );

      const effectiveFullReplays = fullReplayCount;
      const postScore =
        totalObjective > 0 ? Math.round((correctObjective / totalObjective) * 100) : null;
      const preScore = scorePreNotes(preNotes);
      const breakdownTags = inferBreakdownTags({
        replayCount: effectiveFullReplays,
        sentenceLoopCount,
        sentenceReplayCounts,
        playbackSpeedUsed: playbackSpeed,
        slowSpeedSelections,
        clozeMisses,
        gist: gistAnswer,
        mainIdea: mainIdeaAnswer,
        openResponseGrades,
      });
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
        sentenceReplayCounts,
        slowSpeedSelections,
        audioProgressPercent: maxAudioProgressRef.current,
        transcriptUsed: transcriptCheckedRef.current,
        playbackSpeedUsed: playbackSpeed,
        minutesListened: Number((getExactActiveSeconds() / 60).toFixed(4)),
        answers: {
          preNotes: preNotes.trim(),
          comprehension: compAnswers,
          cloze: clozeAnswers,
          gist: gistAnswer,
          mainIdea: mainIdeaAnswer,
          reflection: reflectionAnswer,
          custom: customAnswers,
        },
        autoScore: postScore ?? -1,
        preScore,
        postScore,
        breakdownTags,
        openResponseGrades,
        hintUnlocked: Boolean(
          existingSubmission?.hintUnlocked ?? existingSubmission?.transcriptHintAllowed
        ),
        agentNextStepApplied,
        status: existingSubmission?.status === 'feedback_ready' ? 'feedback_ready' : 'completed',
        transcriptHintAllowed: existingSubmission?.transcriptHintAllowed,
        submittedAt: existingSubmission?.submittedAt ?? now,
        updatedAt: now,
      };

      setMicroDrill(null);
      setQuickCheckAnswer('');
      setQuickCheckPassed(null);
      setQuickCheckRubric(null);
      await runLearnerDiagnosis(submission.autoScore >= 0 ? submission.autoScore : undefined);
      await onSubmitAnswers(submission);

      const diagnosticDraft = await generateSlaDiagnosticDraft({
        assignment: {
          id: assignment.id,
          teacherId: assignment.teacherId,
          title: assignment.title,
          author: assignment.author,
          cefrLevel: assignment.cefrLevel,
          mode: assignment.mode,
          topic: assignment.topic,
          activities: assignment.activities,
        },
        submission,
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
        audioProgressPercent: submission.audioProgressPercent,
        transcriptUsed: submission.transcriptUsed,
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
    <section className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 sm:pt-10 pb-28 space-y-6">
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
                ? `2. ${videoHeading} & Study Notes`
                : '2. Audio & Live Transcript'
              : isVideoMode
                ? `1. ${videoHeading} & Study Notes`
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
            {videoMedia ? `${videoHeading.toUpperCase()} · ` : ''}CEFR{' '}
            {assignment.cefrLevel} · {durationInfo.mode} ·{' '}
            {durationInfo.durationLabel}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#141923]">
            {assignment.title}
          </h1>
          <p className="text-xs text-[#525B6B]">
            {assignment.author} · {assignment.topic}
          </p>
          {isChapterizedBook && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setChaptersOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F5F3FF] border border-[#DDD6FE] text-xs font-medium text-[#5B21B6] hover:bg-[#EDE9FE] cursor-pointer"
              >
                <BookOpen aria-hidden="true" className="w-3.5 h-3.5" />
                {bookProgress && bookProgress.currentTime > 0
                  ? formatResumeBannerLabel(bookProgress)
                  : 'Full Book · Chapters'}
              </button>
            </div>
          )}
        </div>
      </div>

      {approvedFeedback && (
        <div className="p-5 rounded-xl bg-[#EAF5F3] border border-[#B7E1DA] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#0F766E] inline-flex items-center gap-1.5">
              <CheckCircle2 aria-hidden="true" className="w-4 h-4" />
              Teacher Feedback · {approvedFeedback.approvedByName}
            </p>
            <span className="text-[11px] font-mono text-[#0F766E]/80">
              Released {new Date(approvedFeedback.approvedAt).toLocaleDateString()}
            </span>
          </div>
          <p className="text-sm text-[#141923] leading-relaxed">{approvedFeedback.feedbackText}</p>
          {approvedFeedback.growthAreas && approvedFeedback.growthAreas.length > 0 && (
            <p className="text-xs text-[#525B6B]">
              <strong>Next Focus:</strong> {approvedFeedback.growthAreas.join(' · ')}
            </p>
          )}
        </div>
      )}

      {chaptersOpen && (
        <BookChaptersView
          book={assignmentToBookOption(assignment)}
          userId={studentId}
          onClose={() => setChaptersOpen(false)}
          onCoDesignChapter={() => {
            setChaptersOpen(false);
            setStage('listen');
          }}
        />
      )}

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

          {(() => {
            const cleanVocab = sanitizeVocabItems(preListening.keyVocabulary, safeExcerptText);
            if (cleanVocab.length === 0) return null;
            return (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#525B6B]">Key Vocabulary Cues</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {cleanVocab.map((v, idx) => (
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
            );
          })()}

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
              {isVideoMode
                ? isAnimatedVideo
                  ? 'Proceed to Animated Story'
                  : `Proceed to ${videoHeading}`
                : 'Proceed to Audio & Live Transcript'}
              <ArrowRight aria-hidden="true" className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* STAGE 2: TED VIDEO PLAYER OR AUDIO PLAYER + COMPANION TRANSCRIPT */}
      {stage === 'listen' && (
        <div className="bg-white border border-[#E3E6EC] rounded-xl p-6 sm:p-8 space-y-6">
          {(() => {
            const wordCount = safeExcerptText
              .trim()
              .split(/\s+/)
              .filter(Boolean).length;
            return (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#525B6B] pb-2 border-b border-[#E3E6EC]">
                <span className="inline-flex items-center gap-2 font-medium capitalize text-[#141923]">
                  {durationInfo.mode} Listening
                  <span className="px-2 py-0.5 rounded bg-[#EDF2F8] text-[#244372] font-mono text-[11px]">
                    CEFR {assignment.cefrLevel}
                  </span>
                </span>
                <span className="font-mono text-[11px] tabular-nums">
                  {wordCount > 0 ? `${wordCount} words · ~${durationInfo.durationLabel}` : `~${durationInfo.durationLabel}`}
                </span>
              </div>
            );
          })()}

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
                  {isAnimatedVideo
                    ? 'Animation Player'
                    : videoMedia.kind === 'youtube'
                      ? 'YouTube Video'
                      : videoMedia.kind === 'ted_embed'
                        ? 'TED Video Player'
                        : 'Video Player'}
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
                href={
                  videoMedia.kind === 'youtube'
                    ? buildYouTubeClipShortUrl(videoMedia.videoId, clipStart)
                    : videoMedia.externalUrl
                }
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg ${
                  videoMedia.kind === 'youtube'
                    ? 'font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B]'
                    : 'font-medium text-[#244372] bg-[#EDF2F8] border border-[#CBD1DC] hover:bg-[#DFE8F4]'
                }`}
              >
                <ExternalLink aria-hidden="true" className="w-3.5 h-3.5" />
                {videoMedia.externalLabel}
              </a>
            </div>
          )}

          {isVideoMode && videoMedia && (
            <div className="space-y-2.5">
              <div className="w-full aspect-video rounded-xl overflow-hidden border border-[#CBD1DC] bg-black">
                {videoMedia.kind === 'youtube' ? (
                  <div ref={ytContainerRef} className="w-full h-full" />
                ) : videoMedia.kind === 'mp4' ? (
                  <video
                    ref={mp4VideoRef}
                    src={videoMedia.videoUrl}
                    title={assignment.title}
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full h-full"
                    onLoadedMetadata={(e) => {
                      const video = e.currentTarget;
                      if (
                        clipStart > 0 &&
                        clipStart < (Number.isFinite(video.duration) ? video.duration : Infinity)
                      ) {
                        video.currentTime = clipStart;
                      }
                      lastMp4TimeRef.current = video.currentTime;
                    }}
                    onPlay={handleMp4Play}
                    onPause={handleMp4Pause}
                    onEnded={handleMp4Ended}
                    onTimeUpdate={handleMp4TimeUpdate}
                  />
                ) : (
                  <iframe
                    src={videoMedia.embedUrl}
                    title={assignment.title}
                    className="w-full h-full border-0"
                    referrerPolicy="strict-origin-when-cross-origin"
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
                  Assigned Segment: {clipStart}s{clipEnd
                    ? ` – ${clipEnd}s`
                    : isAnimatedVideo || isMp4Player || assignment.sourceType === 'nasa' || assignment.sourceType === 'voa'
                      ? ' – Full Video'
                      : ' – Full Talk'}
                </span>
              </div>
              {videoMedia.kind === 'youtube' ? (
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-xl bg-[#F6F7F9] border border-[#CBD1DC]">
                  <a
                    href={buildYouTubeClipShortUrl(videoMedia.videoId, clipStart)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 block w-full sm:w-32 aspect-video overflow-hidden rounded-lg border border-[#CBD1DC] bg-black"
                  >
                    <img
                      src={buildYouTubeThumbnailUrl(videoMedia.videoId)}
                      alt={`Thumbnail for ${assignment.title}`}
                      className="w-full h-full object-cover"
                    />
                  </a>
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <p className="text-xs text-[#525B6B]">
                      If YouTube asks to sign in or shows a bot check, open the clip directly or use Read-Aloud Audio for sentence-by-sentence looping.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={buildYouTubeClipShortUrl(videoMedia.videoId, clipStart)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg"
                      >
                        <ExternalLink aria-hidden="true" className="w-3.5 h-3.5" />
                        Watch directly on YouTube ↗
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          stopAllAudio();
                          setUseAudioFallback(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] cursor-pointer"
                      >
                        <Headphones aria-hidden="true" className="w-3.5 h-3.5" />
                        Read-Aloud Audio
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[#525B6B] bg-[#F6F7F9] border border-[#E3E6EC] rounded-lg px-3.5 py-2.5">
                  If the video embed is blocked in your browser, use{' '}
                  <a
                    href={videoMedia.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-[#244372] underline underline-offset-4"
                  >
                    {videoMedia.externalLabel}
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
              )}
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
                  {isLoadingAudio ? (
                    <>
                      <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin" />
                      Loading Audio…
                    </>
                  ) : isPlaying ? (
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
                {!isYouTubePlayer && (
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

          {(() => {
            const entries = Object.entries(sentenceReplayCounts);
            let maxIdx = -1;
            let maxCount = 0;
            for (const [key, val] of entries) {
              if (val > maxCount) {
                maxCount = val;
                maxIdx = Number(key);
              }
            }
            const triggeredByReplay = maxCount >= 3 && maxIdx >= 0;
            const triggeredBySlow = slowSpeedSelections >= 2;
            if (!triggeredByReplay && !triggeredBySlow) return null;
            const targetIdx = triggeredByReplay ? maxIdx : activeSentenceIdx;
            const nudgeKey = `${targetIdx}_${maxCount}_${slowSpeedSelections}`;
            if (nudgeDismissedKey === nudgeKey) return null;
            const targetSentence = transcriptSentences[targetIdx] ?? '';
            const keyWords = sentenceKeyWords(targetSentence);
            const focusLabel = triggeredByReplay ? 'connected speech' : 'weak forms';
            return (
              <div
                role="status"
                className="p-4 rounded-xl bg-[#FDF6EC] border border-[#F3D5A5] space-y-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#A1520B]">
                      <Sparkles aria-hidden="true" className="w-3.5 h-3.5" />
                      Proactive Listening Tip · Focus on {focusLabel}
                    </p>
                    <p className="text-xs text-[#525B6B]">
                      {triggeredByReplay
                        ? `You replayed sentence ${targetIdx + 1} ${maxCount} times.`
                        : `You switched to 0.75x speed ${slowSpeedSelections} times.`}{' '}
                      Want a quick breakdown of this sentence&apos;s key words or linked sounds?
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setNudgeDismissedKey(nudgeKey)}
                    className="text-[11px] font-medium text-[#A1520B] underline underline-offset-2 shrink-0 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
                {keyWords.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-[#92400E]">Key words:</span>
                    {keyWords.map((word) => (
                      <span
                        key={word}
                        className="px-2 py-0.5 rounded bg-white border border-[#E8C085] text-[11px] font-medium text-[#141923]"
                      >
                        {word}
                      </span>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {playbackSpeed > 0.75 && (
                    <button
                      type="button"
                      onClick={() => handleSpeedChange(0.75)}
                      className="px-2.5 py-1 rounded-lg bg-white border border-[#E8C085] text-[11px] font-medium text-[#92400E] hover:bg-[#FEF3C7] cursor-pointer"
                    >
                      Try 0.75x speed
                    </button>
                  )}
                  {!isVideoMode && targetIdx >= 0 && loopSentenceIdx !== targetIdx && (
                    <button
                      type="button"
                      onClick={() => handleToggleSentenceLoop(targetIdx)}
                      className="px-2.5 py-1 rounded-lg bg-white border border-[#E8C085] text-[11px] font-medium text-[#92400E] hover:bg-[#FEF3C7] cursor-pointer"
                    >
                      Loop sentence {targetIdx + 1}
                    </button>
                  )}
                  {canViewTranscript && !showTranscript && (
                    <button
                      type="button"
                      onClick={() => {
                        transcriptCheckedRef.current = true;
                        setShowTranscript(true);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#0F766E] text-white text-[11px] font-medium hover:bg-[#0B5A54] cursor-pointer"
                    >
                      Show transcript hint
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          {canViewTranscript ? (
            <div className="rounded-xl border border-[#B7E1DA] bg-[#EAF5F3]/40 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#0F766E]">
                    <FileText aria-hidden="true" className="w-4 h-4" />
                    {hasCompanionScript
                      ? 'Companion Narration Script (for Read-Aloud & CEFR Calibration)'
                      : isVideoMode
                        ? 'Companion Lecture Overview & Vocabulary Glosses'
                        : 'Interactive Synchronized Transcript'}
                  </span>
                  <p className="text-[11px] text-[#525B6B] mt-0.5">
                    {hasCompanionScript
                      ? 'Read along with the calibrated narration, or choose Read-Aloud Audio to hear the same script.'
                      : isVideoMode
                        ? 'Click any word below for an instant contextual definition while watching the talk.'
                        : 'Click any word for an instant contextual definition, or use Play / Loop on any sentence.'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setShowTranscript((prev) => {
                      const next = !prev;
                      if (next) {
                        transcriptCheckedRef.current = true;
                      } else {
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
                <div className="space-y-2 pr-0 lg:pr-2">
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
              onClick={() => {
                if (scaffoldingOpen) {
                  setScaffoldingOpen(false);
                } else {
                  setScaffoldingOpen(true);
                  setScaffoldingStep(1);
                }
              }}
              aria-expanded={scaffoldingOpen}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#244372] bg-[#EDF2F8] border border-[#C8D6EC] rounded-lg hover:bg-[#DFE8F4] cursor-pointer"
            >
              <Headphones className="w-3.5 h-3.5" />
              {scaffoldingOpen ? 'Hide Scaffolding Hints' : 'Need Scaffolding'}
            </button>
          </div>

          {scaffoldingOpen && (
            <div className="p-5 rounded-xl bg-[#FDF8EF] border border-[#F3D5A5] space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <span className="inline-flex px-2 py-0.5 rounded bg-white border border-[#F3D5A5] text-[10px] font-semibold text-[#A1520B]">
                    Progressive Hint Drawer · No level change or tag logged
                  </span>
                  <h3 className="mt-1.5 text-sm font-semibold text-[#141923]">
                    Step-by-step scaffolding ({scaffoldingStep}/3 hints revealed)
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setScaffoldingOpen(false)}
                  aria-label="Close scaffolding hints"
                  className="p-1 text-[#A1520B] hover:bg-[#F3D5A5]/40 rounded cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2.5 text-xs text-[#141923]">
                <div className="p-3 rounded-lg bg-white border border-[#F3D5A5]/70 space-y-1">
                  <p className="font-semibold text-[#A1520B]">Hint 1 · Key Word Cue</p>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {sentenceKeyWords(safeExcerptText || '').length > 0 ? (
                      sentenceKeyWords(safeExcerptText || '').map((word) => (
                        <span
                          key={word}
                          className="px-2 py-0.5 rounded bg-[#EDF2F8] border border-[#C8D6EC] font-medium text-[#244372]"
                        >
                          {word}
                        </span>
                      ))
                    ) : (
                      <span className="text-[#525B6B]">
                        Listen for repeated nouns and action verbs that anchor the topic.
                      </span>
                    )}
                  </div>
                </div>

                {scaffoldingStep >= 2 && (
                  <div className="p-3 rounded-lg bg-white border border-[#F3D5A5]/70 space-y-1">
                    <p className="font-semibold text-[#A1520B]">
                      Hint 2 · Gist Clue &amp; Sentence Frame
                    </p>
                    <p className="leading-relaxed">
                      {durationInfo.mode === 'extensive'
                        ? 'Focus on the big picture across paragraphs rather than every single word. Try starting your answer with: “Overall, the speaker explains how… and shows why…”'
                        : 'Listen closely to the first key idea and the contrast or consequence that follows. Try starting your answer with: “The main detail is… because…”'}
                    </p>
                  </div>
                )}

                {scaffoldingStep >= 3 && (
                  <div className="p-3 rounded-lg bg-white border border-[#F3D5A5]/70 space-y-1">
                    <p className="font-semibold text-[#A1520B]">
                      Hint 3 · Relevant Transcript Excerpt
                    </p>
                    <p className="italic leading-relaxed text-[#525B6B]">
                      “
                      {stripLeakedTeacherPrompt(
                        transcriptSentences.slice(0, 2).join(' ') ||
                          (safeExcerptText ?? '').slice(0, 220)
                      )}
                      ”
                    </p>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {scaffoldingStep < 3 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setScaffoldingStep((prev) => (prev === 1 ? 2 : 3))
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#A1520B] text-white text-xs font-medium hover:bg-[#854309] cursor-pointer"
                  >
                    Reveal next hint ({scaffoldingStep + 1}/3)
                  </button>
                ) : (
                  <span className="text-[11px] font-medium text-[#A1520B]">
                    All 3 hints revealed. Try completing the task before running a full diagnosis.
                  </span>
                )}
              </div>
            </div>
          )}

          {(assignment.activities ?? []).map((act) => {
            const meta = ACTIVITY_TYPE_META[act.type];

            return (
              <div
                key={act.id}
                className="p-5 rounded-xl bg-[#F6F7F9] border border-[#E3E6EC] space-y-4"
              >
                <div>
                  <span className="text-[11px] font-mono uppercase text-[#244372]">
                    {getModeAwareActivityLabel(
                      act.type,
                      meta?.label ?? act.type,
                      durationInfo.mode
                    )}
                  </span>
                  <h3 className="font-display text-lg font-semibold text-[#141923]">
                    {stripLeakedTeacherPrompt(act.title) || meta?.label || act.title}
                  </h3>
                  <p className="text-xs text-[#525B6B]">
                    {stripLeakedTeacherPrompt(act.instructions)}
                  </p>
                </div>

                {act.questions?.map((rawQ, qIdx) => {
                  const q = sanitizeMcQuestionOptions(rawQ, safeExcerptText, assignment.title);
                  return (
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
                    );
                })}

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
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex px-2.5 py-1 rounded-full bg-white border border-[#B7E1DA] text-[10px] font-semibold text-[#0F766E]">
                      Autonomous Remediation Micro-Drill
                    </span>
                    {diagnosedTag && (() => {
                      const phaseMeta = getSlaPhaseMeta(diagnosedTag);
                      return (
                        <span
                          title={microDrill.citation ? `${phaseMeta.label} · ${microDrill.citation}` : phaseMeta.label}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-semibold ${phaseMeta.badgeClass}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${phaseMeta.dotClass}`} />
                          Logged: {formatBreakdownTag(diagnosedTag)}
                        </span>
                      );
                    })()}
                  </div>
                  <h3 className="mt-2 text-sm font-semibold text-[#141923]">
                    Diagnosed: {microDrill.category}
                  </h3>
                  <p className="text-xs text-[#525B6B] mt-1">{microDrill.scaffoldingHint}</p>
                  {microDrill.citation && (
                    <p className="text-[10px] text-[#64748B] mt-1 italic">
                      Research lens: {microDrill.citation}
                    </p>
                  )}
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
                {microDrill.targetPhrases.map((phrase, index) => {
                  const displayPhrase =
                    clozeTargetWords.length > 0
                      ? maskTargetWordsInChunk(phrase, clozeTargetWords)
                      : phrase;
                  return (
                    <div
                      key={`${phrase}_${index}`}
                      className="flex items-center justify-between gap-3 p-3 rounded-lg bg-white border border-[#D5E6E2] text-xs text-[#141923]"
                    >
                      <span>{displayPhrase}</span>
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
                  );
                })}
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
                      setQuickCheckRubric(null);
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
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                          quickCheckPassed
                            ? 'bg-[#EAF5F3] border border-[#B7E1DA] text-[#0F766E]'
                            : 'bg-[#FDF6EC] border border-[#F3D5A5] text-[#A1520B]'
                        }`}
                      >
                        {quickCheckPassed
                          ? 'Mastered'
                          : quickCheckRubric?.misconceptionTag &&
                              isBreakdownTag(quickCheckRubric.misconceptionTag)
                            ? `Focus: ${formatBreakdownTag(quickCheckRubric.misconceptionTag)}`
                            : 'Keep practicing'}
                      </span>
                    </div>
                    <p
                      className={`text-xs font-medium ${
                        quickCheckPassed ? 'text-[#0F766E]' : 'text-[#92400E]'
                      }`}
                    >
                      {quickCheckFeedback ||
                        (quickCheckPassed
                          ? 'Good work — you identified a useful cue.'
                          : `Try again. Hint: ${microDrill.scaffoldingHint}`)}
                    </p>
                  </div>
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
                  {existingSubmission ? 'Update Submission' : 'Submit Responses'}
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