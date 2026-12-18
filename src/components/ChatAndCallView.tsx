import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Ban,
  Check,
  CheckCheck,
  Flag,
  Image as ImageIcon,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Send,
  Smile,
  Square,
  UserMinus,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { playTone } from '../lib/feedback';
import type { ChatMessage, MatchRecord, PublicProfileSummary, UserProfile } from '../types';

export interface IncomingCallState {
  fromUserId: string;
  fromName: string;
  mode: 'audio' | 'video';
  offer: RTCSessionDescriptionInit;
}

export interface PendingCallRequest {
  partnerId: string;
  partnerName: string;
  matchId?: string | null;
  mode: 'audio' | 'video';
}

export interface PendingPartnerChat {
  partnerId: string;
  partnerName: string;
  matchId?: string | null;
}

interface ChatAndCallViewProps {
  currentUser: UserProfile;
  selectedMatchId: string | null;
  onSelectMatch: (matchId: string | null) => void;
  pendingPartnerChat: PendingPartnerChat | null;
  onClearPendingPartnerChat: () => void;
  pendingCallRequest: PendingCallRequest | null;
  onConsumePendingCall: () => void;
  autoAcceptIncoming: boolean;
  onClearAutoAcceptIncoming: () => void;
  sendWsEvent: (event: string, payload: Record<string, unknown>) => void;
  incomingCall: IncomingCallState | null;
  onClearIncomingCall: () => void;
  wsLastEvent: { event: string; payload: Record<string, unknown>; ts: number } | null;
}

const QUICK_EMOJIS = ['💖', '✨', '😂', '☕', '🎮', '🔥', '🙌', '🥳'];

