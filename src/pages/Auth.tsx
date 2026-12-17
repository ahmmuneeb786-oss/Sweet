import { useState, useEffect } from 'react';
import { Heart, Lock, User, Eye, EyeOff, AlertCircle, CheckCircle, Info } from 'lucide-react';
import { canOfferDownload, isIosBrowser } from '../lib/appRelease';
import { ACTIVATION_DAYS } from '../../supabase/functions/sweet-id/logic';
import { FloatingHearts } from '../components/FloatingHearts';
import { useAppIsSweet } from '../theme/sweetHearts';
import { supabase } from '../lib/supabase';
import { useNotify } from '../contexts/NotificationContext';
import { usePerformance } from '../contexts/PerformanceContext';
import { checkUsername as sweetCheckUsername, logIn as sweetLogIn, normalizeUsername, signUp as sweetSignUp, SweetIdError } from '../lib/sweetId/client';
import { loginDeviceFor } from '../lib/sweetId/device';
import { savedPendingLogin, startPendingLogin, thisDeviceKind, type PendingLogin } from '../lib/sweetId/candyMatch';
import { NewDeviceWaiting } from '../components/sweetId/NewDeviceWaiting';
import { RecoveryFlow } from '../components/sweetId/RecoveryFlow';
import { RecoveryWaiting } from '../components/sweetId/RecoveryWaiting';
import { CandyKeyInput } from '../components/sweetId/CandyKeyInput';
import { savedRecovery, type RecoveryState } from '../lib/sweetId/recovery';
import { biometricErrorCode } from '../lib/native/biometric';
import { wipe } from '../lib/crypto';

/** Human message for a Sweet ID failure. */
function sweetIdMessage(e: unknown): string {
  const bio = biometricErrorCode(e);
  if (bio === 'CANCELLED') return 'Fingerprint cancelled. Tap Sign In to try again.';
  if (bio === 'LOCKOUT' || bio === 'LOCKOUT_PERMANENT') return 'Too many fingerprint tries. Wait a moment and try again.';
  if (bio === 'KEY_INVALIDATED') return 'A fingerprint was added or removed on this phone, so its Sweet key was reset for safety. Approval from another device arrives in the next update.';
  if (e instanceof SweetIdError) {
    if (e.code === 'taken') return 'That username was just taken. Try another.';
    if (e.code === 'rate_limited') return 'Too many tries from this network. Please wait a little.';
    if (e.code === 'network') return 'No connection. Check your internet and try again.';
    return 'Something went wrong. Please try again.';
  }
  return e instanceof Error ? e.message : 'Something went wrong. Please try again.';
}

type AuthMode = 'login' | 'signup';

/** Sweet ID is the only way in (username + password + fingerprint). The old
 * email login was removed at switch-over (encryption step 2f). */
