import { useState, type FormEvent } from 'react';
import { Heart, ShieldCheck, Sparkles, UserCheck } from 'lucide-react';
import { apiFetch, setStoredToken } from '../lib/api';
import { ThemeSwitcher } from './ThemeSwitcher';
import type { UserProfile } from '../types';

interface AuthGateProps {
  onAuthenticated: (user: UserProfile) => void;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [age, setAge] = useState('22');
  const [city, setCity] = useState('Mumbai');
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

          <div className="mt-8 space-y-3">
            <p className="text-xs font-semibold text-[var(--pm-text-muted)]">
              Instant Two-Device Explorer Test Accounts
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
                  <div className="text-xs text-[var(--pm-text-muted)] truncate">Explorer 1 · Age 22</div>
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
                  <div className="text-xs text-[var(--pm-text-muted)] truncate">Explorer 2 · Age 24</div>
                </div>
              </button>
            </div>
            <p className="text-xs text-[var(--pm-text-muted)] flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-pink-500 shrink-0" />
              Open two tabs with Soniya &amp; Rohan to test live Sync, Chat, Calling, and 3D Map treasures.
            </p>
          </div>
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
          </div>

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
                    I confirm I am at least 18 years old and agree to keep location sharing explicit and respectful.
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
