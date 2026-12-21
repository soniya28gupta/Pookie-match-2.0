import { useEffect, useState, type FormEvent } from 'react';
import { Heart, Phone, ShieldCheck, Sparkles, UserCheck } from 'lucide-react';
import { apiFetch, resolveApiUrl, setStoredToken } from '../lib/api';
import { ThemeSwitcher } from './ThemeSwitcher';
import type { UserProfile } from '../types';

interface AuthGateProps {
  onAuthenticated: (user: UserProfile) => void;
}

const COUNTRY_CODES = [
  { code: '+91', label: 'IN (+91)' },
  { code: '+1', label: 'US (+1)' },
  { code: '+44', label: 'UK (+44)' },
  { code: '+61', label: 'AU (+61)' },
  { code: '+971', label: 'AE (+971)' },
  { code: '+65', label: 'SG (+65)' },
];

function GoogleIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-8.97Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

interface Msg91WidgetConfig {
  widgetName?: string;
  scriptUrl?: string;
  widgetId: string;
  tokenAuth: string;
  webDirectAllowed?: boolean;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [tab, setTab] = useState<'login' | 'register' | 'phone'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [age, setAge] = useState('22');
  const [city, setCity] = useState('Mumbai');
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [countryCode, setCountryCode] = useState('+91');
  const [phone, setPhone] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);
  const [googleConfigured, setGoogleConfigured] = useState(false);
  const [googleWebBridgeConfigured, setGoogleWebBridgeConfigured] = useState(false);
  const [msg91WebWidget, setMsg91WebWidget] = useState<Msg91WidgetConfig | null>(null);
  const [msg91WebConfigured, setMsg91WebConfigured] = useState(false);
  const [otpProvider, setOtpProvider] = useState<string | null>(null);
  const [useBackendWidgetOtp, setUseBackendWidgetOtp] = useState(false);
  const [widgetReqId, setWidgetReqId] = useState<string | null>(null);
  const [pendingWidgetToken, setPendingWidgetToken] = useState<string | null>(null);
  const [demoLoginAllowed, setDemoLoginAllowed] = useState(false);
  const [otpStatus, setOtpStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{
      googleConfigured?: boolean;
      googleClientId?: string | null;
      googleWebBridgeConfigured?: boolean;
      otpProvider?: string | null;
      msg91WebWidget?: Msg91WidgetConfig | null;
      msg91WebConfigured?: boolean;
      demoLoginAllowed?: boolean;
    }>('/api/auth/providers')
      .then((res) => {
        setGoogleConfigured(Boolean(res.googleConfigured && res.googleClientId));
        setGoogleClientId(res.googleClientId || null);
        setGoogleWebBridgeConfigured(Boolean(res.googleWebBridgeConfigured));
        setOtpProvider(res.otpProvider || null);
        setMsg91WebWidget(
          res.msg91WebWidget?.widgetId && res.msg91WebWidget?.tokenAuth ? res.msg91WebWidget : null
        );
        setMsg91WebConfigured(Boolean(res.msg91WebConfigured));
        setDemoLoginAllowed(Boolean(res.demoLoginAllowed));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.hash) return;
    const rawHash = window.location.hash.replace(/^#/, '');
    const params = new URLSearchParams(rawHash);
    const idToken = params.get('google_id_token');
    const authErr = params.get('google_auth_error');
    if (!idToken && !authErr) return;

    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    if (authErr) {
      setError(authErr === 'cancelled' || authErr === 'access_denied' ? 'Google Sign-In was cancelled.' : authErr);
      return;
    }
    if (idToken) {
      setLoading(true);
      setError(null);
      apiFetch<{ user: UserProfile; token: string }>('/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ idToken, adultConfirmed: true, city }),
      })
        .then((res) => {
          setStoredToken(res.token);
          onAuthenticated(res.user);
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : 'Google Sign-In failed');
        })
        .finally(() => setLoading(false));
    }
  }, [city, onAuthenticated]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  async function handleGoogleSignIn() {
    setError(null);
    let bridgeReady = googleWebBridgeConfigured;
    let resolvedConfigured = googleConfigured;
    let resolvedClientId = googleClientId;

    if (!bridgeReady) {
      setLoading(true);
      try {
        const res = await apiFetch<{
          googleConfigured?: boolean;
          googleClientId?: string | null;
          googleWebBridgeConfigured?: boolean;
        }>('/api/auth/providers');
        bridgeReady = Boolean(res.googleWebBridgeConfigured);
        resolvedConfigured = Boolean(res.googleConfigured && res.googleClientId);
        resolvedClientId = res.googleClientId || resolvedClientId;
        setGoogleWebBridgeConfigured(bridgeReady);
        setGoogleConfigured(resolvedConfigured);
        if (resolvedClientId) setGoogleClientId(resolvedClientId);
      } catch (err) {
        setLoading(false);
        setError(err instanceof Error ? err.message : 'Unable to reach server for Google Sign-In.');
        return;
      }
    }

    if (bridgeReady) {
      setLoading(true);
      const startUrl = resolveApiUrl(
        `/api/auth/google/start?platform=web&returnTo=${encodeURIComponent(window.location.origin)}`
      );
      window.location.assign(startUrl);
      return;
    }

    if (!resolvedConfigured || !resolvedClientId) {
      setLoading(false);
      setError('Google Sign-In requires GOOGLE_WEB_CLIENT_ID and GOOGLE_WEB_CLIENT_SECRET configured on backend.');
      return;
    }

    setLoading(true);
    try {
      await new Promise<void>((resolve, reject) => {
        const w = window as unknown as { google?: any };
        if (w.google?.accounts?.id) {
          resolve();
          return;
        }
        const script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Failed to load Google Identity Services.'));
        document.head.appendChild(script);
      });

      const w = window as unknown as { google?: any };
      if (!w.google?.accounts?.id) {
        throw new Error('Google Sign-In is unavailable in this browser.');
      }

      const idToken = await new Promise<string>((resolve, reject) => {
        w.google.accounts.id.initialize({
          client_id: resolvedClientId,
          callback: (resp: { credential?: string }) => {
            if (resp?.credential) resolve(resp.credential);
            else reject(new Error('Google Sign-In was cancelled.'));
          },
        });
        w.google.accounts.id.prompt((notification: { isNotDisplayed?: () => boolean; isSkippedMoment?: () => boolean }) => {
          if (notification.isNotDisplayed?.() || notification.isSkippedMoment?.()) {
            reject(new Error('Google Account Chooser could not open. Verify GOOGLE_WEB_CLIENT_SECRET on the server.'));
          }
        });
      });

      const res = await apiFetch<{ user: UserProfile; token: string }>('/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ idToken, adultConfirmed: true, city }),
      });
      setStoredToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In failed');
    } finally {
      setLoading(false);
    }
  }

  async function ensureMsg91WidgetReady(cfg: Msg91WidgetConfig, identifierDigits: string) {
    const w = window as unknown as {
      initSendOTP?: (c: Record<string, unknown>) => void;
      sendOtp?: (id: string, onSuccess?: (d: any) => void, onFailure?: (e: any) => void) => void;
      retryOtp?: (ch: string | null, onSuccess?: (d: any) => void, onFailure?: (e: any) => void, reqId?: string) => void;
      verifyOtp?: (otp: string, onSuccess?: (d: any) => void, onFailure?: (e: any) => void, reqId?: string) => void;
      __pmMsg91Callback?: { resolve: (t: string) => void; reject: (err: Error) => void } | null;
    };

    if (!w.initSendOTP) {
      await new Promise<void>((resolve, reject) => {
        const existing = document.querySelector<HTMLScriptElement>('script[data-msg91-otp="true"]');
        if (existing) {
          existing.addEventListener('load', () => resolve(), { once: true });
          existing.addEventListener('error', () => reject(new Error('Failed to load MSG91 OTP widget.')), { once: true });
          if (w.initSendOTP) resolve();
          return;
        }
        const script = document.createElement('script');
        script.src = cfg.scriptUrl || 'https://verify.msg91.com/otp-provider.js';
        script.async = true;
        script.dataset.msg91Otp = 'true';
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Failed to load MSG91 OTP widget script.'));
        document.head.appendChild(script);
      });
    }

    if (!w.sendOtp || !w.verifyOtp) {
      w.initSendOTP?.({
        widgetId: cfg.widgetId,
        tokenAuth: cfg.tokenAuth,
        identifier: identifierDigits,
        exposeMethods: true,
        success: (data: any) => {
          const token = extractMsg91Token(data);
          if (token && w.__pmMsg91Callback) {
            const cb = w.__pmMsg91Callback;
            w.__pmMsg91Callback = null;
            cb.resolve(token);
          }
        },
        failure: (err: any) => {
          if (w.__pmMsg91Callback) {
            const cb = w.__pmMsg91Callback;
            w.__pmMsg91Callback = null;
            cb.reject(new Error(err?.message || 'OTP verification failed'));
          }
        },
      });
      await new Promise((r) => setTimeout(r, 150));
    }
    return w;
  }

  function extractMsg91Token(data: any): string {
    if (!data) return '';
    if (typeof data === 'string' && data.split('.').length === 3) return data;
    if (typeof data?.['access-token'] === 'string') return data['access-token'];
    if (typeof data?.accessToken === 'string') return data.accessToken;
    if (typeof data?.message === 'string' && data.message.split('.').length === 3) return data.message;
    return '';
  }

  async function completeWidgetVerification(accessToken: string) {
    const res = await apiFetch<{ user: UserProfile; token: string }>('/api/auth/otp/widget-verify', {
      method: 'POST',
      body: JSON.stringify({
        accessToken,
        countryCode,
        phone,
        name: name.trim() || undefined,
        city: city.trim() || 'Mumbai',
        age: Number(age) || 22,
        adultConfirmed,
      }),
    });
    setPendingWidgetToken(null);
    setStoredToken(res.token);
    onAuthenticated(res.user);
  }

  async function handleSendOtp() {
    setError(null);
    setOtpStatus(null);
    setPendingWidgetToken(null);
    const digits = phone.replace(/\D/g, '').replace(/^0+/, '');
    if (!/^\d{7,14}$/.test(digits)) {
      setError('Enter a valid mobile number (without spaces).');
      return;
    }
    const ccDigits = countryCode.replace(/\D/g, '') || '91';
    const identifierDigits = `${ccDigits}${digits}`;

    setLoading(true);
    try {
      let activeWebWidget = msg91WebWidget;
      let currentProvider = otpProvider;
      if (!activeWebWidget && currentProvider !== 'twilio' && currentProvider !== 'msg91') {
        const latest = await apiFetch<{
          otpProvider?: string | null;
          msg91WebWidget?: Msg91WidgetConfig | null;
          msg91WebConfigured?: boolean;
        }>('/api/auth/providers').catch(() => null);
        if (latest) {
          currentProvider = latest.otpProvider || currentProvider;
          setOtpProvider(currentProvider);
          if (latest.msg91WebWidget?.widgetId && latest.msg91WebWidget?.tokenAuth) {
            activeWebWidget = latest.msg91WebWidget;
            setMsg91WebWidget(activeWebWidget);
            setMsg91WebConfigured(true);
          }
        }
      }

      if (currentProvider === 'msg91_widget' && !activeWebWidget) {
        setError(
          'Web OTP requires a browser-enabled MSG91 Web Widget (Mobile Integration OFF): configure MSG91_WEB_WIDGET_ID and MSG91_WEB_TOKEN_AUTH on the server. Android mobile OTP uses SecureOTPWidgetES31.'
        );
        return;
      }

      if (activeWebWidget && !useBackendWidgetOtp) {
        try {
          const w = await ensureMsg91WidgetReady(activeWebWidget, identifierDigits);
          if (otpSent && widgetReqId && w.retryOtp) {
            await new Promise<void>((resolve, reject) => {
              w.retryOtp!(
                null,
                () => resolve(),
                (err: any) => reject(new Error(err?.message || 'Unable to resend OTP via MSG91 widget.')),
                widgetReqId
              );
            });
          } else if (w.sendOtp) {
            const reqId = await new Promise<string | null>((resolve, reject) => {
              w.sendOtp!(
                identifierDigits,
                (data: any) =>
                  resolve(typeof data?.reqId === 'string' ? data.reqId : typeof data?.message === 'string' ? data.message : null),
                (err: any) => reject(new Error(err?.message || 'Unable to send OTP via MSG91 widget.'))
              );
            });
            setWidgetReqId(reqId);
          } else {
            throw new Error('MSG91 OTP widget failed to initialize in this browser.');
          }
          setOtpSent(true);
          setResendCooldown(60);
          setOtpStatus(`OTP sent to +${identifierDigits}. Valid for 5 minutes.`);
          return;
        } catch (widgetErr) {
          const wMsg = widgetErr instanceof Error ? widgetErr.message : '';
          if (/ipblocked|408/i.test(wMsg)) {
            setResendCooldown(60);
            throw new Error(
              'MSG91 temporarily throttled OTP requests from this IP (code 408: IPBlocked). Switch network or review IP security rules in MSG91 Dashboard.'
            );
          }
          if (!/failed to load|failed to initialize/i.test(wMsg)) {
            throw widgetErr;
          }
          setUseBackendWidgetOtp(true);
        }
      }

      const endpoint = otpSent && useBackendWidgetOtp ? '/api/auth/otp/retry' : '/api/auth/otp/send';
      const res = await apiFetch<{ ok: boolean; phone: string; cooldownSec?: number }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ countryCode, phone: digits, platform: 'web' }),
      });
      setUseBackendWidgetOtp(true);
      setOtpSent(true);
      setResendCooldown(res.cooldownSec || 60);
      setOtpStatus(`OTP sent to ${res.phone}. Valid for 5 minutes.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send OTP');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp() {
    setError(null);
    setOtpStatus(null);
    const cleanOtp = otpCode.trim();
    const digits = phone.replace(/\D/g, '').replace(/^0+/, '');
    if (!pendingWidgetToken && !/^\d{4,8}$/.test(cleanOtp)) {
      setError('Enter the verification code sent to your mobile number.');
      return;
    }
    setLoading(true);
    try {
      if (pendingWidgetToken) {
        await completeWidgetVerification(pendingWidgetToken);
        return;
      }

      if (msg91WebWidget && !useBackendWidgetOtp) {
        const ccDigits = countryCode.replace(/\D/g, '') || '91';
        const w = await ensureMsg91WidgetReady(msg91WebWidget, `${ccDigits}${digits}`);
        if (!w.verifyOtp) {
          throw new Error('MSG91 OTP widget verify method unavailable.');
        }
        const accessToken = await new Promise<string>((resolve, reject) => {
          w.__pmMsg91Callback = { resolve, reject };
          w.verifyOtp!(
            cleanOtp,
            (data: any) => {
              const token = extractMsg91Token(data);
              if (token) {
                w.__pmMsg91Callback = null;
                resolve(token);
              }
            },
            (err: any) => {
              w.__pmMsg91Callback = null;
              reject(new Error(err?.message || 'Incorrect or expired OTP.'));
            },
            widgetReqId || undefined
          );
        });

        try {
          await completeWidgetVerification(accessToken);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'OTP verification failed';
          if (/18\+/i.test(msg)) {
            setPendingWidgetToken(accessToken);
          }
          throw err;
        }
        return;
      }

      const res = await apiFetch<{ user: UserProfile; token: string }>('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          countryCode,
          phone,
          code: cleanOtp,
          name: name.trim() || undefined,
          city: city.trim() || 'Mumbai',
          age: Number(age) || 22,
          adultConfirmed,
        }),
      });
      setStoredToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleDemoLogin(account: 'soniya' | 'rohan') {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ user: UserProfile; token: string }>('/api/auth/demo-login', {
        method: 'POST',
        body: JSON.stringify({ account }),
      });
      setStoredToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (tab === 'register') {
      const nAge = Number(age);
      if (!Number.isFinite(nAge) || nAge < 18 || !adultConfirmed) {
        setError('PookieMatch 2.0 is strictly restricted to verified adults aged 18 and above.');
        return;
      }
    }
    setLoading(true);
    try {
      const endpoint = tab === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body =
        tab === 'login'
          ? { email, password }
          : { name, email, password, age: Number(age), adultConfirmed, city };
      const res = await apiFetch<{ user: UserProfile; token: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setStoredToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--pm-bg)] text-[var(--pm-text)] flex flex-col justify-between p-4 sm:p-8">
      <div className="mx-auto w-full max-w-5xl flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="h-10 w-10 rounded-2xl bg-gradient-to-br from-pink-500 via-fuchsia-500 to-violet-600 flex items-center justify-center text-white shadow-md">
            <Heart className="h-5 w-5 fill-white" />
          </div>
          <span className="font-display text-xl font-bold tracking-tight">PookieMatch</span>
        </div>
        <ThemeSwitcher compact />
      </div>

      <main className="mx-auto my-8 w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <section className="lg:col-span-6 rounded-3xl border border-[var(--pm-border)] bg-gradient-to-br from-pink-500/12 via-violet-500/10 to-rose-500/10 p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-pink-600 dark:text-pink-400">
              Verified 18+ Social Dating &amp; 3D Exploration
            </p>
            <h1 className="mt-3 font-display text-3xl sm:text-4xl font-extrabold leading-tight text-balance">
              Swipe, Sync live with a match, and hunt 3D treasures together.
            </h1>
            <p className="mt-4 text-sm sm:text-base text-[var(--pm-text-muted)] leading-relaxed">
              Experience unlimited cursor-backed discovery, real-time two-device Compatibility Sync,
              live chat &amp; WebRTC calling, five playable Arcade games, and a privacy-first 3D Social Map.
            </p>
          </div>

          {demoLoginAllowed && (
          <div className="mt-8 space-y-3">
            <p className="text-xs font-semibold text-[var(--pm-text-muted)]">
              Instant Two-Device Explorer Test Accounts (18+ Verification Required)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDemoLogin('soniya')}
                className="flex items-center gap-3 rounded-2xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-3.5 text-left hover:border-pink-500/60 transition-colors cursor-pointer min-h-[56px]"
              >
                <img
                  src="/src/assets/images/demo_portrait_soniya_1797514955562.jpg"
                  alt="Soniya Explorer"
                  className="h-11 w-11 rounded-xl object-cover shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">Sign in as Soniya</div>
                  <div className="text-xs text-[var(--pm-text-muted)] truncate">Test Account 1 · Age 22</div>
                </div>
              </button>

              <button
                type="button"
                disabled={loading}
                onClick={() => handleDemoLogin('rohan')}
                className="flex items-center gap-3 rounded-2xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-3.5 text-left hover:border-violet-500/60 transition-colors cursor-pointer min-h-[56px]"
              >
                <img
                  src="/src/assets/images/demo_portrait_rohan_1797514956221.jpg"
                  alt="Rohan Explorer"
                  className="h-11 w-11 rounded-xl object-cover shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">Sign in as Rohan</div>
                  <div className="text-xs text-[var(--pm-text-muted)] truncate">Test Account 2 · Age 24</div>
                </div>
              </button>
            </div>
            <p className="text-xs text-[var(--pm-text-muted)] flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-pink-500 shrink-0" />
              Development test accounts cannot bypass third-party 18+ age verification.
            </p>
          </div>
          )}
        </section>

        <section className="lg:col-span-6 rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-6 sm:p-8 shadow-sm">
          <div className="flex items-center gap-1 rounded-xl bg-[var(--pm-surface-muted)] p-1 mb-6">
            <button
              type="button"
              onClick={() => {
                setTab('login');
                setError(null);
              }}
              className={`flex-1 rounded-lg py-2.5 text-sm font-semibold transition-all cursor-pointer ${
                tab === 'login'
                  ? 'bg-gradient-to-r from-pink-500 to-violet-600 text-white shadow-sm'
                  : 'text-[var(--pm-text-muted)]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('register');
                setError(null);
              }}
              className={`flex-1 rounded-lg py-2.5 text-sm font-semibold transition-all cursor-pointer ${
                tab === 'register'
                  ? 'bg-gradient-to-r from-pink-500 to-violet-600 text-white shadow-sm'
                  : 'text-[var(--pm-text-muted)]'
              }`}
            >
              Create 18+ Account
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('phone');
                setError(null);
                setOtpStatus(null);
              }}
              className={`flex-1 rounded-lg py-2.5 text-sm font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                tab === 'phone'
                  ? 'bg-gradient-to-r from-pink-500 to-violet-600 text-white shadow-sm'
                  : 'text-[var(--pm-text-muted)]'
              }`}
            >
              <Phone className="h-3.5 w-3.5" />
              <span>Mobile OTP</span>
            </button>
          </div>

          {tab === 'phone' ? (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[var(--pm-text-muted)] mb-1.5">
                  Mobile Number
                </label>
                <div className="flex gap-2">
                  <select
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    aria-label="Country code"
                    className="rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3 py-2.5 text-sm outline-none focus:border-pink-500 shrink-0"
                  >
                    {COUNTRY_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="Enter mobile number"
                    className="w-full rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3.5 py-2.5 text-sm outline-none focus:border-pink-500 font-mono-num"
                  />
                </div>
              </div>

              {otpSent && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-[var(--pm-text-muted)] mb-1.5">
                      OTP Verification Code
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={8}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="Enter OTP"
                      className="w-full rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3.5 py-2.5 text-sm tracking-widest outline-none focus:border-pink-500 font-mono-num"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Name (new users)"
                      className="w-full rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3.5 py-2 text-sm outline-none focus:border-pink-500"
                    />
                    <label className="flex items-center gap-2 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3 py-2 cursor-pointer text-xs text-[var(--pm-text-muted)]">
                      <input
                        type="checkbox"
                        checked={adultConfirmed}
                        onChange={(e) => setAdultConfirmed(e.target.checked)}
                        className="h-4 w-4 accent-pink-500"
                      />
                      <span>Confirm 18+</span>
                    </label>
                  </div>
                </>
              )}

              {otpStatus && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                  {otpStatus}
                </div>
              )}

              {otpProvider === 'msg91_widget' && !msg91WebConfigured && !error && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
                  Web browser OTP requires configuring a Web-enabled MSG91 widget (<code>MSG91_WEB_WIDGET_ID</code> &amp;{' '}
                  <code>MSG91_WEB_TOKEN_AUTH</code>, Mobile Integration OFF). Android OTP uses{' '}
                  <code>SecureOTPWidgetES31</code>.
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-300">
                  {error}
                </div>
              )}

              {!otpSent ? (
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleSendOtp}
                  className="w-full min-h-[46px] rounded-xl bg-gradient-to-r from-pink-500 via-fuchsia-500 to-violet-600 px-5 py-3 text-sm font-semibold text-white shadow-md hover:opacity-95 disabled:opacity-60 cursor-pointer"
                >
                  {loading ? 'Sending OTP...' : 'Send OTP'}
                </button>
              ) : (
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleVerifyOtp}
                    className="flex-1 min-h-[46px] rounded-xl bg-gradient-to-r from-pink-500 via-fuchsia-500 to-violet-600 px-5 py-3 text-sm font-semibold text-white shadow-md hover:opacity-95 disabled:opacity-60 cursor-pointer"
                  >
                    {loading ? 'Verifying...' : 'Verify OTP'}
                  </button>
                  <button
                    type="button"
                    disabled={loading || resendCooldown > 0}
                    onClick={handleSendOtp}
                    className="rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-4 py-3 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {resendCooldown > 0 ? `Resend (${resendCooldown}s)` : 'Resend OTP'}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
            {tab === 'register' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--pm-text-muted)] mb-1.5">
                    First Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Ananya"
                    className="w-full rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3.5 py-2.5 text-sm outline-none focus:border-pink-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--pm-text-muted)] mb-1.5">
                    City
                  </label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Mumbai"
                    className="w-full rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3.5 py-2.5 text-sm outline-none focus:border-pink-500"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[var(--pm-text-muted)] mb-1.5">
                Email Address
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3.5 py-2.5 text-sm outline-none focus:border-pink-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--pm-text-muted)] mb-1.5">
                Password
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="w-full rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3.5 py-2.5 text-sm outline-none focus:border-pink-500"
              />
            </div>

            {tab === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[var(--pm-text-muted)] mb-1.5">
                    Age (Strictly 18+)
                  </label>
                  <input
                    type="number"
                    required
                    min={18}
                    max={99}
                    value={age}
                    onChange={(e) => setAge(e.target.value)}
                    className="w-full rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3.5 py-2.5 text-sm outline-none focus:border-pink-500 font-mono-num"
                  />
                </div>

                <label className="flex items-start gap-2.5 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={adultConfirmed}
                    onChange={(e) => setAdultConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-pink-500"
                  />
                  <span className="text-xs text-[var(--pm-text-muted)] leading-relaxed">
                    I confirm I am at least 18 years old and agree to complete third-party 18+ age verification after sign-in.
                  </span>
                </label>
              </>
            )}

            {error && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[46px] rounded-xl bg-gradient-to-r from-pink-500 via-fuchsia-500 to-violet-600 px-5 py-3 text-sm font-semibold text-white shadow-md hover:opacity-95 transition-opacity disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
            >
              <UserCheck className="h-4 w-4" />
              <span>{loading ? 'Please wait...' : tab === 'login' ? 'Sign In to PookieMatch' : 'Verify 18+ & Join'}</span>
            </button>
          </form>
          )}

          <div className="my-4 flex items-center gap-3 text-[11px] text-[var(--pm-text-muted)]">
            <div className="h-px flex-1 bg-[var(--pm-border)]" />
            <span>OR</span>
            <div className="h-px flex-1 bg-[var(--pm-border)]" />
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={handleGoogleSignIn}
            className="w-full min-h-[46px] rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface)] hover:bg-[var(--pm-surface-muted)] px-4 py-2.5 text-sm font-semibold text-[var(--pm-text)] transition-colors disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2.5 shadow-sm"
          >
            <GoogleIcon />
            <span>Continue with Google</span>
          </button>

          <div className="mt-5 flex items-center gap-2 text-xs text-[var(--pm-text-muted)]">
            <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0" />
            <span>Location sharing starts in Ghost Mode (OFF) until you explicitly opt in.</span>
          </div>
        </section>
      </main>

      <footer className="mx-auto w-full max-w-5xl text-center text-xs text-[var(--pm-text-muted)]">
        PookieMatch 2.0 · Adults 18+ Only · Synthetic demo profiles are clearly labeled
      </footer>
    </div>
  );
}
