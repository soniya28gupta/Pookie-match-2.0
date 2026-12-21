import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import './hermesPolyfills';
import * as THREE from 'three';
import { AvatarPreview3D, buildAvatarGroup } from './AvatarPreview3D';
import { buildGlbFromGroup } from './glbExporter';
import { api } from './api';

type AvatarConfig = {
  skinTone: string;
  faceShape?: 'oval' | 'round' | 'heart' | 'square';
  hairStyle: 'wavy' | 'bob' | 'spiky' | 'bun' | 'curly' | 'buzz';
  hairColor: string;
  eyes?: 'bright' | 'hazel' | 'cat' | 'dreamy';
  eyebrows?: 'soft' | 'arched' | 'bold' | 'relaxed';
  nose?: 'button' | 'classic' | 'petite';
  mouth?: 'smile' | 'grin' | 'smirk' | 'chill';
  outfit: 'hoodie' | 'jacket' | 'cardigan' | 'tee' | 'blazer';
  outfitColor: string;
  bottom?: 'jeans' | 'joggers' | 'shorts' | 'skirt';
  bottomColor?: string;
  shoes?: 'sneakers' | 'boots' | 'loafers';
  accessory: 'none' | 'glasses' | 'headphones' | 'cap' | 'crown' | 'flower';
  expression: 'happy' | 'wink' | 'cool' | 'excited' | 'chill';
  pose: 'idle' | 'walk' | 'sit' | 'dance' | 'sleep' | 'celebrate';
};
type ActivityType =
  | 'walking'
  | 'studying'
  | 'gaming'
  | 'music'
  | 'eating'
  | 'travelling'
  | 'shopping'
  | 'relaxing'
  | 'sleeping';
type UserProfile = { avatarConfig: AvatarConfig; activityStatus: { type: ActivityType } };
type Props = { user: UserProfile; onSaved: (u: UserProfile) => void; dark?: boolean };

const colors = {
  pink: '#ec4899',
  purple: '#8b5cf6',
  ink: '#1b1128',
  muted: '#65557a',
  line: 'rgba(147, 51, 234, 0.14)',
  surface: '#fff',
  soft: '#f7f1fc',
};

const choices: any = {
  faceShape: ['oval', 'round', 'heart', 'square'],
  hairStyle: ['wavy', 'bob', 'spiky', 'bun', 'curly', 'buzz'],
  eyes: ['bright', 'hazel', 'cat', 'dreamy'],
  eyebrows: ['soft', 'arched', 'bold', 'relaxed'],
  nose: ['button', 'classic', 'petite'],
  mouth: ['smile', 'grin', 'smirk', 'chill'],
  outfit: ['hoodie', 'jacket', 'cardigan', 'tee', 'blazer'],
  bottom: ['jeans', 'joggers', 'shorts', 'skirt'],
  shoes: ['sneakers', 'boots', 'loafers'],
  accessory: ['none', 'glasses', 'headphones', 'cap', 'crown', 'flower'],
  expression: ['happy', 'wink', 'cool', 'excited', 'chill'],
  pose: ['idle', 'walk', 'sit', 'dance', 'sleep', 'celebrate'],
};

const bottomColors = ['#2563eb', '#272038', '#334155', '#be185d', '#166534'];

const tones = ['#f6d2b8', '#eab896', '#d99b72', '#c28056', '#8d5636'];
const hairColors = ['#1c1426', '#3d251e', '#5a3222', '#a855f7', '#fbbf24'];
const outfitColors = ['#ec4899', '#8b5cf6', '#c084fc', '#fb7185', '#4d7c0f', '#0ea5e9'];
const activities: { type: ActivityType; label: string; emoji: string }[] = [
  { type: 'walking', label: 'Walking', emoji: '🚶' },
  { type: 'studying', label: 'Studying', emoji: '📚' },
  { type: 'gaming', label: 'Gaming', emoji: '🎮' },
  { type: 'music', label: 'Listening to music', emoji: '🎧' },
  { type: 'eating', label: 'Eating', emoji: '🍕' },
  { type: 'travelling', label: 'Travelling', emoji: '🚗' },
  { type: 'shopping', label: 'Shopping', emoji: '🛍️' },
  { type: 'relaxing', label: 'Relaxing', emoji: '🌴' },
  { type: 'sleeping', label: 'Sleeping', emoji: '😴' },
];

const DEFAULT_AVATAR_CONFIG: AvatarConfig = {
  skinTone: '#eab896',
  faceShape: 'oval',
  hairStyle: 'wavy',
  hairColor: '#1c1426',
  eyes: 'bright',
  eyebrows: 'soft',
  nose: 'button',
  mouth: 'smile',
  outfit: 'hoodie',
  outfitColor: '#ec4899',
  bottom: 'jeans',
  bottomColor: '#2563eb',
  shoes: 'sneakers',
  accessory: 'none',
  expression: 'happy',
  pose: 'idle',
};