export function ChatAndCallView({
  currentUser,
  selectedMatchId,
  onSelectMatch,
  pendingPartnerChat,
  onClearPendingPartnerChat,
  pendingCallRequest,
  onConsumePendingCall,
  autoAcceptIncoming,
  onClearAutoAcceptIncoming,
  sendWsEvent,
  incomingCall,
  onClearIncomingCall,
  wsLastEvent,
}: ChatAndCallViewProps) {
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [syncPartner, setSyncPartner] = useState<PublicProfileSummary | null>(null);
  const [syncThreadId, setSyncThreadId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [partnerTyping, setPartnerTyping] = useState(false);
  const [recording, setRecording] = useState(false);
  const [callState, setCallState] = useState<{
    active: boolean;
    mode: 'audio' | 'video';
    partnerId: string;
    partnerName: string;
    status: string;
    muted: boolean;
    videoOff: boolean;
    durationSec: number;
    isDemoCall: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const demoTimerRef = useRef<number | null>(null);

  const activeMatch =
    matches.find((m) => m.id === selectedMatchId) ||
    (!pendingPartnerChat ? matches[0] || null : null);

  const activePartner: PublicProfileSummary | null = activeMatch?.otherUser || syncPartner || null;
  const activeThreadId: string | null = activeMatch?.id || syncThreadId;

  const activeThreadIdRef = useRef<string | null>(activeThreadId);
  const activePartnerIdRef = useRef<string | null>(activePartner?.id || null);

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
    activePartnerIdRef.current = activePartner?.id || null;
  }, [activeThreadId, activePartner?.id]);

  const loadMatches = useCallback(async () => {
    try {
      const res = await apiFetch<{ matches: MatchRecord[] }>('/api/matches');
      setMatches(res.matches);
      if (!selectedMatchId && !pendingPartnerChat && res.matches[0]) {
        onSelectMatch(res.matches[0].id);
      }
      return res.matches;
    } catch {
      return [] as MatchRecord[];
    }
  }, [selectedMatchId, pendingPartnerChat, onSelectMatch]);

  useEffect(() => {
    loadMatches();
  }, []);

  // Resolve Sync partner thread when navigating from Sync mode before or after match formation
  useEffect(() => {
    if (!pendingPartnerChat) return;
    const matchById = pendingPartnerChat.matchId
      ? matches.find((m) => m.id === pendingPartnerChat.matchId)
      : matches.find((m) => m.otherUser?.id === pendingPartnerChat.partnerId);

    if (matchById) {
      setSyncPartner(null);
      setSyncThreadId(null);
      onSelectMatch(matchById.id);
      onClearPendingPartnerChat();
      return;
    }

    apiFetch<{
      threadId: string;
      matchId: string | null;
      partner: PublicProfileSummary | null;
      messages: ChatMessage[];
    }>(`/api/messages/partner/${pendingPartnerChat.partnerId}`)
      .then((res) => {
        if (res.matchId) {
          onSelectMatch(res.matchId);
          loadMatches();
        }
        setSyncThreadId(res.threadId);
        if (res.partner) setSyncPartner(res.partner);
        setMessages(res.messages);
      })
      .catch(() => {});
  }, [pendingPartnerChat?.partnerId, pendingPartnerChat?.matchId, matches.length]);

  useEffect(() => {
    if (!activeMatch) return;
    setSyncPartner(null);
    setSyncThreadId(null);
    setPartnerTyping(false);
    apiFetch<{ messages: ChatMessage[] }>(`/api/messages/${activeMatch.id}`)
      .then((res) => setMessages(res.messages))
      .catch(() => {});
  }, [activeMatch?.id]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, partnerTyping]);

  // Call duration timer
  useEffect(() => {
    if (!callState?.active || !callState.status.startsWith('Connected')) return;
    const t = setInterval(() => {
      setCallState((prev) => (prev ? { ...prev, durationSec: prev.durationSec + 1 } : null));
    }, 1000);
    return () => clearInterval(t);
  }, [callState?.active, callState?.status]);

  function cleanupCall() {
    if (demoTimerRef.current) {
      clearTimeout(demoTimerRef.current);
      demoTimerRef.current = null;
    }
    peerRef.current?.close();
    peerRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    setCallState(null);
  }

  // Handle incoming WS events for chat & WebRTC signaling
  useEffect(() => {
    if (!wsLastEvent) return;
    const { event, payload } = wsLastEvent;

    if (event === 'chat:message') {
      const msg = payload.message as ChatMessage | undefined;
      if (!msg) return;
      const currentThread = activeThreadIdRef.current;
      const currentPartner = activePartnerIdRef.current;
      const belongsHere =
        (currentThread && msg.matchId === currentThread) ||
        (currentPartner && msg.senderId === currentPartner);

      if (belongsHere) {
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
        if (msg.senderId !== currentUser.id) {
          setPartnerTyping(false);
          playTone('collect');
          apiFetch(`/api/messages/${encodeURIComponent(msg.matchId)}/read`, { method: 'POST' }).catch(() => {});
        }
      }
      loadMatches();
    } else if (event === 'chat:typing') {
      const currentThread = activeThreadIdRef.current;
      const currentPartner = activePartnerIdRef.current;
      if (
        (currentThread && payload.matchId === currentThread) ||
        (currentPartner && payload.userId === currentPartner)
      ) {
        setPartnerTyping(Boolean(payload.isTyping));
      }
    } else if (event === 'chat:read') {
      const currentThread = activeThreadIdRef.current;
      if (currentThread && payload.matchId === currentThread) {
        const readerId = String(payload.readerId || '');
        if (readerId) {
          setMessages((prev) =>
            prev.map((m) => (m.readBy.includes(readerId) ? m : { ...m, readBy: [...m.readBy, readerId] }))
          );
        }
      }
    } else if (event === 'presence:update' || event === 'match:new' || event === 'sync:completed') {
      loadMatches();
    } else if (event === 'call:answer' && peerRef.current && payload.answer) {
      peerRef.current
        .setRemoteDescription(new RTCSessionDescription(payload.answer as RTCSessionDescriptionInit))
        .catch(() => {});
      playTone('match');
      setCallState((prev) => (prev ? { ...prev, status: 'Connected' } : null));
    } else if (event === 'call:ice' && peerRef.current && payload.candidate) {
      peerRef.current.addIceCandidate(new RTCIceCandidate(payload.candidate as RTCIceCandidateInit)).catch(() => {});
    } else if (event === 'call:end' || event === 'call:decline') {
      cleanupCall();
    }
  }, [wsLastEvent, currentUser.id, loadMatches]);

  async function setupPeer(partnerId: string, mode: 'audio' | 'video') {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: mode === 'video',
    });
    localStreamRef.current = stream;
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
    }

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
    stream.getTracks().forEach((track) => pc.addTrack(track, stream));

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        sendWsEvent('call:ice', { targetUserId: partnerId, candidate: e.candidate });
      }
    };
    pc.ontrack = (e) => {
      if (remoteVideoRef.current && e.streams[0]) {
        remoteVideoRef.current.srcObject = e.streams[0];
      }
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        setCallState((prev) => (prev ? { ...prev, status: 'Connected' } : null));
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        setCallState((prev) => (prev ? { ...prev, status: 'Reconnecting...' } : null));
      }
    };
    peerRef.current = pc;
    return pc;
  }

  const startCall = useCallback(
    async (mode: 'audio' | 'video', targetOverride?: { id: string; name: string }) => {
      const target = targetOverride || activePartner;
      if (!target) return;
      setError(null);
      playTone('click');
      const isDemo = target.id.startsWith('demo-');

      setCallState({
        active: true,
        mode,
        partnerId: target.id,
        partnerName: target.name,
        status: isDemo ? 'Ringing Demo...' : 'Calling...',
        muted: false,
        videoOff: mode === 'audio',
        durationSec: 0,
        isDemoCall: isDemo,
      });

      if (isDemo) {
        // Optional local mic/camera preview for Demo Partner call preview without failing if blocked
        navigator.mediaDevices
          ?.getUserMedia({ audio: true, video: mode === 'video' })
          .then((stream) => {
            localStreamRef.current = stream;
            if (localVideoRef.current) localVideoRef.current.srcObject = stream;
          })
          .catch(() => {});

        demoTimerRef.current = window.setTimeout(() => {
          playTone('match');
          setCallState((prev) => (prev ? { ...prev, status: 'Connected (Demo Preview)' } : null));
        }, 900);
        return;
      }

      try {
        const pc = await setupPeer(target.id, mode);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendWsEvent('call:offer', { targetUserId: target.id, mode, offer });
      } catch (err) {
        cleanupCall();
        setError(
          err instanceof Error
            ? `Call permissions needed: ${err.message}`
            : 'Camera/microphone permission is required for calling.'
        );
      }
    },
    [activePartner, sendWsEvent]
  );

  // Consume one-tap call requests triggered from Sync Mode or Match Celebration
  useEffect(() => {
    if (!pendingCallRequest) return;
    startCall(pendingCallRequest.mode, {
      id: pendingCallRequest.partnerId,
      name: pendingCallRequest.partnerName,
    });
    onConsumePendingCall();
  }, [pendingCallRequest, startCall, onConsumePendingCall]);

  const acceptIncomingCall = useCallback(async () => {
    if (!incomingCall) return;
    setError(null);
    try {
      setCallState({
        active: true,
        mode: incomingCall.mode,
        partnerId: incomingCall.fromUserId,
        partnerName: incomingCall.fromName,
        status: 'Connecting...',
        muted: false,
        videoOff: incomingCall.mode === 'audio',
        durationSec: 0,
        isDemoCall: false,
      });
      const pc = await setupPeer(incomingCall.fromUserId, incomingCall.mode);
      await pc.setRemoteDescription(new RTCSessionDescription(incomingCall.offer));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      sendWsEvent('call:answer', { targetUserId: incomingCall.fromUserId, answer });
      onClearIncomingCall();
    } catch (err) {
      cleanupCall();
      onClearIncomingCall();
      setError(err instanceof Error ? err.message : 'Unable to accept call');
    }
  }, [incomingCall, onClearIncomingCall, sendWsEvent]);

  useEffect(() => {
    if (autoAcceptIncoming && incomingCall && !callState) {
      onClearAutoAcceptIncoming();
      acceptIncomingCall();
    }
  }, [autoAcceptIncoming, incomingCall, callState, acceptIncomingCall, onClearAutoAcceptIncoming]);

  function endActiveCall() {
    if (callState && !callState.isDemoCall) {
      sendWsEvent('call:end', { targetUserId: callState.partnerId });
    }
    cleanupCall();
  }

  function toggleMute() {
    if (!callState) return;
    const nextMuted = !callState.muted;
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    setCallState({ ...callState, muted: nextMuted });
  }

  function toggleVideo() {
    if (!callState) return;
    const nextOff = !callState.videoOff;
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !nextOff;
    });
    setCallState({ ...callState, videoOff: nextOff });
  }

  async function sendMessage(payload: {
    text?: string;
    imageDataUrl?: string;
    voiceDataUrl?: string;
    voiceDurationSec?: number;
  }) {
    if (!activePartner) return;
    try {
      const endpoint = activeMatch
        ? `/api/messages/${activeMatch.id}`
        : `/api/messages/partner/${activePartner.id}`;
      const res = await apiFetch<{ message: ChatMessage }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      setText('');
      if (activeThreadId) {
        sendWsEvent('chat:typing', { matchId: activeThreadId, isTyping: false });
      }
      playTone('click');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message');
    }
  }

  function handleTyping(val: string) {
    setText(val);
    if (!activeThreadId && !activePartner) return;
    sendWsEvent('chat:typing', {
      matchId: activeThreadId || undefined,
      partnerUserId: activePartner?.id,
      isTyping: val.length > 0,
    });
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      sendWsEvent('chat:typing', {
        matchId: activeThreadIdRef.current || undefined,
        partnerUserId: activePartnerIdRef.current || undefined,
        isTyping: false,
      });
    }, 1500);
  }

  function handleImageSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        sendMessage({ imageDataUrl: reader.result, text: text.trim() || '' });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  async function toggleVoiceRecord() {
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      audioChunksRef.current = [];
      const started = Date.now();
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            sendMessage({
              voiceDataUrl: reader.result,
              voiceDurationSec: Math.max(1, Math.round((Date.now() - started) / 1000)),
            });
          }
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      setError('Microphone access is required to record voice notes.');
    }
  }

  async function handleUnmatch() {
    if (!activeMatch) return;
    await apiFetch(`/api/matches/${activeMatch.id}/unmatch`, { method: 'POST' });
    onSelectMatch(null);
    loadMatches();
  }

  async function handleBlock() {
    if (!activePartner) return;
    await apiFetch('/api/safety/block', {
      method: 'POST',
      body: JSON.stringify({ targetUserId: activePartner.id }),
    });
    onSelectMatch(null);
    setSyncPartner(null);
    loadMatches();
  }

  async function handleReport() {
    if (!activePartner) return;
    await apiFetch('/api/safety/report', {
      method: 'POST',
      body: JSON.stringify({ targetUserId: activePartner.id, reason: 'User safety report from chat' }),
    });
    setError('Safety report submitted. You can also block or unmatch anytime.');
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-2.5 sm:px-4 py-3 sm:py-4">
      {error && (
        <div className="mb-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs text-rose-600 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Incoming Call Banner */}
      {incomingCall && !callState && (
        <div className="mb-4 rounded-2xl border border-pink-500 bg-gradient-to-r from-pink-500/15 to-violet-600/15 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-pink-500 text-white flex items-center justify-center">
              {incomingCall.mode === 'video' ? <Video className="h-5 w-5" /> : <Phone className="h-5 w-5" />}
            </div>
            <div>
              <div className="text-sm font-bold">
                Incoming {incomingCall.mode} call from {incomingCall.fromName}
              </div>
              <div className="text-xs text-[var(--pm-text-muted)]">Consent required to connect audio/video</div>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={acceptIncomingCall}
              className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              Accept
            </button>
            <button
              type="button"
              onClick={() => {
                sendWsEvent('call:decline', { targetUserId: incomingCall.fromUserId });
                onClearIncomingCall();
              }}
              className="rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              Decline
            </button>
          </div>
        </div>
      )}

      {/* Active Call Overlay */}
      {callState && (
        <div className="mb-4 rounded-3xl border border-pink-500/40 bg-[#120b1f] text-white p-4 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-display text-lg font-bold truncate">{callState.partnerName}</div>
              <div className="text-xs text-pink-300 font-mono-num">
                {callState.status} · {Math.floor(callState.durationSec / 60)}:
                {String(callState.durationSec % 60).padStart(2, '0')}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={toggleMute}
                className={`h-10 w-10 sm:h-11 sm:w-11 rounded-full flex items-center justify-center cursor-pointer ${
                  callState.muted ? 'bg-rose-500' : 'bg-white/15'
                }`}
              >
                {callState.muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              </button>
              {callState.mode === 'video' && (
                <button
                  type="button"
                  onClick={toggleVideo}
                  className={`h-10 w-10 sm:h-11 sm:w-11 rounded-full flex items-center justify-center cursor-pointer ${
                    callState.videoOff ? 'bg-rose-500' : 'bg-white/15'
                  }`}
                >
                  {callState.videoOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
                </button>
              )}
              <button
                type="button"
                onClick={endActiveCall}
                className="h-10 sm:h-11 px-4 rounded-full bg-rose-600 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <PhoneOff className="h-4 w-4" />
                <span>End</span>
              </button>
            </div>
          </div>

          {callState.mode === 'video' && (
            <div className="relative h-52 sm:h-72 rounded-2xl bg-black/50 overflow-hidden flex items-center justify-center">
              <video ref={remoteVideoRef} autoPlay playsInline className="h-full w-full object-cover" />
              {callState.isDemoCall && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-4 bg-gradient-to-br from-pink-950/70 to-violet-950/80 pointer-events-none">
                  <div className="h-16 w-16 rounded-full bg-gradient-to-br from-pink-500 to-violet-600 flex items-center justify-center text-xl font-bold mb-2">
                    {callState.partnerName.slice(0, 1)}
                  </div>
                  <div className="text-sm font-semibold">{callState.partnerName} · Demo Video Preview</div>
                  <div className="text-xs text-pink-200/80 mt-0.5">
                    Live WebRTC two-device video connects between real 18+ accounts
                  </div>
                </div>
              )}
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className="absolute bottom-3 right-3 h-24 w-20 sm:h-28 sm:w-24 rounded-xl object-cover border border-white/30 bg-black/40"
              />
            </div>
          )}
        </div>
      )}

      {/* Compact Mobile Match Switcher Bar */}
      <div className="md:hidden mb-2.5 flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {matches.map((m) => {
          const active = activeMatch?.id === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                onClearPendingPartnerChat();
                onSelectMatch(m.id);
              }}
              className={`shrink-0 flex items-center gap-2 rounded-2xl px-2.5 py-1.5 border text-left transition-colors cursor-pointer ${
                active
                  ? 'border-pink-500 bg-gradient-to-r from-pink-500/15 to-violet-500/15'
                  : 'border-[var(--pm-border)] bg-[var(--pm-surface)]'
              }`}
            >
              <img
                src={m.otherUser?.photos[0]}
                alt={m.otherUser?.name}
                className="h-7 w-7 rounded-lg object-cover shrink-0"
              />
              <span className="text-xs font-semibold whitespace-nowrap">{m.otherUser?.name}</span>
              {m.otherUser?.online && <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 min-h-[520px]">
        {/* Desktop Matches List */}
        <aside className="hidden md:flex md:col-span-4 rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-3 flex-col gap-2 max-h-[600px] overflow-y-auto">
          <div className="px-2 py-1 text-xs font-semibold text-[var(--pm-text-muted)]">
            Matches ({matches.length})
          </div>
          {matches.length === 0 ? (
            <p className="text-xs text-[var(--pm-text-muted)] p-3">
              Swipe right or complete a Compatibility Sync to unlock matches!
            </p>
          ) : (
            matches.map((m) => {
              const active = activeMatch?.id === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onClearPendingPartnerChat();
                    onSelectMatch(m.id);
                  }}
                  className={`flex items-center gap-3 rounded-2xl p-2.5 text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-gradient-to-r from-pink-500/15 to-violet-500/15 border border-pink-500/40'
                      : 'hover:bg-[var(--pm-surface-muted)]'
                  }`}
                >
                  <img
                    src={m.otherUser?.photos[0]}
                    alt={m.otherUser?.name}
                    className="h-11 w-11 rounded-xl object-cover shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold truncate">{m.otherUser?.name}</div>
                    <div className="text-xs text-[var(--pm-text-muted)] truncate">
                      {m.otherUser?.online ? 'Online' : 'Offline'}
                      {m.compatibilityScore ? ` · ${m.compatibilityScore}% Sync` : ''}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </aside>

        {/* Conversation Panel */}
        <section className="md:col-span-8 rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] flex flex-col h-[calc(100dvh-13.5rem)] min-h-[450px] max-h-[600px] overflow-hidden">
          {!activePartner ? (
            <div className="flex-1 flex items-center justify-center p-6 text-sm text-[var(--pm-text-muted)] text-center">
              Swipe right or launch a Compatibility Sync to start chatting or calling!
            </div>
          ) : (
            <>
              {/* Chat Header */}
              <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-2.5 sm:py-3 border-b border-[var(--pm-border)]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src={activePartner.photos[0]}
                    alt={activePartner.name}
                    className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl object-cover shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="font-display text-sm sm:text-base font-bold truncate">
                      {activePartner.name}
                    </div>
                    <div className="text-[11px] sm:text-xs text-[var(--pm-text-muted)] truncate">
                      {partnerTyping
                        ? 'Typing...'
                        : !activeMatch && syncThreadId
                        ? 'Sync Mode Connected'
                        : activePartner.online
                        ? 'Active now'
                        : 'Offline'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                  <button
                    type="button"
                    aria-label="Audio Call"
                    onClick={() => startCall('audio')}
                    className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-[var(--pm-surface-muted)] hover:text-emerald-500 flex items-center justify-center cursor-pointer"
                  >
                    <Phone className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Video Call"
                    onClick={() => startCall('video')}
                    className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-[var(--pm-surface-muted)] hover:text-violet-500 flex items-center justify-center cursor-pointer"
                  >
                    <Video className="h-4 w-4" />
                  </button>
                  {activeMatch && (
                    <button
                      type="button"
                      aria-label="Unmatch"
                      onClick={handleUnmatch}
                      className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-[var(--pm-surface-muted)] hover:text-amber-500 flex items-center justify-center cursor-pointer"
                      title="Unmatch"
                    >
                      <UserMinus className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Block"
                    onClick={handleBlock}
                    className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-[var(--pm-surface-muted)] hover:text-rose-500 flex items-center justify-center cursor-pointer"
                    title="Block"
                  >
                    <Ban className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Report"
                    onClick={handleReport}
                    className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-[var(--pm-surface-muted)] hover:text-rose-500 flex items-center justify-center cursor-pointer"
                    title="Report"
                  >
                    <Flag className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Messages List */}
              <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2.5 sm:space-y-3">
                {messages.map((m) => {
                  const mine = m.senderId === currentUser.id;
                  const read = m.readBy.some((id) => id !== currentUser.id);
                  return (
                    <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-sm space-y-1.5 ${
                          mine
                            ? 'bg-gradient-to-r from-pink-500 to-violet-600 text-white'
                            : 'bg-[var(--pm-surface-muted)] text-[var(--pm-text)]'
                        }`}
                      >
                        {m.imageDataUrl && (
                          <img src={m.imageDataUrl} alt="Shared attachment" className="max-h-52 rounded-xl object-cover" />
                        )}
                        {m.voiceDataUrl && (
                          <div className="flex items-center gap-2">
                            <Volume2 className="h-4 w-4 shrink-0" />
                            <audio controls src={m.voiceDataUrl} className="h-8 max-w-[200px]" />
                          </div>
                        )}
                        {m.text && <p className="leading-relaxed break-words">{m.text}</p>}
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
                })}
                {partnerTyping && (
                  <div className="flex justify-start">
                    <div className="rounded-2xl bg-[var(--pm-surface-muted)] px-3.5 py-2 text-xs text-[var(--pm-text-muted)] animate-pulse">
                      {activePartner.name} is typing...
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Quick Icebreakers (scrollbar hidden on mobile & desktop) */}
              <div className="px-3 py-2 border-t border-[var(--pm-border)] flex items-center gap-1.5 overflow-x-auto no-scrollbar bg-[var(--pm-surface-muted)]/60">
                <span className="text-[10px] font-semibold text-[var(--pm-text-muted)] shrink-0">Icebreakers:</span>
                {[
                  'Coffee at a nearby cafe? ☕',
                  'Up for a Compatibility Sync? ⚡',
                  '3D Treasure Hunt race! 🗺️',
                ].map((ice) => (
                  <button
                    key={ice}
                    type="button"
                    onClick={() => sendMessage({ text: ice })}
                    className="shrink-0 rounded-lg border border-[var(--pm-border)] bg-[var(--pm-surface)] px-2.5 py-1 text-[11px] font-medium hover:border-pink-500/50 cursor-pointer whitespace-nowrap"
                  >
                    {ice}
                  </button>
                ))}
              </div>

              {/* Quick Emoji Bar */}
              {emojiOpen && (
                <div className="px-4 py-2 border-t border-[var(--pm-border)] flex flex-wrap gap-2 bg-[var(--pm-surface-muted)]">
                  {QUICK_EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setText((t) => t + em)}
                      className="text-lg hover:scale-110 transition-transform cursor-pointer"
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}

              {/* Mobile-Optimized Composer */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (text.trim()) sendMessage({ text });
                }}
                className="p-2 sm:p-3 border-t border-[var(--pm-border)] flex items-center gap-1.5 sm:gap-2"
              >
                <button
                  type="button"
                  aria-label="Emoji"
                  onClick={() => setEmojiOpen((o) => !o)}
                  className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-[var(--pm-surface-muted)] flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <Smile className="h-4 w-4" />
                </button>

                <label className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-[var(--pm-surface-muted)] flex items-center justify-center shrink-0 cursor-pointer">
                  <ImageIcon className="h-4 w-4" />
                  <input type="file" accept="image/*" onChange={handleImageSelect} className="hidden" />
                </label>

                <button
                  type="button"
                  aria-label="Voice note"
                  onClick={toggleVoiceRecord}
                  className={`h-9 w-9 sm:h-10 sm:w-10 rounded-xl flex items-center justify-center shrink-0 cursor-pointer ${
                    recording ? 'bg-rose-500 text-white' : 'bg-[var(--pm-surface-muted)]'
                  }`}
                >
                  {recording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>

                <input
                  type="text"
                  value={text}
                  onChange={(e) => handleTyping(e.target.value)}
                  placeholder="Write a message..."
                  className="flex-1 min-w-0 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3 py-2 text-sm outline-none focus:border-pink-500"
                />

                <button
                  type="submit"
                  aria-label="Send message"
                  className="h-9 w-9 sm:h-10 sm:w-auto sm:px-4 rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 text-white flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <Send className="h-4 w-4" />
                </button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
