import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Appearance,
  Easing,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useColorScheme,
  useWindowDimensions,
} from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as Linking from 'expo-linking';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChatThread } from '../src/lib/ChatThread';
import { resolveMediaUri } from '../src/lib/media';
import { SafetyActions } from '../src/lib/SafetyActions';
import { AvatarStudioNative } from '../src/lib/AvatarStudioNative';
import { SyncScreen } from '../src/lib/SyncScreen';
import { ArcadeScreen } from '../src/lib/ArcadeScreen';
import { SettingsPanel } from '../src/lib/SettingsPanel';
import { MapScreen } from '../src/lib/MapScreen';
import { DiscoverProfileCard } from '../src/lib/DiscoverProfileCard';
import { useAuthenticatedSocket } from '../src/lib/useAuthenticatedSocket';
import { NativeCallOverlay } from '../src/lib/NativeCallOverlay';
import type { NativeCallStarter } from '../src/lib/NativeCallOverlay';
import {
  API_BASE_URL,
  api,
  initApiBaseUrl,
  setToken,
} from '../src/lib/api';
import {
  initSoundPreference,
  isSoundEnabled,
  playTone,
  setSoundEnabled,
} from '../src/lib/feedback';

const C = {
  pink: '#ec4899',
  pinkSoft: '#fdf2f8',
  purple: '#8b5cf6',
  bg: '#fdfaff',
  ink: '#1b1128',
  muted: '#65557a',
  line: 'rgba(147, 51, 234, 0.14)',
  white: '#ffffff',
};

const NAV_TABS: Array<{
  id: 'Discover' | 'Sync' | 'Matches' | 'Arcade' | 'Map' | 'Profile';
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { id: 'Discover', label: 'Discover', icon: 'flame' },
  { id: 'Sync', label: 'Sync', icon: 'flash' },
  { id: 'Matches', label: 'Matches', icon: 'chatbubbles' },
  { id: 'Arcade', label: 'Arcade', icon: 'game-controller' },
  { id: 'Map', label: 'Map', icon: 'map' },
  { id: 'Profile', label: 'Profile', icon: 'person' },
];

type TabName = (typeof NAV_TABS)[number]['id'] | 'Avatar';

const resolveUri = resolveMediaUri;

function getInitials(name?: string | null) {
  const parts = String(name || 'P').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'P';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

class HomeErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null; info: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null, info: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { error, info: '' };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    this.setState({ error, info: info?.componentStack || '' });
  }
  render() {
    if (this.state.error) {
      return (
        <View style={s.center}>
          <Text style={s.cardTitle}>Screen Recovery</Text>
          <Text style={s.error}>{this.state.error.message || String(this.state.error)}</Text>
          <ScalePressable style={s.primary} onPress={() => this.setState({ error: null, info: '' })}>
            <Text style={s.buttonText}>Retry</Text>
          </ScalePressable>
        </View>
      );
    }
    return this.props.children;
  }
}

