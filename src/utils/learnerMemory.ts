import type {
  Assignment,
  BreakdownTag,
  LearnerProfileMemory,
  RubricGrade,
  Submission,
} from '../types';

import {
  ALL_BREAKDOWN_TAGS,
  SLA_TAG_CATALOG,
  getSlaPhaseMeta,
  getSlaTagMeta,
} from './slaTaxonomy';

export const BREAKDOWN_TAGS: BreakdownTag[] = ALL_BREAKDOWN_TAGS;

export { getSlaPhaseMeta, getSlaTagMeta };

export function isBreakdownTag(value: string): value is BreakdownTag {
  return value in SLA_TAG_CATALOG;
}

export function formatBreakdownTag(tag: BreakdownTag): string {
  return SLA_TAG_CATALOG[tag]?.label ?? tag.replace(/_/g, ' ');
}

export function scorePreNotes(notes: string): number {
  const words = notes.trim().split(/\s+/).filter(Boolean).length;
  if (words === 0) return 0;
  if (words < 5) return 40;
  if (words < 15) return 70;
  return 90;
}

export function inferBreakdownTags(input: {
  replayCount?: number;
  sentenceLoopCount?: number;
  sentenceReplayCounts?: Record<string, number>;
  playbackSpeedUsed?: number;
  slowSpeedSelections?: number;
  clozeMisses?: number;
  gist?: string;
  mainIdea?: string;
  openResponseGrades?: RubricGrade[];
}): BreakdownTag[] {
  const tags = new Set<BreakdownTag>();
  const sentenceReplays = Object.values(input.sentenceReplayCounts ?? {}).map((count) =>
    Number(count) || 0
  );
  const maxSentenceReplays = sentenceReplays.length ? Math.max(...sentenceReplays) : 0;

  if ((input.sentenceLoopCount ?? 0) >= 3 || maxSentenceReplays >= 3) {
    tags.add('connected_speech');
    if (maxSentenceReplays >= 4) tags.add('word_segmentation');
  } else if ((input.replayCount ?? 0) >= 4) {
    tags.add('ineffective_replay_strategy');
  } else if ((input.replayCount ?? 0) >= 3) {
    tags.add('connected_speech');
  }

  if ((input.playbackSpeedUsed ?? 1) <= 0.75) {
    tags.add('weak_forms');
    tags.add('speech_rate_tracking');
  } else if ((input.slowSpeedSelections ?? 0) >= 2) {
    tags.add('speech_rate_tracking');
  }

  if ((input.clozeMisses ?? 0) > 0) {
    tags.add('lexical_gap');
    if ((input.clozeMisses ?? 0) >= 3) tags.add('spoken_lexical_recognition');
  }

  const openBits = [input.gist, input.mainIdea].map((part) => (part ?? '').trim()).filter(Boolean);
  if (openBits.some((part) => part.split(/\s+/).filter(Boolean).length > 0 && part.split(/\s+/).filter(Boolean).length < 8)) {
    tags.add('inference');
  }

  for (const grade of input.openResponseGrades ?? []) {
    if (!grade.mastered && isBreakdownTag(grade.misconceptionTag)) {
      tags.add(grade.misconceptionTag);
    }
  }
  return BREAKDOWN_TAGS.filter((tag) => tags.has(tag));
}

export function rebuildLearnerProfile(
  studentId: string,
  submissions: Submission[],
  updatedAt: string
): LearnerProfileMemory {
  const tagCounts: Partial<Record<BreakdownTag, number>> = {};
  for (const submission of submissions) {
    if (submission.studentId !== studentId) continue;
    const seen = new Set<BreakdownTag>();
    for (const tag of submission.breakdownTags ?? []) {
      if (!isBreakdownTag(tag) || seen.has(tag)) continue;
      seen.add(tag);
      tagCounts[tag] = (tagCounts[tag] ?? 0) + 1;
    }
  }
  return { studentId, tagCounts, updatedAt };
}

export function mergeProfileMaps(
  localProfiles: Record<string, LearnerProfileMemory> = {},
  remoteProfiles: Record<string, LearnerProfileMemory> = {}
): Record<string, LearnerProfileMemory> {
  const ids = new Set([...Object.keys(localProfiles), ...Object.keys(remoteProfiles)]);
  const merged: Record<string, LearnerProfileMemory> = {};
  for (const studentId of ids) {
    const local = localProfiles[studentId];
    const remote = remoteProfiles[studentId];
    if (!local) {
      merged[studentId] = remote;
      continue;
    }
    if (!remote) {
      merged[studentId] = local;
      continue;
    }
    const tagCounts: Partial<Record<BreakdownTag, number>> = {};
    for (const tag of BREAKDOWN_TAGS) {
      const count = Math.max(local.tagCounts?.[tag] ?? 0, remote.tagCounts?.[tag] ?? 0);
      if (count > 0) tagCounts[tag] = count;
    }
    merged[studentId] = {
      studentId,
      tagCounts,
      updatedAt: (local.updatedAt || '') >= (remote.updatedAt || '') ? local.updatedAt : remote.updatedAt,
    };
  }
  return merged;
}

export function listProfileTags(
  profile: LearnerProfileMemory | undefined
): Array<{ tag: BreakdownTag; count: number; recurring: boolean }> {
  if (!profile) return [];
  return BREAKDOWN_TAGS.flatMap((tag) => {
    const count = profile.tagCounts?.[tag] ?? 0;
    if (count <= 0) return [];
    return [{ tag, count, recurring: count >= 2 }];
  }).sort((a, b) => b.count - a.count);
}

