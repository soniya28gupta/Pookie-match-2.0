import { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCheck,
  Clock,
  Heart,
  MessageCircle,
  Phone,
  RefreshCw,
  Send,
  Sparkles,
  Users,
  Video,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { playTone } from '../lib/feedback';
import type { ChatMessage, MatchRecord, SyncSession, UserProfile } from '../types';

interface CompatibilitySyncViewProps {
  currentUser: UserProfile;
  activeSession: SyncSession | null;
  onSessionChange: (session: SyncSession | null) => void;
  onOpenChat: (opts: { matchId?: string | null; partnerId: string; partnerName: string }) => void;
  onStartCall: (opts: {
    partnerId: string;
    partnerName: string;
    matchId?: string | null;
    mode: 'audio' | 'video';
  }) => void;
  sendWsEvent: (event: string, payload: Record<string, unknown>) => void;
  wsLastEvent: { event: string; payload: Record<string, unknown>; ts: number } | null;
}

const QUICK_PARTNERS = [
  { id: 'demo-003', name: 'Ananya', subtitle: 'Demo · Coffee & Matcha' },
  { id: 'demo-004', name: 'Kabir', subtitle: 'Demo · Indie Books & Art' },
  { id: 'demo-005', name: 'Meera', subtitle: 'Demo · Sunset Walks' },
  { id: 'demo-006', name: 'Arjun', subtitle: 'Demo · Acoustic Guitar' },
];

const SYNC_QUICK_REPLIES = [
  'Same vibe! ⚡',
  'Guess my pick 👀',
  'Quick audio call? 📞',
  'Video chat after this? 🎥',
];

export function CompatibilitySyncView({
  currentUser,
  activeSession,
  onSessionChange,
  onOpenChat,
  onStartCall,
  sendWsEvent,
  wsLastEvent,
}: CompatibilitySyncViewProps) {
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [recentSessions, setRecentSessions] = useState<SyncSession[]>([]);
  const [threshold, setThreshold] = useState(60);
  const [selectedTarget, setSelectedTarget] = useState<string>('');
  const [secondsLeft, setSecondsLeft] = useState(20);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Live Sync Inline Chat state
  const [syncMessages, setSyncMessages] = useState<ChatMessage[]>([]);
  const [syncThreadId, setSyncThreadId] = useState<string | null>(null);
  const [syncMatchId, setSyncMatchId] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [partnerTyping, setPartnerTyping] = useState(false);
  const [sendingMsg, setSendingMsg] = useState(false);

  const syncThreadIdRef = useRef<string | null>(null);
  const partnerIdRef = useRef<string | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const partnerId = activeSession
    ? activeSession.challengerId === currentUser.id
      ? activeSession.targetId
      : activeSession.challengerId
    : null;
  const partnerName = activeSession
    ? activeSession.challengerId === currentUser.id
      ? activeSession.targetName
      : activeSession.challengerName
    : '';

  useEffect(() => {
    partnerIdRef.current = partnerId;
  }, [partnerId]);

  useEffect(() => {
    syncThreadIdRef.current = syncThreadId;
  }, [syncThreadId]);

  useEffect(() => {
    apiFetch<{ matches: MatchRecord[] }>('/api/matches')
      .then((res) => {
        setMatches(res.matches);
        if (!selectedTarget && res.matches[0]?.otherUser?.id) {
          setSelectedTarget(res.matches[0].otherUser.id);
        }
      })
      .catch(() => {});

    apiFetch<{ sessions: SyncSession[] }>('/api/sync/active')
      .then((res) => {
        setRecentSessions(res.sessions);
        if (!activeSession) {
          const live = res.sessions.find((s) => s.status === 'active' || s.status === 'pending');
          if (live) onSessionChange(live);
        }
      })
      .catch(() => {});
  }, []);

  // Load inline conversation with the Sync partner whenever activeSession changes
  useEffect(() => {
    if (!partnerId || !activeSession || activeSession.status === 'declined') {
      setSyncMessages([]);
      setSyncThreadId(null);
      setSyncMatchId(null);
      return;
    }
    apiFetch<{ threadId: string; matchId: string | null; messages: ChatMessage[] }>(
      `/api/messages/partner/${partnerId}`
    )
      .then((res) => {
        setSyncThreadId(res.threadId);
        syncThreadIdRef.current = res.threadId;
        setSyncMatchId(res.matchId || activeSession.matchId || null);
        setSyncMessages(res.messages);
      })
      .catch(() => {});
  }, [partnerId, activeSession?.id, activeSession?.status, activeSession?.matchId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [syncMessages.length, partnerTyping]);

  // Listen to live WS messages, typing, and read receipts while Sync Mode is open
  useEffect(() => {
    if (!wsLastEvent || !partnerIdRef.current) return;
    const { event, payload } = wsLastEvent;

    if (event === 'chat:message') {
      const msg = payload.message as ChatMessage | undefined;
      if (!msg) return;
      const expectedThread = syncThreadIdRef.current;
      const isPartnerThread =
        (expectedThread && msg.matchId === expectedThread) ||
        (activeSession?.matchId && msg.matchId === activeSession.matchId) ||
        msg.senderId === partnerIdRef.current;
      if (isPartnerThread) {
        setSyncMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
        if (msg.senderId !== currentUser.id) {
          setPartnerTyping(false);
          playTone('collect');
          apiFetch(`/api/messages/${encodeURIComponent(msg.matchId)}/read`, { method: 'POST' }).catch(() => {});
        }
      }
    } else if (event === 'chat:typing') {
      if (payload.userId === partnerIdRef.current) {
        setPartnerTyping(Boolean(payload.isTyping));
      }
    } else if (event === 'chat:read') {
      const readerId = String(payload.readerId || '');
      if (readerId && readerId !== currentUser.id) {
        setSyncMessages((prev) =>
          prev.map((m) => (m.readBy.includes(readerId) ? m : { ...m, readBy: [...m.readBy, readerId] }))
        );
      }
    }
  }, [wsLastEvent, currentUser.id, activeSession?.matchId]);

  useEffect(() => {
    if (!activeSession || activeSession.status !== 'active') return;
    setSecondsLeft(20);
    const interval = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [activeSession?.id, activeSession?.currentQuestionIndex, activeSession?.status]);

  useEffect(() => {
    if (activeSession?.status === 'completed' && activeSession.matched) {
      playTone('match');
    }
  }, [activeSession?.id, activeSession?.status, activeSession?.matched]);

  async function launchChallenge(targetId: string) {
    if (!targetId) return;
    playTone('click');
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<{ session: SyncSession }>('/api/sync/challenge', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: targetId, thresholdPercent: threshold }),
      });
      onSessionChange(res.session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create Sync challenge');
    } finally {
      setSubmitting(false);
    }
  }

  async function respondToChallenge(sessionId: string, accept: boolean) {
    playTone('click');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ session: SyncSession }>(`/api/sync/${sessionId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ accept }),
      });
      onSessionChange(accept ? res.session : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not respond to challenge');
    } finally {
      setSubmitting(false);
    }
  }

  async function submitAnswer(questionId: string, optionIndex: number) {
    if (!activeSession || submitting) return;
    playTone('click');
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<{ session: SyncSession }>(`/api/sync/${activeSession.id}/answer`, {
        method: 'POST',
        body: JSON.stringify({ questionId, optionIndex }),
      });
      onSessionChange(res.session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit answer');
    } finally {
      setSubmitting(false);
    }
  }

  async function sendSyncChatMessage(messageText: string) {
    const clean = messageText.trim();
    if (!clean || !partnerId || sendingMsg) return;
    setSendingMsg(true);
    setChatInput('');
    sendWsEvent('chat:typing', { partnerUserId: partnerId, isTyping: false });
    try {
      const res = await apiFetch<{ message: ChatMessage; threadId: string; matchId: string | null }>(
        `/api/messages/partner/${partnerId}`,
        {
          method: 'POST',
          body: JSON.stringify({ text: clean }),
        }
      );
      setSyncThreadId(res.threadId);
      syncThreadIdRef.current = res.threadId;
      if (res.matchId) setSyncMatchId(res.matchId);
      setSyncMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      playTone('click');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message');
    } finally {
      setSendingMsg(false);
    }
  }

  function handleSyncTyping(val: string) {
    setChatInput(val);
    if (!partnerId) return;
    sendWsEvent('chat:typing', { partnerUserId: partnerId, isTyping: val.length > 0 });
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      if (partnerIdRef.current) {
        sendWsEvent('chat:typing', { partnerUserId: partnerIdRef.current, isTyping: false });
      }
    }, 1500);
  }

  const currentQuestion =
    activeSession && activeSession.status === 'active'
      ? activeSession.questions[activeSession.currentQuestionIndex]
      : null;

  const myAnswerForCurrent =
    currentQuestion && activeSession?.answers[currentQuestion.id]?.[currentUser.id];
  const partnerAnswered =
    currentQuestion && partnerId && activeSession?.answers[currentQuestion.id]?.[partnerId] !== undefined;

  const resolvedMatchId = syncMatchId || activeSession?.matchId || null;

  return (
    <div className="mx-auto w-full max-w-4xl px-3 sm:px-4 py-4 sm:py-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-bold">Compatibility Sync</h2>
          <p className="text-xs sm:text-sm text-[var(--pm-text-muted)]">
            Two-device live game · Message, audio call &amp; video call seamlessly while syncing
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-300">
          {error}
        </div>
      )}

      {activeSession && activeSession.status === 'pending' && (
        <div className="rounded-3xl border border-pink-500/40 bg-[var(--pm-surface)] p-6 sm:p-8 text-center space-y-4">
          <div className="mx-auto h-14 w-14 rounded-2xl bg-gradient-to-br from-pink-500 to-violet-600 flex items-center justify-center text-white">
            <Zap className="h-7 w-7" />
          </div>
          {activeSession.targetId === currentUser.id ? (
            <>
              <h3 className="font-display text-xl font-bold">
                {activeSession.challengerName} invited you to a Compatibility Sync!
              </h3>
              <p className="text-sm text-[var(--pm-text-muted)]">
                5 synchronized questions · Match threshold {activeSession.thresholdPercent}%
              </p>
              <div className="flex justify-center gap-3">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => respondToChallenge(activeSession.id, true)}
                  className="rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 px-6 py-2.5 text-sm font-semibold text-white cursor-pointer"
                >
                  Accept &amp; Play
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => respondToChallenge(activeSession.id, false)}
                  className="rounded-xl border border-[var(--pm-border)] px-5 py-2.5 text-sm font-medium cursor-pointer"
                >
                  Decline
                </button>
              </div>
            </>
          ) : (
            <>
              <h3 className="font-display text-xl font-bold">
                Waiting for {activeSession.targetName} to accept...
              </h3>
              <p className="text-sm text-[var(--pm-text-muted)]">
                Session ID <span className="font-mono-num">{activeSession.id}</span> · Say hi or hop on a call while you wait!
              </p>
              <button
                type="button"
                onClick={() => onSessionChange(null)}
                className="rounded-xl border border-[var(--pm-border)] px-4 py-2 text-xs font-medium cursor-pointer"
              >
                Close View
              </button>
            </>
          )}
        </div>
      )}

      {activeSession && activeSession.status === 'active' && currentQuestion && (
        <div className="rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 sm:p-8 space-y-6 shadow-md">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-semibold text-[var(--pm-text-muted)] font-mono-num">
              Question {activeSession.currentQuestionIndex + 1} of {activeSession.questions.length} ·{' '}
              {activeSession.challengerName} vs {activeSession.targetName}
            </div>
            <div className="flex items-center gap-3">
              {partnerAnswered && (
                <span className="text-xs font-semibold text-emerald-500">Partner ready</span>
              )}
              <div className="inline-flex items-center gap-1.5 text-xs font-mono-num font-semibold text-pink-500">
                <Clock className="h-4 w-4" />
                <span>{secondsLeft}s</span>
              </div>
            </div>
          </div>

          <div className="h-2 w-full rounded-full bg-[var(--pm-surface-muted)] overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-pink-500 to-violet-600 transition-all duration-300"
              style={{
                width: `${((activeSession.currentQuestionIndex + 1) / activeSession.questions.length) * 100}%`,
              }}
            />
          </div>

          <div>
            <p className="text-xs font-medium text-pink-500">{currentQuestion.category}</p>
            <h3 className="mt-1 font-display text-xl sm:text-2xl font-bold">{currentQuestion.prompt}</h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {currentQuestion.options.map((opt, idx) => {
              const chosen = myAnswerForCurrent === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  disabled={myAnswerForCurrent !== undefined || submitting}
                  onClick={() => submitAnswer(currentQuestion.id, idx)}
                  className={`rounded-2xl border p-4 text-left text-sm font-medium transition-all cursor-pointer min-h-[58px] ${
                    chosen
                      ? 'border-pink-500 bg-gradient-to-r from-pink-500/15 to-violet-500/15 text-[var(--pm-text)]'
                      : 'border-[var(--pm-border)] bg-[var(--pm-surface-muted)] hover:border-pink-500/50 active:scale-[0.98]'
                  } disabled:cursor-default`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span>{opt}</span>
                    {chosen && <CheckCircle2 className="h-4 w-4 text-pink-500 shrink-0" />}
                  </div>
                </button>
              );
            })}
          </div>

          {myAnswerForCurrent !== undefined && (
            <p className="text-xs text-center text-[var(--pm-text-muted)]">
              Your answer is locked privately on the server. Waiting for partner&apos;s answer to advance...
            </p>
          )}
        </div>
      )}

      {activeSession && activeSession.status === 'completed' && (
        <div className="rounded-3xl border border-pink-500/35 bg-[var(--pm-surface)] p-6 sm:p-8 space-y-6">
          <div className="text-center space-y-2">
            <div className="mx-auto h-16 w-16 rounded-full bg-gradient-to-br from-pink-500 to-violet-600 flex items-center justify-center text-white shadow-lg">
              <Heart className="h-8 w-8 fill-white" />
            </div>
            <div className="font-mono-num text-4xl font-extrabold text-pink-500">
              {activeSession.compatibilityPercent}%
            </div>
            <h3 className="font-display text-2xl font-bold">
              {activeSession.matched ? 'Sync Match Unlocked!' : 'Fun Vibe Check Complete!'}
            </h3>
            <p className="text-sm text-[var(--pm-text-muted)]">
              Matched on {activeSession.sharedCount} of {activeSession.questions.length} questions · Threshold{' '}
              {activeSession.thresholdPercent}%
            </p>
          </div>

          <div className="space-y-2.5">
            {activeSession.questions.map((q) => {
              const ans = activeSession.answers[q.id] || {};
              const a1 = ans[activeSession.challengerId];
              const a2 = ans[activeSession.targetId];
              const same = a1 !== undefined && a1 === a2;
              return (
                <div
                  key={q.id}
                  className="rounded-2xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] p-3.5 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span>{q.prompt}</span>
                    <span className={same ? 'text-emerald-500' : 'text-[var(--pm-text-muted)]'}>
                      {same ? 'Matched' : 'Different'}
                    </span>
                  </div>
                  <div className="text-[var(--pm-text-muted)]">
                    {activeSession.challengerName}: {a1 !== undefined ? q.options[a1] : '—'} ·{' '}
                    {activeSession.targetName}: {a2 !== undefined ? q.options[a2] : '—'}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap justify-center gap-2.5">
            {partnerId && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onOpenChat({ matchId: resolvedMatchId, partnerId, partnerName })
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 px-4 py-2.5 text-sm font-semibold text-white cursor-pointer"
                >
                  <MessageCircle className="h-4 w-4" />
                  <span>Full Chat</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onStartCall({ partnerId, partnerName, matchId: resolvedMatchId, mode: 'audio' })
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-sm font-semibold text-emerald-600 dark:text-emerald-300 cursor-pointer"
                >
                  <Phone className="h-4 w-4" />
                  <span>Audio Call</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onStartCall({ partnerId, partnerName, matchId: resolvedMatchId, mode: 'video' })
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-violet-500/40 bg-violet-500/10 px-4 py-2.5 text-sm font-semibold text-violet-600 dark:text-violet-300 cursor-pointer"
                >
                  <Video className="h-4 w-4" />
                  <span>Video Call</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                if (partnerId) launchChallenge(partnerId);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--pm-border)] px-4 py-2.5 text-sm font-medium cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" />
              <span>Play Again</span>
            </button>
          </div>
        </div>
      )}

      {/* Live Sync Instant Chat & Audio/Video Call Panel (visible whenever Sync session is pending, active, or completed) */}
      {activeSession && partnerId && activeSession.status !== 'declined' && (
        <section className="rounded-3xl border border-pink-500/30 bg-[var(--pm-surface)] overflow-hidden shadow-md">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[var(--pm-border)] bg-[var(--pm-surface-muted)]/60">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-pink-500 to-violet-600 text-white font-bold text-sm flex items-center justify-center shrink-0">
                {partnerName.slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="font-display text-sm sm:text-base font-bold truncate">
                  Live Sync Chat · {partnerName}
                </div>
                <div className="text-[11px] text-[var(--pm-text-muted)]">
                  {partnerTyping ? `${partnerName} is typing...` : 'Instant messages & calls unlocked'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  onStartCall({ partnerId, partnerName, matchId: resolvedMatchId, mode: 'audio' })
                }
                className="h-9 px-3 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-500/25 cursor-pointer"
              >
                <Phone className="h-3.5 w-3.5" />
                <span>Audio</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onStartCall({ partnerId, partnerName, matchId: resolvedMatchId, mode: 'video' })
                }
                className="h-9 px-3 rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Video className="h-3.5 w-3.5" />
                <span>Video</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onOpenChat({ matchId: resolvedMatchId, partnerId, partnerName })
                }
                className="h-9 w-9 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface)] flex items-center justify-center hover:text-pink-500 cursor-pointer"
                title="Open Full Chat"
                aria-label="Open Full Chat"
              >
                <MessageCircle className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Live Sync Messages */}
          <div className="h-44 sm:h-52 overflow-y-auto p-3 sm:p-4 space-y-2.5">
            {syncMessages.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[var(--pm-text-muted)] text-center px-4">
                Send a live message or start an audio/video call with {partnerName} right here!
              </div>
            ) : (
              syncMessages.map((m) => {
                const mine = m.senderId === currentUser.id;
                const read = m.readBy.some((id) => id !== currentUser.id);
                return (
                  <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-xs sm:text-sm space-y-1 ${
                        mine
                          ? 'bg-gradient-to-r from-pink-500 to-violet-600 text-white'
                          : 'bg-[var(--pm-surface-muted)] text-[var(--pm-text)]'
                      }`}
                    >
                      {m.text && <p className="leading-snug break-words">{m.text}</p>}
                      <div
                        className={`flex items-center justify-end gap-1 text-[10px] ${
                          mine ? 'text-white/75' : 'text-[var(--pm-text-muted)]'
                        }`}
                      >
                        <span>
                          {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                        {mine && (read ? <CheckCheck className="h-3 w-3" /> : <Check className="h-3 w-3" />)}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            {partnerTyping && (
              <div className="flex justify-start">
                <div className="rounded-2xl bg-[var(--pm-surface-muted)] px-3 py-1.5 text-xs text-[var(--pm-text-muted)] animate-pulse">
                  {partnerName} is typing...
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Quick Sync Replies (no visible scrollbar) */}
          <div className="px-3 py-2 border-t border-[var(--pm-border)] flex items-center gap-1.5 overflow-x-auto no-scrollbar bg-[var(--pm-surface-muted)]/50">
            {SYNC_QUICK_REPLIES.map((qr) => (
              <button
                key={qr}
                type="button"
                onClick={() => sendSyncChatMessage(qr)}
                className="shrink-0 rounded-lg border border-[var(--pm-border)] bg-[var(--pm-surface)] px-2.5 py-1 text-[11px] font-medium hover:border-pink-500/50 cursor-pointer"
              >
                {qr}
              </button>
            ))}
          </div>

          {/* Inline Sync Message Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (chatInput.trim()) sendSyncChatMessage(chatInput);
            }}
            className="p-2.5 sm:p-3 border-t border-[var(--pm-border)] flex items-center gap-2"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => handleSyncTyping(e.target.value)}
              placeholder={`Message ${partnerName} instantly...`}
              className="flex-1 min-w-0 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3.5 py-2 text-sm outline-none focus:border-pink-500"
            />
            <button
              type="submit"
              disabled={sendingMsg || !chatInput.trim()}
              aria-label="Send Sync message"
              className="h-9 sm:h-10 px-3.5 rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 text-white flex items-center justify-center shrink-0 disabled:opacity-50 cursor-pointer"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </section>
      )}

      {(!activeSession || activeSession.status === 'completed' || activeSession.status === 'declined') && (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
          <div className="md:col-span-7 rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-pink-500" />
              <h3 className="font-display text-lg font-bold">Start a Live Sync</h3>
            </div>
            <p className="text-xs sm:text-sm text-[var(--pm-text-muted)]">
              Challenge a connected match in real time or try an instant demo round with a featured explorer below.
            </p>

            <div>
              <label className="block text-xs font-medium text-[var(--pm-text-muted)] mb-1.5">
                Select Connected Match
              </label>
              <select
                value={selectedTarget}
                onChange={(e) => setSelectedTarget(e.target.value)}
                className="w-full rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3.5 py-2.5 text-sm outline-none"
              >
                {matches.length === 0 && <option value="">No matches yet — try a quick partner below</option>}
                {matches.map((m) => (
                  <option key={m.id} value={m.otherUser?.id || ''}>
                    {m.otherUser?.name || 'Explorer'} ({m.otherUser?.online ? 'Online now' : 'Offline'})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--pm-text-muted)] mb-1.5">
                Match Threshold ({threshold}%)
              </label>
              <div className="flex gap-2">
                {[40, 60, 80].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => {
                      playTone('click');
                      setThreshold(val);
                    }}
                    className={`flex-1 rounded-xl py-2 text-xs font-mono-num font-semibold border cursor-pointer ${
                      threshold === val
                        ? 'border-pink-500 bg-pink-500/15 text-pink-600 dark:text-pink-300'
                        : 'border-[var(--pm-border)] bg-[var(--pm-surface-muted)]'
                    }`}
                  >
                    {val}%
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              disabled={!selectedTarget || submitting}
              onClick={() => launchChallenge(selectedTarget)}
              className="w-full min-h-[44px] rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
            >
              <Sparkles className="h-4 w-4" />
              <span>Send Live Sync Challenge</span>
            </button>

            <div className="pt-2 border-t border-[var(--pm-border)]">
              <div className="text-xs font-semibold text-[var(--pm-text-muted)] mb-2">
                Or Play Instant Demo Sync With:
              </div>
              <div className="grid grid-cols-2 gap-2">
                {QUICK_PARTNERS.map((qp) => (
                  <button
                    key={qp.id}
                    type="button"
                    disabled={submitting}
                    onClick={() => launchChallenge(qp.id)}
                    className="rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] p-2.5 text-left hover:border-pink-500/50 cursor-pointer"
                  >
                    <div className="text-xs font-bold">{qp.name}</div>
                    <div className="text-[10px] text-[var(--pm-text-muted)] truncate">{qp.subtitle}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="md:col-span-5 rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 sm:p-6 space-y-3">
            <h3 className="font-display text-lg font-bold">Recent Sync Sessions</h3>
            {recentSessions.length === 0 ? (
              <p className="text-xs text-[var(--pm-text-muted)]">No recent Sync challenges yet.</p>
            ) : (
              <div className="space-y-2">
                {recentSessions.slice(0, 5).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onSessionChange(s)}
                    className="w-full text-left rounded-2xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] p-3 hover:border-pink-500/40 cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>
                        {s.challengerName} &amp; {s.targetName}
                      </span>
                      <span className="font-mono-num text-pink-500">
                        {s.compatibilityPercent !== undefined ? `${s.compatibilityPercent}%` : s.status}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// Re-export CheckCircle2 locally so JSX stays self-contained
function CheckCircle2(props: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={props.className}
    >
      <circle cx="12" cy="12" r="10" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}