function ScalePressable({
  children,
  style,
  onPress,
  disabled,
  scaleTo = 0.96,
  accessibilityRole,
  accessibilityLabel,
}: {
  children: React.ReactNode;
  style?: any;
  onPress?: () => void;
  disabled?: boolean;
  scaleTo?: number;
  accessibilityRole?: any;
  accessibilityLabel?: string;
}) {
  const scale = useRef(new Animated.Value(1)).current;

  const pressIn = () => {
    if (disabled) return;
    Animated.spring(scale, {
      toValue: scaleTo,
      useNativeDriver: true,
      speed: 35,
      bounciness: 4,
    }).start();
  };

  const pressOut = () => {
    Animated.spring(scale, {
      toValue: 1,
      useNativeDriver: true,
      speed: 28,
      bounciness: 6,
    }).start();
  };

  const flatStyle = StyleSheet.flatten(style) || {};
  const outerFlexStyle =
    flatStyle.flex !== undefined
      ? { flex: flatStyle.flex }
      : flatStyle.width !== undefined
      ? { width: flatStyle.width }
      : undefined;
  const innerStyle =
    flatStyle.flex !== undefined ? [style, { flex: undefined }] : style;

  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      onPressIn={pressIn}
      onPressOut={pressOut}
      style={outerFlexStyle}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
    >
      <Animated.View style={[innerStyle, { transform: [{ scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

function safeDateLabel(ts?: number | string) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function HomeScreen() {
  const insets = useSafeAreaInsets();
  const systemScheme = useColorScheme();
  const { width: windowWidth } = useWindowDimensions();
  const compactScreen = windowWidth < 360;
  const [user, setUser] = useState<any>(null);
  const [boot, setBoot] = useState(true);
  const [tab, setTab] = useState<TabName>('Discover');
  const [avatarReturnTab, setAvatarReturnTab] = useState<'Map' | 'Profile'>('Profile');
  const [authTheme, setAuthTheme] = useState<'bright' | 'dark' | 'system'>('system');
  const [soundOn, setSoundOn] = useState(true);

  const cityInputRef = useRef<TextInput>(null);
  const emailInputRef = useRef<TextInput>(null);
  const passInputRef = useRef<TextInput>(null);
  const ageInputRef = useRef<TextInput>(null);

  const [mode, setMode] = useState<'login' | 'register' | 'phone'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [pass, setPass] = useState('');
  const [age, setAge] = useState('22');
  const [bio, setBio] = useState('');
  const [city, setCity] = useState('Mumbai');
  const [interests, setInterests] = useState('');
  const [profilePhotos, setProfilePhotos] = useState<string[]>([]);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [countryCode, setCountryCode] = useState('+91');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpStatusMsg, setOtpStatusMsg] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [msg91Widget, setMsg91Widget] = useState<{ widgetId: string; tokenAuth: string } | null>(null);
  const [widgetReqId, setWidgetReqId] = useState<string | null>(null);
  const [pendingWidgetToken, setPendingWidgetToken] = useState<string | null>(null);
  const [googleClientId, setGoogleClientId] = useState<string>(
    () => (process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID || '').trim()
  );
  const [googleWebBridgeConfigured, setGoogleWebBridgeConfigured] = useState(false);
  const [demoLoginAllowed, setDemoLoginAllowed] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);

  const [data, setData] = useState<any>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [totalRemaining, setTotalRemaining] = useState(0);
  const [swipedCount, setSwipedCount] = useState(0);
  const [fetchingMore, setFetchingMore] = useState(false);

  const [filter, setFilter] = useState('All Vibes');
  const [wsEvent, setWsEvent] = useState<any>(null);
  const [bannerNotice, setBannerNotice] = useState<{ text: string; targetTab: TabName } | null>(
    null
  );
  const [openMatch, setOpenMatch] = useState<string | null>(null);
  const [pendingPartnerChat, setPendingPartnerChat] = useState<{
    partnerId: string;
    partnerName: string;
    matchId?: string | null;
  } | null>(null);
  const [lastPassed, setLastPassed] = useState<any>(null);
  const [matchModal, setMatchModal] = useState<{ profile: any; match: any } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [swipeHistory, setSwipeHistory] = useState<any[]>([]);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const historyLock = useRef(false);
  const loadingCursorRef = useRef<string | null>(null);
  const callStarter = useRef<NativeCallStarter | null>(null);
  const tabRef = useRef<TabName>(tab);
  const userRef = useRef<any>(user);
  tabRef.current = tab;
  userRef.current = user;

  const contentAnim = useRef(new Animated.Value(1)).current;
  const contentSlide = useRef(new Animated.Value(10)).current;
  const navIndexAnim = useRef(new Animated.Value(0)).current;
  const [navWidth, setNavWidth] = useState(0);

  const effectiveThemePref = user?.themePreference || authTheme;
  const isDark =
    effectiveThemePref === 'dark' ||
    (effectiveThemePref === 'system' && systemScheme === 'dark');

  const placeholderColor = isDark ? '#b5a6cc' : '#8c7ca3';

  useEffect(() => {
    const idx = Math.max(
      0,
      NAV_TABS.findIndex((t) => t.id === (tab === 'Avatar' ? avatarReturnTab : tab))
    );
    Animated.spring(navIndexAnim, {
      toValue: idx,
      useNativeDriver: true,
      tension: 190,
      friction: 22,
    }).start();

    contentAnim.setValue(0.35);
    contentSlide.setValue(12);
    Animated.parallel([
      Animated.timing(contentAnim, {
        toValue: 1,
        duration: 210,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(contentSlide, {
        toValue: 0,
        duration: 210,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [tab, avatarReturnTab, contentAnim, contentSlide, navIndexAnim]);

  useEffect(() => {
    try {
      if (typeof Appearance?.setColorScheme === 'function') {
        Appearance.setColorScheme(
          effectiveThemePref === 'bright'
            ? 'light'
            : effectiveThemePref === 'dark'
            ? 'dark'
            : null
        );
      }
    } catch {}
  }, [effectiveThemePref]);

  const fetchDiscoverBatch = useCallback(async (cursor?: string | null, append = false) => {
    if (append && loadingCursorRef.current === cursor) return;
    if (append) {
      setFetchingMore(true);
      loadingCursorRef.current = cursor || null;
    }
    try {
      const qs = new URLSearchParams({ limit: '15' });
      if (cursor) qs.set('cursor', cursor);
      const res: any = await api(`/api/discover?${qs.toString()}`);
      setData((prev: any) => {
        const prevProfiles: any[] = Array.isArray(prev?.profiles) ? prev.profiles : [];
        const incoming: any[] = Array.isArray(res?.profiles) ? res.profiles : [];
        if (!append) return { ...(prev || {}), ...res, profiles: incoming };
        const existing = new Set(prevProfiles.map((p) => p.id));
        const fresh = incoming.filter((p) => !existing.has(p.id));
        return { ...(prev || {}), ...res, profiles: [...prevProfiles, ...fresh] };
      });
      setNextCursor(res?.nextCursor || null);
      setHasMore(Boolean(res?.hasMore));
      if (typeof res?.totalRemaining === 'number') setTotalRemaining(res.totalRemaining);
      if (typeof res?.swipedCount === 'number') setSwipedCount(res.swipedCount);
    } catch (e: any) {
      setErr(e?.message || 'Unable to load discovery profiles');
    } finally {
      setFetchingMore(false);
    }
  }, []);

  async function refresh(t: TabName = tab) {
    if (!userRef.current) return;
    try {
      if (t === 'Discover') {
        await fetchDiscoverBatch(null, false);
        return;
      }
      const paths: Record<TabName, string> = {
        Discover: '/api/discover',
        Sync: '/api/sync/active',
        Matches: '/api/matches',
        Arcade: '/api/arcade/leaderboard',
        Map: '/api/map/friends',
        Avatar: '/api/auth/me',
        Profile: '/api/auth/me',
      };
      let x: any = await api(paths[t] || '/api/auth/me');
      if (t === 'Profile' && x?.user) {
        setUser(x.user);
        const matchData: any = await api('/api/matches').catch(() => ({ matches: [] }));
        x = { ...x, matches: Array.isArray(matchData?.matches) ? matchData.matches : [] };
      }
      if (t === 'Matches' && Array.isArray(x?.matches)) {
        setOpenMatch((cur) =>
          cur && x.matches.some((m: any) => m.id === cur) ? cur : x.matches[0]?.id || null
        );
      }
      if (x && typeof x === 'object') setData((prev: any) => ({ ...(prev || {}), ...x }));
    } catch (e: any) {
      setErr(e?.message || 'Failed to refresh');
    }
  }

  useEffect(() => {
    void initSoundPreference().then(setSoundOn);
    void initApiBaseUrl()
      .then(() => {
        void api<any>('/api/auth/providers')
          .then((p) => {
            if (!googleClientId && p?.googleClientId) {
              setGoogleClientId(String(p.googleClientId));
            }
            setGoogleWebBridgeConfigured(Boolean(p?.googleWebBridgeConfigured));
            const androidW = p?.msg91AndroidWidget || p?.msg91Widget;
            setMsg91Widget(
              androidW?.widgetId && androidW?.tokenAuth
                ? { widgetId: String(androidW.widgetId), tokenAuth: String(androidW.tokenAuth) }
                : null
            );
            setDemoLoginAllowed(Boolean(p?.demoLoginAllowed));
          })
          .catch(() => {});
        return api<any>('/api/auth/me');
      })
      .then((x: any) => {
        if (x?.user) {
          setUser(x.user);
          void api<any>('/api/auth/refresh', { method: 'POST', body: '{}' })
            .then(async (refreshed) => {
              if (refreshed?.token) await setToken(refreshed.token);
              if (refreshed?.user) setUser(refreshed.user);
            })
            .catch(() => {});
        } else {
          setUser(null);
        }
      })
      .catch(() => {})
      .finally(() => setBoot(false));
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  useEffect(() => {
    const handleIncomingUrl = (url: string) => {
      if (!url) return;
      const hashIdx = url.indexOf('#');
      const queryIdx = url.indexOf('?');
      const rawParams = hashIdx >= 0 ? url.slice(hashIdx + 1) : queryIdx >= 0 ? url.slice(queryIdx + 1) : '';
      const params = new URLSearchParams(rawParams);
      const oauthErr = params.get('error');
      if (oauthErr) {
        setErr(
          oauthErr === 'access_denied'
            ? 'Google Sign-In was cancelled.'
            : `Google Sign-In failed (${oauthErr}).`
        );
        return;
      }
      const idToken = params.get('id_token');
      if (idToken) {
        void (async () => {
          const x: any = await act('/api/auth/google', {
            idToken,
            adultConfirmed: true,
            city: city.trim() || 'Mumbai',
          });
          if (x?.token) {
            await setToken(x.token);
            setUser(x.user);
            await refresh(tabRef.current);
          }
        })();
      }
    };

    void Linking.getInitialURL()
      .then((initialUrl) => {
        if (initialUrl) handleIncomingUrl(initialUrl);
      })
      .catch(() => {});

    const sub = Linking.addEventListener('url', ({ url }) => handleIncomingUrl(url));
    return () => sub.remove();
  }, [city]);

  useEffect(() => {
    if (user) {
      setName(user.name || '');
      setBio(user.bio || '');
      setCity(user.city || '');
      setInterests(Array.isArray(user.interests) ? user.interests.join(', ') : '');
      setProfilePhotos(
        Array.isArray(user.photos)
          ? user.photos.filter((p: string) => typeof p === 'string' && !p.startsWith('data:image/svg+xml'))
          : []
      );
    }
  }, [user?.id, user?.photos]);

  useEffect(() => {
    if (user) {
      void refresh(tabRef.current);
    }
  }, [user?.id]);

  const currentProfilesCount = Array.isArray(data?.profiles) ? data.profiles.length : 0;
  useEffect(() => {
    if (
      user &&
      currentProfilesCount > 0 &&
      currentProfilesCount <= 5 &&
      hasMore &&
      nextCursor &&
      !fetchingMore
    ) {
      void fetchDiscoverBatch(nextCursor, true);
    }
  }, [user, currentProfilesCount, hasMore, nextCursor, fetchingMore, fetchDiscoverBatch]);

  const sendWsEvent = useAuthenticatedSocket(user?.id, (p: any) => {
    if (!p || typeof p !== 'object') return;
    setWsEvent(p);
    const event = String(p.event || '');
    const watchEvents = [
      'match:new',
      'chat:message',
      'sync:challenge',
      'sync:accepted',
      'sync:round_advance',
      'sync:completed',
      'sync:declined',
      'map:friend_location',
      'map:friend_stopped',
      'venue:object_collected',
      'venue:object_placed',
      'venue:object_updated',
      'venue:object_deleted',
    ];
    if (watchEvents.includes(event)) {
      if (event !== 'chat:message' || tabRef.current === 'Matches') {
        void refresh(tabRef.current);
      }
      const currentUser = userRef.current;
      const prefs = currentUser?.notificationPrefs || {};
      const enabled =
        event === 'match:new'
          ? !!prefs.matches
          : event === 'chat:message'
          ? !!prefs.messages
          : event.startsWith('sync:')
          ? !!prefs.syncChallenges
          : event.startsWith('map:') || event.startsWith('venue:')
          ? !!prefs.mapTreasures
          : false;
      const ownChatMessage =
        event === 'chat:message' && p.payload?.message?.senderId === currentUser?.id;

      if (enabled && !ownChatMessage) {
        if (event === 'sync:challenge') {
          playTone('collect');
          const challenger = p.payload?.session?.challengerName || 'Someone';
          setBannerNotice({
            text: `${challenger} sent you a Compatibility Sync challenge!`,
            targetTab: 'Sync',
          });
        } else if (event === 'sync:declined') {
          setBannerNotice({
            text: `${String(p.payload?.byName || 'Partner')} declined the Sync challenge.`,
            targetTab: 'Sync',
          });
        } else if (event === 'match:new') {
          playTone('match');
          setBannerNotice({
            text: 'New Mutual Match unlocked! Tap Open to chat or call.',
            targetTab: 'Matches',
          });
        } else if (event === 'chat:message' && tabRef.current !== 'Matches') {
          playTone('collect');
          setBannerNotice({
            text: 'New message received! Tap Open to reply.',
            targetTab: 'Matches',
          });
        }
      }
    }
  });

  async function cycleTheme() {
    const order = ['bright', 'dark', 'system'] as const;
    const next = order[(order.indexOf(effectiveThemePref as any) + 1) % order.length];
    if (!user) {
      setAuthTheme(next);
      return;
    }
    setUser((prev: any) => (prev ? { ...prev, themePreference: next } : prev));
    try {
      const r: any = await api('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ themePreference: next }),
      });
      if (r?.user) setUser(r.user);
    } catch {}
  }

  async function act(path: string, body: any, method = 'POST') {
    setBusy(true);
    setErr('');
    try {
      const x: any = await api(
        path,
        method === 'GET' ? { method } : { method, body: JSON.stringify(body) }
      );
      setData((d: any) => ({ ...(d || {}), ...(x || {}) }));
      if (!path.startsWith('/api/auth/')) {
        await refresh(tabRef.current);
      }
      return x;
    } catch (e: any) {
      setErr(e?.message || 'Request failed');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function swipe(profile: any, action: 'like' | 'pass' | 'superlike'): Promise<boolean> {
    if (!profile?.id) return false;
    setErr('');
    try {
      const result: any = await api('/api/swipes', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: profile.id, action }),
      });
      if (!result?.swipe) return false;
      if (action === 'pass') {
        playTone('pass');
        setLastPassed(profile);
      } else {
        playTone('like');
        setLastPassed(null);
      }

      setSwipedCount((c) => c + 1);
      setTotalRemaining((r) => Math.max(0, r - 1));
      setData((prev: any) => ({
        ...(prev || {}),
        profiles: (prev?.profiles || []).filter((item: any) => item?.id !== profile.id),
      }));
      if (result.matched === true && result.match) {
        playTone('match');
        setMatchModal({ profile, match: result.match });
        void api('/api/matches')
          .then((m: any) =>
            setData((prev: any) => ({ ...(prev || {}), matches: m?.matches || [] }))
          )
          .catch(() => {});
      }
      return true;
    } catch (e: any) {
      setErr(e?.message || 'Swipe save failed');
      return false;
    }
  }

  async function auth() {
    if (busy) return;
    setErr('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setErr('Please enter a valid email address.');
      return;
    }
    if (pass.length < 6) {
      setErr('Password must be at least 6 characters.');
      return;
    }
    if (mode === 'register') {
      const parsedAge = Number(age);
      if (name.trim().length < 2) {
        setErr('Please enter your first name (at least 2 characters).');
        return;
      }
      if (!Number.isInteger(parsedAge) || parsedAge < 18 || parsedAge > 99 || !adultConfirmed) {
        setErr(
          'PookieMatch is strictly restricted to adults aged 18 and above. Confirm your age to continue.'
        );
        return;
      }
    }
    const payload =
      mode === 'login'
        ? { email: email.trim(), password: pass }
        : {
            name: name.trim(),
            email: email.trim(),
            password: pass,
            age: Number(age),
            adultConfirmed,
            city: city.trim(),
          };
    const x: any = await act(
      mode === 'login' ? '/api/auth/login' : '/api/auth/register',
      payload
    );
    if (x?.token) {
      await setToken(x.token);
      setUser(x.user);
      await refresh(tabRef.current);
    }
  }

  async function sendPhoneOtp() {
    if (busy) return;
    setErr('');
    setOtpStatusMsg('');
    setPendingWidgetToken(null);
    const digits = phoneNumber.replace(/\D/g, '').replace(/^0+/, '');
    if (!/^\d{7,14}$/.test(digits)) {
      setErr('Please enter a valid mobile number.');
      return;
    }

    let activeWidget = msg91Widget;
    if (!activeWidget) {
      try {
        const p: any = await api('/api/auth/providers');
        const androidW = p?.msg91AndroidWidget || p?.msg91Widget;
        if (androidW?.widgetId && androidW?.tokenAuth) {
          activeWidget = { widgetId: String(androidW.widgetId), tokenAuth: String(androidW.tokenAuth) };
          setMsg91Widget(activeWidget);
        }
      } catch {
        // fallback below handles error cleanly
      }
    }

    if (activeWidget) {
      setBusy(true);
      try {
        const identifierDigits = `${countryCode.replace(/\D/g, '') || '91'}${digits}`;
        const isRetry = Boolean(otpSent && widgetReqId);
        const url = isRetry
          ? 'https://control.msg91.com/api/v5/widget/retryOtp'
          : 'https://control.msg91.com/api/v5/widget/sendOtpMobile';
        const resp = await fetch(url, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            tokenAuth: activeWidget.tokenAuth,
          },
          body: JSON.stringify(
            isRetry
              ? {
                  widgetId: activeWidget.widgetId,
                  tokenAuth: activeWidget.tokenAuth,
                  reqId: widgetReqId,
                  retryChannel: null,
                }
              : {
                  widgetId: activeWidget.widgetId,
                  tokenAuth: activeWidget.tokenAuth,
                  identifier: identifierDigits,
                }
          ),
        });
        const body: any = await resp.json().catch(() => ({}));
        if (!resp.ok || String(body?.type || '').toLowerCase() !== 'success') {
          const msg = String(body?.message || '');
          if (String(body?.code ?? '') === '408' || /ipblocked/i.test(msg)) {
            setResendCooldown(60);
            setErr('MSG91 temporarily throttled OTP requests from this IP (code 408: IPBlocked). Switch network or try again later.');
            return;
          }
          setErr(msg || 'Unable to deliver OTP via MSG91 SecureOTPWidgetES31.');
          return;
        }
        if (!isRetry) {
          const nextReqId =
            (typeof body?.reqId === 'string' && body.reqId) ||
            (typeof body?.data?.reqId === 'string' && body.data.reqId) ||
            (typeof body?.data?.requestId === 'string' && body.data.requestId) ||
            (typeof body?.data?.request_id === 'string' && body.data.request_id) ||
            (typeof body?.message === 'string' ? body.message : null);
          setWidgetReqId(nextReqId);
        }
        setOtpSent(true);
        setResendCooldown(60);
        setOtpStatusMsg(`OTP sent to +${identifierDigits}. Expires in 5 minutes.`);
      } catch (e: any) {
        setErr(e?.message || 'Unable to reach MSG91 widget gateway.');
      } finally {
        setBusy(false);
      }
      return;
    }

    const res: any = await act('/api/auth/otp/send', {
      countryCode,
      phone: phoneNumber,
    });
    if (res?.ok) {
      setOtpSent(true);
      setResendCooldown(res.cooldownSec || 60);
      setOtpStatusMsg(`OTP sent to ${res.phone}. Expires in 5 minutes.`);
    }
  }

  async function verifyPhoneOtp() {
    if (busy) return;
    setErr('');
    setOtpStatusMsg('');
    const cleanOtp = otpCode.trim();
    if (!pendingWidgetToken && !/^\d{4,8}$/.test(cleanOtp)) {
      setErr('Enter the verification code sent to your phone.');
      return;
    }

    const cleanPhoneDigits = phoneNumber.replace(/\D/g, '').replace(/^0+/, '');

    if (pendingWidgetToken) {
      const res: any = await act('/api/auth/otp/widget-verify', {
        accessToken: pendingWidgetToken,
        countryCode,
        phone: cleanPhoneDigits,
        name: name.trim() || undefined,
        city: city.trim() || 'Mumbai',
        age: Number(age) || 22,
        adultConfirmed,
      });
      if (res?.token) {
        setPendingWidgetToken(null);
        setWidgetReqId(null);
        setOtpSent(false);
        setOtpCode('');
        await setToken(res.token);
        userRef.current = res.user;
        setUser(res.user);
        await refresh(tabRef.current);
      }
      return;
    }

    if (msg91Widget && widgetReqId) {
      setBusy(true);
      let widgetToken = '';
      try {
        const resp = await fetch('https://control.msg91.com/api/v5/widget/verifyOtp', {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            tokenAuth: msg91Widget.tokenAuth,
          },
          body: JSON.stringify({
            widgetId: msg91Widget.widgetId,
            tokenAuth: msg91Widget.tokenAuth,
            reqId: widgetReqId,
            otp: cleanOtp,
          }),
        });
        const body: any = await resp.json().catch(() => ({}));
        widgetToken =
          body?.['access-token'] ||
          body?.accessToken ||
          body?.data?.['access-token'] ||
          body?.data?.accessToken ||
          (typeof body?.message === 'string' &&
          body.message.trim().length >= 16 &&
          !/^otp verified/i.test(body.message.trim())
            ? body.message.trim()
            : '');
        if (!resp.ok || String(body?.type || body?.status || '').toLowerCase() !== 'success' || !widgetToken) {
          setErr(body?.message || 'Incorrect or expired OTP.');
          setBusy(false);
          return;
        }
        setPendingWidgetToken(widgetToken);
      } catch (e: any) {
        setErr(e?.message || 'Unable to verify OTP with MSG91 widget.');
        setBusy(false);
        return;
      } finally {
        setBusy(false);
      }

      try {
        setBusy(true);
        const res: any = await api('/api/auth/otp/widget-verify', {
          method: 'POST',
          body: JSON.stringify({
            accessToken: widgetToken,
            countryCode,
            phone: cleanPhoneDigits,
            name: name.trim() || undefined,
            city: city.trim() || 'Mumbai',
            age: Number(age) || 22,
            adultConfirmed,
          }),
        });
        if (res?.token) {
          setPendingWidgetToken(null);
          setWidgetReqId(null);
          setOtpSent(false);
          setOtpCode('');
          await setToken(res.token);
          userRef.current = res.user;
          setUser(res.user);
          await refresh(tabRef.current);
        }
      } catch (e: any) {
        const msg = e?.message || 'Server verification failed';
        if (/already been used|invalid access-token/i.test(msg)) {
          setPendingWidgetToken(null);
        }
        setErr(msg);
      } finally {
        setBusy(false);
      }
      return;
    }

    const res: any = await act('/api/auth/otp/verify', {
      countryCode,
      phone: phoneNumber,
      code: cleanOtp,
      name: name.trim() || undefined,
      city: city.trim() || 'Mumbai',
      age: Number(age) || 22,
      adultConfirmed,
    });
    if (res?.token) {
      await setToken(res.token);
      setUser(res.user);
      await refresh(tabRef.current);
    }
  }

  async function startGoogleSignIn() {
    if (busy) return;
    setErr('');
    let bridgeReady = googleWebBridgeConfigured;
    let resolvedClientId = googleClientId;
    if (!bridgeReady) {
      setBusy(true);
      try {
        const p: any = await api('/api/auth/providers');
        bridgeReady = Boolean(p?.googleWebBridgeConfigured);
        if (bridgeReady) setGoogleWebBridgeConfigured(true);
        if (!resolvedClientId && p?.googleClientId) {
          resolvedClientId = String(p.googleClientId);
          setGoogleClientId(resolvedClientId);
        }
      } catch (e: any) {
        setBusy(false);
        setErr(
          e?.message ||
            'Unable to reach backend to start Google Sign-In. Please wait 15 seconds while the server wakes up and try again.'
        );
        return;
      } finally {
        setBusy(false);
      }
    }
    if (bridgeReady) {
      try {
        await Linking.openURL(`${API_BASE_URL}/api/auth/google/start?platform=mobile`);
      } catch {
        setErr('Unable to open Google Sign-In in your browser.');
      }
      return;
    }
    if (!resolvedClientId) {
      setErr(
        'Google Sign-In requires GOOGLE_WEB_CLIENT_ID & GOOGLE_WEB_CLIENT_SECRET on Render (recommended) or EXPO_PUBLIC_GOOGLE_CLIENT_ID + GOOGLE_ANDROID_CLIENT_ID.'
      );
      return;
    }
    const redirectUri = Linking.createURL('auth/google');
    const nonce = Math.random().toString(36).slice(2);
    const authUrl =
      'https://accounts.google.com/o/oauth2/v2/auth?' +
      new URLSearchParams({
        client_id: resolvedClientId,
        redirect_uri: redirectUri,
        response_type: 'id_token',
        scope: 'openid email profile',
        nonce,
        prompt: 'select_account',
      }).toString();
    try {
      await Linking.openURL(authUrl);
    } catch {
      setErr('Unable to open Google Sign-In in your browser.');
    }
  }

  function rewindLastPass() {
    if (!lastPassed) return;
    playTone('click');
    setData((prev: any) => ({
      ...(prev || {}),
      profiles: [
        lastPassed,
        ...(prev?.profiles || []).filter((p: any) => p?.id !== lastPassed.id),
      ],
    }));
    setLastPassed(null);
  }

  async function openSwipeHistory() {
    if (historyLock.current) return;
    historyLock.current = true;
    setHistoryOpen(true);
    setHistoryBusy(true);
    setErr('');
    try {
      const result: any = await api('/api/swipes/history');
      setSwipeHistory(Array.isArray(result?.history) ? result.history : []);
    } catch (e: any) {
      setErr(e?.message || 'Could not load swipe history');
    } finally {
      historyLock.current = false;
      setHistoryBusy(false);
    }
  }

  async function demoLogin(account: 'soniya' | 'rohan') {
    if (busy) return;
    const result: any = await act('/api/auth/demo-login', { account });
    if (result?.token) {
      await setToken(result.token);
      setUser(result.user);
      await refresh(tabRef.current);
    }
  }

  async function persistProfilePhotos(nextPhotos: string[]) {
    const trimmed = nextPhotos.slice(0, 6);
    setProfilePhotos(trimmed);
    setPhotoBusy(true);
    setErr('');
    try {
      const res: any = await api('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ photos: trimmed }),
      });
      if (res?.user) {
        setUser(res.user);
      } else if (user) {
        setUser({ ...user, photos: trimmed });
      }
      playTone('click');
    } catch (e: any) {
      setErr(e?.message || 'Could not save photos');
    } finally {
      setPhotoBusy(false);
    }
  }

  async function addProfilePhotos(fromCamera: boolean) {
    if (photoBusy) return;
    const remaining = 6 - profilePhotos.length;
    if (remaining <= 0) {
      setErr('Maximum 6 photos allowed. Remove one to add another.');
      return;
    }
    setErr('');
    try {
      if (fromCamera) {
        const camPerm = await ImagePicker.requestCameraPermissionsAsync();
        if (camPerm.status !== 'granted') {
          setErr('Allow camera access to take a profile photo.');
          return;
        }
        const shot = await ImagePicker.launchCameraAsync({
          mediaTypes: ['images'],
          quality: 0.55,
          base64: true,
        });
        if (shot.canceled || !shot.assets?.[0]?.base64) return;
        const asset = shot.assets[0];
        const mime = asset.mimeType || 'image/jpeg';
        await persistProfilePhotos([
          ...profilePhotos,
          `data:${mime};base64,${asset.base64}`,
        ]);
        return;
      }

      const libPerm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (libPerm.status !== 'granted') {
        setErr('Allow photo library access to add profile photos.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: remaining,
        quality: 0.55,
        base64: true,
      });
      if (res.canceled || !Array.isArray(res.assets) || res.assets.length === 0) return;
      const picked = res.assets
        .filter((a) => Boolean(a.base64))
        .map((a) => `data:${a.mimeType || 'image/jpeg'};base64,${a.base64}`)
        .slice(0, remaining);
      if (picked.length > 0) {
        await persistProfilePhotos([...profilePhotos, ...picked]);
      }
    } catch (e: any) {
      setErr(e?.message || 'Could not pick profile photos');
    }
  }

  async function handleSaveProfile() {
    const parsedInterests = interests
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    const x = await act(
      '/api/profile',
      { name, bio, city, interests: parsedInterests, photos: profilePhotos },
      'PATCH'
    );
    if (x) {
      setUser(x.user || { ...user, name, bio, city, interests: parsedInterests, photos: profilePhotos });
      setProfileSaved(true);
      setTimeout(() => setProfileSaved(false), 2500);
    }
  }

  async function toggleGhostMode() {
    if (user?.locationPrivacy?.sharingEnabled && !user?.locationPrivacy?.ghostMode) {
      try {
        const res: any = await api('/api/map/location/stop', { method: 'POST', body: '{}' });
        if (res?.locationPrivacy) {
          setUser({ ...user, locationPrivacy: res.locationPrivacy });
        }
      } catch (e: any) {
        setErr(e?.message || 'Could not enable Ghost Mode');
      }
    }
  }

  async function confirmDeleteAccount() {
    setBusy(true);
    setErr('');
    try {
      await api('/api/profile', { method: 'DELETE' });
      await setToken(null);
      setData({});
      setOpenMatch(null);
      setConfirmDelete(false);
      setUser(null);
    } catch (e: any) {
      setErr(e?.message || 'Could not delete account');
    } finally {
      setBusy(false);
    }
  }

  if (boot) {
    return (
      <View style={[s.center, isDark && s.darkRoot]}>
        <View style={s.logoSquare}>
          <Ionicons name="heart" size={22} color="#fff" />
        </View>
        <ActivityIndicator size="large" color={C.pink} />
        <Text style={[s.logoText, isDark && s.darkText]}>PookieMatch</Text>
        <Text style={[s.muted, isDark && s.darkMuted]}>Loading PookieMatch 2.0…</Text>
      </View>
    );
  }

  if (!user) {
    return (
      <KeyboardAvoidingView
        style={[s.root, isDark && s.darkRoot]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <ScrollView
          contentContainerStyle={[
            s.auth,
            isDark && s.darkRoot,
            {
              paddingTop: Math.max(18, insets.top + 12),
              paddingBottom: Math.max(28, insets.bottom + 18),
            },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {/* Auth Top Bar */}
          <View style={s.authTopBar}>
            <View style={s.brandRow}>
              <View style={s.logoSquare}>
                <Ionicons name="heart" size={18} color="#fff" />
              </View>
              <Text style={[s.logoText, isDark && s.darkText]}>PookieMatch</Text>
            </View>
            <Pressable
              onPress={cycleTheme}
              style={[s.themePill, isDark && s.darkCard]}
              accessibilityLabel="Toggle theme"
            >
              <Ionicons
                name={
                  effectiveThemePref === 'dark'
                    ? 'moon'
                    : effectiveThemePref === 'bright'
                    ? 'sunny'
                    : 'contrast'
                }
                size={15}
                color={C.pink}
              />
              <Text style={[s.themePillText, isDark && s.darkText]}>
                {effectiveThemePref === 'bright'
                  ? 'Bright'
                  : effectiveThemePref === 'dark'
                  ? 'Dark'
                  : 'System'}
              </Text>
            </Pressable>
          </View>

          {/* Hero Card Matching Website */}
          <View style={[s.heroCard, isDark && s.darkHeroCard]}>
            <Text style={s.heroOverline}>Verified 18+ Social Dating & 3D Exploration</Text>
            <Text style={[s.heroTitle, isDark && s.darkText]}>
              Swipe, Sync live with a match, and hunt 3D treasures together.
            </Text>
            <Text style={[s.heroSub, isDark && s.darkMuted]}>
              Experience unlimited cursor-backed discovery, real-time two-device Compatibility Sync,
              live chat & WebRTC calling, five playable Arcade games, and a privacy-first 3D Social
              Map.
            </Text>

            {demoLoginAllowed && (
              <>
                <Text style={[s.demoLabel, isDark && s.darkMuted]}>
                  Explorer Test Accounts (18+ Verification Required)
                </Text>
                <View style={[s.demoRow, compactScreen && { flexDirection: 'column' }]}>
                  <ScalePressable
                    disabled={busy}
                    onPress={() => demoLogin('soniya')}
                    style={[s.demoCard, isDark && s.darkCard]}
                  >
                    <Image
                      source={require('../assets/images/demo_portrait_soniya_1797514955562.jpg')}
                      style={s.demoPhoto}
                    />
                    <View style={s.demoMeta}>
                      <Text style={[s.demoTitle, isDark && s.darkText]} numberOfLines={2}>
                        Sign in as Soniya
                      </Text>
                      <Text style={[s.demoSub, isDark && s.darkMuted]}>Test 1 · Age 22</Text>
                    </View>
                  </ScalePressable>

                  <ScalePressable
                    disabled={busy}
                    onPress={() => demoLogin('rohan')}
                    style={[s.demoCard, isDark && s.darkCard]}
                  >
                    <Image
                      source={require('../assets/images/demo_portrait_rohan_1797514956221.jpg')}
                      style={s.demoPhoto}
                    />
                    <View style={s.demoMeta}>
                      <Text style={[s.demoTitle, isDark && s.darkText]} numberOfLines={2}>
                        Sign in as Rohan
                      </Text>
                      <Text style={[s.demoSub, isDark && s.darkMuted]}>Test 2 · Age 24</Text>
                    </View>
                  </ScalePressable>
                </View>
              </>
            )}
          </View>

          {/* Responsive Segmented Auth Card */}
          <View style={[s.authCard, isDark && s.darkCard]}>
            <View style={[s.segmentedTrack, isDark && s.darkSubCard]}>
              <Pressable
                onPress={() => {
                  setMode('login');
                  setErr('');
                }}
                style={[s.segmentedTab, mode === 'login' && s.segmentedTabActive]}
              >
                <Text
                  style={[
                    s.segmentedText,
                    isDark && s.darkMuted,
                    mode === 'login' && s.segmentedTextActive,
                  ]}
                >
                  Sign In
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setMode('register');
                  setAdultConfirmed(false);
                  setErr('');
                }}
                style={[s.segmentedTab, mode === 'register' && s.segmentedTabActive]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    s.segmentedText,
                    isDark && s.darkMuted,
                    mode === 'register' && s.segmentedTextActive,
                  ]}
                >
                  Create 18+
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setMode('phone');
                  setErr('');
                  setOtpStatusMsg('');
                }}
                style={[s.segmentedTab, mode === 'phone' && s.segmentedTabActive]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    s.segmentedText,
                    isDark && s.darkMuted,
                    mode === 'phone' && s.segmentedTextActive,
                  ]}
                >
                  Phone OTP
                </Text>
              </Pressable>
            </View>

            {mode === 'phone' ? (
              <>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 6, marginTop: 10 }}
                >
                  {['+91', '+1', '+44', '+61', '+971', '+65'].map((cc) => (
                    <Pressable
                      key={cc}
                      onPress={() => setCountryCode(cc)}
                      style={[
                        s.chip,
                        { marginTop: 0, paddingVertical: 6, paddingHorizontal: 11 },
                        isDark && s.darkSubCard,
                        countryCode === cc && s.chipOn,
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: '700',
                          color: countryCode === cc ? '#fff' : isDark ? '#f8f5ff' : C.ink,
                        }}
                      >
                        {cc}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>

                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <View style={[s.countryBadge, isDark && s.darkInput]}>
                    <Text style={[s.countryBadgeText, isDark && s.darkText]}>{countryCode}</Text>
                  </View>
                  <TextInput
                    style={[s.input, { flex: 1 }, isDark && s.darkInput]}
                    placeholder="Mobile Number"
                    placeholderTextColor={placeholderColor}
                    keyboardType="phone-pad"
                    value={phoneNumber}
                    onChangeText={(v) => {
                      setPhoneNumber(v);
                      if (err) setErr('');
                    }}
                  />
                </View>

                {otpSent && (
                  <>
                    <TextInput
                      style={[s.input, { letterSpacing: 4, fontWeight: '700' }, isDark && s.darkInput]}
                      placeholder="Enter OTP code"
                      placeholderTextColor={placeholderColor}
                      keyboardType="number-pad"
                      maxLength={8}
                      value={otpCode}
                      onChangeText={(v) => {
                        setOtpCode(v);
                        if (err) setErr('');
                      }}
                    />
                    <TextInput
                      style={[s.input, isDark && s.darkInput]}
                      placeholder="First Name (required for new account)"
                      placeholderTextColor={placeholderColor}
                      value={name}
                      onChangeText={setName}
                    />
                    <Pressable
                      onPress={() => {
                        setAdultConfirmed((v) => !v);
                        if (err) setErr('');
                      }}
                      style={[s.consent, isDark && s.darkSubCard]}
                    >
                      <Switch
                        value={adultConfirmed}
                        onValueChange={setAdultConfirmed}
                        trackColor={{ false: '#d4cde0', true: C.pink }}
                        thumbColor={C.white}
                      />
                      <Text style={[s.consentText, isDark && s.darkMuted]}>
                        I confirm I am at least 18 years old.
                      </Text>
                    </Pressable>
                  </>
                )}

                {!!otpStatusMsg && (
                  <Text style={{ color: '#15803d', fontSize: 12.5, marginTop: 10, fontWeight: '600' }}>
                    {otpStatusMsg}
                  </Text>
                )}

                {!!err && <Text style={s.error}>{err}</Text>}

                {!otpSent ? (
                  <ScalePressable
                    disabled={busy}
                    style={[s.primary, busy && { opacity: 0.72 }]}
                    onPress={sendPhoneOtp}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      {busy && <ActivityIndicator size="small" color="#fff" />}
                      <Text style={s.buttonText}>{busy ? 'Sending OTP…' : 'Send OTP'}</Text>
                    </View>
                  </ScalePressable>
                ) : (
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
                    <ScalePressable
                      disabled={busy}
                      style={[s.primary, { marginTop: 0, flex: 1 }, busy && { opacity: 0.72 }]}
                      onPress={verifyPhoneOtp}
                    >
                      <Text style={s.buttonText}>{busy ? 'Verifying…' : 'Verify OTP'}</Text>
                    </ScalePressable>
                    <ScalePressable
                      disabled={busy || resendCooldown > 0}
                      style={[
                        s.secondary,
                        isDark && s.darkSubCard,
                        { flex: 0, paddingHorizontal: 12 },
                        (busy || resendCooldown > 0) && { opacity: 0.55 },
                      ]}
                      onPress={sendPhoneOtp}
                    >
                      <Text style={[s.linkCompact, isDark && s.darkText]}>
                        {resendCooldown > 0 ? `${resendCooldown}s` : 'Resend'}
                      </Text>
                    </ScalePressable>
                  </View>
                )}
              </>
            ) : (
              <>
                {mode === 'register' && (
                  <View style={[s.twoCol, compactScreen && { flexDirection: 'column' }]}>
                    <TextInput
                      style={[s.input, { flex: 1, minWidth: 130 }, isDark && s.darkInput]}
                      placeholder="First Name"
                      placeholderTextColor={placeholderColor}
                      value={name}
                      onChangeText={(v) => {
                        setName(v);
                        if (err) setErr('');
                      }}
                      autoCapitalize="words"
                      returnKeyType="next"
                      onSubmitEditing={() => cityInputRef.current?.focus()}
                    />
                    <TextInput
                      ref={cityInputRef}
                      style={[s.input, { flex: 1, minWidth: 130 }, isDark && s.darkInput]}
                      placeholder="City"
                      placeholderTextColor={placeholderColor}
                      value={city}
                      onChangeText={(v) => {
                        setCity(v);
                        if (err) setErr('');
                      }}
                      returnKeyType="next"
                      onSubmitEditing={() => emailInputRef.current?.focus()}
                    />
                  </View>
                )}

                <TextInput
                  ref={emailInputRef}
                  style={[s.input, isDark && s.darkInput]}
                  placeholder="Email Address"
                  placeholderTextColor={placeholderColor}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                  value={email}
                  onChangeText={(v) => {
                    setEmail(v);
                    if (err) setErr('');
                  }}
                  returnKeyType="next"
                  onSubmitEditing={() => passInputRef.current?.focus()}
                />

                <View style={s.passwordRow}>
                  <TextInput
                    ref={passInputRef}
                    style={[s.input, s.passwordInput, isDark && s.darkInput]}
                    placeholder="Password (at least 6 characters)"
                    placeholderTextColor={placeholderColor}
                    secureTextEntry={!showPassword}
                    value={pass}
                    onChangeText={(v) => {
                      setPass(v);
                      if (err) setErr('');
                    }}
                    autoCapitalize="none"
                    returnKeyType={mode === 'login' ? 'go' : 'next'}
                    onSubmitEditing={() => {
                      if (mode === 'login') {
                        void auth();
                      } else {
                        ageInputRef.current?.focus();
                      }
                    }}
                  />
                  <ScalePressable
                    accessibilityRole="button"
                    accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                    style={[s.passwordToggle, isDark && s.darkInput]}
                    onPress={() => setShowPassword((value) => !value)}
                  >
                    <Ionicons
                      name={showPassword ? 'eye-off' : 'eye'}
                      size={18}
                      color={isDark ? '#f8f5ff' : C.purple}
                    />
                  </ScalePressable>
                </View>

                {mode === 'register' && (
                  <>
                    <TextInput
                      ref={ageInputRef}
                      style={[s.input, isDark && s.darkInput]}
                      placeholder="Age (Strictly 18+)"
                      placeholderTextColor={placeholderColor}
                      keyboardType="number-pad"
                      value={age}
                      onChangeText={(v) => {
                        setAge(v);
                        if (err) setErr('');
                      }}
                      returnKeyType="done"
                    />
                    <Pressable
                      onPress={() => {
                        setAdultConfirmed((v) => !v);
                        if (err) setErr('');
                      }}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: adultConfirmed }}
                      style={[s.consent, isDark && s.darkSubCard]}
                    >
                      <Switch
                        value={adultConfirmed}
                        onValueChange={(v) => {
                          setAdultConfirmed(v);
                          if (err) setErr('');
                        }}
                        trackColor={{ false: '#d4cde0', true: C.pink }}
                        thumbColor={C.white}
                      />
                      <Text style={[s.consentText, isDark && s.darkMuted]}>
                        I confirm I am at least 18 years old and agree to keep location sharing explicit
                        and respectful.
                      </Text>
                    </Pressable>
                  </>
                )}

                {!!err && <Text style={s.error}>{err}</Text>}

                <ScalePressable
                  disabled={busy}
                  style={[s.primary, busy && { opacity: 0.72 }]}
                  onPress={auth}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    {busy && <ActivityIndicator size="small" color="#fff" />}
                    <Text style={s.buttonText}>
                      {busy
                        ? mode === 'login'
                          ? 'Signing in…'
                          : 'Creating account…'
                        : mode === 'login'
                        ? 'Sign In'
                        : 'Verify 18+ & Create Account'}
                    </Text>
                  </View>
                </ScalePressable>
              </>
            )}

            <View style={s.orRow}>
              <View style={[s.orLine, isDark && { backgroundColor: 'rgba(236,72,153,0.2)' }]} />
              <Text style={[s.muted, isDark && s.darkMuted, { marginTop: 0, fontSize: 11 }]}>OR</Text>
              <View style={[s.orLine, isDark && { backgroundColor: 'rgba(236,72,153,0.2)' }]} />
            </View>

            <ScalePressable
              disabled={busy}
              onPress={startGoogleSignIn}
              style={[s.googleBtn, isDark && s.darkSubCard, busy && { opacity: 0.65 }]}
            >
              <View style={s.googleBadge}>
                <Text style={s.googleG}>G</Text>
              </View>
              <Text style={[s.googleBtnText, isDark && s.darkText]}>Continue with Google</Text>
            </ScalePressable>

            <Pressable
              onPress={() => {
                const nextMode = mode === 'login' ? 'register' : 'login';
                setMode(nextMode);
                if (nextMode === 'register') setAdultConfirmed(false);
                setErr('');
              }}
              style={s.authSwitchFooter}
            >
              <Text style={[s.muted, isDark && s.darkMuted, { fontSize: 12.5, textAlign: 'center' }]}>
                {mode === 'login' ? 'New here? ' : 'Already have an account? '}
                <Text style={{ color: C.pink, fontWeight: '800' }}>
                  {mode === 'login' ? 'Create 18+ Account' : 'Sign In'}
                </Text>
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  const profiles: any[] = Array.isArray(data?.profiles) ? data.profiles.filter(Boolean) : [];
  const matches: any[] = Array.isArray(data?.matches) ? data.matches.filter(Boolean) : [];

  const matchesFilter = (p: any) =>
    [...(Array.isArray(p?.interests) ? p.interests : []), p?.bio || '']
      .join(' ')
      .toLowerCase()
      .includes(String(filter || '').toLowerCase());

  const orderedProfiles =
    filter === 'All Vibes'
      ? profiles
      : [...profiles.filter(matchesFilter), ...profiles.filter((p: any) => !matchesFilter(p))];

  const currentProfile = orderedProfiles[0] || null;
  const nextProfile = orderedProfiles[1] || null;

  const activeMatch =
    matches.find((m) => m.id === openMatch) ||
    (!pendingPartnerChat ? matches[0] || null : null);

  const tabSlotWidth = navWidth > 0 ? navWidth / NAV_TABS.length : 0;
  const indicatorTranslateX = Animated.multiply(navIndexAnim, tabSlotWidth);
  const userPhoto = resolveUri(user?.photos?.[0]);

  return (
    <View style={[s.root, tab === 'Map' ? { backgroundColor: '#06070b' } : isDark && s.darkRoot]}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar style={tab === 'Map' || isDark ? 'light' : 'dark'} />

      {/* Clean 3-Zone Header Matching Website (hidden on full-screen Snap Map) */}
      {tab !== 'Map' && (
        <View
          style={[
            s.header,
            isDark && s.darkHeader,
            { paddingTop: Math.max(14, insets.top + 8) },
          ]}
        >
          <Pressable
            onPress={() => {
              setTab('Discover');
              void refresh('Discover');
            }}
            style={s.brandRow}
          >
            <View style={s.logoSquare}>
              <Ionicons name="heart" size={18} color="#fff" />
            </View>
            <Text style={[s.logoText, isDark && s.darkText]}>PookieMatch</Text>
          </Pressable>

        <View style={s.headerRight}>
          <Pressable
            onPress={() => {
              const next = !soundOn;
              setSoundOn(next);
              void setSoundEnabled(next).then(() => {
                if (next && isSoundEnabled()) playTone('click');
              });
            }}
            accessibilityLabel={soundOn ? 'Mute sound effects' : 'Enable sound effects'}
            style={[s.headerIconBtn, isDark && s.darkSubCard]}
          >
            <Ionicons
              name={soundOn ? 'volume-high' : 'volume-mute'}
              size={16}
              color={soundOn ? C.pink : isDark ? '#b5a6cc' : C.muted}
            />
          </Pressable>

          <Pressable
            onPress={cycleTheme}
            accessibilityLabel="Switch theme"
            style={[s.headerIconBtn, isDark && s.darkSubCard]}
          >
            <Ionicons
              name={
                effectiveThemePref === 'dark'
                  ? 'moon'
                  : effectiveThemePref === 'bright'
                  ? 'sunny'
                  : 'contrast'
              }
              size={16}
              color={C.pink}
            />
          </Pressable>

          <Pressable
            onPress={() => {
              setTab('Profile');
              void refresh('Profile');
            }}
            style={[s.pointsPillBtn, isDark && s.darkSubCard]}
          >
            {userPhoto ? (
              <Image source={{ uri: userPhoto }} style={s.headerAvatar} />
            ) : (
              <View style={s.headerAvatarFallback}>
                <Text style={s.headerAvatarInitials}>{getInitials(user?.name)}</Text>
              </View>
            )}
            <Text style={[s.pointsPillText, isDark && s.darkText]}>
              {user?.points ?? 0} pts
            </Text>
          </Pressable>
        </View>
      </View>
      )}

      {/* Global Real-Time Notification Banner */}
      {bannerNotice && (
        <View style={s.banner}>
          <Text style={s.bannerText} numberOfLines={2}>
            {bannerNotice.text}
          </Text>
          <View style={s.bannerActions}>
            <Pressable
              onPress={() => {
                const target = bannerNotice.targetTab;
                setBannerNotice(null);
                setTab(target);
                void refresh(target);
              }}
              style={s.bannerOpenBtn}
            >
              <Text style={s.bannerOpenText}>Open</Text>
            </Pressable>
            <Pressable onPress={() => setBannerNotice(null)} style={{ padding: 4 }}>
              <Ionicons name="close" size={16} color="rgba(255,255,255,0.85)" />
            </Pressable>
          </View>
        </View>
      )}

      {tab === 'Map' ? (
        <View style={{ flex: 1, paddingBottom: 56 + insets.bottom }}>
          <MapScreen
            user={user}
            onUserUpdated={setUser}
            onOpenAvatarStudio={() => {
              setAvatarReturnTab('Map');
              setTab('Avatar');
            }}
            onMessagePartner={(partnerId, partnerName) => {
              const foundMatch = matches.find((m: any) => m?.otherUser?.id === partnerId);
              setPendingPartnerChat({
                partnerId,
                partnerName,
                matchId: foundMatch?.id || null,
              });
              if (foundMatch?.id) setOpenMatch(foundMatch.id);
              setTab('Matches');
              void refresh('Matches');
            }}
            dark={isDark}
            event={wsEvent}
            sendWsEvent={sendWsEvent}
          />
        </View>
      ) : (
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <Animated.View
          style={{
            opacity: contentAnim,
            transform: [{ translateY: contentSlide }],
          }}
        >
          {!!err && <Text style={s.error}>{err}</Text>}

          {tab === 'Discover' && (
            <>
              <View style={s.discoverHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.sectionTitle, isDark && s.darkText]}>Unlimited Discover</Text>
                  <Text style={[s.sectionSub, isDark && s.darkMuted]}>
                    {totalRemaining} profiles remaining · {swipedCount} swiped
                  </Text>
                </View>

                <View style={s.discoverTopBtns}>
                  {lastPassed && (
                    <ScalePressable onPress={rewindLastPass} style={s.rewindBtn}>
                      <Ionicons name="arrow-undo" size={14} color="#d97706" />
                      <Text style={s.rewindText}>Rewind</Text>
                    </ScalePressable>
                  )}
                  <ScalePressable
                    onPress={() => void openSwipeHistory()}
                    style={[s.historyBtn, isDark && s.darkCard]}
                  >
                    <Ionicons name="time-outline" size={15} color={C.pink} />
                    <Text style={[s.historyBtnText, isDark && s.darkText]}>History</Text>
                  </ScalePressable>
                </View>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={s.chipRow}
              >
                {['All Vibes', 'Coffee', 'Music', 'Arcade', 'Travel', 'Food'].map((x) => (
                  <ScalePressable
                    key={x}
                    onPress={() => setFilter(x)}
                    style={[s.chip, isDark && s.darkCard, filter === x && s.chipOn]}
                  >
                    <Text
                      style={[
                        s.chipText,
                        filter === x ? s.buttonText : [s.chipInactiveText, isDark && s.darkMuted],
                      ]}
                    >
                      {x}
                    </Text>
                  </ScalePressable>
                ))}
              </ScrollView>

              {currentProfile ? (
                <DiscoverProfileCard
                  key={currentProfile.id}
                  profile={currentProfile}
                  nextProfile={nextProfile}
                  dark={isDark}
                  busy={busy}
                  onSwipe={(action) => swipe(currentProfile, action)}
                  onAction={(action) => swipe(currentProfile, action)}
                  onSync={() => {
                    setTab('Sync');
                    void act('/api/sync/challenge', {
                      targetUserId: currentProfile.id,
                      thresholdPercent: 60,
                    });
                  }}
                />
              ) : busy ? (
                <View style={[s.emptyDiscoverCard, isDark && s.darkCard]}>
                  <ActivityIndicator color={C.pink} />
                  <Text style={[s.muted, isDark && s.darkMuted]}>Loading discovery queue…</Text>
                </View>
              ) : (
                <View style={[s.emptyDiscoverCard, isDark && s.darkCard]}>
                  <View style={s.emptyIconWrap}>
                    <Ionicons name="sparkles" size={28} color={C.pink} />
                  </View>
                  <Text style={[s.cardTitle, isDark && s.darkText, { textAlign: 'center' }]}>
                    You have explored every eligible profile!
                  </Text>
                  <Text style={[s.muted, isDark && s.darkMuted, { textAlign: 'center' }]}>
                    Your swipe history is preserved on the server so profiles will not repeat.
                  </Text>
                  <ScalePressable
                    onPress={() => void fetchDiscoverBatch(null, false)}
                    style={s.primary}
                  >
                    <Text style={s.buttonText}>Check for New Profiles</Text>
                  </ScalePressable>
                </View>
              )}
            </>
          )}

          {tab === 'Sync' && (
            <SyncScreen
              dark={isDark}
              user={user}
              profiles={profiles}
              matches={matches}
              event={wsEvent}
              onStartCall={(target, callMode) => callStarter.current?.(target, callMode)}
              onOpenChat={(partnerId, partnerName, matchId) => {
                setPendingPartnerChat({ partnerId, partnerName, matchId });
                if (matchId) setOpenMatch(matchId);
                setTab('Matches');
              }}
            />
          )}

          {tab === 'Matches' && (
            <>
              <Text style={[s.sectionTitle, isDark && s.darkText]}>Matches & Chat</Text>
              <Text style={[s.sectionSub, isDark && s.darkMuted]}>
                Real-time messaging, image sharing, and WebRTC audio/video calling.
              </Text>

              {/* Horizontal Match Switcher Strip (Matches Website Mobile View) */}
              {matches.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={s.matchStrip}
                >
                  {matches.map((m: any) => {
                    const active = activeMatch?.id === m.id;
                    const photo = resolveUri(m?.otherUser?.photos?.[0]);
                    return (
                      <Pressable
                        key={m.id}
                        onPress={() => {
                          setPendingPartnerChat(null);
                          setOpenMatch(m.id);
                        }}
                        style={[
                          s.matchPill,
                          isDark && s.darkCard,
                          active && s.matchPillActive,
                        ]}
                      >
                        {photo ? (
                          <Image source={{ uri: photo }} style={s.matchPillAvatar} />
                        ) : (
                          <View style={s.matchPillFallback}>
                            <Ionicons name="heart" size={14} color={C.pink} />
                          </View>
                        )}
                        <Text style={[s.matchPillName, isDark && s.darkText]}>
                          {m?.otherUser?.name || 'Match'}
                        </Text>
                        {m?.otherUser?.online && <View style={s.onlineDot} />}
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}

              {activeMatch ? (
                <ChatThread
                  matchId={activeMatch.id}
                  userId={user.id}
                  partnerId={activeMatch.otherUser?.id}
                  partnerName={activeMatch.otherUser?.name || 'Match'}
                  partnerPhoto={activeMatch.otherUser?.photos?.[0]}
                  partnerOnline={activeMatch.otherUser?.online}
                  isMatch
                  event={wsEvent}
                  sendWsEvent={sendWsEvent}
                  dark={isDark}
                  onStartCall={(target, callMode) => callStarter.current?.(target, callMode)}
                  onMatchRemoved={() => {
                    setOpenMatch(null);
                    void refresh('Matches');
                  }}
                />
              ) : pendingPartnerChat ? (
                <ChatThread
                  matchId={pendingPartnerChat.matchId || pendingPartnerChat.partnerId}
                  userId={user.id}
                  partnerId={pendingPartnerChat.partnerId}
                  partnerName={pendingPartnerChat.partnerName}
                  isMatch={false}
                  event={wsEvent}
                  sendWsEvent={sendWsEvent}
                  dark={isDark}
                  onStartCall={(target, callMode) => callStarter.current?.(target, callMode)}
                  onMatchRemoved={() => {
                    setPendingPartnerChat(null);
                    void refresh('Matches');
                  }}
                />
              ) : (
                <View style={[s.card, isDark && s.darkCard, { alignItems: 'center', padding: 26 }]}>
                  <Ionicons name="chatbubbles-outline" size={34} color={C.pink} />
                  <Text style={[s.cardTitle, isDark && s.darkText]}>No matches yet</Text>
                  <Text style={[s.muted, isDark && s.darkMuted, { textAlign: 'center' }]}>
                    Swipe right or complete a Compatibility Sync to unlock matches!
                  </Text>
                  <ScalePressable
                    onPress={() => {
                      setTab('Discover');
                      void refresh('Discover');
                    }}
                    style={s.primary}
                  >
                    <Text style={s.buttonText}>Discover People</Text>
                  </ScalePressable>
                </View>
              )}
            </>
          )}

          {tab === 'Arcade' && (
            <ArcadeScreen
              dark={isDark}
              userPoints={user?.points ?? 0}
              onOpenSync={() => {
                setTab('Sync');
                void refresh('Sync');
              }}
              onPoints={(points: number, badges: string[]) => setUser({ ...user, points, badges })}
            />
          )}

          {tab === 'Avatar' && (
            <>
              <Pressable
                onPress={() => setTab(avatarReturnTab)}
                style={[s.backPill, isDark && s.darkCard]}
              >
                <Ionicons name="arrow-back" size={16} color={C.purple} />
                <Text style={s.linkCompact}>Back to {avatarReturnTab}</Text>
              </Pressable>
              <AvatarStudioNative
                dark={isDark}
                user={user}
                onSaved={(updated: any) => setUser(updated)}
              />
            </>
          )}

          {tab === 'Profile' && (
            <>
              {/* Top Profile Summary Card Matching Website */}
              <View style={[s.card, isDark && s.darkCard]}>
                <View style={s.profileSummaryRow}>
                  {userPhoto ? (
                    <Image source={{ uri: userPhoto }} style={s.profileHeroAvatar} />
                  ) : (
                    <View style={[s.profileHeroAvatar, s.avatarInitialsBox]}>
                      <Text style={s.profileHeroInitials}>{getInitials(user?.name)}</Text>
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={[s.profileHeroName, isDark && s.darkText]}>
                      {user?.name}, {user?.age}
                    </Text>
                    <Text style={[s.sectionSub, isDark && s.darkMuted]}>
                      {user?.city || 'Nearby'} ·{' '}
                      {user?.age >= 18 ? '18+ Verified' : '18+ Only'} ·{' '}
                      {user?.activityStatus?.emoji || '✨'}{' '}
                      {user?.activityStatus?.label || 'Exploring'}
                    </Text>
                    <View style={s.statBadgesRow}>
                      <View style={s.statBadge}>
                        <Ionicons name="trophy" size={13} color="#f59e0b" />
                        <Text style={[s.statBadgeText, { color: '#f59e0b' }]}>
                          {user?.points ?? 0} pts
                        </Text>
                      </View>
                      <View style={s.statBadge}>
                        <Ionicons name="ribbon" size={13} color={C.pink} />
                        <Text style={[s.statBadgeText, { color: C.pink }]}>
                          {Array.isArray(user?.badges) ? user.badges.length : 0} badges
                        </Text>
                      </View>
                      <Text style={[s.statTreasures, isDark && s.darkMuted]}>
                        {Array.isArray(user?.treasureInventory) ? user.treasureInventory.length : 0}{' '}
                        treasures
                      </Text>
                    </View>
                  </View>
                </View>

                <ScalePressable
                  onPress={() => {
                    setAvatarReturnTab('Profile');
                    setTab('Avatar');
                  }}
                  style={s.primary}
                >
                  <Text style={s.buttonText}>Customize 3D Avatar</Text>
                </ScalePressable>
              </View>

              {/* Edit Profile Card */}
              <View style={[s.card, isDark && s.darkCard]}>
                <Text style={[s.cardTitle, isDark && s.darkText]}>Edit Profile</Text>

                {/* Multi-Photo Gallery (2-6 Photos) */}
                <View style={s.photoSectionHead}>
                  <Text style={[s.photoSectionTitle, isDark && s.darkText]}>
                    Profile Photos ({profilePhotos.length}/6)
                  </Text>
                  <Text style={[s.muted, isDark && s.darkMuted, { fontSize: 11 }]}>
                    Add 2 or more photos · tap ★ to set main
                  </Text>
                </View>

                <View style={s.photoGrid}>
                  {profilePhotos.map((uri, idx) => {
                    const resolved = resolveUri(uri);
                    if (!resolved) return null;
                    return (
                      <View key={`my-photo-${idx}`} style={s.photoTile}>
                        <Image source={{ uri: resolved }} style={s.photoTileImg} resizeMode="cover" />
                        {idx === 0 ? (
                          <View style={s.mainPhotoBadge}>
                            <Text style={s.mainPhotoBadgeText}>Main</Text>
                          </View>
                        ) : (
                          <Pressable
                            onPress={() => {
                              const reordered = [
                                profilePhotos[idx],
                                ...profilePhotos.filter((_, i) => i !== idx),
                              ];
                              void persistProfilePhotos(reordered);
                            }}
                            accessibilityLabel={`Make photo ${idx + 1} main`}
                            style={s.makeMainBtn}
                          >
                            <Ionicons name="star" size={12} color="#fff" />
                          </Pressable>
                        )}
                        <Pressable
                          onPress={() => {
                            const next = profilePhotos.filter((_, i) => i !== idx);
                            void persistProfilePhotos(next);
                          }}
                          accessibilityLabel={`Remove photo ${idx + 1}`}
                          style={s.removePhotoBtn}
                        >
                          <Ionicons name="close" size={13} color="#fff" />
                        </Pressable>
                      </View>
                    );
                  })}

                  {profilePhotos.length < 6 && (
                    <Pressable
                      disabled={photoBusy}
                      onPress={() => void addProfilePhotos(false)}
                      style={[s.addPhotoTile, isDark && s.darkSubCard, photoBusy && { opacity: 0.6 }]}
                    >
                      {photoBusy ? (
                        <ActivityIndicator size="small" color={C.pink} />
                      ) : (
                        <>
                          <Ionicons name="images-outline" size={22} color={C.pink} />
                          <Text style={s.addPhotoText}>Add Photos</Text>
                        </>
                      )}
                    </Pressable>
                  )}
                </View>

                <View style={s.photoActionRow}>
                  <ScalePressable
                    disabled={photoBusy || profilePhotos.length >= 6}
                    onPress={() => void addProfilePhotos(false)}
                    style={[
                      s.photoActionBtn,
                      isDark && s.darkSubCard,
                      (photoBusy || profilePhotos.length >= 6) && { opacity: 0.55 },
                    ]}
                  >
                    <Ionicons name="add-circle-outline" size={16} color={C.pink} />
                    <Text style={[s.photoActionText, isDark && s.darkText]}>
                      Pick 2+ from Gallery
                    </Text>
                  </ScalePressable>
                  <ScalePressable
                    disabled={photoBusy || profilePhotos.length >= 6}
                    onPress={() => void addProfilePhotos(true)}
                    style={[
                      s.photoActionBtn,
                      isDark && s.darkSubCard,
                      (photoBusy || profilePhotos.length >= 6) && { opacity: 0.55 },
                    ]}
                  >
                    <Ionicons name="camera-outline" size={16} color={C.purple} />
                    <Text style={[s.photoActionText, isDark && s.darkText]}>Take Photo</Text>
                  </ScalePressable>
                </View>

                <TextInput
                  style={[s.input, isDark && s.darkInput]}
                  placeholder="Display Name"
                  placeholderTextColor={placeholderColor}
                  value={name}
                  onChangeText={setName}
                />
                <TextInput
                  style={[s.input, isDark && s.darkInput]}
                  placeholder="City"
                  placeholderTextColor={placeholderColor}
                  value={city}
                  onChangeText={setCity}
                />
                <TextInput
                  style={[s.input, { minHeight: 74, textAlignVertical: 'top' }, isDark && s.darkInput]}
                  placeholder="Bio"
                  placeholderTextColor={placeholderColor}
                  value={bio}
                  onChangeText={setBio}
                  multiline
                />
                <TextInput
                  style={[s.input, isDark && s.darkInput]}
                  placeholder="Interests (comma separated)"
                  placeholderTextColor={placeholderColor}
                  value={interests}
                  onChangeText={setInterests}
                />
                <ScalePressable
                  disabled={busy}
                  style={[s.primary, busy && { opacity: 0.65 }]}
                  onPress={() => void handleSaveProfile()}
                >
                  <Text style={s.buttonText}>
                    {busy ? 'Saving…' : profileSaved ? 'Saved!' : 'Save Changes'}
                  </Text>
                </ScalePressable>
              </View>

              <SettingsPanel
                dark={isDark}
                user={user}
                onUpdated={(updated: any) => setUser(updated)}
              />

              {/* Location & Privacy Ghost Mode Card */}
              <View style={[s.card, isDark && s.darkCard]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Ionicons name="shield-checkmark" size={18} color="#10b981" />
                  <Text style={[s.cardTitle, isDark && s.darkText, { marginTop: 0 }]}>
                    Location & Privacy
                  </Text>
                </View>
                <Text style={[s.muted, isDark && s.darkMuted]}>
                  Status:{' '}
                  <Text style={{ fontWeight: '800' }}>
                    {user?.locationPrivacy?.sharingEnabled && !user?.locationPrivacy?.ghostMode
                      ? 'Sharing live foreground location with mutual friends'
                      : 'Ghost Mode (Location OFF)'}
                  </Text>
                </Text>
                {user?.locationPrivacy?.sharingEnabled && !user?.locationPrivacy?.ghostMode && (
                  <ScalePressable onPress={() => void toggleGhostMode()} style={s.ghostBtn}>
                    <Ionicons name="eye-off" size={15} color="#d97706" />
                    <Text style={s.ghostBtnText}>Turn On Ghost Mode Now</Text>
                  </ScalePressable>
                )}
              </View>

              <SafetyActions
                dark={isDark}
                users={[
                  ...profiles,
                  ...matches.map((m: any) => ({
                    id: m?.otherUser?.id,
                    name: m?.otherUser?.name || 'Match',
                  })),
                ]}
                blockedIds={Array.isArray(user?.blockedUserIds) ? user.blockedUserIds : []}
                onChanged={(ids: string[], action?: 'block' | 'unblock', targetUserId?: string) => {
                  setUser({ ...user, blockedUserIds: ids });
                  if (action === 'block' && targetUserId) {
                    const active = matches.find((m: any) => m?.id === openMatch);
                    if (active?.otherUser?.id === targetUserId) setOpenMatch(null);
                    void refresh('Matches');
                  }
                }}
              />

              <View style={s.accountBtnsRow}>
                <ScalePressable
                  style={[s.secondary, isDark && s.darkCard]}
                  onPress={async () => {
                    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
                    await setToken(null);
                    setUser(null);
                  }}
                >
                  <Text style={[s.linkCompact, isDark && s.darkText]}>Log Out</Text>
                </ScalePressable>

                {!confirmDelete ? (
                  <ScalePressable
                    style={[s.deleteOutlineBtn, isDark && s.darkCard]}
                    onPress={() => setConfirmDelete(true)}
                  >
                    <Text style={{ color: '#f43f5e', fontWeight: '700', fontSize: 13 }}>
                      Delete
                    </Text>
                  </ScalePressable>
                ) : (
                  <ScalePressable style={s.deleteConfirmBtn} onPress={() => void confirmDeleteAccount()}>
                    <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>
                      Confirm Delete
                    </Text>
                  </ScalePressable>
                )}
              </View>
            </>
          )}
        </Animated.View>
      </ScrollView>
      )}

      {/* Mutual Match Celebration Modal Matching Website */}
      {matchModal && (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setMatchModal(null)}
        >
          <View style={s.modalBackdrop}>
            <View style={[s.matchModalCard, isDark && s.darkCard]}>
              <View style={s.matchHeartBadge}>
                <Ionicons name="heart" size={32} color="#fff" />
              </View>
              <Text style={[s.matchModalTitle, isDark && s.darkText]}>
                It's a Mutual Match!
              </Text>
              <Text style={[s.muted, isDark && s.darkMuted, { textAlign: 'center' }]}>
                You and {matchModal.profile?.name} liked each other.
              </Text>

              {resolveUri(matchModal.profile?.photos?.[0]) && (
                <Image
                  source={{ uri: resolveUri(matchModal.profile.photos[0])! }}
                  style={s.matchModalPhoto}
                />
              )}

              <View style={s.matchModalRow}>
                <ScalePressable
                  onPress={() => {
                    const id = matchModal.match?.id;
                    setMatchModal(null);
                    if (id) setOpenMatch(id);
                    setTab('Matches');
                    void refresh('Matches');
                  }}
                  style={[s.primary, { marginTop: 0, flex: 1 }]}
                >
                  <Text style={s.buttonText}>Message</Text>
                </ScalePressable>

                <ScalePressable
                  onPress={() => {
                    const target = matchModal;
                    setMatchModal(null);
                    callStarter.current?.(
                      { id: target.profile.id, name: target.profile.name },
                      'audio'
                    );
                  }}
                  style={s.matchAudioBtn}
                >
                  <Ionicons name="call" size={16} color="#10b981" />
                  <Text style={s.matchAudioText}>Audio</Text>
                </ScalePressable>

                <ScalePressable
                  onPress={() => {
                    const target = matchModal;
                    setMatchModal(null);
                    callStarter.current?.(
                      { id: target.profile.id, name: target.profile.name },
                      'video'
                    );
                  }}
                  style={s.matchVideoBtn}
                >
                  <Ionicons name="videocam" size={16} color={C.purple} />
                  <Text style={s.matchVideoText}>Video</Text>
                </ScalePressable>
              </View>

              <Pressable onPress={() => setMatchModal(null)} style={s.keepSwipingBtn}>
                <Text style={[s.keepSwipingText, isDark && s.darkText]}>Keep Swiping</Text>
              </Pressable>
            </View>
          </View>
        </Modal>
      )}

      {/* Swipe History Modal */}
      {historyOpen && (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setHistoryOpen(false)}
        >
          <View style={s.modalBackdrop}>
            <View style={[s.card, isDark && s.darkCard, { maxHeight: '80%' }]}>
              <View style={s.modalHeader}>
                <Text style={[s.cardTitle, isDark && s.darkText, { marginTop: 0 }]}>
                  Swipe History
                </Text>
                <Pressable onPress={() => setHistoryOpen(false)}>
                  <Ionicons name="close" size={22} color={isDark ? '#f8f5ff' : C.ink} />
                </Pressable>
              </View>
              {historyBusy ? (
                <ActivityIndicator color={C.pink} style={{ margin: 20 }} />
              ) : swipeHistory.length ? (
                <ScrollView>
                  {swipeHistory.map((item: any, idx: number) => (
                    <View
                      key={item?.id || `hist-${idx}`}
                      style={[s.historyRow, isDark && { borderColor: 'rgba(236,72,153,0.16)' }]}
                    >
                      {item?.targetPhoto ? (
                        <Image
                          source={{ uri: resolveUri(item.targetPhoto)! }}
                          style={s.historyAvatar}
                        />
                      ) : (
                        <View style={s.historyAvatarFallback} />
                      )}
                      <View style={{ flex: 1 }}>
                        <Text style={[s.historyName, isDark && s.darkText]}>
                          {item?.targetName || 'Unknown'}
                        </Text>
                        <Text style={[s.muted, isDark && s.darkMuted, { fontSize: 12 }]}>
                          {String(item?.action || '').toUpperCase()} · {safeDateLabel(item?.createdAt)}
                        </Text>
                      </View>
                    </View>
                  ))}
                </ScrollView>
              ) : (
                <Text
                  style={[s.muted, isDark && s.darkMuted, { padding: 16, textAlign: 'center' }]}
                >
                  No swipes recorded yet.
                </Text>
              )}
            </View>
          </View>
        </Modal>
      )}

      {/* 6-Tab Mobile Bottom Navigation Bar with Icons Matching Website */}
      <View
        style={[
          s.nav,
          isDark && s.darkHeader,
          tab === 'Map' && { backgroundColor: '#0b0c12', borderColor: 'rgba(255,255,255,0.12)' },
          { paddingBottom: Math.max(10, insets.bottom + 6) },
        ]}
        onLayout={(e) => setNavWidth(e.nativeEvent.layout.width)}
      >
        {navWidth > 0 && (
          <Animated.View
            pointerEvents="none"
            style={[
              s.navIndicator,
              {
                width: tabSlotWidth - 8,
                transform: [{ translateX: Animated.add(indicatorTranslateX, 4) }],
                backgroundColor: isDark ? 'rgba(236,72,153,0.18)' : C.pinkSoft,
              },
            ]}
          />
        )}
        {NAV_TABS.map((x) => {
          const active = tab === x.id || (tab === 'Avatar' && avatarReturnTab === x.id);
          const tint = active ? C.pink : isDark ? '#b5a6cc' : C.muted;
          return (
            <Pressable
              key={x.id}
              style={s.navItem}
              onPress={() => {
                setTab(x.id);
                void refresh(x.id);
              }}
            >
              <Ionicons name={x.icon} size={17} color={tint} />
              <Text
                numberOfLines={1}
                style={{
                  color: tint,
                  fontSize: 10,
                  fontWeight: active ? '800' : '600',
                  marginTop: 2,
                }}
              >
                {x.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <NativeCallOverlay event={wsEvent} sendWsEvent={sendWsEvent} starterRef={callStarter} />
    </View>
  );
}

export default function Home() {
  return (
    <SafeAreaProvider>
      <HomeErrorBoundary>
        <HomeScreen />
      </HomeErrorBoundary>
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  darkRoot: { backgroundColor: '#0c0714' },
  darkCard: { backgroundColor: '#160e24', borderColor: 'rgba(236,72,153,0.24)' },
  darkSubCard: { backgroundColor: '#211536', borderColor: 'rgba(236,72,153,0.2)' },
  darkHeroCard: {
    backgroundColor: 'rgba(236,72,153,0.08)',
    borderColor: 'rgba(236,72,153,0.24)',
  },
  darkInput: {
    backgroundColor: '#211536',
    borderColor: 'rgba(236,72,153,0.24)',
    color: '#f8f5ff',
  },
  darkHeader: { backgroundColor: '#160e24', borderColor: 'rgba(236,72,153,0.24)' },
  darkText: { color: '#f8f5ff' },
  darkMuted: { color: '#b5a6cc' },
  root: { flex: 1, backgroundColor: C.bg },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: C.bg,
    padding: 20,
  },
  logoSquare: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: C.pink,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: C.pink,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.28,
    shadowRadius: 6,
    elevation: 3,
  },
  logoText: { fontSize: 19, fontWeight: '800', color: C.ink, letterSpacing: -0.3 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  header: {
    paddingHorizontal: 16,
    paddingTop: 48,
    paddingBottom: 12,
    backgroundColor: C.white,
    borderBottomWidth: 1,
    borderColor: C.line,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: '#f7f1fc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pointsPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: '#f7f1fc',
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  headerAvatar: { width: 24, height: 24, borderRadius: 7, backgroundColor: '#fde7f3' },
  headerAvatarFallback: {
    width: 24,
    height: 24,
    borderRadius: 7,
    backgroundColor: C.pink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerAvatarInitials: { color: '#fff', fontSize: 10, fontWeight: '800' },
  pointsPillText: { fontSize: 12, fontWeight: '800', color: C.ink },
  banner: {
    backgroundColor: C.pink,
    paddingHorizontal: 14,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  bannerText: { color: '#fff', fontSize: 12, fontWeight: '600', flex: 1 },
  bannerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  bannerOpenBtn: {
    backgroundColor: 'rgba(255,255,255,0.22)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  bannerOpenText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  auth: {
    flexGrow: 1,
    paddingHorizontal: 18,
    paddingTop: 46,
    paddingBottom: 38,
    backgroundColor: C.bg,
    gap: 14,
  },
  authTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  themePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.white,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 11,
  },
  themePillText: { fontSize: 12, fontWeight: '700', color: C.ink },
  heroCard: {
    borderRadius: 24,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: 'rgba(236,72,153,0.06)',
    padding: 18,
  },
  heroOverline: { fontSize: 12, fontWeight: '700', color: C.pink },
  heroTitle: { fontSize: 24, fontWeight: '800', color: C.ink, marginTop: 6, lineHeight: 30 },
  heroSub: { fontSize: 13, color: C.muted, marginTop: 8, lineHeight: 19 },
  demoLabel: { fontSize: 12, fontWeight: '700', color: C.muted, marginTop: 16 },
  demoRow: { flexDirection: 'row', gap: 10, marginTop: 9 },
  demoCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    padding: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.white,
    minHeight: 68,
  },
  demoPhoto: { width: 40, height: 40, borderRadius: 11 },
  demoMeta: { flex: 1, minWidth: 0 },
  demoTitle: { fontSize: 12.5, fontWeight: '700', color: C.ink, lineHeight: 16 },
  demoSub: { fontSize: 11, color: C.muted, marginTop: 2 },
  authCard: {
    backgroundColor: C.white,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: C.line,
    padding: 16,
  },
  segmentedTrack: {
    flexDirection: 'row',
    backgroundColor: '#f7f1fc',
    borderRadius: 13,
    padding: 4,
    marginBottom: 4,
  },
  segmentedTab: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  segmentedTabActive: { backgroundColor: C.pink },
  segmentedText: { fontSize: 12, fontWeight: '700', color: C.muted },
  segmentedTextActive: { color: '#fff' },
  authSwitchFooter: { marginTop: 12, paddingVertical: 4, alignItems: 'center' },
  orRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 },
  orLine: { flex: 1, height: 1, backgroundColor: C.line },
  googleBtn: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.white,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  googleBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  googleG: { fontSize: 14, fontWeight: '900', color: '#4285F4' },
  googleBtnText: { fontSize: 14, fontWeight: '700', color: C.ink },
  countryBadge: {
    marginTop: 10,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: '#f7f1fc',
    borderRadius: 13,
    paddingHorizontal: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countryBadgeText: { fontSize: 14, fontWeight: '800', color: C.ink },
  twoCol: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  content: { padding: 16, paddingBottom: 116 },
  sectionTitle: { fontSize: 22, fontWeight: '800', color: C.ink },
  sectionSub: { fontSize: 12.5, color: C.muted, marginTop: 2 },
  discoverHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  discoverTopBtns: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  rewindBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(245,158,11,0.45)',
    backgroundColor: 'rgba(245,158,11,0.12)',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  rewindText: { color: '#d97706', fontSize: 12, fontWeight: '700' },
  historyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.white,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  historyBtnText: { fontSize: 12, fontWeight: '700', color: C.ink },
  emptyDiscoverCard: {
    marginTop: 14,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.white,
    padding: 28,
    alignItems: 'center',
    gap: 10,
  },
  emptyIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: 'rgba(236,72,153,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  matchStrip: { gap: 8, paddingVertical: 12 },
  matchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.white,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  matchPillActive: {
    borderColor: C.pink,
    backgroundColor: 'rgba(236,72,153,0.12)',
  },
  matchPillAvatar: { width: 28, height: 28, borderRadius: 9, backgroundColor: '#fde7f3' },
  matchPillFallback: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: '#fde7f3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  matchPillName: { fontSize: 12.5, fontWeight: '700', color: C.ink },
  onlineDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#10b981' },
  backPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.white,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 8,
  },
  profileSummaryRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  profileHeroAvatar: {
    width: 68,
    height: 68,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: C.pink,
  },
  avatarInitialsBox: {
    backgroundColor: '#fde7f3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileHeroInitials: { fontSize: 22, fontWeight: '800', color: C.pink },
  photoSectionHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    marginBottom: 8,
    flexWrap: 'wrap',
    gap: 4,
  },
  photoSectionTitle: { fontSize: 13, fontWeight: '800', color: C.ink },
  photoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 10,
  },
  photoTile: {
    width: 92,
    height: 118,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#fde7f3',
    position: 'relative',
  },
  photoTileImg: { width: '100%', height: '100%' },
  mainPhotoBadge: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    backgroundColor: C.pink,
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  mainPhotoBadgeText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  makeMainBtn: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(139, 92, 246, 0.88)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  removePhotoBtn: {
    position: 'absolute',
    right: 6,
    top: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(18, 10, 30, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addPhotoTile: {
    width: 92,
    height: 118,
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: C.pink,
    backgroundColor: '#fdf2f8',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    padding: 6,
  },
  addPhotoText: { color: C.pink, fontSize: 11, fontWeight: '800', textAlign: 'center' },
  photoActionRow: { flexDirection: 'row', gap: 8, marginBottom: 4 },
  photoActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: '#f7f1fc',
    borderRadius: 12,
    paddingVertical: 9,
    paddingHorizontal: 10,
  },
  photoActionText: { fontSize: 12, fontWeight: '700', color: C.ink },
  profileHeroName: { fontSize: 20, fontWeight: '800', color: C.ink },
  statBadgesRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 6 },
  statBadge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  statBadgeText: { fontSize: 12, fontWeight: '800' },
  statTreasures: { fontSize: 12, color: C.muted },
  ghostBtn: {
    marginTop: 12,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(245,158,11,0.14)',
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 12,
  },
  ghostBtnText: { color: '#d97706', fontSize: 12.5, fontWeight: '700' },
  accountBtnsRow: { flexDirection: 'row', gap: 10, marginTop: 16 },
  deleteOutlineBtn: {
    borderWidth: 1,
    borderColor: 'rgba(244,63,94,0.35)',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.white,
  },
  deleteConfirmBtn: {
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#e11d48',
  },
  input: {
    backgroundColor: '#f7f1fc',
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 12,
    color: C.ink,
    fontSize: 14.5,
  },
  passwordRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  passwordInput: { flex: 1, marginTop: 0 },
  passwordToggle: {
    backgroundColor: '#f7f1fc',
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  consent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 14,
    backgroundColor: '#faf5ff',
  },
  consentText: { flex: 1, color: C.muted, fontSize: 12.5, lineHeight: 18 },
  primary: {
    backgroundColor: C.pink,
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 14,
  },
  buttonText: { color: C.white, fontWeight: '700', fontSize: 14 },
  linkCompact: { color: C.purple, fontWeight: '700', fontSize: 13 },
  muted: { color: C.muted, marginTop: 4, fontSize: 13.5, lineHeight: 19 },
  error: { color: '#dc2626', marginTop: 10, fontSize: 13 },
  card: {
    backgroundColor: C.white,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: C.line,
    padding: 16,
    marginTop: 14,
  },
  cardTitle: { fontSize: 18, fontWeight: '800', color: C.ink, marginTop: 4 },
  secondary: {
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.white,
    flex: 1,
  },
  chipRow: { paddingVertical: 6, gap: 8, marginTop: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: C.white,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.line,
  },
  chipOn: { backgroundColor: C.pink, borderColor: C.pink },
  chipText: { fontSize: 12.5, fontWeight: '700' },
  chipInactiveText: { color: C.muted, fontSize: 12.5, fontWeight: '700' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(12,6,20,0.68)',
    justifyContent: 'center',
    padding: 20,
  },
  matchModalCard: {
    backgroundColor: C.white,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: 'rgba(236,72,153,0.4)',
    padding: 24,
    alignItems: 'center',
    gap: 14,
  },
  matchHeartBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: C.pink,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: C.pink,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 5,
  },
  matchModalTitle: { fontSize: 24, fontWeight: '800', color: C.ink, textAlign: 'center' },
  matchModalPhoto: {
    width: 112,
    height: 112,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: C.pink,
  },
  matchModalRow: { flexDirection: 'row', gap: 8, width: '100%' },
  matchAudioBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.45)',
    backgroundColor: 'rgba(16,185,129,0.1)',
    paddingHorizontal: 13,
    paddingVertical: 12,
  },
  matchAudioText: { color: '#10b981', fontWeight: '700', fontSize: 12.5 },
  matchVideoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(139,92,246,0.45)',
    backgroundColor: 'rgba(139,92,246,0.1)',
    paddingHorizontal: 13,
    paddingVertical: 12,
  },
  matchVideoText: { color: C.purple, fontWeight: '700', fontSize: 12.5 },
  keepSwipingBtn: {
    width: '100%',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.line,
    paddingVertical: 12,
    alignItems: 'center',
  },
  keepSwipingText: { fontSize: 14, fontWeight: '600', color: C.ink },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: C.line,
  },
  historyAvatar: { width: 46, height: 46, borderRadius: 12 },
  historyAvatarFallback: { width: 46, height: 46, borderRadius: 12, backgroundColor: '#fde7f3' },
  historyName: { fontSize: 14.5, fontWeight: '700', color: C.ink },
  nav: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: C.white,
    borderTopWidth: 1,
    borderColor: C.line,
    paddingTop: 7,
    paddingBottom: 22,
    flexDirection: 'row',
    alignItems: 'center',
  },
  navIndicator: {
    position: 'absolute',
    top: 6,
    height: 44,
    borderRadius: 14,
  },
  navItem: {
    flex: 1,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
});
