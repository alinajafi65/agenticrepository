import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Loader2,
  MessageSquare,
  Send,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import {
  ACTIVITY_TYPE_META,
  type AgentChatTurn,
  type ApprovedFeedback,
  type Assignment,
  type FeedbackDraft,
  type LearnerProfileMemory,
  type NextStepRecommendation,
  type StudentAnalyticsRow,
  type Submission,
  type UserProfile,
} from '../types';
import {
  buildEmptyStrengthsNotice,
  collaborateFeedbackDraft,
  generateSlaDiagnosticDraft,
} from '../utils/agenticEngine';
import { getEnrolledStudents } from '../utils/cohort';
import {
  buildStudyDataCsv,
  formatBreakdownTag,
  isBreakdownTag,
  listProfileTags,
} from '../utils/learnerMemory';
import {
  formatListeningDuration,
  getSubmissionSecondsListened,
} from '../utils/studioLogic';
import {
  FEEDBACK_ACTION_CHIPS,
  FEEDBACK_TONE_CHIPS,
} from '../utils/feedbackToolkit';
import { getSlaPhaseMeta } from '../utils/slaTaxonomy';
import { deduplicateSubmissionsByPair } from '../utils/studentQa';
import { useAgentStatus } from '../context/AgentStatusContext';

interface TeacherAnalyticsProps {
  teacherName: string;
  assignments: Assignment[];
  submissions: Submission[];
  students: UserProfile[];
  learnerProfiles?: Record<string, LearnerProfileMemory>;
  feedbackDrafts: Record<string, FeedbackDraft>;
  approvedFeedback: Record<string, ApprovedFeedback>;
  initialAssignmentFilter?: string;
  onSaveFeedbackDraft: (draft: FeedbackDraft) => Promise<void> | void;
  onApproveAndRelease: (
    draft: FeedbackDraft,
    submission: Submission,
    unlockTranscriptHint: boolean
  ) => Promise<void> | void;
  onAssignNextStep: (
    nextStep: NextStepRecommendation,
    student: UserProfile
  ) => Promise<void> | void;
}

