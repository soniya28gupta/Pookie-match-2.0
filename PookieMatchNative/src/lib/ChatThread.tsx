import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { resolveMediaUri } from './media';
import { api } from './api';
import {
  playTone,
  playVoiceNote,
  startVoiceRecording,
  stopVoiceNote,
  stopVoiceRecording,
} from './feedback';

type Message = {
  id: string;
  matchId: string;
  senderId: string;
  text?: string;
  imageDataUrl?: string;
  voiceDataUrl?: string;
  voiceDurationSec?: number;
  createdAt: number;
  readBy: string[];
};

type Props = {
  matchId: string;
  userId: string;
  partnerId: string;
  partnerName: string;
  partnerPhoto?: string | null;
  partnerOnline?: boolean;
  isMatch?: boolean;
  event: { event: string; payload: any } | null;
  sendWsEvent?: (event: string, payload: Record<string, unknown>) => boolean;
  dark?: boolean;
  onStartCall: (target: { id: string; name: string }, mode: 'audio' | 'video') => void;
  onMatchRemoved?: () => void;
};

const c = {
  pink: '#ec4899',
  purple: '#8b5cf6',
  muted: '#65557a',
  white: '#fff',
  ink: '#1b1128',
  line: 'rgba(147, 51, 234, 0.14)',
};

const QUICK_EMOJIS = ['💖', '✨', '😂', '☕', '🎮', '🔥', '🙌', '🥳'];
const ICEBREAKERS = [
  'Coffee at a nearby cafe? ☕',
  'Up for a Compatibility Sync? ⚡',
  '3D Treasure Hunt race! 🗺️',
];

const resolveUri = resolveMediaUri;

