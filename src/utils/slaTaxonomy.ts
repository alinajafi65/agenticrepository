import type { BreakdownTag, CefrLevel } from '../types';

export type SlaPhaseId =
  | 'perception_decoding'
  | 'parsing_working_memory'
  | 'utilization_pragmatics'
  | 'metacognitive_affective';

export interface SlaPhaseMeta {
  id: SlaPhaseId;
  label: string;
  shortLabel: string;
  citation: string;
  badgeClass: string;
  dotClass: string;
  borderClass: string;
  description: string;
}

export interface SlaTagMeta {
  id: BreakdownTag;
  phase: SlaPhaseId;
  label: string;
  shortLabel: string;
  citation: string;
  description: string;
  strategyHint: string;
  drillPromptTemplate: string;
  drillTargetFocus: string;
  defaultDirection: 'down' | 'hold' | 'up';
}

export const SLA_PHASES: Record<SlaPhaseId, SlaPhaseMeta> = {
  perception_decoding: {
    id: 'perception_decoding',
    label: 'Perception & Decoding',
    shortLabel: 'Perception',
    citation: 'Field (2003, 2008); Goh (2000)',
    badgeClass: 'bg-[#DBEAFE] border-[#93C5FD] text-[#1E3A8A]',
    dotClass: 'bg-[#2563EB]',
    borderClass: 'border-[#93C5FD]',
    description: 'Acoustic signal recognition, word boundaries, connected speech, and prosody.',
  },
  parsing_working_memory: {
    id: 'parsing_working_memory',
    label: 'Parsing & Working Memory',
    shortLabel: 'Parsing',
    citation: 'Anderson (1995); Field (2019)',
    badgeClass: 'bg-[#EDE9FE] border-[#C4B5FD] text-[#5B21B6]',
    dotClass: 'bg-[#7C3AED]',
    borderClass: 'border-[#C4B5FD]',
    description: 'Syntactic chunking, memory retention across clauses, cohesion, and signposting.',
  },
  utilization_pragmatics: {
    id: 'utilization_pragmatics',
    label: 'Utilization & Pragmatics',
    shortLabel: 'Utilization',
    citation: 'Vandergrift & Goh (2012); Anderson (1995)',
    badgeClass: 'bg-[#FDF6EC] border-[#F3D5A5] text-[#92400E]',
    dotClass: 'bg-[#D97706]',
    borderClass: 'border-[#F3D5A5]',
    description: 'Vocabulary meaning, implicit inference, speaker stance, and cultural schema.',
  },
  metacognitive_affective: {
    id: 'metacognitive_affective',
    label: 'Metacognitive & Affective',
    shortLabel: 'Metacognitive',
    citation: 'Vandergrift & Goh (2012); Goh (2000)',
    badgeClass: 'bg-[#EAF5F3] border-[#B7E1DA] text-[#0F766E]',
    dotClass: 'bg-[#0F766E]',
    borderClass: 'border-[#B7E1DA]',
    description: 'Monitoring pace, avoiding premature guessing, anxiety control, and replay habits.',
  },
};

export const SLA_PHASE_ORDER: SlaPhaseId[] = [
  'perception_decoding',
  'parsing_working_memory',
  'utilization_pragmatics',
  'metacognitive_affective',
];

/**
 * Full 21-tag SLA/TESOL listening diagnostic taxonomy (plus legacy `weak_forms` alias
 * mapped into Perception & Decoding so existing learnerProfiles documents stay valid).
 */
