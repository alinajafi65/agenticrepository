import { useLayoutEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Compass,
  Minus,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  Assignment,
  BreakdownTag,
  LearnerProfileMemory,
  Submission,
  UserProfile,
} from '../types';
import { useAgentStatus } from '../context/AgentStatusContext';
import { formatBreakdownTag, listProfileTags } from '../utils/learnerMemory';
import { getSlaPhaseMeta } from '../utils/slaTaxonomy';

interface AgentAvatarWidgetProps {
  role: 'teacher' | 'student';
  activeSection: string;
  resetKey?: string;
  students?: UserProfile[];
  assignments?: Assignment[];
  submissions?: Submission[];
  learnerProfiles?: Record<string, LearnerProfileMemory>;
  onJumpTo?: (target: 'codesign' | 'assignments' | 'analytics') => void;
  onDraftLessonForGap?: (tag: BreakdownTag, student?: UserProfile) => void;
  onAssignRemediation?: (student: UserProfile, tag: BreakdownTag) => void;
}

interface SmartSuggestion {
  id: string;
  title: string;
  summary: string;
  student?: UserProfile;
  tag: BreakdownTag;
  count: number;
}

function RobotOwlMascot({ tone }: { tone: 'idle' | 'working' | 'memory' | 'ready' }) {
  const screenBg =
    tone === 'working'
      ? '#DBEAFE'
      : tone === 'memory'
        ? '#EDE9FE'
        : tone === 'ready'
          ? '#D1FAE5'
          : '#E0F2FE';
  const screenAccent =
    tone === 'working'
      ? '#1D4ED8'
      : tone === 'memory'
        ? '#6D28D9'
        : tone === 'ready'
          ? '#047857'
          : '#0369A1';

  return (
    <svg
      viewBox="0 0 88 92"
      className="w-11 h-11 shrink-0 select-none transition-transform duration-300 group-hover:scale-105"
      aria-hidden="true"
    >
      {/* Subtle floating antenna */}
      <line x1="44" y1="6" x2="44" y2="18" stroke="#244372" strokeWidth="3" strokeLinecap="round" />
      <circle
        cx="44"
        cy="6"
        r="4"
        fill={screenAccent}
        className={tone === 'working' ? 'animate-pulse' : ''}
      />

      {/* Owl ear tufts */}
      <path d="M22 25 L16 14 L31 21 Z" fill="#244372" />
      <path d="M66 25 L72 14 L57 21 Z" fill="#244372" />

      {/* Head */}
      <rect x="18" y="18" width="52" height="32" rx="16" fill="#244372" />
      {/* Visor */}
      <rect x="24" y="24" width="40" height="19" rx="9" fill="#0F172A" />
      {/* Friendly eyes */}
      <circle cx="35" cy="33.5" r="4.2" fill="#7DD3FC" />
      <circle cx="53" cy="33.5" r="4.2" fill="#7DD3FC" />
      <circle cx="36.2" cy="32.3" r="1.4" fill="#FFFFFF" />
      <circle cx="54.2" cy="32.3" r="1.4" fill="#FFFFFF" />
      {/* Cute tiny beak */}
      <path d="M41.5 39 L46.5 39 L44 43 Z" fill="#FBBF24" />

      {/* Rounded Body */}
      <rect x="16" y="48" width="56" height="36" rx="16" fill="#334E7D" />
      {/* Wings */}
      <ellipse cx="14" cy="66" rx="5.5" ry="12" fill="#244372" />
      <ellipse cx="74" cy="66" rx="5.5" ry="12" fill="#244372" />

      {/* Belly Monitor Screen */}
      <rect x="25" y="54" width="38" height="24" rx="6" fill="#0F172A" />
      <rect x="27.5" y="56.5" width="33" height="19" rx="4.5" fill={screenBg} />
      {/* Tiny animated wave inside screen */}
      <path
        d="M31 66 Q36 60 41 66 T51 66 T57 64"
        fill="none"
        stroke={screenAccent}
        strokeWidth="2.2"
        strokeLinecap="round"
        className={tone === 'working' ? 'animate-pulse' : ''}
      />
      <circle cx="33" cy="72" r="1.6" fill={screenAccent} />
      <rect x="37" y="70.8" width="17" height="2.4" rx="1.2" fill={screenAccent} opacity="0.55" />

      {/* Feet */}
      <rect x="30" y="83" width="10" height="5" rx="2.5" fill="#F59E0B" />
      <rect x="48" y="83" width="10" height="5" rx="2.5" fill="#F59E0B" />
    </svg>
  );
}

