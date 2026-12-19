import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Flame,
  Gamepad2,
  Heart,
  Map as MapIcon,
  MessageCircle,
  Phone,
  User,
  Video,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { apiFetch, getStoredToken, getWebSocketUrl, setStoredToken } from './lib/api';
import { isSoundEnabled, playTone, setSoundEnabled } from './lib/feedback';
import { ThemeProvider } from './context/ThemeContext';
import { ThemeSwitcher } from './components/ThemeSwitcher';
import { AuthGate } from './components/AuthGate';
import { AgeVerificationFlow } from './components/AgeVerificationFlow';
import { DiscoverView } from './components/DiscoverView';
import { CompatibilitySyncView } from './components/CompatibilitySyncView';
import {
  ChatAndCallView,
  type IncomingCallState,
  type PendingCallRequest,
  type PendingPartnerChat,
} from './components/ChatAndCallView';
import { ArcadeView } from './components/ArcadeView';
import { SocialMapView } from './components/SocialMapView';
import { AvatarStudio } from './components/AvatarStudio';
import { ProfileSettingsView } from './components/ProfileSettingsView';
import type { SyncSession, ThemeMode, UserProfile } from './types';

type TabId = 'discover' | 'sync' | 'chat' | 'arcade' | 'map' | 'avatar' | 'profile';

