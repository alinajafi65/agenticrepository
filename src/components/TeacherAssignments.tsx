import { useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Edit3,
  Eye,
  EyeOff,
  Headphones,
  Loader2,
  MessageSquare,
  Plus,
  Save,
  Search,
  Send,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { collaboratePostListeningChat, collaboratePreListeningChat } from '../lib/api';
import {
  ACTIVITY_TYPE_META,
  CEFR_LEVELS,
  type ActivityBlock,
  type AgentChatTurn,
  type Assignment,
  type CefrLevel,
  type ListeningMode,
  type Submission,
  type TranscriptPolicy,
  type UserProfile,
} from '../types';
import { getAssignmentCohortCount, getEnrolledStudents } from '../utils/cohort';
import { resolveStoryIllustration } from '../utils/storyMedia';
import BookJacketCover from './BookJacketCover';

interface TeacherAssignmentsProps {
  assignments: Assignment[];
  submissions: Submission[];
  students: UserProfile[];
  onUpdateAssignment: (updated: Assignment) => Promise<void> | void;
  onDeleteAssignment: (assignmentId: string) => Promise<void> | void;
  onCreateNew: () => void;
  onReviewSubmissions: (assignmentId: string) => void;
}

export function TeacherAssignments({
  assignments,
  submissions,
  students,
  onUpdateAssignment,
  onDeleteAssignment,
  onCreateNew,
  onReviewSubmissions,
}: TeacherAssignmentsProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState<'all' | CefrLevel>('all');
  const [modeFilter, setModeFilter] = useState<'all' | ListeningMode>('all');

  // Two-step inline delete confirmation (works reliably inside sandboxed iframes)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Post-publish editor + built-in Co-Design Agent Chat
  const [editingDraft, setEditingDraft] = useState<Assignment | null>(null);
  const [editorChatStage, setEditorChatStage] = useState<'pre' | 'post'>('post');
  const [editorChatTurns, setEditorChatTurns] = useState<AgentChatTurn[]>([]);
  const [editorChatInput, setEditorChatInput] = useState('');
  const [loadingAgentEdit, setLoadingAgentEdit] = useState(false);
  const [preFallbackNotice, setPreFallbackNotice] = useState<{
    message: string;
    retryText: string;
  } | null>(null);

  const [newVocabTerm, setNewVocabTerm] = useState('');
  const [newVocabDef, setNewVocabDef] = useState('');
  const [inviteEmailInput, setInviteEmailInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const rosterStudents = getEnrolledStudents(students);

  const filteredAssignments = assignments.filter((asg) => {
    if (levelFilter !== 'all' && asg.cefrLevel !== levelFilter) return false;
    if (modeFilter !== 'all' && asg.mode !== modeFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const hay = `${asg.title} ${asg.author} ${asg.topic}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  function startEditing(asg: Assignment) {
    setErrorBanner(null);
    setStatusBanner(null);
    setNewVocabTerm('');
    setNewVocabDef('');
    setInviteEmailInput('');
    setEditorChatInput('');
    setEditorChatStage('post');
    setEditorChatTurns([
      {
        id: `edit_welcome_${Date.now()}`,
        role: 'agent',
        text: `You’re editing "${asg.title}". Switch between Pre-Listening and Post-Listening below to refine prompts with me, or edit any field directly.`,
        options: [
          'Add a form-focused noticing task on verbs & stance',
          'Add a counter-factual inference question',
          'Build a 2-step Perspective-Shift pre-listening warm-up',
        ],
        timestamp: new Date().toISOString(),
      },
    ]);
    setEditingDraft(JSON.parse(JSON.stringify(asg)) as Assignment);
  }

  async function handleSendEditorAgentChat(override?: string) {
    if (!editingDraft) return;
    const text = (override ?? editorChatInput).trim();
    if (!text) return;

    const teacherTurn: AgentChatTurn = {
      id: `edt_${Date.now()}`,
      role: 'teacher',
      text,
      timestamp: new Date().toISOString(),
    };
    const nextHistory = [...editorChatTurns, teacherTurn];
    setEditorChatTurns(nextHistory);
    if (!override) setEditorChatInput('');
    setLoadingAgentEdit(true);

    try {
      if (editorChatStage === 'pre') {
        const res = await collaboratePreListeningChat({
          passageId: editingDraft.id,
          title: editingDraft.title,
          cefrLevel: editingDraft.cefrLevel,
          mode: editingDraft.mode,
          excerptText: editingDraft.excerptText,
          currentPreListening: editingDraft.preListening,
          chatHistory: nextHistory,
          teacherMessage: text,
        });
        if (res.usedFallback) {
          setPreFallbackNotice({
            message:
              res.fallbackReason ||
              'Pre-listening AI was unavailable; showing local fallback text.',
            retryText: text,
          });
        } else {
          setPreFallbackNotice(null);
        }
        setEditingDraft((prev) =>
          prev ? { ...prev, preListening: res.updatedPreListening } : null
        );
        setEditorChatTurns([
          ...nextHistory,
          {
            id: `eda_${Date.now()}`,
            role: 'agent',
            text: res.agentReply,
            options: res.quickOptions,
            timestamp: new Date().toISOString(),
          },
        ]);
      } else {
        const res = await collaboratePostListeningChat({
          title: editingDraft.title,
          cefrLevel: editingDraft.cefrLevel,
          mode: editingDraft.mode,
          excerptText: editingDraft.excerptText,
          currentActivities: editingDraft.activities,
          chatHistory: nextHistory,
          teacherMessage: text,
        });
        setEditingDraft((prev) =>
          prev
            ? {
                ...prev,
                activities: res.updatedActivities,
                activityTypes: Array.from(new Set(res.updatedActivities.map((a) => a.type))),
              }
            : null
        );
        setEditorChatTurns([
          ...nextHistory,
          {
            id: `eda_${Date.now()}`,
            role: 'agent',
            text: res.agentReply,
            options: res.quickOptions,
            timestamp: new Date().toISOString(),
          },
        ]);
      }
    } catch (err) {
      const reason =
        err instanceof Error && err.message
          ? err.message
          : 'AI service was unavailable right now.';
      if (editorChatStage === 'pre') {
        setPreFallbackNotice({
          message: `${reason} Click Retry to try again.`,
          retryText: text,
        });
      }
      setEditorChatTurns([
        ...nextHistory,
        {
          id: `eda_err_${Date.now()}`,
          role: 'agent',
          text: `Could not update this stage (${reason}). Try again or click Retry.`,
          options:
            editorChatStage === 'pre'
              ? [
                  'Simplify instructions to two short sentences',
                  'Add one more vocabulary clue from the excerpt',
                  'Turn off pre-listening (students listen cold)',
                ]
              : [
                  'Add a critical-thinking question about narrator reliability',
                  'Add a close-listening gap-fill (cloze) item',
                  'Include a 1-sentence gist summary check',
                ],
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setLoadingAgentEdit(false);
    }
  }

  function updateDraftPreListening(patch: Partial<Assignment['preListening']>) {
    if (!editingDraft) return;
    setEditingDraft({
      ...editingDraft,
      preListening: {
        ...editingDraft.preListening,
        ...patch,
      },
    });
  }

  function addVocabToDraft() {
    if (!editingDraft || !newVocabTerm.trim() || !newVocabDef.trim()) return;
    updateDraftPreListening({
      keyVocabulary: [
        ...(editingDraft.preListening.keyVocabulary ?? []),
        { term: newVocabTerm.trim(), definition: newVocabDef.trim() },
      ],
    });
    setNewVocabTerm('');
    setNewVocabDef('');
  }

  function removeVocabFromDraft(idx: number) {
    if (!editingDraft) return;
    updateDraftPreListening({
      keyVocabulary: editingDraft.preListening.keyVocabulary.filter((_, i) => i !== idx),
    });
  }

  function updateDraftActivity(index: number, patch: Partial<ActivityBlock>) {
    if (!editingDraft) return;
    setEditingDraft({
      ...editingDraft,
      activities: editingDraft.activities.map((act, i) =>
        i === index ? { ...act, ...patch } : act
      ),
    });
  }

  function updateDraftQuestion(blockIdx: number, qIdx: number, questionText: string) {
    if (!editingDraft) return;
    setEditingDraft({
      ...editingDraft,
      activities: editingDraft.activities.map((act, i) => {
        if (i !== blockIdx || !act.questions) return act;
        return {
          ...act,
          questions: act.questions.map((q, qi) =>
            qi === qIdx ? { ...q, question: questionText } : q
          ),
        };
      }),
    });
  }

  function updateDraftClozeItem(
    blockIdx: number,
    cIdx: number,
    patch: { sentenceWithBlank?: string; answer?: string; hint?: string }
  ) {
    if (!editingDraft) return;
    setEditingDraft({
      ...editingDraft,
      activities: editingDraft.activities.map((act, i) => {
        if (i !== blockIdx || !act.clozeItems) return act;
        return {
          ...act,
          clozeItems: act.clozeItems.map((item, ci) =>
            ci === cIdx ? { ...item, ...patch } : item
          ),
        };
      }),
    });
  }

  function addCustomPromptToDraft() {
    if (!editingDraft) return;
    const stamp = Date.now();
    const nextBlock: ActivityBlock = {
      id: `act_custom_${stamp}`,
      type: 'custom',
      title: 'Additional Teacher Prompt',
      instructions: 'Respond based on specific details from the audio recording.',
      questions: [
        {
          id: `q_custom_${stamp}`,
          format: 'short_answer',
          question: 'Enter your listening prompt here…',
          correctAnswer: 'Teacher-reviewed open response.',
        },
      ],
    };
    setEditingDraft({
      ...editingDraft,
      activities: [...editingDraft.activities, nextBlock],
      activityTypes: Array.from(new Set([...editingDraft.activityTypes, 'custom'])),
    });
  }

  function removeActivityFromDraft(index: number) {
    if (!editingDraft) return;
    const nextActivities = editingDraft.activities.filter((_, i) => i !== index);
    setEditingDraft({
      ...editingDraft,
      activities: nextActivities,
      activityTypes: Array.from(new Set(nextActivities.map((a) => a.type))),
    });
  }

  function toggleStudentInDraft(uid: string) {
    if (!editingDraft) return;
    const exists = editingDraft.assignedStudentIds.includes(uid);
    const nextIds = exists
      ? editingDraft.assignedStudentIds.filter((id) => id !== uid)
      : [...editingDraft.assignedStudentIds, uid];
    setEditingDraft({
      ...editingDraft,
      assignedStudentIds: nextIds,
    });
  }

  function addInviteEmailToDraft() {
    if (!editingDraft) return;
    const em = inviteEmailInput.trim().toLowerCase();
    if (!em || !em.includes('@')) return;
    const existing = editingDraft.assignedStudentEmails ?? [];
    if (!existing.includes(em)) {
      setEditingDraft({
        ...editingDraft,
        assignedStudentEmails: [...existing, em],
      });
    }
    setInviteEmailInput('');
  }

  async function handleSaveEdits() {
    if (!editingDraft) return;
    if (!editingDraft.title.trim() || !editingDraft.excerptText.trim()) {
      setErrorBanner('Lesson title and audio transcript/excerpt cannot be empty.');
      return;
    }
    if (editingDraft.activities.length === 0) {
      setErrorBanner('Keep at least one post-listening task before saving.');
      return;
    }
    if (
      editingDraft.assignedScope === 'individual' &&
      editingDraft.assignedStudentIds.length === 0 &&
      (editingDraft.assignedStudentEmails?.length ?? 0) === 0
    ) {
      setErrorBanner('Select at least one student or enter a student email, or switch to Whole Class.');
      return;
    }

    setErrorBanner(null);
    setSaving(true);
    try {
      const updated: Assignment = {
        ...editingDraft,
        updatedAt: new Date().toISOString(),
      };
      await onUpdateAssignment(updated);
      setStatusBanner(`Saved updates to "${updated.title}".`);
      setEditingDraft(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not save lesson changes.');
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmDelete(asg: Assignment) {
    await onDeleteAssignment(asg.id);
    if (editingDraft?.id === asg.id) {
      setEditingDraft(null);
    }
    setConfirmDeleteId(null);
    setStatusBanner(`Deleted "${asg.title}".`);
  }

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E3E6EC] pb-6">
        <div>
          <p className="text-xs font-medium text-[#525B6B] mb-1.5">
            Teacher Studio · Published Curriculum
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#141923]">
            Assignments &amp; Post-Publish Editor
          </h1>
        </div>
        <button
          type="button"
          onClick={onCreateNew}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] transition-colors whitespace-nowrap cursor-pointer"
        >
          <Plus aria-hidden="true" className="w-4 h-4" />
          Co-Design New Lesson
        </button>
      </div>

      {statusBanner && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 p-4 rounded-xl bg-[#EAF5F3] border border-[#B7E1DA] text-sm text-[#0F766E]"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 aria-hidden="true" className="w-4 h-4 shrink-0" />
            {statusBanner}
          </span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-xs underline underline-offset-4 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="flex items-center gap-2.5 p-4 rounded-xl bg-[#FDF0EE] border border-[#F5C6C2] text-sm text-[#B42318]"
        >
          <AlertCircle aria-hidden="true" className="w-4 h-4 shrink-0" />
          <span>{errorBanner}</span>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white border border-[#E3E6EC] rounded-xl p-4 flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search
            aria-hidden="true"
            className="w-4 h-4 text-[#525B6B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by title, author, or topic…"
            className="w-full h-10 pl-9 pr-3.5 rounded-lg border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
          />
        </div>
        <select
          aria-label="Filter by CEFR level"
          value={levelFilter}
          onChange={(e) => setLevelFilter(e.target.value as 'all' | CefrLevel)}
          className="h-10 px-3 rounded-lg border border-[#CBD1DC] bg-white text-xs font-medium text-[#141923] focus:outline-none focus:border-[#244372]"
        >
          <option value="all">All CEFR Levels</option>
          {CEFR_LEVELS.map((lvl) => (
            <option key={lvl} value={lvl}>
              CEFR {lvl}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by listening mode"
          value={modeFilter}
          onChange={(e) => setModeFilter(e.target.value as 'all' | ListeningMode)}
          className="h-10 px-3 rounded-lg border border-[#CBD1DC] bg-white text-xs font-medium text-[#141923] focus:outline-none focus:border-[#244372]"
        >
          <option value="all">All Modes</option>
          <option value="intensive">Intensive</option>
          <option value="extensive">Extensive</option>
        </select>
      </div>

      {/* Post-Publish Lesson Editor Panel WITH Live Co-Design Agent Chat */}
      {editingDraft && (
        <div className="bg-white border-2 border-[#244372] rounded-xl p-6 sm:p-8 space-y-6 shadow-sm">
          <div className="flex items-start justify-between gap-4 border-b border-[#E3E6EC] pb-4">
            <div>
              <p className="text-xs font-semibold text-[#244372] mb-1">
                Editing Published Lesson · Live Agent Co-Design Enabled
              </p>
              <h2 className="font-display text-2xl font-semibold text-[#141923]">
                {editingDraft.title}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setEditingDraft(null)}
              aria-label="Close editor"
              className="p-1.5 rounded-lg text-[#525B6B] hover:bg-[#F0F2F5] hover:text-[#141923] cursor-pointer"
            >
              <X aria-hidden="true" className="w-5 h-5" />
            </button>
          </div>

          {/* Embedded Teacher-Agent Co-Design Chat for Post-Publish Revisions */}
          <div className="rounded-xl border border-[#C8D6EC] bg-[#EDF2F8]/40 overflow-hidden">
            <div className="px-4 py-3 border-b border-[#C8D6EC] bg-[#EDF2F8] flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#244372]">
                <Sparkles className="w-4 h-4" aria-hidden="true" />
                Co-Design Agent Chat (Revise Pre- or Post-Listening Live)
              </span>
              <div className="inline-flex p-0.5 rounded-lg bg-white border border-[#C8D6EC]">
                <button
                  type="button"
                  onClick={() => setEditorChatStage('pre')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                    editorChatStage === 'pre'
                      ? 'bg-[#244372] text-white'
                      : 'text-[#525B6B] hover:text-[#141923]'
                  }`}
                >
                  Pre-Listening Stage
                </button>
                <button
                  type="button"
                  onClick={() => setEditorChatStage('post')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                    editorChatStage === 'post'
                      ? 'bg-[#244372] text-white'
                      : 'text-[#525B6B] hover:text-[#141923]'
                  }`}
                >
                  Post-Listening Tasks
                </button>
              </div>
            </div>

            {preFallbackNotice && (
              <div className="mx-4 mt-3 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                <span>{preFallbackNotice.message}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={loadingAgentEdit}
                    onClick={() => void handleSendEditorAgentChat(preFallbackNotice.retryText)}
                    className="px-2.5 py-1 rounded-md bg-amber-700 text-white font-medium hover:bg-amber-800 disabled:opacity-50 cursor-pointer"
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreFallbackNotice(null)}
                    className="text-amber-800 hover:text-amber-950 font-medium cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            <div className="p-4 space-y-3 max-h-56 overflow-y-auto bg-white">
              {editorChatTurns.map((turn) => (
                <div
                  key={turn.id}
                  className={`space-y-1.5 ${turn.role === 'teacher' ? 'text-right' : 'text-left'}`}
                >
                  <div
                    className={`inline-block max-w-[90%] rounded-xl px-3.5 py-2 text-xs sm:text-sm leading-relaxed text-left ${
                      turn.role === 'teacher'
                        ? 'bg-[#244372] text-white'
                        : 'bg-[#F6F7F9] border border-[#E3E6EC] text-[#141923]'
                    }`}
                  >
                    {turn.text}
                  </div>
                  {turn.role === 'agent' && turn.options && turn.options.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {turn.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          disabled={loadingAgentEdit}
                          onClick={() => handleSendEditorAgentChat(opt)}
                          className="text-left text-xs font-medium text-[#244372] bg-[#EDF2F8] hover:bg-[#DCE6F5] border border-[#C8D6EC] rounded-lg px-2.5 py-1 cursor-pointer"
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {loadingAgentEdit && (
                <div className="inline-flex items-center gap-2 text-xs text-[#525B6B]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  Updating {editorChatStage === 'pre' ? 'pre-listening' : 'post-listening'} stage…
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendEditorAgentChat();
              }}
              className="p-3 border-t border-[#E3E6EC] bg-[#F6F7F9] flex gap-2"
            >
              <input
                type="text"
                value={editorChatInput}
                onChange={(e) => setEditorChatInput(e.target.value)}
                placeholder={
                  editorChatStage === 'pre'
                    ? 'Ask the agent to revise the pre-listening warm-up…'
                    : 'Ask the agent to revise or add post-listening tasks…'
                }
                className="flex-1 h-9 px-3 rounded-lg border border-[#CBD1DC] bg-white text-xs sm:text-sm focus:outline-none focus:border-[#244372]"
              />
              <button
                type="submit"
                disabled={loadingAgentEdit || !editorChatInput.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 h-9 text-xs font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                Apply
              </button>
            </form>
          </div>

          {/* Core Metadata & Transcript Policy */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-5">
              <label className="block text-xs font-medium text-[#525B6B] mb-1">Lesson Title</label>
              <input
                type="text"
                value={editingDraft.title}
                onChange={(e) => setEditingDraft({ ...editingDraft, title: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-[#525B6B] mb-1">Author</label>
              <input
                type="text"
                value={editingDraft.author}
                onChange={(e) => setEditingDraft({ ...editingDraft, author: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-[#CBD1DC] text-sm focus:outline-none focus:border-[#244372]"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[#525B6B] mb-1">CEFR</label>
              <select
                value={editingDraft.cefrLevel}
                onChange={(e) =>
                  setEditingDraft({ ...editingDraft, cefrLevel: e.target.value as CefrLevel })
                }
                className="w-full h-10 px-3 rounded-lg border border-[#CBD1DC] bg-white text-sm"
              >
                {CEFR_LEVELS.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {lvl}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[#525B6B] mb-1">Duration (m)</label>
              <input
                type="number"
                min={1}
                max={120}
                value={editingDraft.durationMinutes}
                onChange={(e) =>
                  setEditingDraft({
                    ...editingDraft,
                    durationMinutes: Math.max(1, Number(e.target.value)),
                  })
                }
                className="w-full h-10 px-3 rounded-lg border border-[#CBD1DC] text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#525B6B] mb-1">
                Transcript Visibility Policy
              </label>
              <select
                value={editingDraft.transcriptPolicy ?? 'realtime'}
                onChange={(e) =>
                  setEditingDraft({
                    ...editingDraft,
                    transcriptPolicy: e.target.value as TranscriptPolicy,
                  })
                }
                className="w-full h-10 px-3 rounded-lg border border-[#CBD1DC] bg-white text-sm"
              >
                <option value="realtime">Real-time transcript allowed during listening</option>
                <option value="teacher_only">Hide transcript until unlocked as a hint</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#525B6B] mb-1">
                Recipient Scope
              </label>
              <select
                value={editingDraft.assignedScope}
                onChange={(e) =>
                  setEditingDraft({
                    ...editingDraft,
                    assignedScope: e.target.value as 'all' | 'individual',
                  })
                }
                className="w-full h-10 px-3 rounded-lg border border-[#CBD1DC] bg-white text-sm"
              >
                <option value="all">
                  Whole Class ({rosterStudents.length}{' '}
                  {rosterStudents.length === 1 ? 'student' : 'students'})
                </option>
                <option value="individual">Specific Students</option>
              </select>
            </div>
          </div>

          {editingDraft.assignedScope === 'individual' && (
            <div className="p-4 rounded-xl bg-[#F6F7F9] border border-[#E3E6EC] space-y-3">
              <p className="text-xs font-semibold text-[#141923]">Assigned Students</p>
              {rosterStudents.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {rosterStudents.map((stu) => (
                    <label
                      key={stu.uid}
                      className="flex items-center justify-between gap-2 px-3 py-2 bg-white border border-[#E3E6EC] rounded-lg text-xs cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={editingDraft.assignedStudentIds.includes(stu.uid)}
                          onChange={() => toggleStudentInDraft(stu.uid)}
                          className="accent-[#244372]"
                        />
                        <span className="font-medium text-[#141923]">{stu.displayName}</span>
                      </span>
                      <span className="font-mono text-[#525B6B]">{stu.cefrLevel}</span>
                    </label>
                  ))}
                </div>
              )}

              <div className="flex gap-2">
                <input
                  type="email"
                  value={inviteEmailInput}
                  onChange={(e) => setInviteEmailInput(e.target.value)}
                  placeholder="Add student email…"
                  className="flex-1 h-9 px-3 rounded-lg border border-[#CBD1DC] bg-white text-xs"
                />
                <button
                  type="button"
                  onClick={addInviteEmailToDraft}
                  className="px-3 h-9 rounded-lg border border-[#CBD1DC] bg-white text-xs font-medium hover:bg-[#EDF2F8] cursor-pointer"
                >
                  Add
                </button>
              </div>

              {(editingDraft.assignedStudentEmails?.length ?? 0) > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {editingDraft.assignedStudentEmails!.map((em) => (
                    <span
                      key={em}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white border border-[#CBD1DC] text-xs font-mono"
                    >
                      {em}
                      <button
                        type="button"
                        onClick={() =>
                          setEditingDraft({
                            ...editingDraft,
                            assignedStudentEmails: editingDraft.assignedStudentEmails!.filter(
                              (item) => item !== em
                            ),
                          })
                        }
                        className="text-[#525B6B] hover:text-[#B42318] cursor-pointer"
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#525B6B] mb-1">
              Listening Passage / Transcript Excerpt
            </label>
            <textarea
              rows={3}
              value={editingDraft.excerptText}
              onChange={(e) => setEditingDraft({ ...editingDraft, excerptText: e.target.value })}
              className="w-full p-3 rounded-lg border border-[#CBD1DC] text-sm leading-relaxed focus:outline-none focus:border-[#244372]"
            />
          </div>

          {/* Pre-Listening Configuration */}
          <div className="p-5 rounded-xl bg-[#F6F7F9] border border-[#E3E6EC] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-lg font-semibold text-[#141923]">
                Pre-Listening Stage
              </h3>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#141923] cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingDraft.preListening.enabled !== false}
                  onChange={(e) => updateDraftPreListening({ enabled: e.target.checked })}
                  className="accent-[#244372] w-4 h-4"
                />
                {editingDraft.preListening.enabled !== false
                  ? 'Pre-Listening Enabled'
                  : 'Pre-Listening Off (Cold Listen)'}
              </label>
            </div>

            {editingDraft.preListening.enabled !== false && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#525B6B] mb-1">
                      Strategy Label
                    </label>
                    <input
                      type="text"
                      value={editingDraft.preListening.strategy}
                      onChange={(e) => updateDraftPreListening({ strategy: e.target.value })}
                      className="w-full h-9 px-3 rounded-lg border border-[#CBD1DC] bg-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#525B6B] mb-1">
                      Warm-Up Heading
                    </label>
                    <input
                      type="text"
                      value={editingDraft.preListening.title}
                      onChange={(e) => updateDraftPreListening({ title: e.target.value })}
                      className="w-full h-9 px-3 rounded-lg border border-[#CBD1DC] bg-white text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#525B6B] mb-1">
                    Student Warm-Up Instructions
                  </label>
                  <textarea
                    rows={3}
                    value={editingDraft.preListening.prompt}
                    onChange={(e) => updateDraftPreListening({ prompt: e.target.value })}
                    className="w-full p-2.5 rounded-lg border border-[#CBD1DC] bg-white text-sm"
                  />
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium text-[#525B6B]">Key Vocabulary</p>
                  <div className="flex flex-wrap gap-2">
                    {editingDraft.preListening.keyVocabulary.map((v, idx) => (
                      <span
                        key={`${v.term}-${idx}`}
                        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white border border-[#CBD1DC] text-xs"
                      >
                        <strong>{v.term}:</strong> {v.definition}
                        <button
                          type="button"
                          onClick={() => removeVocabFromDraft(idx)}
                          className="text-[#525B6B] hover:text-[#B42318] cursor-pointer"
                        >
                          <X aria-hidden="true" className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
                    <input
                      type="text"
                      placeholder="Term"
                      value={newVocabTerm}
                      onChange={(e) => setNewVocabTerm(e.target.value)}
                      className="sm:col-span-4 h-9 px-3 rounded-lg border border-[#CBD1DC] bg-white text-xs"
                    />
                    <input
                      type="text"
                      placeholder="Learner-friendly gloss"
                      value={newVocabDef}
                      onChange={(e) => setNewVocabDef(e.target.value)}
                      className="sm:col-span-6 h-9 px-3 rounded-lg border border-[#CBD1DC] bg-white text-xs"
                    />
                    <button
                      type="button"
                      onClick={addVocabToDraft}
                      className="sm:col-span-2 h-9 px-2.5 rounded-lg border border-[#CBD1DC] bg-white text-xs font-medium hover:bg-[#F0F2F5] cursor-pointer"
                    >
                      + Add
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Post-Listening Tasks Editor */}
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-lg font-semibold text-[#141923]">
                Post-Listening Tasks ({editingDraft.activities.length})
              </h3>
              <button
                type="button"
                onClick={addCustomPromptToDraft}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#244372] bg-[#EDF2F8] rounded-lg hover:bg-[#DCE6F5] cursor-pointer"
              >
                <Plus aria-hidden="true" className="w-3.5 h-3.5" />
                Add Task
              </button>
            </div>

            <div className="space-y-3">
              {editingDraft.activities.map((block, bIdx) => (
                <div
                  key={block.id}
                  className="p-4 rounded-xl border border-[#E3E6EC] bg-[#F6F7F9]/50 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono text-[#525B6B]">
                      {ACTIVITY_TYPE_META[block.type]?.label ?? block.type}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeActivityFromDraft(bIdx)}
                      className="text-xs text-[#525B6B] hover:text-[#B42318] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  </div>
                  <input
                    type="text"
                    value={block.title}
                    onChange={(e) => updateDraftActivity(bIdx, { title: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-[#CBD1DC] bg-white text-sm font-semibold"
                  />
                  <input
                    type="text"
                    value={block.instructions}
                    onChange={(e) => updateDraftActivity(bIdx, { instructions: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-[#CBD1DC] bg-white text-xs text-[#525B6B]"
                  />
                  {block.questions?.map((q, qIdx) => (
                    <textarea
                      key={q.id}
                      rows={2}
                      value={q.question}
                      onChange={(e) => updateDraftQuestion(bIdx, qIdx, e.target.value)}
                      className="w-full p-2.5 rounded-lg border border-[#CBD1DC] bg-white text-sm"
                    />
                  ))}
                  {block.clozeItems?.map((item, cIdx) => (
                    <div
                      key={item.id}
                      className="p-3 rounded-lg bg-white border border-[#CBD1DC] space-y-2"
                    >
                      <label className="block text-[11px] font-medium text-[#525B6B]">
                        Cloze Sentence #{cIdx + 1} (use ____ for blank)
                        <textarea
                          rows={2}
                          value={item.sentenceWithBlank}
                          onChange={(e) =>
                            updateDraftClozeItem(bIdx, cIdx, {
                              sentenceWithBlank: e.target.value,
                            })
                          }
                          className="mt-1 w-full p-2 rounded-md border border-[#CBD1DC] bg-white text-sm text-[#141923] font-normal"
                        />
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className="block text-[11px] font-medium text-[#525B6B]">
                          Answer
                          <input
                            type="text"
                            value={item.answer}
                            onChange={(e) =>
                              updateDraftClozeItem(bIdx, cIdx, { answer: e.target.value })
                            }
                            className="mt-1 w-full h-9 px-2.5 rounded-md border border-[#CBD1DC] bg-white text-sm text-[#141923] font-normal"
                          />
                        </label>
                        <label className="block text-[11px] font-medium text-[#525B6B]">
                          Hint (optional)
                          <input
                            type="text"
                            value={item.hint ?? ''}
                            onChange={(e) =>
                              updateDraftClozeItem(bIdx, cIdx, { hint: e.target.value })
                            }
                            placeholder="Optional clue for learners"
                            className="mt-1 w-full h-9 px-2.5 rounded-md border border-[#CBD1DC] bg-white text-sm text-[#141923] font-normal"
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                  {block.prompt && !block.questions?.length && !block.clozeItems?.length && (
                    <textarea
                      rows={2}
                      value={block.prompt}
                      onChange={(e) => updateDraftActivity(bIdx, { prompt: e.target.value })}
                      className="w-full p-2.5 rounded-lg border border-[#CBD1DC] bg-white text-sm"
                    />
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-[#E3E6EC] flex flex-wrap items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => setEditingDraft(null)}
              className="px-4 py-2 text-sm font-medium text-[#525B6B] hover:text-[#141923] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveEdits}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] disabled:opacity-60 cursor-pointer"
            >
              <Save aria-hidden="true" className="w-4 h-4" />
              {saving ? 'Saving…' : 'Save Lesson Changes'}
            </button>
          </div>
        </div>
      )}

      {/* Assignments Grid */}
      {filteredAssignments.length === 0 ? (
        assignments.length > 0 &&
        (levelFilter !== 'all' || modeFilter !== 'all' || searchQuery.trim().length > 0) ? (
          <div className="bg-white border border-[#E3E6EC] rounded-xl p-10 text-center space-y-3">
            <p className="font-display text-xl font-semibold text-[#141923]">
              No lessons match your active filters
            </p>
            <p className="text-sm text-[#525B6B]">
              Try adjusting your CEFR level, listening mode, or search keyword.
            </p>
            <button
              type="button"
              onClick={() => {
                setLevelFilter('all');
                setModeFilter('all');
                setSearchQuery('');
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#244372] bg-[#EDF2F8] border border-[#C8D6EC] rounded-lg hover:bg-[#DCE6F5] cursor-pointer"
            >
              Clear filters
            </button>
          </div>
        ) : (
          <div className="bg-white border border-[#E3E6EC] rounded-xl p-10 text-center space-y-3">
            <p className="font-display text-xl font-semibold text-[#141923]">
              No published lessons yet
            </p>
            <p className="text-sm text-[#525B6B]">
              Click <strong>Co-Design New Lesson</strong> above to build and publish your first
              listening task.
            </p>
          </div>
        )
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredAssignments.map((asg) => {
            const asgSubs = submissions.filter((s) => s.assignmentId === asg.id);
            const pendingCount = asgSubs.filter((s) => s.status === 'completed').length;
            const releasedCount = asgSubs.filter((s) => s.status === 'feedback_ready').length;
            const isConfirmingDelete = confirmDeleteId === asg.id;

            return (
              <article
                key={asg.id}
                className="bg-white border border-[#E3E6EC] rounded-xl overflow-hidden flex flex-col"
              >
                <BookJacketCover
                  src={resolveStoryIllustration(asg)}
                  title={asg.title}
                  author={asg.author}
                  layout="landscape"
                  className="!rounded-none !border-x-0 !border-t-0"
                />

                <div className="p-6 flex flex-col flex-1 space-y-4">
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs font-mono text-[#525B6B] mb-1.5 tabular-nums">
                      <span>
                        {asg.cefrLevel} · {asg.mode === 'intensive' ? 'Intensive' : 'Extensive'} ·{' '}
                        {asg.durationMinutes}m
                      </span>
                      <span className="inline-flex items-center gap-1">
                        {asg.transcriptPolicy === 'teacher_only' ? (
                          <>
                            <EyeOff aria-hidden="true" className="w-3.5 h-3.5 text-[#A1520B]" />
                            Hint-gated
                          </>
                        ) : (
                          <>
                            <Eye aria-hidden="true" className="w-3.5 h-3.5 text-[#0F766E]" />
                            Transcript open
                          </>
                        )}
                      </span>
                    </div>
                    <h2 className="font-display text-xl font-semibold text-[#141923]">
                      {asg.title}
                    </h2>
                    <p className="text-xs text-[#525B6B] mt-0.5">
                      {asg.author} · {asg.topic}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    <span className="px-2.5 py-1 rounded-md bg-[#F6F7F9] border border-[#E3E6EC] text-[#141923]">
                      {asg.preListening.enabled === false
                        ? 'Cold Listen (No Pre-Listening)'
                        : `Pre: ${asg.preListening.strategy}`}
                    </span>
                    <span className="px-2.5 py-1 rounded-md bg-[#F6F7F9] border border-[#E3E6EC] text-[#141923]">
                      {asg.activities.length} post-listening{' '}
                      {asg.activities.length === 1 ? 'task' : 'tasks'}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#EDF2F8] text-[#244372] font-medium">
                      <Users aria-hidden="true" className="w-3 h-3" />
                      {(() => {
                        const count =
                          asg.assignedScope === 'all'
                            ? rosterStudents.length
                            : getAssignmentCohortCount(asg, students);
                        return asg.assignedScope === 'all'
                          ? `Whole Class (${count})`
                          : `${count} ${count === 1 ? 'student' : 'students'}`;
                      })()}
                    </span>
                  </div>

                  <div className="pt-3 border-t border-[#E3E6EC] flex items-center justify-between text-xs text-[#525B6B] mt-auto">
                    <span>
                      <strong className="text-[#141923]">{asgSubs.length}</strong>{' '}
                      {asgSubs.length === 1 ? 'submission' : 'submissions'}
                      {pendingCount > 0 ? ` · ${pendingCount} awaiting review` : ''}
                      {releasedCount > 0 ? ` · ${releasedCount} reviewed` : ''}
                    </span>
                    {asg.audioUrl ? (
                      <Headphones aria-hidden="true" className="w-3.5 h-3.5 text-[#244372]" />
                    ) : (
                      <BookOpen aria-hidden="true" className="w-3.5 h-3.5 text-[#244372]" />
                    )}
                  </div>

                  {isConfirmingDelete ? (
                    <div className="p-2.5 rounded-lg bg-[#FDF0EE] border border-[#F5C6C2] flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#B42318]">Delete lesson?</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleConfirmDelete(asg)}
                          className="px-2.5 py-1 rounded bg-[#B42318] text-white text-xs font-medium hover:bg-[#911C13] cursor-pointer"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 rounded bg-white border border-[#CBD1DC] text-xs text-[#141923] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => startEditing(asg)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[#141923] bg-white border border-[#CBD1DC] rounded-lg hover:bg-[#F0F2F5] cursor-pointer"
                      >
                        <Edit3 aria-hidden="true" className="w-3.5 h-3.5" />
                        Edit Lesson
                      </button>
                      <button
                        type="button"
                        onClick={() => onReviewSubmissions(asg.id)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] cursor-pointer"
                      >
                        Review ({asgSubs.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(asg.id)}
                        aria-label={`Delete ${asg.title}`}
                        title="Delete assignment"
                        className="p-2 text-[#525B6B] hover:text-[#B42318] rounded-lg border border-[#E3E6EC] hover:bg-[#FDF0EE] cursor-pointer"
                      >
                        <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}