export const SLA_TAG_CATALOG: Record<BreakdownTag, SlaTagMeta> = {
  // Phase 1: Perception & Decoding
  phoneme_discrimination: {
    id: 'phoneme_discrimination',
    phase: 'perception_decoding',
    label: 'Phoneme Discrimination',
    shortLabel: 'Phonemes',
    citation: 'Field (2008)',
    description: 'Confusing similar spoken sounds or minimal pairs (e.g., ship/sheep, light/right).',
    strategyHint: 'Replay the sentence at 0.85x and compare the contrasting vowel or consonant sound aloud.',
    drillPromptTemplate: 'Which sound contrast helped you separate the target word from a similar word?',
    drillTargetFocus: 'Contrast minimal-pair vowels and consonants in real sentence context.',
    defaultDirection: 'hold',
  },
  word_segmentation: {
    id: 'word_segmentation',
    phase: 'perception_decoding',
    label: 'Word Segmentation',
    shortLabel: 'Segmentation',
    citation: 'Field (2003); Goh (2000)',
    description: 'Difficulty splitting a continuous stream of speech into separate words.',
    strategyHint: 'Pause after a short phrase and count the content words before checking spelling.',
    drillPromptTemplate: 'Break the phrase into separate words and underline the main stressed word.',
    drillTargetFocus: 'Mark exact word boundaries inside fast multi-word chunks.',
    defaultDirection: 'down',
  },
  connected_speech: {
    id: 'connected_speech',
    phase: 'perception_decoding',
    label: 'Connected Speech & Reduction',
    shortLabel: 'Connected Speech',
    citation: 'Field (2008, 2019)',
    description: 'Linking, assimilation, elision, or reduced weak forms obscuring familiar words.',
    strategyHint: 'Listen for how short helper words (to, of, and, for) blur into neighboring words.',
    drillPromptTemplate: 'Identify one linked or reduced phrase and write its full spoken words.',
    drillTargetFocus: 'Notice linking consonants and reduced weak forms inside natural speech.',
    defaultDirection: 'down',
  },
  weak_forms: {
    id: 'weak_forms',
    phase: 'perception_decoding',
    label: 'Weak Forms & Reductions',
    shortLabel: 'Weak Forms',
    citation: 'Field (2008)',
    description: 'Unstressed grammar words (e.g., can, was, have, to) spoken as schwa reductions.',
    strategyHint: 'Spot the stressed words first, then recover the unstressed helper words between them.',
    drillPromptTemplate: 'Which unstressed helper word connected the two key nouns or verbs?',
    drillTargetFocus: 'Recover reduced function words around stressed content words.',
    defaultDirection: 'down',
  },
  prosody_stress_intonation: {
    id: 'prosody_stress_intonation',
    phase: 'perception_decoding',
    label: 'Prosody / Stress & Intonation',
    shortLabel: 'Prosody',
    citation: 'Vandergrift & Goh (2012)',
    description: 'Missing sentence stress, pitch resets, or rising/falling intonation cues.',
    strategyHint: 'Track which word carries the strongest pitch peak to hear what the speaker emphasizes.',
    drillPromptTemplate: 'Which word carried the strongest stress, and how did it shift the meaning?',
    drillTargetFocus: 'Use pitch movement and tonic stress to locate key information.',
    defaultDirection: 'hold',
  },
  speech_rate_tracking: {
    id: 'speech_rate_tracking',
    phase: 'perception_decoding',
    label: 'Speech Rate Tracking',
    shortLabel: 'Speech Rate',
    citation: 'Goh (2000)',
    description: 'Losing track when the speaker accelerates or compresses clauses.',
    strategyHint: 'Listen once at 0.85x to map the structure, then immediately replay at 1.0x.',
    drillPromptTemplate: 'Note the phrase where the pace sped up and capture the key verb inside it.',
    drillTargetFocus: 'Build stamina by stepping gradually from 0.85x back to natural 1.0x speed.',
    defaultDirection: 'down',
  },
  spoken_lexical_recognition: {
    id: 'spoken_lexical_recognition',
    phase: 'perception_decoding',
    label: 'Spoken Lexical Recognition',
    shortLabel: 'Spoken Lexis',
    citation: 'Field (2003, 2008)',
    description: 'Knowing a word in print but failing to recognize its spoken pronunciation.',
    strategyHint: 'Read the target word aloud once with its syllable stress before replaying the clip.',
    drillPromptTemplate: 'Match the spoken syllable pattern you heard to the written word.',
    drillTargetFocus: 'Bridge orthographic word knowledge with spoken stress and pronunciation.',
    defaultDirection: 'hold',
  },

  // Phase 2: Parsing & Working Memory
  syntactic_chunking: {
    id: 'syntactic_chunking',
    phase: 'parsing_working_memory',
    label: 'Syntactic Chunking',
    shortLabel: 'Chunking',
    citation: 'Anderson (1995); Field (2019)',
    description: 'Difficulty grouping long spoken clauses into subject–verb–object units.',
    strategyHint: 'Listen for natural pauses and group each idea into short chunks (Who? Did what? Why?).',
    drillPromptTemplate: 'Split the long sentence into two simple ideas: who acted, and what happened?',
    drillTargetFocus: 'Segment multi-clause sentences into manageable thought groups.',
    defaultDirection: 'down',
  },
  working_memory_decay: {
    id: 'working_memory_decay',
    phase: 'parsing_working_memory',
    label: 'Working Memory Decay',
    shortLabel: 'Memory Decay',
    citation: 'Goh (2000); Field (2019)',
    description: 'Forgetting the beginning of a sentence before reaching the end.',
    strategyHint: 'Jot 2–3 telegraphic keywords per sentence instead of trying to remember full wording.',
    drillPromptTemplate: 'Write just 3 keywords from this clip that capture the full sequence.',
    drillTargetFocus: 'Use lightweight keyword anchoring to free working memory.',
    defaultDirection: 'down',
  },
  referential_cohesion: {
    id: 'referential_cohesion',
    phase: 'parsing_working_memory',
    label: 'Referential Cohesion / Pronouns',
    shortLabel: 'Pronouns',
    citation: 'Field (2019)',
    description: 'Losing track of who or what pronouns (it, they, this, that one) refer back to.',
    strategyHint: 'When you hear "it", "they", or "this", trace back one sentence to name the exact noun.',
    drillPromptTemplate: 'In this line, who or what does the pronoun refer back to?',
    drillTargetFocus: 'Link pronouns and demonstratives directly to their earlier referent.',
    defaultDirection: 'hold',
  },
  negation_complex_modifiers: {
    id: 'negation_complex_modifiers',
    phase: 'parsing_working_memory',
    label: 'Negation & Complex Modifiers',
    shortLabel: 'Negation',
    citation: 'Anderson (1995)',
    description: 'Missing negatives (hardly, rarely, not only) or stacked adjectives/relative clauses.',
    strategyHint: 'Flag small polarity words (not, never, hardly, unless, except) that flip the meaning.',
    drillPromptTemplate: 'Did the speaker confirm or negate the action? Cite the word that signaled it.',
    drillTargetFocus: 'Spot subtle negatives and qualifiers that reverse literal meaning.',
    defaultDirection: 'hold',
  },
  discourse_markers: {
    id: 'discourse_markers',
    phase: 'parsing_working_memory',
    label: 'Discourse Markers & Signposting',
    shortLabel: 'Signposting',
    citation: 'Vandergrift & Goh (2012)',
    description: 'Missing transitions (however, in contrast, first, as a result) that structure talk.',
    strategyHint: 'Listen for road-sign words (however, therefore, for instance) to predict the next turn.',
    drillPromptTemplate: 'Which transition word signaled a contrast, example, or conclusion?',
    drillTargetFocus: 'Track structural signposts to map the speaker’s organization.',
    defaultDirection: 'hold',
  },

  // Phase 3: Utilization & Pragmatics
  lexical_gap: {
    id: 'lexical_gap',
    phase: 'utilization_pragmatics',
    label: 'Lexical Gap',
    shortLabel: 'Lexical Gap',
    citation: 'Goh (2000); Field (2008)',
    description: 'Unfamiliar vocabulary or domain terms blocking meaning comprehension.',
    strategyHint: 'Use the surrounding verb and context clue to infer the category of the unknown word.',
    drillPromptTemplate: 'Which surrounding clue word helped you guess the missing key term?',
    drillTargetFocus: 'Infer unfamiliar lexical meaning using immediate sentence context.',
    defaultDirection: 'down',
  },
  false_friend_cognate: {
    id: 'false_friend_cognate',
    phase: 'utilization_pragmatics',
    label: 'False Friend / Cognate Trap',
    shortLabel: 'False Friend',
    citation: 'Field (2008)',
    description: 'Misinterpreting an English word because it sounds like a different L1 word.',
    strategyHint: 'Test your guessed meaning against the rest of the sentence—does it fit logically?',
    drillPromptTemplate: 'Why does the look-alike meaning fail here, and what does the word actually mean?',
    drillTargetFocus: 'Verify deceptive cognates against real contextual collocations.',
    defaultDirection: 'hold',
  },
  inference: {
    id: 'inference',
    phase: 'utilization_pragmatics',
    label: 'Inference & Implicit Meaning',
    shortLabel: 'Inference',
    citation: 'Anderson (1995); Vandergrift & Goh (2012)',
    description: 'Understanding literal words but missing implied meaning or unstated conclusions.',
    strategyHint: 'Combine the literal fact with the speaker’s tone and situation to read between lines.',
    drillPromptTemplate: 'What implied point does the speaker suggest without saying it directly?',
    drillTargetFocus: 'Connect explicit clues with background knowledge to draw valid inferences.',
    defaultDirection: 'hold',
  },
  pragmatic_intent_tone: {
    id: 'pragmatic_intent_tone',
    phase: 'utilization_pragmatics',
    label: 'Pragmatic Intent / Tone',
    shortLabel: 'Pragmatic Tone',
    citation: 'Vandergrift & Goh (2012)',
    description: 'Missing sarcasm, politeness, hesitation, warning, or humor behind the literal words.',
    strategyHint: 'Ask: why did the speaker say it this way—to persuade, joke, soften, or warn?',
    drillPromptTemplate: 'What is the speaker’s social purpose or tone in this line?',
    drillTargetFocus: 'Interpret indirect speech acts, politeness cues, and emotional tone.',
    defaultDirection: 'up',
  },
  speaker_stance_bias: {
    id: 'speaker_stance_bias',
    phase: 'utilization_pragmatics',
    label: 'Speaker Stance & Bias',
    shortLabel: 'Stance & Bias',
    citation: 'Vandergrift & Goh (2012)',
    description: 'Confusing a speaker’s opinion, hedging, or value judgment with neutral fact.',
    strategyHint: 'Listen for hedging verbs (seems, arguably, tends to) and evaluative adjectives.',
    drillPromptTemplate: 'Which phrase reveals whether the speaker supports or doubts the claim?',
    drillTargetFocus: 'Distinguish neutral facts from speaker attitude and hedging.',
    defaultDirection: 'up',
  },
  schema_cultural_context: {
    id: 'schema_cultural_context',
    phase: 'utilization_pragmatics',
    label: 'Schema / Cultural Context Gap',
    shortLabel: 'Cultural Schema',
    citation: 'Anderson (1995); Goh (2000)',
    description: 'Missing references tied to cultural norms, history, idioms, or topic background.',
    strategyHint: 'Preview the topic background and list two real-world associations before replaying.',
    drillPromptTemplate: 'What background fact makes this reference or idiom clear?',
    drillTargetFocus: 'Activate relevant background schema and cultural reference points.',
    defaultDirection: 'hold',
  },

  // Phase 4: Metacognitive & Affective
  over_monitoring: {
    id: 'over_monitoring',
    phase: 'metacognitive_affective',
    label: 'Over-Monitoring / Falling Behind',
    shortLabel: 'Over-Monitoring',
    citation: 'Goh (2000); Vandergrift & Goh (2012)',
    description: 'Stuck translating one missed word while the speaker moves several sentences ahead.',
    strategyHint: 'Use the "let it go" rule on listen 1: mark the gap quickly and follow the next sentence.',
    drillPromptTemplate: 'Which single word can you safely skip on the first listen to stay with the gist?',
    drillTargetFocus: 'Maintain global tracking by deferring single-word fixation until replay.',
    defaultDirection: 'hold',
  },
  premature_guessing: {
    id: 'premature_guessing',
    phase: 'metacognitive_affective',
    label: 'Premature Guessing (Top-Down Bias)',
    shortLabel: 'Top-Down Bias',
    citation: 'Field (2008); Vandergrift & Goh (2012)',
    description: 'Jumping to an expected answer from prior knowledge without verifying spoken evidence.',
    strategyHint: 'Write your guess, then replay strictly to check for one detail that confirms or disproves it.',
    drillPromptTemplate: 'Quote one exact detail from the audio that proves or corrects your first guess.',
    drillTargetFocus: 'Balance top-down prediction with bottom-up acoustic verification.',
    defaultDirection: 'hold',
  },
  listening_anxiety_fatigue: {
    id: 'listening_anxiety_fatigue',
    phase: 'metacognitive_affective',
    label: 'Listening Anxiety / Pacing Fatigue',
    shortLabel: 'Pacing Fatigue',
    citation: 'Vandergrift & Goh (2012)',
    description: 'Feeling overwhelmed by length or speed, leading to skipped sections or rushing.',
    strategyHint: 'Break long clips into 2-minute checkpoints and celebrate capturing main ideas first.',
    drillPromptTemplate: 'Set one low-pressure goal for your next short segment (e.g., catch just the topic).',
    drillTargetFocus: 'Reduce cognitive overload using segmented listening checkpoints.',
    defaultDirection: 'down',
  },
  ineffective_replay_strategy: {
    id: 'ineffective_replay_strategy',
    phase: 'metacognitive_affective',
    label: 'Ineffective Replay Strategy',
    shortLabel: 'Replay Strategy',
    citation: 'Vandergrift & Goh (2012)',
    description: 'Replaying the whole track passively without targeting a specific question or segment.',
    strategyHint: 'Use targeted A–B replays with one clear question per pass rather than restarting from 0:00.',
    drillPromptTemplate: 'State one specific question you will answer on your next targeted replay.',
    drillTargetFocus: 'Replace passive full restarts with purposeful, question-led replays.',
    defaultDirection: 'hold',
  },
};