export function ChatThread({
  matchId,
  userId,
  partnerId,
  partnerName,
  partnerPhoto,
  partnerOnline,
  isMatch = true,
  event,
  sendWsEvent,
  dark = false,
  onStartCall,
  onMatchRemoved,
}: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [partnerTyping, setPartnerTyping] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRef = useRef<ScrollView | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await api<{ messages: Message[] }>(
        isMatch
          ? `/api/messages/${encodeURIComponent(matchId)}`
          : `/api/messages/partner/${encodeURIComponent(partnerId)}`
      );
      setMessages(r.messages || []);
    } catch (e: any) {
      setError(e?.message || 'Could not load messages');
    } finally {
      setLoading(false);
    }
  }, [matchId, partnerId, isMatch]);

  useEffect(() => {
    setPartnerTyping(false);
    void load();
    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      stopVoiceNote();
    };
  }, [load]);

  useEffect(() => {
    if (!event) return;
    const p = event.payload || {};
    if (event.event === 'chat:message' && (p.message?.matchId === matchId || p.message?.senderId === partnerId)) {
      setMessages((prev) =>
        prev.some((m) => m.id === p.message.id)
          ? prev
          : [...prev, p.message].sort((a, b) => a.createdAt - b.createdAt)
      );
      if (p.message.senderId !== userId) {
        setPartnerTyping(false);
        playTone('collect');
        api(`/api/messages/${encodeURIComponent(p.message.matchId || matchId)}/read`, {
          method: 'POST',
        }).catch(() => {});
      }
    } else if (
      event.event === 'chat:typing' &&
      (p.matchId === matchId || p.userId === partnerId)
    ) {
      setPartnerTyping(Boolean(p.isTyping));
    } else if (event.event === 'chat:read' && p.matchId === matchId) {
      setMessages((prev) =>
        prev.map((m) =>
          m.readBy.includes(p.readerId) ? m : { ...m, readBy: [...m.readBy, p.readerId] }
        )
      );
    }
  }, [event, matchId, partnerId, userId]);

  const handleTyping = (val: string) => {
    setText(val);
    if (!sendWsEvent) return;
    sendWsEvent('chat:typing', {
      matchId,
      partnerUserId: partnerId,
      isTyping: val.length > 0,
    });
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      sendWsEvent('chat:typing', {
        matchId,
        partnerUserId: partnerId,
        isTyping: false,
      });
    }, 1500);
  };

  async function sendPayload(payload: {
    text?: string;
    imageDataUrl?: string;
    voiceDataUrl?: string;
    voiceDurationSec?: number;
  }) {
    if (sending) return;
    setSending(true);
    setError('');
    try {
      const endpoint = isMatch
        ? `/api/messages/${encodeURIComponent(matchId)}`
        : `/api/messages/partner/${encodeURIComponent(partnerId)}`;
      const r = await api<{ message: Message }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setMessages((prev) =>
        prev.some((m) => m.id === r.message.id)
          ? prev
          : [...prev, r.message].sort((a, b) => a.createdAt - b.createdAt)
      );
      setText('');
      playTone('click');
      sendWsEvent?.('chat:typing', { matchId, partnerUserId: partnerId, isTyping: false });
    } catch (e: any) {
      setError(e?.message || 'Could not send message');
    } finally {
      setSending(false);
    }
  }

  async function toggleVoiceRecord() {
    if (recording) {
      try {
        const res = await stopVoiceRecording();
        setRecording(false);
        await sendPayload({
          voiceDataUrl: res.voiceDataUrl,
          voiceDurationSec: res.durationSec,
        });
      } catch (e: any) {
        setRecording(false);
        setError(e?.message || 'Could not save voice note.');
      }
      return;
    }
    try {
      if (Platform.OS === 'android') {
        const granted = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO
        );
        if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
          setError('Microphone access is required to record voice notes.');
          return;
        }
      }
      await startVoiceRecording();
      setRecording(true);
      setError('');
    } catch (e: any) {
      setError(e?.message || 'Could not start voice recording.');
    }
  }

  async function toggleVoicePlay(m: Message) {
    if (!m.voiceDataUrl) return;
    if (playingVoiceId === m.id) {
      stopVoiceNote();
      setPlayingVoiceId(null);
      return;
    }
    setPlayingVoiceId(m.id);
    try {
      await playVoiceNote(m.voiceDataUrl);
    } finally {
      setPlayingVoiceId((cur) => (cur === m.id ? null : cur));
    }
  }

  async function pickImage() {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (perm.status !== 'granted') {
        setError('Allow photo library access to send an image.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.65,
        base64: true,
      });
      if (res.canceled || !res.assets?.[0]?.base64) return;
      const asset = res.assets[0];
      const mime = asset.mimeType || 'image/jpeg';
      await sendPayload({
        imageDataUrl: `data:${mime};base64,${asset.base64}`,
        text: text.trim() || '',
      });
    } catch (e: any) {
      setError(e?.message || 'Could not attach image.');
    }
  }

  function confirmUnmatch() {
    Alert.alert(`Unmatch ${partnerName}?`, 'This will end your match and remove the conversation.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Unmatch',
        style: 'destructive',
        onPress: async () => {
          try {
            await api(`/api/matches/${encodeURIComponent(matchId)}/unmatch`, { method: 'POST' });
            onMatchRemoved?.();
          } catch (e: any) {
            setError(e?.message || 'Could not unmatch');
          }
        },
      },
    ]);
  }

  function confirmBlock() {
    Alert.alert(`Block ${partnerName}?`, 'They will be removed from matches and Discover.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Block',
        style: 'destructive',
        onPress: async () => {
          try {
            await api('/api/safety/block', {
              method: 'POST',
              body: JSON.stringify({ targetUserId: partnerId }),
            });
            onMatchRemoved?.();
          } catch (e: any) {
            setError(e?.message || 'Could not block user');
          }
        },
      },
    ]);
  }

  function confirmReport() {
    Alert.alert(`Report ${partnerName}?`, 'Submit a safety report for review.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Report',
        onPress: async () => {
          try {
            await api('/api/safety/report', {
              method: 'POST',
              body: JSON.stringify({
                targetUserId: partnerId,
                reason: 'User safety report from chat',
              }),
            });
            setNotice('Safety report submitted. You can also block or unmatch anytime.');
          } catch (e: any) {
            setError(e?.message || 'Could not submit report');
          }
        },
      },
    ]);
  }

  const avatarUri = resolveUri(partnerPhoto);

  return (
    <View style={[s.card, dark && s.darkCard]}>
      {/* Chat Header */}
      <View style={[s.header, dark && s.darkBorder]}>
        <View style={s.headerLeft}>
          {avatarUri ? (
            <Image source={{ uri: avatarUri }} style={s.headerAvatar} />
          ) : (
            <View style={s.headerAvatarFallback}>
              <Text style={s.headerAvatarInitial}>{partnerName.slice(0, 1).toUpperCase()}</Text>
            </View>
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[s.partnerName, dark && s.darkText]} numberOfLines={1}>
              {partnerName}
            </Text>
            <Text style={[s.partnerSub, dark && s.darkMuted]} numberOfLines={1}>
              {partnerTyping
                ? 'Typing...'
                : !isMatch
                ? 'Sync Mode Connected'
                : partnerOnline
                ? 'Active now'
                : 'Offline'}
            </Text>
          </View>
        </View>

        <View style={s.headerActions}>
          <Pressable
            accessibilityLabel="Audio Call"
            onPress={() => onStartCall({ id: partnerId, name: partnerName }, 'audio')}
            style={[s.iconBtn, dark && s.darkIconBtn]}
          >
            <Ionicons name="call" size={16} color="#10b981" />
          </Pressable>
          <Pressable
            accessibilityLabel="Video Call"
            onPress={() => onStartCall({ id: partnerId, name: partnerName }, 'video')}
            style={[s.iconBtn, dark && s.darkIconBtn]}
          >
            <Ionicons name="videocam" size={16} color={c.purple} />
          </Pressable>
          {isMatch && (
            <Pressable
              accessibilityLabel="Unmatch"
              onPress={confirmUnmatch}
              style={[s.iconBtn, dark && s.darkIconBtn]}
            >
              <Ionicons name="person-remove" size={15} color="#f59e0b" />
            </Pressable>
          )}
          <Pressable
            accessibilityLabel="Block"
            onPress={confirmBlock}
            style={[s.iconBtn, dark && s.darkIconBtn]}
          >
            <Ionicons name="ban" size={15} color="#f43f5e" />
          </Pressable>
          <Pressable
            accessibilityLabel="Report"
            onPress={confirmReport}
            style={[s.iconBtn, dark && s.darkIconBtn]}
          >
            <Ionicons name="flag" size={15} color="#f43f5e" />
          </Pressable>
        </View>
      </View>

      {/* Messages List */}
      {loading ? (
        <ActivityIndicator color={c.pink} style={{ marginVertical: 28 }} />
      ) : (
        <ScrollView
          ref={scrollRef}
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
          style={s.history}
          contentContainerStyle={{ gap: 9, padding: 14 }}
        >
          {messages.map((m) => {
            const mine = m.senderId === userId;
            const read = m.readBy.some((id) => id !== userId);
            const imgUri = resolveUri(m.imageDataUrl);
            return (
              <View
                key={m.id}
                style={[
                  s.bubble,
                  mine ? s.mine : dark ? s.darkTheirs : s.theirs,
                ]}
              >
                {imgUri && (
                  <Image source={{ uri: imgUri }} style={s.msgImage} resizeMode="cover" />
                )}
                {!!m.voiceDataUrl && (
                  <Pressable
                    onPress={() => void toggleVoicePlay(m)}
                    style={[
                      s.voicePill,
                      {
                        backgroundColor: mine
                          ? 'rgba(255,255,255,0.2)'
                          : dark
                          ? 'rgba(236,72,153,0.16)'
                          : 'rgba(139,92,246,0.12)',
                      },
                    ]}
                  >
                    <Ionicons
                      name={playingVoiceId === m.id ? 'stop' : 'play'}
                      size={15}
                      color={mine ? c.white : c.pink}
                    />
                    <Text
                      style={{
                        color: mine ? c.white : dark ? '#f8f5ff' : c.ink,
                        fontSize: 12.5,
                        fontWeight: '700',
                      }}
                    >
                      {playingVoiceId === m.id ? 'Playing…' : 'Voice Note'}
                      {m.voiceDurationSec ? ` · ${m.voiceDurationSec}s` : ''}
                    </Text>
                  </Pressable>
                )}
                {!!m.text && (
                  <Text style={[s.msgText, { color: mine ? c.white : dark ? '#f8f5ff' : c.ink }]}>
                    {m.text}
                  </Text>
                )}
                <View style={s.stampRow}>
                  <Text
                    style={[
                      s.stamp,
                      { color: mine ? 'rgba(255,255,255,0.78)' : dark ? '#b5a6cc' : c.muted },
                    ]}
                  >
                    {new Date(m.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </Text>
                  {mine && (
                    <Ionicons
                      name={read ? 'checkmark-done' : 'checkmark'}
                      size={12}
                      color="rgba(255,255,255,0.85)"
                    />
                  )}
                </View>
              </View>
            );
          })}

          {partnerTyping && (
            <View style={[s.bubble, dark ? s.darkTheirs : s.theirs]}>
              <Text style={[s.typingText, dark && s.darkMuted]}>
                {partnerName} is typing...
              </Text>
            </View>
          )}

          {!messages.length && !partnerTyping && (
            <Text style={[s.emptyText, dark && s.darkMuted]}>
              No messages yet. Say hello or tap an icebreaker below!
            </Text>
          )}
        </ScrollView>
      )}

      {!!notice && <Text style={s.notice}>{notice}</Text>}
      {!!error && <Text style={s.error}>{error}</Text>}

      {/* Quick Icebreakers */}
      <View style={[s.iceBar, dark && s.darkSubBar, dark && s.darkBorder]}>
        <Text style={[s.iceLabel, dark && s.darkMuted]}>Icebreakers:</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {ICEBREAKERS.map((ice) => (
            <Pressable
              key={ice}
              onPress={() => void sendPayload({ text: ice })}
              style={[s.iceChip, dark && s.darkIconBtn, dark && s.darkBorder]}
            >
              <Text style={[s.iceChipText, dark && s.darkText]}>{ice}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      {/* Quick Emoji Bar */}
      {emojiOpen && (
        <View style={[s.emojiBar, dark && s.darkSubBar, dark && s.darkBorder]}>
          {QUICK_EMOJIS.map((em) => (
            <Pressable key={em} onPress={() => setText((t) => t + em)} style={s.emojiBtn}>
              <Text style={s.emojiText}>{em}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {/* Composer */}
      <View style={[s.composer, dark && s.darkBorder]}>
        <Pressable
          accessibilityLabel="Emoji"
          onPress={() => setEmojiOpen((o) => !o)}
          style={[s.toolBtn, dark && s.darkIconBtn]}
        >
          <Ionicons name="happy-outline" size={19} color={emojiOpen ? c.pink : dark ? '#b5a6cc' : c.muted} />
        </Pressable>

        <Pressable
          accessibilityLabel="Attach Image"
          onPress={() => void pickImage()}
          style={[s.toolBtn, dark && s.darkIconBtn]}
        >
          <Ionicons name="image-outline" size={19} color={dark ? '#b5a6cc' : c.muted} />
        </Pressable>

        <Pressable
          accessibilityLabel="Voice Note"
          onPress={() => void toggleVoiceRecord()}
          style={[
            s.toolBtn,
            dark && s.darkIconBtn,
            recording && { backgroundColor: '#f43f5e' },
          ]}
        >
          <Ionicons
            name={recording ? 'stop' : 'mic-outline'}
            size={19}
            color={recording ? '#fff' : dark ? '#b5a6cc' : c.muted}
          />
        </Pressable>

        <TextInput
          style={[s.input, dark && s.darkInput]}
          placeholder="Write a message..."
          placeholderTextColor={dark ? '#b5a6cc' : '#8c7ca3'}
          value={text}
          onChangeText={handleTyping}
          multiline
        />

        <Pressable
          disabled={sending || !text.trim()}
          style={[s.sendBtn, (!text.trim() || sending) && { opacity: 0.55 }]}
          onPress={() => void sendPayload({ text: text.trim() })}
        >
          {sending ? (
            <ActivityIndicator size="small" color={c.white} />
          ) : (
            <Ionicons name="send" size={16} color={c.white} />
          )}
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: c.white,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: c.line,
    overflow: 'hidden',
    marginTop: 10,
  },
  darkCard: { backgroundColor: '#160e24', borderColor: 'rgba(236,72,153,0.24)' },
  darkBorder: { borderColor: 'rgba(236,72,153,0.22)' },
  darkText: { color: '#f8f5ff' },
  darkMuted: { color: '#b5a6cc' },
  darkSubBar: { backgroundColor: 'rgba(33,21,54,0.75)' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderColor: c.line,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 },
  headerAvatar: { width: 38, height: 38, borderRadius: 12, backgroundColor: '#fde7f3' },
  headerAvatarFallback: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#fce7f3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerAvatarInitial: { color: c.pink, fontWeight: '800', fontSize: 16 },
  partnerName: { fontSize: 15, fontWeight: '800', color: c.ink },
  partnerSub: { fontSize: 11, color: c.muted, marginTop: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#f7f1fc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  darkIconBtn: { backgroundColor: '#211536' },
  history: { maxHeight: 330, minHeight: 160 },
  bubble: {
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 18,
    maxWidth: '82%',
    gap: 5,
  },
  mine: { alignSelf: 'flex-end', backgroundColor: c.pink },
  theirs: { alignSelf: 'flex-start', backgroundColor: '#f7f1fc' },
  darkTheirs: { alignSelf: 'flex-start', backgroundColor: '#211536' },
  msgImage: { width: 200, height: 150, borderRadius: 12 },
  voicePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 12,
  },
  msgText: { fontSize: 14, lineHeight: 20 },
  stampRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4 },
  stamp: { fontSize: 10 },
  typingText: { fontSize: 12, color: c.muted, fontStyle: 'italic' },
  emptyText: { textAlign: 'center', color: c.muted, fontSize: 13, paddingVertical: 28 },
  notice: { color: '#15803d', fontSize: 12, paddingHorizontal: 14, paddingBottom: 6 },
  error: { color: '#dc2626', fontSize: 12, paddingHorizontal: 14, paddingBottom: 6 },
  iceBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderColor: c.line,
    backgroundColor: '#faf6fd',
  },
  iceLabel: { fontSize: 10, fontWeight: '700', color: c.muted },
  iceChip: {
    borderWidth: 1,
    borderColor: c.line,
    backgroundColor: c.white,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  iceChipText: { fontSize: 11, fontWeight: '600', color: c.ink },
  emojiBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderColor: c.line,
    backgroundColor: '#f7f1fc',
  },
  emojiBtn: { padding: 2 },
  emojiText: { fontSize: 20 },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    padding: 10,
    borderTopWidth: 1,
    borderColor: c.line,
  },
  toolBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#f7f1fc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    minWidth: 0,
    backgroundColor: '#f7f1fc',
    borderWidth: 1,
    borderColor: c.line,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: c.ink,
    maxHeight: 90,
    fontSize: 14,
  },
  darkInput: {
    backgroundColor: '#211536',
    borderColor: 'rgba(236,72,153,0.22)',
    color: '#f8f5ff',
  },
  sendBtn: {
    width: 40,
    height: 38,
    borderRadius: 12,
    backgroundColor: c.pink,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