const KEY_WORD_SKIP = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'have', 'has',
  'was', 'were', 'are', 'been', 'they', 'them', 'their', 'there', 'just', 'into',
  'about', 'when', 'where', 'what', 'which', 'would', 'could', 'should', 'because',
  'every', 'each', 'both', 'some', 'many', 'much', 'more', 'most', 'very', 'also',
  'only', 'over', 'under', 'after', 'before', 'between', 'through', 'during',
  'without', 'within', 'while', 'first', 'then', 'next', 'finally', 'other',
  'another', 'such', 'than', 'these', 'those', 'being', 'does', 'doing', 'done',
  'will', 'shall', 'might', 'must', 'can', 'here',
]);

export function sentenceKeyWords(sentence: string): string[] {
  const matches = Array.from(sentence.matchAll(/[A-Za-z']+/g));
  const unique: string[] = [];
  for (const match of matches) {
    const raw = match[0];
    const index = match.index ?? 0;
    const clean = raw.replace(/^'+|'+$/g, '');
    if (clean.length < 4) continue;
    const lower = clean.toLowerCase();
    if (KEY_WORD_SKIP.has(lower)) continue;
    const before = sentence.slice(0, index).trim();
    const atSentenceStart = before.length === 0 || /[.!?]$/.test(before);
    const isCapitalized = /^[A-Z]/.test(clean);
    if (isCapitalized && (!atSentenceStart || /^[A-Z]{2,}/.test(clean))) continue;
    if (unique.some((item) => item.toLowerCase() === lower)) continue;
    unique.push(clean);
    if (unique.length >= 5) break;
  }
  return unique;
}

export function buildStudyDataCsv(params: {
  submissions: Submission[];
  assignments: Assignment[];
}): string {
  const headers = [
    'learnerId',
    'listeningTime',
    'fullReplays',
    'speed',
    'hintUnlocked',
    'preScore',
    'postScore',
    'agentNextStepApplied',
    'agentSteeringRuns',
    'editsBeforePublish',
  ];
  const learnerIds = new Map<string, string>();
  const orderedStudents = Array.from(new Set(params.submissions.map((sub) => sub.studentId))).sort();
  orderedStudents.forEach((studentId, index) => {
    learnerIds.set(studentId, `L${String(index + 1).padStart(2, '0')}`);
  });
  const assignmentById = new Map(params.assignments.map((assignment) => [assignment.id, assignment]));
  const rows = params.submissions.map((submission) => {
    const assignment = assignmentById.get(submission.assignmentId);
    const postScore =
      submission.postScore ?? (submission.autoScore >= 0 ? submission.autoScore : '');
    return [
      learnerIds.get(submission.studentId) ?? 'L00',
      submission.minutesListened ?? 0,
      submission.fullReplayCount ?? submission.replayCount ?? 0,
      submission.playbackSpeedUsed ?? 1,
      Boolean(submission.hintUnlocked ?? submission.transcriptHintAllowed),
      submission.preScore ?? '',
      postScore,
      Boolean(submission.agentNextStepApplied),
      assignment?.agentSteeringRuns ?? 0,
      assignment?.editsBeforePublish ?? 0,
    ].join(',');
  });
  return [headers.join(','), ...rows].join('\n');
}

export async function persistLearnerProfileToFirestore(
  profile: LearnerProfileMemory
): Promise<void> {
  try {
    const { db } = await import('../lib/firebase');
    const { doc, setDoc } = await import('firebase/firestore');
    await setDoc(
      doc(db, 'learnerProfiles', profile.studentId),
      {
        studentId: profile.studentId,
        tagCounts: profile.tagCounts,
        updatedAt: profile.updatedAt,
      },
      { merge: true }
    );
  } catch {
    // Studio state remains the longitudinal record when Firestore is offline or restricted.
  }
}

export function subscribeLearnerProfiles(
  onProfiles: (profiles: Record<string, LearnerProfileMemory>) => void
): () => void {
  let unsubscribe = () => {};
  let cancelled = false;
  void (async () => {
    try {
      const { db } = await import('../lib/firebase');
      const { collection, onSnapshot } = await import('firebase/firestore');
      if (cancelled) return;
      unsubscribe = onSnapshot(
        collection(db, 'learnerProfiles'),
        (snapshot) => {
          const incoming: Record<string, LearnerProfileMemory> = {};
          snapshot.forEach((docSnap) => {
            const data = docSnap.data() as Partial<LearnerProfileMemory>;
            const studentId = data.studentId || docSnap.id;
            if (!studentId || !data.tagCounts || typeof data.tagCounts !== 'object') return;
            const tagCounts: Partial<Record<BreakdownTag, number>> = {};
            for (const [tag, count] of Object.entries(data.tagCounts)) {
              if (isBreakdownTag(tag) && typeof count === 'number' && count > 0) {
                tagCounts[tag] = count;
              }
            }
            incoming[studentId] = {
              studentId,
              tagCounts,
              updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : new Date().toISOString(),
            };
          });
          onProfiles(incoming);
        },
        () => {
          // Restricted reads fall back to studio-state profiles.
        }
      );
    } catch {
      // Firestore is optional; studio state still carries the profiles.
    }
  })();
  return () => {
    cancelled = true;
    unsubscribe();
  };
}