export const ALL_BREAKDOWN_TAGS: BreakdownTag[] = Object.keys(SLA_TAG_CATALOG) as BreakdownTag[];

export function getSlaTagMeta(tag: BreakdownTag): SlaTagMeta {
  return SLA_TAG_CATALOG[tag];
}

export function getSlaPhaseMeta(tag: BreakdownTag): SlaPhaseMeta {
  return SLA_PHASES[SLA_TAG_CATALOG[tag].phase];
}

export function getTagsByPhase(phase: SlaPhaseId): SlaTagMeta[] {
  return ALL_BREAKDOWN_TAGS.filter((id) => SLA_TAG_CATALOG[id].phase === phase).map(
    (id) => SLA_TAG_CATALOG[id]
  );
}

const CEFR_ORDER: CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

export function computeRecommendedCefr(
  current: CefrLevel,
  direction: 'down' | 'hold' | 'up'
): CefrLevel {
  const idx = CEFR_ORDER.indexOf(current);
  if (idx < 0) return current;
  if (direction === 'down') return CEFR_ORDER[Math.max(0, idx - 1)];
  if (direction === 'up') return CEFR_ORDER[Math.min(CEFR_ORDER.length - 1, idx + 1)];
  return current;
}

/**
 * Generates a tailored remediation micro-drill specific to any of the 21+ SLA/TESOL tags.
 */
