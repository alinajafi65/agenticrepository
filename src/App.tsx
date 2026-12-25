import { Component, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Clock,
  Eye,
  GraduationCap,
  Headphones,
  LogIn,
  LogOut,
  Play,
  Sparkles,
  User,
  UserPlus,
} from 'lucide-react';
import { ListeningWorkspace } from './components/ListeningWorkspace';
import { TeacherAnalytics } from './components/TeacherAnalytics';
import { TeacherAssignments } from './components/TeacherAssignments';
import { TeacherCoDesign } from './components/TeacherCoDesign';
import {
  CEFR_LEVELS,
  type ApprovedFeedback,
  type Assignment,
  type BreakdownTag,
  type CefrLevel,
  type FeedbackDraft,
  type LearnerProfileMemory,
  type NextStepRecommendation,
  type Submission,
  type UserProfile,
  type UserRole,
} from './types';
import { generateRemediationDrill } from './utils/agenticEngine';
import {
  mergeProfileMaps,
  persistLearnerProfileToFirestore,
  rebuildLearnerProfile,
  subscribeLearnerProfiles,
} from './utils/learnerMemory';
import { resolveStoryIllustration } from './utils/storyMedia';
import { getSlaTagMeta } from './utils/slaTaxonomy';
import { AgentStatusProvider } from './context/AgentStatusContext';
import { AgentAvatarWidget } from './components/AgentAvatarWidget';
import BookJacketCover from './components/BookJacketCover';
import { BookChaptersView } from './components/BookChaptersView';
import {
  assignmentToBookOption,
  deduplicateAssignments,
  isChapterizedBookAssignment,
  normalizeAssignmentTopic,
  resolveAssignmentDurationAndMode,
  sanitizeTruncatedExcerpt,
} from './utils/studentQa';
import {
  formatResumeBannerLabel,
  loadBookProgress,
} from './utils/chapterProgress';

const USERS_STORAGE_KEY = 'listenlab_registered_users_v1';
const SESSION_STORAGE_KEY = 'listenlab_active_session_v1';
const STATE_STORAGE_KEY = 'listenlab_studio_state_v3';
const LEGACY_STATE_KEY = 'listenlab_studio_state_v2';

type TeacherTab = 'codesign' | 'assignments' | 'analytics';

interface StoredAccount extends UserProfile {
  password?: string;
}

interface PersistedStudioState {
  assignments: Assignment[];
  submissions: Submission[];
  feedbackDrafts: Record<string, FeedbackDraft>;
  approvedFeedback: Record<string, ApprovedFeedback>;
  learnerProfiles: Record<string, LearnerProfileMemory>;
}

const FAKE_SEED_IDS = new Set([
  'asg_seed_1',
  'asg_seed_2',
  'sub_asg_seed_1_stu_maya',
  'stu_maya',
  'stu_carlos',
  'stu_priya',
  'stu_liam',
]);

class PreviewErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen bg-[#F6F7F9] p-8 flex items-center justify-center">
          <div className="max-w-xl w-full bg-white border border-[#F5C6C2] rounded-xl p-6 space-y-3">
            <h1 className="font-display text-xl font-semibold text-[#B42318]">
              Runtime Error Caught
            </h1>
            <pre className="text-xs bg-[#FDF0EE] p-4 rounded-lg overflow-auto text-[#141923]">
              {this.state.error.message}
              {'\n'}
              {this.state.error.stack}
            </pre>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function safeIllustration(assignment: Assignment): string {
  try {
    return resolveStoryIllustration(assignment) || '';
  } catch {
    return '';
  }
}

function mergeArrayById<T extends Record<string, unknown>>(
  localItems: T[],
  remoteItems: T[],
  idKey: string
): T[] {
  const map = new Map<string, T>();
  for (const item of localItems) {
    const id = String(item[idKey] ?? '');
    if (id && !FAKE_SEED_IDS.has(id)) map.set(id, item);
  }
  for (const item of remoteItems) {
    const id = String(item[idKey] ?? '');
    if (!id || FAKE_SEED_IDS.has(id)) continue;
    const prev = map.get(id);
    if (!prev) {
      map.set(id, item);
    } else {
      const prevTs = String(prev.updatedAt ?? prev.createdAt ?? '');
      const nextTs = String(item.updatedAt ?? item.createdAt ?? '');
      map.set(id, nextTs >= prevTs ? { ...prev, ...item } : prev);
    }
  }
  return Array.from(map.values());
}

function loadInitialStudioState(): PersistedStudioState {
  try {
    const rawV3 = localStorage.getItem(STATE_STORAGE_KEY);
    if (rawV3) {
      const parsed = JSON.parse(rawV3) as PersistedStudioState;
      if (Array.isArray(parsed.assignments)) {
        return {
          assignments: parsed.assignments.filter((a) => !FAKE_SEED_IDS.has(a.id)),
          submissions: (parsed.submissions ?? []).filter(
            (s) => !FAKE_SEED_IDS.has(s.id) && !FAKE_SEED_IDS.has(s.studentId)
          ),
          feedbackDrafts: parsed.feedbackDrafts ?? {},
          approvedFeedback: parsed.approvedFeedback ?? {},
          learnerProfiles: parsed.learnerProfiles ?? {},
        };
      }
    }

    const rawV2 = localStorage.getItem(LEGACY_STATE_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as PersistedStudioState;
      if (Array.isArray(parsed.assignments)) {
        return {
          assignments: parsed.assignments.filter((a) => !FAKE_SEED_IDS.has(a.id)),
          submissions: (parsed.submissions ?? []).filter(
            (s) => !FAKE_SEED_IDS.has(s.id) && !FAKE_SEED_IDS.has(s.studentId)
          ),
          feedbackDrafts: {},
          approvedFeedback: {},
          learnerProfiles: {},
        };
      }
    }
  } catch {
    // Fall through to clean state
  }

  return {
    assignments: [],
    submissions: [],
    feedbackDrafts: {},
    approvedFeedback: {},
    learnerProfiles: {},
  };
}

function loadRegisteredAccounts(): StoredAccount[] {
  try {
    const raw = localStorage.getItem(USERS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredAccount[];
      if (Array.isArray(parsed)) {
        return parsed.filter((u) => !FAKE_SEED_IDS.has(u.uid));
      }
    }
  } catch {
    // Fall through
  }
  return [];
}

function AppContent() {
  const [accounts, setAccounts] = useState<StoredAccount[]>(() => loadRegisteredAccounts());
  const [currentUserId, setCurrentUserId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(SESSION_STORAGE_KEY);
    } catch {
      return null;
    }
  });

  const [studioState, setStudioState] = useState<PersistedStudioState>(() =>
    loadInitialStudioState()
  );
  const deletedAssignmentIdsRef = useRef<string[]>([]);

  // Auth form state
  const [authMode, setAuthMode] = useState<'signin' | 'register'>(() =>
    loadRegisteredAccounts().length > 0 ? 'signin' : 'register'
  );
  const [authRole, setAuthRole] = useState<UserRole>('teacher');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authCefr, setAuthCefr] = useState<CefrLevel>('B1');
  const [authError, setAuthError] = useState<string | null>(null);

  // Workspace navigation state
  const [teacherTab, setTeacherTab] = useState<TeacherTab>('codesign');
  const [activeAssignmentId, setActiveAssignmentId] = useState<string | null>(null);
  const [analyticsFilterAssignmentId, setAnalyticsFilterAssignmentId] = useState<string>('all');
  const [studentFilter, setStudentFilter] = useState<'all' | 'intensive' | 'extensive' | 'not_started' | 'submitted'>('all');
  const [studentChaptersAsg, setStudentChaptersAsg] = useState<Assignment | null>(null);

  // Pull shared state from server.ts on mount and tab focus (cross-device sync)
  useEffect(() => {
    let active = true;

    async function pullSharedState() {
      try {
        const res = await fetch('/api/studio-state');
        if (!res.ok || !active) return;
        const remote = (await res.json()) as {
          accounts?: StoredAccount[];
          assignments?: Assignment[];
          submissions?: Submission[];
          feedbackDrafts?: Record<string, FeedbackDraft>;
          approvedFeedback?: Record<string, ApprovedFeedback>;
          learnerProfiles?: Record<string, LearnerProfileMemory>;
        };

        if (Array.isArray(remote.accounts) && remote.accounts.length > 0) {
          setAccounts((prev) =>
            mergeArrayById(
              prev as unknown as Record<string, unknown>[],
              remote.accounts as unknown as Record<string, unknown>[],
              'uid'
            ) as unknown as StoredAccount[]
          );
        }

        setStudioState((prev) => {
          const deletedSet = new Set(deletedAssignmentIdsRef.current);
          const mergedAssignments = mergeArrayById(
            prev.assignments as unknown as Record<string, unknown>[],
            (remote.assignments ?? []) as unknown as Record<string, unknown>[],
            'id'
          ).filter((a) => !deletedSet.has(String(a.id ?? ''))) as unknown as Assignment[];

          const mergedSubmissions = mergeArrayById(
            prev.submissions as unknown as Record<string, unknown>[],
            (remote.submissions ?? []) as unknown as Record<string, unknown>[],
            'id'
          ) as unknown as Submission[];

          return {
            assignments: mergedAssignments,
            submissions: mergedSubmissions,
            feedbackDrafts: {
              ...(remote.feedbackDrafts ?? {}),
              ...prev.feedbackDrafts,
            },
            approvedFeedback: {
              ...(remote.approvedFeedback ?? {}),
              ...prev.approvedFeedback,
            },
            learnerProfiles: mergeProfileMaps(prev.learnerProfiles, remote.learnerProfiles ?? {}),
          };
        });
      } catch {
        // Offline or server restarting; localStorage remains active
      }
    }

    pullSharedState();
    const onFocus = () => pullSharedState();
    window.addEventListener('focus', onFocus);
    const unsubProfiles = subscribeLearnerProfiles((remoteProfiles) => {
      if (!active) return;
      setStudioState((prev) => ({
        ...prev,
        learnerProfiles: mergeProfileMaps(prev.learnerProfiles, remoteProfiles),
      }));
    });
    return () => {
      active = false;
      window.removeEventListener('focus', onFocus);
      unsubProfiles();
    };
  }, []);

  async function pushSharedState(
    nextAccounts: StoredAccount[],
    nextState: PersistedStudioState,
    deletedIds: string[] = []
  ) {
    try {
      await fetch('/api/studio-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accounts: nextAccounts,
          assignments: nextState.assignments,
          submissions: nextState.submissions,
          feedbackDrafts: nextState.feedbackDrafts,
          approvedFeedback: nextState.approvedFeedback,
          learnerProfiles: nextState.learnerProfiles,
          deletedAssignmentIds: deletedIds,
        }),
      });
    } catch {
      // Ignore transient network errors; local cache is saved
    }
  }

  useEffect(() => {
    try {
      localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(accounts));
    } catch {
      // Ignore quota errors
    }
  }, [accounts]);

  useEffect(() => {
    try {
      if (currentUserId) {
        localStorage.setItem(SESSION_STORAGE_KEY, currentUserId);
      } else {
        localStorage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, [currentUserId]);

  useEffect(() => {
    try {
      localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(studioState));
    } catch {
      // Ignore quota errors
    }
  }, [studioState]);

  const currentUser = useMemo(
    () => accounts.find((acc) => acc.uid === currentUserId) ?? null,
    [accounts, currentUserId]
  );

  const registeredStudents: UserProfile[] = useMemo(
    () =>
      accounts
        .filter((acc) => acc.role === 'student')
        .map(({ password: _pw, ...profile }) => profile),
    [accounts]
  );

  // Auto-link any lessons pre-assigned to this student's email when they sign in
  useEffect(() => {
    if (!currentUser || currentUser.role !== 'student' || !currentUser.email) return;
    const normalizedEmail = currentUser.email.trim().toLowerCase();

    setStudioState((prev) => {
      let changed = false;
      const updatedAssignments = prev.assignments.map((asg) => {
        const studentIds = Array.isArray(asg.assignedStudentIds) ? asg.assignedStudentIds : [];
        const matchesEmail = asg.assignedStudentEmails?.some(
          (em) => em.trim().toLowerCase() === normalizedEmail
        );
        if (matchesEmail && !studentIds.includes(currentUser.uid)) {
          changed = true;
          return {
            ...asg,
            assignedStudentIds: [...studentIds, currentUser.uid],
          };
        }
        return asg;
      });
      if (!changed) return prev;
      const next = { ...prev, assignments: updatedAssignments };
      pushSharedState(accounts, next, deletedAssignmentIdsRef.current);
      return next;
    });
  }, [currentUser]);

  const studentAssignments = useMemo(() => {
    if (!currentUser || currentUser.role !== 'student') return [];
    const normalizedEmail = currentUser.email?.trim().toLowerCase();
    const submittedIds = new Set(
      studioState.submissions
        .filter((s) => s.studentId === currentUser.uid)
        .map((s) => s.assignmentId)
    );
    const matching = studioState.assignments.filter((asg) => {
      if (asg.assignedScope === 'all') return true;
      if (
        Array.isArray(asg.assignedStudentIds) &&
        asg.assignedStudentIds.includes(currentUser.uid)
      ) {
        return true;
      }
      if (
        normalizedEmail &&
        asg.assignedStudentEmails?.some((em) => em.trim().toLowerCase() === normalizedEmail)
      ) {
        return true;
      }
      return false;
    });
    return deduplicateAssignments(matching, submittedIds).map((asg) => {
      const durationInfo = resolveAssignmentDurationAndMode(asg);
      return {
        ...asg,
        topic: normalizeAssignmentTopic(asg),
        mode: durationInfo.mode,
        durationMinutes: durationInfo.durationMinutes,
        durationSeconds: durationInfo.durationSeconds,
        excerptText: sanitizeTruncatedExcerpt(asg.excerptText),
      };
    });
  }, [studioState.assignments, studioState.submissions, currentUser]);

  const filteredStudentAssignments = useMemo(() => {
    if (!currentUser || currentUser.role !== 'student') return [];
    return studentAssignments.filter((asg) => {
      if (studentFilter === 'all') return true;
      if (studentFilter === 'intensive') return asg.mode === 'intensive';
      if (studentFilter === 'extensive') return asg.mode === 'extensive';
      const hasSub = studioState.submissions.some(
        (s) => s.assignmentId === asg.id && s.studentId === currentUser.uid
      );
      if (studentFilter === 'not_started') return !hasSub;
      if (studentFilter === 'submitted') return hasSub;
      return true;
    });
  }, [studentAssignments, studentFilter, studioState.submissions, currentUser]);

  const activeWorkspaceAssignment = activeAssignmentId
    ? studentAssignments.find((a) => a.id === activeAssignmentId) ??
      studioState.assignments.find((a) => a.id === activeAssignmentId) ??
      null
    : null;

  function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);

    const trimmedName = authName.trim();
    const normalizedEmail = authEmail.trim().toLowerCase();

    if (!trimmedName) {
      setAuthError('Please enter your full name.');
      return;
    }
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      setAuthError('Please enter a valid email address.');
      return;
    }

    const existing = accounts.find(
      (acc) => (acc.email ?? '').trim().toLowerCase() === normalizedEmail
    );
    if (existing) {
      setAuthError('An account with this email already exists. Switch to Sign In.');
      return;
    }

    const newAccount: StoredAccount = {
      uid: `${authRole === 'teacher' ? 'tch' : 'stu'}_${Date.now()}`,
      displayName: trimmedName,
      email: normalizedEmail,
      role: authRole,
      cefrLevel: authRole === 'teacher' ? 'C2' : authCefr,
      password: authPassword,
      createdAt: new Date().toISOString(),
    };

    const nextAccounts = [...accounts, newAccount];
    setAccounts(nextAccounts);
    pushSharedState(nextAccounts, studioState, deletedAssignmentIdsRef.current);
    setCurrentUserId(newAccount.uid);
    setActiveAssignmentId(null);
    setAuthPassword('');
  }

  function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);

    const normalizedEmail = authEmail.trim().toLowerCase();
    if (!normalizedEmail) {
      setAuthError('Please enter your registered email address.');
      return;
    }

    const matched = accounts.find(
      (acc) => (acc.email ?? '').trim().toLowerCase() === normalizedEmail
    );
    if (!matched) {
      setAuthError('No account found with that email. Create an account first.');
      return;
    }

    if (matched.password && authPassword && matched.password !== authPassword) {
      setAuthError('Incorrect password for this account.');
      return;
    }

    setCurrentUserId(matched.uid);
    setActiveAssignmentId(null);
    setAuthPassword('');
  }

  function handleSignOut() {
    setCurrentUserId(null);
    setActiveAssignmentId(null);
    setAuthError(null);
    setAuthPassword('');
    setAuthMode('signin');
  }

  function handlePublishAssignment(newAsg: Assignment) {
    setStudioState((prev) => {
      const next = {
        ...prev,
        assignments: [newAsg, ...prev.assignments],
      };
      pushSharedState(accounts, next, deletedAssignmentIdsRef.current);
      return next;
    });
  }

  function handleUpdateAssignment(updated: Assignment) {
    setStudioState((prev) => {
      const next = {
        ...prev,
        assignments: prev.assignments.map((a) => (a.id === updated.id ? updated : a)),
      };
      pushSharedState(accounts, next, deletedAssignmentIdsRef.current);
      return next;
    });
  }

  function handleDeleteAssignment(assignmentId: string) {
    deletedAssignmentIdsRef.current = [...deletedAssignmentIdsRef.current, assignmentId];
    setStudioState((prev) => {
      const next = {
        ...prev,
        assignments: prev.assignments.filter((a) => a.id !== assignmentId),
      };
      pushSharedState(accounts, next, deletedAssignmentIdsRef.current);
      return next;
    });
  }

  function handleStudentSubmit(submission: Submission) {
    setStudioState((prev) => {
      const exists = prev.submissions.some((s) => s.id === submission.id);
      const nextSubs = exists
        ? prev.submissions.map((s) => (s.id === submission.id ? submission : s))
        : [submission, ...prev.submissions];
      const updatedProfile = rebuildLearnerProfile(
        submission.studentId,
        nextSubs,
        submission.updatedAt || new Date().toISOString()
      );
      void persistLearnerProfileToFirestore(updatedProfile);
      const next = {
        ...prev,
        submissions: nextSubs,
        learnerProfiles: mergeProfileMaps(prev.learnerProfiles, {
          [updatedProfile.studentId]: updatedProfile,
        }),
      };
      pushSharedState(accounts, next, deletedAssignmentIdsRef.current);
      return next;
    });
    setActiveAssignmentId(null);
  }

  function handleLogBreakdownTag(studentId: string, tag: BreakdownTag) {
    if (!studentId) return;
    const now = new Date().toISOString();
    setStudioState((prev) => {
      const existing = prev.learnerProfiles[studentId] ?? {
        studentId,
        tagCounts: {},
        updatedAt: now,
      };
      const updatedProfile: LearnerProfileMemory = {
        studentId,
        tagCounts: {
          ...existing.tagCounts,
          [tag]: (existing.tagCounts?.[tag] ?? 0) + 1,
        },
        updatedAt: now,
      };
      void persistLearnerProfileToFirestore(updatedProfile);
      const next = {
        ...prev,
        learnerProfiles: mergeProfileMaps(prev.learnerProfiles, {
          [studentId]: updatedProfile,
        }),
      };
      pushSharedState(accounts, next, deletedAssignmentIdsRef.current);
      return next;
    });
  }

  function handleSaveFeedbackDraft(draft: FeedbackDraft) {
    setStudioState((prev) => {
      const next = {
        ...prev,
        feedbackDrafts: {
          ...prev.feedbackDrafts,
          [draft.submissionId]: draft,
        },
      };
      pushSharedState(accounts, next, deletedAssignmentIdsRef.current);
      return next;
    });
  }

  function handleApproveAndRelease(
    draft: FeedbackDraft,
    submission: Submission,
    unlockTranscriptHint: boolean
  ) {
    if (!currentUser) return;
    const asg = studioState.assignments.find((a) => a.id === submission.assignmentId);
    const now = new Date().toISOString();
    const approved: ApprovedFeedback = {
      submissionId: submission.id,
      assignmentId: submission.assignmentId,
      assignmentTitle: asg?.title ?? 'Listening Lesson',
      teacherId: currentUser.uid,
      studentId: submission.studentId,
      feedbackText: draft.draftFeedback,
      strengths: draft.strengths,
      growthAreas: draft.growthAreas,
      approvedByName: currentUser.displayName,
      approvedAt: now,
    };

    setStudioState((prev) => {
      const next = {
        ...prev,
        submissions: prev.submissions.map((s) =>
          s.id === submission.id
            ? {
                ...s,
                status: 'feedback_ready' as const,
                transcriptHintAllowed: unlockTranscriptHint,
                hintUnlocked: unlockTranscriptHint,
                updatedAt: now,
              }
            : s
        ),
        feedbackDrafts: {
          ...prev.feedbackDrafts,
          [submission.id]: { ...draft, status: 'approved' as const, updatedAt: now },
        },
        approvedFeedback: {
          ...prev.approvedFeedback,
          [submission.id]: approved,
        },
      };
      pushSharedState(accounts, next, deletedAssignmentIdsRef.current);
      return next;
    });
  }

  async function handleAssignNextStep(nextStep: NextStepRecommendation, student: UserProfile) {
    if (!currentUser) return;
    const now = new Date().toISOString();

    const studentDrafts = Object.values(studioState.feedbackDrafts).filter(
      (d) => d.studentId === student.uid
    );
    const latestDraft = studentDrafts[studentDrafts.length - 1];
    const growthAreas = latestDraft?.growthAreas ?? [nextStep.rationale];
    const baseExcerpt =
      nextStep.excerptText ||
      `Follow-up listening practice on ${nextStep.topic} tailored for ${student.displayName}.`;

    const drill = await generateRemediationDrill({
      studentName: student.displayName,
      cefrLevel: nextStep.cefrLevel,
      topic: nextStep.topic,
      growthAreas,
      sourceExcerpt: baseExcerpt,
    });

    const followUp: Assignment = {
      id: `asg_followup_${Date.now()}`,
      teacherId: currentUser.uid,
      title: drill.title || nextStep.title,
      author: nextStep.author || 'ListenLab SLA Agent',
      cefrLevel: nextStep.cefrLevel,
      topic: nextStep.topic,
      mode: nextStep.mode,
      durationMinutes: nextStep.mode === 'intensive' ? 2 : 10,
      audioUrl: nextStep.audioUrl ?? '',
      sourceLabel: 'Adaptive Remediation Micro-Drill',
      excerptText: drill.excerptText || baseExcerpt,
      preListening: {
        enabled: true,
        strategy: 'Schema Activation',
        title: `Focused Goal: ${drill.title || nextStep.title}`,
        prompt: drill.preListeningPrompt || nextStep.rationale,
        keyVocabulary: [],
      },
      transcriptPolicy: 'realtime',
      activityTypes:
        drill.clozeItems.length > 0 ? ['cloze', 'comprehension'] : ['comprehension', 'gist'],
      activities: [
        ...(drill.clozeItems.length > 0
          ? [
              {
                id: `act_fu_cloze_${Date.now()}`,
                type: 'cloze' as const,
                title: 'Connected-Speech Lexical Noticing',
                instructions: 'Listen closely and fill in each missing content word.',
                clozeItems: drill.clozeItems.map((item, idx) => ({
                  id: `cloze_fu_${Date.now()}_${idx}`,
                  sentenceWithBlank: item.sentenceWithBlank,
                  answer: item.answer,
                  hint: item.hint,
                })),
              },
            ]
          : []),
        {
          id: `act_fu_${Date.now()}`,
          type: 'comprehension',
          title: 'Targeted Comprehension Check',
          instructions: 'Complete this personalized follow-up task after listening.',
          questions: [
            {
              id: `q_fu_${Date.now()}`,
              format: 'short_answer',
              question:
                drill.checkQuestion ||
                `What key idea or detail stood out most to you in "${nextStep.title}"?`,
              correctAnswer:
                drill.checkAnswer || 'Student cites accurate details from the follow-up excerpt.',
            },
          ],
        },
      ],
      assignedScope: 'individual',
      assignedStudentIds: [student.uid],
      assignedStudentEmails: student.email ? [student.email] : [],
      createdAt: now,
      updatedAt: now,
    };

    setStudioState((prev) => {
      const next = {
        ...prev,
        assignments: [followUp, ...prev.assignments],
      };
      pushSharedState(accounts, next, deletedAssignmentIdsRef.current);
      return next;
    });
  }

  // AUTHENTICATION GATE: Shown whenever no user is signed in
  if (!currentUser) {
    return (
      <div
        className="min-h-screen flex flex-col bg-[#0B1729]"
        style={{
          backgroundImage: "url('/login-bg.jpg')",
          backgroundSize: 'contain',
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat',
        }}
      >
        <header className="bg-slate-950/35 backdrop-blur-md border-b border-white/15">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-[#244372] text-white flex items-center justify-center">
                <Headphones className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <span className="font-display text-lg font-semibold text-white block leading-none">
                  ListenLab Studio
                </span>
                <span className="text-[11px] text-white/75">
                  Agentic L2 Listening Pedagogy
                </span>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <div className="w-full max-w-md bg-white/95 backdrop-blur-md shadow-2xl border border-white/20 rounded-2xl p-7 sm:p-8 space-y-6 text-[#141923]">
            <div className="text-center space-y-1.5">
              <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#141923]">
                {authMode === 'signin' ? 'Sign in to ListenLab' : 'Create your account'}
              </h1>
              <p className="text-xs sm:text-sm text-[#525B6B]">
                {authMode === 'signin'
                  ? 'Enter your email to open your Teacher Studio or Student Workspace.'
                  : 'Register as a Teacher or Student to start designing or completing lessons.'}
              </p>
            </div>

            <div className="grid grid-cols-2 p-1 rounded-lg bg-[#F0F2F5]">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signin');
                  setAuthError(null);
                }}
                className={`py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  authMode === 'signin'
                    ? 'bg-white text-[#141923] shadow-sm'
                    : 'text-[#525B6B] hover:text-[#141923]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('register');
                  setAuthError(null);
                }}
                className={`py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  authMode === 'register'
                    ? 'bg-white text-[#141923] shadow-sm'
                    : 'text-[#525B6B] hover:text-[#141923]'
                }`}
              >
                Create Account
              </button>
            </div>

            {authError && (
              <div
                role="alert"
                className="flex items-start gap-2 p-3 rounded-lg bg-[#FDF0EE] border border-[#F5C6C2] text-xs text-[#B42318]"
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{authError}</span>
              </div>
            )}

            {authMode === 'signin' ? (
              <form onSubmit={handleSignIn} className="space-y-4">
                <div>
                  <label htmlFor="signin-email" className="block text-xs font-medium text-[#525B6B] mb-1">
                    Email Address
                  </label>
                  <input
                    id="signin-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="you@institution.edu"
                    className="w-full h-10 px-3.5 rounded-lg border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
                  />
                </div>
                <div>
                  <label htmlFor="signin-password" className="block text-xs font-medium text-[#525B6B] mb-1">
                    Password (if set)
                  </label>
                  <input
                    id="signin-password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-10 px-3.5 rounded-lg border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-2 h-11 text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] transition-colors cursor-pointer"
                >
                  <LogIn className="w-4 h-4" aria-hidden="true" />
                  Sign In
                </button>
              </form>
            ) : (
              <form onSubmit={handleRegister} className="space-y-4">
                <div>
                  <span className="block text-xs font-medium text-[#525B6B] mb-1.5">I am a…</span>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setAuthRole('teacher')}
                      className={`flex items-center justify-center gap-2 h-10 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                        authRole === 'teacher'
                          ? 'bg-[#EDF2F8] border-[#244372] text-[#244372]'
                          : 'bg-white border-[#CBD1DC] text-[#525B6B] hover:text-[#141923]'
                      }`}
                    >
                      <GraduationCap className="w-4 h-4" aria-hidden="true" />
                      Teacher
                    </button>
                    <button
                      type="button"
                      onClick={() => setAuthRole('student')}
                      className={`flex items-center justify-center gap-2 h-10 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                        authRole === 'student'
                          ? 'bg-[#EDF2F8] border-[#244372] text-[#244372]'
                          : 'bg-white border-[#CBD1DC] text-[#525B6B] hover:text-[#141923]'
                      }`}
                    >
                      <User className="w-4 h-4" aria-hidden="true" />
                      Student
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="reg-name" className="block text-xs font-medium text-[#525B6B] mb-1">
                    Full Name
                  </label>
                  <input
                    id="reg-name"
                    name="name"
                    type="text"
                    autoComplete="name"
                    required
                    value={authName}
                    onChange={(e) => setAuthName(e.target.value)}
                    placeholder="Your full name"
                    className="w-full h-10 px-3.5 rounded-lg border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
                  />
                </div>

                <div>
                  <label htmlFor="reg-email" className="block text-xs font-medium text-[#525B6B] mb-1">
                    Email Address
                  </label>
                  <input
                    id="reg-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="you@institution.edu"
                    className="w-full h-10 px-3.5 rounded-lg border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
                  />
                </div>

                {authRole === 'student' && (
                  <div>
                    <label htmlFor="reg-cefr" className="block text-xs font-medium text-[#525B6B] mb-1">
                      Current CEFR Level
                    </label>
                    <select
                      id="reg-cefr"
                      value={authCefr}
                      onChange={(e) => setAuthCefr(e.target.value as CefrLevel)}
                      className="w-full h-10 px-3 rounded-lg border border-[#CBD1DC] bg-white text-sm"
                    >
                      {CEFR_LEVELS.map((lvl) => (
                        <option key={lvl} value={lvl}>
                          {lvl}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label htmlFor="reg-password" className="block text-xs font-medium text-[#525B6B] mb-1">
                    Password (optional)
                  </label>
                  <input
                    id="reg-password"
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="Create a password"
                    className="w-full h-10 px-3.5 rounded-lg border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-2 h-11 text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] transition-colors cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" aria-hidden="true" />
                  Create {authRole === 'teacher' ? 'Teacher' : 'Student'} Account
                </button>
              </form>
            )}

            <p className="text-center text-[11px] text-[#525B6B]">
              Accounts remain private. Your browser password manager can autofill saved credentials securely.
            </p>
          </div>
        </main>
      </div>
    );
  }

  const pendingReviewCount = studioState.submissions.filter(
    (s) => s.status === 'completed'
  ).length;

  return (
    <div className="min-h-screen bg-[#F6F7F9] text-[#141923] flex flex-col">
      {/* Top Academic Studio Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-[#E3E6EC]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#244372] text-white flex items-center justify-center">
              <Headphones className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <span className="font-display text-lg font-semibold text-[#141923] block leading-none">
                ListenLab Studio
              </span>
              <span className="text-[11px] text-[#525B6B]">
                Agentic L2 Listening Pedagogy
              </span>
            </div>
          </div>

          {currentUser.role === 'teacher' && (
            <nav aria-label="Teacher Studio Navigation" className="hidden md:flex items-center gap-1">
              <button
                type="button"
                onClick={() => setTeacherTab('codesign')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  teacherTab === 'codesign'
                    ? 'bg-[#EDF2F8] text-[#244372]'
                    : 'text-[#525B6B] hover:text-[#141923]'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Co-Design Studio
              </button>
              <button
                type="button"
                onClick={() => setTeacherTab('assignments')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  teacherTab === 'assignments'
                    ? 'bg-[#EDF2F8] text-[#244372]'
                    : 'text-[#525B6B] hover:text-[#141923]'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                Assignments ({studioState.assignments.length})
              </button>
              <button
                type="button"
                onClick={() => setTeacherTab('analytics')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  teacherTab === 'analytics'
                    ? 'bg-[#EDF2F8] text-[#244372]'
                    : 'text-[#525B6B] hover:text-[#141923]'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                Analytics &amp; Feedback
                {pendingReviewCount > 0 && (
                  <span className="ml-1 px-1.5 py-0.5 text-[10px] font-mono rounded-full bg-[#244372] text-white">
                    {pendingReviewCount}
                  </span>
                )}
              </button>
            </nav>
          )}

          {/* Signed-in User Badge & Sign Out Button */}
          <div className="flex items-center gap-3">
            <div className="hidden sm:flex items-center gap-2 text-xs">
              <span className="font-medium text-[#141923]">{currentUser.displayName}</span>
              <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-[#EDF2F8] text-[#244372] capitalize">
                {currentUser.role === 'teacher'
                  ? 'Teacher'
                  : `Student · ${currentUser.cefrLevel}`}
              </span>
            </div>

            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#141923] bg-white border border-[#CBD1DC] rounded-lg hover:bg-[#F0F2F5] transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              Sign Out
            </button>
          </div>
        </div>

        {/* Mobile Teacher Tabs */}
        {currentUser.role === 'teacher' && (
          <div className="md:hidden border-t border-[#E3E6EC] px-4 py-2 flex items-center gap-2 overflow-x-auto">
            {(
              [
                { id: 'codesign', label: 'Co-Design' },
                { id: 'assignments', label: `Assignments (${studioState.assignments.length})` },
                { id: 'analytics', label: `Feedback (${pendingReviewCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTeacherTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                  teacherTab === tab.id
                    ? 'bg-[#244372] text-white'
                    : 'bg-[#F0F2F5] text-[#525B6B]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Main Content Area */}
      <main className="flex-1">
        {currentUser.role === 'teacher' ? (
          <>
          {teacherTab === 'codesign' && (
              <TeacherCoDesign
                teacherId={currentUser.uid}
                teacherName={currentUser.displayName}
                students={registeredStudents}
                learnerProfiles={studioState.learnerProfiles}
                onPublishAssignment={handlePublishAssignment}
                onCancel={() => setTeacherTab('assignments')}
              />
            )}
            {teacherTab === 'assignments' && (
              <TeacherAssignments
                assignments={studioState.assignments}
                submissions={studioState.submissions}
                students={registeredStudents}
                onUpdateAssignment={handleUpdateAssignment}
                onDeleteAssignment={handleDeleteAssignment}
                onCreateNew={() => setTeacherTab('codesign')}
                onReviewSubmissions={(asgId) => {
                  setAnalyticsFilterAssignmentId(asgId);
                  setTeacherTab('analytics');
                }}
              />
            )}
            {teacherTab === 'analytics' && (
              <TeacherAnalytics
                teacherName={currentUser.displayName}
                assignments={studioState.assignments}
                submissions={studioState.submissions}
                students={registeredStudents}
                learnerProfiles={studioState.learnerProfiles}
                feedbackDrafts={studioState.feedbackDrafts}
                approvedFeedback={studioState.approvedFeedback}
                initialAssignmentFilter={analyticsFilterAssignmentId}
                onSaveFeedbackDraft={handleSaveFeedbackDraft}
                onApproveAndRelease={handleApproveAndRelease}
                onAssignNextStep={handleAssignNextStep}
              />
            )}
          </>
        ) : activeWorkspaceAssignment ? (
          (() => {
            const existingSub = studioState.submissions.find(
              (s) =>
                s.assignmentId === activeWorkspaceAssignment.id &&
                s.studentId === currentUser.uid
            );
            const approved = existingSub
              ? studioState.approvedFeedback[existingSub.id]
              : undefined;
            return (
              <ListeningWorkspace
                assignment={activeWorkspaceAssignment}
                studentId={currentUser.uid}
                studentName={currentUser.displayName}
                existingSubmission={existingSub}
                approvedFeedback={approved}
                onBack={() => setActiveAssignmentId(null)}
                onSubmitAnswers={handleStudentSubmit}
                onSaveFeedbackDraft={handleSaveFeedbackDraft}
                onLogBreakdownTag={handleLogBreakdownTag}
              />
            );
          })()
        ) : (
          /* Student Dashboard */
          <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 sm:pt-10 pb-28 space-y-6">
            <div className="border-b border-[#E3E6EC] pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-[#525B6B] mb-1.5">
                  Student Workspace · CEFR {currentUser.cefrLevel}
                </p>
                <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#141923]">
                  Welcome back, {currentUser.displayName}
                </h1>
              </div>
              <div className="flex items-center gap-4 text-xs font-mono text-[#525B6B] tabular-nums">
                <span>
                  Assigned: <strong className="text-[#141923]">{studentAssignments.length}</strong>
                </span>
                <span>·</span>
                <span>
                  Completed:{' '}
                  <strong className="text-[#141923]">
                    {
                      studentAssignments.filter((asg) =>
                        studioState.submissions.some(
                          (s) => s.assignmentId === asg.id && s.studentId === currentUser.uid
                        )
                      ).length
                    }
                  </strong>
                </span>
              </div>
            </div>

            {studentAssignments.length > 0 && (
              <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Filter assigned lessons">
                {(
                  [
                    { id: 'all', label: `All (${studentAssignments.length})` },
                    {
                      id: 'intensive',
                      label: `Intensive (${studentAssignments.filter((a) => a.mode === 'intensive').length})`,
                    },
                    {
                      id: 'extensive',
                      label: `Extensive (${studentAssignments.filter((a) => a.mode === 'extensive').length})`,
                    },
                    {
                      id: 'not_started',
                      label: `Not Started (${
                        studentAssignments.filter(
                          (a) =>
                            !studioState.submissions.some(
                              (s) => s.assignmentId === a.id && s.studentId === currentUser.uid
                            )
                        ).length
                      })`,
                    },
                    {
                      id: 'submitted',
                      label: `Submitted (${
                        studentAssignments.filter((a) =>
                          studioState.submissions.some(
                            (s) => s.assignmentId === a.id && s.studentId === currentUser.uid
                          )
                        ).length
                      })`,
                    },
                  ] as const
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    role="tab"
                    aria-selected={studentFilter === chip.id}
                    onClick={() => setStudentFilter(chip.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                      studentFilter === chip.id
                        ? 'bg-[#244372] text-white border-[#244372]'
                        : 'bg-white text-[#525B6B] border-[#CBD1DC] hover:text-[#141923]'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            )}

            {studentAssignments.length === 0 ? (
              <div className="bg-white border border-[#E3E6EC] rounded-xl p-10 text-center space-y-2">
                <p className="font-display text-xl font-semibold text-[#141923]">
                  No listening lessons assigned yet
                </p>
                <p className="text-sm text-[#525B6B]">
                  When your teacher assigns a lesson to the class or to{' '}
                  <span className="font-mono">{currentUser.email}</span>, it will appear right here.
                </p>
              </div>
            ) : filteredStudentAssignments.length === 0 ? (
              <div className="bg-white border border-[#E3E6EC] rounded-xl p-8 text-center text-sm text-[#525B6B]">
                No lessons match this filter. Try switching back to All.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredStudentAssignments.map((asg) => {
                  const sub = studioState.submissions.find(
                    (s) => s.assignmentId === asg.id && s.studentId === currentUser.uid
                  );
                  const feedback = sub ? studioState.approvedFeedback[sub.id] : undefined;
                  const illustration = safeIllustration(asg);
                  const durationInfo = resolveAssignmentDurationAndMode(asg);
                  const isBook = isChapterizedBookAssignment(asg);
                  const bookProgress = isBook
                    ? loadBookProgress(currentUser.uid, asg.bookId || asg.id)
                    : null;

                  return (
                    <article
                      key={asg.id}
                      className="bg-white border border-[#E3E6EC] rounded-xl overflow-hidden flex flex-col"
                    >
                      <BookJacketCover
                        src={illustration}
                        title={asg.title}
                        author={asg.author}
                        layout="landscape"
                        className="!rounded-none !border-x-0 !border-t-0"
                      />

                      <div className="p-6 flex flex-col flex-1 space-y-4">
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                            <span
                              className={`text-[11px] font-mono font-medium px-2 py-0.5 rounded tabular-nums ${
                                durationInfo.mode === 'extensive'
                                  ? 'bg-[#EDE9FE] text-[#5B21B6]'
                                  : 'bg-[#F0F2F5] text-[#334155]'
                              }`}
                            >
                              {asg.cefrLevel} · {durationInfo.mode === 'intensive' ? 'Intensive' : 'Extensive'} ·{' '}
                              {durationInfo.durationLabel}
                            </span>
                            {feedback ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0F766E] bg-[#EAF5F3] px-2 py-0.5 rounded-md">
                                <Award className="w-3 h-3" aria-hidden="true" />
                                Feedback Ready
                              </span>
                            ) : sub ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#244372] bg-[#EDF2F8] px-2 py-0.5 rounded-md">
                                <Clock className="w-3 h-3" aria-hidden="true" />
                                Submitted
                              </span>
                            ) : (
                              <span className="text-[11px] font-medium text-[#525B6B] bg-[#F0F2F5] px-2 py-0.5 rounded-md">
                                Not Started
                              </span>
                            )}
                          </div>

                          <h2 className="font-display text-xl font-semibold text-[#141923]">
                            {asg.title}
                          </h2>
                          <p className="text-xs text-[#525B6B] mt-0.5">
                            {asg.author} · {asg.topic}
                          </p>
                        </div>

                        {bookProgress && bookProgress.currentTime > 0 && (
                          <div className="flex items-center gap-1.5 text-xs font-medium text-[#5B21B6] bg-[#F5F3FF] border border-[#DDD6FE] rounded-lg px-3 py-2">
                            <BookOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{formatResumeBannerLabel(bookProgress)}</span>
                          </div>
                        )}

                        {sub?.transcriptHintAllowed && (
                          <div className="flex items-center gap-1.5 text-xs font-medium text-[#0F766E] bg-[#EAF5F3] border border-[#B7E1DA] rounded-lg px-3 py-2">
                            <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Teacher unlocked transcript hint for this task</span>
                          </div>
                        )}

                        {feedback && (
                          <div className="p-3.5 rounded-lg bg-[#EAF5F3]/70 border border-[#B7E1DA] space-y-1.5 text-xs">
                            <p className="font-semibold text-[#0F766E] inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              Feedback from {feedback.approvedByName}
                            </p>
                            <p className="text-[#141923] leading-relaxed">{feedback.feedbackText}</p>
                          </div>
                        )}

                        <div className="pt-2 mt-auto flex flex-col gap-2">
                          {isBook && (
                            <button
                              type="button"
                              onClick={() => setStudentChaptersAsg(asg)}
                              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-[#5B21B6] bg-[#F5F3FF] border border-[#DDD6FE] rounded-lg hover:bg-[#EDE9FE] transition-colors cursor-pointer"
                            >
                              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                              {bookProgress && bookProgress.currentTime > 0
                                ? formatResumeBannerLabel(bookProgress)
                                : 'Full Book · Chapters'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setActiveAssignmentId(asg.id)}
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] transition-colors cursor-pointer"
                          >
                            <Play className="w-4 h-4" aria-hidden="true" />
                            {sub ? 'Open Lesson & Review' : 'Start Listening Lesson'}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {studentChaptersAsg && (
              <BookChaptersView
                book={assignmentToBookOption(studentChaptersAsg)}
                userId={currentUser.uid}
                onClose={() => setStudentChaptersAsg(null)}
                onCoDesignChapter={() => {
                  const targetId = studentChaptersAsg.id;
                  setStudentChaptersAsg(null);
                  setActiveAssignmentId(targetId);
                }}
              />
            )}
          </section>
        )}
      </main>

      {/* Subtle Footer */}
      <footer className="border-t border-[#E3E6EC] bg-white py-4 px-4 sm:px-6 lg:px-8 pb-20 sm:pb-4">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3 text-xs text-[#525B6B] pr-0 sm:pr-44">
          <span>ListenLab Studio · Teacher-in-the-Loop L2 Listening Environment</span>
          <span>Signed in as {currentUser.email}</span>
        </div>
      </footer>

      <AgentAvatarWidget
        role={currentUser.role}
        resetKey={`${currentUser.role}:${teacherTab}:${activeAssignmentId ?? ''}`}
        activeSection={
          currentUser.role === 'teacher'
            ? teacherTab
            : activeWorkspaceAssignment
              ? 'workspace'
              : 'dashboard'
        }
        students={registeredStudents}
        assignments={studioState.assignments}
        submissions={studioState.submissions}
        learnerProfiles={studioState.learnerProfiles}
        onJumpTo={(tab) => setTeacherTab(tab)}
        onDraftLessonForGap={() => setTeacherTab('codesign')}
        onAssignRemediation={(student, tag) => {
          const meta = getSlaTagMeta(tag);
          void handleAssignNextStep(
            {
              title: `${meta.shortLabel} Practice`,
              author: 'ListenLab SLA Agent',
              cefrLevel: student.cefrLevel,
              mode: 'intensive',
              topic: meta.label,
              rationale: meta.strategyHint,
            },
            student
          );
          setTeacherTab('assignments');
        }}
      />
    </div>
  );
}

export function App() {
  return (
    <PreviewErrorBoundary>
      <AgentStatusProvider>
        <AppContent />
      </AgentStatusProvider>
    </PreviewErrorBoundary>
  );
}

export default App;