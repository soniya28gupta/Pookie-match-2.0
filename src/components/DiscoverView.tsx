import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Heart,
  History,
  Keyboard,
  MapPin,
  Phone,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Star,
  Undo2,
  Video,
  X,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { playTone } from '../lib/feedback';
import type { DiscoverProfile, MatchRecord, SwipeAction } from '../types';

interface DiscoverViewProps {
  onStartSync: (targetUserId: string, targetName: string) => void;
  onOpenChat: (matchId: string) => void;
  onStartCall?: (opts: {
    partnerId: string;
    partnerName: string;
    matchId: string;
    mode: 'audio' | 'video';
  }) => void;
}

interface SwipeHistoryItem {
  id: string;
  toUserId: string;
  action: SwipeAction;
  createdAt: number;
  targetName: string;
  targetPhoto: string;
  isDemo: boolean;
}

const VIBE_FILTERS = ['All Vibes', 'Coffee', 'Music', 'Arcade', 'Travel', 'Food'];

export function DiscoverView({ onStartSync, onOpenChat, onStartCall }: DiscoverViewProps) {
  const [profiles, setProfiles] = useState<DiscoverProfile[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [totalRemaining, setTotalRemaining] = useState(0);
  const [swipedCount, setSwipedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [fetchingMore, setFetchingMore] = useState(false);
  const [vibeFilter, setVibeFilter] = useState('All Vibes');
  const [lastPassed, setLastPassed] = useState<DiscoverProfile | null>(null);
  const [photoIdx, setPhotoIdx] = useState(0);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [heartBurst, setHeartBurst] = useState(false);
  const [matchModal, setMatchModal] = useState<{ profile: DiscoverProfile; match: MatchRecord } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<SwipeHistoryItem[]>([]);
  const [likedTags, setLikedTags] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const loadingCursorRef = useRef<string | null>(null);

  const fetchBatch = useCallback(async (cursor?: string | null, append = false) => {
    if (append && loadingCursorRef.current === cursor) return;
    if (append) {
      setFetchingMore(true);
      loadingCursorRef.current = cursor || null;
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const qs = new URLSearchParams({ limit: '15' });
      if (cursor) qs.set('cursor', cursor);
      const data = await apiFetch<{
        profiles: DiscoverProfile[];
        nextCursor: string | null;
        hasMore: boolean;
        totalRemaining: number;
        swipedCount: number;
      }>(`/api/discover?${qs.toString()}`);

      setProfiles((prev) => {
        if (!append) return data.profiles;
        const existing = new Set(prev.map((p) => p.id));
        const fresh = data.profiles.filter((p) => !existing.has(p.id));
        return [...prev, ...fresh];
      });
      setNextCursor(data.nextCursor);
      setHasMore(data.hasMore);
      setTotalRemaining(data.totalRemaining);
      setSwipedCount(data.swipedCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load discovery profiles');
    } finally {
      setLoading(false);
      setFetchingMore(false);
    }
  }, []);

  useEffect(() => {
    fetchBatch(null, false);
  }, [fetchBatch]);

  useEffect(() => {
    if (profiles.length > 0 && profiles.length <= 5 && hasMore && nextCursor && !fetchingMore) {
      fetchBatch(nextCursor, true);
    }
  }, [profiles.length, hasMore, nextCursor, fetchingMore, fetchBatch]);

  const orderedProfiles = useMemo(() => {
    if (vibeFilter === 'All Vibes') return profiles;
    const key = vibeFilter.toLowerCase();
    const matching = profiles.filter(
      (p) =>
        p.interests.some((i) => i.toLowerCase().includes(key)) ||
        p.bio.toLowerCase().includes(key)
    );
    const rest = profiles.filter((p) => !matching.includes(p));
    return [...matching, ...rest];
  }, [profiles, vibeFilter]);

  const currentProfile = orderedProfiles[0] || null;
  const nextProfile = orderedProfiles[1] || null;

  const handleSwipe = useCallback(
    async (action: SwipeAction) => {
      if (!currentProfile) return;
      const swipedProfile = currentProfile;

      if (action === 'like' || action === 'superlike') {
        playTone('like');
        setHeartBurst(true);
        setLastPassed(null);
        setTimeout(() => setHeartBurst(false), 750);
      } else {
        playTone('pass');
        setLastPassed(swipedProfile);
      }

      setProfiles((prev) => prev.filter((p) => p.id !== swipedProfile.id));
      setPhotoIdx(0);
      setDragOffset({ x: 0, y: 0 });
      setSwipedCount((c) => c + 1);
      setTotalRemaining((r) => Math.max(0, r - 1));

      try {
        const res = await apiFetch<{ matched: boolean; match?: MatchRecord }>('/api/swipes', {
          method: 'POST',
          body: JSON.stringify({ targetUserId: swipedProfile.id, action }),
        });
        if (res.matched && res.match) {
          playTone('match');
          setMatchModal({ profile: swipedProfile, match: res.match });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Swipe save failed');
      }
    },
    [currentProfile]
  );

  // Keyboard shortcuts for fast desktop swiping
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (matchModal || historyOpen) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSwipe('like');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSwipe('pass');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        handleSwipe('superlike');
      } else if (e.key === ' ' && currentProfile && currentProfile.photos.length > 1) {
        e.preventDefault();
        setPhotoIdx((i) => (i + 1) % currentProfile.photos.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSwipe, matchModal, historyOpen, currentProfile]);

  function handleRewindLast() {
    if (!lastPassed) return;
    playTone('click');
    setProfiles((prev) => [lastPassed, ...prev]);
    setLastPassed(null);
    setPhotoIdx(0);
  }

  async function openHistory() {
    playTone('click');
    setHistoryOpen(true);
    try {
      const res = await apiFetch<{ history: SwipeHistoryItem[] }>('/api/swipes/history');
      setHistory(res.history);
    } catch {
      // ignore
    }
  }

  function onPointerDown(e: React.PointerEvent) {
    if ((e.target as HTMLElement).closest('button')) return;
    dragStartRef.current = { x: e.clientX, y: e.clientY };
    setIsDragging(true);
  }

  function onPointerMove(e: React.PointerEvent) {
    if (!isDragging || !dragStartRef.current) return;
    setDragOffset({
      x: e.clientX - dragStartRef.current.x,
      y: (e.clientY - dragStartRef.current.y) * 0.25,
    });
  }

  function onPointerUp() {
    if (!isDragging) return;
    setIsDragging(false);
    dragStartRef.current = null;
    if (dragOffset.x > 90) {
      handleSwipe('like');
    } else if (dragOffset.x < -90) {
      handleSwipe('pass');
    } else {
      setDragOffset({ x: 0, y: 0 });
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-4 sm:py-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-bold">Unlimited Discover</h2>
          <p className="text-xs sm:text-sm text-[var(--pm-text-muted)] font-mono-num">
            {totalRemaining} profiles remaining · {swipedCount} swiped
          </p>
        </div>

        <div className="flex items-center gap-2">
          {lastPassed && (
            <button
              type="button"
              onClick={handleRewindLast}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-600 dark:text-amber-300 cursor-pointer min-h-[40px]"
            >
              <Undo2 className="h-3.5 w-3.5" />
              <span>Rewind {lastPassed.name}</span>
            </button>
          )}
          <button
            type="button"
            onClick={openHistory}
            className="inline-flex items-center gap-2 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface)] px-3.5 py-2 text-xs sm:text-sm font-medium hover:border-pink-500/50 transition-colors cursor-pointer min-h-[40px]"
          >
            <History className="h-4 w-4 text-pink-500" />
            <span>History</span>
          </button>
        </div>
      </div>

      {/* Interactive Vibe Filter Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {VIBE_FILTERS.map((vibe) => (
          <button
            key={vibe}
            type="button"
            onClick={() => {
              playTone('click');
              setVibeFilter(vibe);
              setPhotoIdx(0);
            }}
            className={`shrink-0 rounded-xl px-3.5 py-1.5 text-xs font-semibold border transition-all cursor-pointer ${
              vibeFilter === vibe
                ? 'border-pink-500 bg-gradient-to-r from-pink-500 to-violet-600 text-white shadow-sm'
                : 'border-[var(--pm-border)] bg-[var(--pm-surface)] text-[var(--pm-text-muted)] hover:text-[var(--pm-text)]'
            }`}
          >
            {vibe}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="mx-auto w-full max-w-md h-[520px] rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] animate-pulse flex items-center justify-center text-sm text-[var(--pm-text-muted)]">
          Loading discovery queue...
        </div>
      ) : !currentProfile ? (
        <div className="mx-auto w-full max-w-md rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-8 text-center space-y-4">
          <div className="mx-auto h-14 w-14 rounded-2xl bg-pink-500/15 flex items-center justify-center text-pink-500">
            <Sparkles className="h-7 w-7" />
          </div>
          <h3 className="font-display text-xl font-bold">You have explored every eligible profile!</h3>
          <p className="text-sm text-[var(--pm-text-muted)]">
            Your swipe history is preserved on the server so profiles will not repeat. Check back for newly joined verified 18+ explorers.
          </p>
          <button
            type="button"
            onClick={() => fetchBatch(null, false)}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Check for New Profiles</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Swipe Card Stack */}
          <div className="lg:col-span-7 flex flex-col items-center">
            <div className="relative w-full max-w-[410px] h-[490px] sm:h-[530px] select-none touch-pan-y">
              {nextProfile && (
                <div className="absolute inset-0 scale-[0.95] translate-y-3 rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] overflow-hidden opacity-70 pointer-events-none">
                  <img
                    src={nextProfile.photos[0]}
                    alt={nextProfile.name}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
              )}

              <div
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                style={{
                  transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0) rotate(${dragOffset.x * 0.045}deg)`,
                  transition: isDragging ? 'none' : 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)',
                }}
                className="absolute inset-0 rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] overflow-hidden shadow-xl cursor-grab active:cursor-grabbing"
              >
                <img
                  src={currentProfile.photos[photoIdx] || currentProfile.photos[0]}
                  alt={`${currentProfile.name}, ${currentProfile.age}`}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover pointer-events-none"
                />

                {currentProfile.photos.length > 1 && (
                  <div className="absolute top-3 left-3 right-3 z-20 flex gap-1.5">
                    {currentProfile.photos.map((_, idx) => (
                      <button
                        key={idx}
                        type="button"
                        aria-label={`Photo ${idx + 1}`}
                        onClick={() => setPhotoIdx(idx)}
                        className={`h-1.5 flex-1 rounded-full transition-colors cursor-pointer ${
                          idx === photoIdx ? 'bg-white' : 'bg-white/40'
                        }`}
                      />
                    ))}
                  </div>
                )}

                {currentProfile.photos.length > 1 && (
                  <>
                    <button
                      type="button"
                      aria-label="Previous photo"
                      onClick={() =>
                        setPhotoIdx((i) => (i - 1 + currentProfile.photos.length) % currentProfile.photos.length)
                      }
                      className="absolute left-2 top-1/2 -translate-y-1/2 z-20 h-9 w-9 rounded-full bg-black/35 text-white flex items-center justify-center hover:bg-black/55 cursor-pointer"
                    >
                      <ChevronLeft className="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Next photo"
                      onClick={() => setPhotoIdx((i) => (i + 1) % currentProfile.photos.length)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 z-20 h-9 w-9 rounded-full bg-black/35 text-white flex items-center justify-center hover:bg-black/55 cursor-pointer"
                    >
                      <ChevronRight className="h-5 w-5" />
                    </button>
                  </>
                )}

                {dragOffset.x > 40 && (
                  <div className="absolute top-12 left-5 z-20 rounded-xl border-2 border-emerald-400 bg-emerald-500/20 px-3 py-1 text-lg font-extrabold text-emerald-300 -rotate-12">
                    LIKE
                  </div>
                )}
                {dragOffset.x < -40 && (
                  <div className="absolute top-12 right-5 z-20 rounded-xl border-2 border-rose-400 bg-rose-500/20 px-3 py-1 text-lg font-extrabold text-rose-300 rotate-12">
                    PASS
                  </div>
                )}

                {heartBurst && (
                  <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center gap-4">
                    <Heart className="h-14 w-14 text-rose-400 fill-rose-400 animate-float-burst" />
                    <Heart className="h-24 w-24 text-pink-500 fill-pink-500 animate-float-burst" />
                    <Heart className="h-14 w-14 text-violet-400 fill-violet-400 animate-float-burst" />
                  </div>
                )}

                <div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/90 via-black/55 to-transparent p-5 pt-16 text-white">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-2xl font-bold truncate">
                      {currentProfile.name}, {currentProfile.age}
                    </h3>
                    <span className="text-xs font-mono-num text-pink-300 shrink-0">
                      {currentProfile.compatibilityHint}% vibe
                    </span>
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-white/80">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 text-pink-400" />
                      {currentProfile.city} · ~{currentProfile.distanceKm} km
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                      {currentProfile.isDemo
                        ? 'Demo Profile'
                        : currentProfile.verificationStatus === 'VERIFIED'
                        ? 'Verified 18+'
                        : 'Pending Verification'}
                    </span>
                  </div>

                  <p className="mt-2 text-xs sm:text-sm text-white/90 line-clamp-2 leading-relaxed">
                    {currentProfile.bio}
                  </p>

                  <p className="mt-2 text-xs text-pink-200/90 truncate">
                    {currentProfile.interests.join(' · ')}
                  </p>
                </div>
              </div>
            </div>

            {/* Action Buttons Bar */}
            <div className="mt-4 flex items-center justify-center gap-4">
              <button
                type="button"
                aria-label="Pass"
                onClick={() => handleSwipe('pass')}
                className="h-14 w-14 rounded-full border border-[var(--pm-border)] bg-[var(--pm-surface)] text-rose-500 shadow-md hover:scale-105 active:scale-95 transition-transform flex items-center justify-center cursor-pointer"
                title="Pass (Left Arrow)"
              >
                <X className="h-6 w-6" />
              </button>

              <button
                type="button"
                aria-label="Super Like"
                onClick={() => handleSwipe('superlike')}
                className="h-12 w-12 rounded-full border border-[var(--pm-border)] bg-[var(--pm-surface)] text-violet-500 shadow-md hover:scale-105 active:scale-95 transition-transform flex items-center justify-center cursor-pointer"
                title="Super Like (Up Arrow)"
              >
                <Star className="h-5 w-5 fill-violet-500/20" />
              </button>

              <button
                type="button"
                aria-label="Heart Like"
                onClick={() => handleSwipe('like')}
                className="h-16 w-16 rounded-full bg-gradient-to-br from-pink-500 via-fuchsia-500 to-violet-600 text-white shadow-lg shadow-pink-500/30 hover:scale-105 active:scale-95 transition-transform flex items-center justify-center cursor-pointer animate-heart-pop"
                title="Like (Right Arrow)"
              >
                <Heart className="h-8 w-8 fill-white" />
              </button>

              <button
                type="button"
                aria-label="Compatibility Sync Challenge"
                onClick={() => {
                  playTone('click');
                  onStartSync(currentProfile.id, currentProfile.name);
                }}
                className="h-12 px-4 rounded-full bg-gradient-to-r from-violet-600 to-indigo-600 text-white text-xs font-semibold shadow-md hover:scale-105 active:scale-95 transition-transform inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Zap className="h-4 w-4" />
                <span>Sync</span>
              </button>
            </div>

            <div className="mt-2.5 hidden sm:flex items-center gap-1.5 text-[11px] text-[var(--pm-text-muted)]">
              <Keyboard className="h-3.5 w-3.5" />
              <span>Tip: Drag card or use ← Pass · → Like · ↑ Super Like · Space Photos</span>
            </div>
          </div>

          {/* Profile Details & Interactive Interest Likes */}
          <aside className="lg:col-span-5 rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-5 sm:p-6 space-y-5">
            <div>
              <p className="text-xs font-medium text-[var(--pm-text-muted)]">Profile Spotlight</p>
              <h3 className="mt-1 font-display text-xl font-bold">
                {currentProfile.name}, {currentProfile.age}
              </h3>
              <p className="text-xs text-[var(--pm-text-muted)] mt-1">
                ID: <span className="font-mono-num">{currentProfile.id}</span> ·{' '}
                {currentProfile.isDemo ? 'Synthetic Demo Dataset' : 'Verified Member'}
              </p>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--pm-text-muted)]">About</div>
              <p className="text-sm leading-relaxed">{currentProfile.bio}</p>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--pm-text-muted)]">
                Tap an Interest to Highlight Shared Vibes
              </div>
              <div className="flex flex-wrap gap-2">
                {currentProfile.interests.map((tag) => {
                  const key = `${currentProfile.id}:${tag}`;
                  const active = likedTags[key];
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => {
                        playTone('click');
                        setLikedTags((prev) => ({ ...prev, [key]: !prev[key] }));
                      }}
                      className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                        active
                          ? 'border-pink-500 bg-pink-500/15 text-pink-600 dark:text-pink-300'
                          : 'border-[var(--pm-border)] bg-[var(--pm-surface-muted)]'
                      }`}
                    >
                      {active ? '💖 ' : ''}
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded-2xl bg-[var(--pm-surface-muted)] p-4 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>Compatibility Sync Preview</span>
                <span className="font-mono-num text-pink-500">{currentProfile.compatibilityHint}%</span>
              </div>
              <p className="text-xs text-[var(--pm-text-muted)] leading-relaxed">
                Want to test your real-time answers before swiping? Tap <strong>Sync</strong> to launch a 5-question live Compatibility Sync session.
              </p>
            </div>
          </aside>
        </div>
      )}

      {matchModal && (
        <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl border border-pink-500/40 bg-[var(--pm-surface)] p-6 sm:p-8 text-center space-y-5 shadow-2xl">
            <div className="mx-auto h-16 w-16 rounded-full bg-gradient-to-br from-pink-500 to-violet-600 flex items-center justify-center text-white shadow-lg animate-heart-pop">
              <Heart className="h-8 w-8 fill-white" />
            </div>
            <div>
              <h3 className="font-display text-2xl font-extrabold">It&apos;s a Mutual Match!</h3>
              <p className="mt-1 text-sm text-[var(--pm-text-muted)]">
                You and {matchModal.profile.name} liked each other.
              </p>
            </div>
            <img
              src={matchModal.profile.photos[0]}
              alt={matchModal.profile.name}
              className="mx-auto h-28 w-28 rounded-2xl object-cover border-2 border-pink-500"
            />
            <div className="space-y-2.5">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const id = matchModal.match.id;
                    setMatchModal(null);
                    onOpenChat(id);
                  }}
                  className="flex-1 rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 py-3 text-sm font-semibold text-white cursor-pointer"
                >
                  Message
                </button>
                {onStartCall && (
                  <>
                    <button
                      type="button"
                      aria-label="Audio Call"
                      onClick={() => {
                        const target = matchModal;
                        setMatchModal(null);
                        onStartCall({
                          partnerId: target.profile.id,
                          partnerName: target.profile.name,
                          matchId: target.match.id,
                          mode: 'audio',
                        });
                      }}
                      className="px-3.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer"
                    >
                      <Phone className="h-4 w-4" />
                      <span>Audio</span>
                    </button>
                    <button
                      type="button"
                      aria-label="Video Call"
                      onClick={() => {
                        const target = matchModal;
                        setMatchModal(null);
                        onStartCall({
                          partnerId: target.profile.id,
                          partnerName: target.profile.name,
                          matchId: target.match.id,
                          mode: 'video',
                        });
                      }}
                      className="px-3.5 rounded-xl border border-violet-500/40 bg-violet-500/10 text-violet-600 dark:text-violet-300 flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer"
                    >
                      <Video className="h-4 w-4" />
                      <span>Video</span>
                    </button>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setMatchModal(null)}
                className="w-full rounded-xl border border-[var(--pm-border)] py-2.5 text-sm font-medium cursor-pointer"
              >
                Keep Swiping
              </button>
            </div>
          </div>
        </div>
      )}

      {historyOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-lg max-h-[80vh] rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--pm-border)]">
              <h3 className="font-display text-lg font-bold">Swipe History</h3>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="h-9 w-9 rounded-lg hover:bg-[var(--pm-surface-muted)] flex items-center justify-center cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-2.5">
              {history.length === 0 ? (
                <p className="text-sm text-[var(--pm-text-muted)] text-center py-8">
                  No swipes recorded yet.
                </p>
              ) : (
                history.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--pm-border)] p-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={item.targetPhoto}
                        alt={item.targetName}
                        className="h-11 w-11 rounded-xl object-cover shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold truncate">{item.targetName}</div>
                        <div className="text-xs text-[var(--pm-text-muted)]">
                          {item.action.toUpperCase()} · {new Date(item.createdAt).toLocaleTimeString()}
                        </div>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
