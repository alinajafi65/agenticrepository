import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  LogIn,
  Mail,
} from 'lucide-react';
import { CEFR_LEVELS, type CefrLevel, type UserProfile } from '../types';
import { isValidEmail } from '../utils/studioLogic';

interface StudentLoginViewProps {
  availableStudents: UserProfile[];
  onGoogleSignIn: () => Promise<void> | void;
  onEmailSignIn: (email: string, password: string) => Promise<void>;
  onEmailSignUp: (params: {
    email: string;
    password: string;
    displayName: string;
    cefrLevel: CefrLevel;
  }) => Promise<void>;
  onResetPassword: (email: string) => Promise<void>;
  onPreviewStudentLogin: (student: UserProfile) => void;
  onBackHome: () => void;
  authError?: string | null;
  teacherEmail?: string | null;
  onSignOutTeacher?: () => Promise<void> | void;
}

const FIREBASE_AUTH_PROVIDERS_URL =
  'https://console.firebase.google.com/project/rock-dominion-t4cnq/authentication/providers';

function formatAuthError(err: unknown): { message: string; showConsoleHint?: boolean } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('auth/operation-not-allowed')) {
    return {
      message:
        'Email/Password sign-in is not turned on yet for this Firebase project. Enable "Email/Password" in Firebase Console → Authentication → Sign-in method, then try again.',
      showConsoleHint: true,
    };
  }
  if (raw.includes('auth/email-already-in-use')) {
    return {
      message: 'An account with this email already exists. Switch to Sign In to log in.',
    };
  }
  if (
    raw.includes('auth/invalid-credential') ||
    raw.includes('auth/wrong-password') ||
    raw.includes('auth/user-not-found')
  ) {
    return {
      message: 'Incorrect email or password. Double-check your details or switch to Create Account.',
    };
  }
  if (raw.includes('auth/weak-password')) {
    return { message: 'Password must be at least 6 characters long.' };
  }
  if (raw.includes('auth/invalid-email')) {
    return { message: 'Please enter a valid email address.' };
  }
  if (raw.includes('auth/too-many-requests')) {
    return { message: 'Too many attempts. Please wait a moment and try again.' };
  }
  return { message: raw || 'Unable to complete sign-in. Please try again.' };
}

