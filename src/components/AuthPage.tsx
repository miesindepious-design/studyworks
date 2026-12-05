/**
 * AuthPage — handles Sign In, Sign Up, and Forgot Password.
 * Shown when there is no active session.
 */

import { useState, useEffect } from 'react';
import { signIn, signUp, forgotPassword, resetPassword, signInWithGoogle } from '../api/auth';
import { requestWelcomeTour } from '../lib/welcomeTour';
import type { AuthUser } from '../api/auth';
import { saveStudentProfile } from '../api/ai';
import {
  PRIMARY_CLASSES,
  SECONDARY_CLASSES,
  UNIVERSITY_YEARS,
  UNIVERSITY_DEPARTMENTS,
  type SchoolStage,
} from '../config/studentProfile';

import { IconBulb, IconCap, IconCheck, IconClose, IconEye, IconEyeOff, IconGift, IconLink, IconLock, IconNotes, IconVideo } from '../components/icons';
type AuthMode = 'signin' | 'signup' | 'forgot' | 'reset';

function passwordStrength(pw: string): { score: number; label: string; color: string } {
  if (!pw) return { score: 0, label: '', color: 'transparent' };
  let score = 0;
  if (pw.length >= 8)  score++;
  if (pw.length >= 12) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  if (score <= 1) return { score, label: 'Weak',       color: 'var(--danger)' };
  if (score <= 3) return { score, label: 'Fair',       color: 'var(--warning)' };
  if (score === 4) return { score, label: 'Good',       color: 'rgb(56 189 248)' };
  return { score, label: 'Strong', color: 'var(--success)' };
}

interface AuthPageProps {
  onAuth: (user: AuthUser) => void;
  /** Why the desktop sign-in handoff failed, shown on this screen. */
  desktopAuthError?: string | null;
  /** Token from a password-reset email. Its presence opens the reset form. */
  resetToken?: string | null;
}

