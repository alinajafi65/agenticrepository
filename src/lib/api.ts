import { FALLBACK_PUBLIC_DOMAIN_LIBRARY } from '../data/seedData';
import type {
  ActivityBlock,
  AgentChatTurn,
  Assignment,
  CefrLevel,
  FeedbackDraft,
  ListeningMode,
  PreListeningScaffold,
  PublicDomainBook,
  Submission,
} from '../types';
import {
  buildEmptyStrengthsNotice,
  buildGroundedStrengths,
} from '../utils/agenticEngine';

async function postGeminiJson<T>(
  endpoint: string,
  body: Record<string, unknown>
): Promise<T | null> {
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!response.ok) return null;
    const data = (await response.json()) as T;
    return data ?? null;
  } catch {
    return null;
  }
}

async function postGeminiJsonWithStatus<T>(
  endpoint: string,
  body: Record<string, unknown>
): Promise<{ data: T | null; status: number }> {
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!response.ok) return { data: null, status: response.status };
    const data = (await response.json()) as T;
    return { data: data ?? null, status: response.status };
  } catch {
    return { data: null, status: 500 };
  }
}

const STOP_WORDS = new Set([
  'about', 'above', 'across', 'after', 'again', 'against', 'almost', 'alone', 'along',
  'already', 'although', 'always', 'among', 'another', 'anyone', 'anything', 'anyway',
  'around', 'asked', 'became', 'because', 'become', 'before', 'began', 'behind', 'being',
  'below', 'beneath', 'beside', 'better', 'between', 'beyond', 'called', 'cannot', 'closed',
  'coming', 'could', 'during', 'either', 'enough', 'every', 'everyone', 'everything', 'except',
  'fairly', 'father', 'first', 'found', 'from', 'further', 'getting', 'going', 'great',
  'have', 'having', 'heard', 'herself', 'himself', 'however', 'inside', 'instead', 'into',
  'itself', 'known', 'large', 'later', 'little', 'living', 'looked', 'looking', 'making',
  'matter', 'might', 'moment', 'money', 'morning', 'mostly', 'mother', 'myself', 'nearly',
  'neither', 'never', 'nothing', 'often', 'opened', 'other', 'others', 'outside', 'passed',
  'people', 'perhaps', 'place', 'places', 'please', 'point', 'pretty', 'professor', 'quite',
  'rather', 'really', 'replied', 'right', 'said', 'saying', 'second', 'seems', 'several',
  'shall', 'should', 'since', 'small', 'someone', 'something', 'sometimes', 'somewhere',
  'started', 'still', 'stood', 'story', 'taking', 'talking', 'that', 'their', 'theirs',
  'them', 'there', 'therefore', 'these', 'they', 'thing', 'things', 'think', 'thinking',
  'this', 'those', 'though', 'thought', 'three', 'through', 'times', 'today', 'together',
  'toward', 'towards', 'turned', 'under', 'until', 'using', 'usually', 'walked', 'wanted',
  'water', 'went', 'were', 'where', 'whereas', 'whether', 'which', 'while', 'whole',
  'whose', 'with', 'within', 'without', 'women', 'would', 'wrote', 'years', 'young',
  'yourself',
]);

function extractContentTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
}

