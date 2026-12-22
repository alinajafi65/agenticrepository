import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Headphones,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import { collection, getFirestore, onSnapshot } from 'firebase/firestore';
import type {
  ApprovedFeedback,
  Assignment,
  ListeningMode,
  Submission,
  TaskStatus,
  UserProfile,
} from '../types';
import { resolveStoryIllustration } from '../utils/storyMedia';
import BookJacketCover from './BookJacketCover';
import {
  buildStudentAssignments,
  computeTaskStatus,
  filterVisibleFeedbackForStudent,
  formatListeningDuration,
  getStatusLabel,
  getSubmissionSecondsListened,
} from '../utils/studioLogic';

interface StudentDashboardProps {
  tab: 'tasks' | 'progress';
  activeStudent: UserProfile;
  availableDemoStudents: UserProfile[];
  showStudentSwitcher: boolean;
  isCloudStudent: boolean;
  emailVerified?: boolean;
  loadingAssignments?: boolean;
  syncError?: string | null;
  onRefreshTasks?: () => void;
  onResendVerification?: () => Promise<void> | void;
  onRefreshVerification?: () => Promise<void> | void;
  onSwitchStudent: (studentId: string) => void;
  onOpenStudentLogin: () => void;
  onSignOut: () => void;
  assignments: Assignment[];
  submissions: Submission[];
  approvedFeedback: ApprovedFeedback[];
  onOpenAssignment: (assignment: Assignment) => void;
}

