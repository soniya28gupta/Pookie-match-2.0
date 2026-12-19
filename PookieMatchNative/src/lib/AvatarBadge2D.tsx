import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { resolveMediaUri } from './media';

type AvatarConfig = {
  skinTone?: string;
  hairStyle?: string;
  hairColor?: string;
  outfitColor?: string;
  bottomColor?: string;
  accessory?: string;
  expression?: string;
  pose?: string;
};

/**
 * Lightweight 3D-shaded Bitmoji-inspired cartoon avatar renderer
 * for Map pins, Bottom Friends Carousel, and quick Friend previews.
 */
export function AvatarBadge2D({
  config,
  photo,
  variant = 'bust',
  size = 44,
  online,
}: {
  config?: AvatarConfig | null;
  photo?: string | null;
  variant?: 'bust' | 'full';
  size?: number;
  online?: boolean;
}) {
  const skin = config?.skinTone || '#eab896';
  const hair = config?.hairColor || '#1c1426';
  const outfit = config?.outfitColor || '#ec4899';
  const bottom = config?.bottomColor || '#2563eb';
  const acc = config?.accessory || 'none';
  const resolvedPhoto = resolveMediaUri(photo);

  if (variant === 'full') {
    const scale = size / 48;
    return (
      <View style={[s.fullWrap, { transform: [{ scale }] }]}>
        {/* Headwear */}
        {acc === 'crown' && <Text style={s.accCrown}>👑</Text>}
        {acc === 'cap' && <View style={s.accCap} />}
        {/* Head */}
        <View style={[s.fullHead, { backgroundColor: skin }]}>
          <View style={[s.fullHair, { backgroundColor: hair }]} />
          <View style={s.eyesRow}>
            <View style={s.eyeDot} />
            <View style={s.eyeDot} />
          </View>
          {acc === 'glasses' && <View style={s.glassesBar} />}
          <View style={s.smileDot} />
        </View>
        {/* Hoodie / Jacket Torso */}
        <View style={[s.fullTorso, { backgroundColor: outfit }]}>
          {acc === 'headphones' && <Ionicons name="headset" size={11} color="#FFFC00" />}
        </View>
        {/* Jeans / Legs */}
        <View style={s.legsRow}>
          <View style={[s.leg, { backgroundColor: bottom }]} />
          <View style={[s.leg, { backgroundColor: bottom }]} />
        </View>
        {/* Ground shadow */}
        <View style={s.groundPad} />
      </View>
    );
  }

  return (
    <View style={[s.bustRing, { width: size, height: size, borderRadius: size / 2 }]}>
      {resolvedPhoto ? (
        <Image
          source={{ uri: resolvedPhoto }}
          style={{ width: size - 6, height: size - 6, borderRadius: (size - 6) / 2 }}
        />
      ) : (
        <View
          style={[
            s.bustCartoonBg,
            { width: size - 6, height: size - 6, borderRadius: (size - 6) / 2, backgroundColor: outfit },
          ]}
        >
          <View style={[s.bustHead, { backgroundColor: skin }]}>
            <View style={[s.bustHair, { backgroundColor: hair }]} />
          </View>
        </View>
      )}
      {online !== undefined && (
        <View style={[s.onlineDot, { backgroundColor: online ? '#22c55e' : '#71717a' }]} />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  bustRing: {
    borderWidth: 2.5,
    borderColor: '#FFFC00',
    backgroundColor: '#18181b',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  bustCartoonBg: { alignItems: 'center', justifyContent: 'flex-end', overflow: 'hidden' },
  bustHead: {
    width: '62%',
    height: '62%',
    borderRadius: 99,
    marginBottom: '12%',
    overflow: 'hidden',
    alignItems: 'center',
  },
  bustHair: { width: '110%', height: '38%', borderBottomLeftRadius: 10, borderBottomRightRadius: 10 },
  onlineDot: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#18181b',
  },
  fullWrap: { width: 46, height: 64, alignItems: 'center', justifyContent: 'flex-end' },
  accCrown: { fontSize: 12, marginBottom: -4, zIndex: 4 },
  accCap: {
    width: 22,
    height: 8,
    borderTopLeftRadius: 10,
    borderTopRightRadius: 10,
    backgroundColor: '#8b5cf6',
    marginBottom: -4,
    zIndex: 4,
  },
  fullHead: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: '#000',
    zIndex: 3,
  },
  fullHair: { position: 'absolute', top: 0, width: 26, height: 9, borderBottomLeftRadius: 8, borderBottomRightRadius: 8 },
  eyesRow: { flexDirection: 'row', gap: 5, marginTop: 3 },
  eyeDot: { width: 3, height: 3, borderRadius: 1.5, backgroundColor: '#1b1128' },
  glassesBar: {
    position: 'absolute',
    top: 10,
    width: 18,
    height: 4,
    borderWidth: 1,
    borderColor: '#f59e0b',
    borderRadius: 2,
  },
  smileDot: { width: 7, height: 2.5, borderRadius: 2, backgroundColor: '#9f1239', marginTop: 3 },
  fullTorso: {
    width: 22,
    height: 17,
    borderRadius: 6,
    marginTop: -2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#000',
    zIndex: 2,
  },
  legsRow: { flexDirection: 'row', gap: 3, marginTop: -2, zIndex: 1 },
  leg: { width: 8, height: 15, borderRadius: 4, borderWidth: 1, borderColor: '#000' },
  groundPad: {
    width: 34,
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255, 252, 0, 0.45)',
    marginTop: -3,
  },
});
