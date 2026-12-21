import { LogOut } from 'lucide-react';
import { getAuth, signOut } from 'firebase/auth';
import type { UserRole } from '../types';

export type TeacherTab = 'codesign' | 'assignments' | 'analytics' | 'feedback';
export type StudentTab = 'tasks' | 'progress';

interface TopBarProps {
  mode: 'landing' | UserRole;
  teacherTab: TeacherTab;
  studentTab: StudentTab;
  pendingReviewCount: number;
  isSignedIn: boolean;
  onGoHome: () => void;
  onSelectTeacherTab: (tab: TeacherTab) => void;
  onSelectStudentTab: (tab: StudentTab) => void;
  onPrimaryAction: () => void;
  primaryActionLabel: string;
  hideNav?: boolean;
  onSignOut?: () => Promise<void> | void;
}

export function TopBar({
  mode,
  teacherTab,
  studentTab,
  pendingReviewCount,
  isSignedIn,
  onGoHome,
  onSelectTeacherTab,
  onSelectStudentTab,
  onPrimaryAction,
  primaryActionLabel,
  hideNav = false,
  onSignOut,
}: TopBarProps) {
  async function handleSignOut() {
    if (onSignOut) {
      await onSignOut();
      return;
    }
    try {
      await signOut(getAuth());
    } catch {
      // Ignore if Firebase Auth is not initialized in offline demo mode
    }
    onGoHome();
  }

  return (
    <header className="sticky top-0 z-30 bg-[#FFFFFF]/95 backdrop-blur border-b border-[#E3E6EC]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3 sm:gap-8">
        <button
          type="button"
          onClick={onGoHome}
          className="font-display text-base sm:text-xl font-semibold tracking-tight text-[#141923] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#244372]"
        >
          Agentic Listening Studio
        </button>

        {!hideNav && (
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#525B6B]">
            {mode === 'teacher' && (
              <>
                <button
                  type="button"
                  onClick={() => onSelectTeacherTab('codesign')}
                  className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                    teacherTab === 'codesign'
                      ? 'border-[#244372] text-[#141923]'
                      : 'border-transparent hover:text-[#141923]'
                  }`}
                >
                  Co-Design
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTeacherTab('assignments')}
                  className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                    teacherTab === 'assignments'
                      ? 'border-[#244372] text-[#141923]'
                      : 'border-transparent hover:text-[#141923]'
                  }`}
                >
                  Assignments
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTeacherTab('analytics')}
                  className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                    teacherTab === 'analytics'
                      ? 'border-[#244372] text-[#141923]'
                      : 'border-transparent hover:text-[#141923]'
                  }`}
                >
                  Analytics
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTeacherTab('feedback')}
                  className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                    teacherTab === 'feedback'
                      ? 'border-[#244372] text-[#141923]'
                      : 'border-transparent hover:text-[#141923]'
                  }`}
                >
                  Feedback Gate{pendingReviewCount > 0 ? ` (${pendingReviewCount})` : ''}
                </button>
              </>
            )}

            {mode === 'student' && (
              <>
                <button
                  type="button"
                  onClick={() => onSelectStudentTab('tasks')}
                  className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                    studentTab === 'tasks'
                      ? 'border-[#244372] text-[#141923]'
                      : 'border-transparent hover:text-[#141923]'
                  }`}
                >
                  My Tasks
                </button>
                <button
                  type="button"
                  onClick={() => onSelectStudentTab('progress')}
                  className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                    studentTab === 'progress'
                      ? 'border-[#244372] text-[#141923]'
                      : 'border-transparent hover:text-[#141923]'
                  }`}
                >
                  Feedback &amp; Progress
                </button>
              </>
            )}

            {mode === 'landing' && (
              <>
                <a href="#how-it-works" className="whitespace-nowrap shrink-0 hover:text-[#141923] transition-colors">
                  Workflow
                </a>
                <a href="#listening-modes" className="whitespace-nowrap shrink-0 hover:text-[#141923] transition-colors">
                  Listening Modes
                </a>
                <a href="#approval-gate" className="whitespace-nowrap shrink-0 hover:text-[#141923] transition-colors">
                  Feedback Gate
                </a>
              </>
            )}
          </nav>
        )}

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {isSignedIn && (
            <button
              type="button"
              onClick={handleSignOut}
              title="Sign out of current account"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 sm:px-3.5 sm:py-2 text-xs sm:text-sm font-medium text-[#141923] bg-white border border-[#CBD1DC] rounded-lg hover:bg-[#F0F2F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          )}

          <button
            type="button"
            onClick={onPrimaryAction}
            className="px-3 py-1.5 sm:px-4 sm:py-2 text-xs sm:text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#244372]"
          >
            <span className="hidden sm:inline">{primaryActionLabel}</span>
            <span className="sm:hidden">
              {primaryActionLabel.replace('Switch to ', '').replace('Open ', '')}
            </span>
          </button>
        </div>
      </div>

      {/* Compact mobile tab bar keeping total sticky height minimal */}
      {mode !== 'landing' && !hideNav && (
        <div className="md:hidden border-t border-[#E3E6EC] px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium text-[#525B6B]">
          {mode === 'teacher' ? (
            <>
              <button
                type="button"
                onClick={() => onSelectTeacherTab('codesign')}
                className={`whitespace-nowrap shrink-0 py-1 ${teacherTab === 'codesign' ? 'text-[#244372] font-semibold' : ''}`}
              >
                Co-Design
              </button>
              <button
                type="button"
                onClick={() => onSelectTeacherTab('assignments')}
                className={`whitespace-nowrap shrink-0 py-1 ${teacherTab === 'assignments' ? 'text-[#244372] font-semibold' : ''}`}
              >
                Assignments
              </button>
              <button
                type="button"
                onClick={() => onSelectTeacherTab('analytics')}
                className={`whitespace-nowrap shrink-0 py-1 ${teacherTab === 'analytics' ? 'text-[#244372] font-semibold' : ''}`}
              >
                Analytics
              </button>
              <button
                type="button"
                onClick={() => onSelectTeacherTab('feedback')}
                className={`whitespace-nowrap shrink-0 py-1 ${teacherTab === 'feedback' ? 'text-[#244372] font-semibold' : ''}`}
              >
                Feedback Gate{pendingReviewCount > 0 ? ` (${pendingReviewCount})` : ''}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onSelectStudentTab('tasks')}
                className={`whitespace-nowrap shrink-0 py-1 ${studentTab === 'tasks' ? 'text-[#244372] font-semibold' : ''}`}
              >
                My Tasks
              </button>
              <button
                type="button"
                onClick={() => onSelectStudentTab('progress')}
                className={`whitespace-nowrap shrink-0 py-1 ${studentTab === 'progress' ? 'text-[#244372] font-semibold' : ''}`}
              >
                Progress &amp; Feedback
              </button>
            </>
          )}
        </div>
      )}
    </header>
  );
}