export function AgentAvatarWidget({
  role,
  activeSection,
  resetKey,
  students = [],
  assignments = [],
  submissions = [],
  learnerProfiles = {},
  onJumpTo,
  onDraftLessonForGap,
  onAssignRemediation,
}: AgentAvatarWidgetProps) {
  const { status, resetAgentStatus } = useAgentStatus();
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [activeTab, setActiveTab] = useState<'guide' | 'suggestions'>('guide');

  useLayoutEffect(() => {
    if (resetKey !== undefined) {
      resetAgentStatus();
    }
  }, [resetKey, resetAgentStatus]);

  const suggestions = useMemo<SmartSuggestion[]>(() => {
    if (role !== 'teacher') return [];
    const list: SmartSuggestion[] = [];

    for (const student of students) {
      const tags = listProfileTags(learnerProfiles[student.uid]);
      if (tags.length === 0) continue;
      const top = tags[0];
      const phase = getSlaPhaseMeta(top.tag);
      list.push({
        id: `sug_${student.uid}_${top.tag}`,
        title: `${student.displayName}: ${formatBreakdownTag(top.tag)} (×${top.count})`,
        summary: `Recurring ${phase.label} pattern in Agent Memory. Assign a quick targeted micro-drill or draft a fresh CEFR ${student.cefrLevel} lesson.`,
        student,
        tag: top.tag,
        count: top.count,
      });
    }

    if (list.length === 0) {
      const pendingSubs = submissions.filter((s) => s.status === 'completed');
      if (pendingSubs.length > 0) {
        list.push({
          id: 'sug_pending_review',
          title: `${pendingSubs.length} submission${pendingSubs.length === 1 ? '' : 's'} waiting for feedback`,
          summary:
            'Open Analytics & Feedback to co-design evidence-gated notes with the new Tone & Strategy Toolkit.',
          tag: 'connected_speech',
          count: pendingSubs.length,
        });
      }
      if (assignments.length === 0) {
        list.push({
          id: 'sug_first_lesson',
          title: 'Start with a short Intensive clip',
          summary:
            'Pick a <= 8m TED, VOA, Animated Story, or YouTube link in Step 1 to generate CEFR tasks.',
          tag: 'lexical_gap',
          count: 1,
        });
      }
    }

    return list.slice(0, 4);
  }, [role, students, learnerProfiles, submissions, assignments]);

  const guideCopy = useMemo(() => {
    if (role === 'student') {
      return {
        heading: 'Student Listening Guide',
        body: 'Listen actively at your own pace, use A–B loops for tricky sentences, and click "Diagnose & Adapt" whenever you want a personalized micro-drill matched to your exact listening challenge.',
      };
    }
    switch (activeSection) {
      case 'analytics':
        return {
          heading: 'Analytics & Feedback',
          body: 'Review exact-second listening telemetry and 4-phase SLA tags. Use the multi-select Feedback Tone & Strategy Toolkit to shape honest, evidence-gated feedback before releasing it.',
        };
      case 'assignments':
        return {
          heading: 'Assignments Overview',
          body: 'Track published Intensive and Extensive lessons, edit recipients, or jump straight into pending learner submissions for review.',
        };
      default:
        return {
          heading: 'Co-Design Studio',
          body: 'Toggle Intensive (≤8 min) or Extensive (>8 min). Paste any YouTube link for an auto-drafted companion overview, open Full Book Chapters in Public Archive, or calibrate notes to A1–C2.',
        };
    }
  }, [role, activeSection]);

  if (hidden) {
    return (
      <button
        type="button"
        onClick={() => setHidden(false)}
        aria-label="Show ListenLab Agent Companion"
        className="fixed bottom-14 right-4 z-40 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#244372] text-white text-xs font-medium shadow-lg hover:bg-[#1B3459] cursor-pointer"
      >
        <Sparkles aria-hidden="true" className="w-3.5 h-3.5" />
        Agent Companion
      </button>
    );
  }

  return (
    <div className="fixed bottom-12 right-3 z-40 flex flex-col items-end gap-2 max-w-[290px]">
      {open && (
        <div
          role="dialog"
          aria-label="ListenLab Agent Companion"
          className="w-[320px] sm:w-[340px] bg-white border border-[#C8D6EC] rounded-2xl shadow-2xl overflow-hidden text-[#141923]"
        >
          {/* Header */}
          <div className="px-4 py-3 bg-[#EDF2F8] border-b border-[#C8D6EC] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#141923] flex items-center gap-1.5">
                <Sparkles aria-hidden="true" className="w-3.5 h-3.5 text-[#244372]" />
                Labby · Studio Agent
              </p>
              <p className="text-[10px] font-mono text-[#244372] truncate">
                {status.agent} · {status.state}
              </p>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Minimize companion"
                className="p-1 rounded hover:bg-white/70 text-[#525B6B] cursor-pointer"
              >
                <Minus aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setHidden(true);
                }}
                aria-label="Close companion"
                className="p-1 rounded hover:bg-white/70 text-[#525B6B] cursor-pointer"
              >
                <X aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Tabs */}
          <div className="grid grid-cols-2 p-1 bg-[#F6F7F9] border-b border-[#E3E6EC]">
            <button
              type="button"
              onClick={() => setActiveTab('guide')}
              className={`py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                activeTab === 'guide'
                  ? 'bg-white text-[#244372] shadow-sm'
                  : 'text-[#525B6B] hover:text-[#141923]'
              }`}
            >
              Guide Me
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('suggestions')}
              className={`py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                activeTab === 'suggestions'
                  ? 'bg-white text-[#244372] shadow-sm'
                  : 'text-[#525B6B] hover:text-[#141923]'
              }`}
            >
              Smart Suggestions{suggestions.length > 0 ? ` (${suggestions.length})` : ''}
            </button>
          </div>

          {/* Content */}
          <div className="p-4 max-h-72 overflow-y-auto space-y-3 text-xs">
            {activeTab === 'guide' ? (
              <>
                <div className="space-y-1">
                  <p className="font-semibold text-[#141923] flex items-center gap-1.5">
                    <Compass aria-hidden="true" className="w-3.5 h-3.5 text-[#244372]" />
                    {guideCopy.heading}
                  </p>
                  <p className="text-[#525B6B] leading-relaxed">{guideCopy.body}</p>
                </div>

                {role === 'teacher' && onJumpTo && (
                  <div className="space-y-1.5 pt-1">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#525B6B]">
                      Quick Jump
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { id: 'codesign', label: 'Step 1 & 2 · Studio' },
                          { id: 'assignments', label: 'Assignments' },
                          { id: 'analytics', label: 'Analytics & Feedback' },
                        ] as const
                      ).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            onJumpTo(item.id);
                            setOpen(false);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EDF2F8] hover:bg-[#DCE6F5] text-[#244372] font-medium text-[11px] cursor-pointer"
                        >
                          {item.label}
                          <ArrowRight aria-hidden="true" className="w-3 h-3" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : role !== 'teacher' ? (
              <p className="text-[#525B6B] leading-relaxed">
                Smart cohort suggestions appear in Teacher Mode. Inside your lessons, click{' '}
                <strong>Diagnose &amp; Adapt</strong> for personalized practice cues.
              </p>
            ) : suggestions.length === 0 ? (
              <p className="text-[#525B6B] leading-relaxed">
                No urgent cohort patterns detected yet. As students complete tasks, I will surface
                targeted remediation ideas here automatically.
              </p>
            ) : (
              suggestions.map((sug) => {
                const phase = getSlaPhaseMeta(sug.tag);
                return (
                  <div
                    key={sug.id}
                    className="p-3 rounded-xl bg-[#F6F7F9] border border-[#E3E6EC] space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold text-[#141923] leading-snug">{sug.title}</p>
                      <span
                        className={`shrink-0 px-1.5 py-0.5 rounded border text-[9px] font-semibold ${phase.badgeClass}`}
                      >
                        {phase.shortLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#525B6B] leading-relaxed">{sug.summary}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {onDraftLessonForGap && (
                        <button
                          type="button"
                          onClick={() => {
                            onDraftLessonForGap(sug.tag, sug.student);
                            setOpen(false);
                          }}
                          className="px-2.5 py-1 rounded-md bg-white border border-[#CBD1DC] text-[11px] font-medium text-[#244372] hover:bg-[#EDF2F8] cursor-pointer"
                        >
                          Draft Lesson
                        </button>
                      )}
                      {sug.student && onAssignRemediation && (
                        <button
                          type="button"
                          onClick={() => {
                            onAssignRemediation(sug.student!, sug.tag);
                            setOpen(false);
                          }}
                          className="px-2.5 py-1 rounded-md bg-[#244372] text-[11px] font-medium text-white hover:bg-[#1B3459] cursor-pointer"
                        >
                          Assign Remediation
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Floating Mascot Trigger with Live Belly Monitor */}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={open ? 'Collapse Agent Companion' : 'Open Agent Companion'}
        className="group flex items-center gap-2 pl-2 pr-3 py-1 rounded-full bg-white/95 backdrop-blur border border-[#C8D6EC] shadow-lg hover:shadow-xl transition-all cursor-pointer"
      >
        <div className="animate-[bounce_4s_ease-in-out_infinite]">
          <RobotOwlMascot tone={status.tone} />
        </div>
        <div className="text-left max-w-[148px]">
          <p className="text-[10px] font-semibold text-[#244372] leading-tight truncate">
            {status.agent}
          </p>
          <p className="text-[9px] font-mono text-[#525B6B] leading-tight truncate">
            {status.state}
          </p>
        </div>
      </button>
    </div>
  );
}
