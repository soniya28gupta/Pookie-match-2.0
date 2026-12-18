import { useEffect, useRef, useState } from 'react';
import {
  Award,
  Brush,
  CheckCircle2,
  KeyRound,
  RotateCcw,
  Sparkles,
  Trophy,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { playTone } from '../lib/feedback';
import type { ArcadeGameId, UserProfile } from '../types';

interface ArcadeViewProps {
  currentUser: UserProfile;
  onPointsUpdated: (newPoints: number, badges?: string[]) => void;
  onOpenSync: () => void;
  sendWsEvent: (event: string, payload: Record<string, unknown>) => void;
}

interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  photo: string;
  points: number;
  treasuresCollected: number;
}

const SLIPPER_SYMBOLS = ['👠', '💎', '🌹', '✨', '🦋', '👑'];
const SKETCH_PROMPTS = ['Rooftop Cafe Sunset', 'Golden Treasure Chest', 'Heart-Shaped Key', 'Starry Night Picnic'];
const TRUTH_DARE_ITEMS = [
  { type: 'Truth', text: 'What is the most memorable spontaneous date idea you want to try?' },
  { type: 'Dare', text: 'Send a 10-second voice note humming your favourite feel-good song.' },
  { type: 'Truth', text: 'What small detail instantly wins your heart on a first coffee?' },
  { type: 'Dare', text: 'Drop a Surprise Gift in a nearby cafe on the 3D Social Map!' },
  { type: 'Truth', text: 'Sunset beach walk or midnight city drive — and why?' },
  { type: 'Dare', text: 'Challenge a match to a 60% Compatibility Sync right now.' },
];

