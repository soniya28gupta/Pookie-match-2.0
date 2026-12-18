import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { captureRef } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import { api } from './api';
import { resolveMediaUri } from './media';
import { playTone } from './feedback';

type Game = 'glass_slipper' | 'sketch_mode' | 'escape_room' | 'truth_dare';
type Card = { key: string; symbol: string; up: boolean; matched: boolean };
type Segment = {
  x: number;
  y: number;
  length: number;
  angle: number;
  color: string;
  width: number;
};

type Props = {
  userPoints?: number;
  onPoints: (points: number, badges: string[]) => void;
  onOpenSync: () => void;
  dark?: boolean;
};

const symbols = ['👠', '💎', '🌹', '✨', '🦋', '👑'];
const prompts = [
  'Rooftop Cafe Sunset',
  'Golden Treasure Chest',
  'Heart-Shaped Key',
  'Starry Night Picnic',
];
const truthDare = [
  { type: 'Truth', text: 'What is the most memorable spontaneous date idea you want to try?' },
  { type: 'Dare', text: 'Send a 10-second voice note humming your favourite feel-good song.' },
  { type: 'Truth', text: 'What small detail instantly wins your heart on a first coffee?' },
  { type: 'Dare', text: 'Drop a Surprise Gift in a nearby cafe on the 3D Social Map!' },
  { type: 'Truth', text: 'Sunset beach walk or midnight city drive — and why?' },
  { type: 'Dare', text: 'Challenge a match to a 60% Compatibility Sync right now.' },
];

const gameCards: {
  id: Game | 'compat_sync';
  title: string;
  caption: string;
  reward: string;
  icon: string;
}[] = [
  {
    id: 'glass_slipper',
    title: 'Virtual Glass Slipper',
    caption: 'Pair the 6 glowing crystal relics in minimal moves.',
    reward: '+70 pts',
    icon: '👠',
  },
  {
    id: 'compat_sync',
    title: 'Compatibility Sync',
    caption: 'Two-device live 5-question match challenge.',
    reward: '+90 pts',
    icon: '⚡',
  },
  {
    id: 'sketch_mode',
    title: 'Sketch Mode',
    caption: 'Draw the secret date prompt on the interactive canvas.',
    reward: '+45 pts',
    icon: '🎨',
  },
  {
    id: 'escape_room',
    title: 'Co-Op Escape Room',
    caption: 'Unlock the 3-stage UV Prism & Cipher Vault.',
    reward: '+110 pts',
    icon: '🔐',
  },
  {
    id: 'truth_dare',
    title: 'Truth or Dare Wheel',
    caption: 'Spin the playful wheel for prompts & dare rewards.',
    reward: '+40 pts',
    icon: '🎡',
  },
];

const c = {
  pink: '#ec4899',
  purple: '#8b5cf6',
  ink: '#1b1128',
  muted: '#65557a',
  line: 'rgba(147, 51, 234, 0.14)',
  white: '#fff',
};

const palette = {
  light: {
    text: { color: c.ink },
    sub: { color: c.muted },
    card: { backgroundColor: 'white', borderColor: c.line },
    tile: { backgroundColor: '#f7f1fc', borderColor: c.line },
    input: { backgroundColor: 'white', borderColor: c.line, color: c.ink },
    border: { borderColor: c.line },
  },
  dark: {
    text: { color: '#f8f5ff' },
    sub: { color: '#b5a6cc' },
    card: { backgroundColor: '#160e24', borderColor: 'rgba(236,72,153,0.22)' },
    tile: { backgroundColor: '#211536', borderColor: 'rgba(236,72,153,0.22)' },
    input: { backgroundColor: '#211536', borderColor: 'rgba(236,72,153,0.22)', color: '#f8f5ff' },
    border: { borderColor: 'rgba(236,72,153,0.22)' },
  },
};