export default function AuthPage({ onAuth, desktopAuthError, resetToken }: AuthPageProps) {
  const [mode,  setMode]  = useState<AuthMode>(resetToken !== undefined ? 'reset' : 'signin');
  const isSignin = mode === 'signin';
  const isSignup = mode === 'signup';
  const isForgot = mode === 'forgot';
  const isReset = mode === 'reset';
  const [name,  setName]  = useState('');
  const [email, setEmail] = useState('');
  const [pass,  setPass]  = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  // Student credentials — collected at signup, drive the AI tutor's level.
  const [schoolStage, setSchoolStage] = useState<SchoolStage | ''>('');
  const [schoolClass, setSchoolClass] = useState('');
  const [universityYear, setUniversityYear] = useState('');
  const [department, setDepartment] = useState('');
  const [departmentOther, setDepartmentOther] = useState('');
  const [rememberMe, setRememberMe] = useState(() => {
    try { return localStorage.getItem('studyworks:rememberMe') === '1'; } catch { return false; }
  });
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error,   setError]   = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [showPass, setShowPass] = useState(false);
  const [fadeDir, setFadeDir] = useState<'in' | 'out'>('in');
  const strength = passwordStrength(pass);

  const reset = () => { setError(null); setSuccess(null); };

  // Persist remember me preference
  useEffect(() => {
    try { localStorage.setItem('studyworks:rememberMe', rememberMe ? '1' : '0'); } catch {}
  }, [rememberMe]);

  // Smooth fade between auth modes
  const switchMode = (newMode: AuthMode) => {
    setFadeDir('out');
    setTimeout(() => { setMode(newMode); setFadeDir('in'); reset(); }, 200);
  };

  // If Google OAuth failed, the server redirects back with ?authError=google.
  // Surface a friendly message and clean the URL so refreshes don't re-show it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('authError') === 'google') {
      setError('Google sign-in was cancelled or failed. Please try again.');
      params.delete('authError');
      const qs = params.toString();
      window.history.replaceState({}, '', window.location.pathname + (qs ? `?${qs}` : ''));
    }
  }, []);

  const handleGoogle = async () => {
    reset();
    setGoogleLoading(true);
    try {
      await signInWithGoogle();
      // In the desktop app, signInWithGoogle opens the browser and returns
      // immediately — the browser finishes the sign-in and then hands it to
      // the app through the /desktop-auth confirmation page.
      const isTauri = typeof window !== 'undefined' && '__TAURI__' in window;
      if (isTauri) {
        setSuccess('Your browser opened. Finish signing in with Google there — it will confirm you and open StudyWorks for you.');
        setGoogleLoading(false);
      }
      // Browser build: navigates away, so we never reach here.
    } catch (err: any) {
      setError(err.message || 'Google sign-in is not available right now.');
      setGoogleLoading(false);
    }
  };

  // Desktop-only: the browser hands the sign-in to the app through the
  // /desktop-auth confirmation page, which opens the app with a one-time
  // code. There is nothing for the user to do in this window — the app
  // signs itself in. This button just says so.
  const handleDesktopReturn = async () => {
    reset();
    setSuccess('The browser is doing the sign-in. StudyWorks will open and sign you in automatically — you can close this tab afterwards.');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    reset();
    setLoading(true);

    try {
      if (mode === 'reset') {
        if (!resetToken) {
          setError('This reset link is missing its token. Request a new password reset link.');
          setLoading(false); return;
        }
        if (pass.length < 8) {
          setError('Your new password must be at least 8 characters long.');
          setLoading(false); return;
        }
        if (pass !== confirmPass) {
          setError('Passwords do not match. Please re-type your new password.');
          setLoading(false); return;
        }
        await resetPassword(resetToken, pass);
        setPass(''); setConfirmPass('');
        setMode('signin');
        setSuccess('Password updated. Sign in with your new password.');
        // The token is single-use; do not leave it in the address bar.
        if (window.location.pathname === '/reset-password') {
          window.history.replaceState({}, '', '/');
        }
        return;
      }

      if (mode === 'signup') {
        if (pass !== confirmPass) {
          setError('Passwords do not match. Please re-type your password carefully.');
          setLoading(false); return;
        }
        const strength = passwordStrength(pass);
        if (strength.score <= 2) {
          setError(`Password is too ${strength.label.toLowerCase()}. Use at least 8 characters with a mix of uppercase, lowercase, and numbers.`);
          setLoading(false); return;
        }
        if (schoolStage === 'university') {
          if (!universityYear) {
            setError('Please select your university year so the AI can teach at your level.');
            setLoading(false); return;
          }
          if (!department || (department === 'Other' && !departmentOther.trim())) {
            setError('Please select your department (or choose "Other" and type it) so the AI can personalise your study materials.');
            setLoading(false); return;
          }
        }
        const session = await signUp(email, pass, name);
        // Persist the student credentials (best-effort — the account exists
        // either way, and the AI Tutor lets them change the level later).
        if (schoolStage) {
          const finalDepartment = schoolStage === 'university'
            ? (department === 'Other' ? departmentOther.trim() : department) || null
            : null;
          try {
            await saveStudentProfile({
              schoolStage,
              schoolClass: schoolStage === 'university' ? null : schoolClass || null,
              universityYear: schoolStage === 'university' ? (universityYear || null) : null,
              department: finalDepartment,
            });
          } catch (profileErr) {
            console.warn('[Auth] Student profile save failed (non-blocking):', profileErr);
          }
        }
        // A new account is shown the welcome tour — the request is written
        // here and picked up by the app when it mounts, so the tour still
        // appears if the app is closed and reopened straight after signing up.
        requestWelcomeTour();
        onAuth(session.user);

      } else if (mode === 'signin') {
        const session = await signIn(email, pass);
        onAuth(session.user);

      } else {
        if (!email) {
          setError('Please enter your email address to receive a reset link.');
          setLoading(false); return;
        }
        await forgotPassword(email);
        setSuccess('Check your email for a password reset link. It should arrive within a few minutes.');
      }
    } catch (err: any) {
      const msg = err.message || 'Something went wrong. Please try again.';
      if (msg.toLowerCase().includes('email') && msg.toLowerCase().includes('exist')) {
        setError('An account with this email already exists. Try signing in instead, or use a different email.');
      } else if (msg.toLowerCase().includes('invalid') && msg.toLowerCase().includes('credential')) {
        setError('Invalid email or password. Please double-check and try again.');
      } else if (msg.toLowerCase().includes('too many') || msg.toLowerCase().includes('rate')) {
        setError('Too many attempts. Please wait a moment and try again.');
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-shell">
      {/* ── Brand panel (desktop only; collapses on mobile) ── */}
      <aside className="auth-brand">
        <div className="auth-brand-top">
          <img src="/logo.svg" alt="" className="auth-brand-mark" />
          <span className="auth-brand-name">StudyWorks</span>
        </div>

        <div className="auth-brand-body">
          <h2 className="auth-brand-headline">
            Notes, cards and study groups<br />in one place.
          </h2>
          <p className="auth-brand-sub">
            Flashcards with spaced repetition, study rooms with voice chat,
            and Quill set to your class level.
          </p>

          <ul className="auth-brand-list">
            <li><span className="auth-brand-bullet"><IconNotes size={15} /></span> Rich notes with AI summaries &amp; PDF attachments</li>
            <li><span className="auth-brand-bullet"><IconBulb size={15} /></span> Flashcards with spaced repetition (SM-2)</li>
            <li><span className="auth-brand-bullet"><IconCap size={15} /></span> Quill pitched to your exact class or year</li>
            <li><span className="auth-brand-bullet"><IconVideo size={15} /></span> Study rooms with free peer-to-peer voice chat</li>
          </ul>

          <div className="auth-brand-trial">
            <span className="auth-brand-name"><IconGift size={15} /></span>
            <div>
              <p className="auth-brand-trial-title">Free 7-day Pro trial</p>
              <p className="auth-brand-trial-sub">Every new account. No credit card required.</p>
            </div>
          </div>
        </div>

        <p className="auth-brand-foot">© {new Date().getFullYear()} StudyWorks</p>
      </aside>

      {/* ── Form column ── */}
      <main className="auth-main">
        <div className="auth-form-col">

        {/* Compact logo — mobile only (brand panel is hidden) */}
        <div className="auth-mobile-logo">
          <img src="/logo.svg" alt="StudyWorks" style={{ width: 44, height: 44, marginBottom: '0.5rem' }} />
          <h1 style={{
            fontSize: '1.5rem', fontWeight: 900,
            background: 'linear-gradient(135deg, var(--accent), var(--accent-2))',
            WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
            backgroundClip: 'text',
          }}>StudyWorks</h1>
          <p className="text-muted text-sm" style={{ marginTop: '0.25rem' }}>
            {mode === 'signin'  && 'Sign in to your account'}
            {mode === 'signup'  && 'Create your free account'}
            {mode === 'forgot'  && 'Reset your password'}
            {mode === 'reset'   && 'Choose a new password'}
          </p>
        </div>

        {/* Card */}
        <div className="card elevated" style={{
          padding: '2rem',
          animation: fadeDir === 'in' ? 'slideUp 0.3s ease both' : 'none',
          opacity: fadeDir === 'in' ? 1 : 0,
          transition: 'opacity 0.2s ease',
        }}>

          {/* Error / Success */}
          {desktopAuthError && (
            <div className="card" style={{ marginBottom: '1.25rem', background: 'var(--danger-soft)', border: '1px solid var(--danger)', display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
              <span style={{ flexShrink: 0 }}><IconLink size={15} /></span>
              <p className="text-sm" style={{ color: 'var(--danger)' }}>
                {desktopAuthError} — you can sign in again, or use the Google button and let
                the browser open the app for you.
              </p>
            </div>
          )}
          {error && (
            <div className="card" style={{ marginBottom: '1.25rem', background: 'var(--danger-soft)', border: '1px solid var(--danger)', display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
              <span style={{ flexShrink: 0 }}><IconClose size={15} /></span>
              <p className="text-sm" style={{ color: 'var(--danger)' }}>{error}</p>
            </div>
          )}
          {success && (
            <div className="card" style={{ marginBottom: '1.25rem', background: 'var(--success-soft)', border: '1px solid var(--success)', display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
              <span style={{ flexShrink: 0 }}><IconCheck size={15} /></span>
              <p className="text-sm" style={{ color: 'var(--success)' }}>{success}</p>
            </div>
          )}

          {/* Google sign-in — hidden on forgot-password screen */}
          {!isForgot && !isReset && (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleGoogle}
                disabled={googleLoading || loading}
                style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.625rem', marginBottom: '1.25rem' }}
              >
                {/* Google "G" logo */}
                <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
                </svg>
                {googleLoading ? 'Redirecting…' : 'Continue with Google'}
              </button>

              {/* Desktop app: show "I've signed in" button after browser opens */}
              {success && '__TAURI__' in window && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleDesktopReturn}
                  style={{ width: '100%', marginBottom: '0.75rem' }}
                >
                 <IconCheck size={15} /> Done in the browser
                </button>
              )}

              {/* Divider */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem' }}>
                <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
                <span className="text-xs text-muted">or</span>
                <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
              </div>
            </>
          )}

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {/* Name — signup only */}
            {mode === 'signup' && (
              <div className="form-group">
                <label className="form-label">Full name</label>
                <input
                  type="text" className="input" placeholder="Your name"
                  value={name} onChange={e => setName(e.target.value)} required
                  autoComplete="name"
                />
              </div>
            )}

            {/* Student credentials — signup only. The AI Tutor uses these to
                pitch every lesson at the student's exact class/year. */}
            {isSignup && (
              <>
                <div className="form-group">
                  <label className="form-label">Level of study</label>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    {(['primary', 'secondary', 'university'] as SchoolStage[]).map(stage => (
                      <button
                        key={stage}
                        type="button"
                        onClick={() => { setSchoolStage(stage); setSchoolClass(''); setUniversityYear(''); setDepartment(''); setDepartmentOther(''); }}
                        className="btn btn-sm"
                        style={{
                          flex: 1,
                          background: schoolStage === stage ? 'var(--accent)' : 'var(--surface-2)',
                          color: schoolStage === stage ? 'var(--accent-ink)' : 'var(--text-2)',
                          border: `1px solid ${schoolStage === stage ? 'var(--accent)' : 'var(--border)'}`,
                          fontWeight: 600,
                          textTransform: 'capitalize',
                        }}
                      >
                        {stage}
                      </button>
                    ))}
                  </div>
                </div>

                {(schoolStage === 'primary' || schoolStage === 'secondary') && (
                  <div className="form-group">
                    <label className="form-label">Which class are you in?</label>
                    <select
                      className="select"
                      value={schoolClass}
                      onChange={e => setSchoolClass(e.target.value)}
                    >
                      <option value="">Select your class…</option>
                      {(schoolStage === 'primary' ? PRIMARY_CLASSES : SECONDARY_CLASSES).map(cls => (
                        <option key={cls} value={cls}>{cls}</option>
                      ))}
                    </select>
                  </div>
                )}

                {schoolStage === 'university' && (
                  <>
                    <div className="form-group">
                      <label className="form-label">Which year?</label>
                      <select
                        className="select"
                        value={universityYear}
                        onChange={e => setUniversityYear(e.target.value)}
                      >
                        <option value="">Select your year…</option>
                        {UNIVERSITY_YEARS.map(y => (
                          <option key={y} value={y}>{y}</option>
                        ))}
                      </select>
                    </div>

                    <div className="form-group">
                      <label className="form-label">Your department</label>
                      <select
                        className="select"
                        value={department}
                        onChange={e => { setDepartment(e.target.value); if (e.target.value !== 'Other') setDepartmentOther(''); }}
                      >
                        <option value="">Select your department…</option>
                        {UNIVERSITY_DEPARTMENTS.map(d => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    </div>

                    {department === 'Other' && (
                      <div className="form-group">
                        <label className="form-label">Type your department</label>
                        <input
                          className="input"
                          type="text"
                          value={departmentOther}
                          onChange={e => setDepartmentOther(e.target.value)}
                          placeholder="e.g. Agricultural Engineering"
                          maxLength={80}
                        />
                      </div>
                    )}
                  </>
                )}
              </>
            )}

            {/* Email — a reset link proves who the student is already. */}
            {!isReset && (
              <div className="form-group">
                <label className="form-label">Email address</label>
                <input
                  type="email" className="input" placeholder="you@example.com"
                  value={email} onChange={e => setEmail(e.target.value)} required
                  autoComplete={mode === 'signup' ? 'email' : 'username'}
                />
              </div>
            )}

            {/* Password */}
            {!isForgot && (
              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label className="form-label">{isReset ? 'New password' : 'Password'}</label>
                  {isSignin && (
                    <button type="button" className="btn btn-ghost btn-xs" onClick={() => switchMode('forgot')} style={{ color: 'var(--accent)', padding: 0 }}>
                      Forgot password?
                    </button>
                  )}
                </div>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showPass ? 'text' : 'password'} className="input"
                    placeholder={isSignup || isReset ? 'Minimum 8 characters' : 'Your password'}
                    value={pass} onChange={e => setPass(e.target.value)} required
                    autoComplete={isSignup || isReset ? 'new-password' : 'current-password'}
                    minLength={isSignup || isReset ? 8 : undefined}
                    style={{ paddingRight: '2.75rem' }}
                  />
                  <button
                    type="button" onClick={() => setShowPass(v => !v)}
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                    className="pw-toggle"
                  >{showPass ? <IconEyeOff size={16} /> : <IconEye size={16} />}</button>
                </div>

                {/* Password strength indicator — signup only */}
                {isSignup && pass && (
                  <div style={{ marginTop: '0.5rem' }}>
                    <div style={{ display: 'flex', gap: '0.25rem', marginBottom: '0.25rem' }}>
                      {[1, 2, 3, 4, 5].map(i => (
                        <div key={i} style={{
                          flex: 1, height: '4px', borderRadius: 'var(--r-full)',
                          background: i <= strength.score ? strength.color : 'var(--surface-3)',
                          transition: 'background 0.3s ease',
                        }} />
                      ))}
                    </div>
                    {strength.label && (
                      <p className="text-xs" style={{ color: strength.color, fontWeight: 600 }}>
                        {strength.label}
                        {strength.score < 4 && ' — add uppercase, numbers, or symbols for a stronger password'}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Confirm password — signup and password reset */}
            {(isSignup || isReset) && (
              <div className="form-group">
                <label className="form-label">Confirm password</label>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showPass ? 'text' : 'password'} className="input" placeholder="Repeat your password"
                    value={confirmPass} onChange={e => setConfirmPass(e.target.value)} required
                    autoComplete="new-password"
                    style={{ paddingRight: '2.75rem' }}
                  />
                  <button
                    type="button" onClick={() => setShowPass(v => !v)}
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                    className="pw-toggle"
                  >{showPass ? <IconEyeOff size={16} /> : <IconEye size={16} />}</button>
                </div>
                {confirmPass && pass !== confirmPass && (
                  <p className="text-xs" style={{ color: 'var(--danger)', marginTop: '0.25rem' }}>Passwords do not match.</p>
                )}
                {confirmPass && pass === confirmPass && pass.length >= 8 && (
                  <p className="text-xs" style={{ color: 'var(--success)', marginTop: '0.25rem' }}>Passwords match</p>
                )}
              </div>
            )}

            {/* Remember me — signin only */}
            {isSignin && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => setRememberMe(v => !v)}
                  style={{
                    width: '18px', height: '18px', borderRadius: 'var(--radius-sm)',
                    border: `2px solid ${rememberMe ? 'var(--accent)' : 'var(--border-strong)'}`,
                    background: rememberMe ? 'var(--accent)' : 'transparent',
                    cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    flexShrink: 0, padding: 0,
                  }}
                  role="checkbox" aria-checked={rememberMe}
                >
                  {rememberMe && <span style={{ color: 'var(--accent-ink)', fontSize: '0.7rem', fontWeight: 700 }}><IconCheck size={14} /></span>}
                </button>
                <span className="text-sm" style={{ color: 'var(--text-2)' }}>Remember me on this device</span>
              </div>
            )}

            <button type="submit" className="btn btn-primary btn-lg" disabled={loading} style={{ width: '100%', marginTop: '0.25rem' }}>
              {loading
                ? 'Please wait…'
                : mode === 'signin' ? 'Sign In'
                : mode === 'signup' ? 'Create Account'
                : mode === 'reset' ? 'Update password'
                : 'Send Reset Link'}
            </button>
          </form>

          {/* Sign-in ⇄ Sign-up toggle */}
          {!isForgot && !isReset && (
            <p className="text-sm" style={{ textAlign: 'center', marginTop: '1.25rem', color: 'var(--text-2)' }}>
              {isSignin ? (
                <>Don't have an account?{' '}
                  <button type="button" className="btn btn-ghost btn-xs" onClick={() => switchMode('signup')} style={{ color: 'var(--accent)', padding: 0, fontWeight: 700 }}>
                    Create one
                  </button>
                </>
              ) : (
                <>Already have an account?{' '}
                  <button type="button" className="btn btn-ghost btn-xs" onClick={() => switchMode('signin')} style={{ color: 'var(--accent)', padding: 0, fontWeight: 700 }}>
                    Sign in
                  </button>
                </>
              )}
            </p>
          )}

          {/* Forgot or reset → back to sign in */}
          {(isForgot || isReset) && (
            <button className="btn btn-ghost btn-sm" onClick={() => switchMode('signin')} style={{ width: '100%', marginTop: '1rem', color: 'var(--text-2)' }}>
              ← Back to Sign In
            </button>
          )}

          {/* Social proof / trust indicators */}
          {!isForgot && !isReset && (
            <div className="card" style={{
              marginTop: '1.5rem', padding: '0.875rem 1rem',
              background: 'var(--surface-2)', border: '1px solid var(--border)',
              display: 'flex', alignItems: 'center', gap: '0.75rem',
            }}>
              <div style={{ flexShrink: 0, color: 'var(--accent)' }}><IconLock size={20} /></div>
              <div>
                <p className="text-xs" style={{ fontWeight: 600, color: 'var(--text-2)', marginBottom: '0.125rem' }}>
                  Trusted by students at 200+ universities
                </p>
                <p className="text-xs text-muted" style={{ lineHeight: 1.5 }}>
                  Encrypted in transit · Locally stored · We never share your data.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Free plan + trial note */}
        {mode === 'signup' && (
          <p className="text-xs text-muted" style={{ textAlign: 'center', marginTop: '1.25rem', lineHeight: 1.7 }}>
           <IconGift size={15} /> Every new account starts with a <strong style={{ color: 'var(--accent)' }}>free 7-day Pro trial</strong> — no credit card required. After that, the free plan includes 50 items and 20 AI summaries/month.
          </p>
        )}
        </div>
      </main>
    </div>
  );
}
