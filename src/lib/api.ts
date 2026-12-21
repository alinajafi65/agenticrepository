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

const GEMINI_API_KEY = (import.meta.env.VITE_GEMINI_API_KEY as string | undefined)?.trim();
const GEMINI_MODEL = 'gemini-2.5-flash';

async function callGeminiJson<T>(systemInstruction: string, userPrompt: string): Promise<T | null> {
  if (!GEMINI_API_KEY) return null;

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(
        GEMINI_API_KEY
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.35,
            responseMimeType: 'application/json',
          },
        }),
      }
    );

    if (!response.ok) return null;
    const data = await response.json();
    const rawText: string | undefined = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return null;
    return JSON.parse(rawText) as T;
  } catch {
    return null;
  }
}

const STOP_WORDS = new Set([
  'about', 'after', 'again', 'although', 'among', 'because', 'before', 'beneath',
  'between', 'could', 'during', 'every', 'first', 'found', 'their', 'there', 'these',
  'those', 'through', 'under', 'until', 'where', 'whether', 'which', 'while', 'would',
  'wrote', 'years', 'across', 'along', 'around', 'being', 'fairly', 'everyone', 'went',
  'have', 'from', 'that', 'this', 'with', 'they', 'them', 'were', 'said', 'into',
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
  const words = excerptText
    .replace(/[^a-zA-Z\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 5 && !STOP_WORDS.has(w.toLowerCase()));

  const unique: string[] = [];
  for (const w of words) {
    const lower = w.toLowerCase();
    if (!unique.some((u) => u.toLowerCase() === lower)) {
      unique.push(w);
    }
    if (unique.length >= count) break;
  }

  return unique.map((term) => ({
    term,
    definition: `Key lexical cue from the listening passage ("${term.toLowerCase()}").`,
  }));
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
        'Continue to Post-Listening tasks',
      ],
    };
  }

  const aiResult = await callGeminiJson<{
    agentReply: string;
    strategy: string;
    title: string;
    prompt: string;
    keyVocabulary: { term: string; definition: string }[];
    quickOptions: string[];
  }>(
    'You are an expert SLA and L2 listening curriculum co-designer. Tailor the pre-listening scaffold strictly to the teacher instruction and audio passage. Return valid JSON with keys: agentReply, strategy, title, prompt, keyVocabulary (array of {term, definition}), quickOptions (array of 3 short strings).',
    JSON.stringify({
      lessonTitle: params.title,
      cefrLevel: params.cefrLevel,
      mode: params.mode,
      excerptText: params.excerptText,
      currentPreListening: params.currentPreListening,
      teacherInstruction: msg,
    })
  );

  if (aiResult && aiResult.prompt) {
    return {
      agentReply:
        aiResult.agentReply ||
        `Updated the pre-listening warm-up for "${params.title}" based on your instructions.`,
      updatedPreListening: {
        enabled: true,
        strategy: aiResult.strategy || 'Teacher-Co-Designed Warm-Up',
        title: aiResult.title || `Pre-Listening: ${params.title}`,
        prompt: aiResult.prompt,
        keyVocabulary:
          Array.isArray(aiResult.keyVocabulary) && aiResult.keyVocabulary.length > 0
            ? aiResult.keyVocabulary
            : params.currentPreListening.keyVocabulary?.length
              ? params.currentPreListening.keyVocabulary
              : extractAnchorWords(params.excerptText, 3),
      },
      quickOptions:
        Array.isArray(aiResult.quickOptions) && aiResult.quickOptions.length > 0
          ? aiResult.quickOptions
          : [
              'Simplify instructions to two short sentences',
              'Add one more key vocabulary gloss from the passage',
              'Turn off pre-listening (students listen cold)',
            ],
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
  let prompt = `Before listening to "${params.title}", review the key terms below and follow your teacher's prompt: ${msg}`;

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
    agentReply: `I’ve updated the pre-listening stage (${strategy}) and kept it active on the student preview. You can refine any wording below or continue to post-listening.`,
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

  const aiResult = await callGeminiJson<{
    agentReply: string;
    activities: ActivityBlock[];
    quickOptions: string[];
  }>(
    'You are an expert L2 listening assessment designer. Create or revise post-listening activities based on the teacher instruction and audio passage. Every activity must require active student text/choice input (never passive checkboxes). Return valid JSON with keys: agentReply, activities (array of ActivityBlock), quickOptions (array of 3 strings).',
    JSON.stringify({
      lessonTitle: params.title,
      cefrLevel: params.cefrLevel,
      mode: params.mode,
      excerptText: params.excerptText,
      currentActivities: params.currentActivities,
      teacherInstruction: msg,
    })
  );

  if (aiResult && Array.isArray(aiResult.activities) && aiResult.activities.length > 0) {
    return {
      agentReply:
        aiResult.agentReply ||
        `Updated ${aiResult.activities.length} post-listening task(s) for "${params.title}".`,
      updatedActivities: aiResult.activities,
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

  const aiResult = await callGeminiJson<{
    draftFeedback: string;
    strengths: string[];
    growthAreas: string[];
    recommendTranscriptHint: boolean;
    transcriptHintReason: string;
    nextStepRecommendation: FeedbackDraft['nextStepRecommendation'];
  }>(
    'You are a candid, rigorous Second Language Acquisition (SLA) teacher assistant evaluating student listening responses against the exact audio transcript and task prompts. NEVER praise off-topic, minimal, placeholder, or nonsensical responses (such as "I went there" or "go there") as thoughtful or accurate. If responses are off-task, too short, or lack evidence from the passage, state that clearly and kindly, quote what the student wrote, explain what specific evidence from the passage is missing, and recommend unlocking the transcript hint. Return valid JSON with keys: draftFeedback, strengths (string[]), growthAreas (string[]), recommendTranscriptHint (boolean), transcriptHintReason (string), nextStepRecommendation ({title, author, cefrLevel, mode, topic, rationale}).',
    JSON.stringify({
      assignmentTitle: assignment.title,
      passageTranscript: assignment.excerptText,
      tasks: assignment.activities,
      studentName: submission.studentName,
      telemetry: {
        replays: submission.replayCount,
        speed: submission.playbackSpeedUsed,
        minutes: submission.minutesListened,
      },
      studentAnswers: submission.answers,
      automatedDiagnosticSummary: diag,
    })
  );

  if (aiResult && aiResult.draftFeedback) {
    return aiResult;
  }

  // Deterministic evidence-based SLA feedback when offline or without API key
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
      draftFeedback: `${submission.studentName}, thank you for completing the audio session on "${assignment.title}" (${submission.replayCount} replay(s) at ${submission.playbackSpeedUsed}x speed). However, your current written responses${
        sampleQuotes ? ` (${sampleQuotes})` : ''
      } are too brief and do not connect to the events, characters, or language in the recording. Please re-listen and revise your answers for ${missedTasks} using complete sentences and specific examples from the passage.`,
      strengths: [
        `Completed the listening playback (${submission.replayCount} replay(s) at ${submission.playbackSpeedUsed}x speed), though written answers do not yet reflect comprehension of the recording.`,
      ],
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
      draftFeedback: `Good start on "${assignment.title}", ${submission.studentName}—you captured key details from the passage${
        matchedWords.length > 0 ? ` (such as ${matchedWords.map((w) => `"${w}"`).join(', ')})` : '' }. To strengthen your submission, expand your response${ weakItems.length > 0 ? ` on ${weakItems.map((w) => w.taskTitle).join(' & ')}` : ''
      } with specific verbs or evidence from the narration.`,
      strengths: [
        matchedWords.length > 0
          ? `Connected parts of the response to passage vocabulary (${matchedWords.join(', ')}).`
          : `Used ${submission.replayCount} replay(s) at ${submission.playbackSpeedUsed}x speed to work through the audio.`,
      ],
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
    draftFeedback: `Strong analytical work on "${assignment.title}", ${submission.studentName}. Your responses accurately reference details from the recording${
      citedTerms.length > 0 ? ` (${citedTerms.map((w) => `"${w}"`).join(', ')})` : ''
    } and directly address the post-listening prompts. As a next step, challenge yourself with a longer extensive listening passage at CEFR ${assignment.cefrLevel}.`,
    strengths: [
      'Directly answered every post-listening prompt with specific evidence from the audio.',
      `Effective listening self-regulation (${submission.replayCount} replay(s) at ${submission.playbackSpeedUsed}x speed).`,
    ],
    growthAreas: [
      'Continue analyzing how subtle shifts in verb choice signal speaker attitude or urgency.',
    ],
    recommendTranscriptHint: false,
    transcriptHintReason:
      'Student demonstrated solid comprehension directly from the audio; transcript hint not required.',
    nextStepRecommendation: {
      title: `${assignment.topic} — Extensive Listening Extension`,
      author: assignment.author,
      cefrLevel: assignment.cefrLevel,
      mode: 'extensive',
      topic: assignment.topic,
      rationale: `Extends listening fluency in ${assignment.topic} following strong comprehension on "${assignment.title}".`,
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

  const aiResult = await callGeminiJson<{
    agentReply: string;
    draftFeedback: string;
    strengths: string[];
    growthAreas: string[];
    recommendTranscriptHint: boolean;
    transcriptHintReason: string;
    quickOptions: string[];
  }>(
    'You refine formative L2 teacher feedback drafts based on teacher instructions while remaining completely honest about whether the student answers actually addressed the listening passage. Return valid JSON with keys: agentReply, draftFeedback, strengths, growthAreas, recommendTranscriptHint, transcriptHintReason, quickOptions.',
    JSON.stringify({
      assignmentTitle: params.assignment.title,
      passageTranscript: params.assignment.excerptText,
      studentName: params.submission.studentName,
      studentAnswers: params.submission.answers,
      currentDraft: params.currentDraft,
      teacherMessage: msg,
    })
  );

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
    revisedText = `${params.currentDraft.draftFeedback} Note from teacher: ${msg}`;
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