// Pure TypeScript Web Audio synthesizer & haptic feedback helper (zero external audio files)
let audioCtx: AudioContext | null = null;
const SOUND_KEY = 'pm_sound_enabled';

export function isSoundEnabled(): boolean {
  try {
    const val = localStorage.getItem(SOUND_KEY);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, String(enabled));
  } catch {
    // ignore
  }
}

function getCtx(): AudioContext | null {
  if (!isSoundEnabled() || typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function triggerHaptic(ms = 14): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
    }
  } catch {
    // ignore
  }
}

export function playTone(
  type: 'like' | 'pass' | 'match' | 'collect' | 'click' | 'win' | 'unlock'
): void {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  const playNote = (freq: number, start: number, dur: number, oscType: OscillatorType = 'sine', gainVal = 0.08) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = oscType;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(gainVal, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + dur);
  };

  if (type === 'click') {
    playNote(520, now, 0.06, 'sine', 0.05);
  } else if (type === 'pass') {
    playNote(280, now, 0.1, 'triangle', 0.06);
  } else if (type === 'like') {
    playNote(523.25, now, 0.12, 'sine', 0.08);
    playNote(659.25, now + 0.07, 0.16, 'sine', 0.08);
    triggerHaptic(18);
  } else if (type === 'match' || type === 'win') {
    playNote(523.25, now, 0.15, 'triangle', 0.09);
    playNote(659.25, now + 0.1, 0.15, 'triangle', 0.09);
    playNote(783.99, now + 0.2, 0.22, 'triangle', 0.1);
    playNote(1046.5, now + 0.3, 0.3, 'sine', 0.1);
    triggerHaptic(35);
  } else if (type === 'collect') {
    playNote(698.46, now, 0.1, 'sine', 0.08);
    playNote(987.77, now + 0.08, 0.2, 'sine', 0.09);
    triggerHaptic(20);
  } else if (type === 'unlock') {
    playNote(440, now, 0.1, 'triangle', 0.08);
    playNote(554.37, now + 0.09, 0.1, 'triangle', 0.08);
    playNote(659.25, now + 0.18, 0.18, 'triangle', 0.09);
    playNote(880, now + 0.27, 0.28, 'sine', 0.1);
    triggerHaptic(28);
  }
}