export function ArcadeScreen({ userPoints, onPoints, onOpenSync, dark = false }: Props) {
  const [active, setActive] = useState<Game | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [first, setFirst] = useState<number | null>(null);
  const [moves, setMoves] = useState(0);
  const [busy, setBusy] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [board, setBoard] = useState<any[]>([]);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [brushColor, setBrushColor] = useState(c.pink);
  const [brushWidth, setBrushWidth] = useState(5);
  const [sketchPrompt, setSketchPrompt] = useState(prompts[0]);
  const [exportingSketch, setExportingSketch] = useState(false);
  const sketchCanvasRef = useRef<View | null>(null);
  const [escapeStage, setEscapeStage] = useState(1);
  const [runeSequence, setRuneSequence] = useState<string[]>([]);
  const [cipher, setCipher] = useState('');
  const [wheelAngle, setWheelAngle] = useState(0);
  const wheelRotation = useRef(new Animated.Value(0)).current;
  const [spinning, setSpinning] = useState(false);
  const [prompt, setPrompt] = useState<
    (typeof truthDare)[number] | { type: string; text: string } | null
  >(null);
  const [customPrompt, setCustomPrompt] = useState('');
  const previousPoint = useRef<{ x: number; y: number } | null>(null);
  const runRef = useRef(0);
  const rewardedRuns = useRef(new Set<string>());
  const claimingRef = useRef(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheme = dark ? palette.dark : palette.light;

  async function loadLeaderboard() {
    try {
      const result: any = await api('/api/arcade/leaderboard');
      setBoard(result.leaderboard || []);
    } catch (e: any) {
      setError(e.message || 'Could not load the leaderboard.');
    }
  }

  useEffect(() => {
    void loadLeaderboard();
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, []);

  async function claim(gameId: Game, points: number, runKey: string): Promise<boolean> {
    if (claimingRef.current || rewardedRuns.current.has(runKey)) return false;
    rewardedRuns.current.add(runKey);
    claimingRef.current = true;
    setClaiming(true);
    setError('');
    setNotice('');
    try {
      const result: any = await api('/api/arcade/reward', {
        method: 'POST',
        body: JSON.stringify({ gameId, won: true, points }),
      });
      if (typeof result.points !== 'number') {
        throw new Error('The server did not return updated points.');
      }
      onPoints(result.points, result.badges || []);
      playTone('win');
      setNotice(`Reward unlocked! +${result.awarded ?? points} pts`);
      await loadLeaderboard();
      return true;
    } catch (e: any) {
      rewardedRuns.current.delete(runKey);
      setError(e.message || 'Reward request failed.');
      return false;
    } finally {
      claimingRef.current = false;
      setClaiming(false);
    }
  }

  function openGame(id: Game | 'compat_sync') {
    setError('');
    setNotice('');
    if (id === 'compat_sync') {
      onOpenSync();
      return;
    }
    runRef.current += 1;
    setActive(id);
    if (id === 'glass_slipper') startGlass();
    if (id === 'sketch_mode') {
      setSegments([]);
      setSketchPrompt(prompts[Math.floor(Math.random() * prompts.length)]);
    }
    if (id === 'escape_room') {
      setEscapeStage(1);
      setRuneSequence([]);
      setCipher('');
    }
    if (id === 'truth_dare') {
      setPrompt(null);
      setCustomPrompt('');
    }
  }

  function startGlass() {
    runRef.current += 1;
    const deck = [...symbols, ...symbols]
      .sort(() => Math.random() - 0.5)
      .map((symbol, i) => ({
        key: `${runRef.current}-${i}`,
        symbol,
        up: false,
        matched: false,
      }));
    setCards(deck);
    setFirst(null);
    setMoves(0);
    setBusy(false);
  }

  function flip(index: number) {
    const current = cards[index];
    if (busy || claiming || !current || current.up || current.matched || !cards.length) return;
    const next = cards.map((card, i) => (i === index ? { ...card, up: true } : card));
    setCards(next);
    if (first === null) {
      setFirst(index);
      return;
    }
    const a = first;
    const b = index;
    setFirst(null);
    setMoves((value) => value + 1);
    if (next[a].symbol === next[b].symbol) {
      const matched = next.map((card, i) =>
        i === a || i === b ? { ...card, matched: true } : card
      );
      setCards(matched);
      if (matched.every((card) => card.matched)) {
        void claim('glass_slipper', 70, `glass_slipper-${runRef.current}`);
      }
    } else {
      setBusy(true);
      hideTimer.current = setTimeout(() => {
        setCards((items) =>
          items.map((card, i) => (i === a || i === b ? { ...card, up: false } : card))
        );
        setBusy(false);
      }, 650);
    }
  }

  function touchStart(event: any) {
    previousPoint.current = {
      x: event.nativeEvent.locationX,
      y: event.nativeEvent.locationY,
    };
  }

  function touchMove(event: any) {
    const point = { x: event.nativeEvent.locationX, y: event.nativeEvent.locationY };
    const previous = previousPoint.current;
    if (previous) {
      const dx = point.x - previous.x;
      const dy = point.y - previous.y;
      const length = Math.sqrt(dx * dx + dy * dy);
      if (length > 1) {
        setSegments((items) => [
          ...items,
          {
            x: (point.x + previous.x) / 2,
            y: (point.y + previous.y) / 2,
            length,
            angle: Math.atan2(dy, dx),
            color: brushColor,
            width: brushWidth,
          },
        ]);
      }
    }
    previousPoint.current = point;
  }

  async function submitSketch() {
    const runKey = `sketch_mode-${runRef.current}-${Date.now()}`;
    const accepted = await claim('sketch_mode', 45, runKey);
    if (accepted) {
      setSegments([]);
      setSketchPrompt(prompts[Math.floor(Math.random() * prompts.length)]);
      runRef.current += 1;
    }
  }

  async function exportSketchPng() {
    if (exportingSketch || !sketchCanvasRef.current) return;
    setExportingSketch(true);
    setError('');
    try {
      const uri = await captureRef(sketchCanvasRef, {
        format: 'png',
        quality: 1,
        result: 'tmpfile',
      });
      if (!(await Sharing.isAvailableAsync())) {
        throw new Error('Sharing files is unavailable on this device.');
      }
      await Sharing.shareAsync(uri, {
        mimeType: 'image/png',
        dialogTitle: 'Save or share your PookieMatch sketch',
      });
    } catch (e: any) {
      setError(e?.message || 'Could not export the sketch as PNG.');
    } finally {
      setExportingSketch(false);
    }
  }

  function tapRune(color: string) {
    const next = [...runeSequence, color];
    setRuneSequence(next);
    if (next.length === 3) {
      if (next.join('-') === 'Rose-Amber-Violet') {
        setEscapeStage(2);
        setRuneSequence([]);
      } else {
        setRuneSequence([]);
        setError('That rune order did not open the lock. Try again.');
      }
    }
  }

  function spinWheel() {
    if (spinning) return;
    runRef.current += 1;
    setSpinning(true);
    setPrompt(null);
    const selected = Math.floor(Math.random() * truthDare.length);
    const targetAngle = wheelAngle + 1080 + selected * 60;
    Animated.timing(wheelRotation, {
      toValue: targetAngle,
      duration: 1100,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      const restingAngle = targetAngle % 360;
      setWheelAngle(restingAngle);
      wheelRotation.setValue(restingAngle);
      setSpinning(false);
      setPrompt(truthDare[selected]);
    });
  }

  const claimButton = (
    id: Game,
    points: number,
    label: string,
    runKey = `${id}-${runRef.current}`,
    onSuccess?: () => void
  ) => {
    const alreadyClaimed = rewardedRuns.current.has(runKey);
    return (
      <Pressable
        disabled={claiming || alreadyClaimed}
        onPress={async () => {
          if (await claim(id, points, runKey)) onSuccess?.();
        }}
        style={[s.primary, (claiming || alreadyClaimed) && s.disabled]}
      >
        <Text style={s.white}>
          {claiming ? 'Saving…' : alreadyClaimed ? 'Reward claimed' : label}
        </Text>
      </Pressable>
    );
  };

  return (
    <ScrollView contentContainerStyle={s.page}>
      <View style={s.topHeaderRow}>
        <View style={{ flex: 1 }}>
          <Text style={[s.title, scheme.text]}>Dating Arcade</Text>
          <Text style={[s.sub, scheme.sub]}>
            Play mini-games, earn points & badges, and climb the Explorer Leaderboard.
          </Text>
        </View>
        {userPoints != null && (
          <View style={[s.pointsPill, scheme.tile]}>
            <Ionicons name="trophy" size={14} color="#f59e0b" />
            <Text style={[s.pointsText, scheme.text]}>{userPoints} pts</Text>
          </View>
        )}
      </View>

      {!!notice && (
        <View style={s.toastBanner}>
          <Ionicons name="sparkles" size={15} color="#fff" />
          <Text style={s.toastText}>{notice}</Text>
        </View>
      )}

      {active === null ? (
        <>
          {gameCards.map((game) => (
            <Pressable
              key={game.id}
              onPress={() => openGame(game.id)}
              style={[s.gameCard, scheme.card]}
            >
              <View style={[s.gameIconWrap, scheme.tile]}>
                <Text style={s.gameIcon}>{game.icon}</Text>
              </View>
              <View style={s.gameInfo}>
                <Text style={[s.gameTitle, scheme.text]}>{game.title}</Text>
                <Text style={[s.sub, scheme.sub]}>{game.caption}</Text>
              </View>
              <View style={s.rewardPill}>
                <Text style={s.reward}>{game.reward}</Text>
              </View>
            </Pressable>
          ))}

          <View style={[s.card, scheme.card]}>
            <View style={s.boardHead}>
              <Ionicons name="trophy" size={18} color="#f59e0b" />
              <Text style={[s.heading, scheme.text]}>Explorer Leaderboard</Text>
            </View>
            {board.map((row: any) => {
              const photo = resolveMediaUri(row.photo);
              return (
                <View key={row.userId} style={[s.rank, scheme.border]}>
                  <View style={s.rankLeft}>
                    <Text style={s.rankNum}>#{row.rank}</Text>
                    {photo ? (
                      <Image source={{ uri: photo }} style={s.rankAvatar} />
                    ) : (
                      <View style={s.rankAvatarFallback} />
                    )}
                    <View>
                      <Text style={[s.rankText, scheme.text]}>{row.name}</Text>
                      {row.treasuresCollected != null && (
                        <Text style={[s.rankSub, scheme.sub]}>
                          {row.treasuresCollected} treasures
                        </Text>
                      )}
                    </View>
                  </View>
                  <Text style={s.reward}>{row.points} pts</Text>
                </View>
              );
            })}
            {!board.length && (
              <Text style={[s.sub, scheme.sub]}>No leaderboard entries available.</Text>
            )}
          </View>
        </>
      ) : (
        <View style={[s.card, scheme.card]}>
          <View style={s.header}>
            <View style={{ flex: 1 }}>
              <Text style={[s.heading, scheme.text]}>
                {active === 'glass_slipper'
                  ? 'Virtual Glass Slipper'
                  : active === 'sketch_mode'
                  ? 'Sketch Mode'
                  : active === 'escape_room'
                  ? `Co-Op Escape Room · Stage ${escapeStage}/3`
                  : 'Truth or Dare Wheel'}
              </Text>
              {active === 'glass_slipper' && (
                <Text style={[s.sub, scheme.sub]}>Moves · {moves}</Text>
              )}
              {active === 'sketch_mode' && (
                <Text style={[s.sub, scheme.sub]}>Prompt · {sketchPrompt}</Text>
              )}
            </View>
            <Pressable
              onPress={() => {
                setActive(null);
                setError('');
              }}
              style={[s.secondary, scheme.border]}
            >
              <Text style={s.link}>Back to Arcade</Text>
            </Pressable>
          </View>

          {active === 'glass_slipper' && (
            <>
              <Text style={[s.sub, scheme.sub]}>Find all six matching crystal pairs.</Text>
              <View style={s.grid}>
                {cards.map((card, i) => (
                  <Pressable
                    key={card.key}
                    disabled={busy || claiming || card.matched}
                    onPress={() => flip(i)}
                    style={[s.tile, scheme.tile, (card.up || card.matched) && s.tileUp]}
                  >
                    <Text style={s.symbol}>{card.up || card.matched ? card.symbol : '✦'}</Text>
                  </Pressable>
                ))}
              </View>
              {cards.length > 0 &&
                cards.every((card) => card.matched) &&
                claimButton('glass_slipper', 70, 'Claim Completed Game Reward')}
              <Pressable onPress={startGlass} style={[s.secondary, scheme.border, { marginTop: 12 }]}>
                <Text style={s.link}>Reset Game</Text>
              </Pressable>
            </>
          )}

          {active === 'sketch_mode' && (
            <>
              <View style={s.row}>
                {['#ec4899', '#8b5cf6', '#f59e0b', '#10b981', '#1b1128', '#ffffff'].map(
                  (color) => (
                    <Pressable
                      key={color}
                      accessibilityLabel={color === '#ffffff' ? 'Eraser' : `Brush ${color}`}
                      onPress={() => setBrushColor(color)}
                      style={[
                        s.swatch,
                        { backgroundColor: color },
                        brushColor === color && s.swatchSelected,
                      ]}
                    />
                  )
                )}
              </View>
              <View style={s.row}>
                {[3, 5, 8, 12].map((width) => (
                  <Pressable
                    key={width}
                    onPress={() => setBrushWidth(width)}
                    style={[
                      s.sizeChip,
                      scheme.tile,
                      brushWidth === width && s.selected,
                    ]}
                  >
                    <Text style={s.link}>{width}px</Text>
                  </Pressable>
                ))}
                <Pressable onPress={() => setSegments([])} style={[s.sizeChip, scheme.tile]}>
                  <Text style={s.link}>Clear</Text>
                </Pressable>
              </View>
              <View
                onStartShouldSetResponder={() => true}
                onMoveShouldSetResponder={() => true}
                onResponderTerminationRequest={() => false}
                onTouchStart={touchStart}
                onTouchMove={touchMove}
                onTouchEnd={() => {
                  previousPoint.current = null;
                }}
                ref={sketchCanvasRef}
                collapsable={false}
                style={s.canvas}
              >
                {segments.map((line, i) => (
                  <View
                    key={i}
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: line.x - line.length / 2,
                      top: line.y - line.width / 2,
                      width: line.length,
                      height: line.width,
                      borderRadius: line.width / 2,
                      backgroundColor: line.color,
                      transform: [{ rotate: `${line.angle}rad` }],
                    }}
                  />
                ))}
              </View>
              <Text style={[s.sub, scheme.sub]}>
                Prompt · {sketchPrompt}. Draw with your finger, save PNG, or submit for +45 pts.
              </Text>
              <Pressable
                disabled={exportingSketch}
                onPress={exportSketchPng}
                style={[s.secondary, scheme.border, exportingSketch && s.disabled, { marginTop: 10 }]}
              >
                <Text style={s.link}>{exportingSketch ? 'Exporting…' : 'Save / Share PNG'}</Text>
              </Pressable>
              <Pressable
                disabled={claiming}
                onPress={submitSketch}
                style={[s.primary, claiming && s.disabled]}
              >
                <Text style={s.white}>{claiming ? 'Saving…' : 'Submit Sketch (+45 pts)'}</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setSegments([]);
                  setSketchPrompt(prompts[Math.floor(Math.random() * prompts.length)]);
                  runRef.current += 1;
                }}
                style={[s.secondary, scheme.border, { marginTop: 10 }]}
              >
                <Text style={s.link}>New Prompt</Text>
              </Pressable>
            </>
          )}

          {active === 'escape_room' && (
            <>
              {escapeStage === 1 && (
                <>
                  <Text style={[s.sub, scheme.sub]}>
                    Lock 1 · Tap runes in sunset order: Rose → Amber → Violet.
                  </Text>
                  <View style={s.row}>
                    {['Rose', 'Violet', 'Amber'].map((color) => (
                      <Pressable
                        key={color}
                        onPress={() => tapRune(color)}
                        style={[s.rune, scheme.tile]}
                      >
                        <Text style={[s.runeText, scheme.text]}>{color}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Text style={[s.sub, scheme.sub]}>
                    Sequence · {runeSequence.join(' → ') || 'None'}
                  </Text>
                </>
              )}
              {escapeStage === 2 && (
                <>
                  <Text style={[s.sub, scheme.sub]}>
                    Lock 2 · Enter Hearts (9) + Keys (5) + Stars (4).
                  </Text>
                  <View style={s.row}>
                    <TextInput
                      keyboardType="number-pad"
                      value={cipher}
                      onChangeText={setCipher}
                      placeholder="Enter code"
                      placeholderTextColor={dark ? '#b5a6cc' : '#65557a'}
                      style={[s.input, scheme.input]}
                    />
                    <Pressable
                      onPress={() => {
                        if (cipher.trim() === '18') {
                          setEscapeStage(3);
                          setError('');
                        } else {
                          setError('That code did not unlock the dial.');
                        }
                      }}
                      style={[s.primary, { marginTop: 0 }]}
                    >
                      <Text style={s.white}>Unlock</Text>
                    </Pressable>
                  </View>
                </>
              )}
              {escapeStage === 3 && (
                <>
                  <Text style={s.trophy}>🗝️</Text>
                  <Text style={[s.sub, scheme.sub, { textAlign: 'center' }]}>
                    The Velvet Vault is unlocked!
                  </Text>
                  {claimButton(
                    'escape_room',
                    110,
                    'Open Vault & Claim 110 pts',
                    undefined,
                    () => setActive(null)
                  )}
                </>
              )}
            </>
          )}

          {active === 'truth_dare' && (
            <>
              <Animated.View
                style={[
                  s.wheel,
                  {
                    transform: [
                      {
                        rotate: wheelRotation.interpolate({
                          inputRange: [0, 2000],
                          outputRange: ['0deg', '2000deg'],
                          extrapolate: 'extend',
                        }),
                      },
                    ],
                  },
                ]}
              >
                <Text style={s.wheelText}>TRUTH · DARE · 💗</Text>
              </Animated.View>
              <Pressable
                disabled={spinning}
                onPress={spinWheel}
                style={[s.primary, spinning && s.disabled]}
              >
                <Text style={s.white}>{spinning ? 'Spinning…' : 'Spin Wheel'}</Text>
              </Pressable>
              {prompt && (
                <View style={[s.promptCard, scheme.tile]}>
                  <Text style={s.reward}>{prompt.type}</Text>
                  <Text style={[s.gameTitle, scheme.text, { marginTop: 4 }]}>{prompt.text}</Text>
                  {claimButton(
                    'truth_dare',
                    40,
                    'Mark Completed (+40 pts)',
                    `truth_dare-${runRef.current}-${prompt.text}`,
                    () => setPrompt(null)
                  )}
                </View>
              )}
              <View style={s.row}>
                <TextInput
                  value={customPrompt}
                  onChangeText={setCustomPrompt}
                  placeholder="Write your own Truth or Dare prompt…"
                  placeholderTextColor={dark ? '#b5a6cc' : '#65557a'}
                  style={[s.input, scheme.input]}
                />
                <Pressable
                  onPress={() => {
                    if (!customPrompt.trim()) return;
                    setPrompt({ type: 'Custom Dare', text: customPrompt.trim() });
                    setCustomPrompt('');
                  }}
                  style={[s.secondary, scheme.border]}
                >
                  <Text style={s.link}>Use</Text>
                </Pressable>
              </View>
            </>
          )}

          {!!error && <Text style={s.error}>{error}</Text>}
          {claiming && <ActivityIndicator color={c.pink} style={{ marginTop: 8 }} />}
        </View>
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { paddingBottom: 40 },
  topHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 22, fontWeight: '800', color: c.ink },
  sub: { color: c.muted, marginTop: 4, lineHeight: 18, fontSize: 13 },
  pointsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: 1,
  },
  pointsText: { fontSize: 12, fontWeight: '800' },
  toastBanner: {
    marginTop: 12,
    backgroundColor: c.pink,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  toastText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  card: {
    backgroundColor: c.white,
    borderWidth: 1,
    borderColor: c.line,
    borderRadius: 24,
    padding: 16,
    marginTop: 14,
  },
  heading: { fontSize: 18, fontWeight: '800', color: c.ink },
  boardHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  gameCard: {
    backgroundColor: c.white,
    borderWidth: 1,
    borderColor: c.line,
    borderRadius: 22,
    padding: 14,
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  gameIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gameIcon: { fontSize: 25 },
  gameInfo: { flex: 1 },
  gameTitle: { fontSize: 15, fontWeight: '800', color: c.ink },
  rewardPill: {
    backgroundColor: 'rgba(139, 92, 246, 0.14)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  reward: { fontSize: 12, fontWeight: '800', color: c.purple },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  rank: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: c.line,
  },
  rankLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  rankNum: { fontSize: 13, fontWeight: '800', color: c.pink, width: 28 },
  rankAvatar: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#fde7f3' },
  rankAvatarFallback: { width: 34, height: 34, borderRadius: 10, backgroundColor: '#fde7f3' },
  rankText: { color: c.ink, fontWeight: '700', fontSize: 14 },
  rankSub: { fontSize: 11, marginTop: 1 },
  primary: {
    backgroundColor: c.pink,
    padding: 13,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
    flex: 1,
  },
  white: { color: c.white, fontWeight: '800', textAlign: 'center' },
  secondary: {
    borderWidth: 1,
    borderColor: c.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  link: { color: c.purple, fontWeight: '700', textAlign: 'center' },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 9,
    marginTop: 15,
  },
  tile: {
    width: '30%',
    aspectRatio: 1,
    backgroundColor: '#ede5f5',
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#e3d4ef',
  },
  tileUp: { backgroundColor: '#fce7f3', borderColor: c.pink },
  symbol: { fontSize: 30 },
  canvas: {
    height: 270,
    backgroundColor: '#fff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: c.line,
    marginTop: 12,
    overflow: 'hidden',
  },
  swatch: {
    width: 30,
    height: 30,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  swatchSelected: { borderColor: c.purple, transform: [{ scale: 1.15 }] },
  sizeChip: { borderRadius: 10, backgroundColor: '#f7f1fc', padding: 8 },
  selected: { backgroundColor: '#fce7f3', borderColor: c.pink, borderWidth: 1 },
  input: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderColor: c.line,
    borderRadius: 12,
    padding: 11,
    color: c.ink,
  },
  rune: {
    flex: 1,
    padding: 16,
    backgroundColor: '#f7f1fc',
    borderRadius: 14,
    alignItems: 'center',
  },
  runeText: { color: c.ink, fontWeight: '800' },
  trophy: { fontSize: 56, textAlign: 'center', marginTop: 20 },
  wheel: {
    height: 210,
    width: 210,
    borderRadius: 110,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 18,
    backgroundColor: '#a855f7',
    borderWidth: 8,
    borderColor: c.pink,
  },
  wheelText: { fontSize: 17, fontWeight: '900', color: 'white', textAlign: 'center' },
  promptCard: {
    borderWidth: 1,
    borderColor: c.pink,
    borderRadius: 16,
    padding: 14,
    marginTop: 14,
  },
  error: { color: '#dc2626', marginTop: 10 },
  disabled: { opacity: 0.5 },
});
