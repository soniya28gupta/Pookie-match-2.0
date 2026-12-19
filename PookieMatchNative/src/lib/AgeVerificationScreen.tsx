import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, setToken } from './api';

type AgeVerificationStatus =
  | 'NOT_STARTED'
  | 'PENDING'
  | 'VERIFIED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'REVIEW_REQUIRED';

type ProviderId = 'persona' | 'veriff' | 'sumsub';

interface ProviderOption {
  id: ProviderId;
  label: string;
  configured: boolean;
  supportsIndia: boolean;
}

interface StatusPayload {
  adultVerified: boolean;
  verificationStatus: AgeVerificationStatus;
  provider: ProviderId | null;
  providerVerificationReference: string | null;
  providerVerificationUrl: string | null;
  rejectionReason: string | null;
  providerConfig?: {
    configured: boolean;
    activeProvider: ProviderId | null;
    availableProviders: ProviderOption[];
    missingEnv: string[];
  };
  user?: any;
}

interface Props {
  user: any;
  dark: boolean;
  onUserUpdated: (user: any) => void;
  onLoggedOut: () => void;
  onContinueToApp?: () => void;
}

const C = {
  bg: '#fdfaff',
  white: '#ffffff',
  ink: '#1b1128',
  muted: '#65557a',
  pink: '#ec4899',
  purple: '#8b5cf6',
  line: '#f1e7f7',
};