export function StudentLoginView({
  availableStudents,
  onGoogleSignIn,
  onEmailSignIn,
  onEmailSignUp,
  onResetPassword,
  onPreviewStudentLogin,
  onBackHome,
  authError,
  teacherEmail,
  onSignOutTeacher,
}: StudentLoginViewProps) {
  const [authTab, setAuthTab] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [cefrLevel, setCefrLevel] = useState<CefrLevel>('B1');
  const [showPassword, setShowPassword] = useState(false);

  const [busyEmail, setBusyEmail] = useState(false);
  const [busyGoogle, setBusyGoogle] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [showConsoleLink, setShowConsoleLink] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const enrolledStudents = availableStudents.filter((u) => u.role === 'student');

  async function handleGoogleClick() {
    setLocalError(null);
    setShowConsoleLink(false);
    setNotice(null);
    setBusyGoogle(true);
    try {
      await onGoogleSignIn();
    } finally {
      setBusyGoogle(false);
    }
  }

  async function handleEmailSubmit(e: FormEvent) {
    e.preventDefault();
    setLocalError(null);
    setShowConsoleLink(false);
    setNotice(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!isValidEmail(trimmedEmail)) {
      setLocalError('Please enter a valid email address (for example, name@proton.me).');
      return;
    }
    if (password.length < 6) {
      setLocalError('Password must be at least 6 characters.');
      return;
    }

    setBusyEmail(true);
    try {
      if (authTab === 'signin') {
        await onEmailSignIn(trimmedEmail, password);
      } else {
        const cleanName = displayName.trim() || trimmedEmail.split('@')[0] || 'Student';
        await onEmailSignUp({
          email: trimmedEmail,
          password,
          displayName: cleanName.slice(0, 80),
          cefrLevel,
        });
      }
    } catch (err) {
      const formatted = formatAuthError(err);
      setLocalError(formatted.message);
      setShowConsoleLink(Boolean(formatted.showConsoleHint));
    } finally {
      setBusyEmail(false);
    }
  }

  async function handleForgotPassword() {
    setLocalError(null);
    setShowConsoleLink(false);
    setNotice(null);
    const trimmedEmail = email.trim().toLowerCase();
    if (!isValidEmail(trimmedEmail)) {
      setLocalError('Enter your email address above first, then click Forgot password.');
      return;
    }
    setBusyEmail(true);
    try {
      await onResetPassword(trimmedEmail);
      setNotice(`Password reset link sent to ${trimmedEmail}. Check your inbox.`);
    } catch (err) {
      const formatted = formatAuthError(err);
      setLocalError(formatted.message);
      setShowConsoleLink(Boolean(formatted.showConsoleHint));
    } finally {
      setBusyEmail(false);
    }
  }

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14">
      <div className="max-w-xl mx-auto space-y-6">
        <button
          type="button"
          onClick={onBackHome}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#525B6B] hover:text-[#141923] cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to Home
        </button>

        <section className="bg-white border border-[#E3E6EC] rounded-xl p-7 sm:p-9 space-y-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-[#244372]">
              <GraduationCap className="w-4 h-4" aria-hidden="true" />
              <span>Student Portal · Sign In</span>
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-semibold text-[#141923] leading-tight">
              Access your listening tasks
            </h1>
            <p className="text-sm text-[#525B6B] leading-relaxed">
              Sign in or create a student account with any email address (Gmail, Proton, Outlook, or
              school email), or continue with Google.
            </p>
          </div>

          {teacherEmail && (
            <div className="p-4 rounded-lg bg-[#EDF2F8] border border-[#D3DEEE] text-sm text-[#1E3557] space-y-2.5">
              <p className="leading-relaxed">
                Currently signed in as Teacher{' '}
                <span className="font-mono text-xs">{teacherEmail}</span>. Sign out first to sign in
                or create an account with a student email, or preview a student below.
              </p>
              {onSignOutTeacher && (
                <button
                  type="button"
                  onClick={onSignOutTeacher}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#1E3557] bg-white border border-[#B8C7DE] rounded-lg hover:bg-[#F6F7F9] transition-colors cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                  Sign out to use Student Login
                </button>
              )}
            </div>
          )}

          {(authError || localError) && (
            <div
              role="alert"
              className="flex flex-col gap-2 p-3.5 rounded-lg bg-[#FDF0EE] border border-[#F5C6C2] text-sm text-[#B42318]"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{localError || authError}</span>
              </div>
              {showConsoleLink && (
                <a
                  href={FIREBASE_AUTH_PROVIDERS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-6 text-xs font-medium underline underline-offset-4 hover:text-[#7A1B12]"
                >
                  Open Firebase Authentication Sign-in Providers
                </a>
              )}
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="flex items-start gap-2.5 p-3.5 rounded-lg bg-[#EAF5F3] border border-[#B7E1DA] text-sm text-[#0F766E]"
            >
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{notice}</span>
            </div>
          )}

          {/* Email & Password real account form */}
          {!teacherEmail && (
            <>
              <div className="space-y-4">
                <div
                  role="tablist"
                  aria-label="Student email authentication mode"
                  className="grid grid-cols-2 p-1 rounded-lg bg-[#F0F2F5]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authTab === 'signin'}
                    onClick={() => {
                      setAuthTab('signin');
                      setLocalError(null);
                      setShowConsoleLink(false);
                      setNotice(null);
                    }}
                    className={`py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      authTab === 'signin'
                        ? 'bg-white text-[#141923] shadow-sm'
                        : 'text-[#525B6B] hover:text-[#141923]'
                    }`}
                  >
                    Sign In with Email
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authTab === 'signup'}
                    onClick={() => {
                      setAuthTab('signup');
                      setLocalError(null);
                      setShowConsoleLink(false);
                      setNotice(null);
                    }}
                    className={`py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      authTab === 'signup'
                        ? 'bg-white text-[#141923] shadow-sm'
                        : 'text-[#525B6B] hover:text-[#141923]'
                    }`}
                  >
                    Create Student Account
                  </button>
                </div>

                <form onSubmit={handleEmailSubmit} className="space-y-3.5">
                  {authTab === 'signup' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label
                          htmlFor="student-signup-name"
                          className="block text-xs font-medium text-[#525B6B] mb-1.5"
                        >
                          Full Name
                        </label>
                        <input
                          id="student-signup-name"
                          type="text"
                          value={displayName}
                          onChange={(e) => setDisplayName(e.target.value)}
                          placeholder="e.g., Alex Rivera"
                          autoComplete="name"
                          className="w-full h-11 px-3.5 rounded-lg border border-[#CBD1DC] bg-white text-sm text-[#141923] focus:outline-none focus:border-[#244372]"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="student-signup-cefr"
                          className="block text-xs font-medium text-[#525B6B] mb-1.5"
                        >
                          CEFR Level
                        </label>
                        <select
                          id="student-signup-cefr"
                          value={cefrLevel}
                          onChange={(e) => setCefrLevel(e.target.value as CefrLevel)}
                          className="w-full h-11 px-3 rounded-lg border border-[#CBD1DC] bg-white text-sm text-[#141923] focus:outline-none focus:border-[#244372]"
                        >
                          {CEFR_LEVELS.map((lvl) => (
                            <option key={lvl} value={lvl}>
                              {lvl}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="student-email-input"
                      className="block text-xs font-medium text-[#525B6B] mb-1.5"
                    >
                      Email Address
                    </label>
                    <input
                      id="student-email-input"
                      type="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (localError) setLocalError(null);
                      }}
                      placeholder="you@school.edu or name@proton.me"
                      autoComplete="email"
                      required
                      className="w-full h-11 px-3.5 rounded-lg border border-[#CBD1DC] bg-white text-sm text-[#141923] focus:outline-none focus:border-[#244372]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="student-password-input"
                        className="block text-xs font-medium text-[#525B6B]"
                      >
                        Password
                      </label>
                      {authTab === 'signin' && (
                        <button
                          type="button"
                          onClick={handleForgotPassword}
                          disabled={busyEmail}
                          className="text-xs font-medium text-[#244372] hover:underline underline-offset-4 cursor-pointer disabled:opacity-60"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id="student-password-input"
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (localError) setLocalError(null);
                        }}
                        placeholder={authTab === 'signup' ? 'At least 6 characters' : 'Enter your password'}
                        autoComplete={authTab === 'signup' ? 'new-password' : 'current-password'}
                        required
                        className="w-full h-11 pl-3.5 pr-10 rounded-lg border border-[#CBD1DC] bg-white text-sm text-[#141923] focus:outline-none focus:border-[#244372]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#525B6B] hover:text-[#141923] cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Eye className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busyEmail}
                    className="w-full inline-flex items-center justify-center gap-2 h-11 px-5 text-sm font-medium text-white bg-[#244372] rounded-lg hover:bg-[#1B3459] transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    <Mail className="w-4 h-4" aria-hidden="true" />
                    {busyEmail
                      ? authTab === 'signin'
                        ? 'Signing in…'
                        : 'Creating account…'
                      : authTab === 'signin'
                        ? 'Sign In with Email'
                        : 'Create Account & Send Verification'}
                    {!busyEmail && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
                  </button>
                </form>
              </div>

              <div className="relative flex items-center py-1">
                <div className="flex-1 border-t border-[#E3E6EC]" />
                <span className="px-3 text-xs text-[#525B6B] whitespace-nowrap">or</span>
                <div className="flex-1 border-t border-[#E3E6EC]" />
              </div>

              <button
                type="button"
                onClick={handleGoogleClick}
                disabled={busyGoogle}
                className="w-full inline-flex items-center justify-center gap-2.5 h-11 px-5 text-sm font-medium text-[#141923] bg-white border border-[#CBD1DC] rounded-lg hover:bg-[#F0F2F5] transition-colors disabled:opacity-60 cursor-pointer"
              >
                <LogIn className="w-4 h-4" aria-hidden="true" />
                {busyGoogle ? 'Opening Google Sign-In…' : 'Continue with Google'}
              </button>
            </>
          )}

          {/* Enrolled preview student quick reference */}
          {enrolledStudents.length > 0 && (
            <div className="pt-5 border-t border-[#E3E6EC] space-y-2.5">
              <p className="text-xs font-medium text-[#525B6B]">
                {teacherEmail
                  ? 'Preview an enrolled student dashboard'
                  : 'Or preview a sample student profile (no account needed)'}
              </p>
              <div className="divide-y divide-[#E3E6EC] border border-[#E3E6EC] rounded-lg overflow-hidden">
                {enrolledStudents.map((stu) => (
                  <button
                    key={stu.uid}
                    type="button"
                    onClick={() => onPreviewStudentLogin(stu)}
                    className="w-full px-4 py-2.5 bg-white hover:bg-[#F6F7F9] transition-colors flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#141923] truncate">
                        {stu.displayName}
                      </p>
                      <p className="text-xs font-mono text-[#525B6B] truncate">
                        {stu.email ? `${stu.email} · ` : ''}
                        {stu.uid}
                      </p>
                    </div>
                    <span className="font-mono text-xs text-[#525B6B] shrink-0">
                      {stu.cefrLevel}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