function mergeAvatarConfig(input?: Partial<AvatarConfig> | null): AvatarConfig {
  return { ...DEFAULT_AVATAR_CONFIG, ...(input || {}) };
}

export function AvatarStudioNative({ user, onSaved, dark = false }: Props) {
  const [config, setConfig] = useState<AvatarConfig>(() => mergeAvatarConfig(user?.avatarConfig));
  const [activity, setActivity] = useState<ActivityType>(user?.activityStatus?.type || 'relaxing');
  const [expiry, setExpiry] = useState(120);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const exportGroupRef = useRef<(() => THREE.Group) | null>(null);

  useEffect(() => {
    setConfig(mergeAvatarConfig(user?.avatarConfig));
    setActivity(user?.activityStatus?.type || 'relaxing');
  }, [user?.avatarConfig, user?.activityStatus?.type]);

  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const r: any = await api('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          avatarConfig: config,
          activityStatus: { type: activity, expiresInMinutes: expiry },
        }),
      });
      if (!r.user) throw new Error('The server response did not include the updated profile.');
      onSaved(r.user);
      setSaved('Avatar & Activity Saved!');
    } catch (e: any) {
      setError(e.message || 'Unable to save avatar');
    } finally {
      setBusy(false);
    }
  }

  async function exportGlb() {
    if (exporting) return;
    setExporting(true);
    setError('');
    setSaved('');
    try {
      const group = exportGroupRef.current
        ? exportGroupRef.current()
        : buildAvatarGroup(config).group;
      const glbBytes = buildGlbFromGroup(group);
      const outFile = new File(Paths.cache, 'pookie-avatar.glb');
      if (!outFile.exists) {
        outFile.create({ overwrite: true });
      }
      outFile.write(glbBytes);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(outFile.uri, {
          mimeType: 'model/gltf-binary',
          dialogTitle: 'Export pookie-avatar.glb',
        });
      }
      setSaved('Exported pookie-avatar.glb!');
    } catch (e: any) {
      setError(e?.message || 'Could not export .GLB file');
    } finally {
      setExporting(false);
    }
  }

  function picker(title: string, key: keyof AvatarConfig, opts: string[]) {
    return (
      <View style={s.group}>
        <Text style={[s.label, dark && s.darkMuted]}>{title}</Text>
        <View style={s.options}>
          {opts.map((v) => (
            <Pressable
              key={v}
              onPress={() => setConfig((prev) => ({ ...prev, [key]: v }))}
              style={[s.option, dark && s.darkOption, config[key] === v && s.selected]}
            >
              <Text
                style={[
                  s.optionText,
                  dark && s.darkText,
                  config[key] === v && s.selectedText,
                ]}
              >
                {v}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    );
  }

  function swatches(
    title: string,
    key: 'skinTone' | 'hairColor' | 'outfitColor' | 'bottomColor',
    opts: string[]
  ) {
    return (
      <View style={s.group}>
        <Text style={[s.label, dark && s.darkMuted]}>{title}</Text>
        <View style={s.options}>
          {opts.map((v) => (
            <Pressable
              key={v}
              accessibilityLabel={`${title} ${v}`}
              onPress={() => setConfig((prev) => ({ ...prev, [key]: v }))}
              style={[
                s.swatch,
                { backgroundColor: v },
                config[key] === v && s.swatchSelected,
              ]}
            />
          ))}
        </View>
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={s.screen}>
      <View style={s.topRow}>
        <View style={{ flex: 1 }}>
          <Text style={[s.title, dark && s.darkText]}>3D Avatar Studio</Text>
          <Text style={[s.sub, dark && s.darkMuted]}>
            Customize your Three.js avatar, pose, and live map activity status.
          </Text>
        </View>
        <Pressable
          disabled={exporting}
          onPress={() => void exportGlb()}
          style={[s.exportBtn, dark && s.darkPanel, exporting && { opacity: 0.6 }]}
        >
          <Ionicons name="download-outline" size={16} color={colors.purple} />
          <Text style={[s.exportText, dark && s.darkText]}>
            {exporting ? 'Exporting…' : 'Export .GLB'}
          </Text>
        </Pressable>
      </View>

      <View style={[s.preview, dark && s.darkPanel]}>
        <Pressable
          style={[s.reset, dark && s.darkOption]}
          onPress={() => {
            setConfig(mergeAvatarConfig(user?.avatarConfig));
            setActivity(user?.activityStatus?.type || 'relaxing');
            setSaved('');
          }}
        >
          <Text style={s.resetText}>Reset to saved</Text>
        </Pressable>
        <AvatarPreview3D
          config={config}
          dark={dark}
          onExportReady={(fn) => {
            exportGroupRef.current = fn;
          }}
        />
        <Text style={[s.previewCaption, dark && s.darkMuted]}>
          Interactive 3D preview · drag to rotate
        </Text>
      </View>

      <View style={[s.panel, dark && s.darkPanel]}>
        <Text style={[s.section, dark && s.darkText]}>Appearance</Text>
        {swatches('Skin Tone', 'skinTone', tones)}
        {picker('Face Shape', 'faceShape', choices.faceShape)}
        {swatches('Hair Color', 'hairColor', hairColors)}
        {picker('Hairstyle', 'hairStyle', choices.hairStyle)}
        {picker('Eyes', 'eyes', choices.eyes)}
        {picker('Eyebrows', 'eyebrows', choices.eyebrows)}
        {picker('Nose', 'nose', choices.nose)}
        {picker('Mouth', 'mouth', choices.mouth)}
        {picker('Top Outfit', 'outfit', choices.outfit)}
        {swatches('Top Color', 'outfitColor', outfitColors)}
        {picker('Bottoms', 'bottom', choices.bottom)}
        {swatches('Bottoms Color', 'bottomColor', bottomColors)}
        {picker('Shoes', 'shoes', choices.shoes)}
        {picker('Headwear & Accessories', 'accessory', choices.accessory)}
        {picker('Expression', 'expression', choices.expression)}
        {picker('Pose & Animation', 'pose', choices.pose)}
      </View>

      <View style={[s.panel, dark && s.darkPanel]}>
        <Text style={[s.section, dark && s.darkText]}>Map Activity Status</Text>
        <Text style={[s.sub, dark && s.darkMuted]}>
          User selected · does not share your location
        </Text>
        <View style={s.options}>
          {activities.map((a) => (
            <Pressable
              key={a.type}
              onPress={() => setActivity(a.type)}
              style={[s.option, dark && s.darkOption, activity === a.type && s.selected]}
            >
              <Text
                style={[
                  s.optionText,
                  dark && s.darkText,
                  activity === a.type && s.selectedText,
                ]}
              >
                {a.emoji} {a.label}
              </Text>
            </Pressable>
          ))}
        </View>
        <Text style={[s.label, dark && s.darkMuted]}>Expires in</Text>
        <View style={s.options}>
          {[
            { n: 30, t: '30m' },
            { n: 120, t: '2h' },
            { n: 0, t: 'No expiry' },
          ].map((o) => (
            <Pressable
              key={o.t}
              onPress={() => setExpiry(o.n)}
              style={[s.option, dark && s.darkOption, expiry === o.n && s.selected]}
            >
              <Text
                style={[
                  s.optionText,
                  dark && s.darkText,
                  expiry === o.n && s.selectedText,
                ]}
              >
                {o.t}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {!!error && <Text style={s.error}>{error}</Text>}
      {!!saved && <Text style={s.success}>{saved}</Text>}

      <Pressable disabled={busy} style={s.save} onPress={save}>
        {busy ? (
          <ActivityIndicator color="white" />
        ) : (
          <Text style={s.saveText}>Save Avatar & Activity</Text>
        )}
      </Pressable>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  screen: { paddingBottom: 40 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 22, fontWeight: '800', color: colors.ink },
  darkText: { color: '#f8f5ff' },
  sub: { color: colors.muted, marginTop: 4, fontSize: 13 },
  darkMuted: { color: '#b5a6cc' },
  exportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  exportText: { fontSize: 12, fontWeight: '700', color: colors.ink },
  reset: {
    alignSelf: 'flex-end',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: colors.soft,
    marginBottom: 8,
  },
  resetText: { color: colors.purple, fontWeight: '700', fontSize: 11 },
  preview: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 24,
    marginTop: 14,
    padding: 16,
  },
  darkPanel: { backgroundColor: '#160e24', borderColor: 'rgba(236,72,153,0.22)' },
  previewCaption: { color: colors.muted, fontSize: 12, marginTop: 10 },
  panel: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 24,
    padding: 16,
    marginTop: 14,
  },
  section: { fontSize: 18, fontWeight: '800', color: colors.ink },
  group: { marginTop: 14 },
  label: { fontSize: 13, fontWeight: '700', color: colors.muted, marginBottom: 8 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  option: {
    backgroundColor: colors.soft,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  darkOption: { backgroundColor: '#211536', borderColor: 'rgba(236,72,153,0.22)' },
  selected: { borderColor: colors.pink, backgroundColor: 'rgba(236,72,153,0.14)' },
  optionText: { fontSize: 12, color: colors.ink, textTransform: 'capitalize' },
  selectedText: { color: '#ec4899', fontWeight: '700' },
  swatch: {
    width: 31,
    height: 31,
    borderRadius: 17,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  swatchSelected: { borderColor: colors.pink, transform: [{ scale: 1.12 }] },
  error: { color: '#dc2626', marginTop: 12 },
  success: { color: '#15803d', marginTop: 12, fontWeight: '700' },
  save: {
    backgroundColor: colors.pink,
    borderRadius: 14,
    padding: 15,
    alignItems: 'center',
    marginTop: 16,
  },
  saveText: { color: 'white', fontWeight: '800' },
});