function extractAnchorWords(excerptText: string, count = 3): { term: string; definition: string }[] {
  const properNouns = new Set<string>();
  const tokenRegex = /([A-Za-z][A-Za-z'-]*)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(excerptText)) !== null) {
    const word = match[1];
    if (!/^[A-Z]/.test(word)) continue;
    const before = excerptText.slice(0, match.index);
    const atSentenceStart =
      before.trim().length === 0 || /(?:[.!?]["'”’)]?\s*|\n\s*|["“‘])$/.test(before);
    if (!atSentenceStart) {
      properNouns.add(word.toLowerCase());
    }
  }

  const words = excerptText
    .replace(/[^a-zA-Z\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => {
      const lower = w.toLowerCase();
      if (lower.length < 5) return false;
      if (STOP_WORDS.has(lower)) return false;
      if (properNouns.has(lower)) return false;
      if (/^[A-Z]/.test(w) && /^[A-Z][a-z]+$/.test(w) && excerptText.indexOf(lower) === -1) {
        return false;
      }
      return true;
    });

  const unique: string[] = [];
  for (const w of words) {
    const lower = w.toLowerCase();
    if (!unique.some((u) => u.toLowerCase() === lower)) {
      unique.push(lower);
    }
    if (unique.length >= count) break;
  }

  return unique.map((term) => {
    const sentences = excerptText
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const matcher = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    const matchSentence = sentences.find((s) => matcher.test(s));
    let definition = `Listen for “${term}” in this passage.`;
    if (matchSentence) {
      let snippet = matchSentence;
      if (snippet.length > 115) {
        const cut = snippet.slice(0, 115);
        const lastSpace = cut.lastIndexOf(' ');
        snippet = `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trim()}…`;
      }
      definition = `In context: “${snippet}”`;
    }
    return { term, definition };
  });
}

interface ItemDiagnostic {
  taskTitle: string;
  prompt: string;
  studentResponse: string;
  status: 'empty' | 'off_topic_or_minimal' | 'partial' | 'substantive';
  matchedPassageWords: string[];
}

function evaluateSubmissionResponses(
  assignment: Assignment,
  submission: Submission
): {
  items: ItemDiagnostic[];
  substantiveCount: number;
  partialCount: number;
  offTopicOrMinimalCount: number;
  emptyCount: number;
} {
  const passageTokens = new Set(extractContentTokens(assignment.excerptText));
  const items: ItemDiagnostic[] = [];

  for (const block of assignment.activities) {
    if (block.questions && block.questions.length > 0) {
      for (const q of block.questions) {
        const raw = (submission.answers.comprehension[q.id] ?? '').trim();
        items.push(classifyResponse(block.title, q.question, raw, passageTokens, q.format === 'multiple_choice', q.correctAnswer));
      }
    } else if (block.clozeItems && block.clozeItems.length > 0) {
      for (const item of block.clozeItems) {
        const raw = (submission.answers.cloze[item.id] ?? '').trim();
        const isExact = raw.toLowerCase() === item.answer.trim().toLowerCase();
        items.push({
          taskTitle: block.title,
          prompt: item.sentenceWithBlank,
          studentResponse: raw,
          status: !raw ? 'empty' : isExact ? 'substantive' : 'off_topic_or_minimal',
          matchedPassageWords: isExact ? [item.answer] : [],
        });
      }
    } else if (block.type === 'gist') {
      const raw = (submission.answers.gist ?? '').trim();
      items.push(classifyResponse(block.title, block.prompt || block.instructions, raw, passageTokens, false));
    } else if (block.type === 'mainIdea') {
      const raw = (submission.answers.mainIdea ?? '').trim();
      items.push(classifyResponse(block.title, block.prompt || block.instructions, raw, passageTokens, false));
    } else if (block.type === 'reflection') {
      const raw = (submission.answers.reflection ?? '').trim();
      items.push(classifyResponse(block.title, block.prompt || block.instructions, raw, passageTokens, false));
    } else {
      const raw = (submission.answers.comprehension[block.id] ?? '').trim();
      items.push(classifyResponse(block.title, block.prompt || block.instructions, raw, passageTokens, false));
    }
  }

  return {
    items,
    substantiveCount: items.filter((i) => i.status === 'substantive').length,
    partialCount: items.filter((i) => i.status === 'partial').length,
    offTopicOrMinimalCount: items.filter((i) => i.status === 'off_topic_or_minimal').length,
    emptyCount: items.filter((i) => i.status === 'empty').length,
  };
}

function classifyResponse(
  taskTitle: string,
  prompt: string,
  rawResponse: string,
  passageTokens: Set<string>,
  isMcq: boolean,
  correctAnswer?: string
): ItemDiagnostic {
  if (!rawResponse) {
    return {
      taskTitle,
      prompt,
      studentResponse: '',
      status: 'empty',
      matchedPassageWords: [],
    };
  }

  if (isMcq) {
    const isRight =
      Boolean(correctAnswer) &&
      rawResponse.toLowerCase() === correctAnswer!.trim().toLowerCase();
    return {
      taskTitle,
      prompt,
      studentResponse: rawResponse,
      status: isRight ? 'substantive' : 'off_topic_or_minimal',
      matchedPassageWords: isRight ? [rawResponse] : [],
    };
  }

  const allWords = rawResponse.split(/\s+/).filter(Boolean);
  const responseTokens = extractContentTokens(rawResponse);
  const matchedPassageWords = responseTokens.filter((tok) => passageTokens.has(tok));

  // Catch placeholder / minimal / nonsense answers like "I went there", "go there", "idk", etc.
  if (allWords.length < 4 || (matchedPassageWords.length === 0 && allWords.length < 7)) {
    return {
      taskTitle,
      prompt,
      studentResponse: rawResponse,
      status: 'off_topic_or_minimal',
      matchedPassageWords,
    };
  }

  if (matchedPassageWords.length >= 2 && allWords.length >= 8) {
    return {
      taskTitle,
      prompt,
      studentResponse: rawResponse,
      status: 'substantive',
      matchedPassageWords,
    };
  }

  return {
    taskTitle,
    prompt,
    studentResponse: rawResponse,
    status: 'partial',
    matchedPassageWords,
  };
}

export async function searchPublicDomainBooks(params: {
  topic: string;
  cefrLevel: CefrLevel;
  mode: ListeningMode;
}): Promise<PublicDomainBook[]> {
  const q = params.topic.trim().toLowerCase();
  const matches = FALLBACK_PUBLIC_DOMAIN_LIBRARY.filter((book) => {
    if (!q) return true;
    const hay = `${book.title} ${book.author} ${book.topicMatch} ${book.excerptText}`.toLowerCase();
    return hay.includes(q);
  });

  const pool = matches.length > 0 ? matches : FALLBACK_PUBLIC_DOMAIN_LIBRARY;
  return pool.map((b) => ({
    ...b,
    cefrLevel: params.cefrLevel,
    recommendedMode: params.mode,
  }));
}

export async function collaboratePreListeningChat(params: {
  passageId?: string;
  title: string;
  cefrLevel: CefrLevel;
  mode: ListeningMode;
  excerptText: string;
  currentPreListening: PreListeningScaffold;
  chatHistory: AgentChatTurn[];
  teacherMessage: string;
}): Promise<{
  agentReply: string;
  updatedPreListening: PreListeningScaffold;
  quickOptions: string[];
  usedFallback?: boolean;
  fallbackReason?: string;
}> {
  const msg = params.teacherMessage.trim();

  const explicitlyDisables =
    /\b(disable|turn off|no pre-?listening|without pre-?listening|skip pre-?listening|cold listen(ing)?)\b/i.test(
      msg
    ) && !/\b(enable|re-?enable|turn on|replace|create|build|add|make|keep)\b/i.test(msg);

  if (explicitlyDisables) {
    return {
      agentReply:
        'Pre-listening is now turned off so students begin directly with the audio player (cold listening). You can toggle Pre-Listening Enabled back on anytime.',
      updatedPreListening: {
        ...params.currentPreListening,
        enabled: false,
      },
      quickOptions: [
        'Re-enable a 2-step Perspective-Shift warm-up',
        'Add 3 key vocabulary cues before listening',
        'Keep a short 2-sentence warm-up',
      ],
    };
  }

  const { data: aiResult, status } = await postGeminiJsonWithStatus<{
    agentReply: string;
    strategy: string;
    title: string;
    prompt: string;
    keyVocabulary: { term: string; definition: string }[];
    quickOptions: string[];
    fallback?: boolean;
    reason?: string;
  }>('/api/gemini/pre-listening', {
    passageId: params.passageId || params.title,
    title: params.title,
    cefrLevel: params.cefrLevel,
    mode: params.mode,
    excerptText: params.excerptText,
    currentPreListening: params.currentPreListening,
    teacherMessage: msg,
  });

  const isRateLimited =
    status === 429 || aiResult?.reason === 'rate_limited';

  if (aiResult && !aiResult.fallback && !isRateLimited && aiResult.prompt) {
    const cleanOptions = Array.isArray(aiResult.quickOptions)
      ? aiResult.quickOptions.filter(
          (opt) =>
            typeof opt === 'string' &&
            !/\b(post-listening|cloze|detail comprehension|gist summary|inference task)\b/i.test(opt)
        )
      : [];
    return {
      agentReply:
        aiResult.agentReply ||
        `Updated the pre-listening warm-up for "${params.title}" based on your instructions.`,
      updatedPreListening: {
        enabled: true,
        strategy: aiResult.strategy || 'Teacher-Co-Designed Warm-Up',
        title: (aiResult.title || `Pre-Listening: ${params.title}`)
          .replace(/^\s*Teacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gim, '')
          .replace(/^\s*Focus\s*:\s*[^.\n]*[.?!]\s*/gim, '')
          .replace(/^[\s):.,;—–-]+/, '')
          .trim(),
        prompt: aiResult.prompt
          .replace(/^\s*Teacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gim, '')
          .replace(/\bTeacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gi, '')
          .replace(/^\s*Focus\s*:\s*[^.\n]*[.?!]\s*/gim, '')
          .replace(/\band\s+follow\s+your\s+teacher['’]s\s+prompt\s*:.*$/gim, 'before you listen.')
          .replace(/^[\s):.,;—–-]+/, '')
          .trim(),
        keyVocabulary:
          Array.isArray(aiResult.keyVocabulary) && aiResult.keyVocabulary.length > 0
            ? aiResult.keyVocabulary
            : params.currentPreListening.keyVocabulary?.length
              ? params.currentPreListening.keyVocabulary
              : extractAnchorWords(params.excerptText, 3),
      },
      quickOptions:
        cleanOptions.length > 0
          ? cleanOptions.slice(0, 3)
          : [
              'Simplify instructions to two short sentences',
              'Add one more key vocabulary gloss from the passage',
              'Turn off pre-listening (students listen cold)',
            ],
      usedFallback: false,
    };
  }

  const anchors =
    params.currentPreListening.keyVocabulary?.length > 0
      ? params.currentPreListening.keyVocabulary
      : extractAnchorWords(params.excerptText, 3);

  const isPerspective = /perspective|eyewitness|tension|1\s*[-–to]+\s*5|rate/i.test(msg);
  const isVocabFocus = /vocab|word|gloss|anchor/i.test(msg);

  let strategy = 'Guided Schema Activation';
  let title = `Pre-Listening Warm-Up: ${params.title}`;
  let prompt = `Before listening to "${params.title}", preview the key words below and predict two details you expect to hear in the opening scene.`;

  if (isPerspective) {
    strategy = 'Perspective-Shift & Tension Rating';
    title = `Perspective-Shift Warm-Up: ${params.title}`;
    const wordList = anchors.map((a) => `"${a.term}"`).join(', ');
    prompt = `Step 1: Rate the emotional tension of these 3 cues from the passage (${wordList}) on a scale from 1 (calm) to 5 (high tension).\nStep 2: Imagine you are an eyewitness watching the opening scene unfold—write one question you would ask before pressing play.`;
  } else if (isVocabFocus) {
    strategy = 'Lexical Prediction';
    title = `Key Vocabulary & Prediction: ${params.title}`;
    prompt = `Preview the 3 anchor words below from "${params.title}". In two sentences, predict the central situation or conflict you expect to hear in the recording.`;
  }

  return {
    agentReply: `I’ve updated the pre-listening stage (${strategy}) with ${anchors.length} fallback cues (click Retry for AI definitions).`,
    updatedPreListening: {
      enabled: true,
      strategy,
      title,
      prompt,
      keyVocabulary: anchors,
    },
    quickOptions: [
      'Simplify instructions to two short sentences',
      'Add one more vocabulary clue from the excerpt',
      'Turn off pre-listening (students listen cold)',
    ],
    usedFallback: true,
    fallbackReason:
      isRateLimited
        ? 'Pre-listening service hit a rate limit (HTTP 429). Showing fallback warm-up text.'
        : 'Pre-listening service was unavailable. Showing fallback warm-up text.',
  };
}

export async function collaboratePostListeningChat(params: {
  title: string;
  cefrLevel: CefrLevel;
  mode: ListeningMode;
  excerptText: string;
  currentActivities: ActivityBlock[];
  chatHistory: AgentChatTurn[];
  teacherMessage: string;
}): Promise<{
  agentReply: string;
  updatedActivities: ActivityBlock[];
  quickOptions: string[];
}> {
  const msg = params.teacherMessage.trim();

  const aiResult = await postGeminiJson<{
    agentReply: string;
    activities: ActivityBlock[];
    quickOptions: string[];
  }>('/api/gemini/post-listening', {
    title: params.title,
    cefrLevel: params.cefrLevel,
    mode: params.mode,
    excerptText: params.excerptText,
    currentActivities: params.currentActivities,
    teacherMessage: msg,
  });

  if (aiResult && Array.isArray(aiResult.activities) && aiResult.activities.length > 0) {
    const cleanPromptField = (val: string) =>
      val
        .replace(/^\s*Teacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gim, '')
        .replace(/\bTeacher\s+Focus\s*\((?:[^()]|\([^)]*\))*\)\s*:?\s*/gi, '')
        .replace(/^\s*Focus\s*:\s*[^.\n]*[.?!]\s*/gim, '')
        .replace(/\bFocus\s*:\s*Replace\s+the\s+current\b[^.\n]*[.?!]?/gi, '')
        .replace(/^[\s):.,;—–-]+/, '')
        .trim();
    return {
      agentReply:
        aiResult.agentReply ||
        `Updated ${aiResult.activities.length} post-listening task(s) for "${params.title}".`,
      updatedActivities: aiResult.activities.map((act) => ({
        ...act,
        title: typeof act.title === 'string' ? cleanPromptField(act.title) || act.title : act.title,
        instructions:
          typeof act.instructions === 'string'
            ? cleanPromptField(act.instructions)
            : act.instructions,
        ...(typeof act.prompt === 'string' ? { prompt: cleanPromptField(act.prompt) } : {}),
      })),
      quickOptions:
        Array.isArray(aiResult.quickOptions) && aiResult.quickOptions.length > 0
          ? aiResult.quickOptions
          : [
              'Add a form-focused noticing question on verb stance',
              'Add a counter-factual inference prompt',
              'Include a 1-sentence gist summary check',
            ],
    };
  }

  const stamp = Date.now();
  const blocks: ActivityBlock[] = [];

  if (/notic|verb|hedg|grammar|form|stance/i.test(msg)) {
    blocks.push({
      id: `act_notice_${stamp}`,
      type: 'custom',
      title: 'Form-Focused Noticing: Verbs & Stance',
      instructions:
        'Listen closely to how actions, perceptions, or uncertainty are framed in the spoken passage.',
      questions: [
        {
          id: `q_notice_${stamp}`,
          format: 'short_answer',
          question: `Identify two reporting, perception, or action verbs (or hedging expressions) you heard in "${params.title}", and explain what each reveals about the speaker's certainty.`,
          correctAnswer:
            'Student identifies two verbs/expressions from the excerpt and interprets epistemic stance.',
        },
      ],
    });
  }

  if (/counter-?factual|twist|differently|what if|infer/i.test(msg)) {
    blocks.push({
      id: `act_cf_${stamp}`,
      type: 'comprehension',
      title: 'Counter-Factual Twist & Inference',
      instructions: 'Use evidence from the recording to reason through an alternative outcome.',
      questions: [
        {
          id: `q_cf_${stamp}`,
          format: 'short_answer',
          question: `How would the events in "${params.title}" have unfolded differently if the main figure had ignored the first clue or turning point in the scene?`,
          correctAnswer:
            'Student cites specific details from the audio to justify an alternative outcome.',
        },
      ],
    });
  }

  if (/cloze|blank|gap/i.test(msg)) {
    const firstSentence =
      params.excerptText.split(/[.!?]/)[0]?.trim() ||
      'Listen carefully to complete the missing keyword from the passage.';
    const words = firstSentence.split(/\s+/);
    const targetIdx = Math.max(1, Math.min(words.length - 1, Math.floor(words.length / 2)));
    const targetWord = words[targetIdx].replace(/[^a-zA-Z-]/g, '') || 'journey';
    const blanked = words.map((w, idx) => (idx === targetIdx ? '______' : w)).join(' ');

    blocks.push({
      id: `act_cloze_${stamp}`,
      type: 'cloze',
      title: 'Close-Listening Gap Fill',
      instructions: 'Type the exact word spoken in the recording.',
      clozeItems: [
        {
          id: `cl_${stamp}`,
          sentenceWithBlank: `${blanked}.`,
          answer: targetWord,
          hint: `Starts with "${targetWord[0]}" (${targetWord.length} letters)`,
        },
      ],
    });
  }

  if (blocks.length === 0) {
    blocks.push(
      {
        id: `act_comp_${stamp}`,
        type: 'comprehension',
        title: 'Detail & Inference Check',
        instructions: 'Respond using specific evidence from the audio recording.',
        questions: [
          {
            id: `q_comp_${stamp}`,
            format: 'short_answer',
            question: `Based on "${params.title}", what key detail or shift in tone stands out most, and why?`,
            correctAnswer: 'Student accurately references spoken details from the excerpt.',
          },
        ],
      },
      {
        id: `act_gist_${stamp}`,
        type: 'gist',
        title: 'Getting the Gist',
        instructions: 'Summarize the central message in 1–2 sentences.',
        prompt: `In your own words, what is the main takeaway of this passage from "${params.title}"?`,
      }
    );
  }

  return {
    agentReply: `I’ve built ${blocks.length} interactive post-listening task(s) tailored to your instructions. Every task includes an active response area for students.`,
    updatedActivities: blocks,
    quickOptions: [
      'Add a critical-thinking question about narrator reliability',
      'Add a close-listening gap-fill (cloze) item',
      'Keep only open-ended analytical prompts',
    ],
  };
}