export function Auth({ theme = 'light' }: { theme?: 'light' | 'dark' | 'sweet' }) {
  const appIsSweet = useAppIsSweet();
  const { showSuccess, showError, showInfo } = useNotify();
  const { isLowPerfMode } = usePerformance();
  const [mode, setMode] = useState<AuthMode>('login');
  // A new device waiting for approval from the user's phone (resumes after a restart).
  const [pendingLogin, setPendingLogin] = useState<PendingLogin | null>(() => savedPendingLogin());
  // Candy Key recovery: the form, and a 24-hour wait in progress (resumes after a restart).
  const [showRecovery, setShowRecovery] = useState(false);
  const [recoveryState, setRecoveryState] = useState<RecoveryState | null>(() => savedRecovery());
  // Candy Key mode accounts (no strong fingerprint): password + Candy Key at login.
  const [candyNeed, setCandyNeed] = useState<{ params: string } | null>(null);
  const [candyText, setCandyText] = useState('');
  const [candyWords, setCandyWords] = useState<string[] | null>(null);

  const [loading, setLoading] = useState(false);
  const iphone = isIosBrowser(); // the sign-up note is stronger there (no iPhone app yet)

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  // A different username = a different account: forget its Candy Key prompt.
  useEffect(() => {
    setCandyNeed(null);
    setCandyText('');
  }, [username]);

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [usernameError, setUsernameError] = useState('');
  const [usernameAvailable, setUsernameAvailable] = useState(false);
  const [checkingUsername, setCheckingUsername] = useState(false);

  const [passwordStrength, setPasswordStrength] = useState<'weak' | 'medium' | 'strong' | null>(null);

  useEffect(() => {
    if (password) {
      const hasLower = /[a-z]/.test(password);
      const hasUpper = /[A-Z]/.test(password);
      const hasNumber = /[0-9]/.test(password);
      const hasSpecial = /[^a-zA-Z0-9]/.test(password);
      const isLongEnough = password.length >= 8;

      const strengthScore = [hasLower, hasUpper, hasNumber, hasSpecial, isLongEnough].filter(Boolean).length;

      if (strengthScore <= 2) {
        setPasswordStrength('weak');
      } else if (strengthScore <= 4) {
        setPasswordStrength('medium');
      } else {
        setPasswordStrength('strong');
      }
    } else {
      setPasswordStrength(null);
    }
  }, [password]);

  useEffect(() => {
    if (mode === 'signup' && username) {
      const timeoutId = setTimeout(async () => {
        if (!/^[a-z0-9_-]+$/.test(username)) {
          setUsernameError('Username can only contain a-z, 0-9, - and _');
          setUsernameAvailable(false);
          return;
        }
        if (!normalizeUsername(username)) {
          setUsernameError('Usernames are 3 to 24 characters');
          setUsernameAvailable(false);
          return;
        }

        setCheckingUsername(true);
        setUsernameError('');
        try {
          // Signed-out visitors can't read profiles, so the sweet-id server answers yes/no.
          const { available } = await sweetCheckUsername(username);
          setUsernameError(available ? '' : 'Username already taken');
          setUsernameAvailable(available);
        } catch (error) {
          console.error('Error checking username:', error);
          setUsernameError('Could not verify availability. Try again.');
          setUsernameAvailable(false);
        } finally {
          setCheckingUsername(false);
        }
      }, 500);

      return () => clearTimeout(timeoutId);
    } else {
      setUsernameError('');
      setUsernameAvailable(false);
    }
  }, [username, mode]);

  const isFormValid = () => {
    if (mode === 'login') return !!normalizeUsername(username) && !!password && (!candyNeed || !!candyWords);
    return !!(password && confirmPassword && password === confirmPassword && displayName.trim() &&
      usernameAvailable && !usernameError && passwordStrength !== 'weak');
  };

  /** Why the main button is disabled, in plain words ('' = it isn't). */
  const whyDisabled = (): string => {
    if (isFormValid()) return '';
    if (mode === 'login') {
      if (!normalizeUsername(username)) return 'Enter your username.';
      if (!password) return 'Enter your password.';
      return 'Enter all 12 Candy Key words.';
    }
    if (!displayName.trim()) return 'Enter a display name.';
    if (checkingUsername) return 'Checking the username…';
    if (!usernameAvailable || usernameError) return 'Choose an available username.';
    if (!password) return 'Choose a password.';
    if (passwordStrength === 'weak') return 'Make the password stronger.';
    if (!confirmPassword) return 'Type the password again.';
    return 'The two passwords don’t match.';
  };

  /** Sweet ID sign-up / login. The password never leaves the phone. */
  async function sweetIdSubmit() {
    const u = normalizeUsername(username);
    if (!u) throw new Error('Usernames are 3 to 24 characters: a-z, 0-9, - and _');
    if (mode === 'signup') {
      if (password !== confirmPassword) throw new Error('Passwords do not match');
      const r = await sweetSignUp({ username: u, displayName: displayName.trim(), password });
      wipe(r.lockKey);
      const { error } = await supabase.auth.setSession({ access_token: r.session.access_token, refresh_token: r.session.refresh_token });
      if (error) throw error;
      showSuccess('Welcome to Sweet! 💕 Next, let’s activate your account.');
      return;
    }
    const r = await sweetLogIn({
      username: u,
      password,
      device: await loginDeviceFor(u),
      deviceKind: thisDeviceKind(),
      candy: candyNeed && candyWords ? { words: candyWords, params: candyNeed.params } : undefined,
    });
    if (r.status === 'ok') {
      wipe(r.lockKey);
      const { error } = await supabase.auth.setSession({ access_token: r.session.access_token, refresh_token: r.session.refresh_token });
      if (error) throw error;
    } else if (r.status === 'needs_device') {
      if (r.pending) {
        setPendingLogin(await startPendingLogin({ username: u, ...r.pending }));
      } else if (r.reason === 'no_devices') {
        showInfo('No phone on this account can approve new devices. Tap “Lost your phone or forgot your password?” and recover with your Candy Key.');
      } else {
        showInfo('This account isn’t fully activated yet. Finish activating it on your phone first.');
      }
    } else if (r.status === 'needs_candy_key') {
      setCandyNeed({ params: r.candyParams });
      showInfo('This account also needs your Candy Key to log in. Enter your 12 words below.');
    } else if (r.status === 'invalid_candy_key') {
      showError('That Candy Key isn’t right. Check the words on your paper.');
    } else if (r.status === 'locked') {
      showError('Too many wrong tries. Please wait 15 minutes and try again.');
    } else {
      showError('Wrong username or password.');
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await sweetIdSubmit();
    } catch (err) {
      showError(sweetIdMessage(err));
    } finally {
      setLoading(false);
    }
  }

  const getPasswordStrengthColor = () => {
    if (passwordStrength === 'weak') return 'bg-red-500';
    if (passwordStrength === 'medium') return 'bg-yellow-500';
    if (passwordStrength === 'strong') return 'bg-green-500';
    return 'bg-th-toggle-off';
  };

  const getPasswordStrengthText = () => {
    if (passwordStrength === 'weak') return 'Weak';
    if (passwordStrength === 'medium') return 'Medium';
    if (passwordStrength === 'strong') return 'Strong';
    return '';
  };

  if (recoveryState) {
    return <RecoveryWaiting state={recoveryState} onExit={() => setRecoveryState(null)} />;
  }
  if (showRecovery) {
    return (
      <RecoveryFlow
        onBack={() => setShowRecovery(false)}
        onApproval={(p) => { setShowRecovery(false); setPendingLogin(p); }}
        onWait={(r) => { setShowRecovery(false); setRecoveryState(r); }}
      />
    );
  }
  if (pendingLogin) {
    return <NewDeviceWaiting pending={pendingLogin} onExit={() => setPendingLogin(null)} />;
  }

  // Always the Sweet theme: App renders <ForcePresetTheme id="sweet" /> next
  // to this screen, so th-* colours here are Sweet's on every device.

  return (
    <div className={`min-h-screen flex items-center justify-center relative bg-gradient-to-br ${
      'from-th-bg via-th-panel to-th-secondary'
    }`}>
      {/* Fixed to the real device viewport (not the card's scroll height) so
          hearts stay visible and correctly distributed on short mobile
          screens even when the signup form is tall enough to scroll. */}
      <div className="fixed inset-0 z-0 pointer-events-none">
        {/* Hearts are Sweet-only. */}
        {appIsSweet && <FloatingHearts theme={theme} />}
      </div>

      <div className="w-full max-w-md relative z-10 px-4 py-8 sm:px-6">
        <div className={`rounded-3xl shadow-2xl p-6 sm:p-8 space-y-6 ${isLowPerfMode ? '' : 'backdrop-blur-sm'} ${
          'bg-th-card/90 text-th-ink border border-th-border'
        }`}>
{/* Header Section: Minimalist, Layered Logo */}
          <div className="text-center space-y-3 pb-4">
            <div className="flex justify-center mb-6 relative group">
              {/* Glassmorphic Layered Ring - Creates Depth (Stylish) */}
              {!isLowPerfMode && (
                <div className={`absolute inset-0 rounded-full blur-xl scale-125 opacity-70 animate-pulse group-hover:opacity-100 transition-opacity ${'bg-th-primary/30'}`}></div>
              )}

              {/* Main Icon Container - Solid & Premium (Professional) */}
              <div className={`relative z-10 p-5 rounded-[30px] shadow-lg transition-transform duration-500 group-hover:scale-105 group-hover:-rotate-3 ${
                'bg-th-card shadow-th-primary/20 border border-th-border'
              }`}>
                {/* The "Double Heart" Icon - Playful & Modern (Sweet) */}
                <div className="relative">
                  {/* Two extra echo hearts were adding continuous stacked
                      bounce animations for a purely decorative effect —
                      cut in low-perf mode, one heart still bounces. */}
                  {!isLowPerfMode && (
                    <>
                      <Heart className="w-12 h-12 text-th-primary/20 fill-th-primary/10 absolute -top-2 -right-2 opacity-40 animate-[bounce_1.8s_infinite_ease-in-out]" style={{ animationDelay: '0.4s' }} />
                      <Heart className={`w-12 h-12 absolute -top-1 -right-1 opacity-60 animate-[bounce_1.8s_infinite_ease-in-out] ${'text-th-primary/40 fill-th-primary/40'}`} style={{ animationDelay: '0.3s' }} />
                    </>
                  )}
                  <Heart className={`relative z-10 w-12 h-12 drop-shadow-[0_4px_6px_rgba(219,39,119,0.3)] ${'text-th-primary fill-th-primary'} ${isLowPerfMode ? '' : 'animate-[bounce_1.8s_infinite_ease-in-out]'}`} />
                </div>
              </div>
            </div>

            {/* Title: The "Sweet" Text - Clean but bold (Professional) */}
            <h1 className={`text-4xl font-extrabold tracking-tighter bg-gradient-to-br bg-clip-text text-transparent ${
              'from-th-bubble-mine via-th-bubble-mine-to to-th-bubble-mine'
            }`}>
              Sweet
            </h1>

            {/* Subtitle: Spread Love - Balanced and clear */}
            <p className={`text-xs font-semibold uppercase tracking-[0.25em] flex items-center justify-center gap-1.5 opacity-70 group-hover:opacity-100 transition-opacity duration-300 ${'text-th-ink-soft'}`}>
              <span className={`h-0.5 w-6 ${'bg-th-border'}`}></span>
              Spread Love By SWEET
              <span className={`h-0.5 w-6 ${'bg-th-border'}`}></span>
            </p>
          </div>

          <div className={`flex gap-2 p-1 rounded-full ${'bg-th-secondary'}`}>
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex-1 py-2 px-4 rounded-full font-medium transition-all ${
                mode === 'login'
                  ? ('bg-th-card text-th-link shadow-md')
                  : ('text-th-ink-soft hover:text-th-ink')
              }`}
            >
              Login
            </button>
            <button
              type="button"
              onClick={() => setMode('signup')}
              className={`flex-1 py-2 px-4 rounded-full font-medium transition-all ${
                mode === 'signup'
                  ? ('bg-th-card text-th-link shadow-md')
                  : ('text-th-ink-soft hover:text-th-ink')
              }`}
            >
              Sign Up
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <>
                <div>
                  <label className={`block text-sm font-medium mb-2 ${'text-th-ink-soft'}`}>
                    Display Name
                  </label>
                  <div className="relative">
                    <User className={`absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 ${'text-th-ink-faint'}`} />
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Your Name"
                      className={`w-full pl-10 pr-4 py-3 border rounded-xl focus:ring-2 focus:border-transparent outline-none transition-all ${
                        'border-th-border text-th-ink placeholder:text-th-ink-faint focus:ring-th-primary/50 bg-th-input'
                      }`}
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className={`block text-sm font-medium mb-2 ${'text-th-ink-soft'}`}>
                    Username
                  </label>
                  <div className="relative">
                    <User className={`absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 ${'text-th-ink-faint'}`} />
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value.toLowerCase())}
                      placeholder="sweet_alex"
                      className={`w-full pl-10 pr-10 py-3 border rounded-xl focus:ring-2 focus:border-transparent outline-none transition-all ${
                        usernameError ? 'border-red-500' : username && usernameAvailable ? 'border-green-500' : 'border-th-border'
                      } ${'text-th-ink placeholder:text-th-ink-faint focus:ring-th-primary/50 bg-th-input'}`}
                      required
                    />
                    {checkingUsername && (
                      <div className="absolute right-3 top-1/2 -translate-y-1/2">
                        <div className="w-5 h-5 border-2 border-th-primary border-t-transparent rounded-full animate-spin" />
                      </div>
                    )}
                    {!checkingUsername && username && usernameAvailable && (
                      <CheckCircle className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-green-500" />
                    )}
                    {!checkingUsername && usernameError && (
                      <AlertCircle className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-red-500" />
                    )}
                  </div>
                  {usernameError && (
                    <p className="mt-1 text-sm text-red-600">{usernameError}</p>
                  )}
                  {!usernameError && username && usernameAvailable && (
                    <p className="mt-1 text-sm text-green-600">Username available!</p>
                  )}
                </div>
              </>
            )}

            {mode === 'login' && (
              <div>
                <label className={`block text-sm font-medium mb-2 ${'text-th-ink-soft'}`}>
                  Username
                </label>
                <div className="relative">
                  <User className={`absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 ${'text-th-ink-faint'}`} />
                  <input
                    type="text"
                    value={username}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    onChange={(e) => setUsername(e.target.value.toLowerCase())}
                    placeholder="sweet_alex"
                    className={`w-full pl-10 pr-4 py-3 border rounded-xl focus:ring-2 focus:border-transparent outline-none transition-all ${
                      'border-th-border text-th-ink placeholder:text-th-ink-faint focus:ring-th-primary/50 bg-th-input'
                    }`}
                    required
                  />
                </div>
                {username && !normalizeUsername(username) && (
                  <p className="mt-1 text-sm text-red-600">Usernames are 3 to 24 characters: a-z, 0-9, - and _</p>
                )}
              </div>
            )}

            <div>
              <label className={`block text-sm font-medium mb-2 ${'text-th-ink-soft'}`}>
                Password
              </label>
              <div className="relative">
                <Lock className={`absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 ${'text-th-ink-faint'}`} />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className={`w-full pl-10 pr-12 py-3 border rounded-xl focus:ring-2 focus:border-transparent outline-none transition-all ${
                    'border-th-border text-th-ink placeholder:text-th-ink-faint focus:ring-th-primary/50 bg-th-input'
                  }`}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className={'absolute right-3 top-1/2 -translate-y-1/2 text-th-ink-faint hover:text-th-link'}
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
              {mode === 'signup' && password && (
                <div className="mt-2 space-y-1">
                  <div className="flex items-center gap-2">
                    <div className={`flex-1 h-1 rounded-full overflow-hidden ${'bg-th-toggle-off'}`}>
                      <div
                        className={`h-full transition-all ${getPasswordStrengthColor()}`}
                        style={{
                          width: passwordStrength === 'weak' ? '33%' : passwordStrength === 'medium' ? '66%' : '100%'
                        }}
                      />
                    </div>
                    <span className={`text-xs font-medium ${
                      passwordStrength === 'weak' ? 'text-red-600' :
                      passwordStrength === 'medium' ? 'text-yellow-600' :
                      'text-green-600'
                    }`}>
                      {getPasswordStrengthText()}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {mode === 'signup' && (
              <div>
                <label className={`block text-sm font-medium mb-2 ${'text-th-ink-soft'}`}>
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock className={`absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 ${'text-th-ink-faint'}`} />
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className={`w-full pl-10 pr-12 py-3 border rounded-xl focus:ring-2 focus:border-transparent outline-none transition-all ${
                      confirmPassword && password !== confirmPassword ? 'border-red-500' : 'border-th-border'
                    } ${'text-th-ink placeholder:text-th-ink-faint focus:ring-th-primary/50 bg-th-input'}`}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className={'absolute right-3 top-1/2 -translate-y-1/2 text-th-ink-faint hover:text-th-link'}
                  >
                    {showConfirmPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
                {confirmPassword && password !== confirmPassword && (
                  <p className="mt-1 text-sm text-red-600">Passwords do not match</p>
                )}
              </div>
            )}

            {mode === 'login' && candyNeed && (
              <CandyKeyInput value={candyText} onChange={setCandyText} onWords={setCandyWords} />
            )}

            {/* Web only (never inside an installed app): activation happens in the Android app. */}
            {mode === 'signup' && canOfferDownload() && (
              <div className={`rounded-xl border p-3 text-sm ${iphone ? 'border-red-500/60 bg-red-500/5' : 'border-th-border bg-th-secondary/40'}`}>
                <p className="font-semibold flex items-center gap-2">
                  <Info className={`w-4 h-4 shrink-0 ${iphone ? 'text-red-500' : 'text-th-primary'}`} />
                  {iphone ? 'Sweet for iPhone isn’t available yet' : 'Activate in the Sweet app'}
                </p>
                <p className="mt-1 text-th-ink-soft">
                  {iphone
                    ? `You can create an account, but it can’t be activated until the iPhone app arrives. Accounts that aren’t activated are deleted after ${ACTIVATION_DAYS} days.`
                    : `Sweet finishes setting up in the Sweet app. After you sign up, activate within ${ACTIVATION_DAYS} days or the account is deleted.`}
                </p>
              </div>
            )}

            {mode === 'login' && (
              <div className="text-right">
                <button
                  type="button"
                  onClick={() => setShowRecovery(true)}
                  className={`text-sm font-medium ${'text-th-link hover:opacity-80'}`}
                >
                  Lost your phone or forgot your password?
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={loading || !isFormValid()}
              className={`w-full py-3 px-4 font-medium rounded-xl focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all transform hover:scale-[1.02] active:scale-[0.98] bg-gradient-to-r ${
                'from-th-bubble-mine to-th-bubble-mine-to text-th-on-bubble-mine hover:opacity-90 focus:ring-th-primary'
              }`}
            >
              {loading ? (
                <div className="flex items-center justify-center gap-2">
                  <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Please wait...</span>
                </div>
              ) : (
                <>
                  {mode === 'login' && 'Sign In'}
                  {mode === 'signup' && 'Create Account'}
                </>
              )}
            </button>
            {!loading && whyDisabled() && (
              <p className="-mt-2 text-xs text-center text-th-ink-faint">{whyDisabled()}</p>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