export function buildTailoredRemediationForTag(params: {
  tag: BreakdownTag;
  cefrLevel: CefrLevel;
  excerptText: string;
}): {
  category: string;
  phase: SlaPhaseId;
  citation: string;
  targetPhrases: string[];
  scaffoldingHint: string;
  quickCheck: { prompt: string; expectedAnswer: string };
  recommendedDirection: 'down' | 'hold' | 'up';
  recommendedCefr: CefrLevel;
} {
  const meta = getSlaTagMeta(params.tag);
  const sentences = params.excerptText
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.split(/\s+/).length >= 5);

  const fallbackSentences = [
    params.excerptText.trim().slice(0, 140) || 'Replay the key sentence from the passage.',
  ];
  const pool = sentences.length > 0 ? sentences : fallbackSentences;

  // Pick 2 concise target phrases/sentences suited to the phase
  const targetPhrases = pool.slice(0, 2).map((s) => {
    const words = s.split(/\s+/);
    if (meta.phase === 'perception_decoding' && words.length > 12) {
      return `${words.slice(0, 12).join(' ')}…`;
    }
    if (words.length > 20) {
      return `${words.slice(0, 20).join(' ')}…`;
    }
    return s;
  });

  const recommendedCefr = computeRecommendedCefr(params.cefrLevel, meta.defaultDirection);

  return {
    category: `${meta.label} (${SLA_PHASES[meta.phase].shortLabel})`,
    phase: meta.phase,
    citation: meta.citation,
    targetPhrases,
    scaffoldingHint: `${meta.strategyHint} (${meta.drillTargetFocus})`,
    quickCheck: {
      prompt: meta.drillPromptTemplate,
      expectedAnswer: `Any grounded response that addresses ${meta.label.toLowerCase()} using evidence from the excerpt.`,
    },
    recommendedDirection: meta.defaultDirection,
    recommendedCefr,
  };
}