interface WsPacket {
  event: string;
  payload: Record<string, unknown>;
  ts: number;
}

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  const [showVerificationSuccess, setShowVerificationSuccess] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>('discover');
  const [activeSyncSession, setActiveSyncSession] = useState<SyncSession | null>(null);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [pendingPartnerChat, setPendingPartnerChat] = useState<PendingPartnerChat | null>(null);
  const [pendingCallRequest, setPendingCallRequest] = useState<PendingCallRequest | null>(null);
  const [autoAcceptIncoming, setAutoAcceptIncoming] = useState(false);
  const [wsLastEvent, setWsLastEvent] = useState<WsPacket | null>(null);
  const [incomingCall, setIncomingCall] = useState<IncomingCallState | null>(null);
  const [bannerNotice, setBannerNotice] = useState<{ text: string; targetTab: TabId } | null>(null);
  const [soundOn, setSoundOn] = useState<boolean>(() => isSoundEnabled());

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);

  useEffect(() => {
    apiFetch<{ user: UserProfile; token?: string }>('/api/auth/me')
      .then((res) => {
        if (res.token && !getStoredToken()) {
          setStoredToken(res.token);
        }
        setUser(res.user);
        // Refresh sliding session expiry in the background
        apiFetch<{ user: UserProfile; token?: string }>('/api/auth/refresh', { method: 'POST' })
          .then((refreshed) => {
            if (refreshed.token) setStoredToken(refreshed.token);
            if (refreshed.user) setUser(refreshed.user);
          })
          .catch(() => {});
      })
      .catch(() => setUser(null))
      .finally(() => setBooting(false));
  }, []);

  const connectWs = useCallback(() => {
    if (!user) return;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) return;

    const ws = new WebSocket(getWebSocketUrl());
    wsRef.current = ws;

    ws.onmessage = (ev) => {
      try {
        const packet = JSON.parse(ev.data) as WsPacket;
        setWsLastEvent(packet);

        if (packet.event === 'sync:challenge') {
          const session = packet.payload.session as SyncSession;
          setActiveSyncSession(session);
          playTone('collect');
          setBannerNotice({
            text: `${session.challengerName} sent you a Compatibility Sync challenge!`,
            targetTab: 'sync',
          });
        } else if (
          packet.event === 'sync:accepted' ||
          packet.event === 'sync:round_advance' ||
          packet.event === 'sync:completed'
        ) {
          const session = packet.payload.session as SyncSession;
          setActiveSyncSession(session);
          if (packet.event === 'sync:completed' && session.matched) {
            playTone('match');
          }
        } else if (packet.event === 'sync:declined') {
          setActiveSyncSession(null);
          setBannerNotice({
            text: `${String(packet.payload.byName || 'Partner')} declined the Sync challenge.`,
            targetTab: 'sync',
          });
        } else if (packet.event === 'match:new') {
          playTone('match');
          setBannerNotice({ text: 'New Mutual Match unlocked! Tap Open to chat or call.', targetTab: 'chat' });
        } else if (packet.event === 'call:offer') {
          playTone('match');
          setIncomingCall({
            fromUserId: String(packet.payload.fromUserId),
            fromName: String(packet.payload.fromName || 'Match'),
            mode: packet.payload.mode === 'video' ? 'video' : 'audio',
            offer: packet.payload.offer as RTCSessionDescriptionInit,
          });
        } else if (packet.event === 'call:end' || packet.event === 'call:decline') {
          setIncomingCall(null);
          setAutoAcceptIncoming(false);
        } else if (packet.event === 'age_verification:updated') {
          apiFetch<{ user: UserProfile }>('/api/auth/me')
            .then((r) => {
              if (r.user) {
                if (r.user.adultVerified && r.user.verificationStatus === 'VERIFIED') {
                  setShowVerificationSuccess(true);
                }
                setUser(r.user);
              }
            })
            .catch(() => {});
        }
      } catch {
        // ignore invalid frames
      }
    };

    ws.onclose = () => {
      wsRef.current = null;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = window.setTimeout(() => {
        connectWs();
      }, 2500);
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user) {
      wsRef.current?.close();
      wsRef.current = null;
      return;
    }
    connectWs();
    return () => {
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [user?.id, connectWs]);

  const sendWsEvent = useCallback((event: string, payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ event, payload }));
    }
  }, []);

  const handlePersistTheme = useCallback(
    (mode: ThemeMode) => {
      if (!user) return;
      apiFetch('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ themePreference: mode }),
      }).catch(() => {});
    },
    [user]
  );

  async function handleStartSyncFromDiscover(targetUserId: string) {
    try {
      const res = await apiFetch<{ session: SyncSession }>('/api/sync/challenge', {
        method: 'POST',
        body: JSON.stringify({ targetUserId, thresholdPercent: 60 }),
      });
      setActiveSyncSession(res.session);
      setActiveTab('sync');
    } catch {
      setActiveTab('sync');
    }
  }

  function handleOpenPartnerChat(opts: { matchId?: string | null; partnerId: string; partnerName: string }) {
    setSelectedMatchId(opts.matchId || null);
    setPendingPartnerChat({ partnerId: opts.partnerId, partnerName: opts.partnerName, matchId: opts.matchId });
    setActiveTab('chat');
  }

  function handleStartCallFromAnywhere(opts: PendingCallRequest) {
    setSelectedMatchId(opts.matchId || null);
    setPendingPartnerChat({ partnerId: opts.partnerId, partnerName: opts.partnerName, matchId: opts.matchId });
    setPendingCallRequest(opts);
    setActiveTab('chat');
  }

  const navItems: Array<{ id: TabId; label: string; icon: typeof Flame }> = [
    { id: 'discover', label: 'Discover', icon: Flame },
    { id: 'sync', label: 'Sync', icon: Zap },
    { id: 'chat', label: 'Matches', icon: MessageCircle },
    { id: 'arcade', label: 'Arcade', icon: Gamepad2 },
    { id: 'map', label: 'Map', icon: MapIcon },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  const isAdultVerified = Boolean(
    user?.adultVerified && user?.verificationStatus === 'VERIFIED'
  );

  const handleAgeVerificationUpdate = useCallback((updated: UserProfile) => {
    setUser((prev) => {
      const wasVerified = Boolean(prev?.adultVerified && prev?.verificationStatus === 'VERIFIED');
      const nowVerified = Boolean(updated.adultVerified && updated.verificationStatus === 'VERIFIED');
      if (!wasVerified && nowVerified) {
        setShowVerificationSuccess(true);
      }
      return updated;
    });
  }, []);

  return (
    <ThemeProvider onPersistServer={handlePersistTheme}>
      {booting ? (
        <div className="min-h-screen bg-[var(--pm-bg)] text-[var(--pm-text)] flex items-center justify-center text-sm">
          Loading PookieMatch 2.0...
        </div>
      ) : !user ? (
        <AuthGate
          onAuthenticated={(u) => {
            setShowVerificationSuccess(false);
            setUser(u);
          }}
        />
      ) : !isAdultVerified || showVerificationSuccess ? (
        <AgeVerificationFlow
          user={user}
          onUserUpdated={handleAgeVerificationUpdate}
          onLoggedOut={() => {
            setShowVerificationSuccess(false);
            setStoredToken(null);
            setUser(null);
          }}
          onContinueToApp={() => setShowVerificationSuccess(false)}
        />
      ) : (
        <div className="min-h-screen bg-[var(--pm-bg)] text-[var(--pm-text)] flex flex-col pb-16 sm:pb-0">
          {/* Clean 3-Zone Top Bar */}
          <header className="sticky top-0 z-40 h-16 border-b border-[var(--pm-border)] bg-[var(--pm-surface)]/95 px-4 sm:px-6 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => setActiveTab('discover')}
              className="flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-pink-500 via-fuchsia-500 to-violet-600 flex items-center justify-center text-white">
                <Heart className="h-4 w-4 fill-white" />
              </div>
              <span className="font-display text-lg font-bold tracking-tight">PookieMatch</span>
            </button>

            <nav className="hidden md:flex items-center gap-5 text-sm font-medium">
              {navItems.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`whitespace-nowrap shrink-0 py-1.5 transition-colors cursor-pointer ${
                      active
                        ? 'text-pink-500 font-semibold border-b-2 border-pink-500'
                        : 'text-[var(--pm-text-muted)] hover:text-[var(--pm-text)]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const next = !soundOn;
                  setSoundEnabled(next);
                  setSoundOn(next);
                  if (next) playTone('click');
                }}
                aria-label={soundOn ? 'Mute sound effects' : 'Enable sound effects'}
                title={soundOn ? 'Sound Effects On' : 'Sound Effects Muted'}
                className="h-9 w-9 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] flex items-center justify-center cursor-pointer text-[var(--pm-text-muted)] hover:text-[var(--pm-text)]"
              >
                {soundOn ? <Volume2 className="h-4 w-4 text-pink-500" /> : <VolumeX className="h-4 w-4" />}
              </button>
              <div className="hidden sm:block">
                <ThemeSwitcher compact />
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('profile')}
                className="inline-flex items-center gap-2 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-2.5 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <img src={user.photos[0]} alt={user.name} className="h-6 w-6 rounded-lg object-cover" />
                <span className="font-mono-num">{user.points} pts</span>
              </button>
            </div>
          </header>

          {/* Global Incoming Call Banner when browsing non-Chat tabs */}
          {incomingCall && activeTab !== 'chat' && (
            <div className="bg-gradient-to-r from-emerald-600 via-pink-600 to-violet-600 text-white px-4 py-2.5 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                {incomingCall.mode === 'video' ? <Video className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
                <span>
                  Incoming {incomingCall.mode} call from {incomingCall.fromName}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setAutoAcceptIncoming(true);
                    setActiveTab('chat');
                  }}
                  className="rounded-lg bg-emerald-500 px-3 py-1 text-xs font-bold text-white cursor-pointer"
                >
                  Accept
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sendWsEvent('call:decline', { targetUserId: incomingCall.fromUserId });
                    setIncomingCall(null);
                  }}
                  className="rounded-lg bg-black/30 px-3 py-1 text-xs font-semibold text-white cursor-pointer"
                >
                  Decline
                </button>
              </div>
            </div>
          )}

          {/* Real-time Notification Banner */}
          {bannerNotice && (
            <div className="bg-gradient-to-r from-pink-500 to-violet-600 text-white px-4 py-2 text-xs sm:text-sm font-medium flex items-center justify-between gap-3">
              <span>{bannerNotice.text}</span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab(bannerNotice.targetTab);
                    setBannerNotice(null);
                  }}
                  className="rounded-lg bg-white/20 px-2.5 py-1 text-xs font-semibold cursor-pointer"
                >
                  Open
                </button>
                <button
                  type="button"
                  onClick={() => setBannerNotice(null)}
                  className="text-white/80 hover:text-white text-xs cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Main Tab Content */}
          <main className="flex-1">
            {activeTab === 'discover' && (
              <DiscoverView
                onStartSync={(id) => handleStartSyncFromDiscover(id)}
                onOpenChat={(matchId) => {
                  setPendingPartnerChat(null);
                  setSelectedMatchId(matchId);
                  setActiveTab('chat');
                }}
                onStartCall={handleStartCallFromAnywhere}
              />
            )}

            {activeTab === 'sync' && (
              <CompatibilitySyncView
                currentUser={user}
                activeSession={activeSyncSession}
                onSessionChange={setActiveSyncSession}
                onOpenChat={handleOpenPartnerChat}
                onStartCall={handleStartCallFromAnywhere}
                sendWsEvent={sendWsEvent}
                wsLastEvent={wsLastEvent}
              />
            )}

            {activeTab === 'chat' && (
              <ChatAndCallView
                currentUser={user}
                selectedMatchId={selectedMatchId}
                onSelectMatch={setSelectedMatchId}
                pendingPartnerChat={pendingPartnerChat}
                onClearPendingPartnerChat={() => setPendingPartnerChat(null)}
                pendingCallRequest={pendingCallRequest}
                onConsumePendingCall={() => setPendingCallRequest(null)}
                autoAcceptIncoming={autoAcceptIncoming}
                onClearAutoAcceptIncoming={() => setAutoAcceptIncoming(false)}
                sendWsEvent={sendWsEvent}
                incomingCall={incomingCall}
                onClearIncomingCall={() => setIncomingCall(null)}
                wsLastEvent={wsLastEvent}
              />
            )}

            {activeTab === 'arcade' && (
              <ArcadeView
                currentUser={user}
                onPointsUpdated={(points, badges) =>
                  setUser((prev) => (prev ? { ...prev, points, badges: badges || prev.badges } : prev))
                }
                onOpenSync={() => setActiveTab('sync')}
                sendWsEvent={sendWsEvent}
              />
            )}

            {activeTab === 'map' && (
              <SocialMapView
                currentUser={user}
                wsLastEvent={wsLastEvent}
                onUserUpdated={setUser}
                onOpenAvatarStudio={() => setActiveTab('avatar')}
                onPointsUpdated={(points, badges) =>
                  setUser((prev) => (prev ? { ...prev, points, badges: badges || prev.badges } : prev))
                }
              />
            )}

            {activeTab === 'avatar' && (
              <AvatarStudio
                currentUser={user}
                onUserUpdated={setUser}
                onClose={() => setActiveTab('map')}
              />
            )}

            {activeTab === 'profile' && (
              <ProfileSettingsView
                currentUser={user}
                onUserUpdated={setUser}
                onLoggedOut={() => {
                  setStoredToken(null);
                  setUser(null);
                }}
                onOpenAvatarStudio={() => setActiveTab('avatar')}
              />
            )}
          </main>

          {/* Mobile Fixed Bottom Navigation Bar */}
          <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-[var(--pm-border)] bg-[var(--pm-surface)]/95 pb-safe">
            <div className="grid grid-cols-6 h-14">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
                      active ? 'text-pink-500 font-semibold' : 'text-[var(--pm-text-muted)]'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        </div>
      )}
    </ThemeProvider>
  );
}
