import { ArrowRight, BookOpen, CheckCircle2, Headphones, ShieldCheck } from 'lucide-react';
import { STUDIO_MEDIA } from '../data/seedData';

interface LandingViewProps {
  isSignedIn: boolean;
  userEmail?: string | null;
  userRole?: 'teacher' | 'student' | null;
  onEnterTeacher: () => void;
  onEnterStudent: () => void;
  onGoogleSignIn: () => void;
  onSignOut?: () => void;
  authError?: string | null;
}

export function LandingView({
  isSignedIn,
  userEmail,
  userRole,
  onEnterTeacher,
  onEnterStudent,
  onGoogleSignIn,
  onSignOut,
  authError,
}: LandingViewProps) {
  const isStudentAccount = isSignedIn && userRole === 'student';

  return (
    <main className="bg-[#F6F7F9]">
      {/* Hero 2-column split with matched height */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-16 lg:pt-20 lg:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-medium text-[#525B6B] tracking-wide mb-4">
              TESOL Listening Studio · Intensive &amp; Extensive Audio
            </p>
            <h1 className="font-display text-4xl sm:text-5xl lg:text-[3.5rem] font-semibold leading-[1.08] tracking-tight text-[#141923] mb-6">
              Human-guided listening lessons,{' '}
              <span className="whitespace-nowrap">co&#8209;designed</span> in minutes.
            </h1>
            <p className="text-base sm:text-lg text-[#525B6B] leading-relaxed max-w-[54ch] mb-8">
              Pair public-domain audiobooks with CEFR-leveled pre-listening warm-ups, tailored
              post-listening tasks, and constructive feedback that stays private until you
              approve it.
            </p>

            <div className="flex flex-wrap items-center gap-3 mb-5">
              {isStudentAccount ? (
                <>
                  <button
                    type="button"
                    onClick={onEnterStudent}
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Open My Tasks
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                  {onSignOut && (
                    <button
                      type="button"
                      onClick={onSignOut}
                      className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-[#141923] bg-white border border-[#CBD1DC] rounded-lg hover:bg-[#F0F2F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Sign out to switch account
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onEnterTeacher}
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Open Teacher Studio
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={onEnterStudent}
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-[#141923] bg-white border border-[#CBD1DC] rounded-lg hover:bg-[#F0F2F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Open Student Portal
                  </button>
                </>
              )}
            </div>

            {isSignedIn ? (
              <p className="text-xs text-[#525B6B]">
                Signed in as <span className="font-medium text-[#141923]">{userEmail}</span>
                {userRole ? ` (${userRole === 'teacher' ? 'Teacher' : 'Student'})` : ''} · Cloud classroom sync active
              </p>
            ) : (
              <div className="flex items-center gap-3 text-xs text-[#525B6B]">
                <button
                  type="button"
                  onClick={onGoogleSignIn}
                  className="font-medium text-[#244372] underline underline-offset-4 hover:text-[#1B3459] cursor-pointer"
                >
                  Sign in with Google for cloud sync
                </button>
                <span aria-hidden="true">·</span>
                <span>Preview workspaces run immediately with sample lessons</span>
              </div>
            )}

            {authError && (
              <p className="mt-4 text-sm text-[#B42318] bg-[#FDF0EE] border border-[#F5C6C2] rounded-lg px-4 py-2.5">
                {authError}
              </p>
            )}
          </div>

          <div className="lg:col-span-6">
            <div className="relative h-72 sm:h-96 lg:h-full min-h-[340px] rounded-xl overflow-hidden bg-[#E3E6EC] border border-[#E3E6EC]">
              <img
                src={STUDIO_MEDIA.heroDesk}
                alt="Sunlit TESOL listening studio desk with studio headphones, open classic book, and notebook"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Hairline workflow overview */}
      <section id="how-it-works" className="border-t border-[#E3E6EC] bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
          <div className="max-w-2xl mb-12">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#141923] mb-3">
              A three-stage workflow built for language pedagogy
            </h2>
            <p className="text-sm sm:text-base text-[#525B6B] leading-relaxed">
              Every lesson keeps the instructor in command of strategy, task selection, and learner feedback.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-10">
            <div className="pt-5 border-t border-[#E3E6EC]">
              <p className="font-mono text-xs text-[#525B6B] mb-2 tabular-nums">01. Material &amp; Pre-Listening</p>
              <h3 className="font-display text-xl font-semibold text-[#141923] mb-2">
                Curate CEFR-leveled audio
              </h3>
              <p className="text-sm text-[#525B6B] leading-relaxed">
                Pull public-domain works from LibriVox or paste any text and audio URL. Approve or edit the warm-up strategy before a single question is drafted.
              </p>
            </div>
            <div className="pt-5 border-t border-[#E3E6EC]">
              <p className="font-mono text-xs text-[#525B6B] mb-2 tabular-nums">02. Guided Listening Room</p>
              <h3 className="font-display text-xl font-semibold text-[#141923] mb-2">
                Support replay and pacing
              </h3>
              <p className="text-sm text-[#525B6B] leading-relaxed">
                Learners move through pre-listening tips, adjustable 0.8x–1.2x audio playback with a replay counter, and targeted comprehension or reflection tasks.
              </p>
            </div>
            <div className="pt-5 border-t border-[#E3E6EC]">
              <p className="font-mono text-xs text-[#525B6B] mb-2 tabular-nums">03. Approval Gate &amp; Next Step</p>
              <h3 className="font-display text-xl font-semibold text-[#141923] mb-2">
                Review before release
              </h3>
              <p className="text-sm text-[#525B6B] leading-relaxed">
                Gemini drafts constructive notes and suggests an adaptive follow-up story. Nothing reaches the student dashboard until the teacher approves it.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Intensive vs Extensive showcase */}
      <section id="listening-modes" className="border-t border-[#E3E6EC] bg-[#F6F7F9]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-stretch">
            <article className="bg-white border border-[#E3E6EC] rounded-xl overflow-hidden flex flex-col">
              <div className="h-56 overflow-hidden bg-[#E3E6EC]">
                <img
                  src={STUDIO_MEDIA.intensiveCover}
                  alt="Studio microphone and paper prompt cards representing intensive close listening"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-7 flex-1 flex flex-col">
                <div className="flex items-center gap-2 text-xs text-[#525B6B] mb-2">
                  <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Intensive Listening</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">2–4 min excerpts</span>
                </div>
                <h3 className="font-display text-2xl font-semibold text-[#141923] mb-2">
                  Precision decoding and close analysis
                </h3>
                <p className="text-sm text-[#525B6B] leading-relaxed">
                  Short, tightly scoped literary excerpts paired with multiple-choice checks, short answers, cloze exercises, and gist summaries to train accurate detail recognition.
                </p>
              </div>
            </article>

            <article className="bg-white border border-[#E3E6EC] rounded-xl overflow-hidden flex flex-col">
              <div className="h-56 overflow-hidden bg-[#E3E6EC]">
                <img
                  src={STUDIO_MEDIA.extensiveCover}
                  alt="Stack of cloth-bound public domain books beside headphones representing extensive listening"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="p-7 flex-1 flex flex-col">
                <div className="flex items-center gap-2 text-xs text-[#525B6B] mb-2">
                  <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Extensive Listening</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">12–25+ min chapters</span>
                </div>
                <h3 className="font-display text-2xl font-semibold text-[#141923] mb-2">
                  Fluency, stamina, and reflective logs
                </h3>
                <p className="text-sm text-[#525B6B] leading-relaxed">
                  Longer chapters from public-domain classics designed for uninterrupted comprehension, tracked listening minutes, main-idea synthesis, and personal reflection journals.
                </p>
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* Approval Gate band */}
      <section id="approval-gate" className="border-t border-[#E3E6EC] bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7">
              <div className="flex items-center gap-2 text-xs text-[#0F766E] font-medium mb-3">
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>Teacher-validated feedback gate</span>
              </div>
              <h2 className="font-display text-3xl font-semibold text-[#141923] mb-4">
                Students never receive unreviewed AI feedback
              </h2>
              <p className="text-sm sm:text-base text-[#525B6B] leading-relaxed max-w-[60ch]">
                Drafted notes sit in a private instructor queue alongside each learner’s answers,
                replay count, and listening speed. Edit a sentence or approve directly—only then
                does the card transition to Feedback Ready on the student’s screen.
              </p>
            </div>
            <div className="lg:col-span-5">
              <div className="flex items-center gap-4 p-6 bg-[#F6F7F9] border border-[#E3E6EC] rounded-xl">
                <img
                  src={STUDIO_MEDIA.teacherAvatar}
                  alt="TESOL instructor portrait"
                  referrerPolicy="no-referrer"
                  className="w-16 h-16 rounded-full object-cover shrink-0 border border-[#CBD1DC]"
                />
                <div>
                  <p className="text-sm font-semibold text-[#141923] mb-1">
                    “Do you agree with this feedback?”
                  </p>
                  <div className="flex items-center gap-2 text-xs text-[#525B6B]">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#0F766E]" aria-hidden="true" />
                    <span>Approve &amp; Send</span>
                    <span aria-hidden="true">·</span>
                    <span>Edit Feedback</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <footer className="border-t border-[#E3E6EC] bg-[#F6F7F9]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#525B6B]">
          <span className="font-medium text-[#141923]">Agentic Listening Studio</span>
          <span>Public-domain audio via LibriVox · Powered by Gemini</span>
        </div>
      </footer>
    </main>
  );
}