export function ArcadeView({ currentUser, onPointsUpdated, onOpenSync }: ArcadeViewProps) {
  const [activeGame, setActiveGame] = useState<ArcadeGameId | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  // Glass Slipper state
  const [cards, setCards] = useState<Array<{ id: number; sym: string; flipped: boolean; matched: boolean }>>([]);
  const [flippedIndices, setFlippedIndices] = useState<number[]>([]);
  const [moves, setMoves] = useState(0);

  // Sketch Mode state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const [brushColor, setBrushColor] = useState('#ec4899');
  const [brushSize, setBrushSize] = useState(5);
  const [sketchPrompt, setSketchPrompt] = useState(SKETCH_PROMPTS[0]);

  // Escape Room state
  const [escapeStage, setEscapeStage] = useState(1);
  const [uvCode, setUvCode] = useState<string[]>([]);
  const [cipherInput, setCipherInput] = useState('');

  // Truth or Dare state
  const [wheelAngle, setWheelAngle] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [wheelPrompt, setWheelPrompt] = useState<(typeof TRUTH_DARE_ITEMS)[number] | null>(null);
  const [customPromptText, setCustomPromptText] = useState('');

  function loadLeaderboard() {
    apiFetch<{ leaderboard: LeaderboardEntry[] }>('/api/arcade/leaderboard')
      .then((res) => setLeaderboard(res.leaderboard))
      .catch(() => {});
  }

  useEffect(() => {
    loadLeaderboard();
  }, []);

  async function claimReward(gameId: ArcadeGameId, won: boolean, points: number, message: string) {
    try {
      const res = await apiFetch<{ points: number; badges: string[] }>('/api/arcade/reward', {
        method: 'POST',
        body: JSON.stringify({ gameId, won, points }),
      });
      onPointsUpdated(res.points, res.badges);
      playTone('win');
      setToast(`${message} (+${points} pts)`);
      loadLeaderboard();
      setTimeout(() => setToast(null), 3500);
    } catch {
      // ignore
    }
  }

  function initGlassSlipper() {
    const deck = [...SLIPPER_SYMBOLS, ...SLIPPER_SYMBOLS]
      .sort(() => Math.random() - 0.5)
      .map((sym, idx) => ({ id: idx, sym, flipped: false, matched: false }));
    setCards(deck);
    setFlippedIndices([]);
    setMoves(0);
    setActiveGame('glass_slipper');
  }

  function flipCard(idx: number) {
    if (flippedIndices.length >= 2 || cards[idx].flipped || cards[idx].matched) return;
    const next = cards.map((c, i) => (i === idx ? { ...c, flipped: true } : c));
    const nextFlipped = [...flippedIndices, idx];
    setCards(next);
    setFlippedIndices(nextFlipped);

    if (nextFlipped.length === 2) {
      setMoves((m) => m + 1);
      const [a, b] = nextFlipped;
      if (next[a].sym === next[b].sym) {
        const matchedDeck = next.map((c, i) => (i === a || i === b ? { ...c, matched: true } : c));
        setCards(matchedDeck);
        setFlippedIndices([]);
        if (matchedDeck.every((c) => c.matched)) {
          claimReward('glass_slipper', true, 70, 'Crystal Slipper Pairs Complete!');
        }
      } else {
        setTimeout(() => {
          setCards((prev) => prev.map((c, i) => (i === a || i === b ? { ...c, flipped: false } : c)));
          setFlippedIndices([]);
        }, 650);
      }
    }
  }

  function startSketchDraw(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    ctx.strokeStyle = brushColor;
    ctx.lineWidth = brushSize;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    drawingRef.current = true;
  }

  function moveSketchDraw(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    ctx.lineTo(x, y);
    ctx.stroke();
  }

  function clearSketch() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
  }

  function downloadSketchPng() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = 'pookiematch-sketch.png';
    a.click();
  }

  function spinTruthDare() {
    if (spinning) return;
    setSpinning(true);
    const chosenIdx = Math.floor(Math.random() * TRUTH_DARE_ITEMS.length);
    const extraSpins = 1080 + chosenIdx * (360 / TRUTH_DARE_ITEMS.length);
    setWheelAngle((prev) => prev + extraSpins);
    setTimeout(() => {
      setSpinning(false);
      setWheelPrompt(TRUTH_DARE_ITEMS[chosenIdx]);
    }, 1100);
  }

  const gamesList: Array<{
    id: ArcadeGameId;
    title: string;
    subtitle: string;
    reward: string;
    emoji: string;
    onOpen: () => void;
  }> = [
    {
      id: 'glass_slipper',
      title: 'Virtual Glass Slipper',
      subtitle: 'Pair the 6 glowing crystal relics in minimal moves.',
      reward: '+70 pts',
      emoji: '👠',
      onOpen: initGlassSlipper,
    },
    {
      id: 'compat_sync',
      title: 'Compatibility Sync',
      subtitle: 'Two-device live 5-question match challenge.',
      reward: '+90 pts',
      emoji: '⚡',
      onOpen: onOpenSync,
    },
    {
      id: 'sketch_mode',
      title: 'Sketch Mode',
      subtitle: 'Draw the secret date prompt on the interactive canvas.',
      reward: '+45 pts',
      emoji: '🎨',
      onOpen: () => setActiveGame('sketch_mode'),
    },
    {
      id: 'escape_room',
      title: 'Co-Op Escape Room',
      subtitle: 'Unlock the 3-stage UV Prism & Cipher Vault.',
      reward: '+110 pts',
      emoji: '🔐',
      onOpen: () => {
        setEscapeStage(1);
        setUvCode([]);
        setCipherInput('');
        setActiveGame('escape_room');
      },
    },
    {
      id: 'truth_dare',
      title: 'Truth or Dare Wheel',
      subtitle: 'Spin the playful wheel for prompts & dare rewards.',
      reward: '+40 pts',
      emoji: '🎡',
      onOpen: () => {
        setWheelPrompt(null);
        setActiveGame('truth_dare');
      },
    },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-4 sm:py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-bold">Dating Arcade</h2>
          <p className="text-xs sm:text-sm text-[var(--pm-text-muted)]">
            Play all five interactive mini-games to earn server-verified points &amp; badges
          </p>
        </div>
        <div className="inline-flex items-center gap-2 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface)] px-4 py-2 text-sm font-semibold">
          <Trophy className="h-4 w-4 text-amber-500" />
          <span className="font-mono-num">{currentUser.points} pts</span>
        </div>
      </div>

      {toast && (
        <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm font-semibold text-emerald-600 dark:text-emerald-300 flex items-center gap-2">
          <Sparkles className="h-4 w-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Active Game Arena */}
      {activeGame === 'glass_slipper' && (
        <div className="rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display text-lg font-bold">Virtual Glass Slipper</h3>
              <p className="text-xs text-[var(--pm-text-muted)] font-mono-num">Moves: {moves}</p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={initGlassSlipper}
                className="rounded-xl border border-[var(--pm-border)] px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                Reset
              </button>
              <button
                type="button"
                onClick={() => setActiveGame(null)}
                className="rounded-xl bg-[var(--pm-surface-muted)] px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                Back to Hub
              </button>
            </div>
          </div>

          <div className="mx-auto max-w-md grid grid-cols-4 gap-3">
            {cards.map((card, idx) => (
              <button
                key={card.id}
                type="button"
                onClick={() => flipCard(idx)}
                className={`h-20 sm:h-24 rounded-2xl border text-2xl font-bold transition-all cursor-pointer ${
                  card.flipped || card.matched
                    ? 'border-pink-500 bg-gradient-to-br from-pink-500/20 to-violet-500/20'
                    : 'border-[var(--pm-border)] bg-[var(--pm-surface-muted)] hover:border-pink-500/50'
                }`}
              >
                {card.flipped || card.matched ? card.sym : '?'}
              </button>
            ))}
          </div>
        </div>
      )}

      {activeGame === 'sketch_mode' && (
        <div className="rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-lg font-bold">Sketch Mode</h3>
              <p className="text-xs text-[var(--pm-text-muted)]">
                Prompt: <strong className="text-pink-500">{sketchPrompt}</strong>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {['#ec4899', '#8b5cf6', '#f59e0b', '#10b981', '#1b1128', '#ffffff'].map((col) => (
                <button
                  key={col}
                  type="button"
                  aria-label={col === '#ffffff' ? 'Eraser' : `Color ${col}`}
                  title={col === '#ffffff' ? 'Eraser' : col}
                  onClick={() => setBrushColor(col)}
                  className={`h-7 w-7 rounded-full border-2 cursor-pointer ${
                    brushColor === col ? 'border-pink-500 ring-2 ring-pink-500/40' : 'border-slate-300'
                  }`}
                  style={{ backgroundColor: col }}
                />
              ))}
              <input
                type="range"
                min={2}
                max={20}
                value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))}
                aria-label="Brush size"
                className="w-20 accent-pink-500"
              />
              <button
                type="button"
                onClick={downloadSketchPng}
                className="rounded-xl border border-[var(--pm-border)] px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                Save PNG
              </button>
              <button
                type="button"
                onClick={clearSketch}
                className="rounded-xl border border-[var(--pm-border)] px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => {
                  claimReward('sketch_mode', true, 45, 'Sketch Masterpiece Submitted!');
                  setSketchPrompt(SKETCH_PROMPTS[Math.floor(Math.random() * SKETCH_PROMPTS.length)]);
                  clearSketch();
                }}
                className="rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer inline-flex items-center gap-1"
              >
                <Brush className="h-3.5 w-3.5" />
                <span>Submit Sketch</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveGame(null)}
                className="rounded-xl bg-[var(--pm-surface-muted)] px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>

          <canvas
            ref={canvasRef}
            width={720}
            height={340}
            onPointerDown={startSketchDraw}
            onPointerMove={moveSketchDraw}
            onPointerUp={() => {
              drawingRef.current = false;
            }}
            onPointerLeave={() => {
              drawingRef.current = false;
            }}
            className="w-full h-64 sm:h-80 rounded-2xl border border-[var(--pm-border)] bg-white touch-none cursor-crosshair"
          />
        </div>
      )}

      {activeGame === 'escape_room' && (
        <div className="rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display text-lg font-bold">Co-Op Escape Room · Stage {escapeStage}/3</h3>
              <p className="text-xs text-[var(--pm-text-muted)]">
                Crack all three locks to open the Velvet Vault.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveGame(null)}
              className="rounded-xl bg-[var(--pm-surface-muted)] px-3 py-1.5 text-xs font-medium cursor-pointer"
            >
              Exit Vault
            </button>
          </div>

          {escapeStage === 1 && (
            <div className="space-y-3">
              <p className="text-sm">
                <strong>Lock 1 (UV Prism Order):</strong> Tap the glowing runes in sunset order: <strong>Rose → Amber → Violet</strong>.
              </p>
              <div className="flex gap-3">
                {['Rose', 'Violet', 'Amber'].map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => {
                      const next = [...uvCode, color];
                      setUvCode(next);
                      if (next.length === 3) {
                        if (next.join('-') === 'Rose-Amber-Violet') {
                          setEscapeStage(2);
                        } else {
                          setUvCode([]);
                        }
                      }
                    }}
                    className="flex-1 rounded-2xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] py-4 text-sm font-semibold hover:border-pink-500 cursor-pointer"
                  >
                    {color}
                  </button>
                ))}
              </div>
              <p className="text-xs text-[var(--pm-text-muted)] font-mono-num">
                Sequence: {uvCode.join(' → ') || 'None'}
              </p>
            </div>
          )}

          {escapeStage === 2 && (
            <div className="space-y-3">
              <p className="text-sm">
                <strong>Lock 2 (Star Cipher):</strong> Enter the sum of <strong>Hearts (9) + Keys (5) + Stars (4)</strong> to align the brass dial.
              </p>
              <div className="flex gap-2 max-w-xs">
                <input
                  type="number"
                  value={cipherInput}
                  onChange={(e) => setCipherInput(e.target.value)}
                  placeholder="Enter code"
                  className="flex-1 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3.5 py-2 text-sm font-mono-num outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (cipherInput.trim() === '18') setEscapeStage(3);
                  }}
                  className="rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 px-4 py-2 text-sm font-semibold text-white cursor-pointer"
                >
                  Unlock
                </button>
              </div>
            </div>
          )}

          {escapeStage === 3 && (
            <div className="rounded-2xl bg-[var(--pm-surface-muted)] p-6 text-center space-y-3">
              <KeyRound className="h-10 w-10 text-amber-500 mx-auto" />
              <h4 className="font-display text-xl font-bold">Final Vault Door Ready!</h4>
              <p className="text-xs text-[var(--pm-text-muted)]">
                Turn the master key to escape and collect your vault reward.
              </p>
              <button
                type="button"
                onClick={() => {
                  claimReward('escape_room', true, 110, 'Co-Op Vault Escaped!');
                  setActiveGame(null);
                }}
                className="rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 px-6 py-2.5 text-sm font-semibold text-white cursor-pointer"
              >
                Open Vault &amp; Claim 110 pts
              </button>
            </div>
          )}
        </div>
      )}

      {activeGame === 'truth_dare' && (
        <div className="rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 sm:p-6 space-y-5 text-center">
          <div className="flex items-center justify-between text-left">
            <h3 className="font-display text-lg font-bold">Truth or Dare Wheel</h3>
            <button
              type="button"
              onClick={() => setActiveGame(null)}
              className="rounded-xl bg-[var(--pm-surface-muted)] px-3 py-1.5 text-xs font-medium cursor-pointer"
            >
              Close
            </button>
          </div>

          <div className="relative mx-auto w-56 h-56 flex items-center justify-center">
            <div className="absolute -top-2 z-10 text-pink-500 font-bold text-xl">▼</div>
            <div
              style={{
                transform: `rotate(${wheelAngle}deg)`,
                transition: 'transform 1.1s cubic-bezier(0.16, 1, 0.3, 1)',
              }}
              className="w-52 h-52 rounded-full border-4 border-pink-500 bg-[conic-gradient(#ec4899_0_60deg,#8b5cf6_60deg_120deg,#f43f5e_120deg_180deg,#a855f7_180deg_240deg,#db2777_240deg_300deg,#6366f1_300deg_360deg)] shadow-xl flex items-center justify-center"
            >
              <div className="h-14 w-14 rounded-full bg-[var(--pm-surface)] border border-[var(--pm-border)] flex items-center justify-center font-display text-xs font-bold">
                SPIN
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={spinning}
            onClick={spinTruthDare}
            className="rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 px-6 py-2.5 text-sm font-semibold text-white cursor-pointer inline-flex items-center gap-2"
          >
            <RotateCcw className="h-4 w-4" />
            <span>{spinning ? 'Spinning...' : 'Spin Wheel'}</span>
          </button>

          {wheelPrompt && (
            <div className="mx-auto max-w-md rounded-2xl border border-pink-500/40 bg-[var(--pm-surface-muted)] p-4 space-y-3">
              <div className="text-xs font-bold text-pink-500 uppercase">{wheelPrompt.type}</div>
              <p className="text-sm font-medium">{wheelPrompt.text}</p>
              <button
                type="button"
                onClick={() => {
                  claimReward('truth_dare', true, 40, `${wheelPrompt.type} Completed!`);
                  setWheelPrompt(null);
                }}
                className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-white cursor-pointer inline-flex items-center gap-1.5"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Mark Completed (+40 pts)</span>
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!customPromptText.trim()) return;
              setWheelPrompt({ type: 'Custom Dare', text: customPromptText.trim() });
              setCustomPromptText('');
            }}
            className="mx-auto max-w-md flex gap-2"
          >
            <input
              type="text"
              value={customPromptText}
              onChange={(e) => setCustomPromptText(e.target.value)}
              placeholder="Write your own Truth or Dare prompt..."
              className="flex-1 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3 py-2 text-xs outline-none"
            />
            <button
              type="submit"
              className="rounded-xl border border-[var(--pm-border)] px-3.5 py-2 text-xs font-semibold cursor-pointer"
            >
              Use Prompt
            </button>
          </form>
        </div>
      )}

      {/* Hub Grid + Leaderboard */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
          {gamesList.map((g) => (
            <div
              key={g.id}
              className="rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 flex flex-col justify-between gap-4 hover:border-pink-500/45 transition-colors"
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-3xl">{g.emoji}</span>
                  <span className="text-xs font-mono-num font-semibold text-pink-500">{g.reward}</span>
                </div>
                <h3 className="mt-3 font-display text-lg font-bold">{g.title}</h3>
                <p className="mt-1 text-xs sm:text-sm text-[var(--pm-text-muted)] leading-relaxed">{g.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={g.onOpen}
                className="w-full min-h-[42px] rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 py-2 text-xs sm:text-sm font-semibold text-white cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Zap className="h-4 w-4" />
                <span>Play Now</span>
              </button>
            </div>
          ))}
        </div>

        <aside className="lg:col-span-4 rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Award className="h-5 w-5 text-amber-500" />
            <h3 className="font-display text-lg font-bold">Explorer Leaderboard</h3>
          </div>
          <div className="space-y-2.5">
            {leaderboard.map((row) => (
              <div
                key={row.userId}
                className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--pm-surface-muted)] p-3"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-mono-num text-xs font-bold text-pink-500 w-5">#{row.rank}</span>
                  <img src={row.photo} alt={row.name} className="h-9 w-9 rounded-xl object-cover shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{row.name}</div>
                    <div className="text-[11px] text-[var(--pm-text-muted)] font-mono-num">
                      {row.treasuresCollected} treasures
                    </div>
                  </div>
                </div>
                <span className="font-mono-num text-xs font-bold shrink-0">{row.points} pts</span>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