export function AgeVerificationScreen({
  user,
  dark,
  onUserUpdated,
  onLoggedOut,
  onContinueToApp,
}: Props) {
  const insets = useSafeAreaInsets();
  const [statusData, setStatusData] = useState<StatusPayload | null>(null);
  const [selectedProvider, setSelectedProvider] = useState<ProviderId>('sumsub');
  const [inRetryScreen, setInRetryScreen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const currentStatus: AgeVerificationStatus =
    statusData?.verificationStatus || user?.verificationStatus || 'NOT_STARTED';
  const isVerified = Boolean(
    statusData
      ? statusData.adultVerified
      : user?.adultVerified && user?.verificationStatus === 'VERIFIED'
  );
  const providerConfig = statusData?.providerConfig;
  const verificationUrl =
    statusData?.providerVerificationUrl || user?.providerVerificationUrl || null;
  const referenceId =
    statusData?.providerVerificationReference || user?.providerVerificationReference || null;
  const rejectionReason =
    statusData?.rejectionReason || user?.verificationRejectionReason || null;

  const loadStatus = useCallback(
    async (isPoll = false) => {
      if (!isPoll) setRefreshing(true);
      try {
        const res = await api<StatusPayload>(
          isPoll ? '/api/age-verification/refresh' : '/api/age-verification/status',
          { method: isPoll ? 'POST' : 'GET' }
        );
        setStatusData(res);
        if (res.providerConfig?.activeProvider) {
          setSelectedProvider(res.providerConfig.activeProvider);
        }
        if (res.user) {
          onUserUpdated(res.user);
        }
      } catch (e: any) {
        if (!isPoll) {
          setError(e?.message || 'Unable to check verification status.');
        }
      } finally {
        if (!isPoll) setRefreshing(false);
      }
    },
    [onUserUpdated]
  );

  useEffect(() => {
    void loadStatus(false);
  }, []);

  useEffect(() => {
    if (currentStatus !== 'PENDING' && currentStatus !== 'REVIEW_REQUIRED') return;
    const t = setInterval(() => {
      void loadStatus(true);
    }, 10000);
    return () => clearInterval(t);
  }, [currentStatus, loadStatus]);

  async function handleStartVerification() {
    if (loading) return;
    setError('');
    setLoading(true);
    try {
      const res: any = await api('/api/age-verification/session', {
        method: 'POST',
        body: JSON.stringify({
          preferredProvider: selectedProvider,
          redirectUrl: 'pookiematch://age-verification/returned',
        }),
      });
      setInRetryScreen(false);
      if (res?.user) onUserUpdated(res.user);
      setStatusData((prev) => ({
        ...(prev || {
          adultVerified: false,
          rejectionReason: null,
        }),
        adultVerified: false,
        verificationStatus: res?.verificationStatus || 'PENDING',
        provider: res?.provider || selectedProvider,
        providerVerificationReference: res?.referenceId || null,
        providerVerificationUrl: res?.verificationUrl || null,
      }));
      if (res?.verificationUrl) {
        await Linking.openURL(res.verificationUrl);
      }
    } catch (e: any) {
      setError(e?.message || 'Unable to initiate 18+ verification.');
    } finally {
      setLoading(false);
    }
  }

  async function handlePrepareRetry() {
    if (loading) return;
    setError('');
    setLoading(true);
    try {
      const res: any = await api('/api/age-verification/retry', { method: 'POST', body: '{}' });
      if (res?.user) onUserUpdated(res.user);
      setInRetryScreen(true);
      await loadStatus(false);
    } catch (e: any) {
      setError(e?.message || 'Unable to reset verification for retry.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    try {
      await api('/api/auth/logout', { method: 'POST', body: '{}' });
    } catch {
      // ignore network failure during local sign out
    }
    await setToken(null);
    onLoggedOut();
  }

  const configuredProviders = (providerConfig?.availableProviders || []).filter((p) => p.configured);

  return (
    <ScrollView
      style={[s.root, dark && s.darkRoot]}
      contentContainerStyle={{
        paddingTop: Math.max(18, insets.top + 12),
        paddingBottom: Math.max(28, insets.bottom + 18),
        paddingHorizontal: 18,
        gap: 14,
      }}
    >
      <View style={s.topRow}>
        <View style={s.brandRow}>
          <View style={s.logoSquare}>
            <Ionicons name="heart" size={18} color="#fff" />
          </View>
          <View>
            <Text style={[s.logoText, dark && s.darkText]}>PookieMatch</Text>
            <Text style={[s.subLabel, dark && s.darkMuted]}>18+ Age Assurance</Text>
          </View>
        </View>
        <Pressable onPress={handleLogout} style={[s.logoutBtn, dark && s.darkCard]}>
          <Ionicons name="log-out-outline" size={15} color={dark ? '#f8f5ff' : C.ink} />
          <Text style={[s.logoutText, dark && s.darkText]}>Sign Out</Text>
        </Pressable>
      </View>

      <View style={[s.card, dark && s.darkCard]}>
        <View style={s.cardHeader}>
          <View style={{ flex: 1 }}>
            <Text style={s.accountTag}>Account: {user?.name || 'Explorer'}</Text>
            <Text style={[s.title, dark && s.darkText]}>
              {isVerified
                ? '18+ Verification Complete'
                : inRetryScreen
                ? 'Retry 18+ Verification'
                : currentStatus === 'PENDING' || currentStatus === 'REVIEW_REQUIRED'
                ? 'Verification In Progress'
                : currentStatus === 'REJECTED'
                ? 'Verification Not Approved'
                : currentStatus === 'EXPIRED'
                ? 'Verification Expired'
                : 'Verify You Are 18+'}
            </Text>
          </View>
          <View
            style={[
              s.badge,
              isVerified
                ? s.badgeOk
                : currentStatus === 'REJECTED' || currentStatus === 'EXPIRED'
                ? s.badgeErr
                : s.badgeWarn,
            ]}
          >
            <Text style={s.badgeText}>{currentStatus}</Text>
          </View>
        </View>

        {isVerified ? (
          <View style={s.sectionGap}>
            <View style={[s.noticeBox, { borderColor: '#22c55e', backgroundColor: 'rgba(34,197,94,0.1)' }]}>
              <Ionicons name="checkmark-circle" size={22} color="#22c55e" />
              <View style={{ flex: 1 }}>
                <Text style={[s.noticeTitle, dark && s.darkText]}>Trusted 18+ Status Active</Text>
                <Text style={[s.noticeDesc, dark && s.darkMuted]}>
                  Verified via {(statusData?.provider || user?.ageVerificationProvider || 'provider').toUpperCase()}. Reference {referenceId}.
                </Text>
              </View>
            </View>
            {onContinueToApp && (
              <Pressable onPress={onContinueToApp} style={s.primaryBtn}>
                <Text style={s.primaryBtnText}>Continue to PookieMatch</Text>
              </Pressable>
            )}
          </View>
        ) : currentStatus === 'PENDING' || currentStatus === 'REVIEW_REQUIRED' ? (
          <View style={s.sectionGap}>
            <View style={[s.noticeBox, { borderColor: '#f59e0b', backgroundColor: 'rgba(245,158,11,0.1)' }]}>
              <Ionicons name="time" size={22} color="#f59e0b" />
              <View style={{ flex: 1 }}>
                <Text style={[s.noticeTitle, dark && s.darkText]}>
                  {currentStatus === 'REVIEW_REQUIRED'
                    ? 'Manual Review In Progress'
                    : 'Waiting for Provider Result'}
                </Text>
                <Text style={[s.noticeDesc, dark && s.darkMuted]}>
                  Complete the secure verification step with the provider. Dating discovery, matches, chat, sync, and live social map unlock automatically once approved.
                </Text>
                {!!referenceId && (
                  <Text style={[s.refText, dark && s.darkMuted]}>Ref: {referenceId}</Text>
                )}
              </View>
            </View>

            {!!verificationUrl && (
              <Pressable onPress={() => void Linking.openURL(verificationUrl)} style={s.primaryBtn}>
                <Ionicons name="open-outline" size={16} color="#fff" />
                <Text style={s.primaryBtnText}>Open Verification Link</Text>
              </Pressable>
            )}

            <Pressable
              disabled={refreshing}
              onPress={() => void loadStatus(true)}
              style={[s.secondaryBtn, dark && s.darkSubCard]}
            >
              {refreshing ? (
                <ActivityIndicator size="small" color={C.pink} />
              ) : (
                <Ionicons name="refresh" size={16} color={C.pink} />
              )}
              <Text style={[s.secondaryBtnText, dark && s.darkText]}>
                {refreshing ? 'Checking...' : 'Check Status'}
              </Text>
            </Pressable>

            <Pressable disabled={loading} onPress={handlePrepareRetry}>
              <Text style={s.linkText}>Restart with a fresh session</Text>
            </Pressable>
          </View>
        ) : currentStatus === 'REJECTED' && !inRetryScreen ? (
          <View style={s.sectionGap}>
            <View style={[s.noticeBox, { borderColor: '#f43f5e', backgroundColor: 'rgba(244,63,94,0.1)' }]}>
              <Ionicons name="shield-outline" size={22} color="#f43f5e" />
              <View style={{ flex: 1 }}>
                <Text style={[s.noticeTitle, dark && s.darkText]}>Verification Rejected</Text>
                <Text style={[s.noticeDesc, dark && s.darkMuted]}>
                  {rejectionReason || 'The provider could not confirm 18+ eligibility. Retry with a valid government ID.'}
                </Text>
              </View>
            </View>
            <Pressable disabled={loading} onPress={handlePrepareRetry} style={s.primaryBtn}>
              <Ionicons name="refresh" size={16} color="#fff" />
              <Text style={s.primaryBtnText}>Retry Verification</Text>
            </Pressable>
          </View>
        ) : currentStatus === 'EXPIRED' && !inRetryScreen ? (
          <View style={s.sectionGap}>
            <View style={[s.noticeBox, { borderColor: '#f59e0b', backgroundColor: 'rgba(245,158,11,0.1)' }]}>
              <Ionicons name="alert-circle" size={22} color="#f59e0b" />
              <View style={{ flex: 1 }}>
                <Text style={[s.noticeTitle, dark && s.darkText]}>Verification Expired</Text>
                <Text style={[s.noticeDesc, dark && s.darkMuted]}>
                  Your prior 18+ age verification expired. Start a fresh check to continue using dating features.
                </Text>
              </View>
            </View>
            <Pressable disabled={loading} onPress={handleStartVerification} style={s.primaryBtn}>
              <Text style={s.primaryBtnText}>
                {loading ? 'Starting...' : 'Re-Verify 18+ Now'}
              </Text>
            </Pressable>
          </View>
        ) : (
          <View style={s.sectionGap}>
            <View style={[s.noticeBox, dark && s.darkSubCard]}>
              <Ionicons name="shield-checkmark" size={22} color={C.pink} />
              <View style={{ flex: 1 }}>
                <Text style={[s.noticeTitle, dark && s.darkText]}>
                  {inRetryScreen
                    ? 'Start a Fresh 18+ Check'
                    : 'Third-Party 18+ Verification Required'}
                </Text>
                <Text style={[s.noticeDesc, dark && s.darkMuted]}>
                  Entering an age or ticking an 18+ box never bypasses verification. PookieMatch uses an external HTTPS provider and stores only the verification reference ID — never raw Aadhaar numbers or document photos.
                </Text>
              </View>
            </View>

            {providerConfig && !providerConfig.configured ? (
              <View style={[s.noticeBox, { borderColor: '#f59e0b', backgroundColor: 'rgba(245,158,11,0.12)' }]}>
                <Ionicons name="warning" size={20} color="#f59e0b" />
                <View style={{ flex: 1 }}>
                  <Text style={[s.noticeTitle, dark && s.darkText]}>
                    Verification Pending Provider Configuration
                  </Text>
                  <Text style={[s.noticeDesc, dark && s.darkMuted]}>
                    No third-party provider credentials (Persona, Veriff, or Sumsub) are configured on the server yet.
                  </Text>
                </View>
              </View>
            ) : (
              configuredProviders.length > 0 && (
                <View style={{ gap: 8 }}>
                  <Text style={[s.label, dark && s.darkMuted]}>Choose Provider</Text>
                  {configuredProviders.map((prov) => (
                    <Pressable
                      key={prov.id}
                      onPress={() => setSelectedProvider(prov.id)}
                      style={[
                        s.providerOption,
                        dark && s.darkSubCard,
                        selectedProvider === prov.id && s.providerSelected,
                      ]}
                    >
                      <Text style={[s.providerName, dark && s.darkText]}>{prov.label}</Text>
                      {prov.supportsIndia && (
                        <Text style={s.indiaBadge}>India Supported</Text>
                      )}
                    </Pressable>
                  ))}
                </View>
              )
            )}

            <Pressable
              disabled={loading || (providerConfig ? !providerConfig.configured : false)}
              onPress={handleStartVerification}
              style={[
                s.primaryBtn,
                (loading || (providerConfig ? !providerConfig.configured : false)) && {
                  opacity: 0.5,
                },
              ]}
            >
              {loading && <ActivityIndicator size="small" color="#fff" />}
              <Text style={s.primaryBtnText}>
                {loading ? 'Initiating Verification...' : 'Start 18+ Verification'}
              </Text>
            </Pressable>
          </View>
        )}

        {!!error && <Text style={s.errorText}>{error}</Text>}
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  darkRoot: { backgroundColor: '#0c0714' },
  darkCard: { backgroundColor: '#160e24', borderColor: 'rgba(236,72,153,0.24)' },
  darkSubCard: { backgroundColor: '#211536', borderColor: 'rgba(236,72,153,0.2)' },
  darkText: { color: '#f8f5ff' },
  darkMuted: { color: '#b5a6cc' },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logoSquare: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: C.pink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoText: { fontSize: 18, fontWeight: '800', color: C.ink },
  subLabel: { fontSize: 11, color: C.muted },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.white,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 11,
  },
  logoutText: { fontSize: 12, fontWeight: '700', color: C.ink },
  card: {
    backgroundColor: C.white,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 24,
    padding: 18,
    gap: 14,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  accountTag: { fontSize: 11.5, fontWeight: '700', color: C.pink },
  title: { fontSize: 21, fontWeight: '800', color: C.ink, marginTop: 2 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  badgeOk: { backgroundColor: 'rgba(34,197,94,0.16)' },
  badgeWarn: { backgroundColor: 'rgba(245,158,11,0.16)' },
  badgeErr: { backgroundColor: 'rgba(244,63,94,0.16)' },
  badgeText: { fontSize: 10.5, fontWeight: '800', color: C.pink },
  sectionGap: { gap: 12 },
  noticeBox: {
    flexDirection: 'row',
    gap: 10,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: '#fdf6fb',
  },
  noticeTitle: { fontSize: 14, fontWeight: '700', color: C.ink },
  noticeDesc: { fontSize: 12.5, color: C.muted, marginTop: 3, lineHeight: 18 },
  refText: { fontSize: 11, color: C.muted, marginTop: 4 },
  label: { fontSize: 12, fontWeight: '700', color: C.muted },
  providerOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: '#f7f1fc',
  },
  providerSelected: { borderColor: C.pink, backgroundColor: 'rgba(236,72,153,0.1)' },
  providerName: { fontSize: 13, fontWeight: '700', color: C.ink, flex: 1 },
  indiaBadge: { fontSize: 10, fontWeight: '800', color: '#10b981', marginLeft: 8 },
  primaryBtn: {
    minHeight: 46,
    borderRadius: 14,
    backgroundColor: C.pink,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  primaryBtnText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  secondaryBtn: {
    minHeight: 44,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: '#f7f1fc',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  secondaryBtnText: { fontSize: 13.5, fontWeight: '700', color: C.ink },
  linkText: { fontSize: 12.5, fontWeight: '700', color: C.purple, textDecorationLine: 'underline' },
  errorText: { color: '#dc2626', fontSize: 12.5, fontWeight: '600' },
});
