import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getDiscoverPhotoCandidates } from './media';

type Props = {
  profile: any;
  nextProfile?: any;
  dark: boolean;
  busy: boolean;
  onSwipe: (action: 'like' | 'pass') => Promise<boolean>;
  onAction: (action: 'like' | 'pass' | 'superlike') => Promise<boolean> | void;
  onSync: () => void;
};

const c = {
  pink: '#ec4899',
  purple: '#8b5cf6',
  violet: '#7c3aed',
  ink: '#1b1128',
  muted: '#65557a',
  line: 'rgba(147, 51, 234, 0.14)',
};

export function DiscoverProfileCard({
  profile,
  nextProfile,
  dark,
  busy,
  onSwipe,
  onAction,
  onSync,
}: Props) {
  const [photoIndex, setPhotoIndex] = useState(0);
  const [fallbackTier, setFallbackTier] = useState(0);
  const [nextFallbackTier, setNextFallbackTier] = useState(0);
  const [likedTags, setLikedTags] = useState<Record<string, boolean>>({});
  const [showBurst, setShowBurst] = useState(false);

  const position = useRef(new Animated.ValueXY()).current;
  const heartPopScale = useRef(new Animated.Value(1)).current;
  const burstProgress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    setPhotoIndex(0);
    setFallbackTier(0);
    setNextFallbackTier(0);
    position.setValue({ x: 0, y: 0 });
  }, [profile?.id, position]);

  useEffect(() => {
    setFallbackTier(0);
  }, [photoIndex]);

  const rotation = position.x.interpolate({
    inputRange: [-260, 0, 260],
    outputRange: ['-12deg', '0deg', '12deg'],
    extrapolate: 'clamp',
  });

  const likeStampOpacity = position.x.interpolate({
    inputRange: [20, 105],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  const passStampOpacity = position.x.interpolate({
    inputRange: [-105, -20],
    outputRange: [1, 0],
    extrapolate: 'clamp',
  });

  const triggerHeartBurst = () => {
    setShowBurst(true);
    burstProgress.setValue(0);
    Animated.sequence([
      Animated.timing(heartPopScale, {
        toValue: 1.2,
        duration: 140,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(heartPopScale, {
        toValue: 1,
        useNativeDriver: true,
        speed: 24,
        bounciness: 8,
      }),
    ]).start();

    Animated.timing(burstProgress, {
      toValue: 1,
      duration: 750,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => setShowBurst(false));
  };

  const animateAndTrigger = async (action: 'like' | 'pass' | 'superlike') => {
    if (busy) return;
    if (action === 'like' || action === 'superlike') {
      triggerHeartBurst();
    }
    const dir = action === 'pass' ? -1 : action === 'like' ? 1 : 0;
    const targetY = action === 'superlike' ? -460 : 20;
    Animated.timing(position, {
      toValue: { x: dir * 480, y: targetY },
      duration: 210,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start(async () => {
      const ok = await onAction(action);
      if (ok === false) {
        Animated.spring(position, {
          toValue: { x: 0, y: 0 },
          useNativeDriver: false,
          friction: 7,
        }).start();
      }
    });
  };

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_event, gesture) =>
          Math.abs(gesture.dx) > 10 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.1,
        onPanResponderMove: (_event, gesture) => {
          position.setValue({ x: gesture.dx, y: gesture.dy * 0.25 });
        },
        onPanResponderRelease: (_event, gesture) => {
          const action = gesture.dx > 95 ? 'like' : gesture.dx < -95 ? 'pass' : null;
          if (!action || busy) {
            Animated.spring(position, {
              toValue: { x: 0, y: 0 },
              useNativeDriver: false,
              friction: 7,
              tension: 75,
            }).start();
            return;
          }
          if (action === 'like') triggerHeartBurst();
          const direction = action === 'like' ? 1 : -1;
          Animated.timing(position, {
            toValue: { x: direction * 520, y: gesture.dy * 0.3 },
            duration: 190,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: false,
          }).start(async () => {
            const ok = await onSwipe(action);
            if (!ok) {
              Animated.spring(position, {
                toValue: { x: 0, y: 0 },
                useNativeDriver: false,
                friction: 7,
              }).start();
            }
          });
        },
        onPanResponderTerminate: () =>
          Animated.spring(position, {
            toValue: { x: 0, y: 0 },
            useNativeDriver: false,
            friction: 7,
          }).start(),
      }),
    [busy, onSwipe, position]
  );

  const photos: string[] = Array.isArray(profile?.photos) ? profile.photos : [];
  const totalSlots = Math.max(1, photos.length);
  const safePhotoIndex = photoIndex % totalSlots;
  const photoCandidates = getDiscoverPhotoCandidates(profile, safePhotoIndex);
  const nextPhotoCandidates = nextProfile ? getDiscoverPhotoCandidates(nextProfile, 0) : [];
  const photo = fallbackTier < photoCandidates.length ? photoCandidates[fallbackTier] : null;
  const nextPhoto =
    nextFallbackTier < nextPhotoCandidates.length ? nextPhotoCandidates[nextFallbackTier] : null;

  const burstTranslateY = burstProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -72],
  });
  const burstScale = burstProgress.interpolate({
    inputRange: [0, 0.45, 1],
    outputRange: [0.75, 1.25, 1.4],
  });
  const burstOpacity = burstProgress.interpolate({
    inputRange: [0, 0.2, 1],
    outputRange: [1, 1, 0],
  });

  return (
    <View style={s.wrapper}>
      {/* Stacked Card Deck */}
      <View style={s.deck}>
        {nextProfile && (
          <View
            pointerEvents="none"
            style={[s.cardBase, s.nextCard, dark && s.darkCard]}
          >
            {nextPhoto ? (
              <Image
                source={{ uri: nextPhoto }}
                onError={() => setNextFallbackTier((t) => t + 1)}
                style={s.fullPhoto}
                resizeMode="cover"
              />
            ) : (
              <View style={s.emptyPhoto}>
                <Ionicons name="heart" size={44} color={c.pink} />
              </View>
            )}
          </View>
        )}

        <Animated.View
          {...responder.panHandlers}
          style={[
            s.cardBase,
            dark && s.darkCard,
            {
              transform: [
                { translateX: position.x },
                { translateY: position.y },
                { rotate: rotation },
              ],
            },
          ]}
        >
          {photo ? (
            <Image
              source={{ uri: photo }}
              onError={() => setFallbackTier((t) => t + 1)}
              style={s.fullPhoto}
              resizeMode="cover"
            />
          ) : (
            <View style={s.emptyPhoto}>
              <Ionicons name="heart" size={52} color={c.pink} />
            </View>
          )}

          {/* Top Segmented Photo Indicator Bars */}
          {photos.length > 1 && (
            <View style={s.photoSegments}>
              {photos.map((_: string, i: number) => (
                <Pressable
                  key={i}
                  accessibilityLabel={`Photo ${i + 1}`}
                  onPress={() => setPhotoIndex(i)}
                  style={[s.segment, i === safePhotoIndex && s.segmentActive]}
                />
              ))}
            </View>
          )}

          {/* Photo Prev / Next Buttons */}
          {photos.length > 1 && (
            <>
              <Pressable
                accessibilityLabel="Previous photo"
                style={s.photoPrev}
                onPress={() => setPhotoIndex((i) => (i - 1 + photos.length) % photos.length)}
              >
                <Ionicons name="chevron-back" size={20} color="#fff" />
              </Pressable>
              <Pressable
                accessibilityLabel="Next photo"
                style={s.photoNext}
                onPress={() => setPhotoIndex((i) => (i + 1) % photos.length)}
              >
                <Ionicons name="chevron-forward" size={20} color="#fff" />
              </Pressable>
            </>
          )}

          {/* Live LIKE / PASS Drag Stamps */}
          <Animated.View
            pointerEvents="none"
            style={[s.stamp, s.likeStamp, { opacity: likeStampOpacity }]}
          >
            <Text style={s.likeStampText}>LIKE</Text>
          </Animated.View>
          <Animated.View
            pointerEvents="none"
            style={[s.stamp, s.passStamp, { opacity: passStampOpacity }]}
          >
            <Text style={s.passStampText}>PASS</Text>
          </Animated.View>

          {/* Floating Heart Burst Animation */}
          {showBurst && (
            <Animated.View
              pointerEvents="none"
              style={[
                s.burstOverlay,
                {
                  opacity: burstOpacity,
                  transform: [{ translateY: burstTranslateY }, { scale: burstScale }],
                },
              ]}
            >
              <Ionicons name="heart" size={44} color="#fb7185" />
              <Ionicons name="heart" size={72} color="#ec4899" />
              <Ionicons name="heart" size={44} color="#a78bfa" />
            </Animated.View>
          )}

          {/* Bottom Scrim Overlay Matching Website */}
          <View style={s.scrimWrap} pointerEvents="none">
            <View style={s.scrimTop} />
            <View style={s.scrimBody}>
              <View style={s.scrimTitleRow}>
                <Text style={s.scrimName} numberOfLines={1}>
                  {profile.name}, {profile.age}
                </Text>
                {profile.compatibilityHint != null && (
                  <Text style={s.scrimVibe}>{profile.compatibilityHint}% vibe</Text>
                )}
              </View>

              <View style={s.scrimMetaRow}>
                <View style={s.scrimMetaItem}>
                  <Ionicons name="location" size={13} color="#f472b6" />
                  <Text style={s.scrimMetaText}>
                    {profile.city || 'Nearby'}
                    {profile.distanceKm != null ? ` · ~${profile.distanceKm} km` : ''}
                  </Text>
                </View>
                <Text style={s.scrimMetaDot}>·</Text>
                <View style={s.scrimMetaItem}>
                  <Ionicons name="shield-checkmark" size={13} color="#34d399" />
                  <Text style={s.scrimMetaText}>
                    {profile.isDemo
                      ? 'Demo Profile'
                      : profile.verificationStatus === 'VERIFIED'
                      ? 'Verified 18+'
                      : 'Pending Verification'}
                  </Text>
                </View>
              </View>

              {!!profile.bio && (
                <Text style={s.scrimBio} numberOfLines={2}>
                  {profile.bio}
                </Text>
              )}

              {!!profile.interests?.length && (
                <Text style={s.scrimInterests} numberOfLines={1}>
                  {profile.interests.join(' · ')}
                </Text>
              )}
            </View>
          </View>
        </Animated.View>
      </View>

      {/* Circular Action Buttons Bar */}
      <View style={s.actionBar}>
        <Pressable
          disabled={busy}
          accessibilityLabel="Pass"
          onPress={() => void animateAndTrigger('pass')}
          style={[s.circleBtn, s.passBtn, dark && s.darkCircleBtn]}
        >
          <Ionicons name="close" size={26} color="#f43f5e" />
        </Pressable>

        <Pressable
          disabled={busy}
          accessibilityLabel="Super Like"
          onPress={() => void animateAndTrigger('superlike')}
          style={[s.circleBtn, s.superBtn, dark && s.darkCircleBtn]}
        >
          <Ionicons name="star" size={21} color="#8b5cf6" />
        </Pressable>

        <Animated.View style={{ transform: [{ scale: heartPopScale }] }}>
          <Pressable
            disabled={busy}
            accessibilityLabel="Heart Like"
            onPress={() => void animateAndTrigger('like')}
            style={s.likeBtn}
          >
            <Ionicons name="heart" size={30} color="#fff" />
          </Pressable>
        </Animated.View>

        <Pressable
          disabled={busy}
          accessibilityLabel="Compatibility Sync Challenge"
          onPress={onSync}
          style={s.syncPill}
        >
          <Ionicons name="flash" size={16} color="#fff" />
          <Text style={s.syncPillText}>Sync</Text>
        </Pressable>
      </View>

      {/* Profile Spotlight Card (Matches Website Aside) */}
      <View style={[s.spotlightCard, dark && s.darkCard]}>
        <View>
          <Text style={[s.spotlightOverline, dark && s.darkMuted]}>Profile Spotlight</Text>
          <Text style={[s.spotlightName, dark && s.darkText]}>
            {profile.name}, {profile.age}
          </Text>
          <Text style={[s.spotlightSub, dark && s.darkMuted]}>
            ID: {profile.id} · {profile.isDemo ? 'Synthetic Demo Dataset' : 'Verified Member'}
          </Text>
        </View>

        {!!profile.bio && (
          <View style={s.sectionBlock}>
            <Text style={[s.sectionLabel, dark && s.darkMuted]}>About</Text>
            <Text style={[s.aboutText, dark && s.darkText]}>{profile.bio}</Text>
          </View>
        )}

        {!!profile.interests?.length && (
          <View style={s.sectionBlock}>
            <Text style={[s.sectionLabel, dark && s.darkMuted]}>
              Tap an Interest to Highlight Shared Vibes
            </Text>
            <View style={s.interestRow}>
              {profile.interests.map((tag: string) => {
                const key = `${profile.id}:${tag}`;
                const active = !!likedTags[key];
                return (
                  <Pressable
                    key={tag}
                    onPress={() => setLikedTags((prev) => ({ ...prev, [key]: !prev[key] }))}
                    style={[
                      s.interest,
                      dark && s.darkSubCard,
                      active && s.interestActive,
                    ]}
                  >
                    <Text
                      style={[
                        s.interestText,
                        dark && s.darkText,
                        active && (dark ? { color: '#f9a8d4' } : { color: '#db2777' }),
                      ]}
                    >
                      {active ? '💖 ' : ''}
                      {tag}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        <View style={[s.syncPreviewBox, dark && s.darkSubCard]}>
          <View style={s.syncPreviewHead}>
            <Text style={[s.syncPreviewTitle, dark && s.darkText]}>
              Compatibility Sync Preview
            </Text>
            {profile.compatibilityHint != null && (
              <Text style={s.syncPreviewPct}>{profile.compatibilityHint}%</Text>
            )}
          </View>
          <Text style={[s.syncPreviewDesc, dark && s.darkMuted]}>
            Want to test your real-time answers before swiping? Tap Sync to launch a 5-question live
            Compatibility Sync session.
          </Text>
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrapper: { marginTop: 12 },
  deck: {
    height: 455,
    width: '100%',
    position: 'relative',
    marginBottom: 14,
  },
  cardBase: {
    position: 'absolute',
    inset: 0,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: c.line,
    backgroundColor: '#ffffff',
    overflow: 'hidden',
    shadowColor: '#3b0764',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.12,
    shadowRadius: 18,
    elevation: 5,
  },
  nextCard: {
    transform: [{ scale: 0.95 }, { translateY: 12 }],
    opacity: 0.72,
    elevation: 2,
  },
  darkCard: {
    backgroundColor: '#160e24',
    borderColor: 'rgba(236,72,153,0.24)',
  },
  darkSubCard: {
    backgroundColor: '#211536',
    borderColor: 'rgba(236,72,153,0.22)',
  },
  darkText: { color: '#f8f5ff' },
  darkMuted: { color: '#b5a6cc' },
  fullPhoto: { width: '100%', height: '100%', backgroundColor: '#fde7f3' },
  emptyPhoto: {
    flex: 1,
    backgroundColor: '#fde7f3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoSegments: {
    position: 'absolute',
    top: 12,
    left: 12,
    right: 12,
    flexDirection: 'row',
    gap: 5,
    zIndex: 20,
  },
  segment: {
    height: 5,
    flex: 1,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.42)',
  },
  segmentActive: { backgroundColor: '#ffffff' },
  photoPrev: {
    position: 'absolute',
    left: 10,
    top: '44%',
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.38)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 20,
  },
  photoNext: {
    position: 'absolute',
    right: 10,
    top: '44%',
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.38)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 20,
  },
  stamp: {
    position: 'absolute',
    top: 46,
    zIndex: 25,
    borderWidth: 2.5,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  likeStamp: {
    left: 18,
    borderColor: '#34d399',
    backgroundColor: 'rgba(16, 185, 129, 0.24)',
    transform: [{ rotate: '-12deg' }],
  },
  likeStampText: { color: '#6ee7b7', fontWeight: '900', fontSize: 19, letterSpacing: 1 },
  passStamp: {
    right: 18,
    borderColor: '#fb7185',
    backgroundColor: 'rgba(244, 63, 94, 0.24)',
    transform: [{ rotate: '12deg' }],
  },
  passStampText: { color: '#fda4af', fontWeight: '900', fontSize: 19, letterSpacing: 1 },
  burstOverlay: {
    position: 'absolute',
    inset: 0,
    zIndex: 30,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  scrimWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
  },
  scrimTop: {
    height: 44,
    backgroundColor: 'rgba(0,0,0,0.22)',
  },
  scrimBody: {
    backgroundColor: 'rgba(10, 5, 18, 0.78)',
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 18,
  },
  scrimTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  scrimName: { color: '#fff', fontSize: 23, fontWeight: '800', flex: 1 },
  scrimVibe: { color: '#f9a8d4', fontSize: 12, fontWeight: '800' },
  scrimMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  scrimMetaItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  scrimMetaText: { color: 'rgba(255,255,255,0.85)', fontSize: 12 },
  scrimMetaDot: { color: 'rgba(255,255,255,0.6)', fontSize: 12 },
  scrimBio: {
    color: 'rgba(255,255,255,0.92)',
    fontSize: 13,
    lineHeight: 19,
    marginTop: 7,
  },
  scrimInterests: {
    color: 'rgba(251, 207, 232, 0.92)',
    fontSize: 12,
    marginTop: 6,
  },
  actionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    marginTop: 4,
    marginBottom: 14,
  },
  circleBtn: {
    borderWidth: 1,
    borderColor: c.line,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#3b0764',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 3,
  },
  darkCircleBtn: {
    backgroundColor: '#160e24',
    borderColor: 'rgba(236,72,153,0.24)',
  },
  passBtn: { width: 54, height: 54, borderRadius: 27 },
  superBtn: { width: 48, height: 48, borderRadius: 24 },
  likeBtn: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: c.pink,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: c.pink,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 6,
  },
  syncPill: {
    height: 46,
    paddingHorizontal: 16,
    borderRadius: 23,
    backgroundColor: c.violet,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    shadowColor: c.violet,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.28,
    shadowRadius: 8,
    elevation: 4,
  },
  syncPillText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  spotlightCard: {
    backgroundColor: '#fff',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: c.line,
    padding: 18,
    gap: 14,
  },
  spotlightOverline: { fontSize: 11, fontWeight: '700', color: c.muted },
  spotlightName: { fontSize: 20, fontWeight: '800', color: c.ink, marginTop: 2 },
  spotlightSub: { fontSize: 12, color: c.muted, marginTop: 2 },
  sectionBlock: { gap: 6 },
  sectionLabel: { fontSize: 12, fontWeight: '700', color: c.muted },
  aboutText: { fontSize: 14, lineHeight: 20, color: c.ink },
  interestRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  interest: {
    borderWidth: 1,
    borderColor: c.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: '#f7f1fc',
  },
  interestActive: {
    borderColor: c.pink,
    backgroundColor: 'rgba(236, 72, 153, 0.14)',
  },
  interestText: { fontSize: 12, fontWeight: '700', color: c.ink },
  syncPreviewBox: {
    borderRadius: 16,
    backgroundColor: '#f7f1fc',
    padding: 14,
    gap: 6,
  },
  syncPreviewHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  syncPreviewTitle: { fontSize: 12, fontWeight: '700', color: c.ink },
  syncPreviewPct: { fontSize: 12, fontWeight: '800', color: c.pink },
  syncPreviewDesc: { fontSize: 12, lineHeight: 18, color: c.muted },
});