export async function generateFeedbackDraft(params: {
  assignment: Assignment;
  submission: Submission;
}): Promise<{
  draftFeedback: string;
  strengths: string[];
  growthAreas: string[];
  recommendTranscriptHint: boolean;
  transcriptHintReason: string;
  nextStepRecommendation: FeedbackDraft['nextStepRecommendation'];
}> {
  const { assignment, submission } = params;
  const diag = evaluateSubmissionResponses(assignment, submission);

  const aiResult = await postGeminiJson<{
    draftFeedback: string;
    strengths: string[];
    growthAreas: string[];
    recommendTranscriptHint: boolean;
    transcriptHintReason: string;
    nextStepRecommendation: FeedbackDraft['nextStepRecommendation'];
  }>('/api/gemini/draft-feedback', {
    mode: 'diagnose',
    assignment: {
      title: assignment.title,
      excerptText: assignment.excerptText,
      activities: assignment.activities,
      cefrLevel: assignment.cefrLevel,
      mode: assignment.mode,
      topic: assignment.topic,
    },
    submission: {
      studentName: submission.studentName,
      replayCount: submission.replayCount,
      fullReplayCount: submission.fullReplayCount,
      sentenceLoopCount: submission.sentenceLoopCount,
      sentenceReplayCounts: submission.sentenceReplayCounts,
      slowSpeedSelections: submission.slowSpeedSelections,
      playbackSpeedUsed: submission.playbackSpeedUsed,
      minutesListened: submission.minutesListened,
      audioProgressPercent: submission.audioProgressPercent,
      transcriptUsed: submission.transcriptUsed,
      autoScore: submission.autoScore,
      openResponseGrades: submission.openResponseGrades,
      answers: submission.answers,
    },
    automatedDiagnosticSummary: diag,
  });

  if (aiResult && aiResult.draftFeedback) {
    return aiResult;
  }

  // Deterministic evidence-based SLA feedback when offline or without API key
  const groundedStrengths = buildGroundedStrengths({
    assignment,
    submission,
    scorePercent: submission.autoScore >= 0 ? submission.autoScore : undefined,
  });
  const emptyNotice = buildEmptyStrengthsNotice({
    assignment,
    submission,
    scorePercent: submission.autoScore >= 0 ? submission.autoScore : undefined,
  });

  const needsRedo =
    diag.substantiveCount === 0 &&
    (diag.offTopicOrMinimalCount > 0 || diag.emptyCount > 0);

  if (needsRedo) {
    const sampleQuotes = diag.items
      .filter((i) => i.studentResponse)
      .slice(0, 2)
      .map((i) => `"${i.studentResponse}"`)
      .join(' and ');

    const missedTasks = diag.items
      .map((i) => i.taskTitle)
      .filter((v, idx, arr) => arr.indexOf(v) === idx)
      .join(' and ');

    return {
      draftFeedback: `${submission.studentName}, your current written responses for "${assignment.title}"${
        sampleQuotes ? ` (${sampleQuotes})` : ''
      } are too brief and do not connect to the events, characters, or language in the recording. ${emptyNotice} Please re-listen and revise your answers for ${missedTasks} using complete sentences and specific examples from the passage.`,
      strengths: groundedStrengths,
      growthAreas: diag.items.map((item) =>
        item.studentResponse
          ? `${item.taskTitle}: "${item.studentResponse}" does not address the prompt or cite evidence from "${assignment.title}".`
          : `${item.taskTitle}: No response submitted yet—provide a complete answer grounded in the passage.`
      ),
      recommendTranscriptHint: true,
      transcriptHintReason:
        'Student responses were off-topic or minimal; unlocking the transcript hint will help them locate exact words and details before revising.',
      nextStepRecommendation: {
        title: `${assignment.title} — Guided Re-Listening`,
        author: assignment.author,
        cefrLevel: assignment.cefrLevel,
        mode: 'intensive',
        topic: assignment.topic,
        rationale: `Supports ${submission.studentName} in re-examining "${assignment.title}" with transcript scaffolding before advancing.`,
      },
    };
  }

  if (diag.partialCount > 0 || diag.offTopicOrMinimalCount > 0 || diag.emptyCount > 0) {
    const matchedWords = Array.from(
      new Set(diag.items.flatMap((i) => i.matchedPassageWords))
    ).slice(0, 4);

    const weakItems = diag.items.filter(
      (i) => i.status === 'off_topic_or_minimal' || i.status === 'empty'
    );

    return {
      draftFeedback: `${submission.studentName}, your submission for "${assignment.title}" includes some relevant details${
        matchedWords.length > 0 ? ` (such as ${matchedWords.map((w) => `"${w}"`).join(', ')})` : ''
      }. To strengthen your work, expand your response${
        weakItems.length > 0 ? ` on ${weakItems.map((w) => w.taskTitle).join(' & ')}` : ''
      } with specific evidence from the recording.`,
      strengths: groundedStrengths,
      growthAreas: diag.items
        .filter((i) => i.status !== 'substantive')
        .map((i) =>
          i.studentResponse
            ? `${i.taskTitle}: Expand "${i.studentResponse}" with specific details and reasoning from the passage.`
            : `${i.taskTitle}: Complete this prompt using evidence from the recording.`
        ),
      recommendTranscriptHint: diag.offTopicOrMinimalCount > 0,
      transcriptHintReason:
        'Unlocking the transcript can help verify exact phrasing for the incomplete task(s).',
      nextStepRecommendation: {
        title: `${assignment.topic} — Close-Listening Practice`,
        author: assignment.author,
        cefrLevel: assignment.cefrLevel,
        mode: 'intensive',
        topic: assignment.topic,
        rationale: `Reinforces detail extraction and form-focused noticing at CEFR ${assignment.cefrLevel}.`,
      },
    };
  }

  const citedTerms = Array.from(
    new Set(diag.items.flatMap((i) => i.matchedPassageWords))
  ).slice(0, 4);

  return {
    draftFeedback: `${submission.studentName}, your responses on "${assignment.title}" reference specific details from the recording${
      citedTerms.length > 0 ? ` (${citedTerms.map((w) => `"${w}"`).join(', ')})` : ''
    } and address the post-listening prompts.${
      groundedStrengths.length === 0 ? ` ${emptyNotice}` : ''
    } As a next step, try a longer extensive listening passage at CEFR ${assignment.cefrLevel}.`,
    strengths: groundedStrengths,
    growthAreas: [
      'Continue analyzing how subtle shifts in verb choice signal speaker attitude or urgency.',
    ],
    recommendTranscriptHint: false,
    transcriptHintReason:
      'Student demonstrated accurate detail recall from the audio; transcript hint not required.',
    nextStepRecommendation: {
      title: `${assignment.topic} — Extensive Listening Extension`,
      author: assignment.author,
      cefrLevel: assignment.cefrLevel,
      mode: 'extensive',
      topic: assignment.topic,
      rationale: `Extends listening fluency in ${assignment.topic} following accurate responses on "${assignment.title}".`,
    },
  };
}

