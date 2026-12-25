import type {
  Assignment,
  AudiobookOption,
  ComprehensionQuestion,
  ListeningMode,
  PreListeningPlan,
} from '../types';
import {
  classifyListeningMode,
  formatCompactDuration,
  getOptionDurationSeconds,
} from './mediaClassification';

export const DEFAULT_NARRATION_WPM = 150;

export function countWords(text: string): number {
  return String(text ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export function estimateNarrationSeconds(
  text: string,
  wpm = DEFAULT_NARRATION_WPM
): number {
  const words = countWords(text);
  if (words <= 0) return 0;
  return Math.max(15, Math.round((words / Math.max(60, wpm)) * 60));
}

/**
 * Strips dangling mid-word truncations such as "- Su" or incomplete trailing clauses
 * by rolling back cleanly to the last complete sentence ending.
 */
export function sanitizeTruncatedExcerpt(text: string): string {
  const raw = String(text ?? '').trim();
  if (!raw) return '';
  // Detect obvious dangling cut like " - Su", " — Th", "…", or ending with a broken hyphenated word
  const hasDanglingTail =
    /(?:[-–—]\s*[A-Za-z]{1,4}|,\s*[A-Za-z]{0,2}|\s+[A-Za-z]{1,2})$/.test(raw) ||
    !/[.!?]["'”’)\]]*$/.test(raw);
  if (!hasDanglingTail) return raw;

  const sentenceEndMatch = raw.match(/[\s\S]*[.!?]["'”’)\]]*/);
  if (sentenceEndMatch && sentenceEndMatch[0].trim().length >= Math.min(40, raw.length * 0.4)) {
    return sentenceEndMatch[0].trim();
  }
  // Fallback: remove trailing dangling hyphenated fragment and add a period
  const cleaned = raw.replace(/\s*[-–—]\s*[A-Za-z]{1,4}\s*$/, '').trim();
  if (!cleaned) return raw;
  return /[.!?]["'”’)\]]*$/.test(cleaned) ? cleaned : `${cleaned}.`;
}

const OCEAN_TITLE_ALLOWLIST =
  /\b(ocean current|twenty thousand leagues|20000 leagues|sea|marine|hydrothermal|coral|whale|moby|sail|voyage|atlantic|pacific|ship|nautilus|reef|island|tide|coast|maritime)\b/i;

export function normalizeAssignmentTopic(assignment: Pick<Assignment, 'title' | 'author' | 'topic'>): string {
  const rawTopic = String(assignment.topic ?? '').trim();
  const title = String(assignment.title ?? '').trim();
  const lowerTitle = title.toLowerCase();

  const isOceanTopic = /\bocean\b/i.test(rawTopic);
  if (isOceanTopic && !OCEAN_TITLE_ALLOWLIST.test(title)) {
    if (lowerTitle.includes('gift of the magi')) return 'Kindness & Sacrifice';
    if (lowerTitle.includes('ocean of theosophy') || lowerTitle.includes('theosophy')) {
      return 'Philosophy & Comparative Thought';
    }
    if (lowerTitle.includes('frankenstein')) return 'Classic Gothic Literature';
    if (lowerTitle.includes('peter rabbit')) return 'Family & Choices';
    if (lowerTitle.includes('prosody')) return 'Applied Linguistics & Communication';
    if (lowerTitle.includes('foley')) return 'Arts, Media & Storytelling';
    if (lowerTitle.includes('secret garden')) return 'Nature & Discovery';
    if (lowerTitle.includes('call of the wild')) return 'Adventure & Resilience';
    return 'Literature & Ideas';
  }
  if (!rawTopic) {
    if (lowerTitle.includes('gift of the magi')) return 'Kindness & Sacrifice';
    if (lowerTitle.includes('theosophy')) return 'Philosophy & Comparative Thought';
    return 'Listening Practice';
  }
  return rawTopic;
}

/**
 * Resolves consistent duration (seconds & display badge) and strict Intensive/Extensive mode:
 * - Intensive: <= 480s (8 min)
 * - Extensive: > 480s (8 min)
 */
export function resolveAssignmentDurationAndMode(assignment: Assignment): {
  durationSeconds: number;
  durationMinutes: number;
  durationLabel: string;
  mode: ListeningMode;
} {
  const isVideoClip =
    Boolean(assignment.videoId) ||
    Boolean(assignment.embedType) ||
    assignment.sourceType === 'ted' ||
    assignment.sourceType === 'animated' ||
    assignment.sourceType === 'nasa' ||
    assignment.sourceType === 'voa';

  const clipSpan =
    typeof assignment.endSeconds === 'number' &&
    assignment.endSeconds > 0 &&
    assignment.endSeconds > (assignment.startSeconds ?? 0)
      ? Math.round(assignment.endSeconds - (assignment.startSeconds ?? 0))
      : 0;

  const isArchiveBook = isChapterizedBookAssignment(assignment);
  const wordSeconds = estimateNarrationSeconds(
    sanitizeTruncatedExcerpt(assignment.excerptText),
    DEFAULT_NARRATION_WPM
  );

  let effectiveSeconds = 0;
  if (clipSpan > 0) {
    effectiveSeconds = clipSpan;
  } else if (
    isVideoClip &&
    typeof assignment.durationSeconds === 'number' &&
    assignment.durationSeconds > 0
  ) {
    effectiveSeconds = Math.round(assignment.durationSeconds);
  } else if (isVideoClip && assignment.durationMinutes > 0) {
    effectiveSeconds = Math.round(assignment.durationMinutes * 60);
  } else if (isArchiveBook && assignment.durationSeconds && assignment.durationSeconds > 480) {
    effectiveSeconds = Math.round(assignment.durationSeconds);
  } else if (isArchiveBook && assignment.durationMinutes > 8) {
    effectiveSeconds = Math.round(assignment.durationMinutes * 60);
  } else if (wordSeconds > 0) {
    effectiveSeconds = wordSeconds;
  } else {
    effectiveSeconds = getOptionDurationSeconds({
      durationSeconds: assignment.durationSeconds,
      durationMinutes: assignment.durationMinutes,
      durationLabel: undefined,
      startSeconds: assignment.startSeconds,
      endSeconds: assignment.endSeconds,
    });
  }

  // Explicitly ensure short Foley lesson (~3-5 min) stays Intensive
  const isShortStudioFoley = /foley artists/i.test(assignment.title) && wordSeconds <= 480;
  const mode: ListeningMode = isShortStudioFoley
    ? 'intensive'
    : classifyListeningMode(effectiveSeconds);

  const durationMinutes = Math.max(1, Math.round(effectiveSeconds / 60));
  const durationLabel = formatCompactDuration(effectiveSeconds);

  return {
    durationSeconds: effectiveSeconds,
    durationMinutes,
    durationLabel,
    mode,
  };
}

function normalizeDedupKey(assignment: Assignment): string {
  const titleKey = String(assignment.title ?? '')
    .toLowerCase()
    .replace(/[-–—]/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\b(ch|chapter)\s*\d+\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const authorKey = String(assignment.author ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return `${titleKey}::${authorKey}`;
}

/**
 * Deduplicates repeated assignments by normalized title + author, keeping the most complete
 * and newest entry (and preferring entries that the student has already submitted if needed).
 */
export function deduplicateAssignments(
  assignments: Assignment[],
  submittedAssignmentIds?: Set<string>
): Assignment[] {
  const map = new Map<string, Assignment>();

  for (const asg of assignments) {
    const key = normalizeDedupKey(asg);
    const prev = map.get(key);
    if (!prev) {
      map.set(key, asg);
      continue;
    }

    const prevSubmitted = submittedAssignmentIds?.has(prev.id) ?? false;
    const nextSubmitted = submittedAssignmentIds?.has(asg.id) ?? false;
    if (nextSubmitted && !prevSubmitted) {
      map.set(key, asg);
      continue;
    }
    if (prevSubmitted && !nextSubmitted) {
      continue;
    }

    const prevClean = sanitizeTruncatedExcerpt(prev.excerptText).length;
    const nextClean = sanitizeTruncatedExcerpt(asg.excerptText).length;
    const prevHasPre = prev.preListening && prev.preListening.enabled !== false ? 1 : 0;
    const nextHasPre = asg.preListening && asg.preListening.enabled !== false ? 1 : 0;
    const prevScore = prevHasPre * 10000 + prevClean;
    const nextScore = nextHasPre * 10000 + nextClean;

    if (nextScore > prevScore) {
      map.set(key, asg);
    } else if (nextScore === prevScore) {
      const prevTs = String(prev.updatedAt ?? prev.createdAt ?? '');
      const nextTs = String(asg.updatedAt ?? asg.createdAt ?? '');
      if (nextTs > prevTs) {
        map.set(key, asg);
      }
    }
  }

  return Array.from(map.values());
}

/**
 * Masks exact missing gap-fill / cloze target words inside remediation listening chunks
 * so Diagnose & Adapt never spoils the answer.
 */
export function maskTargetWordsInChunk(chunk: string, targetWords: string[]): string {
  let result = String(chunk ?? '');
  const uniqueTargets = Array.from(
    new Set(
      targetWords
        .map((w) => String(w ?? '').trim().replace(/^["'“”‘’]+|["'“”‘’.,!?;:]+$/g, ''))
        .filter((w) => w.length >= 2)
    )
  ).sort((a, b) => b.length - a.length);

  for (const target of uniqueTargets) {
    const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'gi');
    result = result.replace(regex, '______');
  }
  return result;
}

const COMMON_PROPER_NAMES = new Set([
  'elena', 'maya', 'ali', 'david', 'sofia', 'haruto', 'rachel', 'lynde', 'mary', 'lennox',
  'matthew', 'cuthbert', 'avonlea', 'della', 'jim', 'alice', 'buck', 'peter', 'rabbit',
  'flopsy', 'mopsy', 'mcgregor', 'bremen', 'bennet', 'bingley', 'elizabeth', 'darcy',
  'jane', 'kitty', 'lizzy', 'frankenstein', 'walton', 'victor', 'margaret', 'dracula',
  'mina', 'jonathan', 'ishmael', 'julian', 'treasure', 'anna', 'marsha', 'pete', 'mateo',
  'daniel', 'sara', 'carter', 'austen', 'verne', 'shelley', 'melville', 'carroll',
  'london', 'dickens', 'shakespeare', 'henry', 'wells', 'stoker', 'grimm', 'potter',
  'valencia', 'washington', 'petersburgh', 'bistritz', 'transylvania', 'danube', 'paris',
  'verona', 'romeo', 'juliet', 'mercutio', 'benvolio', 'tybalt', 'capulet', 'montague',
  'christmas', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september',
  'october', 'november', 'december', 'england', 'britain', 'america', 'europe', 'africa',
]);

const LEXICAL_GLOSSES: Record<string, string> = {
  bizarre: 'very strange or unusual',
  phenomenon: 'an observable event or fact, especially an unusual one',
  enormous: 'extremely large in size or amount',
  acoustic: 'related to sound or the sense of hearing',
  frequency: 'the rate at which something repeats, especially sound waves',
  visibility: 'how far or clearly you can see',
  barometric: 'relating to atmospheric air pressure',
  moisture: 'a small amount of wetness in the air or on a surface',
  resilience: 'the ability to recover quickly from difficulties',
  prosody: 'the rhythm, stress, and pitch pattern of spoken language',
  pragmatic: 'focused on practical meaning and how language is used in context',
  utterance: 'a spoken word, phrase, or sentence',
  skepticism: 'doubt about whether something is true',
  reluctance: 'hesitation or unwillingness to do something',
  intonation: 'the rise and fall of the voice while speaking',
  bargaining: 'negotiating over the price of something',
  treasure: 'something considered very precious or valuable',
  extraordinary: 'very unusual, remarkable, or surprising',
  curiosity: 'a strong desire to know or learn something',
  endurance: 'the ability to keep going through hardship',
  atmosphere: 'the mood or surrounding air of a place',
  architecture: 'the art and science of designing buildings',
  ventilation: 'the movement of fresh air through a space',
  microclimate: 'the climate of a small, specific area',
  pollinator: 'an insect or animal that transfers pollen between flowers',
  illuminate: 'to light up or make something easier to understand',
  dialogues: 'spoken conversations between two or more people',
  dialogue: 'a spoken conversation between two or more people',
  craftsmanship: 'high skill shown in making something carefully',
  invisibility: 'the state of not being noticed or seen',
  theosophy: 'a philosophical system exploring nature, spirit, and human unity',
  philosophy: 'the study of fundamental questions about knowledge and existence',
  universe: 'all of space, matter, and everything that exists',
  principle: 'a basic truth or rule guiding thought or action',
  consciousness: 'the state of being awake and aware of one’s surroundings',
  compassion: 'sympathy and concern for the suffering of others',
  disciple: 'a dedicated follower or student of a teacher',
  ancient: 'belonging to the very distant past',
  mystery: 'something difficult to explain or understand',
  whispered: 'spoke very softly using breath rather than full voice',
  meadow: 'an open field of grass and wildflowers',
  tunnel: 'a long underground or enclosed passage',
};

export function isProperNounToken(term: string, text?: string): boolean {
  const clean = String(term ?? '').trim();
  if (!clean) return true;
  const lower = clean.toLowerCase();
  if (COMMON_PROPER_NAMES.has(lower)) return true;

  if (text) {
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'g');
    let seenAny = false;
    let seenMidSentenceCap = false;
    let seenLower = false;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      seenAny = true;
      const tok = m[0];
      if (/^[a-z]/.test(tok)) {
        seenLower = true;
      } else if (/^[A-Z]/.test(tok)) {
        const before = text.slice(0, m.index);
        const atStart =
          before.trim().length === 0 || /(?:[.!?]["'”’)]?\s*|\n\s*|["“‘])$/.test(before);
        if (!atStart) seenMidSentenceCap = true;
      }
    }
    if (seenAny && seenMidSentenceCap && !seenLower) return true;
  }
  return false;
}

export function isBoilerplateVocabDefinition(definition: string): boolean {
  return /key lexical item appearing in|important content word used in this passage|listen for\s+[“"].+[”"]\s+in this passage/i.test(
    String(definition ?? '').trim()
  );
}

export function buildCleanVocabDefinition(term: string, excerptText: string): string {
  const lower = term.trim().toLowerCase();
  if (LEXICAL_GLOSSES[lower]) return LEXICAL_GLOSSES[lower];

  const sentences = String(excerptText ?? '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const matcher = new RegExp(`\\b${lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  const hit = sentences.find((s) => matcher.test(s));
  if (!hit) return `A key content word used in this listening passage.`;

  const words = hit.split(/\s+/);
  const shortHit = words.length > 18 ? `${words.slice(0, 18).join(' ')}…` : hit;
  return `Used here as a key idea in: “${shortHit}”`;
}

export function sanitizeVocabItems(
  items: Array<{ term: string; definition: string }> | undefined,
  excerptText: string
): Array<{ term: string; definition: string }> {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const cleaned: Array<{ term: string; definition: string }> = [];

  for (const item of items) {
    const term = String(item?.term ?? '').trim();
    if (!term || term.length < 3) continue;
    const lower = term.toLowerCase();
    if (seen.has(lower)) continue;
    if (isProperNounToken(term, excerptText)) continue;
    seen.add(lower);

    const rawDef = String(item?.definition ?? '').trim();
    const definition =
      !rawDef || isBoilerplateVocabDefinition(rawDef)
        ? buildCleanVocabDefinition(term, excerptText)
        : rawDef;

    cleaned.push({ term, definition });
  }

  return cleaned;
}

const OBVIOUS_FILLER_DISTRACTOR =
  /\b(table tennis|ping[- ]?pong|microwave oven|pizza recipe|bicycle tire|soccer referee|bowling alley|tennis racket|cake frosting)\b/i;

function buildPlausibleDistractors(
  excerptText: string,
  title: string,
  correctAnswer: string
): string[] {
  const cleanTitle = title.trim() || 'the passage';
  const lower = `${title} ${excerptText}`.toLowerCase();

  if (/\b(theosophy|philosophy|spirit|consciousness|universe)\b/.test(lower)) {
    return [
      'A claim that human awareness operates solely through random physical chance',
      'A rejection of comparative study in favor of memorizing one historical chronicle',
      `An argument that ethical principles in ${cleanTitle.split(/\s+/)[0] || 'this work'} are unrelated to daily life`,
    ].filter((d) => d.toLowerCase() !== correctAnswer.toLowerCase());
  }
  if (/\b(ocean|sea|ship|water|whale|atlantic|submarine|fog)\b/.test(lower)) {
    return [
      'A routine cargo manifest listing inland warehouse schedules',
      'An explanation of desert irrigation channels and drought cycles',
      'A calm harbor report describing no unusual maritime activity',
    ].filter((d) => d.toLowerCase() !== correctAnswer.toLowerCase());
  }
  if (/\b(sound|foley|audio|movie|film|microphone|prosody|voice|stress)\b/.test(lower)) {
    return [
      'Visual lighting adjustments made solely during camera setup',
      'Written script revisions completed before casting begins',
      'Automated background music chosen without live timing cues',
    ].filter((d) => d.toLowerCase() !== correctAnswer.toLowerCase());
  }
  return [
    'A minor background detail mentioned only briefly at the end',
    'The opposite of the speaker’s primary explanation in this section',
    'An unverified assumption that is never supported by the passage',
  ].filter((d) => d.toLowerCase() !== correctAnswer.toLowerCase());
}

export function sanitizeMcQuestionOptions(
  question: ComprehensionQuestion,
  excerptText: string,
  title: string
): ComprehensionQuestion {
  if (question.format !== 'multiple_choice' || !Array.isArray(question.options)) {
    return question;
  }
  const hasWeakFiller = question.options.some(
    (opt) =>
      OBVIOUS_FILLER_DISTRACTOR.test(opt) &&
      !OBVIOUS_FILLER_DISTRACTOR.test(excerptText)
  );
  if (!hasWeakFiller) return question;

  const fallbackPool = buildPlausibleDistractors(
    excerptText,
    title,
    question.correctAnswer ?? ''
  );
  let poolIdx = 0;
  const nextOptions = question.options.map((opt) => {
    if (
      opt !== question.correctAnswer &&
      OBVIOUS_FILLER_DISTRACTOR.test(opt) &&
      !OBVIOUS_FILLER_DISTRACTOR.test(excerptText)
    ) {
      const replacement = fallbackPool[poolIdx % fallbackPool.length] ?? opt;
      poolIdx += 1;
      return replacement;
    }
    return opt;
  });

  return {
    ...question,
    options: Array.from(new Set(nextOptions)),
  };
}

export function ensurePreListeningPlan(assignment: Assignment): PreListeningPlan {
  if (assignment.preListening && assignment.preListening.enabled !== false) {
    return {
      ...assignment.preListening,
      enabled: true,
      keyVocabulary: sanitizeVocabItems(
        assignment.preListening.keyVocabulary,
        assignment.excerptText
      ),
    };
  }
  const cleanedText = sanitizeTruncatedExcerpt(assignment.excerptText);
  const title = assignment.title || 'this lesson';
  return {
    enabled: true,
    strategy: 'Schema Activation',
    title: `Warm-Up · ${title}`,
    prompt: `Before listening to "${title}" (${assignment.cefrLevel}), note one question you expect the speaker or narrator to answer.`,
    keyVocabulary: [],
    teacherIdeas: cleanedText ? undefined : undefined,
  };
}

export function isChapterizedBookAssignment(
  assignment: Pick<Assignment, 'bookId' | 'sourceType' | 'sourceLabel' | 'title' | 'chapters'>
): boolean {
  if (Array.isArray(assignment.chapters) && assignment.chapters.length > 0) return true;
  if (assignment.sourceType === 'librivox' || assignment.sourceType === 'gutenberg') return true;
  if (assignment.bookId && /^(lv_|pg_|gutenberg_|librivox_)/.test(assignment.bookId)) return true;
  return /librivox|project gutenberg|public domain|full book/i.test(
    String(assignment.sourceLabel ?? '')
  );
}

export function assignmentToBookOption(assignment: Assignment): AudiobookOption {
  const sourceType =
    assignment.sourceType === 'gutenberg' || /gutenberg/i.test(assignment.sourceLabel)
      ? 'gutenberg'
      : 'librivox';
  const durationInfo = resolveAssignmentDurationAndMode(assignment);
  return {
    id: assignment.bookId || assignment.id,
    title: assignment.title,
    author: assignment.author,
    cefrLevel: assignment.cefrLevel,
    mode: durationInfo.mode,
    durationMinutes: durationInfo.durationMinutes,
    durationSeconds: durationInfo.durationSeconds,
    durationLabel: durationInfo.durationLabel,
    audioUrl: assignment.audioUrl,
    sourceLabel: assignment.sourceLabel,
    sourceType,
    illustrationUrl: assignment.illustrationUrl,
    description: assignment.topic,
    excerptText: sanitizeTruncatedExcerpt(assignment.excerptText),
    topicMatch: normalizeAssignmentTopic(assignment),
  };
}

/**
 * Deduplicates repeated submissions for the same (studentId, assignmentId) pair,
 * preferring `feedback_ready` over `completed` (`Needs Review`) and keeping the newest
 * submission timestamp when statuses match.
 */
export function deduplicateSubmissionsByPair<
  T extends {
    id: string;
    studentId: string;
    assignmentId: string;
    status: 'not_started' | 'completed' | 'feedback_ready';
    submittedAt?: string;
    updatedAt?: string;
  },
>(submissions: T[]): T[] {
  const map = new Map<string, T>();
  for (const sub of submissions) {
    const key = `${sub.studentId}::${sub.assignmentId}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, sub);
      continue;
    }
    const prevReleased = prev.status === 'feedback_ready';
    const nextReleased = sub.status === 'feedback_ready';
    if (nextReleased && !prevReleased) {
      map.set(key, sub);
      continue;
    }
    if (prevReleased && !nextReleased) {
      continue;
    }
    const prevTs = String(prev.updatedAt ?? prev.submittedAt ?? '');
    const nextTs = String(sub.updatedAt ?? sub.submittedAt ?? '');
    if (nextTs >= prevTs) {
      map.set(key, sub);
    }
  }
  return Array.from(map.values()).sort((a, b) =>
    String(b.updatedAt ?? b.submittedAt ?? '').localeCompare(
      String(a.updatedAt ?? a.submittedAt ?? '')
    )
  );
}

/**
 * Returns a mode-aware label for activity headers so Intensive lessons show
 * "Intensive Listening Reflection Log" instead of "Extensive Listening Reflection Log".
 */
export function getModeAwareActivityLabel(
  activityType: string,
  defaultLabel: string,
  mode: ListeningMode
): string {
  if (activityType === 'reflection') {
    return mode === 'extensive'
      ? 'Extensive Listening Reflection Log'
      : 'Intensive Listening Reflection Log';
  }
  return defaultLabel;
}