export function StudentDashboard({
  tab,
  activeStudent,
  availableDemoStudents,
  showStudentSwitcher,
  isCloudStudent,
  emailVerified = true,
  loadingAssignments = false,
  syncError = null,
  onRefreshTasks,
  onResendVerification,
  onRefreshVerification,
  onSwitchStudent,
  onOpenStudentLogin,
  onSignOut,
  assignments,
  submissions,
  approvedFeedback,
  onOpenAssignment,
}: StudentDashboardProps) {
  const [modeFilter, setModeFilter] = useState<'all' | ListeningMode>('all');
  const [copiedId, setCopiedId] = useState(false);
  const [cloudAssignments, setCloudAssignments] = useState<Assignment[]>([]);

  // Live Firestore subscription so newly created tasks sync immediately
  // in both Student Login mode and Teacher Previewing Student mode.
  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    try {
      const db = getFirestore();
      unsubscribe = onSnapshot(
        collection(db, 'assignments'),
        (snapshot) => {
          const docs: Assignment[] = snapshot.docs.map((docSnap) => {
            const data = docSnap.data() as Record<string, unknown>;
            return {
              ...(data as unknown as Assignment),
              id: (data.id as string) || docSnap.id,
              assignedScope: (data.assignedScope as Assignment['assignedScope']) || 'all',
              assignedStudentIds: Array.isArray(data.assignedStudentIds)
                ? (data.assignedStudentIds as string[])
                : typeof data.studentId === 'string'
                  ? [data.studentId]
                  : [],
              assignedStudentEmails: Array.isArray(data.assignedStudentEmails)
                ? (data.assignedStudentEmails as string[])
                : typeof data.studentEmail === 'string'
                  ? [data.studentEmail]
                  : [],
            };
          });
          setCloudAssignments(docs);
        },
        () => {
          // Silently fall back to prop-supplied assignments if broad collection reads are restricted
        }
      );
    } catch {
      // Ignore if Firestore is not initialized
    }
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, []);

  const mergedAssignments = useMemo(() => {
    const byId = new Map<string, Assignment>();
    for (const item of assignments) {
      byId.set(item.id, item);
    }
    for (const item of cloudAssignments) {
      byId.set(item.id, item);
    }
    return Array.from(byId.values());
  }, [assignments, cloudAssignments]);

  const assigned = useMemo(() => {
    const base = buildStudentAssignments(
      activeStudent.uid,
      mergedAssignments,
      activeStudent.email
    );
    const seen = new Set(base.map((a) => a.id));
    const normalizedEmail = activeStudent.email?.trim().toLowerCase();
    const extra = mergedAssignments.filter((a) => {
      if (seen.has(a.id)) return false;
      if (a.assignedScope === 'all') return true;
      if (a.assignedStudentIds?.includes(activeStudent.uid)) return true;
      if (
        normalizedEmail &&
        a.assignedStudentEmails?.some((e) => e.trim().toLowerCase() === normalizedEmail)
      ) {
        return true;
      }
      return false;
    });
    return [...base, ...extra];
  }, [activeStudent.uid, activeStudent.email, mergedAssignments]);

  async function handleCopyId() {
    try {
      await navigator.clipboard.writeText(activeStudent.uid);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted iframes
    }
  }

  const studentSubsByAssignment = useMemo(() => {
    const map = new Map<string, Submission>();
    for (const s of submissions) {
      if (s.studentId === activeStudent.uid) {
        map.set(s.assignmentId, s);
      }
    }
    return map;
  }, [submissions, activeStudent.uid]);

  // STRICT GATE: Only approvedFeedback rows are ever passed into the student view.
  const visibleFeedback = useMemo(
    () => filterVisibleFeedbackForStudent(activeStudent.uid, approvedFeedback),
    [activeStudent.uid, approvedFeedback]
  );

  const approvedBySubId = useMemo(
    () => new Map(visibleFeedback.map((f) => [f.submissionId, f])),
    [visibleFeedback]
  );

  const filteredTasks = assigned.filter((a) => modeFilter === 'all' || a.mode === modeFilter);

  const studentSubs = submissions.filter((s) => s.studentId === activeStudent.uid);
  const totalMinutes = studentSubs.reduce((sum, s) => sum + s.minutesListened, 0);
  const awaitingApprovalCount = studentSubs.filter(
    (s) => !approvedBySubId.has(s.id) && s.status !== 'feedback_ready'
  ).length;

  function renderStatus(status: TaskStatus) {
    if (status === 'feedback_ready') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F766E]">
          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
          {getStatusLabel(status)}
        </span>
      );
    }
    if (status === 'completed') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#A1520B]">
          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
          {getStatusLabel(status)}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#525B6B]">
        <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
        {getStatusLabel(status)}
      </span>
    );
  }

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
      <div className="border-b border-[#E3E6EC] pb-6 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#525B6B] mb-2">
            Student Portal · {activeStudent.displayName} · CEFR {activeStudent.cefrLevel}
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#141923]">
            {tab === 'tasks' ? 'My listening tasks' : 'Feedback & progress'}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-[#525B6B]">
            {activeStudent.email && <span>{activeStudent.email}</span>}
            {activeStudent.email && <span aria-hidden="true">·</span>}
            <button
              type="button"
              onClick={handleCopyId}
              className="inline-flex items-center gap-1 hover:text-[#141923] transition-colors cursor-pointer"
              title="Copy your Student ID to share with your teacher"
            >
              <span>ID: {activeStudent.uid}</span>
              {copiedId ? (
                <Check className="w-3 h-3 text-[#0F766E]" aria-hidden="true" />
              ) : (
                <Copy className="w-3 h-3" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {showStudentSwitcher && (
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="preview-student" className="text-xs text-[#525B6B] whitespace-nowrap">
                Viewing as
              </label>
              <select
                id="preview-student"
                value={activeStudent.uid}
                onChange={(e) => onSwitchStudent(e.target.value)}
                className="h-9 px-3 rounded-lg border border-[#CBD1DC] bg-white text-xs font-medium text-[#141923] focus:outline-none focus:border-[#244372]"
              >
                {availableDemoStudents.map((stu) => (
                  <option key={stu.uid} value={stu.uid}>
                    {stu.displayName} ({stu.cefrLevel})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={onOpenStudentLogin}
                className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium text-[#244372] bg-white border border-[#244372] rounded-lg hover:bg-[#EDF2F8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                Student Login
              </button>
            </div>
          )}

          {!showStudentSwitcher && (
            <button
              type="button"
              onClick={isCloudStudent ? onSignOut : onOpenStudentLogin}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium text-[#141923] bg-white border border-[#CBD1DC] rounded-lg hover:bg-[#F0F2F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              {isCloudStudent ? 'Sign out' : 'Switch Student'}
            </button>
          )}

          {tab === 'tasks' && (
            <div className="inline-flex p-1 bg-[#F0F2F5] rounded-lg">
              {(['all', 'intensive', 'extensive'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setModeFilter(m)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    modeFilter === m
                      ? 'bg-white text-[#141923] shadow-sm'
                      : 'text-[#525B6B] hover:text-[#141923]'
                  }`}
                >
                  {m === 'all' ? 'All Tasks' : m === 'intensive' ? 'Intensive' : 'Extensive'}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {isCloudStudent && !emailVerified && (
        <div
          role="status"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-[#FBF3E8] border border-[#EBD2B0] text-sm text-[#A1520B]"
        >
          <p className="leading-relaxed">
            Please verify <span className="font-mono text-xs">{activeStudent.email}</span> from the
            link we sent to unlock lessons assigned directly to your email address.
          </p>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onResendVerification && (
              <button
                type="button"
                onClick={onResendVerification}
                className="px-3 py-1.5 text-xs font-medium text-[#A1520B] bg-white border border-[#EBD2B0] rounded-lg hover:bg-[#FFF9F2] cursor-pointer"
              >
                Resend Email
              </button>
            )}
            {onRefreshVerification && (
              <button
                type="button"
                onClick={onRefreshVerification}
                className="px-3 py-1.5 text-xs font-medium text-white bg-[#A1520B] rounded-lg hover:bg-[#824108] cursor-pointer"
              >
                I Verified — Refresh
              </button>
            )}
          </div>
        </div>
      )}

      {syncError && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-[#FDF0EE] border border-[#F5C6C2] text-sm text-[#B42318]"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{syncError}</span>
          </div>
          {onRefreshTasks && (
            <button
              type="button"
              onClick={onRefreshTasks}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#B42318] bg-white border border-[#F5C6C2] rounded-lg hover:bg-[#FFF7F6] shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry Sync
            </button>
          )}
        </div>
      )}

      {tab === 'tasks' && (
        <>
          {loadingAssignments ? (
            <div className="bg-white border border-[#E3E6EC] rounded-xl p-10 text-center flex flex-col items-center gap-3">
              <Loader2 className="w-5 h-5 animate-spin text-[#244372]" aria-hidden="true" />
              <p className="text-sm text-[#525B6B]">Loading your assigned listening lessons…</p>
            </div>
          ) : filteredTasks.length === 0 ? (
            <div className="bg-white border border-[#E3E6EC] rounded-xl p-10 text-center space-y-3">
              <p className="text-sm font-medium text-[#141923]">
                No listening assignments for {activeStudent.displayName} yet.
              </p>
              <p className="text-xs text-[#525B6B] max-w-md mx-auto leading-relaxed">
                {modeFilter === 'all'
                  ? `Create a lesson in Teacher Studio and assign it to Whole Class or directly to ${activeStudent.email || activeStudent.uid}.`
                  : `No ${modeFilter} lessons match this filter. Try switching to All Tasks.`}
              </p>
              {onRefreshTasks && modeFilter === 'all' && (
                <button
                  type="button"
                  onClick={onRefreshTasks}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#141923] bg-white border border-[#CBD1DC] rounded-lg hover:bg-[#F0F2F5] transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  Refresh Tasks
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredTasks.map((assignment) => {
                const sub = studentSubsByAssignment.get(assignment.id);
                const approved = sub ? approvedBySubId.get(sub.id) : undefined;
                const status = computeTaskStatus(sub, approved);
                const illustration = resolveStoryIllustration(assignment);

                return (
                  <article
                    key={assignment.id}
                    className="bg-white border border-[#E3E6EC] rounded-xl overflow-hidden flex flex-col hover:border-[#CBD1DC] transition-colors"
                  >
                    <BookJacketCover
                      src={illustration}
                      title={assignment.title}
                      author={assignment.author}
                      layout="landscape"
                      className="!rounded-none !border-x-0 !border-t-0"
                    />
                    <div className="p-6 flex flex-col flex-1">
                      <div className="flex items-center justify-between gap-2 mb-3">
                        <span className="text-xs font-mono text-[#525B6B] tabular-nums">
                          {assignment.cefrLevel} · {assignment.mode === 'intensive' ? 'Intensive' : 'Extensive'} · {assignment.durationMinutes} min
                        </span>
                        {renderStatus(status)}
                      </div>

                      <h2 className="font-display text-xl font-semibold text-[#141923] mb-1">
                        {assignment.title}
                      </h2>
                      <p className="text-xs text-[#525B6B] mb-3">
                        {assignment.author} · {assignment.topic}
                      </p>
                      <p className="text-sm text-[#525B6B] leading-relaxed mb-3 flex-1">
                        Pre-listening: {assignment.preListening.strategy}
                      </p>
                      {sub?.transcriptHintAllowed ? (
                        <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F766E] mb-4">
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          Transcript hint unlocked by teacher
                        </p>
                      ) : assignment.transcriptPolicy === 'teacher_only' ? (
                        <p className="inline-flex items-center gap-1.5 text-xs text-[#525B6B] mb-4">
                          <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                          Listening focus · transcript hidden
                        </p>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => onOpenAssignment(assignment)}
                        className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                          status === 'not_started'
                            ? 'bg-[#244372] text-white hover:bg-[#1B3459]'
                            : 'bg-white text-[#141923] border border-[#CBD1DC] hover:bg-[#F0F2F5]'
                        }`}
                      >
                        {status === 'not_started'
                          ? 'Start Lesson'
                          : status === 'completed'
                            ? 'Review Responses'
                            : 'Revisit Lesson'}
                        <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {tab === 'progress' && (
        <div className="space-y-8">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-px bg-[#E3E6EC] border border-[#E3E6EC] rounded-xl overflow-hidden">
            <div className="bg-white p-6">
              <p className="text-xs text-[#525B6B] mb-1">Completed Lessons</p>
              <p className="font-mono text-2xl font-medium text-[#141923] tabular-nums">
                {studentSubs.length}
              </p>
            </div>
            <div className="bg-white p-6">
              <p className="text-xs text-[#525B6B] mb-1">Total Listening Time</p>
              <p className="font-mono text-2xl font-medium text-[#141923] tabular-nums">
                {formatListeningDuration(getSubmissionSecondsListened(totalMinutes))}
              </p>
            </div>
            <div className="bg-white p-6">
              <p className="text-xs text-[#525B6B] mb-1">Teacher-Approved Notes</p>
              <p className="font-mono text-2xl font-medium text-[#141923] tabular-nums">
                {visibleFeedback.length}
              </p>
            </div>
          </div>

          {awaitingApprovalCount > 0 && (
            <div className="flex items-start gap-3 p-4 rounded-xl bg-[#FBF3E8] border border-[#EBD2B0] text-sm text-[#A1520B]">
              <Lock className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <p>
                {awaitingApprovalCount} completed lesson{awaitingApprovalCount === 1 ? ' is' : 's are'}{' '}
                waiting for your teacher’s review. Feedback appears below once your teacher approves it.
              </p>
            </div>
          )}

          <div className="space-y-4">
            <h2 className="font-display text-2xl font-semibold text-[#141923]">
              Teacher-approved feedback
            </h2>
            {visibleFeedback.length === 0 ? (
              <div className="bg-white border border-[#E3E6EC] rounded-xl p-10 text-center text-sm text-[#525B6B]">
                No approved feedback has been released yet. Complete a task and check back after your teacher reviews your answers.
              </div>
            ) : (
              visibleFeedback.map((entry) => (
                <article
                  key={entry.submissionId}
                  className="bg-white border border-[#E3E6EC] rounded-xl p-6 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3E6EC] pb-3">
                    <h3 className="font-display text-xl font-semibold text-[#141923]">
                      {entry.assignmentTitle}
                    </h3>
                    <span className="text-xs text-[#0F766E] font-medium">
                      Approved by {entry.approvedByName}
                    </span>
                  </div>
                  <p className="text-sm text-[#141923] leading-relaxed">
                    {entry.feedbackText}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs pt-1">
                    {entry.strengths.length > 0 ? (
                      <div>
                        <p className="font-semibold text-[#0F766E] mb-1">What went well</p>
                        <ul className="list-disc ml-4 space-y-1 text-[#525B6B]">
                          {entry.strengths.map((s) => (
                            <li key={s}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <div>
                        <p className="font-semibold text-[#525B6B] mb-1">
                          No mastery strengths detected yet
                        </p>
                        <p className="text-[#525B6B]">
                          Review the focus items below and try again after listening through the full passage.
                        </p>
                      </div>
                    )}
                    {entry.growthAreas.length > 0 && (
                      <div>
                        <p className="font-semibold text-[#A1520B] mb-1">Focus next</p>
                        <ul className="list-disc ml-4 space-y-1 text-[#525B6B]">
                          {entry.growthAreas.map((g) => (
                            <li key={g}>{g}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </article>
              ))
            )}
          </div>
        </div>
      )}
    </section>
  );
}