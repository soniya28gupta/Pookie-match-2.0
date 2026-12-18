import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from './api';
import { playTone } from './feedback';

type Props = {
  user: any;
  profiles: any[];
  matches: any[];
  event: any;
  dark?: boolean;
  onStartCall: (target: { id: string; name: string }, mode: 'audio' | 'video') => void;
  onOpenChat?: (partnerId: string, partnerName: string, matchId?: string | null) => void;
};

const c = {
  pink: '#ec4899',
  purple: '#8b5cf6',
  ink: '#1b1128',
  muted: '#65557a',
  line: 'rgba(147, 51, 234, 0.14)',
  white: '#fff',
};

const QUICK_PARTNERS = [
  { id: 'demo-003', name: 'Ananya', detail: 'Demo · Coffee & Matcha' },
  { id: 'demo-004', name: 'Kabir', detail: 'Demo · Indie Books & Art' },
  { id: 'demo-005', name: 'Meera', detail: 'Demo · Sunset Walks' },
  { id: 'demo-006', name: 'Arjun', detail: 'Demo · Acoustic Guitar' },
];

const QUICK_REPLIES = [
  'Same vibe! ⚡',
  'Guess my pick 👀',
  'Quick audio call? 📞',
  'Video chat after this? 🎥',
];

export function SyncScreen({
  user,
  profiles,
  matches,
  event,
  dark = false,
  onStartCall,
  onOpenChat,
}: Props) {
  const [sessions, setSessions] = useState<any[]>([]);
  const [candidateProfiles, setCandidateProfiles] = useState<any[]>(profiles);
  const [candidateMatches, setCandidateMatches] = useState<any[]>(matches);
  const [target, setTarget] = useState('');
  const [threshold, setThreshold] = useState(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [seconds, setSeconds] = useState(20);
  const [chatText, setChatText] = useState('');
  const [chatMessages, setChatMessages] = useState<any[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const progressAnim = useRef(new Animated.Value(0)).current;

  async function load() {
    try {
      const [r, d, m]: any = await Promise.all([
        api('/api/sync/active'),
        api('/api/discover'),
        api('/api/matches'),
      ]);
      setSessions(r.sessions || []);
      setCandidateProfiles(d.profiles || []);
      setCandidateMatches(m.matches || []);
    } catch (e: any) {
      setError(e.message || 'Could not load Sync data');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (event && String(event.event).startsWith('sync:')) {
      void load();
    }
  }, [event]);

  async function act(path: string, body: any) {
    if (busy) return;
    playTone('click');
    setBusy(true);
    setError('');
    try {
      const r: any = await api(path, { method: 'POST', body: JSON.stringify(body) });
      if (r.session) {
        if (r.session.status === 'completed' && r.session.matched) playTone('match');
        setSessions((prev) => [r.session, ...prev.filter((x) => x.id !== r.session.id)]);
      } else {
        await load();
      }
    } catch (e: any) {
      setError(e.message || 'Sync request failed');
    } finally {
      setBusy(false);
    }
  }

  const candidates = [
    ...candidateMatches.map((m) => ({
      id: m.otherUser?.id,
      name: m.otherUser?.name || 'Match',
      detail: 'Mutual Match',
    })),
    ...candidateProfiles.map((p) => ({
      id: p.id,
      name: p.name,
      detail: `${p.city || 'Nearby'} · ${p.compatibilityHint || 0}% vibe`,
    })),
    ...QUICK_PARTNERS,
  ].filter((x, i, a) => x.id && a.findIndex((y) => y.id === x.id) === i);

  const active = sessions.find((x) => x.status === 'active');
  const partnerId = active
    ? active.challengerId === user.id
      ? active.targetId
      : active.challengerId
    : null;

  useEffect(() => {
    setSeconds(20);
    if (!active) return;
    const pct =
      active.questions?.length > 0
        ? (active.currentQuestionIndex + 1) / active.questions.length
        : 0;
    Animated.timing(progressAnim, {
      toValue: pct,
      duration: 280,
      useNativeDriver: false,
    }).start();
    const timer = setInterval(() => setSeconds((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(timer);
  }, [active?.id, active?.currentQuestionIndex, active?.status, progressAnim]);

  useEffect(() => {
    if (!partnerId || !active) return;
    api(`/api/messages/partner/${encodeURIComponent(partnerId)}`)
      .then((r: any) => setChatMessages(r.messages || []))
      .catch((e: any) => setError(e.message || 'Could not load Sync chat'));
  }, [partnerId, active?.id]);

  useEffect(() => {
    if (event?.event === 'chat:message' && event.payload?.message?.senderId === partnerId) {
      const m = event.payload.message;
      setChatMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
    }
  }, [event, partnerId]);

  async function sendChat(value = chatText) {
    const clean = value.trim();
    if (!clean || !partnerId || chatBusy) return;
    setChatBusy(true);
    setError('');
    try {
      const r: any = await api(`/api/messages/partner/${encodeURIComponent(partnerId)}`, {
        method: 'POST',
        body: JSON.stringify({ text: clean }),
      });
      if (r.message) {
        setChatMessages((prev) =>
          prev.some((m) => m.id === r.message.id) ? prev : [...prev, r.message]
        );
      }
      setChatText('');
    } catch (e: any) {
      setError(e.message || 'Could not send Sync message');
    } finally {
      setChatBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={s.page}>
      <View style={s.headerBlock}>
        <Text style={[s.title, dark && s.darkText]}>Real-Time Compatibility Sync</Text>
        <Text style={[s.sub, dark && s.darkSub]}>
          Two explorers · 5 live questions · match answers to unlock instant connection.
        </Text>
      </View>

      {sessions
        .filter((x) => !['declined', 'abandoned'].includes(x.status))
        .map((x) => {
          const otherId = x.challengerId === user.id ? x.targetId : x.challengerId;
          const otherName = x.challengerId === user.id ? x.targetName : x.challengerName;
          return (
            <View style={[s.card, dark && s.darkCard]} key={x.id}>
              <View style={s.sessionHead}>
                <View style={s.sessionBadge}>
                  <Ionicons name="flash" size={14} color="#fff" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[s.cardTitle, dark && s.darkText]}>
                    {x.challengerName} ↔ {x.targetName}
                  </Text>
                  <Text style={[s.sub, dark && s.darkSub, { marginTop: 2 }]}>
                    Status: {x.status}
                  </Text>
                </View>
              </View>

              {x.status === 'pending' && x.targetId === user.id && (
                <View style={s.row}>
                  <Pressable
                    disabled={busy}
                    style={s.primary}
                    onPress={() => act(`/api/sync/${x.id}/respond`, { accept: true })}
                  >
                    <Text style={s.whiteText}>Accept Challenge</Text>
                  </Pressable>
                  <Pressable
                    disabled={busy}
                    style={[s.secondary, dark && s.darkSecondary]}
                    onPress={() => act(`/api/sync/${x.id}/respond`, { accept: false })}
                  >
                    <Text style={[s.secondaryText, dark && s.darkText]}>Decline</Text>
                  </Pressable>
                </View>
              )}

              {x.status === 'pending' && x.challengerId === user.id && (
                <Text style={[s.waitingText, dark && s.darkSub]}>
                  Waiting for {x.targetName} to accept…
                </Text>
              )}

              {x.status === 'active' &&
                (() => {
                  const q = x.questions?.[x.currentQuestionIndex];
                  if (!q) {
                    return (
                      <Text style={[s.sub, dark && s.darkSub]}>
                        Waiting for the other explorer…
                      </Text>
                    );
                  }
                  const my = x.answers?.[q.id]?.[user.id];
                  return (
                    <>
                      <View style={s.qMetaRow}>
                        <Text style={[s.qCount, dark && s.darkSub]}>
                          Question {x.currentQuestionIndex + 1} / {x.questions.length} · {q.category}
                        </Text>
                        <View style={s.timerPill}>
                          <Ionicons name="time-outline" size={13} color={c.pink} />
                          <Text style={s.timerText}>{seconds}s</Text>
                        </View>
                      </View>

                      <View style={[s.track, dark && s.darkOption]}>
                        <Animated.View
                          style={[
                            s.progress,
                            {
                              width: progressAnim.interpolate({
                                inputRange: [0, 1],
                                outputRange: ['0%', '100%'],
                              }),
                            },
                          ]}
                        />
                      </View>

                      <Text style={[s.prompt, dark && s.darkText]}>{q.prompt}</Text>
                      {q.options.map((o: string, i: number) => (
                        <Pressable
                          key={`${q.id}-${i}`}
                          disabled={busy || my !== undefined}
                          style={[
                            s.option,
                            dark && s.darkOption,
                            my === i && s.chosen,
                          ]}
                          onPress={() =>
                            act(`/api/sync/${x.id}/answer`, { questionId: q.id, optionIndex: i })
                          }
                        >
                          <Text
                            style={[
                              s.optionText,
                              dark && s.darkText,
                              my === i && { color: c.pink, fontWeight: '800' },
                            ]}
                          >
                            {o}
                          </Text>
                        </Pressable>
                      ))}

                      {my !== undefined && (
                        <Text style={[s.sub, dark && s.darkSub]}>
                          Answer locked · waiting for {otherName}…
                        </Text>
                      )}

                      {/* Live Sync Partner Chat & Calls */}
                      <View style={[s.inlineChatBox, dark && s.darkSubBox]}>
                        <View style={s.inlineChatHeader}>
                          <Text style={[s.inlineChatTitle, dark && s.darkText]}>
                            Live Sync Chat · {otherName}
                          </Text>
                          <View style={{ flexDirection: 'row', gap: 6 }}>
                            <Pressable
                              onPress={() => onStartCall({ id: otherId, name: otherName }, 'audio')}
                              style={[s.miniCallBtn, { borderColor: '#34d399' }]}
                            >
                              <Ionicons name="call" size={14} color="#10b981" />
                            </Pressable>
                            <Pressable
                              onPress={() => onStartCall({ id: otherId, name: otherName }, 'video')}
                              style={[s.miniCallBtn, { borderColor: '#a78bfa' }]}
                            >
                              <Ionicons name="videocam" size={14} color={c.purple} />
                            </Pressable>
                          </View>
                        </View>

                        <ScrollView style={{ maxHeight: 130 }} contentContainerStyle={{ gap: 6 }}>
                          {chatMessages.map((m: any) => {
                            const mine = m.senderId === user.id;
                            return (
                              <View
                                key={m.id}
                                style={[
                                  s.chatBubble,
                                  mine ? s.chatMine : dark ? s.darkCard : s.chatTheirs,
                                ]}
                              >
                                <Text
                                  style={{
                                    color: mine ? '#fff' : dark ? '#f8f5ff' : c.ink,
                                    fontSize: 13,
                                  }}
                                >
                                  {m.text || ''}
                                </Text>
                              </View>
                            );
                          })}
                        </ScrollView>

                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          contentContainerStyle={{ gap: 6, paddingVertical: 8 }}
                        >
                          {QUICK_REPLIES.map((qr) => (
                            <Pressable
                              key={qr}
                              style={[s.qrChip, dark && s.darkOption]}
                              onPress={() => void sendChat(qr)}
                            >
                              <Text style={[s.qrText, dark && s.darkText]}>{qr}</Text>
                            </Pressable>
                          ))}
                        </ScrollView>

                        <View style={s.row}>
                          <TextInput
                            style={[s.chatInput, dark && s.darkInput]}
                            value={chatText}
                            onChangeText={setChatText}
                            placeholder={`Message ${otherName}...`}
                            placeholderTextColor={dark ? '#b5a6cc' : '#8c7ca3'}
                          />
                          <Pressable
                            disabled={chatBusy || !chatText.trim()}
                            style={s.sendSmall}
                            onPress={() => void sendChat()}
                          >
                            <Ionicons name="send" size={15} color="#fff" />
                          </Pressable>
                        </View>
                      </View>
                    </>
                  );
                })()}

              {x.status === 'completed' && (
                <View style={s.completedBox}>
                  <Text style={s.score}>{x.compatibilityPercent}%</Text>
                  <Text style={[s.cardTitle, dark && s.darkText, { textAlign: 'center' }]}>
                    {x.matched ? 'Sync Match Unlocked!' : 'Vibe Check Complete'}
                  </Text>
                  <Text style={[s.sub, dark && s.darkSub, { textAlign: 'center' }]}>
                    Matched on {x.sharedCount} of {x.questions?.length} questions · threshold{' '}
                    {x.thresholdPercent}%
                  </Text>

                  {onOpenChat && (
                    <Pressable
                      onPress={() => onOpenChat(otherId, otherName, x.matchId || null)}
                      style={s.primary}
                    >
                      <Text style={s.whiteText}>Open Chat with {otherName}</Text>
                    </Pressable>
                  )}

                  {x.questions?.map((q: any) => (
                    <View key={q.id} style={[s.breakdownItem, dark && s.darkOption]}>
                      <Text style={[s.breakdownQ, dark && s.darkText]}>{q.prompt}</Text>
                      <Text style={[s.breakdownA, dark && s.darkSub]}>
                        You: {q.options[x.answers?.[q.id]?.[user.id]] ?? '—'} · Partner:{' '}
                        {q.options[x.answers?.[q.id]?.[otherId]] ?? '—'}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          );
        })}

      {/* Start a New Sync Challenge */}
      <View style={[s.card, dark && s.darkCard]}>
        <Text style={[s.cardTitle, dark && s.darkText]}>Launch a Sync Challenge</Text>
        <Text style={[s.sub, dark && s.darkSub]}>
          Match threshold: <Text style={{ color: c.pink, fontWeight: '800' }}>{threshold}%</Text>
        </Text>
        <View style={s.row}>
          {[40, 60, 80].map((n) => (
            <Pressable
              key={n}
              onPress={() => setThreshold(n)}
              style={[s.threshold, dark && s.darkOption, threshold === n && s.chosen]}
            >
              <Text
                style={[
                  s.thresholdText,
                  dark && s.darkText,
                  threshold === n && { color: c.pink, fontWeight: '800' },
                ]}
              >
                {n}%
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={[s.sub, dark && s.darkSub, { marginTop: 14 }]}>
          Choose a match or explorer
        </Text>
        {candidates.map((p) => (
          <Pressable
            key={p.id}
            onPress={() => setTarget(p.id)}
            style={[s.person, dark && s.darkOption, target === p.id && s.chosen]}
          >
            <Text style={[s.optionText, dark && s.darkText]}>{p.name}</Text>
            <Text style={[s.sub, dark && s.darkSub, { marginTop: 2 }]}>{p.detail}</Text>
          </Pressable>
        ))}

        <Pressable
          disabled={!target || busy}
          style={[s.primary, (!target || busy) && { opacity: 0.5 }]}
          onPress={() => act('/api/sync/challenge', { targetUserId: target, thresholdPercent: threshold })}
        >
          {busy ? (
            <ActivityIndicator color={c.white} />
          ) : (
            <Text style={s.whiteText}>⚡ Send Live Sync Challenge</Text>
          )}
        </Pressable>
      </View>

      {!!error && <Text style={s.error}>{error}</Text>}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { paddingBottom: 40 },
  headerBlock: { marginBottom: 4 },
  title: { fontSize: 22, fontWeight: '800', color: c.ink },
  darkText: { color: '#f8f5ff' },
  sub: { color: c.muted, marginTop: 4, lineHeight: 19, fontSize: 13 },
  darkSub: { color: '#b5a6cc' },
  card: {
    backgroundColor: c.white,
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 24,
    padding: 16,
    marginTop: 14,
  },
  darkCard: { backgroundColor: '#160e24', borderColor: 'rgba(236,72,153,0.24)' },
  sessionHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sessionBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: c.pink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: { fontSize: 17, fontWeight: '800', color: c.ink },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  primary: {
    backgroundColor: c.pink,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 14,
    alignItems: 'center',
    marginTop: 12,
    flex: 1,
  },
  whiteText: { color: c.white, fontWeight: '800', fontSize: 14 },
  secondary: {
    borderColor: c.line,
    borderWidth: 1,
    paddingVertical: 13,
    borderRadius: 14,
    marginTop: 12,
    flex: 1,
    alignItems: 'center',
  },
  darkSecondary: { borderColor: 'rgba(236,72,153,0.3)' },
  secondaryText: { color: c.ink, fontWeight: '700' },
  waitingText: { color: c.muted, marginTop: 10, fontStyle: 'italic' },
  qMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
  },
  qCount: { fontSize: 12, fontWeight: '700', color: c.muted },
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(236,72,153,0.12)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  timerText: { color: c.pink, fontWeight: '800', fontSize: 12 },
  track: {
    height: 7,
    backgroundColor: '#f7f1fc',
    borderRadius: 5,
    overflow: 'hidden',
    marginTop: 8,
  },
  progress: { height: 7, backgroundColor: c.pink, borderRadius: 5 },
  prompt: { fontSize: 18, fontWeight: '800', color: c.ink, marginTop: 14, lineHeight: 24 },
  option: {
    padding: 13,
    borderRadius: 14,
    backgroundColor: '#f7f1fc',
    marginTop: 8,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  darkOption: { backgroundColor: '#211536' },
  chosen: { borderWidth: 1.5, borderColor: c.pink, backgroundColor: 'rgba(236,72,153,0.14)' },
  optionText: { color: c.ink, fontWeight: '700', fontSize: 14 },
  threshold: {
    padding: 11,
    borderRadius: 12,
    backgroundColor: '#f7f1fc',
    flex: 1,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  thresholdText: { color: c.ink, fontWeight: '700' },
  person: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#f7f1fc',
    marginTop: 8,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  inlineChatBox: {
    marginTop: 16,
    borderRadius: 16,
    backgroundColor: '#faf6fd',
    padding: 12,
    borderWidth: 1,
    borderColor: c.line,
  },
  darkSubBox: { backgroundColor: '#1b112d', borderColor: 'rgba(236,72,153,0.2)' },
  inlineChatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  inlineChatTitle: { fontSize: 13, fontWeight: '800', color: c.ink },
  miniCallBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatBubble: { paddingHorizontal: 11, paddingVertical: 8, borderRadius: 14, maxWidth: '85%' },
  chatMine: { alignSelf: 'flex-end', backgroundColor: c.pink },
  chatTheirs: { alignSelf: 'flex-start', backgroundColor: '#ffffff' },
  qrChip: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: c.line,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  qrText: { fontSize: 11, fontWeight: '700', color: c.ink },
  chatInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: c.line,
    backgroundColor: '#fff',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: c.ink,
  },
  darkInput: {
    borderColor: 'rgba(236,72,153,0.24)',
    backgroundColor: '#211536',
    color: '#f8f5ff',
  },
  sendSmall: {
    width: 40,
    height: 38,
    borderRadius: 12,
    backgroundColor: c.pink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  completedBox: { marginTop: 10, gap: 6 },
  score: { fontSize: 44, fontWeight: '900', color: c.pink, textAlign: 'center', marginTop: 4 },
  breakdownItem: {
    borderRadius: 14,
    padding: 12,
    backgroundColor: '#f7f1fc',
    marginTop: 6,
    gap: 4,
  },
  breakdownQ: { fontSize: 13, fontWeight: '700', color: c.ink },
  breakdownA: { fontSize: 12, color: c.muted },
  error: { color: '#dc2626', marginTop: 12, fontSize: 13 },
});
