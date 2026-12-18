import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules, Platform } from 'react-native';

const SOUND_KEY = 'pm_sound_enabled';
const { PookieAudio } = NativeModules;

let soundEnabledCache = true;

export function isSoundEnabled(): boolean {
  return soundEnabledCache;
}

export async function initSoundPreference(): Promise<boolean> {
  try {
    const val = await AsyncStorage.getItem(SOUND_KEY);
    soundEnabledCache = val === null ? true : val === 'true';
  } catch {
    soundEnabledCache = true;
  }
  return soundEnabledCache;
}

export async function setSoundEnabled(enabled: boolean): Promise<void> {
  soundEnabledCache = enabled;
  try {
    await AsyncStorage.setItem(SOUND_KEY, String(enabled));
  } catch {
    // ignore
  }
}

export function triggerHaptic(ms = 14): void {
  try {
    if (Platform.OS === 'android' && PookieAudio?.vibrate) {
      PookieAudio.vibrate(ms);
    }
  } catch {
    // ignore
  }
}

export type ToneKind = 'like' | 'pass' | 'match' | 'collect' | 'click' | 'win' | 'unlock';

export function playTone(type: ToneKind): void {
  if (!soundEnabledCache || Platform.OS !== 'android' || !PookieAudio?.playNotes) return;

  if (type === 'click') {
    PookieAudio.playNotes([520], [0], [0.06], 'sine', 0.14);
  } else if (type === 'pass') {
    PookieAudio.playNotes([280], [0], [0.1], 'triangle', 0.16);
  } else if (type === 'like') {
    PookieAudio.playNotes([523.25, 659.25], [0, 0.07], [0.12, 0.16], 'sine', 0.22);
    triggerHaptic(18);
  } else if (type === 'match' || type === 'win') {
    PookieAudio.playNotes(
      [523.25, 659.25, 783.99, 1046.5],
      [0, 0.1, 0.2, 0.3],
      [0.15, 0.15, 0.22, 0.3],
      'triangle',
      0.24
    );
    triggerHaptic(35);
  } else if (type === 'collect') {
    PookieAudio.playNotes([698.46, 987.77], [0, 0.08], [0.1, 0.2], 'sine', 0.22);
    triggerHaptic(20);
  } else if (type === 'unlock') {
    PookieAudio.playNotes(
      [440, 554.37, 659.25, 880],
      [0, 0.09, 0.18, 0.27],
      [0.1, 0.1, 0.18, 0.28],
      'triangle',
      0.24
    );
    triggerHaptic(28);
  }
}

export async function startVoiceRecording(): Promise<string> {
  if (!PookieAudio?.startVoiceRecording) {
    throw new Error('Voice recording is unavailable on this build.');
  }
  return PookieAudio.startVoiceRecording();
}

export async function stopVoiceRecording(): Promise<{ voiceDataUrl: string; durationSec: number }> {
  if (!PookieAudio?.stopVoiceRecording) {
    throw new Error('Voice recording is unavailable on this build.');
  }
  return PookieAudio.stopVoiceRecording();
}

export async function playVoiceNote(dataUrl: string): Promise<boolean> {
  if (!PookieAudio?.playVoice) return false;
  return PookieAudio.playVoice(dataUrl);
}

export function stopVoiceNote(): void {
  try {
    PookieAudio?.stopVoice?.();
  } catch {
    // ignore
  }
}
