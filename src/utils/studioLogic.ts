import type {
  ActivityType,
  ApprovedFeedback,
  Assignment,
  CefrLevel,
  FeedbackDraft,
  ListeningMode,
  PreListeningPlan,
  StudentAnalyticsRow,
  StudentAnswers,
  Submission,
  TaskStatus,
  UserProfile,
} from '../types';

export function computeTaskStatus(
  submission: Submission | undefined,
  approved: ApprovedFeedback | undefined
): TaskStatus {
  if (!submission) return 'not_started';
  if (approved || submission.status === 'feedback_ready') return 'feedback_ready';
  return 'completed';
}

export function getStatusLabel(status: TaskStatus): string {
  switch (status) {
    case 'not_started':
      return 'Not Started';
    case 'completed':
      return 'Completed';
    case 'feedback_ready':
      return 'Feedback Ready';
  }
}

/**
 * Ensures students never receive unapproved AI drafts in client-side projections.
 */
export function filterVisibleFeedbackForStudent(
  studentId: string,
  approvedFeedback: ApprovedFeedback[]
): ApprovedFeedback[] {
  return approvedFeedback
    .filter((entry) => entry.studentId === studentId)
    .sort((a, b) => b.approvedAt.localeCompare(a.approvedAt));
}

export function getPendingDraftsForTeacher(
  drafts: FeedbackDraft[],
  approvedFeedback: ApprovedFeedback[]
): FeedbackDraft[] {
  const approvedIds = new Set(approvedFeedback.map((item) => item.submissionId));
  return drafts
    .filter((draft) => draft.status === 'pending_review' && !approvedIds.has(draft.submissionId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidEmail(value: string): boolean {
  const normalized = normalizeEmail(value);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) && normalized.length <= 160;
}

export function findMatchingStudents(
  query: string,
  students: UserProfile[]
): UserProfile[] {
  const q = query.trim().toLowerCase();
  const enrolled = students.filter((u) => u.role === 'student');
  if (!q) return enrolled;
  return enrolled.filter((student) => {
    const name = student.displayName.toLowerCase();
    const email = (student.email ?? '').toLowerCase();
    const uid = student.uid.toLowerCase();
    return name.includes(q) || email.includes(q) || uid.includes(q);
  });
}

/**
 * Resolves a student login/assignment identifier by exact email, ID, or name,
 * falling back to a unique partial match when unambiguous.
 */
export function resolveStudentIdentifier(
  input: string,
  students: UserProfile[]
): UserProfile | undefined {
  const q = input.trim().toLowerCase();
  if (!q) return undefined;
  const enrolled = students.filter((u) => u.role === 'student');

  const exact = enrolled.find(
    (s) =>
      (s.email && s.email.toLowerCase() === q) ||
      s.uid.toLowerCase() === q ||
      s.displayName.toLowerCase() === q
  );
  if (exact) return exact;

  const partial = enrolled.filter(
    (s) =>
      s.displayName.toLowerCase().includes(q) ||
      (s.email && s.email.toLowerCase().includes(q)) ||
      s.uid.toLowerCase().includes(q)
  );
  return partial.length === 1 ? partial[0] : undefined;
}

export function buildDualKeyRecipientTargets(
  assignedScope: 'all' | 'individual',
  selectedIds: string[],
  selectedEmails: string[],
  students: UserProfile[]
): { assignedStudentIds: string[]; assignedStudentEmails: string[] } {
  if (assignedScope === 'all') {
    return { assignedStudentIds: [], assignedStudentEmails: [] };
  }
  const idSet = new Set<string>();
  const emailSet = new Set<string>();

  for (const rawId of selectedIds) {
    const id = rawId.trim();
    if (!id) continue;
    idSet.add(id);
    const match = students.find((s) => s.uid === id);
    if (match?.email && isValidEmail(match.email)) {
      emailSet.add(normalizeEmail(match.email));
    }
  }

  for (const rawEmail of selectedEmails) {
    if (!isValidEmail(rawEmail)) continue;
    const lower = normalizeEmail(rawEmail);
    emailSet.add(lower);
    const match = students.find(
      (s) => s.role === 'student' && s.email && normalizeEmail(s.email) === lower
    );
    if (match) {
      idSet.add(match.uid);
    }
  }

  return {
    assignedStudentIds: Array.from(idSet).slice(0, 100),
    assignedStudentEmails: Array.from(emailSet).slice(0, 100),
  };
}

export function buildStudentAssignments(
  studentId: string,
  assignments: Assignment[],
  studentEmail?: string
): Assignment[] {
  const normalizedEmail = studentEmail ? normalizeEmail(studentEmail) : '';
  return assignments
    .filter((assignment) => {
      if (assignment.assignedScope === 'all') return true;
      if (assignment.assignedStudentIds.includes(studentId)) return true;
      if (
        normalizedEmail &&
        Array.isArray(assignment.assignedStudentEmails) &&
        assignment.assignedStudentEmails.some((e) => normalizeEmail(e) === normalizedEmail)
      ) {
        return true;
      }
      return false;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function normalizeToken(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[.,!?;:"'()[\]{}]/g, '')
    .replace(/\s+/g, ' ');
}

/**
 * Grades objective activities (multiple-choice comprehension and cloze blanks).
 * Returns -1 if there are no gradable objective items (e.g., reflection-only lessons).
 */
export function scoreObjectiveActivities(
  assignment: Assignment,
  answers: StudentAnswers
): number {
  let total = 0;
  let correct = 0;

  for (const block of assignment.activities) {
    if (block.type === 'comprehension' && block.questions) {
      for (const q of block.questions) {
        if (q.format === 'multiple_choice' && q.correctAnswer) {
          total += 1;
          const given = answers.comprehension[q.id] ?? '';
          if (normalizeToken(given) === normalizeToken(q.correctAnswer)) {
            correct += 1;
          }
        }
      }
    }
    if (block.type === 'cloze' && block.clozeItems) {
      for (const item of block.clozeItems) {
        total += 1;
        const given = answers.cloze[item.id] ?? '';
        if (normalizeToken(given) === normalizeToken(item.answer)) {
          correct += 1;
        }
      }
    }
  }

  if (total === 0) return -1;
  return Math.round((correct / total) * 100);
}

export function computeStudentAnalytics(
  students: UserProfile[],
  assignments: Assignment[],
  submissions: Submission[],
  approvedFeedback: ApprovedFeedback[],
  drafts: FeedbackDraft[]
): StudentAnalyticsRow[] {
  const approvedIds = new Set(approvedFeedback.map((item) => item.submissionId));
  const pendingDraftIds = new Set(
    drafts
      .filter((d) => d.status === 'pending_review' && !approvedIds.has(d.submissionId))
      .map((d) => d.submissionId)
  );

  return students
    .filter((user) => user.role === 'student')
    .map((student) => {
      const assigned = buildStudentAssignments(student.uid, assignments, student.email);
      const studentSubs = submissions.filter((s) => s.studentId === student.uid);
      const scored = studentSubs.filter((s) => s.autoScore >= 0);

      const totalReplays = studentSubs.reduce((sum, s) => sum + Math.max(0, s.replayCount), 0);
      const extensiveMinutes = studentSubs
        .filter((s) => s.mode === 'extensive')
        .reduce((sum, s) => sum + Math.max(0, s.minutesListened), 0);
      const totalMinutes = studentSubs.reduce((sum, s) => sum + Math.max(0, s.minutesListened), 0);
      const feedbackReadyCount = studentSubs.filter(
        (s) => s.status === 'feedback_ready' || approvedIds.has(s.id)
      ).length;
      const pendingReviewCount = studentSubs.filter(
        (s) => !approvedIds.has(s.id) && (s.status === 'completed' || pendingDraftIds.has(s.id))
      ).length;

      return {
        student,
        assignedCount: assigned.length,
        completedCount: studentSubs.length,
        feedbackReadyCount,
        pendingReviewCount,
        totalReplays,
        extensiveMinutes: Number(extensiveMinutes.toFixed(4)),
        totalMinutes: Number(totalMinutes.toFixed(4)),
        averageAutoScore:
          scored.length > 0
            ? Math.round(scored.reduce((sum, s) => sum + s.autoScore, 0) / scored.length)
            : null,
      };
    });
}

export function mapLibriVoxDurationToMinutes(rawSeconds: string | number | undefined): number {
  if (rawSeconds === undefined || rawSeconds === null) return 12;
  const numeric = typeof rawSeconds === 'number' ? rawSeconds : Number.parseInt(String(rawSeconds), 10);
  if (!Number.isFinite(numeric) || numeric <= 0) return 12;
  return Math.max(2, Math.round(numeric / 60));
}

export function estimateCefrLevelFromText(text: string): CefrLevel {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'B1';
  const avgWordLength =
    words.reduce((sum, w) => sum + w.replace(/[^a-zA-Z]/g, '').length, 0) / words.length;
  const sentences = Math.max(1, text.split(/[.!?]+/).filter((s) => s.trim().length > 0).length);
  const avgSentenceLen = words.length / sentences;

  if (avgWordLength < 4.1 && avgSentenceLen < 10) return 'A1';
  if (avgWordLength < 4.5 && avgSentenceLen < 13) return 'A2';
  if (avgWordLength < 4.9 && avgSentenceLen < 17) return 'B1';
  if (avgWordLength < 5.3 && avgSentenceLen < 22) return 'B2';
  if (avgWordLength < 5.8) return 'C1';
  return 'C2';
}

export interface AssignmentValidationResult {
  valid: boolean;
  error?: string;
}

export function validateAssignmentBeforePublish(input: {
  title: string;
  cefrLevel: CefrLevel;
  mode: ListeningMode;
  preListening: PreListeningPlan | null;
  activityTypes: ActivityType[];
  activitiesCount: number;
  assignedScope: 'all' | 'individual';
  assignedStudentIds: string[];
  assignedStudentEmails?: string[];
}): AssignmentValidationResult {
  if (!input.title.trim()) {
    return { valid: false, error: 'Select or enter a listening material title before assigning.' };
  }
  if (!input.preListening || !input.preListening.prompt.trim()) {
    return { valid: false, error: 'Approve a pre-listening strategy before creating tasks.' };
  }
  if (input.activityTypes.length === 0 || input.activitiesCount === 0) {
    return { valid: false, error: 'Select and generate at least one post-listening activity.' };
  }
  const hasIndividualTargets =
    input.assignedStudentIds.length > 0 || (input.assignedStudentEmails?.length ?? 0) > 0;
  if (input.assignedScope === 'individual' && !hasIndividualTargets) {
    return {
      valid: false,
      error: 'Add at least one student (by email, name, or ID) or assign to the whole class.',
    };
  }
  return { valid: true };
}

export function formatMinutesLabel(minutes: number): string {
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hrs = Math.floor(minutes / 60);
  const rem = Math.round(minutes % 60);
  return rem === 0 ? `${hrs} hr` : `${hrs} hr ${rem} min`;
}

export function getSubmissionSecondsListened(minutesListened: number | undefined): number {
  if (typeof minutesListened !== 'number' || !Number.isFinite(minutesListened) || minutesListened <= 0) {
    return 0;
  }
  return Math.max(0, Math.round(minutesListened * 60));
}

export function formatListeningDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '0 sec';
  const rounded = Math.round(totalSeconds);
  if (rounded < 60) {
    return `${rounded} sec`;
  }
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
