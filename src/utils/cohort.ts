import type { Assignment, UserProfile } from '../types';

export function getEnrolledStudents(students: UserProfile[]): UserProfile[] {
  const seenUids = new Set<string>();
  const seenEmails = new Set<string>();
  const result: UserProfile[] = [];

  for (const s of students) {
    if (s.role !== 'student') continue;
    const uid = (s.uid ?? '').trim();
    const email = (s.email ?? '').trim().toLowerCase();
    if (uid && seenUids.has(uid)) continue;
    if (email && seenEmails.has(email)) continue;
    if (uid) seenUids.add(uid);
    if (email) seenEmails.add(email);
    result.push(s);
  }

  return result;
}

export function getAssignmentCohortCount(
  asg: Pick<Assignment, 'assignedScope' | 'assignedStudentIds' | 'assignedStudentEmails'>,
  students: UserProfile[]
): number {
  const enrolled = getEnrolledStudents(students);
  if (asg.assignedScope === 'all') return enrolled.length;

  const matchedUids = new Set<string>();
  const pendingEmails = new Set<string>();

  const enrolledByUid = new Map<string, UserProfile>();
  const enrolledByEmail = new Map<string, UserProfile>();
  for (const stu of enrolled) {
    if (stu.uid) enrolledByUid.set(stu.uid, stu);
    const email = (stu.email ?? '').trim().toLowerCase();
    if (email) enrolledByEmail.set(email, stu);
  }

  for (const id of asg.assignedStudentIds ?? []) {
    const trimmed = id.trim();
    if (!trimmed) continue;
    matchedUids.add(trimmed);
  }

  for (const rawEmail of asg.assignedStudentEmails ?? []) {
    const email = rawEmail.trim().toLowerCase();
    if (!email) continue;
    const matchedStudent = enrolledByEmail.get(email);
    if (matchedStudent) {
      matchedUids.add(matchedStudent.uid);
    } else {
      pendingEmails.add(email);
    }
  }

  return matchedUids.size + pendingEmails.size;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'first', 'then', 'from', 'your',
  'will', 'words', 'word', 'about', 'into', 'when', 'where', 'what', 'which',
  'have', 'has', 'had', 'are', 'was', 'were', 'been', 'being', 'can', 'could',
  'would', 'should', 'they', 'them', 'their', 'there', 'here', 'just', 'more',
  'also', 'very', 'some', 'such', 'only', 'over', 'after', 'before', 'like',
  'use', 'using', 'used', 'try', 'listen', 'listening', 'help', 'helps',
]);

const STRATEGY_EQUIVALENT_GROUPS: string[][] = [
  ['context', 'clue', 'clues', 'surrounding', 'nearby', 'around', 'hint', 'hints', 'neighboring', 'sentence', 'guess', 'infer', 'meaning'],
  ['stress', 'stressed', 'emphasis', 'emphasize', 'intonation', 'tone', 'pitch', 'loud', 'louder', 'focus'],
  ['pause', 'pauses', 'pausing', 'chunk', 'chunks', 'boundary', 'boundaries', 'break', 'breaks', 'phrase', 'phrases', 'group', 'grouping'],
  ['repeat', 'replay', 'again', 'slow', 'slower', 'speed', 'loop', 'rewind', 'relisten'],
  ['predict', 'prediction', 'expect', 'preview', 'guess', 'topic', 'schema', 'background'],
  ['connect', 'connected', 'linking', 'linked', 'blend', 'blended', 'sound', 'sounds', 'reduction', 'reduced', 'weak'],
  ['keyword', 'keywords', 'key', 'main', 'idea', 'gist', 'important', 'signal', 'marker', 'transition'],
];

function tokenizeContent(text: string): string[] {
  return (text.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !STOP_WORDS.has(w));
}

function stemToken(word: string): string {
  return word.replace(/(ing|tion|sion|ment|ness|able|ible|ous|ive|ies|ers|ed|es|s)$/, '');
}

export function evaluateRemediationFallback(
  studentAnswer: string,
  scaffoldingHint: string,
  expectedAnswer: string
): { passed: boolean; feedback: string } {
  const cleaned = studentAnswer.trim().toLowerCase();
  if (cleaned.length < 3) {
    return {
      passed: false,
      feedback: `Write a short phrase naming the listening cue you will use. Hint: ${scaffoldingHint}`,
    };
  }

  const expectedLower = expectedAnswer.trim().toLowerCase();
  if (
    expectedLower.length >= 4 &&
    (cleaned.includes(expectedLower) || expectedLower.includes(cleaned))
  ) {
    return {
      passed: true,
      feedback: 'Good work — that matches the target listening cue.',
    };
  }

  const answerTokens = tokenizeContent(studentAnswer);
  const answerStems = new Set(answerTokens.map(stemToken));
  const referenceTokens = tokenizeContent(`${expectedAnswer} ${scaffoldingHint}`);
  const referenceStems = new Set(referenceTokens.map(stemToken));

  let directOverlap = 0;
  for (const stem of answerStems) {
    if (stem.length >= 3 && referenceStems.has(stem)) {
      directOverlap += 1;
    }
  }

  if (directOverlap >= 1 && answerTokens.length >= 2) {
    return {
      passed: true,
      feedback: 'Good work — you identified a useful listening cue.',
    };
  }

  // Check semantic equivalence via strategy concept groups
  for (const group of STRATEGY_EQUIVALENT_GROUPS) {
    const groupSet = new Set(group);
    const answerMatchesGroup = answerTokens.some((t) => groupSet.has(t));
    const refMatchesGroup = referenceTokens.some((t) => groupSet.has(t));
    if (answerMatchesGroup && refMatchesGroup) {
      return {
        passed: true,
        feedback: 'Good work — you named an equivalent listening cue.',
      };
    }
  }

  // Generous fallback for multi-word concrete context-clue strategies
  const hasContextPhrase =
    /\b(context|surrounding|clue|clues|nearby|around the word|other words)\b/i.test(cleaned);
  if (hasContextPhrase && cleaned.split(/\s+/).length >= 2) {
    return {
      passed: true,
      feedback: 'Good work — using surrounding context clues is an effective listening strategy.',
    };
  }

  return {
    passed: false,
    feedback: `Not quite yet. Try naming the cue more specifically. Hint: ${scaffoldingHint}`,
  };
}