export async function collaborateFeedbackChat(params: {
  assignment: Assignment;
  submission: Submission;
  currentDraft: FeedbackDraft;
  chatHistory: AgentChatTurn[];
  teacherMessage: string;
}): Promise<{
  agentReply: string;
  updatedDraft: FeedbackDraft;
  quickOptions: string[];
}> {
  const msg = params.teacherMessage.trim();
  const unlockHint =
    /\b(unlock|show|allow|enable|grant)\b.*\btranscript\b/i.test(msg)
      ? true
      : /\b(hide|keep.*hidden|lock|disable)\b.*\btranscript\b/i.test(msg)
        ? false
        : params.currentDraft.recommendTranscriptHint;

  const warmer = /\b(warm|encourag|supportive|gentle)\b/i.test(msg);
  const firmer = /\b(firm|strict|direct|redo|resubmit|off-?task|nonsense)\b/i.test(msg);

  const aiResult = await postGeminiJson<{
    agentReply: string;
    draftFeedback: string;
    strengths: string[];
    growthAreas: string[];
    recommendTranscriptHint: boolean;
    transcriptHintReason: string;
    quickOptions: string[];
  }>('/api/gemini/draft-feedback', {
    mode: 'refine_feedback',
    assignment: {
      title: params.assignment.title,
      excerptText: params.assignment.excerptText,
      cefrLevel: params.assignment.cefrLevel,
    },
    submission: {
      studentName: params.submission.studentName,
      answers: params.submission.answers,
    },
    currentDraft: params.currentDraft,
    teacherMessage: msg,
  });

  if (aiResult && aiResult.draftFeedback) {
    return {
      agentReply: aiResult.agentReply || 'Updated the student feedback card below.',
      updatedDraft: {
        ...params.currentDraft,
        draftFeedback: aiResult.draftFeedback,
        strengths: aiResult.strengths ?? params.currentDraft.strengths,
        growthAreas: aiResult.growthAreas ?? params.currentDraft.growthAreas,
        recommendTranscriptHint:
          typeof aiResult.recommendTranscriptHint === 'boolean'
            ? aiResult.recommendTranscriptHint
            : unlockHint,
        transcriptHintReason:
          aiResult.transcriptHintReason || params.currentDraft.transcriptHintReason,
        updatedAt: new Date().toISOString(),
      },
      quickOptions:
        aiResult.quickOptions ?? [
          'Ask the student to revise and resubmit with story examples',
          'Unlock the transcript hint for this student',
          'Keep feedback concise and actionable',
        ],
    };
  }

  let revisedText = params.currentDraft.draftFeedback;
  if (warmer) {
    revisedText = `Hi ${params.submission.studentName}—I appreciate you listening through "${params.assignment.title}". Right now, your written answers don't yet show what happened in the story or answer the questions fully. Take another listen with fresh ears (and use the transcript if unlocked) so you can share specific details from the passage—I know you can do it!`;
  } else if (firmer) {
    revisedText = `${params.submission.studentName}, your submitted responses for "${params.assignment.title}" do not address the prompts or reference the audio passage. Please re-listen carefully, write complete answers supported by details from the recording, and resubmit.`;
  } else {
    revisedText = `${params.currentDraft.draftFeedback} On your next listen, focus on key transition cues and specific supporting details from the passage.`;
  }

  return {
    agentReply: `I’ve updated the feedback draft${
      unlockHint !== params.currentDraft.recommendTranscriptHint
        ? unlockHint
          ? ' and set the transcript hint to unlock upon release'
          : ' and kept the transcript hidden'
        : ''
    }.`,
    updatedDraft: {
      ...params.currentDraft,
      draftFeedback: revisedText,
      recommendTranscriptHint: unlockHint,
      updatedAt: new Date().toISOString(),
    },
    quickOptions: [
      'Make the tone warmer while still asking for a revision',
      'Unlock the transcript hint for this student',
      'Ask the student directly to revise and resubmit',
    ],
  };
}