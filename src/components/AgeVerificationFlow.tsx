import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Heart,
  LogOut,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { apiFetch, setStoredToken } from '../lib/api';
import { ThemeSwitcher } from './ThemeSwitcher';
import type { AgeVerificationProviderId, AgeVerificationStatus, UserProfile } from '../types';

interface ProviderOption {
  id: AgeVerificationProviderId;
  label: string;
  configured: boolean;
  supportsIndia: boolean;
}

interface VerificationStatusPayload {
  adultVerified: boolean;
  verificationStatus: AgeVerificationStatus;
  provider: AgeVerificationProviderId | null;
  providerVerificationReference: string | null;
  providerVerificationUrl: string | null;
  verifiedAt: number | null;
  verificationExpiresAt: number | null;
  rejectionReason: string | null;
  providerConfig?: {
    configured: boolean;
    activeProvider: AgeVerificationProviderId | null;
    availableProviders: ProviderOption[];
    missingEnv: string[];
  };
  user?: UserProfile;
}

interface AgeVerificationFlowProps {
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onLoggedOut: () => void;
  onContinueToApp?: () => void;
}

export function AgeVerificationFlow({
  user,
  onUserUpdated,
  onLoggedOut,
  onContinueToApp,
}: AgeVerificationFlowProps) {
  const [statusData, setStatusData] = useState<VerificationStatusPayload | null>(null);
  const [selectedProvider, setSelectedProvider] = useState<AgeVerificationProviderId>('sumsub');
  const [inRetryScreen, setInRetryScreen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentStatus: AgeVerificationStatus =
    statusData?.verificationStatus || user.verificationStatus || 'NOT_STARTED';
  const isVerified = Boolean(statusData ? statusData.adultVerified : user.adultVerified && user.verificationStatus === 'VERIFIED');
  const providerConfig = statusData?.providerConfig;
  const verificationUrl = statusData?.providerVerificationUrl || user.providerVerificationUrl || null;
  const referenceId = statusData?.providerVerificationReference || user.providerVerificationReference || null;
  const rejectionReason = statusData?.rejectionReason || user.verificationRejectionReason || null;

  const loadStatus = useCallback(async (isPoll = false) => {
    if (!isPoll) setRefreshing(true);
    try {
      const endpoint = isPoll ? '/api/age-verification/refresh' : '/api/age-verification/status';
      const res = await apiFetch<VerificationStatusPayload>(endpoint, {
        method: isPoll ? 'POST' : 'GET',
      });
      setStatusData(res);
      if (res.providerConfig?.activeProvider) {
        setSelectedProvider(res.providerConfig.activeProvider);
      }
      if (res.user) {
        onUserUpdated(res.user);
      } else if (res.adultVerified && res.verificationStatus === 'VERIFIED') {
        onUserUpdated({
          ...user,
          adultVerified: true,
          verificationStatus: 'VERIFIED',
          ageVerificationProvider: res.provider,
          providerVerificationReference: res.providerVerificationReference,
          verifiedAt: res.verifiedAt,
          verificationExpiresAt: res.verificationExpiresAt,
        });
      }
    } catch (err) {
      if (!isPoll) {
        setError(err instanceof Error ? err.message : 'Unable to load verification status.');
      }
    } finally {
      if (!isPoll) setRefreshing(false);
    }
  }, [onUserUpdated, user]);

  useEffect(() => {
    void loadStatus(false);
  }, []);

  useEffect(() => {
    if (currentStatus !== 'PENDING' && currentStatus !== 'REVIEW_REQUIRED') return;
    const id = window.setInterval(() => {
      void loadStatus(true);
    }, 10000);
    return () => window.clearInterval(id);
  }, [currentStatus, loadStatus]);

  async function handleStartSession() {
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        provider: AgeVerificationProviderId;
        referenceId: string;
        verificationUrl: string;
        verificationStatus: AgeVerificationStatus;
        user: UserProfile;
      }>('/api/age-verification/session', {
        method: 'POST',
        body: JSON.stringify({
          preferredProvider: selectedProvider,
          redirectUrl: `${window.location.origin}/?verification=returned`,
        }),
      });
      setInRetryScreen(false);
      if (res.user) onUserUpdated(res.user);
      setStatusData((prev) => ({
        ...(prev || {
          adultVerified: false,
          verifiedAt: null,
          verificationExpiresAt: null,
          rejectionReason: null,
        }),
        adultVerified: false,
        verificationStatus: res.verificationStatus || 'PENDING',
        provider: res.provider,
        providerVerificationReference: res.referenceId,
        providerVerificationUrl: res.verificationUrl,
      }));
      if (res.verificationUrl) {
        window.open(res.verificationUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start verification session.');
    } finally {
      setLoading(false);
    }
  }

  async function handlePrepareRetry() {
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; user: UserProfile }>('/api/age-verification/retry', {
        method: 'POST',
      });
      if (res.user) onUserUpdated(res.user);
      setInRetryScreen(true);
      await loadStatus(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset verification for retry.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setStoredToken(null);
    onLoggedOut();
  }

  const configuredProviders = (providerConfig?.availableProviders || []).filter((p) => p.configured);

  return (
    <div className="min-h-screen bg-[var(--pm-bg)] text-[var(--pm-text)] flex flex-col justify-between p-4 sm:p-8">
      <header className="mx-auto w-full max-w-3xl flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <div className="h-10 w-10 rounded-2xl bg-gradient-to-br from-pink-500 via-fuchsia-500 to-violet-600 flex items-center justify-center text-white shadow-md">
            <Heart className="h-5 w-5 fill-white" />
          </div>
          <div>
            <span className="font-display text-xl font-bold tracking-tight block leading-none">PookieMatch</span>
            <span className="text-[11px] text-[var(--pm-text-muted)]">18+ Identity &amp; Age Assurance</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <ThemeSwitcher compact />
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface)] px-3 py-2 text-xs font-semibold cursor-pointer hover:bg-[var(--pm-surface-muted)]"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      <main className="mx-auto my-8 w-full max-w-2xl">
        <div className="rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-6 sm:p-8 shadow-sm space-y-6">
          <div className="flex items-center justify-between gap-3 flex-wrap border-b border-[var(--pm-border)] pb-4">
            <div>
              <p className="text-xs font-semibold text-pink-500">Account: {user.name} ({user.email})</p>
              <h1 className="font-display text-2xl font-extrabold mt-1">
                {isVerified
                  ? '18+ Age Verification Complete'
                  : inRetryScreen
                  ? 'Retry 18+ Verification'
                  : currentStatus === 'PENDING' || currentStatus === 'REVIEW_REQUIRED'
                  ? 'Verification In Progress'
                  : currentStatus === 'REJECTED'
                  ? 'Verification Not Approved'
                  : currentStatus === 'EXPIRED'
                  ? 'Verification Expired'
                  : 'Verify You Are 18+'}
              </h1>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-xs font-bold ${
                isVerified
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                  : currentStatus === 'REJECTED' || currentStatus === 'EXPIRED'
                  ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                  : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
              }`}
            >
              {currentStatus}
            </span>
          </div>

          {isVerified ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5 flex items-start gap-3">
                <CheckCircle2 className="h-6 w-6 text-emerald-500 shrink-0 mt-0.5" />
                <div>
                  <h2 className="font-bold text-sm">Trusted 18+ Age Verification Active</h2>
                  <p className="text-xs text-[var(--pm-text-muted)] mt-1 leading-relaxed">
                    Confirmed via {(statusData?.provider || user.ageVerificationProvider || 'provider').toUpperCase()}.
                    Your reference ID ({referenceId}) is securely recorded without storing raw identity documents.
                  </p>
                </div>
              </div>
              {onContinueToApp && (
                <button
                  type="button"
                  onClick={onContinueToApp}
                  className="w-full min-h-[46px] rounded-xl bg-gradient-to-r from-pink-500 via-fuchsia-500 to-violet-600 text-white font-semibold text-sm cursor-pointer"
                >
                  Continue to PookieMatch
                </button>
              )}
            </div>
          ) : currentStatus === 'PENDING' || currentStatus === 'REVIEW_REQUIRED' ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 flex items-start gap-3">
                <Clock className="h-6 w-6 text-amber-500 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h2 className="font-bold text-sm">
                    {currentStatus === 'REVIEW_REQUIRED'
                      ? 'Manual Provider Review Underway'
                      : 'Waiting for Provider Completion'}
                  </h2>
                  <p className="text-xs text-[var(--pm-text-muted)] leading-relaxed">
                    Complete the hosted verification flow in the provider window. Dating discovery, chat, sync, and live social map remain locked until the provider webhook confirms 18+ eligibility.
                  </p>
                  {referenceId && (
                    <p className="text-[11px] font-mono-num text-[var(--pm-text-muted)]">
                      Reference: {referenceId}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                {verificationUrl && (
                  <a
                    href={verificationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 min-w-[200px] min-h-[44px] rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 text-white text-sm font-semibold flex items-center justify-center gap-2 px-4"
                  >
                    <ExternalLink className="h-4 w-4" />
                    <span>Open Verification Window</span>
                  </a>
                )}
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={() => void loadStatus(true)}
                  className="flex-1 min-w-[180px] min-h-[44px] rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] text-sm font-semibold flex items-center justify-center gap-2 px-4 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>{refreshing ? 'Checking...' : 'Check Status'}</span>
                </button>
              </div>

              <button
                type="button"
                disabled={loading}
                onClick={handlePrepareRetry}
                className="text-xs font-semibold text-[var(--pm-text-muted)] hover:text-[var(--pm-text)] underline cursor-pointer"
              >
                Need to restart with a new session?
              </button>
            </div>
          ) : currentStatus === 'REJECTED' && !inRetryScreen ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 flex items-start gap-3">
                <ShieldAlert className="h-6 w-6 text-rose-500 shrink-0 mt-0.5" />
                <div>
                  <h2 className="font-bold text-sm">Age Verification Rejected</h2>
                  <p className="text-xs text-[var(--pm-text-muted)] mt-1 leading-relaxed">
                    {rejectionReason || 'The provider could not confirm eligible 18+ identity status. Ensure your government ID matches your profile and try again.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={handlePrepareRetry}
                className="w-full min-h-[46px] rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Retry 18+ Verification</span>
              </button>
            </div>
          ) : currentStatus === 'EXPIRED' && !inRetryScreen ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 flex items-start gap-3">
                <AlertTriangle className="h-6 w-6 text-amber-500 shrink-0 mt-0.5" />
                <div>
                  <h2 className="font-bold text-sm">Your 18+ Verification Expired</h2>
                  <p className="text-xs text-[var(--pm-text-muted)] mt-1 leading-relaxed">
                    For community safety, periodic re-verification is required before accessing dating discovery and matches.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleStartSession()}
                className="w-full min-h-[46px] rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <ShieldCheck className="h-4 w-4" />
                <span>{loading ? 'Starting...' : 'Re-Verify 18+ Now'}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="rounded-2xl border border-pink-500/25 bg-pink-500/5 p-5 space-y-2">
                <div className="flex items-center gap-2 text-sm font-bold">
                  <ShieldCheck className="h-5 w-5 text-pink-500" />
                  <span>{inRetryScreen ? 'Start a Fresh 18+ Check' : 'Third-Party 18+ Verification Required'}</span>
                </div>
                <p className="text-xs text-[var(--pm-text-muted)] leading-relaxed">
                  Entering an age or confirming an 18+ checkbox does not unlock dating features. PookieMatch verifies age through a certified HTTPS identity provider and stores only the verification reference ID — never raw Aadhaar numbers or ID images.
                </p>
              </div>

              {providerConfig && !providerConfig.configured ? (
                <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs space-y-1.5">
                  <p className="font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    Verification Pending Provider Configuration
                  </p>
                  <p className="text-[var(--pm-text-muted)] leading-relaxed">
                    Third-party verification credentials are not configured on this server yet. Contact the administrator to configure Persona, Veriff, or Sumsub credentials.
                  </p>
                </div>
              ) : (
                configuredProviders.length > 0 && (
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-[var(--pm-text-muted)]">
                      Select Verification Provider
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {configuredProviders.map((prov) => (
                        <button
                          key={prov.id}
                          type="button"
                          onClick={() => setSelectedProvider(prov.id)}
                          className={`rounded-xl border p-3 text-left text-xs cursor-pointer transition-colors ${
                            selectedProvider === prov.id
                              ? 'border-pink-500 bg-pink-500/10 font-bold'
                              : 'border-[var(--pm-border)] bg-[var(--pm-surface-muted)]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span>{prov.label}</span>
                            {prov.supportsIndia && (
                              <span className="rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 px-1.5 py-0.5 text-[10px]">
                                India Supported
                              </span>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )
              )}

              {error && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-300">
                  {error}
                </div>
              )}

              <button
                type="button"
                disabled={loading || (providerConfig ? !providerConfig.configured : false)}
                onClick={handleStartSession}
                className="w-full min-h-[46px] rounded-xl bg-gradient-to-r from-pink-500 via-fuchsia-500 to-violet-600 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4" />
                <span>{loading ? 'Initiating Verification...' : 'Start 18+ Verification'}</span>
              </button>
            </div>
          )}

          {error && (currentStatus === 'PENDING' || currentStatus === 'REJECTED' || currentStatus === 'EXPIRED') && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-300">
              {error}
            </div>
          )}
        </div>
      </main>

      <footer className="mx-auto w-full max-w-3xl text-center text-xs text-[var(--pm-text-muted)]">
        PookieMatch 2.0 · Adults 18+ Only · Provider-verified identity assurance
      </footer>
    </div>
  );
}