function formatTagTitle(tag: Parameters<typeof formatBreakdownTag>[0]): string {
  return formatBreakdownTag(tag).replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatMemoryTimestamp(updatedAt?: string): string {
  if (!updatedAt) return 'Timestamp unavailable';
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) return updatedAt;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function TeacherAnalytics({
  teacherName,
  assignments,
  submissions,
  students,
  learnerProfiles = {},
  feedbackDrafts,
  approvedFeedback,
  initialAssignmentFilter = 'all',
  onSaveFeedbackDraft,
  onApproveAndRelease,
  onAssignNextStep,
}: TeacherAnalyticsProps) {
  const [assignmentFilter, setAssignmentFilter] = useState<string>(initialAssignmentFilter);
  const [selectedSubmissionId, setSelectedSubmissionId] = useState<string>('');
  const [chatBySubmission, setChatBySubmission] = useState<Record<string, AgentChatTurn[]>>({});
  const [chatInput, setChatInput] = useState('');
  const [loadingDraft, setLoadingDraft] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [assigningNext, setAssigningNext] = useState(false);
  const [unlockTranscriptHint, setUnlockTranscriptHint] = useState(false);
  const { setAgentStatus } = useAgentStatus();
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedToolkitChips, setSelectedToolkitChips] = useState<string[]>([]);
  const [toolkitExpanded, setToolkitExpanded] = useState<boolean>(true);
  const [drawerStudentId, setDrawerStudentId] = useState<string | null>(null);

  useEffect(() => {
    setAssignmentFilter(initialAssignmentFilter || 'all');
  }, [initialAssignmentFilter]);

  useEffect(() => {
    setAgentStatus('SLA Agent', 'Loaded cohort telemetry', 'ready');
  }, [setAgentStatus]);

  const dedupedSubmissions = useMemo(
    () => deduplicateSubmissionsByPair(submissions),
    [submissions]
  );

  const rosterStudents = useMemo(
    () => getEnrolledStudents(students),
    [students]
  );

  const analyticsRows: StudentAnalyticsRow[] = useMemo(() => {
    return rosterStudents.map((stu) => {
      const assigned = assignments.filter(
        (a) =>
          a.assignedScope === 'all' ||
          a.assignedStudentIds.includes(stu.uid) ||
          (stu.email &&
            a.assignedStudentEmails?.some(
              (em) => em.toLowerCase() === stu.email!.toLowerCase()
            ))
      );
      const stuSubs = dedupedSubmissions.filter((s) => s.studentId === stu.uid);
      const scored = stuSubs.filter((s) => s.autoScore >= 0);
      const avgScore =
        scored.length > 0
          ? Math.round(scored.reduce((acc, s) => acc + s.autoScore, 0) / scored.length)
          : null;

      return {
        student: stu,
        assignedCount: assigned.length,
        completedCount: stuSubs.length,
        feedbackReadyCount: stuSubs.filter((s) => s.status === 'feedback_ready').length,
        pendingReviewCount: stuSubs.filter((s) => s.status === 'completed').length,
        totalReplays: stuSubs.reduce(
          (acc, s) => acc + (s.fullReplayCount ?? s.replayCount ?? 0),
          0
        ),
        extensiveMinutes: Number(
          stuSubs
            .filter((s) => s.mode === 'extensive')
            .reduce((acc, s) => acc + (s.minutesListened || 0), 0)
            .toFixed(4)
        ),
        totalMinutes: Number(
          stuSubs.reduce((acc, s) => acc + (s.minutesListened || 0), 0).toFixed(4)
        ),
        averageAutoScore: avgScore,
      };
    });
  }, [rosterStudents, assignments, dedupedSubmissions]);

  const filteredSubmissions = useMemo(() => {
    return dedupedSubmissions.filter((sub) =>
      assignmentFilter === 'all' ? true : sub.assignmentId === assignmentFilter
    );
  }, [dedupedSubmissions, assignmentFilter]);

  const activeSubmission =
    filteredSubmissions.find((s) => s.id === selectedSubmissionId) ??
    filteredSubmissions[0] ??
    null;

  const activeAssignment = activeSubmission
    ? assignments.find((a) => a.id === activeSubmission.assignmentId) ?? null
    : null;

  const activeStudent = activeSubmission
    ? rosterStudents.find((s) => s.uid === activeSubmission.studentId) ?? null
    : null;

  const currentDraft = activeSubmission ? feedbackDrafts[activeSubmission.id] ?? null : null;
  const activeChat = activeSubmission ? chatBySubmission[activeSubmission.id] ?? [] : [];

  useEffect(() => {
    if (!activeSubmission) return;
    if (selectedSubmissionId !== activeSubmission.id) {
      setSelectedSubmissionId(activeSubmission.id);
    }
    const existing = feedbackDrafts[activeSubmission.id];
    setUnlockTranscriptHint(
      Boolean(activeSubmission.transcriptHintAllowed || existing?.recommendTranscriptHint)
    );
  }, [activeSubmission?.id]);

  async function handleBuildInitialDraft(sub: Submission, asg: Assignment) {
    setErrorMsg(null);
    setLoadingDraft(true);
    try {
      const draft = await generateSlaDiagnosticDraft({ assignment: asg, submission: sub });
      await onSaveFeedbackDraft(draft);
      setUnlockTranscriptHint(Boolean(draft.recommendTranscriptHint));
      const fullReplays = sub.fullReplayCount ?? sub.replayCount;
      setChatBySubmission((prev) => ({
        ...prev,
        [sub.id]: [
          {
            id: `fb_init_${Date.now()}`,
            role: 'agent',
            text: `I’ve prepared an SLA diagnostic draft for ${sub.studentName} (${fullReplays} full ${fullReplays === 1 ? 'replay' : 'replays'} at ${sub.playbackSpeedUsed}x speed). Would you like to adjust the tone, unlock the transcript hint, or refine the next-step micro-drill?`,
            options: [
              'Make the tone warmer and more encouraging',
              'Unlock the transcript hint for this student',
              'Keep transcript hidden and push for close listening',
            ],
            timestamp: new Date().toISOString(),
          },
        ],
      }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate feedback draft.');
    } finally {
      setLoadingDraft(false);
    }
  }

  async function handleSendFeedbackChat(messageOverride?: string, chipIdsOverride?: string[]) {
    if (!activeSubmission || !activeAssignment || !currentDraft) return;
    const chipsToUse = chipIdsOverride ?? selectedToolkitChips;
    const text = (messageOverride ?? chatInput).trim();
    if (!text && chipsToUse.length === 0) return;

    const chipLabels = chipsToUse
      .map((id) => [...FEEDBACK_TONE_CHIPS, ...FEEDBACK_ACTION_CHIPS].find((c) => c.id === id)?.label)
      .filter((l): l is string => Boolean(l));
    const displayTurnText = [
      chipLabels.length > 0 ? `[${chipLabels.join(' · ')}]` : '',
      text,
    ]
      .filter(Boolean)
      .join(' ');

    setErrorMsg(null);
    const teacherTurn: AgentChatTurn = {
      id: `fbt_${Date.now()}`,
      role: 'teacher',
      text: displayTurnText,
      timestamp: new Date().toISOString(),
    };
    const updatedHistory = [...activeChat, teacherTurn];
    setChatBySubmission((prev) => ({
      ...prev,
      [activeSubmission.id]: updatedHistory,
    }));
    if (!messageOverride) setChatInput('');
    setLoadingDraft(true);
    setAgentStatus('SLA Agent', `Refining feedback for ${activeSubmission.studentName}…`, 'working');

    try {
      const res = await collaborateFeedbackDraft({
        assignment: activeAssignment,
        submission: activeSubmission,
        currentDraft,
        selectedChipIds: chipsToUse,
        chatHistory: updatedHistory.map((t) => ({ role: t.role, text: t.text })),
        teacherMessage: text,
      });
      if (res?.updatedDraft) {
        await onSaveFeedbackDraft(res.updatedDraft);
        if (typeof res.updatedDraft.recommendTranscriptHint === 'boolean') {
          setUnlockTranscriptHint(res.updatedDraft.recommendTranscriptHint);
        }
      }
      setSelectedToolkitChips([]);
      setChatBySubmission((prev) => ({
        ...prev,
        [activeSubmission.id]: [
          ...updatedHistory,
          {
            id: `fba_${Date.now()}`,
            role: 'agent',
            text: res.agentReply,
            options: res.quickOptions,
            timestamp: new Date().toISOString(),
          },
        ],
      }));
      setAgentStatus('SLA Agent', `Updated draft for ${activeSubmission.studentName}`, 'ready');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not update feedback draft.';
      setErrorMsg(msg);
      setChatBySubmission((prev) => ({
        ...prev,
        [activeSubmission.id]: [
          ...updatedHistory,
          {
            id: `fba_err_${Date.now()}`,
            role: 'agent',
            text: `I couldn't apply that edit right now (${msg}). Try one of the quick options below.`,
            options: [
              'Make the tone warmer and more encouraging',
              'Make it shorter and simpler for the student',
              'Add a specific connected-speech practice tip',
            ],
            timestamp: new Date().toISOString(),
          },
        ],
      }));
    } finally {
      setLoadingDraft(false);
    }
  }

  async function handleReleaseFeedback() {
    if (!activeSubmission || !currentDraft) return;
    setErrorMsg(null);
    setReleasing(true);
    try {
      await onApproveAndRelease(currentDraft, activeSubmission, unlockTranscriptHint);
      setBannerMsg(
        `Feedback released to ${activeSubmission.studentName}${
          unlockTranscriptHint ? ' with transcript hint unlocked' : ''
        }.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to release feedback.');
    } finally {
      setReleasing(false);
    }
  }

  async function handleAssignRecommendedLesson() {
    if (!currentDraft || !activeStudent) return;
    setAssigningNext(true);
    try {
      await onAssignNextStep(currentDraft.nextStepRecommendation, activeStudent);
      setBannerMsg(
        `Assigned adaptive remediation drill "${currentDraft.nextStepRecommendation.title}" to ${activeStudent.displayName}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not assign follow-up lesson.');
    } finally {
      setAssigningNext(false);
    }
  }

  const totalSecondsAll = analyticsRows.reduce(
    (acc, r) => acc + getSubmissionSecondsListened(r.totalMinutes),
    0
  );
  const pendingTotal = dedupedSubmissions.filter((s) => s.status === 'completed').length;
  const drawerRow = drawerStudentId
    ? analyticsRows.find((r) => r.student.uid === drawerStudentId) ?? null
    : null;
  const drawerSubs = drawerStudentId
    ? dedupedSubmissions.filter((s) => s.studentId === drawerStudentId)
    : [];
  const drawerProfile = drawerStudentId ? learnerProfiles[drawerStudentId] : undefined;
  const drawerTags = listProfileTags(drawerProfile);

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 pb-28 space-y-8">
      <div className="border-b border-[#E3E6EC] pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#525B6B] mb-1.5">
            Teacher Studio · Formative Assessment &amp; Telemetry
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#141923]">
            Student Analytics &amp; Feedback Chat
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-[#525B6B] tabular-nums">
          <span>
            Pending Review: <strong className="text-[#141923]">{pendingTotal}</strong>
          </span>
          <span>·</span>
          <span>
            Class Listening:{' '}
            <strong className="text-[#141923]">{formatListeningDuration(totalSecondsAll)}</strong>
          </span>
          <button
            type="button"
            onClick={() => {
              const csv = buildStudyDataCsv({ submissions, assignments });
              const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.download = 'listenlab-study-data.csv';
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
              URL.revokeObjectURL(url);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 font-sans text-xs font-medium text-[#244372] bg-white border border-[#CBD1DC] rounded-lg hover:bg-[#EDF2F8] cursor-pointer"
          >
            <Download aria-hidden="true" className="w-3.5 h-3.5" />
            Export Study Data (CSV)
          </button>
        </div>
      </div>

      {bannerMsg && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 p-4 rounded-xl bg-[#EAF5F3] border border-[#B7E1DA] text-sm text-[#0F766E]"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 aria-hidden="true" className="w-4 h-4 shrink-0" />
            {bannerMsg}
          </span>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            className="text-xs underline underline-offset-4 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex items-center gap-2.5 p-4 rounded-xl bg-[#FDF0EE] border border-[#F5C6C2] text-sm text-[#B42318]"
        >
          <AlertCircle aria-hidden="true" className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Cohort Analytics Table */}
      <div className="bg-white border border-[#E3E6EC] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E3E6EC] flex items-center justify-between">
          <h2 className="font-display text-xl font-semibold text-[#141923]">
            Cohort Listening Progress
          </h2>
          <span className="text-xs text-[#525B6B]">
            {rosterStudents.length} enrolled {rosterStudents.length === 1 ? 'learner' : 'learners'}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-[#E3E6EC] bg-[#F6F7F9] text-xs font-medium text-[#525B6B]">
                <th className="py-3 px-5">Student</th>
                <th className="py-3 px-4">CEFR</th>
                <th className="py-3 px-4">Completed</th>
                <th className="py-3 px-4">Full Replays</th>
                <th className="py-3 px-4">Listening Time</th>
                <th className="py-3 px-4">Objective Score</th>
                <th className="py-3 px-4">Recurring Patterns</th>
                <th className="py-3 px-5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E3E6EC]">
              {analyticsRows.map((row) => {
                const profileTags = listProfileTags(learnerProfiles[row.student.uid]);
                return (
                  <tr
                    key={row.student.uid}
                    role="button"
                    tabIndex={0}
                    onClick={() => setDrawerStudentId(row.student.uid)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setDrawerStudentId(row.student.uid);
                      }
                    }}
                    className="hover:bg-[#EDF2F8]/60 transition-colors cursor-pointer focus:outline-none focus:bg-[#EDF2F8]/70"
                    title="Click to inspect 4-phase SLA/TESOL tags, replay telemetry, and recent submissions"
                  >
                    <td className="py-3.5 px-5 font-medium text-[#141923]">
                      {row.student.displayName}
                      {row.student.email && (
                        <span className="block text-xs font-normal text-[#525B6B]">
                          {row.student.email}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs">{row.student.cefrLevel}</td>
                    <td className="py-3.5 px-4 font-mono text-xs tabular-nums">
                      {row.completedCount} / {row.assignedCount}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs tabular-nums">{row.totalReplays}</td>
                    <td className="py-3.5 px-4 font-mono text-xs tabular-nums">
                      {formatListeningDuration(getSubmissionSecondsListened(row.totalMinutes))} (
                      {formatListeningDuration(getSubmissionSecondsListened(row.extensiveMinutes))}{' '}
                      ext)
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs tabular-nums">
                      {row.averageAutoScore !== null ? `${row.averageAutoScore}%` : 'Open-ended'}
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      {(() => {
                        const profile = learnerProfiles[row.student.uid];
                        const updatedTooltip = profile?.updatedAt
                          ? `Last updated: ${formatMemoryTimestamp(profile.updatedAt)}`
                          : 'Last updated: unavailable';
                        if (profileTags.length === 0) {
                          return (
                            <span className="inline-flex px-2 py-0.5 rounded-md text-[10px] font-medium bg-[#F6F7F9] border border-[#E3E6EC] text-[#525B6B]">
                              No recurring gaps yet
                            </span>
                          );
                        }
                        return (
                          <div className="flex flex-wrap gap-1">
                            {profileTags.map((t) => {
                              const phase = getSlaPhaseMeta(t.tag);
                              return (
                                <span
                                  key={t.tag}
                                  title={`${phase.label} (${phase.citation}) · ${formatTagTitle(t.tag)} ×${t.count} · ${updatedTooltip}`}
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium border whitespace-nowrap ${phase.badgeClass}`}
                                >
                                  <span className={`w-1.5 h-1.5 rounded-full ${phase.dotClass}`} aria-hidden="true" />
                                  {formatTagTitle(t.tag)} ×{t.count}
                                </span>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="py-3.5 px-5 text-xs">
                      {row.pendingReviewCount > 0 ? (
                        <span className="px-2.5 py-1 rounded-md bg-[#FDF6EC] text-[#A1520B] font-medium">
                          {row.pendingReviewCount} awaiting review
                        </span>
                      ) : row.feedbackReadyCount > 0 ? (
                        <span className="px-2.5 py-1 rounded-md bg-[#EAF5F3] text-[#0F766E] font-medium">
                          All reviewed
                        </span>
                      ) : (
                        <span className="text-[#525B6B]">No submissions yet</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Submission Selector & Conversational Feedback Studio */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-2xl font-semibold text-[#141923]">
            Submission Review &amp; Agent Feedback Co-Design
          </h2>
          <select
            aria-label="Filter submissions by assignment"
            value={assignmentFilter}
            onChange={(e) => setAssignmentFilter(e.target.value)}
            className="h-10 px-3 rounded-lg border border-[#CBD1DC] bg-white text-xs font-medium text-[#141923]"
          >
            <option value="all">All Lessons ({dedupedSubmissions.length} submissions)</option>
            {assignments.map((asg) => (
              <option key={asg.id} value={asg.id}>
                {asg.title} ({asg.cefrLevel})
              </option>
            ))}
          </select>
        </div>

        {filteredSubmissions.length === 0 ? (
          <div className="bg-white border border-[#E3E6EC] rounded-xl p-8 text-center text-sm text-[#525B6B]">
            No student submissions match this filter yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: Queue + Student Responses */}
            <div className="lg:col-span-5 space-y-5">
              <div className="bg-white border border-[#E3E6EC] rounded-xl divide-y divide-[#E3E6EC]">
                {filteredSubmissions.map((sub) => {
                  const asg = assignments.find((a) => a.id === sub.assignmentId);
                  const isSelected = activeSubmission?.id === sub.id;
                  const fullReplays = sub.fullReplayCount ?? sub.replayCount;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setSelectedSubmissionId(sub.id)}
                      className={`w-full text-left p-4 transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                        isSelected ? 'bg-[#EDF2F8]' : 'hover:bg-[#F6F7F9]'
                      }`}
                    >
                      <div>
                        <p className="text-sm font-semibold text-[#141923]">{sub.studentName}</p>
                        <p className="text-xs text-[#525B6B]">
                          {asg?.title ?? 'Listening Lesson'} · {fullReplays} full{' '}
                          {fullReplays === 1 ? 'replay' : 'replays'} ·{' '}
                          {sub.playbackSpeedUsed}x
                        </p>
                      </div>
                      <span
                        className={`text-[11px] font-medium px-2.5 py-1 rounded-md shrink-0 ${
                          sub.status === 'feedback_ready'
                            ? 'bg-[#EAF5F3] text-[#0F766E]'
                            : 'bg-[#FDF6EC] text-[#A1520B]'
                        }`}
                      >
                        {sub.status === 'feedback_ready' ? 'Released' : 'Needs Review'}
                      </span>
                    </button>
                  );
                })}
              </div>

              {activeSubmission && activeAssignment && (
                <div className="bg-white border border-[#E3E6EC] rounded-xl p-5 space-y-4">
                  <div className="border-b border-[#E3E6EC] pb-3">
                    <p className="text-xs font-mono text-[#525B6B] tabular-nums">
                      Telemetry ·{' '}
                      {formatListeningDuration(
                        getSubmissionSecondsListened(activeSubmission.minutesListened)
                      )}{' '}
                      ·{' '}
                      {(activeSubmission.fullReplayCount ?? activeSubmission.replayCount)} full{' '}
                      {(activeSubmission.fullReplayCount ?? activeSubmission.replayCount) === 1
                        ? 'replay'
                        : 'replays'}
                      {activeSubmission.sentenceLoopCount
                        ? ` · ${activeSubmission.sentenceLoopCount} A–B loops`
                        : ''}{' '}
                      · {activeSubmission.playbackSpeedUsed}x
                    </p>
                    <h3 className="font-display text-lg font-semibold text-[#141923] mt-0.5">
                      {activeSubmission.studentName}’s Responses
                    </h3>
                    {activeSubmission.breakdownTags && activeSubmission.breakdownTags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {activeSubmission.breakdownTags.map((tag) => {
                          const phase = getSlaPhaseMeta(tag);
                          return (
                            <span
                              key={tag}
                              title={`${phase.label} · ${phase.citation}`}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-medium ${phase.badgeClass}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${phase.dotClass}`} aria-hidden="true" />
                              {formatBreakdownTag(tag)}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  {activeSubmission.openResponseGrades &&
                    activeSubmission.openResponseGrades.length > 0 && (
                      <div className="p-3 rounded-lg bg-[#F6F7F9] border border-[#E3E6EC] space-y-2">
                        <p className="text-[11px] font-semibold text-[#244372]">
                          Structured Rubric Grades
                        </p>
                        {activeSubmission.openResponseGrades.map((grade, idx) => (
                          <div
                            key={`${grade.id ?? 'grade'}_${idx}`}
                            className="flex flex-col gap-1 p-2 rounded bg-white border border-[#E3E6EC] text-[11px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[#525B6B]">
                                {grade.id || `Item ${idx + 1}`}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                  grade.mastered
                                    ? 'bg-[#EAF5F3] text-[#0F766E]'
                                    : 'bg-[#FDF6EC] text-[#A1520B]'
                                }`}
                              >
                                {grade.mastered
                                  ? 'Mastered'
                                  : isBreakdownTag(grade.misconceptionTag)
                                    ? formatBreakdownTag(grade.misconceptionTag)
                                    : 'Needs support'}
                              </span>
                            </div>
                            <p className="text-[#141923]">{grade.targetedHint}</p>
                          </div>
                        ))}
                      </div>
                    )}

                  <div className="space-y-3 text-sm">
                    {activeAssignment.activities.map((block) => (
                      <div key={block.id} className="p-3.5 rounded-lg bg-[#F6F7F9] space-y-2">
                        <p className="text-xs font-semibold text-[#244372]">
                          {ACTIVITY_TYPE_META[block.type]?.shortLabel ?? block.type}: {block.title}
                        </p>

                        {block.questions?.map((q) => (
                          <div key={q.id} className="text-xs space-y-1">
                            <p className="text-[#525B6B]">{q.question}</p>
                            <p className="text-[#141923] font-medium bg-white p-2 rounded border border-[#E3E6EC]">
                              {activeSubmission.answers.comprehension[q.id] || '(No response)'}
                            </p>
                          </div>
                        ))}

                        {block.clozeItems?.map((item) => (
                          <div key={item.id} className="text-xs space-y-1">
                            <p className="text-[#525B6B]">{item.sentenceWithBlank}</p>
                            <p className="text-[#141923] font-medium bg-white p-2 rounded border border-[#E3E6EC]">
                              Answer:{' '}
                              <strong>
                                {activeSubmission.answers.cloze[item.id] || '(Blank)'}
                              </strong>{' '}
                              <span className="text-[#525B6B]">(Key: {item.answer})</span>
                            </p>
                          </div>
                        ))}

                        {block.type === 'gist' && (
                          <p className="text-xs text-[#141923] bg-white p-2 rounded border border-[#E3E6EC]">
                            {activeSubmission.answers.gist || '(No gist written)'}
                          </p>
                        )}
                        {block.type === 'mainIdea' && (
                          <p className="text-xs text-[#141923] bg-white p-2 rounded border border-[#E3E6EC]">
                            {activeSubmission.answers.mainIdea || '(No main idea written)'}
                          </p>
                        )}
                        {block.type === 'reflection' && (
                          <p className="text-xs text-[#141923] bg-white p-2 rounded border border-[#E3E6EC]">
                            {activeSubmission.answers.reflection || '(No reflection written)'}
                          </p>
                        )}
                        {!block.questions?.length &&
                          !block.clozeItems?.length &&
                          block.type !== 'gist' &&
                          block.type !== 'mainIdea' &&
                          block.type !== 'reflection' && (
                            <p className="text-xs text-[#141923] bg-white p-2 rounded border border-[#E3E6EC]">
                              {activeSubmission.answers.comprehension[block.id] || '(No response)'}
                            </p>
                          )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: Live Teacher–Agent Feedback Chat & Editable Release Card */}
            <div className="lg:col-span-7 space-y-5">
              {activeSubmission && activeAssignment && !currentDraft ? (
                <div className="bg-white border border-[#E3E6EC] rounded-xl p-8 text-center space-y-4">
                  <p className="font-display text-2xl font-semibold text-[#141923]">
                    Co-Design Formative Feedback for {activeSubmission.studentName}
                  </p>
                  <p className="text-sm text-[#525B6B] max-w-lg mx-auto">
                    Generate an initial SLA diagnostic draft based on {activeSubmission.studentName}’s
                    answers and listening telemetry, then refine it through live chat before releasing.
                  </p>
                  {(() => {
                    const memory = learnerProfiles[activeSubmission.studentId];
                    const tags = listProfileTags(memory);
                    if (tags.length === 0) return null;
                    const top = tags[0];
                    const stuLabel = activeStudent
                      ? `${activeStudent.displayName} (${activeStudent.cefrLevel})`
                      : activeSubmission.studentName;
                    return (
                      <p
                        title={`Last updated: ${formatMemoryTimestamp(memory?.updatedAt)} · Recorded tags: ${tags.map((t) => `${formatTagTitle(t.tag)} ×${t.count}`).join(', ')}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#EDF2F8] border border-[#C8D6EC] text-[11px] font-medium text-[#244372] mx-auto"
                      >
                        <Sparkles aria-hidden="true" className="w-3 h-3 shrink-0" />
                        Agent Memory · Memory loaded: {stuLabel} — prioritizing{' '}
                        {formatTagTitle(top.tag)} ×{top.count}
                      </p>
                    );
                  })()}
                  <button
                    type="button"
                    disabled={loadingDraft}
                    onClick={() => handleBuildInitialDraft(activeSubmission, activeAssignment)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] disabled:opacity-60 cursor-pointer"
                  >
                    {loadingDraft ? (
                      <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin" />
                    ) : (
                      <Sparkles aria-hidden="true" className="w-4 h-4" />
                    )}
                    Start Feedback Co-Design Chat
                  </button>
                </div>
              ) : (
                activeSubmission &&
                activeAssignment &&
                currentDraft && (
                  <>
                    {/* Live Feedback Co-Design Chat */}
                    <div className="bg-white border border-[#E3E6EC] rounded-xl overflow-hidden">
                      <div className="px-5 py-3.5 border-b border-[#E3E6EC] bg-[#F6F7F9] flex items-center justify-between">
                        <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#141923]">
                          <MessageSquare aria-hidden="true" className="w-4 h-4 text-[#244372]" />
                          Teacher–Agent Feedback Chat ({teacherName})
                        </span>
                        <span className="text-[11px] text-[#525B6B]">
                          Refines the release card below
                        </span>
                      </div>

                      {/* Expandable Multi-Select Feedback Tone & Strategy Toolkit */}
                      <div className="px-5 py-3 border-b border-[#E3E6EC] bg-[#F6F7F9]/50 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-[#141923]">
                            Feedback Tone &amp; Strategy Toolkit
                            {selectedToolkitChips.length > 0 && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-[#244372] text-white text-[10px] font-mono">
                                {selectedToolkitChips.length} selected
                              </span>
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() => setToolkitExpanded((prev) => !prev)}
                            className="text-[11px] font-medium text-[#244372] hover:underline cursor-pointer"
                          >
                            {toolkitExpanded ? 'Collapse' : 'Expand chips'}
                          </button>
                        </div>

                        {toolkitExpanded && (
                          <div className="space-y-2.5">
                            <div className="space-y-1">
                              <p className="text-[10px] font-semibold uppercase tracking-wide text-[#525B6B]">
                                Tone / Coaching
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {FEEDBACK_TONE_CHIPS.map((chip) => {
                                  const active = selectedToolkitChips.includes(chip.id);
                                  return (
                                    <button
                                      key={chip.id}
                                      type="button"
                                      onClick={() =>
                                        setSelectedToolkitChips((prev) =>
                                          prev.includes(chip.id)
                                            ? prev.filter((id) => id !== chip.id)
                                            : [...prev, chip.id]
                                        )
                                      }
                                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                                        active
                                          ? 'bg-[#244372] text-white border-[#244372]'
                                          : 'bg-white text-[#244372] border-[#C8D6EC] hover:bg-[#EDF2F8]'
                                      }`}
                                    >
                                      {chip.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="space-y-1">
                              <p className="text-[10px] font-semibold uppercase tracking-wide text-[#525B6B]">
                                Pedagogical Action
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {FEEDBACK_ACTION_CHIPS.map((chip) => {
                                  const active = selectedToolkitChips.includes(chip.id);
                                  return (
                                    <button
                                      key={chip.id}
                                      type="button"
                                      onClick={() =>
                                        setSelectedToolkitChips((prev) =>
                                          prev.includes(chip.id)
                                            ? prev.filter((id) => id !== chip.id)
                                            : [...prev, chip.id]
                                        )
                                      }
                                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                                        active
                                          ? 'bg-[#0F766E] text-white border-[#0F766E]'
                                          : 'bg-white text-[#0F766E] border-[#B7E1DA] hover:bg-[#EAF5F3]'
                                      }`}
                                    >
                                      {chip.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {selectedToolkitChips.length > 0 && (
                              <div className="flex items-center justify-end gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => setSelectedToolkitChips([])}
                                  className="text-[11px] text-[#525B6B] hover:text-[#141923] cursor-pointer"
                                >
                                  Clear
                                </button>
                                <button
                                  type="button"
                                  disabled={loadingDraft}
                                  onClick={() => void handleSendFeedbackChat()}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#244372] text-white text-[11px] font-semibold hover:bg-[#1B3459] disabled:opacity-50 cursor-pointer"
                                >
                                  <Sparkles aria-hidden="true" className="w-3 h-3" />
                                  Apply {selectedToolkitChips.length} Selected
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="p-5 space-y-3 max-h-72 overflow-y-auto">
                        {activeChat.length === 0 && (
                          <p className="text-xs text-[#525B6B]">
                            Combine one or more Tone/Action chips above with custom steering below.
                            Feedback stays strictly evidence-gated and never invents mastery when
                            accuracy is 0% or playback wasn’t recorded.
                          </p>
                        )}

                        {activeChat.map((turn) => (
                          <div
                            key={turn.id}
                            className={`space-y-2 ${
                              turn.role === 'teacher' ? 'text-right' : 'text-left'
                            }`}
                          >
                            <div
                              className={`inline-block max-w-[90%] rounded-xl px-4 py-2.5 text-sm leading-relaxed text-left ${
                                turn.role === 'teacher'
                                  ? 'bg-[#244372] text-white'
                                  : 'bg-[#F6F7F9] border border-[#E3E6EC] text-[#141923]'
                              }`}
                            >
                              {turn.text}
                            </div>
                            {turn.role === 'agent' && turn.options && turn.options.length > 0 && (
                              <div className="flex flex-wrap gap-2 pt-1">
                                {turn.options.map((opt) => (
                                  <button
                                    key={opt}
                                    type="button"
                                    disabled={loadingDraft}
                                    onClick={() => handleSendFeedbackChat(opt)}
                                    className="text-left text-xs font-medium text-[#244372] bg-[#EDF2F8] hover:bg-[#DCE6F5] border border-[#C8D6EC] rounded-lg px-3 py-1.5 cursor-pointer"
                                  >
                                    {opt}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleSendFeedbackChat();
                        }}
                        className="p-3.5 border-t border-[#E3E6EC] bg-[#F6F7F9]/60 flex gap-2"
                      >
                        <input
                          type="text"
                          value={chatInput}
                          onChange={(e) => setChatInput(e.target.value)}
                          placeholder="Tell the agent how to tailor this feedback…"
                          className="flex-1 h-10 px-3.5 rounded-lg border border-[#CBD1DC] bg-white text-sm focus:outline-none focus:border-[#244372]"
                        />
                        <button
                          type="submit"
                          disabled={loadingDraft || (!chatInput.trim() && selectedToolkitChips.length === 0)}
                          className="inline-flex items-center gap-1.5 px-4 h-10 text-xs font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] disabled:opacity-50 cursor-pointer"
                        >
                          <Send aria-hidden="true" className="w-3.5 h-3.5" />
                          Refine
                        </button>
                      </form>
                    </div>

                    {/* Editable Feedback Release Card */}
                    <div className="bg-white border border-[#E3E6EC] rounded-xl p-6 space-y-5">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3E6EC] pb-3">
                        <div className="space-y-1">
                          <h3 className="font-display text-xl font-semibold text-[#141923]">
                            Student Feedback Release Card
                          </h3>
                          {(() => {
                            const memory = learnerProfiles[activeSubmission.studentId];
                            const tags = listProfileTags(memory);
                            if (tags.length === 0) return null;
                            const top = tags[0];
                            const stuLabel = activeStudent
                              ? `${activeStudent.displayName} (${activeStudent.cefrLevel})`
                              : activeSubmission.studentName;
                            return (
                              <p
                                title={`Last updated: ${formatMemoryTimestamp(memory?.updatedAt)} · Recorded tags: ${tags.map((t) => `${formatTagTitle(t.tag)} ×${t.count}`).join(', ')}`}
                                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#EDF2F8] border border-[#C8D6EC] text-[11px] font-medium text-[#244372]"
                              >
                                <Sparkles aria-hidden="true" className="w-3 h-3 shrink-0" />
                                Agent Memory · Memory loaded: {stuLabel} — prioritizing{' '}
                                {formatTagTitle(top.tag)} ×{top.count}
                              </p>
                            );
                          })()}
                        </div>
                        {approvedFeedback[activeSubmission.id] && (
                          <span className="text-xs font-medium text-[#0F766E] bg-[#EAF5F3] px-2.5 py-1 rounded-md">
                            Previously Released
                          </span>
                        )}
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#525B6B] mb-1">
                          Feedback Message to {activeSubmission.studentName} (Editable)
                        </label>
                        <textarea
                          rows={4}
                          value={currentDraft.draftFeedback}
                          onChange={(e) =>
                            onSaveFeedbackDraft({
                              ...currentDraft,
                              draftFeedback: e.target.value,
                              updatedAt: new Date().toISOString(),
                            })
                          }
                          className="w-full p-3 rounded-lg border border-[#CBD1DC] text-sm leading-relaxed focus:outline-none focus:border-[#244372]"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                        {currentDraft.strengths.length > 0 ? (
                          <div className="p-3.5 rounded-lg bg-[#EAF5F3]/60 border border-[#B7E1DA]">
                            <p className="font-semibold text-[#0F766E] mb-1">Noticed Strengths</p>
                            <ul className="list-disc pl-4 space-y-1 text-[#141923]">
                              {currentDraft.strengths.map((s, i) => (
                                <li key={i}>{s}</li>
                              ))}
                            </ul>
                          </div>
                        ) : (
                          <div className="p-3.5 rounded-lg bg-[#F6F7F9] border border-[#E3E6EC]">
                            <p className="font-semibold text-[#525B6B] mb-1">
                              No mastery strengths detected yet
                            </p>
                            <p className="text-[#525B6B] leading-relaxed">
                              {buildEmptyStrengthsNotice({
                                assignment: activeAssignment,
                                submission: activeSubmission,
                              })}
                            </p>
                          </div>
                        )}
                        <div className="p-3.5 rounded-lg bg-[#F6F7F9] border border-[#E3E6EC]">
                          <p className="font-semibold text-[#141923] mb-1">Next Growth Focus</p>
                          <ul className="list-disc pl-4 space-y-1 text-[#525B6B]">
                            {currentDraft.growthAreas.map((g, i) => (
                              <li key={i}>{g}</li>
                            ))}
                          </ul>
                        </div>
                      </div>

                      {/* Transcript Hint Access Control */}
                      <div className="p-4 rounded-xl bg-[#F6F7F9] border border-[#E3E6EC] flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <p className="text-xs font-semibold text-[#141923] inline-flex items-center gap-1.5">
                            {unlockTranscriptHint ? (
                              <Eye aria-hidden="true" className="w-3.5 h-3.5 text-[#0F766E]" />
                            ) : (
                              <EyeOff aria-hidden="true" className="w-3.5 h-3.5 text-[#525B6B]" />
                            )}
                            Transcript Hint Scaffolding
                          </p>
                          <p className="text-xs text-[#525B6B]">
                            {currentDraft.transcriptHintReason ||
                              'Allow this student to view the written passage as a post-listening hint.'}
                          </p>
                        </div>
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#141923] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={unlockTranscriptHint}
                            onChange={(e) => setUnlockTranscriptHint(e.target.checked)}
                            className="accent-[#244372] w-4 h-4"
                          />
                          Unlock Transcript Hint
                        </label>
                      </div>

                      {/* Recommended Next-Step Lesson */}
                      {currentDraft.nextStepRecommendation && activeStudent && (
                        <div className="p-4 rounded-xl bg-[#EDF2F8] border border-[#C8D6EC] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-0.5">
                            <p className="text-[11px] font-semibold text-[#244372]">
                              Suggested Remediation Micro-Drill (
                              {currentDraft.nextStepRecommendation.cefrLevel} ·{' '}
                              {currentDraft.nextStepRecommendation.mode})
                            </p>
                            <p className="text-sm font-semibold text-[#141923]">
                              {currentDraft.nextStepRecommendation.title}
                            </p>
                            <p className="text-xs text-[#525B6B]">
                              {currentDraft.nextStepRecommendation.rationale}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={assigningNext}
                            onClick={handleAssignRecommendedLesson}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#244372] bg-white border border-[#244372] rounded-lg hover:bg-[#DCE6F5] whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            {assigningNext
                              ? 'Building Drill…'
                              : `Assign to ${activeStudent.displayName.split(' ')[0]}`}
                            <ArrowRight aria-hidden="true" className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      <div className="pt-2 flex justify-end">
                        <button
                          type="button"
                          disabled={releasing}
                          onClick={handleReleaseFeedback}
                          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0B5A54] disabled:opacity-60 cursor-pointer"
                        >
                          <UserCheck aria-hidden="true" className="w-4 h-4" />
                          {releasing ? 'Releasing…' : 'Approve & Release Feedback to Student'}
                        </button>
                      </div>
                    </div>
                  </>
                )
              )}
            </div>
          </div>
        )}
      </div>

      {/* Interactive Cohort Learner SLA/TESOL Side Drawer */}
      {drawerRow && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/35 backdrop-blur-[1px]"
          onClick={() => setDrawerStudentId(null)}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={`SLA/TESOL details for ${drawerRow.student.displayName}`}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md h-full bg-white border-l border-[#E3E6EC] shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-[#E3E6EC] bg-[#F6F7F9] flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-mono text-[#244372]">
                  SLA/TESOL Learner Profile · CEFR {drawerRow.student.cefrLevel}
                </p>
                <h3 className="font-display text-xl font-semibold text-[#141923]">
                  {drawerRow.student.displayName}
                </h3>
                {drawerRow.student.email && (
                  <p className="text-xs text-[#525B6B]">{drawerRow.student.email}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDrawerStudentId(null)}
                aria-label="Close learner drawer"
                className="p-1.5 rounded-lg text-[#525B6B] hover:text-[#141923] hover:bg-white cursor-pointer"
              >
                <X aria-hidden="true" className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {/* Replay & Listening Telemetry Summary */}
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-[#F6F7F9] border border-[#E3E6EC]">
                  <p className="text-[10px] font-mono uppercase text-[#525B6B]">Listening Time</p>
                  <p className="text-base font-semibold text-[#141923] mt-0.5 tabular-nums">
                    {formatListeningDuration(getSubmissionSecondsListened(drawerRow.totalMinutes))}
                  </p>
                  <p className="text-[10px] text-[#525B6B]">
                    {formatListeningDuration(getSubmissionSecondsListened(drawerRow.extensiveMinutes))} extensive
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-[#F6F7F9] border border-[#E3E6EC]">
                  <p className="text-[10px] font-mono uppercase text-[#525B6B]">Full Replays</p>
                  <p className="text-base font-semibold text-[#141923] mt-0.5 tabular-nums">
                    {drawerRow.totalReplays}
                  </p>
                  <p className="text-[10px] text-[#525B6B]">
                    {drawerRow.completedCount} / {drawerRow.assignedCount} completed
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-[#F6F7F9] border border-[#E3E6EC]">
                  <p className="text-[10px] font-mono uppercase text-[#525B6B]">Objective Score</p>
                  <p className="text-base font-semibold text-[#141923] mt-0.5 tabular-nums">
                    {drawerRow.averageAutoScore !== null ? `${drawerRow.averageAutoScore}%` : 'Open-ended'}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-[#F6F7F9] border border-[#E3E6EC]">
                  <p className="text-[10px] font-mono uppercase text-[#525B6B]">Needs Review</p>
                  <p className="text-base font-semibold text-[#141923] mt-0.5 tabular-nums">
                    {drawerRow.pendingReviewCount}
                  </p>
                </div>
              </div>

              {/* 4-Phase SLA/TESOL Diagnostic Tags */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-[#141923]">
                    4-Phase SLA/TESOL Diagnostic Tags
                  </h4>
                  {drawerProfile?.updatedAt && (
                    <span className="text-[10px] font-mono text-[#525B6B]">
                      {formatMemoryTimestamp(drawerProfile.updatedAt)}
                    </span>
                  )}
                </div>
                {drawerTags.length === 0 ? (
                  <p className="text-xs text-[#525B6B] bg-[#F6F7F9] border border-[#E3E6EC] rounded-xl p-3">
                    No recurring listening breakdown tags recorded yet for this learner.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {drawerTags.map((t) => {
                      const phase = getSlaPhaseMeta(t.tag);
                      return (
                        <div
                          key={t.tag}
                          className={`p-3 rounded-xl border ${phase.badgeClass} space-y-1`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold inline-flex items-center gap-1.5">
                              <span className={`w-2 h-2 rounded-full ${phase.dotClass}`} aria-hidden="true" />
                              {formatTagTitle(t.tag)}
                            </span>
                            <span className="text-[11px] font-mono font-semibold">×{t.count}</span>
                          </div>
                          <p className="text-[10px] opacity-85">
                            {phase.label} · {phase.citation}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Recent Submissions */}
              <div className="space-y-2.5">
                <h4 className="text-xs font-semibold text-[#141923]">
                  Recent Submissions ({drawerSubs.length})
                </h4>
                {drawerSubs.length === 0 ? (
                  <p className="text-xs text-[#525B6B] bg-[#F6F7F9] border border-[#E3E6EC] rounded-xl p-3">
                    No submissions yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {drawerSubs.map((sub) => {
                      const asg = assignments.find((a) => a.id === sub.assignmentId);
                      const replays = sub.fullReplayCount ?? sub.replayCount ?? 0;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => {
                            setSelectedSubmissionId(sub.id);
                            setAssignmentFilter('all');
                            setDrawerStudentId(null);
                          }}
                          className="w-full text-left p-3 rounded-xl bg-white border border-[#E3E6EC] hover:border-[#244372] hover:bg-[#F6F7F9] transition-colors space-y-1 cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-[#141923] truncate">
                              {asg?.title ?? 'Listening Lesson'}
                            </p>
                            <span
                              className={`text-[10px] font-medium px-2 py-0.5 rounded shrink-0 ${
                                sub.status === 'feedback_ready'
                                  ? 'bg-[#EAF5F3] text-[#0F766E]'
                                  : 'bg-[#FDF6EC] text-[#A1520B]'
                              }`}
                            >
                              {sub.status === 'feedback_ready' ? 'Released' : 'Needs Review'}
                            </span>
                          </div>
                          <p className="text-[11px] font-mono text-[#525B6B] tabular-nums">
                            {formatListeningDuration(getSubmissionSecondsListened(sub.minutesListened))} ·{' '}
                            {replays} full {replays === 1 ? 'replay' : 'replays'} ·{' '}
                            {sub.sentenceLoopCount ?? 0} loops · {sub.playbackSpeedUsed}x
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}