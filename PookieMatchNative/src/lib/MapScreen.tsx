import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Modal,
  PanResponder,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { api, API_BASE_URL } from './api';
import { AvatarBadge2D } from './AvatarBadge2D';
import { resolveMediaUri } from './media';
import {
  playTone,
  playVoiceNote,
  startVoiceRecording,
  stopVoiceNote,
  stopVoiceRecording,
} from './feedback';
import { VenueWorld3DNative } from './VenueWorld3DNative';

type Props = {
  user: any;
  onUserUpdated: (user: any) => void;
  onOpenAvatarStudio?: () => void;
  onMessagePartner?: (partnerId: string, partnerName: string) => void;
  dark?: boolean;
  event?: any;
  sendWsEvent?: (event: string, payload: Record<string, unknown>) => boolean | void;
};

type MapExperience = 'pookiematch' | 'snap';
type PookieTab = 'video_drop' | 'memories' | 'people';
type SnapTab = 'memories' | 'top_visited' | 'footsteps';
type MapFilter = 'all' | 'us_two' | 'matches' | 'mine';

const PM_PRIMARY = '#ec4899';
const PM_INDIGO = '#2b1fd9';

type Venue = {
  id: string;
  name: string;
  address?: string;
  category?: string;
  distanceKm?: number;
  calcDist?: number;
  lat?: number;
  lng?: number;
};

type ClosetItem = {
  id: string;
  name: string;
  emoji: string;
  isVip: boolean;
  price: number;
  points: number;
  unlocked: boolean;
};

const SNAP_YELLOW = '#FFFC00';
const MAP_TILE_SIZE = 256;
const DEFAULT_CENTER = { lat: 19.076, lng: 72.8777 };

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

function formatDistanceLabel(km?: number): string {
  if (km == null || !Number.isFinite(km)) return '0.4 km';
  if (km < 1) return `${Math.max(15, Math.round(km * 1000))} m`;
  return `${km.toFixed(1)} km`;
}

function formatAgo(ts?: number | null): string {
  if (!ts) return 'Offline';
  const diffMin = Math.max(1, Math.round((Date.now() - ts) / 60000));
  if (diffMin < 60) return `${diffMin}m`;
  const hrs = Math.round(diffMin / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.round(hrs / 24)}d`;
}

function geoToWorldPixel(lat: number, lng: number, zoom: number) {
  const scale = MAP_TILE_SIZE * 2 ** zoom;
  const boundedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const sin = Math.sin((boundedLat * Math.PI) / 180);
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}

function worldPixelToGeo(x: number, y: number, zoom: number) {
  const scale = MAP_TILE_SIZE * 2 ** zoom;
  const wrappedX = ((x % scale) + scale) % scale;
  const boundedY = Math.max(0, Math.min(scale, y));
  return {
    lng: (wrappedX / scale) * 360 - 180,
    lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * boundedY) / scale))) * 180) / Math.PI,
  };
}

function getTileUrlCandidates(theme: 'dark' | 'bright', zoom: number, tileX: number, tileY: number): string[] {
  if (theme === 'dark') {
    return [
      `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${zoom}/${tileY}/${tileX}`,
      `${API_BASE_URL}/api/map/tiles/dark/${zoom}/${tileX}/${tileY}`,
    ];
  }
  return [
    `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${zoom}/${tileY}/${tileX}`,
    `${API_BASE_URL}/api/map/tiles/bright/${zoom}/${tileX}/${tileY}`,
    `https://tile.openstreetmap.org/${zoom}/${tileX}/${tileY}.png`,
  ];
}

const MapTileImage = React.memo(function MapTileImage({
  zoom,
  tileX,
  tileY,
  theme,
  left,
  top,
  size,
  retryNonce,
  onLoaded,
  onAllFailed,
}: {
  zoom: number;
  tileX: number;
  tileY: number;
  theme: 'dark' | 'bright';
  left: number;
  top: number;
  size: number;
  retryNonce: number;
  onLoaded: (key: string) => void;
  onAllFailed: (key: string) => void;
}) {
  const candidates = getTileUrlCandidates(theme, zoom, tileX, tileY);
  const [stage, setStage] = useState(0);
  const tileKey = `${zoom}-${tileX}-${tileY}-${theme}`;

  useEffect(() => {
    setStage(0);
  }, [zoom, tileX, tileY, theme, retryNonce]);

  if (stage >= candidates.length) return null;

  return (
    <>
      <Image
        key={`${tileKey}-${stage}-${retryNonce}`}
        source={{ uri: candidates[stage], headers: { 'User-Agent': 'PookieMatchNative/2.0' } }}
        onLoad={() => onLoaded(tileKey)}
        onError={() => {
          const next = stage + 1;
          if (next < candidates.length) setStage(next);
          else onAllFailed(tileKey);
        }}
        resizeMode="cover"
        style={{
          position: 'absolute',
          width: size,
          height: size,
          left,
          top,
          backgroundColor: theme === 'dark' ? '#141923' : '#ece9e1',
        }}
      />
      {theme === 'dark' && (
        <Image
          key={`${tileKey}-ref-${retryNonce}`}
          source={{
            uri: `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/${zoom}/${tileY}/${tileX}`,
            headers: { 'User-Agent': 'PookieMatchNative/2.0' },
          }}
          resizeMode="cover"
          style={{
            position: 'absolute',
            width: size,
            height: size,
            left,
            top,
          }}
        />
      )}
    </>
  );
});

export function MapScreen({
  user,
  onUserUpdated,
  onOpenAvatarStudio,
  onMessagePartner,
  dark = false,
  event,
  sendWsEvent,
}: Props) {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const [stageSize, setStageSize] = useState({ width: window.width, height: Math.max(360, window.height * 0.68) });
  const mapWidth = Math.max(280, stageSize.width || window.width);
  const mapHeight = Math.max(300, stageSize.height || Math.max(360, window.height * 0.68));

  const [mapExperience, setMapExperience] = useState<MapExperience>('pookiematch');
  const [pmTab, setPmTab] = useState<PookieTab>('memories');
  const [snapTab, setSnapTab] = useState<SnapTab>('memories');
  const [filter, setFilter] = useState<MapFilter>('all');
  const [radiusKm, setRadiusKm] = useState<number>(4);
  const [footstepsRange, setFootstepsRange] = useState<'today' | 'week' | 'all'>('all');
  const mapTheme: 'dark' | 'bright' = mapExperience === 'snap' ? 'dark' : 'bright';

  const [mapCenter, setMapCenter] = useState(() =>
    Number.isFinite(user?.locationPrivacy?.lastLat) && Number.isFinite(user?.locationPrivacy?.lastLng)
      ? { lat: user.locationPrivacy.lastLat, lng: user.locationPrivacy.lastLng }
      : DEFAULT_CENTER
  );
  const [mapZoom, setMapZoom] = useState(13);
  const [deviceCoords, setDeviceCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [permissionStatus, setPermissionStatus] = useState<string>('unknown');
  const [locationBusy, setLocationBusy] = useState(false);

  const [placeContext, setPlaceContext] = useState<{
    city?: string;
    region?: string;
    country?: string;
    tempC?: number | null;
    isDay?: boolean;
  }>({ city: user?.city || 'Mumbai', tempC: null, isDay: true });

  const [venues, setVenues] = useState<Venue[]>([]);
  const [friends, setFriends] = useState<any[]>([]);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [memories, setMemories] = useState<any[]>([]);
  const [drops, setDrops] = useState<any[]>([]);
  const [closetItems, setClosetItems] = useState<ClosetItem[]>([]);
  const [footsteps, setFootsteps] = useState<any[]>([]);
  const [exploredPercent, setExploredPercent] = useState<number>(0);
  const [visits, setVisits] = useState<any[]>([]);

  const [selectedFriendId, setSelectedFriendId] = useState<string | null>(null);
  const [friendPreview, setFriendPreview] = useState<any | null>(null);
  const [selectedVenue, setSelectedVenue] = useState<Venue | null>(null);
  const [active3DVenue, setActive3DVenue] = useState<Venue | null>(null);
  const [selectedMemory, setSelectedMemory] = useState<any | null>(null);
  const [selectedDrop, setSelectedDrop] = useState<any | null>(null);

  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [closetModalOpen, setClosetModalOpen] = useState(false);
  const [placePickerOpen, setPlacePickerOpen] = useState(false);
  const [memoriesListOpen, setMemoriesListOpen] = useState(false);
  const [sheetExpanded, setSheetExpanded] = useState(false);

  // Leave Memory composer state + isolated modal error (so Dropping... never hides errors)
  const [memKind, setMemKind] = useState<'3d_gift' | 'note' | 'photo' | 'voice' | 'video'>('note');
  const [memGiftKind, setMemGiftKind] = useState<'teddy' | 'flowers' | 'cat' | 'lamp'>('teddy');
  const [memTitle, setMemTitle] = useState('');
  const [memText, setMemText] = useState('');
  const [memMedia, setMemMedia] = useState<string | null>(null);
  const [memVoiceUri, setMemVoiceUri] = useState<string | null>(null);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voicePlaying, setVoicePlaying] = useState(false);
  const [memVisibility, setMemVisibility] = useState<MapFilter>('matches');
  const [memSubmitting, setMemSubmitting] = useState(false);
  const [memModalError, setMemModalError] = useState('');

  // Closet drop
  const [dropNote, setDropNote] = useState('');
  const [dropVisibility, setDropVisibility] = useState<MapFilter>('all');
  const [dropBusy, setDropBusy] = useState(false);
  const [closetError, setClosetError] = useState('');

  // Reply
  const [replyText, setReplyText] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);

  // Search places & friends
  const [searchQuery, setSearchQuery] = useState('');
  const [searchBusy, setSearchBusy] = useState(false);
  const [placeResults, setPlaceResults] = useState<Array<{ name: string; lat: number; lng: number }>>([]);

  // Tiles & Toast
  const [mapTileError, setMapTileError] = useState(false);
  const [tileRetryNonce, setTileRetryNonce] = useState(0);
  const loadedTileKeysRef = useRef<Set<string>>(new Set());
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');

  const mapCenterRef = useRef(mapCenter);
  const mapZoomRef = useRef(mapZoom);
  mapCenterRef.current = mapCenter;
  mapZoomRef.current = mapZoom;

  const lat = user?.locationPrivacy?.lastLat;
  const lng = user?.locationPrivacy?.lastLng;
  const hasSavedLocation = Number.isFinite(lat) && Number.isFinite(lng);
  const ownLocationShared = Boolean(
    user?.locationPrivacy?.sharingEnabled && !user?.locationPrivacy?.ghostMode && hasSavedLocation
  );
  const footstepsEnabled = Boolean(user?.locationPrivacy?.footstepsEnabled);

  const activeCoords = useMemo(() => {
    if (ownLocationShared && hasSavedLocation) return { lat: Number(lat), lng: Number(lng) };
    if (deviceCoords) return deviceCoords;
    return mapCenter;
  }, [ownLocationShared, hasSavedLocation, lat, lng, deviceCoords, mapCenter]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3200);
  }, []);

  useEffect(() => {
    Location.getForegroundPermissionsAsync()
      .then((p) => setPermissionStatus(p.status))
      .catch(() => {});
  }, []);

  const fetchMapContext = useCallback(async (cLat: number, cLng: number) => {
    try {
      const ctx = await api<any>(`/api/map/context?lat=${cLat}&lng=${cLng}`);
      if (ctx?.city || ctx?.region || ctx?.country) {
        setPlaceContext(ctx);
      }
    } catch {
      // keep existing label if context endpoint unavailable
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void fetchMapContext(mapCenter.lat, mapCenter.lng);
    }, 550);
    return () => clearTimeout(t);
  }, [mapCenter.lat, mapCenter.lng, fetchMapContext]);

  const loadAllMapData = useCallback(
    async (origin = activeCoords) => {
      const qsBase = `lat=${encodeURIComponent(origin.lat)}&lng=${encodeURIComponent(origin.lng)}&radiusKm=${encodeURIComponent(radiusKm)}&filter=${encodeURIComponent(filter)}`;
      const [vRes, fRes, cRes, mRes, dRes, clRes, fsRes, vsRes] = await Promise.all([
        api<any>(`/api/map/venues?lat=${origin.lat}&lng=${origin.lng}&category=all`).catch(() => ({ venues: [] })),
        api<any>('/api/map/friends').catch(() => ({ friends: [] })),
        api<any>('/api/map/catalog').catch(() => ({ catalog: [] })),
        api<any>(`/api/map/memories?${qsBase}`).catch(() => ({ memories: [] })),
        api<any>(`/api/map/drops?${qsBase}`).catch(() => ({ drops: [] })),
        api<any>('/api/map/closet').catch(() => ({ items: [] })),
        api<any>(`/api/map/footsteps?range=${footstepsRange}`).catch(() => ({ footsteps: [], exploredPercent: 0 })),
        api<any>('/api/map/visits').catch(() => ({ visits: [] })),
      ]);
      if (Array.isArray(vRes?.venues)) setVenues(vRes.venues);
      if (Array.isArray(fRes?.friends)) setFriends(fRes.friends);
      if (Array.isArray(cRes?.catalog)) setCatalog(cRes.catalog);
      if (Array.isArray(mRes?.memories)) setMemories(mRes.memories);
      if (Array.isArray(dRes?.drops)) setDrops(dRes.drops);
      if (Array.isArray(clRes?.items)) setClosetItems(clRes.items);
      if (Array.isArray(fsRes?.footsteps)) setFootsteps(fsRes.footsteps);
      if (typeof fsRes?.exploredPercent === 'number') setExploredPercent(fsRes.exploredPercent);
      if (Array.isArray(vsRes?.visits)) setVisits(vsRes.visits);
    },
    [activeCoords.lat, activeCoords.lng, radiusKm, filter, footstepsRange]
  );

  useEffect(() => {
    void loadAllMapData();
  }, [loadAllMapData]);

  // Real-time WebSocket friend & map updates
  useEffect(() => {
    if (!event) return;
    const ev = String(event.event || '');
    const payload = event.payload || {};
    if (ev === 'map:friend_location') {
      setFriends((prev) =>
        prev.map((f) =>
          f.userId === payload.userId
            ? {
                ...f,
                locationShared: true,
                online: true,
                lat: payload.lat,
                lng: payload.lng,
                activityStatus: payload.activityStatus || f.activityStatus,
                locationUpdatedAt: payload.updatedAt || Date.now(),
              }
            : f
        )
      );
    } else if (ev === 'map:friend_stopped') {
      setFriends((prev) =>
        prev.map((f) =>
          f.userId === payload.userId
            ? { ...f, locationShared: false, lat: undefined, lng: undefined }
            : f
        )
      );
    } else if (ev === 'presence:update') {
      setFriends((prev) =>
        prev.map((f) =>
          f.userId === payload.userId
            ? { ...f, online: Boolean(payload.online), lastSeenAt: payload.lastSeenAt || f.lastSeenAt }
            : f
        )
      );
    } else if (ev === 'map:memory_created' && payload.memory) {
      setMemories((prev) => [payload.memory, ...prev.filter((m) => m.id !== payload.memory.id)]);
    } else if (ev === 'map:memory_updated' && payload.memory) {
      setMemories((prev) => prev.map((m) => (m.id === payload.memory.id ? payload.memory : m)));
      setSelectedMemory((cur: any) => (cur?.id === payload.memory.id ? payload.memory : cur));
    } else if (ev === 'map:memory_deleted' && payload.memoryId) {
      setMemories((prev) => prev.filter((m) => m.id !== payload.memoryId));
      setSelectedMemory((cur: any) => (cur?.id === payload.memoryId ? null : cur));
    } else if (ev === 'map:drop_created' && payload.drop) {
      setDrops((prev) => [payload.drop, ...prev.filter((d) => d.id !== payload.drop.id)]);
    } else if (ev === 'map:drop_updated' && payload.drop) {
      setDrops((prev) => prev.map((d) => (d.id === payload.drop.id ? payload.drop : d)));
      setSelectedDrop((cur: any) => (cur?.id === payload.drop.id ? payload.drop : cur));
    }
  }, [event]);

  // Foreground GPS watch ONLY when location sharing is ON and NOT Ghost Mode
  useEffect(() => {
    if (!ownLocationShared) return;
    let cancelled = false;
    let sub: Location.LocationSubscription | null = null;
    (async () => {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (perm.status !== 'granted' || cancelled) return;
        sub = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.Balanced, timeInterval: 15000, distanceInterval: 25 },
          (loc) => {
            if (cancelled) return;
            const coords = { lat: loc.coords.latitude, lng: loc.coords.longitude };
            setDeviceCoords(coords);
            if (sendWsEvent) sendWsEvent('map:location_update', coords);
            else {
              void api('/api/map/location', {
                method: 'POST',
                body: JSON.stringify({ ...coords, consentGranted: true, expiresInMinutes: 60 }),
              }).catch(() => {});
            }
          }
        );
      } catch {
        // ignore GPS watch errors
      }
    })();
    return () => {
      cancelled = true;
      sub?.remove();
    };
  }, [ownLocationShared, sendWsEvent]);

  async function enableLiveGpsSharing() {
    if (locationBusy) return;
    setLocationBusy(true);
    setError('');
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      setPermissionStatus(perm.status);
      if (perm.status !== 'granted') {
        setError('Allow location permission to share your live location.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setDeviceCoords(coords);
      setMapCenter(coords);
      const res: any = await api('/api/map/location', {
        method: 'POST',
        body: JSON.stringify({ ...coords, consentGranted: true, expiresInMinutes: 60 }),
      });
      if (res?.locationPrivacy) onUserUpdated({ ...user, locationPrivacy: res.locationPrivacy });
      playTone('collect');
      showToast('Live location sharing is ON');
      void loadAllMapData(coords);
    } catch (e: any) {
      setError(e?.message || 'Unable to lock GPS location');
    } finally {
      setLocationBusy(false);
    }
  }

  async function setGhostModeEnabled(nextGhost: boolean) {
    if (locationBusy) return;
    if (!nextGhost) {
      await enableLiveGpsSharing();
      return;
    }
    setLocationBusy(true);
    setError('');
    try {
      const res: any = await api('/api/map/location/stop', { method: 'POST', body: '{}' });
      if (res?.locationPrivacy) onUserUpdated({ ...user, locationPrivacy: res.locationPrivacy });
      showToast('Ghost Mode enabled — location hidden');
    } catch (e: any) {
      setError(e?.message || 'Could not enable Ghost Mode');
    } finally {
      setLocationBusy(false);
    }
  }

  async function updatePrivacyPrefs(patch: Record<string, unknown>) {
    try {
      const res: any = await api('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          locationPrivacy: { ...user?.locationPrivacy, ...patch },
        }),
      });
      if (res?.user) onUserUpdated(res.user);
      playTone('click');
    } catch (e: any) {
      setError(e?.message || 'Could not update privacy settings');
    }
  }

  async function recenterToUser() {
    if (locationBusy) return;
    setLocationBusy(true);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      setPermissionStatus(perm.status);
      if (perm.status !== 'granted') {
        setError('Enable location permission to jump to your current GPS position.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setDeviceCoords(coords);
      setMapCenter(coords);
      setMapZoom(15);
      showToast('Centered on your current location');
      void loadAllMapData(coords);
    } catch {
      setMapCenter(activeCoords);
    } finally {
      setLocationBusy(false);
    }
  }

  async function searchPlacesAndFriends(qText = searchQuery) {
    const q = qText.trim();
    if (!q || searchBusy) return;
    setSearchBusy(true);
    try {
      const res: any = await api(`/api/map/geocode?q=${encodeURIComponent(q)}`);
      setPlaceResults(Array.isArray(res?.results) ? res.results : []);
    } catch {
      setPlaceResults([]);
    } finally {
      setSearchBusy(false);
    }
  }

  async function pickMemoryMedia(kind: 'photo' | 'video', fromCamera = false) {
    setMemModalError('');
    try {
      if (fromCamera) {
        const camPerm = await ImagePicker.requestCameraPermissionsAsync();
        if (camPerm.status !== 'granted') {
          setMemModalError('Allow camera permission to capture media.');
          return;
        }
        const shot = await ImagePicker.launchCameraAsync({
          mediaTypes: [kind === 'video' ? 'videos' : 'images'],
          quality: 0.45,
          base64: kind === 'photo',
        });
        if (shot.canceled || !shot.assets?.[0]) return;
        const a = shot.assets[0];
        if (a.base64) setMemMedia(`data:${a.mimeType || 'image/jpeg'};base64,${a.base64}`);
        else if (a.uri) setMemMedia(a.uri);
        return;
      }

      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (perm.status !== 'granted') {
        setMemModalError('Allow photo library permission to attach media.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: [kind === 'video' ? 'videos' : 'images'],
        quality: 0.45,
        base64: kind === 'photo',
      });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      if (asset.base64) {
        setMemMedia(`data:${asset.mimeType || 'image/jpeg'};base64,${asset.base64}`);
      } else if (asset.uri) {
        setMemMedia(asset.uri);
      }
    } catch (e: any) {
      setMemModalError(e?.message || 'Could not select media');
    }
  }

  async function toggleVoiceMemoryRecord() {
    setMemModalError('');
    if (voiceRecording) {
      try {
        const rec = await stopVoiceRecording();
        setVoiceRecording(false);
        if (rec?.voiceDataUrl) setMemVoiceUri(rec.voiceDataUrl);
      } catch (e: any) {
        setVoiceRecording(false);
        setMemModalError(e?.message || 'Failed to stop recording');
      }
      return;
    }
    try {
      if (Platform.OS === 'android') {
        const g = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
        if (g !== PermissionsAndroid.RESULTS.GRANTED) {
          setMemModalError('Microphone permission is required for voice memories.');
          return;
        }
      }
      await startVoiceRecording();
      setVoiceRecording(true);
    } catch (e: any) {
      setVoiceRecording(false);
      setMemModalError(e?.message || 'Could not start voice recording');
    }
  }

  async function submitMemory() {
    if (memSubmitting) return;
    setMemModalError('');
    if (!memText.trim() && !memTitle.trim() && !memMedia && !memVoiceUri && memKind !== '3d_gift') {
      setMemModalError('Please add a note, media, or select a 3D gift first.');
      return;
    }
    setMemSubmitting(true);
    try {
      const payloadMedia =
        memMedia && memMedia.startsWith('data:')
          ? memMedia
          : memVoiceUri && memVoiceUri.startsWith('data:')
          ? memVoiceUri
          : undefined;
      const res: any = await api('/api/map/memories', {
        method: 'POST',
        body: JSON.stringify({
          kind: memKind,
          giftKind: memKind === '3d_gift' ? memGiftKind : undefined,
          title: memTitle.trim() || undefined,
          text:
            memText.trim() ||
            (memKind === '3d_gift'
              ? `Left a 3D ${memGiftKind} gift for you!`
              : memKind === 'voice'
              ? 'Voice note memory 🎙️'
              : memKind === 'photo'
              ? 'Photo memory 📸'
              : memKind === 'video'
              ? 'Video memory 🎬'
              : ''),
          mediaDataUrl: payloadMedia,
          lat: activeCoords.lat,
          lng: activeCoords.lng,
          venueId: selectedVenue?.id,
          venueName: selectedVenue?.name,
          visibility: memVisibility,
        }),
      });
      if (res?.memory) {
        setMemories((prev) => [res.memory, ...prev]);
        setLeaveModalOpen(false);
        setMemTitle('');
        setMemText('');
        setMemMedia(null);
        setMemVoiceUri(null);
        playTone('collect');
        showToast('Memory placed on map!');
      } else {
        setMemModalError('Server did not confirm memory creation.');
      }
    } catch (e: any) {
      setMemModalError(e?.message || 'Unable to drop memory. Check connection and try again.');
    } finally {
      setMemSubmitting(false);
    }
  }

  async function dropClosetItem(item: ClosetItem) {
    if (dropBusy) return;
    setClosetError('');
    setDropBusy(true);
    try {
      const res: any = await api('/api/map/drops', {
        method: 'POST',
        body: JSON.stringify({
          catalogId: item.id,
          lat: selectedVenue?.lat ?? activeCoords.lat,
          lng: selectedVenue?.lng ?? activeCoords.lng,
          venueId: selectedVenue?.id,
          venueName: selectedVenue?.name,
          note: dropNote.trim() || `Someone hid a ${item.name} here`,
          visibility: dropVisibility,
          expiresInMinutes: 60,
        }),
      });
      if (res?.drop) {
        setDrops((prev) => [res.drop, ...prev]);
        if (typeof res.points === 'number') onUserUpdated({ ...user, points: res.points });
        setClosetModalOpen(false);
        setDropNote('');
        playTone('collect');
        showToast(`${item.emoji} ${item.name} dropped on map!`);
      }
    } catch (e: any) {
      setClosetError(e?.message || 'Could not drop item');
    } finally {
      setDropBusy(false);
    }
  }

  async function recordVenueVisit(v: Venue) {
    if (!Number.isFinite(v.lat) || !Number.isFinite(v.lng)) return;
    try {
      const res: any = await api('/api/map/visits', {
        method: 'POST',
        body: JSON.stringify({
          venueId: v.id,
          venueName: v.name,
          category: v.category,
          lat: v.lat,
          lng: v.lng,
        }),
      });
      if (Array.isArray(res?.visits)) setVisits(res.visits);
    } catch {
      // ignore background visit logging
    }
  }

  async function clearHistory(kind: 'footsteps' | 'visits') {
    try {
      await api(`/api/map/${kind}`, { method: 'DELETE' });
      if (kind === 'footsteps') {
        setFootsteps([]);
        setExploredPercent(0);
      } else {
        setVisits([]);
      }
      showToast(`Cleared ${kind} history`);
    } catch (e: any) {
      setError(e?.message || `Could not clear ${kind}`);
    }
  }

  async function reactToItem(kind: 'memory' | 'drop', id: string, reaction: 'love' | 'warm' | 'keep') {
    try {
      const endpoint = kind === 'memory' ? `/api/map/memories/${id}/react` : `/api/map/drops/${id}/react`;
      const res: any = await api(endpoint, { method: 'POST', body: JSON.stringify({ reaction }) });
      if (kind === 'memory' && res?.memory) {
        setMemories((prev) => prev.map((m) => (m.id === id ? res.memory : m)));
        setSelectedMemory(res.memory);
      } else if (kind === 'drop' && res?.drop) {
        setDrops((prev) => prev.map((d) => (d.id === id ? res.drop : d)));
        setSelectedDrop(res.drop);
      }
      playTone('click');
    } catch (e: any) {
      setError(e?.message || 'Reaction failed');
    }
  }

  async function sendReply(kind: 'memory' | 'drop', id: string) {
    if (!replyText.trim() || replyBusy) return;
    setReplyBusy(true);
    try {
      const endpoint = kind === 'memory' ? `/api/map/memories/${id}/reply` : `/api/map/drops/${id}/reply`;
      const res: any = await api(endpoint, {
        method: 'POST',
        body: JSON.stringify({ text: replyText.trim() }),
      });
      setReplyText('');
      if (kind === 'memory' && res?.memory) {
        setMemories((prev) => prev.map((m) => (m.id === id ? res.memory : m)));
        setSelectedMemory(res.memory);
      } else if (kind === 'drop' && res?.drop) {
        setDrops((prev) => prev.map((d) => (d.id === id ? res.drop : d)));
        setSelectedDrop(res.drop);
      }
    } catch (e: any) {
      setError(e?.message || 'Could not post reply');
    } finally {
      setReplyBusy(false);
    }
  }

  function focusFriendOnMap(f: any) {
    setSelectedFriendId(f.userId);
    setFriendPreview(f);
    if (f.locationShared && Number.isFinite(f.lat) && Number.isFinite(f.lng)) {
      setMapCenter({ lat: Number(f.lat), lng: Number(f.lng) });
      setMapZoom((z) => Math.max(z, 13));
    } else {
      showToast(`${f.name} is in Ghost Mode (${f.online ? 'Online' : formatAgo(f.lastSeenAt)})`);
    }
  }

  function openFriendActions(f: any) {
    Alert.alert(`${f.name}, ${f.age}`, f.locationShared ? 'Live location shared' : `Ghost Mode · ${formatAgo(f.lastSeenAt)}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Focus on Map', onPress: () => focusFriendOnMap(f) },
      ...(onMessagePartner
        ? [{ text: 'Message', onPress: () => onMessagePartner(f.userId, f.name) }]
        : []),
      ...(f.locationShared && f.lat != null && f.lng != null
        ? [
            {
              text: 'Directions',
              onPress: () =>
                void Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${f.lat},${f.lng}`),
            },
          ]
        : []),
    ]);
  }

  // PanResponder for map pan
  const mapPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 7 || Math.abs(g.dy) > 7,
      onPanResponderRelease: (_e, g) => {
        const px = geoToWorldPixel(mapCenterRef.current.lat, mapCenterRef.current.lng, mapZoomRef.current);
        const next = worldPixelToGeo(px.x - g.dx, px.y - g.dy, mapZoomRef.current);
        setMapCenter(next);
      },
    })
  ).current;

  const mapCenterPixel = geoToWorldPixel(mapCenter.lat, mapCenter.lng, mapZoom);
  const centerTileX = Math.floor(mapCenterPixel.x / MAP_TILE_SIZE);
  const centerTileY = Math.floor(mapCenterPixel.y / MAP_TILE_SIZE);
  const mapOriginX = mapWidth / 2 - mapCenterPixel.x;
  const mapOriginY = mapHeight / 2 - mapCenterPixel.y;

  const tileImages = [];
  for (let dx = -1; dx <= 2; dx += 1) {
    for (let dy = -2; dy <= 2; dy += 1) {
      const tileX = (((centerTileX + dx) % 2 ** mapZoom) + 2 ** mapZoom) % 2 ** mapZoom;
      const tileY = centerTileY + dy;
      if (tileY < 0 || tileY >= 2 ** mapZoom) continue;
      tileImages.push(
        <MapTileImage
          key={`${mapZoom}-${tileX}-${tileY}-${mapTheme}`}
          zoom={mapZoom}
          tileX={tileX}
          tileY={tileY}
          theme={mapTheme}
          left={mapOriginX + (centerTileX + dx) * MAP_TILE_SIZE}
          top={mapOriginY + (centerTileY + dy) * MAP_TILE_SIZE}
          size={MAP_TILE_SIZE}
          retryNonce={tileRetryNonce}
          onLoaded={(key) => {
            loadedTileKeysRef.current.add(key);
            setMapTileError(false);
          }}
          onAllFailed={(key) => {
            loadedTileKeysRef.current.delete(key);
            if (loadedTileKeysRef.current.size === 0) setMapTileError(true);
          }}
        />
      );
    }
  }

  // Geographical Friend Clustering so close friends cluster at low zoom & expand when zooming in
  const clusteredFriends = useMemo(() => {
    const visible = friends.filter((f) => f.locationShared && Number.isFinite(f.lat) && Number.isFinite(f.lng));
    const clusters: Array<{ lead: any; members: any[]; x: number; y: number }> = [];
    for (const f of visible) {
      const p = geoToWorldPixel(Number(f.lat), Number(f.lng), mapZoom);
      const x = mapWidth / 2 + p.x - mapCenterPixel.x;
      const y = mapHeight / 2 + p.y - mapCenterPixel.y;
      if (x < -20 || x > mapWidth + 20 || y < 60 || y > mapHeight - 60) continue;
      const existing = clusters.find((c) => Math.hypot(c.x - x, c.y - y) < 46);
      if (existing) existing.members.push(f);
      else clusters.push({ lead: f, members: [f], x, y });
    }
    return clusters;
  }, [friends, mapZoom, mapWidth, mapHeight, mapCenterPixel.x, mapCenterPixel.y]);

  const dynamicLocationHeader =
    mapZoom <= 5
      ? placeContext.country || 'World'
      : mapZoom <= 8
      ? placeContext.region || placeContext.city || 'Region'
      : placeContext.city || placeContext.region || 'Nearby';

  const filteredFriendsSearch = friends.filter((f) =>
    String(f.name || '').toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  const activeDetailItem = selectedMemory
    ? { type: 'memory' as const, item: selectedMemory }
    : selectedDrop
    ? { type: 'drop' as const, item: selectedDrop }
    : null;

  const activeCoordsPixel = geoToWorldPixel(activeCoords.lat, activeCoords.lng, mapZoom);
  const metersPerPixel =
    (156543.03392 * Math.cos((activeCoords.lat * Math.PI) / 180)) / 2 ** mapZoom;
  const radiusPx = Math.max(48, Math.min(mapWidth * 0.9, (radiusKm * 1000) / Math.max(0.5, metersPerPixel)));

  const sortedVenuesWithDistance = useMemo(
    () =>
      [...venues]
        .map((v) => ({
          ...v,
          calcDist:
            v.lat != null && v.lng != null
              ? haversineKm(activeCoords.lat, activeCoords.lng, v.lat, v.lng)
              : v.distanceKm ?? 0.5,
        }))
        .sort((a, b) => a.calcDist - b.calcDist),
    [venues, activeCoords.lat, activeCoords.lng]
  );

  const featuredVenue = selectedVenue || sortedVenuesWithDistance[0] || null;
  const featuredDrop = useMemo(() => {
    if (!featuredVenue) return drops[0] || null;
    return (
      drops.find((d) => d.venueId === featuredVenue.id || d.venueName === featuredVenue.name) ||
      drops[0] ||
      null
    );
  }, [drops, featuredVenue]);

  const showMemoriesPins =
    (mapExperience === 'pookiematch' && (pmTab === 'memories' || pmTab === 'video_drop')) ||
    (mapExperience === 'snap' && snapTab === 'memories');
  const showDropsPins = mapExperience === 'pookiematch' && pmTab === 'video_drop';
  const showVenuePins =
    (mapExperience === 'pookiematch' && pmTab === 'video_drop') ||
    (mapExperience === 'snap' && snapTab === 'top_visited');
  const showFootstepsDots = mapExperience === 'snap' && snapTab === 'footsteps';

  return (
    <View style={[s.root, mapExperience === 'pookiematch' && { backgroundColor: '#f5f2f9' }]}>
      {/* Interactive Full-Bleed Map Stage (Bright Esri/OSM in PookieMatch Map, Dark Slate + Labels in Snap Map) */}
      <View
        {...mapPanResponder.panHandlers}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          if (width > 100 && height > 100) setStageSize({ width, height });
        }}
        style={[
          s.mapStage,
          { flex: 1, backgroundColor: mapExperience === 'snap' ? '#141923' : '#ebe8df' },
        ]}
      >
        {tileImages}

        {/* PookieMatch Map Purple Radius Ring */}
        {mapExperience === 'pookiematch' &&
          (() => {
            const cx = mapWidth / 2 + activeCoordsPixel.x - mapCenterPixel.x;
            const cy = mapHeight / 2 + activeCoordsPixel.y - mapCenterPixel.y;
            return (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: cx - radiusPx,
                  top: cy - radiusPx,
                  width: radiusPx * 2,
                  height: radiusPx * 2,
                  borderRadius: radiusPx,
                  backgroundColor: 'rgba(139, 92, 246, 0.14)',
                  borderWidth: 2.5,
                  borderColor: 'rgba(124, 58, 237, 0.55)',
                  zIndex: 5,
                }}
              />
            );
          })()}

        {/* Footsteps Breadcrumbs Overlay (Snap Map -> Footsteps) */}
        {showFootstepsDots &&
          footsteps.map((step) => {
            const p = geoToWorldPixel(step.lat, step.lng, mapZoom);
            const x = mapWidth / 2 + p.x - mapCenterPixel.x;
            const y = mapHeight / 2 + p.y - mapCenterPixel.y;
            if (x < 0 || x > mapWidth || y < 90 || y > mapHeight - 60) return null;
            return <View key={step.id} style={[s.footstepDot, { left: x - 6, top: y - 6 }]} />;
          })}

        {/* Memory Cards Clustered on Map */}
        {showMemoriesPins &&
          memories.map((m) => {
            const p = geoToWorldPixel(m.lat, m.lng, mapZoom);
            const x = mapWidth / 2 + p.x - mapCenterPixel.x;
            const y = mapHeight / 2 + p.y - mapCenterPixel.y;
            if (x < 10 || x > mapWidth - 48 || y < 100 || y > mapHeight - 60) return null;
            return (
              <Pressable
                key={m.id}
                onPress={() => setSelectedMemory(m)}
                style={[
                  s.memoryPinCard,
                  mapExperience === 'pookiematch' && {
                    borderColor: PM_PRIMARY,
                    backgroundColor: '#fff',
                  },
                  { left: x - 21, top: y - 27 },
                ]}
              >
                {m.mediaDataUrl?.startsWith('data:image/') ? (
                  <Image source={{ uri: m.mediaDataUrl }} style={s.memoryPinThumb} />
                ) : (
                  <Text style={{ fontSize: 18 }}>
                    {m.kind === '3d_gift' ? '🎁' : m.kind === 'voice' ? '🎙️' : m.kind === 'video' ? '🎬' : '💌'}
                  </Text>
                )}
                <View
                  style={[
                    s.memoryCountBadge,
                    mapExperience === 'pookiematch' && { backgroundColor: PM_PRIMARY },
                  ]}
                >
                  <Text style={s.memoryCountText}>{m.replies?.length || 1}</Text>
                </View>
              </Pressable>
            );
          })}

        {/* Drop Markers on Map */}
        {showDropsPins &&
          drops.map((d) => {
            const p = geoToWorldPixel(d.lat, d.lng, mapZoom);
            const x = mapWidth / 2 + p.x - mapCenterPixel.x;
            const y = mapHeight / 2 + p.y - mapCenterPixel.y;
            if (x < 10 || x > mapWidth - 44 || y < 100 || y > mapHeight - 60) return null;
            return (
              <Pressable
                key={d.id}
                onPress={() => setSelectedDrop(d)}
                style={[
                  s.dropPin,
                  mapExperience === 'pookiematch' && {
                    backgroundColor: '#fff',
                    borderColor: PM_PRIMARY,
                    borderWidth: 2.5,
                  },
                  { left: x - 20, top: y - 20 },
                ]}
              >
                <Text style={{ fontSize: 18 }}>{d.emoji || '⌚'}</Text>
              </Pressable>
            );
          })}

        {/* Clickable Venue Markers */}
        {showVenuePins &&
          sortedVenuesWithDistance.slice(0, 14).map((v) => {
            if (!Number.isFinite(v.lat) || !Number.isFinite(v.lng)) return null;
            const p = geoToWorldPixel(v.lat!, v.lng!, mapZoom);
            const x = mapWidth / 2 + p.x - mapCenterPixel.x;
            const y = mapHeight / 2 + p.y - mapCenterPixel.y;
            if (x < 12 || x > mapWidth - 60 || y < 100 || y > mapHeight - 60) return null;
            const isSel = selectedVenue?.id === v.id;
            return (
              <Pressable
                key={v.id}
                onPress={() => {
                  setSelectedVenue(v);
                  void recordVenueVisit(v);
                  if (mapExperience === 'snap') setActive3DVenue(v);
                }}
                style={[
                  s.venueTag,
                  mapExperience === 'pookiematch' && {
                    backgroundColor: isSel ? PM_INDIGO : '#fff',
                    borderColor: isSel ? SNAP_YELLOW : '#e4e4e7',
                    elevation: 4,
                  },
                  { left: x - 44, top: y - 14 },
                ]}
              >
                <Text
                  style={[
                    s.venueTagText,
                    mapExperience === 'pookiematch' && { color: isSel ? '#fff' : '#18181b' },
                  ]}
                  numberOfLines={1}
                >
                  📍 {v.name}
                </Text>
              </Pressable>
            );
          })}

        {/* Own Live Location Marker */}
        {(ownLocationShared || mapExperience === 'pookiematch') &&
          Number.isFinite(activeCoords.lat) &&
          Number.isFinite(activeCoords.lng) &&
          (() => {
            const p = geoToWorldPixel(Number(activeCoords.lat), Number(activeCoords.lng), mapZoom);
            const x = mapWidth / 2 + p.x - mapCenterPixel.x;
            const y = mapHeight / 2 + p.y - mapCenterPixel.y;
            if (x < -20 || x > mapWidth + 20 || y < 80 || y > mapHeight - 40) return null;
            return (
              <Pressable
                onPress={() => setPrivacyModalOpen(true)}
                style={[s.avatarAnchor, { left: x - 26, top: y - 56 }]}
              >
                <AvatarBadge2D config={user?.avatarConfig} photo={user?.photos?.[0]} variant="full" size={44} />
                <View style={s.meNowBadge}>
                  <Text style={s.meNowText}>{ownLocationShared ? 'Me' : 'You'}</Text>
                  {ownLocationShared && <Text style={s.meNowGreen}> now</Text>}
                </View>
              </Pressable>
            );
          })()}

        {/* Friend Geographical Clustered Avatars (shown in Snap Map & PookieMatch People tab) */}
        {(mapExperience === 'snap' || pmTab === 'people') &&
          clusteredFriends.map((cluster) => {
            const isSelected = cluster.members.some((m) => m.userId === selectedFriendId);
            return (
              <Pressable
                key={cluster.lead.userId}
                onPress={() => {
                  if (cluster.members.length > 1 && mapZoom < 16) {
                    setMapCenter({ lat: Number(cluster.lead.lat), lng: Number(cluster.lead.lng) });
                    setMapZoom((z) => Math.min(18, z + 2));
                  } else {
                    focusFriendOnMap(cluster.lead);
                  }
                }}
                onLongPress={() => openFriendActions(cluster.lead)}
                style={[
                  s.avatarAnchor,
                  isSelected && { transform: [{ scale: 1.12 }] },
                  { left: cluster.x - 26, top: cluster.y - 58 },
                ]}
              >
                <AvatarBadge2D config={cluster.lead.avatarConfig} photo={cluster.lead.photo} variant="full" size={46} />
                <View style={[s.friendPinLabel, isSelected && { backgroundColor: SNAP_YELLOW }]}>
                  <Text style={[s.friendPinText, isSelected && { color: '#000' }]} numberOfLines={1}>
                    {cluster.members.length > 1
                      ? `${cluster.lead.name} & +${cluster.members.length - 1}`
                      : `${cluster.lead.name} · ${formatAgo(cluster.lead.locationUpdatedAt)}`}
                  </Text>
                </View>
              </Pressable>
            );
          })}

        {/* SAFE-AREA TOP HUD (Status bar overlap completely fixed) */}
        <View style={[s.topHud, { paddingTop: Math.max(insets.top + 8, 40) }]}>
          {/* Dual Map Switcher Row + Location Pill */}
          <View style={s.topHeaderRow}>
            <Pressable onPress={onOpenAvatarStudio} style={s.topAvatarBtn} accessibilityLabel="My 3D Avatar">
              <AvatarBadge2D config={user?.avatarConfig} photo={user?.photos?.[0]} size={36} />
            </Pressable>

            <View
              style={[
                s.modeSwitcher,
                mapExperience === 'pookiematch'
                  ? { backgroundColor: 'rgba(255,255,255,0.95)', borderColor: '#e4e4e7' }
                  : { backgroundColor: 'rgba(24,24,27,0.92)', borderColor: 'rgba(255,255,255,0.16)' },
              ]}
            >
              <Pressable
                onPress={() => {
                  playTone('click');
                  setMapExperience('pookiematch');
                }}
                style={[
                  s.modeBtn,
                  mapExperience === 'pookiematch' && { backgroundColor: PM_PRIMARY },
                ]}
              >
                <Text
                  style={[
                    s.modeBtnText,
                    { color: mapExperience === 'pookiematch' ? '#fff' : '#a1a1aa' },
                  ]}
                >
                  PookieMatch
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  playTone('click');
                  setMapExperience('snap');
                }}
                style={[
                  s.modeBtn,
                  mapExperience === 'snap' && { backgroundColor: SNAP_YELLOW },
                ]}
              >
                <Text
                  style={[
                    s.modeBtnText,
                    { color: mapExperience === 'snap' ? '#000' : mapExperience === 'pookiematch' ? '#18181b' : '#fff' },
                  ]}
                >
                  Snap Map
                </Text>
              </Pressable>
            </View>

            <View style={{ alignItems: 'flex-end' }}>
              <View
                style={[
                  s.cityBadgePill,
                  mapExperience === 'pookiematch'
                    ? { backgroundColor: 'rgba(255,255,255,0.95)' }
                    : { backgroundColor: 'rgba(24,24,27,0.9)' },
                ]}
              >
                <Ionicons
                  name={placeContext.isDay === false ? 'moon' : 'sunny'}
                  size={12}
                  color={mapExperience === 'pookiematch' ? '#f59e0b' : SNAP_YELLOW}
                />
                <Text
                  style={{
                    color: mapExperience === 'pookiematch' ? '#18181b' : '#fff',
                    fontSize: 11,
                    fontWeight: '800',
                    maxWidth: 96,
                  }}
                  numberOfLines={1}
                >
                  {dynamicLocationHeader}
                  {placeContext.tempC != null ? ` · ${placeContext.tempC}°` : ''}
                </Text>
              </View>
            </View>
          </View>

          {/* POOKIEMATCH MAP TOP TABS & FILTER STRIP (VIDEO 2) */}
          {mapExperience === 'pookiematch' ? (
            <>
              <View style={s.pmSegmentContainer}>
                {(
                  [
                    { id: 'video_drop', label: 'Video Drop', icon: 'map-outline' },
                    { id: 'memories', label: 'Memories', icon: 'mail-outline' },
                    { id: 'people', label: 'People', icon: 'people-outline' },
                  ] as const
                ).map((t) => {
                  const active = pmTab === t.id;
                  return (
                    <Pressable
                      key={t.id}
                      onPress={() => {
                        playTone('click');
                        setPmTab(t.id);
                      }}
                      style={[s.pmSegmentTab, active && s.pmSegmentTabActive]}
                    >
                      <Ionicons name={t.icon} size={15} color="#18181b" />
                      <Text style={[s.pmSegmentText, active && { fontWeight: '900' }]}>{t.label}</Text>
                    </Pressable>
                  );
                })}
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.pillStrip}>
                <Pressable
                  onPress={() => {
                    setClosetError('');
                    setClosetModalOpen(true);
                  }}
                  style={s.pmSparkleBtn}
                  accessibilityLabel="Open Item Closet"
                >
                  <Ionicons name="sparkles" size={16} color="#18181b" />
                </Pressable>
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'us_two', label: 'Us two' },
                    { id: 'matches', label: 'Matches' },
                    { id: 'mine', label: 'Mine' },
                  ] as const
                ).map((f) => {
                  const active = filter === f.id;
                  return (
                    <Pressable
                      key={f.id}
                      onPress={() => setFilter(f.id)}
                      style={[s.lightFilterPill, active && s.lightFilterPillActive]}
                    >
                      <Text style={s.lightFilterText}>{f.label}</Text>
                    </Pressable>
                  );
                })}
                <Pressable
                  onPress={() => {
                    setClosetError('');
                    setClosetModalOpen(true);
                  }}
                  style={s.pmPointsPill}
                >
                  <View style={s.pmPointsHeart}>
                    <Ionicons name="heart" size={12} color="#18181b" />
                  </View>
                  <Text style={{ fontWeight: '900', fontSize: 13, color: '#18181b' }}>
                    {user?.points ?? 0}
                  </Text>
                </Pressable>
              </ScrollView>
            </>
          ) : (
            /* SNAP MAP TOP PILLS (VIDEO 3) */
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.pillStrip}>
              {(
                [
                  { id: 'memories', label: 'Memories', icon: 'images-outline' },
                  { id: 'top_visited', label: 'Top visited', icon: 'trophy-outline' },
                  { id: 'footsteps', label: 'Footsteps', icon: 'footsteps-outline' },
                ] as const
              ).map((t) => {
                const active = snapTab === t.id;
                return (
                  <Pressable
                    key={t.id}
                    onPress={() => {
                      playTone('click');
                      setSnapTab(t.id);
                    }}
                    style={[s.darkPill, active && s.darkPillActive]}
                  >
                    <Ionicons name={t.icon} size={13} color={active ? '#000' : '#fff'} />
                    <Text style={[s.darkPillText, active && { color: '#000', fontWeight: '900' }]}>
                      {t.label}
                    </Text>
                  </Pressable>
                );
              })}
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'us_two', label: 'Us two' },
                  { id: 'matches', label: 'Matches' },
                  { id: 'mine', label: 'Mine' },
                ] as const
              ).map((f) => {
                const active = filter === f.id;
                return (
                  <Pressable
                    key={f.id}
                    onPress={() => setFilter(f.id)}
                    style={[s.darkPill, active && { borderColor: SNAP_YELLOW, borderWidth: 1.5 }]}
                  >
                    <Text style={[s.darkPillText, active && { color: SNAP_YELLOW }]}>{f.label}</Text>
                  </Pressable>
                );
              })}
              <Pressable onPress={() => setClosetModalOpen(true)} style={s.darkPill}>
                <Text style={{ color: SNAP_YELLOW, fontSize: 12, fontWeight: '900' }}>
                  🪙 {user?.points ?? 0}
                </Text>
              </Pressable>
            </ScrollView>
          )}
        </View>

        {/* Left-Bottom Explored Badge (Snap Map Footsteps) */}
        {mapExperience === 'snap' && (
          <View style={s.leftFloatingCol}>
            <Pressable onPress={() => setSnapTab('footsteps')} style={s.exploredBadge}>
              <Ionicons name="footsteps" size={12} color="#fff" />
              <Text style={s.exploredText}>{exploredPercent}% explored</Text>
            </Pressable>
          </View>
        )}

        {/* Right-Side Floating Controls */}
        <View style={[s.rightControls, mapExperience === 'pookiematch' && { bottom: 16 }]}>
          <Pressable
            onPress={() => setSearchModalOpen(true)}
            style={mapExperience === 'pookiematch' ? s.lightCircleBtn : s.rightCircleBtn}
            accessibilityLabel="Search"
          >
            <Ionicons name="search" size={18} color={mapExperience === 'pookiematch' ? '#18181b' : '#fff'} />
          </Pressable>
          <Pressable
            onPress={() => setPrivacyModalOpen(true)}
            style={[
              mapExperience === 'pookiematch' ? s.lightCircleBtn : s.rightCircleBtn,
              !ownLocationShared && { borderColor: '#38bdf8', borderWidth: 1.5 },
            ]}
            accessibilityLabel="Ghost Mode and Privacy"
          >
            <Ionicons
              name={ownLocationShared ? 'eye' : 'eye-off'}
              size={18}
              color={ownLocationShared ? (mapExperience === 'pookiematch' ? PM_PRIMARY : SNAP_YELLOW) : '#38bdf8'}
            />
          </Pressable>
          <Pressable
            onPress={() => setMapZoom((z) => Math.min(18, z + 1))}
            style={mapExperience === 'pookiematch' ? s.lightCircleBtn : s.rightCircleBtn}
            accessibilityLabel="Zoom in"
          >
            <Text style={[s.rightZoomText, mapExperience === 'pookiematch' && { color: '#18181b' }]}>+</Text>
          </Pressable>
          <Pressable
            onPress={() => setMapZoom((z) => Math.max(2, z - 1))}
            style={mapExperience === 'pookiematch' ? s.lightCircleBtn : s.rightCircleBtn}
            accessibilityLabel="Zoom out"
          >
            <Text style={[s.rightZoomText, mapExperience === 'pookiematch' && { color: '#18181b' }]}>−</Text>
          </Pressable>
          {mapExperience === 'snap' && (
            <Pressable
              onPress={() => {
                setMapZoom(13);
                setMapCenter(activeCoords);
                showToast('Compass reset');
              }}
              style={s.rightCircleBtn}
              accessibilityLabel="Reset orientation"
            >
              <Ionicons name="compass-outline" size={19} color="#fff" />
            </Pressable>
          )}
          <Pressable
            onPress={recenterToUser}
            style={[
              mapExperience === 'pookiematch' ? s.lightCircleBtn : s.rightCircleBtn,
              mapExperience === 'snap' && { backgroundColor: SNAP_YELLOW },
            ]}
            accessibilityLabel="Current location"
          >
            {locationBusy ? (
              <ActivityIndicator size="small" color="#000" />
            ) : (
              <Ionicons name="navigate" size={18} color={mapExperience === 'pookiematch' ? '#18181b' : '#000'} />
            )}
          </Pressable>
        </View>

        {/* Bottom Horizontally Scrollable Friends Carousel (Snap Map VIDEO 3) */}
        {mapExperience === 'snap' && (
          <View style={s.carouselContainer}>
            <Pressable onPress={() => setSearchModalOpen(true)} style={s.carouselSearchBtn}>
              <Ionicons name="people" size={17} color="#fff" />
            </Pressable>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.carouselList}>
              {friends.map((f) => {
                const isSelected = selectedFriendId === f.userId;
                return (
                  <Pressable
                    key={f.userId}
                    onPress={() => focusFriendOnMap(f)}
                    onLongPress={() => openFriendActions(f)}
                    style={s.carouselItem}
                  >
                    <View style={[isSelected && s.carouselSelectedRing]}>
                      <AvatarBadge2D
                        config={f.avatarConfig}
                        photo={f.photo}
                        size={46}
                        online={Boolean(f.online)}
                      />
                    </View>
                    <Text style={s.carouselName} numberOfLines={1}>
                      {f.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        )}
      </View>

      {mapTileError && (
        <View style={s.tileErrorBar}>
          <Text style={{ color: SNAP_YELLOW, fontSize: 12, fontWeight: '700' }}>
            Map tiles loading slowly
          </Text>
          <Pressable
            onPress={() => {
              loadedTileKeysRef.current.clear();
              setMapTileError(false);
              setTileRetryNonce((n) => n + 1);
            }}
          >
            <Text style={{ color: '#fff', fontWeight: '900', fontSize: 12 }}>Retry</Text>
          </Pressable>
        </View>
      )}

      {!!toast && (
        <View style={s.toastBar}>
          <Text style={s.toastText}>{toast}</Text>
        </View>
      )}
      {!!error && <Text style={s.errorText}>{error}</Text>}

      {/* CONTEXTUAL BOTTOM SHEET — POOKIEMATCH MAP (VIDEO 2) vs SNAP MAP (VIDEO 3) */}
      {mapExperience === 'pookiematch' ? (
        <View style={s.pmBottomSheet}>
          {pmTab === 'memories' && (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={s.pmIconTile}>
                  <Ionicons name="mail-outline" size={20} color="#18181b" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.pmSheetTitle}>
                    {memories.length === 0
                      ? '0 memories around you'
                      : `${memories.length} memor${memories.length === 1 ? 'y' : 'ies'} around you`}
                  </Text>
                  <Text style={s.pmSheetSub}>
                    Leave something here for a match. They find it when they walk by.
                  </Text>
                </View>
                {memories.length > 0 && (
                  <Pressable onPress={() => setMemoriesListOpen(true)} style={s.pmListBtn}>
                    <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#18181b' }}>See as a list</Text>
                  </Pressable>
                )}
              </View>

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Text style={{ color: '#52525b', fontSize: 12, fontWeight: '700', marginRight: 2 }}>
                  Nearby within:
                </Text>
                {[1, 2, 4, 8].map((km) => (
                  <Pressable
                    key={km}
                    onPress={() => setRadiusKm(km)}
                    style={[s.pmRadiusChip, radiusKm === km && s.pmRadiusChipActive]}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '800', color: '#18181b' }}>{km} km</Text>
                  </Pressable>
                ))}
                <Pressable onPress={() => setMemoriesListOpen(true)} style={{ marginLeft: 'auto' }}>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: PM_INDIGO }}>See list →</Text>
                </Pressable>
              </View>

              <Pressable
                onPress={() => {
                  setMemModalError('');
                  setLeaveModalOpen(true);
                }}
                style={s.pmPrimaryYellowBtn}
              >
                <Ionicons name="add" size={18} color="#18181b" />
                <Text style={s.pmPrimaryYellowText}>Leave a memory</Text>
              </Pressable>
            </>
          )}

          {pmTab === 'video_drop' && (
            <>
              <View style={s.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={s.pmSheetTitle}>
                    {featuredVenue ? featuredVenue.name : 'Nearby Public Venues'}
                  </Text>
                  <Text style={s.pmSheetSub} numberOfLines={1}>
                    {featuredVenue
                      ? `${formatDistanceLabel(featuredVenue.calcDist)} away · ${
                          featuredVenue.category || 'Public hangout'
                        }`
                      : 'Tap a venue pin or drop an item anywhere nearby'}
                  </Text>
                </View>
                <Pressable onPress={() => setPlacePickerOpen(true)} style={s.pmSecondaryDarkBtn}>
                  <Ionicons name="add" size={15} color="#fff" />
                  <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>Drop</Text>
                </Pressable>
              </View>

              {featuredVenue && (
                <View style={s.indigoVenueCard}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: '#fff', fontSize: 13.5, fontWeight: '900' }}>
                      {featuredDrop
                        ? `${featuredDrop.emoji || '⌚'} Someone hid ${featuredDrop.itemName} here`
                        : `3D Treasure Room at ${featuredVenue.name}`}
                    </Text>
                    <Text style={{ color: 'rgba(255,255,255,0.8)', fontSize: 11.5, marginTop: 2 }}>
                      {featuredDrop?.note || 'Step inside the interactive 3D venue room to explore & collect.'}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => setActive3DVenue(featuredVenue)}
                    style={s.magentaHuntBtn}
                  >
                    <Ionicons name="search" size={14} color="#fff" />
                    <Text style={{ color: '#fff', fontSize: 12, fontWeight: '900' }}>Go inside &amp; hunt</Text>
                  </Pressable>
                </View>
              )}

              <View style={s.rowGap}>
                <Pressable
                  onPress={() => setPlacePickerOpen(true)}
                  style={[s.pmPrimaryYellowBtn, { flex: 1, paddingVertical: 11 }]}
                >
                  <Ionicons name="location-outline" size={16} color="#18181b" />
                  <Text style={s.pmPrimaryYellowText}>Where? Pick Venue</Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setMemKind('video');
                    setMemModalError('');
                    setLeaveModalOpen(true);
                    void pickMemoryMedia('video', false);
                  }}
                  style={s.pmVideoDropBtn}
                >
                  <Ionicons name="videocam" size={16} color="#fff" />
                  <Text style={{ color: '#fff', fontSize: 12.5, fontWeight: '800' }}>Video Drop</Text>
                </Pressable>
              </View>
            </>
          )}

          {pmTab === 'people' && (
            <>
              <View style={s.rowBetween}>
                <Text style={s.pmSheetTitle}>People Nearby ({friends.length})</Text>
                <Pressable onPress={() => setPrivacyModalOpen(true)} style={s.pmListBtn}>
                  <Text style={{ fontSize: 11.5, fontWeight: '800', color: '#18181b' }}>
                    {ownLocationShared ? 'Live On' : 'Ghost Mode'}
                  </Text>
                </Pressable>
              </View>
              {friends.length === 0 ? (
                <Text style={s.pmSheetSub}>
                  No matches sharing nearby yet. Enable Live Location or swipe in Discover to connect!
                </Text>
              ) : (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                  {friends.map((f) => (
                    <Pressable
                      key={f.userId}
                      onPress={() => focusFriendOnMap(f)}
                      style={s.pmPersonCard}
                    >
                      <AvatarBadge2D config={f.avatarConfig} photo={f.photo} size={42} online={Boolean(f.online)} />
                      <View style={{ maxWidth: 115 }}>
                        <Text style={{ fontWeight: '800', fontSize: 12.5, color: '#18181b' }} numberOfLines={1}>
                          {f.name}, {f.age}
                        </Text>
                        <Text style={{ fontSize: 11, color: '#52525b' }} numberOfLines={1}>
                          {f.locationShared && f.lat != null
                            ? `${formatDistanceLabel(haversineKm(activeCoords.lat, activeCoords.lng, f.lat, f.lng))} away`
                            : f.online
                            ? 'Online · Hidden'
                            : `Seen ${formatAgo(f.lastSeenAt)}`}
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                </ScrollView>
              )}
            </>
          )}
        </View>
      ) : (
        /* Bottom Dark Snap Drawer: Ghost Mode + Action + Outfit */
        <View style={s.bottomDrawer}>
          <View style={s.drawerHeader}>
            <Pressable onPress={() => setPrivacyModalOpen(true)} style={s.ghostQuickPill}>
              <Ionicons name={ownLocationShared ? 'radio' : 'eye-off'} size={15} color={ownLocationShared ? '#22c55e' : '#38bdf8'} />
              <Text style={s.ghostQuickText}>
                {ownLocationShared ? 'Live On' : 'Ghost Mode'}
              </Text>
            </Pressable>

            {snapTab === 'memories' && (
              <Pressable
                onPress={() => {
                  setMemModalError('');
                  setLeaveModalOpen(true);
                }}
                style={s.yellowActionBtn}
              >
                <Ionicons name="add" size={16} color="#000" />
                <Text style={s.yellowActionText}>Leave a memory ({memories.length})</Text>
              </Pressable>
            )}

            {snapTab === 'footsteps' && (
              <Pressable onPress={() => setSheetExpanded((e) => !e)} style={s.yellowActionBtn}>
                <Ionicons name="footsteps" size={15} color="#000" />
                <Text style={s.yellowActionText}>Footsteps ({footsteps.length})</Text>
              </Pressable>
            )}

            {snapTab === 'top_visited' && (
              <Pressable onPress={() => setSheetExpanded((e) => !e)} style={s.yellowActionBtn}>
                <Ionicons name="trophy" size={15} color="#000" />
                <Text style={s.yellowActionText}>Top Visited ({visits.length})</Text>
              </Pressable>
            )}

            {onOpenAvatarStudio && (
              <Pressable onPress={onOpenAvatarStudio} style={s.outfitBtn}>
                <Ionicons name="shirt-outline" size={14} color="#fff" />
                <Text style={s.outfitBtnText}>Outfit</Text>
              </Pressable>
            )}
          </View>

          {sheetExpanded && (
            <View style={s.expandedPanel}>
              {snapTab === 'footsteps' && (
                <>
                  <View style={s.rowBetween}>
                    <Text style={s.panelTitle}>Footsteps History · {exploredPercent}% explored</Text>
                    <Pressable onPress={() => void clearHistory('footsteps')}>
                      <Text style={{ color: '#f87171', fontSize: 12, fontWeight: '700' }}>Clear History</Text>
                    </Pressable>
                  </View>
                  <View style={s.rowGap}>
                    {(['today', 'week', 'all'] as const).map((r) => (
                      <Pressable
                        key={r}
                        onPress={() => setFootstepsRange(r)}
                        style={[s.miniChip, footstepsRange === r && { backgroundColor: SNAP_YELLOW }]}
                      >
                        <Text style={[s.miniChipText, footstepsRange === r && { color: '#000' }]}>
                          {r === 'today' ? 'Today' : r === 'week' ? '7 Days' : 'All'}
                        </Text>
                      </Pressable>
                    ))}
                    <Pressable
                      onPress={() => void updatePrivacyPrefs({ footstepsEnabled: !footstepsEnabled })}
                      style={[s.miniChip, { marginLeft: 'auto' }]}
                    >
                      <Text style={s.miniChipText}>
                        {footstepsEnabled ? 'Tracking ON' : 'Tracking OFF'}
                      </Text>
                    </Pressable>
                  </View>
                </>
              )}

              {snapTab === 'top_visited' && (
                <>
                  <View style={s.rowBetween}>
                    <Text style={s.panelTitle}>Top Visited Places</Text>
                    {visits.length > 0 && (
                      <Pressable onPress={() => void clearHistory('visits')}>
                        <Text style={{ color: '#f87171', fontSize: 12, fontWeight: '700' }}>Clear</Text>
                      </Pressable>
                    )}
                  </View>
                  {visits.length === 0 ? (
                    <Text style={{ color: '#a1a1aa', fontSize: 12 }}>
                      Tap a venue on the map to visit and build real Top Visited history.
                    </Text>
                  ) : (
                    visits.slice(0, 5).map((v) => (
                      <View key={v.id} style={s.rowBetween}>
                        <Text style={{ color: '#fff', fontSize: 12.5, fontWeight: '700' }}>
                          📍 {v.venueName}
                        </Text>
                        <Text style={{ color: SNAP_YELLOW, fontSize: 11.5, fontWeight: '800' }}>
                          {v.visitCount}x
                        </Text>
                      </View>
                    ))
                  )}
                </>
              )}
            </View>
          )}
        </View>
      )}

      {/* FRIEND PREVIEW MODAL */}
      <Modal visible={Boolean(friendPreview)} transparent animationType="fade" onRequestClose={() => setFriendPreview(null)}>
        <Pressable style={s.modalBackdrop} onPress={() => setFriendPreview(null)}>
          {friendPreview && (
            <Pressable style={s.darkModalCard} onPress={() => {}}>
              <View style={s.rowBetween}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <AvatarBadge2D config={friendPreview.avatarConfig} photo={friendPreview.photo} size={54} online={Boolean(friendPreview.online)} />
                  <View>
                    <Text style={s.modalTitle}>{friendPreview.name}, {friendPreview.age}</Text>
                    <Text style={{ color: '#a1a1aa', fontSize: 12 }}>
                      {friendPreview.activityStatus?.emoji} {friendPreview.activityStatus?.label || 'Exploring'} ·{' '}
                      {friendPreview.online ? 'Online' : `Seen ${formatAgo(friendPreview.lastSeenAt)} ago`}
                    </Text>
                  </View>
                </View>
                <Pressable onPress={() => setFriendPreview(null)}>
                  <Ionicons name="close" size={22} color="#fff" />
                </Pressable>
              </View>

              <Text style={{ color: '#d4d4d8', fontSize: 12.5, marginTop: 10 }}>
                {friendPreview.locationShared
                  ? `Sharing live location · Updated ${formatAgo(friendPreview.locationUpdatedAt)} ago`
                  : 'Currently in Ghost Mode (precise location hidden)'}
              </Text>

              <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
                {onMessagePartner && (
                  <Pressable
                    onPress={() => {
                      const f = friendPreview;
                      setFriendPreview(null);
                      onMessagePartner(f.userId, f.name);
                    }}
                    style={[s.yellowActionBtn, { flex: 1, justifyContent: 'center', paddingVertical: 11 }]}
                  >
                    <Ionicons name="chatbubble" size={15} color="#000" />
                    <Text style={s.yellowActionText}>Message</Text>
                  </Pressable>
                )}
                {friendPreview.locationShared && friendPreview.lat != null && friendPreview.lng != null && (
                  <Pressable
                    onPress={() =>
                      void Linking.openURL(
                        `https://www.google.com/maps/dir/?api=1&destination=${friendPreview.lat},${friendPreview.lng}`
                      )
                    }
                    style={[s.outfitBtn, { flex: 1, justifyContent: 'center', paddingVertical: 11 }]}
                  >
                    <Ionicons name="navigate" size={15} color="#fff" />
                    <Text style={s.outfitBtnText}>Directions</Text>
                  </Pressable>
                )}
              </View>
            </Pressable>
          )}
        </Pressable>
      </Modal>

      {/* GHOST MODE & LOCATION PRIVACY MODAL */}
      <Modal visible={privacyModalOpen} transparent animationType="slide" onRequestClose={() => setPrivacyModalOpen(false)}>
        <View style={s.modalBackdrop}>
          <View style={[s.darkModalCard, { paddingBottom: Math.max(20, insets.bottom + 14) }]}>
            <View style={s.rowBetween}>
              <Text style={s.modalTitle}>Map Privacy &amp; Ghost Mode</Text>
              <Pressable onPress={() => setPrivacyModalOpen(false)}>
                <Ionicons name="close" size={22} color="#fff" />
              </Pressable>
            </View>

            <View style={s.privacyBox}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: '#fff', fontWeight: '800', fontSize: 15 }}>Ghost Mode</Text>
                <Text style={{ color: '#a1a1aa', fontSize: 12, marginTop: 2 }}>
                  When enabled, your location is stopped at the backend and hidden from all friends.
                </Text>
              </View>
              <Switch
                value={!ownLocationShared}
                onValueChange={(v) => void setGhostModeEnabled(v)}
                trackColor={{ false: '#3f3f46', true: '#38bdf8' }}
                thumbColor="#fff"
              />
            </View>

            <Text style={{ color: '#a1a1aa', fontSize: 12, marginTop: 10 }}>
              Permission: <Text style={{ color: '#fff', fontWeight: '700' }}>{permissionStatus}</Text> · Last updated:{' '}
              <Text style={{ color: '#fff', fontWeight: '700' }}>
                {user?.locationPrivacy?.lastUpdatedAt ? formatAgo(user.locationPrivacy.lastUpdatedAt) + ' ago' : 'Never'}
              </Text>
            </Text>

            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 13, marginTop: 14 }}>Who Can See My Location</Text>
            <View style={[s.rowGap, { marginTop: 8 }]}>
              <Pressable
                onPress={() => void updatePrivacyPrefs({ shareMode: 'all_friends' })}
                style={[
                  s.miniChip,
                  user?.locationPrivacy?.shareMode !== 'selected_friends' && { backgroundColor: SNAP_YELLOW },
                ]}
              >
                <Text
                  style={[
                    s.miniChipText,
                    user?.locationPrivacy?.shareMode !== 'selected_friends' && { color: '#000' },
                  ]}
                >
                  All Approved Friends
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void updatePrivacyPrefs({ shareMode: 'selected_friends' })}
                style={[
                  s.miniChip,
                  user?.locationPrivacy?.shareMode === 'selected_friends' && { backgroundColor: SNAP_YELLOW },
                ]}
              >
                <Text
                  style={[
                    s.miniChipText,
                    user?.locationPrivacy?.shareMode === 'selected_friends' && { color: '#000' },
                  ]}
                >
                  Selected Friends Only
                </Text>
              </Pressable>
            </View>

            {user?.locationPrivacy?.shareMode === 'selected_friends' && (
              <ScrollView style={{ maxHeight: 140, marginTop: 8 }}>
                {friends.map((f) => {
                  const allowedList: string[] = Array.isArray(user?.locationPrivacy?.allowedFriendIds)
                    ? user.locationPrivacy.allowedFriendIds
                    : [];
                  const selected = allowedList.includes(f.userId);
                  return (
                    <Pressable
                      key={f.userId}
                      onPress={() => {
                        const next = selected
                          ? allowedList.filter((id) => id !== f.userId)
                          : [...allowedList, f.userId];
                        void updatePrivacyPrefs({ allowedFriendIds: next });
                      }}
                      style={[s.rowBetween, { paddingVertical: 8, borderBottomWidth: 1, borderColor: '#27272a' }]}
                    >
                      <Text style={{ color: '#fff', fontSize: 13, fontWeight: '700' }}>{f.name}</Text>
                      <Ionicons name={selected ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={selected ? SNAP_YELLOW : '#71717a'} />
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      {/* SEARCH PLACES & FRIENDS MODAL */}
      <Modal visible={searchModalOpen} transparent animationType="slide" onRequestClose={() => setSearchModalOpen(false)}>
        <View style={s.modalBackdrop}>
          <View style={[s.darkModalCard, { maxHeight: '80%', paddingBottom: Math.max(20, insets.bottom + 14) }]}>
            <View style={s.rowBetween}>
              <Text style={s.modalTitle}>Search Map &amp; Friends</Text>
              <Pressable onPress={() => setSearchModalOpen(false)}>
                <Ionicons name="close" size={22} color="#fff" />
              </Pressable>
            </View>
            <View style={[s.rowGap, { marginTop: 10 }]}>
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                onSubmitEditing={() => void searchPlacesAndFriends()}
                placeholder="Search city, place, or friend..."
                placeholderTextColor="#71717a"
                style={[s.darkInput, { flex: 1 }]}
              />
              <Pressable onPress={() => void searchPlacesAndFriends()} style={s.yellowActionBtn}>
                <Text style={s.yellowActionText}>{searchBusy ? '…' : 'Search'}</Text>
              </Pressable>
            </View>
            <ScrollView style={{ marginTop: 12 }}>
              {filteredFriendsSearch.map((f) => (
                <Pressable
                  key={f.userId}
                  onPress={() => {
                    setSearchModalOpen(false);
                    focusFriendOnMap(f);
                  }}
                  style={[s.rowBetween, { paddingVertical: 8 }]}
                >
                  <Text style={{ color: '#fff', fontWeight: '700' }}>👤 {f.name}</Text>
                  <Text style={{ color: SNAP_YELLOW, fontSize: 12 }}>
                    {f.locationShared ? 'Jump to Friend' : 'Ghost Mode'}
                  </Text>
                </Pressable>
              ))}
              {placeResults.map((p, idx) => (
                <Pressable
                  key={`${p.name}-${idx}`}
                  onPress={() => {
                    setSearchModalOpen(false);
                    setMapCenter({ lat: p.lat, lng: p.lng });
                    setMapZoom(14);
                    void loadAllMapData({ lat: p.lat, lng: p.lng });
                  }}
                  style={[s.rowBetween, { paddingVertical: 8 }]}
                >
                  <Text style={{ color: '#fff', fontWeight: '700' }}>📍 {p.name}</Text>
                  <Ionicons name="arrow-forward" size={16} color={SNAP_YELLOW} />
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* LEAVE A MEMORY MODAL (SafeArea + Inline Error + Voice Recording + Non-Hanging Reset) */}
      <Modal visible={leaveModalOpen} animationType="slide" onRequestClose={() => !memSubmitting && setLeaveModalOpen(false)}>
        <ScrollView
          contentContainerStyle={[
            s.lightModalPage,
            { paddingTop: Math.max(24, insets.top + 14), paddingBottom: Math.max(28, insets.bottom + 20) },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={s.rowBetween}>
            <Pressable
              disabled={memSubmitting}
              onPress={() => setLeaveModalOpen(false)}
              style={s.lightCloseBtn}
            >
              <Ionicons name="close" size={20} color="#000" />
            </Pressable>
            <Text style={{ fontSize: 20, fontWeight: '900', color: '#000' }}>What will you leave?</Text>
            <View style={{ width: 38 }} />
          </View>
          <Text style={{ color: '#52525b', fontSize: 13 }}>
            It waits at this place until someone you choose finds it.
          </Text>

          <Pressable
            onPress={() => setMemKind('3d_gift')}
            style={[s.giftHeroCard, memKind === '3d_gift' && { borderColor: SNAP_YELLOW, borderWidth: 3 }]}
          >
            <Text style={{ fontSize: 32 }}>💐  🧸  🐈‍⬛</Text>
            <Text style={{ color: SNAP_YELLOW, fontSize: 17, fontWeight: '900' }}>3D gift</Text>
            <Text style={{ color: '#d4d4d8', fontSize: 12 }}>A teddy, flowers, a lamp... with your message</Text>
          </Pressable>

          {memKind === '3d_gift' && (
            <View style={[s.rowGap, { flexWrap: 'wrap' }]}>
              {(['teddy', 'flowers', 'cat', 'lamp'] as const).map((g) => (
                <Pressable
                  key={g}
                  onPress={() => setMemGiftKind(g)}
                  style={[s.lightChip, memGiftKind === g && { backgroundColor: SNAP_YELLOW, borderColor: '#000' }]}
                >
                  <Text style={{ fontWeight: '800', color: '#000', fontSize: 12 }}>{g}</Text>
                </Pressable>
              ))}
            </View>
          )}

          <View style={s.kindGrid}>
            {(
              [
                { id: 'note', icon: 'pencil', label: 'Note', sub: 'Write it like a letter' },
                { id: 'photo', icon: 'image', label: 'Photo', sub: 'Gallery or camera' },
                { id: 'voice', icon: 'mic', label: 'Voice', sub: 'Record voice clip' },
                { id: 'video', icon: 'videocam', label: 'Video', sub: 'Short clip' },
              ] as const
            ).map((item) => (
              <Pressable
                key={item.id}
                onPress={() => {
                  setMemKind(item.id);
                  if (item.id === 'photo') void pickMemoryMedia('photo', false);
                  if (item.id === 'video') void pickMemoryMedia('video', false);
                }}
                style={[s.kindCard, memKind === item.id && { borderColor: '#000', backgroundColor: '#fefce8' }]}
              >
                <View style={s.yellowIconSquare}>
                  <Ionicons name={item.icon} size={18} color="#000" />
                </View>
                <Text style={{ fontWeight: '900', color: '#000', fontSize: 15 }}>{item.label}</Text>
                <Text style={{ color: '#52525b', fontSize: 11.5 }}>{item.sub}</Text>
              </Pressable>
            ))}
          </View>

          {memKind === 'photo' && (
            <View style={s.rowGap}>
              <Pressable onPress={() => void pickMemoryMedia('photo', false)} style={s.lightChip}>
                <Text style={{ fontWeight: '800', fontSize: 12 }}>Choose Photo</Text>
              </Pressable>
              <Pressable onPress={() => void pickMemoryMedia('photo', true)} style={s.lightChip}>
                <Text style={{ fontWeight: '800', fontSize: 12 }}>Take Photo</Text>
              </Pressable>
            </View>
          )}

          {memKind === 'voice' && (
            <View style={[s.rowGap, { alignItems: 'center' }]}>
              <Pressable
                onPress={() => void toggleVoiceMemoryRecord()}
                style={[s.lightChip, voiceRecording && { backgroundColor: '#fee2e2', borderColor: '#dc2626' }]}
              >
                <Text style={{ fontWeight: '800', fontSize: 12, color: voiceRecording ? '#dc2626' : '#000' }}>
                  {voiceRecording ? '⏹ Stop Recording' : '🎙 Record Voice'}
                </Text>
              </Pressable>
              {memVoiceUri && (
                <Pressable
                  onPress={() => {
                    if (voicePlaying) {
                      stopVoiceNote();
                      setVoicePlaying(false);
                    } else {
                      setVoicePlaying(true);
                      void playVoiceNote(memVoiceUri).finally(() => setVoicePlaying(false));
                    }
                  }}
                  style={s.lightChip}
                >
                  <Text style={{ fontWeight: '800', fontSize: 12 }}>
                    {voicePlaying ? '⏹ Stop' : '▶ Play'}
                  </Text>
                </Pressable>
              )}
            </View>
          )}

          {memMedia && memMedia.startsWith('data:image/') && (
            <View style={{ position: 'relative', marginTop: 4 }}>
              <Image source={{ uri: memMedia }} style={{ width: '100%', height: 150, borderRadius: 16 }} resizeMode="cover" />
              <Pressable
                onPress={() => setMemMedia(null)}
                style={{ position: 'absolute', right: 8, top: 8, backgroundColor: '#000', borderRadius: 12, padding: 4 }}
              >
                <Ionicons name="close" size={14} color="#fff" />
              </Pressable>
            </View>
          )}

          <Text style={{ fontWeight: '800', fontSize: 13, color: '#000', marginTop: 4 }}>Who can find it?</Text>
          <View style={[s.rowGap, { flexWrap: 'wrap' }]}>
            {(
              [
                { id: 'all', label: 'All Friends' },
                { id: 'us_two', label: 'Us two' },
                { id: 'matches', label: 'Matches' },
                { id: 'mine', label: 'Only Me' },
              ] as const
            ).map((v) => (
              <Pressable
                key={v.id}
                onPress={() => setMemVisibility(v.id)}
                style={[s.lightChip, memVisibility === v.id && { backgroundColor: SNAP_YELLOW, borderColor: '#000' }]}
              >
                <Text style={{ fontWeight: '800', color: '#000', fontSize: 12 }}>{v.label}</Text>
              </Pressable>
            ))}
          </View>

          <TextInput
            value={memTitle}
            onChangeText={setMemTitle}
            placeholder="Title (optional)"
            placeholderTextColor="#71717a"
            style={s.lightInput}
          />
          <TextInput
            value={memText}
            onChangeText={setMemText}
            placeholder="Write your note here..."
            placeholderTextColor="#71717a"
            multiline
            style={[s.lightInput, { minHeight: 84, textAlignVertical: 'top' }]}
          />

          {!!memModalError && (
            <View style={s.modalErrBox}>
              <Text style={{ color: '#b91c1c', fontSize: 12.5, fontWeight: '700' }}>{memModalError}</Text>
            </View>
          )}

          <Pressable
            disabled={memSubmitting}
            onPress={() => void submitMemory()}
            style={[s.dropConfirmBtn, memSubmitting && { opacity: 0.7 }]}
          >
            {memSubmitting && <ActivityIndicator size="small" color="#000" />}
            <Text style={{ color: '#000', fontWeight: '900', fontSize: 15 }}>
              {memSubmitting ? 'Dropping…' : 'Drop Memory Here'}
            </Text>
          </Pressable>
        </ScrollView>
      </Modal>

      {/* ITEM CLOSET MODAL */}
      <Modal visible={closetModalOpen} animationType="slide" onRequestClose={() => setClosetModalOpen(false)}>
        <ScrollView
          contentContainerStyle={[
            s.lightModalPage,
            { paddingTop: Math.max(24, insets.top + 14), paddingBottom: Math.max(28, insets.bottom + 20) },
          ]}
        >
          <View style={s.rowBetween}>
            <Pressable onPress={() => setClosetModalOpen(false)} style={s.lightCloseBtn}>
              <Ionicons name="chevron-back" size={20} color="#000" />
            </Pressable>
            <Text style={{ fontSize: 18, fontWeight: '900', color: '#000' }}>Item Closet · 🪙 {user?.points ?? 0}</Text>
            <View style={{ width: 38 }} />
          </View>
          <TextInput
            value={dropNote}
            onChangeText={setDropNote}
            placeholder="Clue for who finds it..."
            placeholderTextColor="#71717a"
            style={s.lightInput}
          />
          <View style={[s.rowGap, { flexWrap: 'wrap' }]}>
            {(['all', 'us_two', 'matches', 'mine'] as const).map((v) => (
              <Pressable
                key={v}
                onPress={() => setDropVisibility(v)}
                style={[s.lightChip, dropVisibility === v && { backgroundColor: SNAP_YELLOW, borderColor: '#000' }]}
              >
                <Text style={{ fontWeight: '800', fontSize: 12 }}>{v.replace('_', ' ').toUpperCase()}</Text>
              </Pressable>
            ))}
          </View>
          {!!closetError && (
            <View style={s.modalErrBox}>
              <Text style={{ color: '#b91c1c', fontSize: 12.5, fontWeight: '700' }}>{closetError}</Text>
            </View>
          )}
          <View style={s.closetGrid}>
            {closetItems.map((item) => (
              <Pressable
                key={item.id}
                disabled={dropBusy}
                onPress={() => void dropClosetItem(item)}
                style={[s.closetCard, item.isVip && { backgroundColor: '#09090b' }]}
              >
                <Text style={{ fontSize: 32 }}>{item.emoji}</Text>
                <Text style={{ fontWeight: '800', fontSize: 12, color: item.isVip ? '#fff' : '#000' }}>{item.name}</Text>
                <Text style={{ fontWeight: '800', fontSize: 11, color: item.isVip ? SNAP_YELLOW : '#52525b' }}>
                  {item.isVip ? (item.unlocked ? 'Unlocked' : `🪙 ${item.price}`) : 'Free'}
                </Text>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      </Modal>

      {/* MEMORY / DROP DETAIL MODAL */}
      <Modal
        visible={Boolean(activeDetailItem)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setSelectedMemory(null);
          setSelectedDrop(null);
        }}
      >
        <View style={s.modalBackdrop}>
          {activeDetailItem && (
            <ScrollView
              contentContainerStyle={[
                s.lightDetailSheet,
                { paddingBottom: Math.max(24, insets.bottom + 14) },
              ]}
            >
              <View style={s.rowBetween}>
                <Text style={{ fontSize: 18, fontWeight: '900', color: '#000', flex: 1 }}>
                  {activeDetailItem.type === 'memory'
                    ? activeDetailItem.item.title
                    : `${activeDetailItem.item.emoji} ${activeDetailItem.item.itemName}`}
                </Text>
                <Pressable onPress={() => { setSelectedMemory(null); setSelectedDrop(null); }} style={s.lightCloseBtn}>
                  <Ionicons name="close" size={20} color="#000" />
                </Pressable>
              </View>
              <Text style={{ color: '#52525b', fontSize: 12.5 }}>
                Left by {activeDetailItem.item.ownerName} ·{' '}
                {formatDistanceLabel(
                  haversineKm(activeCoords.lat, activeCoords.lng, activeDetailItem.item.lat, activeDetailItem.item.lng)
                )}{' '}
                away
              </Text>
              {activeDetailItem.item.mediaDataUrl?.startsWith('data:image/') && (
                <Image
                  source={{ uri: activeDetailItem.item.mediaDataUrl }}
                  style={{ width: '100%', height: 200, borderRadius: 16, marginTop: 8 }}
                  resizeMode="cover"
                />
              )}
              <Text style={{ color: '#000', fontSize: 14, marginTop: 8 }}>
                {activeDetailItem.item.text || activeDetailItem.item.note}
              </Text>
              <View style={[s.rowGap, { marginTop: 10 }]}>
                {(
                  [
                    { id: 'love', label: '❤️ Love' },
                    { id: 'warm', label: '🔥 Warm' },
                    { id: 'keep', label: '📌 Keep' },
                  ] as const
                ).map((r) => {
                  const arr: string[] = activeDetailItem.item.reactions?.[r.id] || [];
                  const reacted = arr.includes(user?.id);
                  return (
                    <Pressable
                      key={r.id}
                      onPress={() => void reactToItem(activeDetailItem.type, activeDetailItem.item.id, r.id)}
                      style={[s.lightChip, { flex: 1, alignItems: 'center' }, reacted && { backgroundColor: SNAP_YELLOW, borderColor: '#000' }]}
                    >
                      <Text style={{ fontWeight: '800', fontSize: 12 }}>{r.label} ({arr.length})</Text>
                    </Pressable>
                  );
                })}
              </View>
              <Pressable
                onPress={() =>
                  void Linking.openURL(
                    `https://www.google.com/maps/dir/?api=1&destination=${activeDetailItem.item.lat},${activeDetailItem.item.lng}`
                  )
                }
                style={[s.yellowActionBtn, { justifyContent: 'center', marginTop: 10, paddingVertical: 11 }]}
              >
                <Ionicons name="navigate" size={16} color="#000" />
                <Text style={s.yellowActionText}>Find the Way Back</Text>
              </Pressable>

              <Text style={{ fontWeight: '800', fontSize: 12.5, marginTop: 12 }}>
                Replies ({activeDetailItem.item.replies?.length || 0})
              </Text>
              {(activeDetailItem.item.replies || []).map((rep: any) => (
                <View key={rep.id} style={{ backgroundColor: '#f4f4f5', padding: 9, borderRadius: 12 }}>
                  <Text style={{ fontWeight: '800', fontSize: 12 }}>{rep.userName}</Text>
                  <Text style={{ fontSize: 13 }}>{rep.text}</Text>
                </View>
              ))}
              <View style={[s.rowGap, { marginTop: 6 }]}>
                <TextInput
                  value={replyText}
                  onChangeText={setReplyText}
                  placeholder="Write a reply..."
                  placeholderTextColor="#71717a"
                  style={[s.lightInput, { flex: 1 }]}
                />
                <Pressable
                  disabled={replyBusy}
                  onPress={() => void sendReply(activeDetailItem.type, activeDetailItem.item.id)}
                  style={s.yellowActionBtn}
                >
                  <Text style={s.yellowActionText}>{replyBusy ? '…' : 'Send'}</Text>
                </Pressable>
              </View>
            </ScrollView>
          )}
        </View>
      </Modal>

      {/* "WHERE?" PLACE PICKER MODAL (Video 2 Flow) */}
      <Modal visible={placePickerOpen} animationType="slide" onRequestClose={() => setPlacePickerOpen(false)}>
        <View
          style={[
            s.lightModalPage,
            { flex: 1, paddingTop: Math.max(24, insets.top + 14), paddingBottom: Math.max(24, insets.bottom + 14) },
          ]}
        >
          <View style={s.rowBetween}>
            <Pressable onPress={() => setPlacePickerOpen(false)} style={s.lightCloseBtn}>
              <Ionicons name="close" size={20} color="#000" />
            </Pressable>
            <View style={{ alignItems: 'center' }}>
              <Text style={{ fontSize: 19, fontWeight: '900', color: '#000' }}>Where?</Text>
              <Text style={{ fontSize: 12, color: '#52525b' }}>Pick a public place nearby</Text>
            </View>
            <View style={{ width: 38 }} />
          </View>

          <ScrollView style={{ marginTop: 12 }} contentContainerStyle={{ gap: 10 }}>
            <Pressable
              onPress={() => {
                setSelectedVenue(null);
                setPlacePickerOpen(false);
                setClosetError('');
                setClosetModalOpen(true);
              }}
              style={s.pmPlaceRow}
            >
              <View style={[s.pmPlaceIcon, { backgroundColor: '#fef9c3' }]}>
                <Ionicons name="locate" size={18} color="#18181b" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '900', color: '#000', fontSize: 14 }}>Drop right here</Text>
                <Text style={{ color: '#52525b', fontSize: 12 }}>Use my current map coordinates</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#52525b" />
            </Pressable>

            {sortedVenuesWithDistance.map((v) => (
              <Pressable
                key={v.id}
                onPress={() => {
                  setSelectedVenue(v);
                  if (v.lat != null && v.lng != null) setMapCenter({ lat: v.lat, lng: v.lng });
                  setPlacePickerOpen(false);
                  setClosetError('');
                  setClosetModalOpen(true);
                }}
                style={s.pmPlaceRow}
              >
                <View style={s.pmPlaceIcon}>
                  <Ionicons name="storefront-outline" size={18} color="#18181b" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '800', color: '#000', fontSize: 14 }}>{v.name}</Text>
                  <Text style={{ color: '#52525b', fontSize: 12 }}>
                    {formatDistanceLabel(v.calcDist)} · {v.category || 'Venue'}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color="#52525b" />
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </Modal>

      {/* NEARBY MEMORIES LIST MODAL ("See as a list" in Video 2) */}
      <Modal visible={memoriesListOpen} animationType="slide" onRequestClose={() => setMemoriesListOpen(false)}>
        <View
          style={[
            s.lightModalPage,
            { flex: 1, paddingTop: Math.max(24, insets.top + 14), paddingBottom: Math.max(24, insets.bottom + 14) },
          ]}
        >
          <View style={s.rowBetween}>
            <Pressable onPress={() => setMemoriesListOpen(false)} style={s.lightCloseBtn}>
              <Ionicons name="close" size={20} color="#000" />
            </Pressable>
            <Text style={{ fontSize: 18, fontWeight: '900', color: '#000' }}>
              Nearby Memories ({memories.length})
            </Text>
            <View style={{ width: 38 }} />
          </View>

          <ScrollView style={{ marginTop: 12 }} contentContainerStyle={{ gap: 10 }}>
            {memories.length === 0 ? (
              <View style={{ padding: 24, alignItems: 'center', gap: 10 }}>
                <Text style={{ fontSize: 15, fontWeight: '800', color: '#18181b' }}>
                  No memories within {radiusKm} km yet
                </Text>
                <Text style={{ fontSize: 13, color: '#52525b', textAlign: 'center' }}>
                  Leave a note, photo, voice clip, video, or 3D gift so matches discover it nearby.
                </Text>
                <Pressable
                  onPress={() => {
                    setMemoriesListOpen(false);
                    setLeaveModalOpen(true);
                  }}
                  style={[s.pmPrimaryYellowBtn, { width: '100%' }]}
                >
                  <Ionicons name="add" size={17} color="#18181b" />
                  <Text style={s.pmPrimaryYellowText}>Leave a memory</Text>
                </Pressable>
              </View>
            ) : (
              memories.map((m) => (
                <Pressable
                  key={m.id}
                  onPress={() => {
                    setMemoriesListOpen(false);
                    setSelectedMemory(m);
                  }}
                  style={s.pmPlaceRow}
                >
                  <View style={[s.pmPlaceIcon, { backgroundColor: '#fce7f3' }]}>
                    <Text style={{ fontSize: 18 }}>
                      {m.kind === '3d_gift' ? '🎁' : m.kind === 'voice' ? '🎙️' : m.kind === 'video' ? '🎬' : '💌'}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '800', color: '#000', fontSize: 14 }} numberOfLines={1}>
                      {m.title || 'Pinned Memory'}
                    </Text>
                    <Text style={{ color: '#52525b', fontSize: 12 }} numberOfLines={2}>
                      {m.ownerName} · {formatDistanceLabel(haversineKm(activeCoords.lat, activeCoords.lng, m.lat, m.lng))} · {m.text}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color="#52525b" />
                </Pressable>
              ))
            )}
          </ScrollView>
        </View>
      </Modal>

      {active3DVenue && (
        <VenueWorld3DNative
          venue={active3DVenue}
          user={user}
          catalog={catalog}
          dark={dark}
          event={event}
          onUserUpdated={onUserUpdated}
          onClose={() => setActive3DVenue(null)}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0c0f16' },
  mapStage: { position: 'relative', overflow: 'hidden', backgroundColor: '#141923' },
  topHud: { position: 'absolute', left: 12, right: 12, top: 0, zIndex: 30, gap: 8 },
  topHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  topAvatarBtn: { elevation: 6 },
  modeSwitcher: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    padding: 3,
    gap: 3,
    elevation: 4,
  },
  modeBtn: {
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  modeBtnText: { fontSize: 11.5, fontWeight: '900' },
  cityBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 6,
    elevation: 4,
  },
  pmSegmentContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.96)',
    borderRadius: 999,
    padding: 4,
    gap: 4,
    elevation: 5,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  pmSegmentTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 999,
    paddingVertical: 8,
  },
  pmSegmentTabActive: { backgroundColor: '#f7e216' },
  pmSegmentText: { color: '#18181b', fontSize: 12.5, fontWeight: '700' },
  pmSparkleBtn: {
    width: 36,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.96)',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  lightFilterPill: {
    backgroundColor: 'rgba(255,255,255,0.95)',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
    elevation: 3,
  },
  lightFilterPillActive: { backgroundColor: '#f7e216' },
  lightFilterText: { color: '#18181b', fontSize: 12.5, fontWeight: '800' },
  pmPointsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.96)',
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
    elevation: 3,
  },
  pmPointsHeart: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#f7e216',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightCircleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.96)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#e4e4e7',
    elevation: 4,
  },
  pmBottomSheet: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 14,
    gap: 10,
    borderTopWidth: 1,
    borderColor: '#e4e4e7',
    elevation: 10,
  },
  pmIconTile: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: '#f7e216',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pmSheetTitle: { fontSize: 15.5, fontWeight: '900', color: '#18181b' },
  pmSheetSub: { fontSize: 12, color: '#52525b', marginTop: 2 },
  pmListBtn: {
    backgroundColor: '#f4f4f5',
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#e4e4e7',
  },
  pmRadiusChip: {
    backgroundColor: '#f4f4f5',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#e4e4e7',
  },
  pmRadiusChipActive: { backgroundColor: '#f7e216', borderColor: '#f7e216' },
  pmPrimaryYellowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#f7e216',
    borderRadius: 999,
    paddingVertical: 13,
    paddingHorizontal: 16,
  },
  pmPrimaryYellowText: { color: '#18181b', fontSize: 14, fontWeight: '900' },
  pmSecondaryDarkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#18181b',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  indigoVenueCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#2b1fd9',
    borderRadius: 18,
    padding: 12,
  },
  magentaHuntBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ec4899',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  pmVideoDropBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#18181b',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  pmPersonCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#f4f4f5',
    borderRadius: 16,
    padding: 10,
    borderWidth: 1,
    borderColor: '#e4e4e7',
  },
  pmPlaceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#f4f4f5',
    borderRadius: 16,
    padding: 12,
  },
  pmPlaceIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#e4e4e7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillStrip: { gap: 7, paddingRight: 16 },
  darkPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(24,24,27,0.88)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  darkPillActive: { backgroundColor: SNAP_YELLOW, borderColor: '#000' },
  darkPillText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  leftFloatingCol: { position: 'absolute', left: 12, bottom: 86, zIndex: 25 },
  exploredBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#7c3aed',
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
    elevation: 4,
  },
  exploredText: { color: '#fff', fontSize: 11.5, fontWeight: '800' },
  rightControls: { position: 'absolute', right: 12, bottom: 92, gap: 8, zIndex: 25 },
  rightCircleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(24,24,27,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    elevation: 5,
  },
  rightZoomText: { color: '#fff', fontSize: 20, fontWeight: '900', lineHeight: 22 },
  carouselContainer: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    zIndex: 28,
  },
  carouselSearchBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(24,24,27,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  carouselList: { gap: 10, paddingRight: 16 },
  carouselItem: { alignItems: 'center', width: 54 },
  carouselSelectedRing: { borderRadius: 28, borderWidth: 2, borderColor: '#fff', padding: 1 },
  carouselName: {
    color: '#fff',
    fontSize: 10.5,
    fontWeight: '700',
    marginTop: 2,
    textShadowColor: 'rgba(0,0,0,0.85)',
    textShadowRadius: 4,
  },
  avatarAnchor: { position: 'absolute', alignItems: 'center', zIndex: 20 },
  meNowBadge: {
    flexDirection: 'row',
    backgroundColor: 'rgba(15,15,20,0.92)',
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
    marginTop: -2,
  },
  meNowText: { color: '#fff', fontSize: 10.5, fontWeight: '800' },
  meNowGreen: { color: '#4ade80', fontSize: 10.5, fontWeight: '900' },
  friendPinLabel: {
    backgroundColor: 'rgba(15,15,20,0.92)',
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
    maxWidth: 112,
    marginTop: -2,
  },
  friendPinText: { color: '#fff', fontSize: 10.5, fontWeight: '800' },
  memoryPinCard: {
    position: 'absolute',
    width: 42,
    height: 52,
    borderRadius: 10,
    borderWidth: 2.5,
    borderColor: '#a855f7',
    backgroundColor: '#18181b',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 14,
  },
  memoryPinThumb: { width: '100%', height: '100%', borderRadius: 7 },
  memoryCountBadge: {
    position: 'absolute',
    top: -6,
    right: -6,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#7c3aed',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  memoryCountText: { color: '#fff', fontSize: 10, fontWeight: '900' },
  dropPin: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: SNAP_YELLOW,
    borderWidth: 2,
    borderColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 15,
  },
  venueTag: {
    position: 'absolute',
    backgroundColor: 'rgba(24,24,27,0.88)',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
    maxWidth: 120,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    zIndex: 12,
  },
  venueTagText: { color: '#fbbf24', fontSize: 10.5, fontWeight: '800' },
  footstepDot: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: 'rgba(168,85,247,0.8)',
    borderWidth: 2,
    borderColor: SNAP_YELLOW,
    zIndex: 8,
  },
  tileErrorBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 6,
    backgroundColor: '#18181b',
  },
  toastBar: {
    position: 'absolute',
    top: 112,
    alignSelf: 'center',
    backgroundColor: '#000',
    borderColor: SNAP_YELLOW,
    borderWidth: 1.5,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
    zIndex: 40,
  },
  toastText: { color: SNAP_YELLOW, fontSize: 12, fontWeight: '800' },
  errorText: { color: '#f87171', fontSize: 12, textAlign: 'center', paddingVertical: 4, fontWeight: '700' },
  bottomDrawer: {
    backgroundColor: '#141418',
    borderTopWidth: 1,
    borderColor: '#27272a',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  drawerHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ghostQuickPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#27272a',
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  ghostQuickText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  yellowActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: SNAP_YELLOW,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  yellowActionText: { color: '#000', fontSize: 12.5, fontWeight: '900' },
  outfitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#27272a',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  outfitBtnText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  expandedPanel: { backgroundColor: '#1f1f24', borderRadius: 16, padding: 12, gap: 8 },
  panelTitle: { color: '#fff', fontSize: 13, fontWeight: '800' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  miniChip: { backgroundColor: '#27272a', borderRadius: 999, paddingHorizontal: 11, paddingVertical: 6 },
  miniChipText: { color: '#fff', fontSize: 11.5, fontWeight: '700' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.68)', justifyContent: 'flex-end' },
  darkModalCard: {
    backgroundColor: '#141418',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 18,
    borderTopWidth: 1,
    borderColor: '#27272a',
  },
  modalTitle: { color: '#fff', fontSize: 18, fontWeight: '900' },
  privacyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#1f1f24',
    borderRadius: 16,
    padding: 14,
    marginTop: 12,
  },
  darkInput: {
    backgroundColor: '#27272a',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#fff',
    fontSize: 14,
  },
  lightModalPage: { flexGrow: 1, backgroundColor: '#fff', paddingHorizontal: 18, gap: 10 },
  lightDetailSheet: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 18,
    gap: 6,
  },
  lightCloseBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#f4f4f5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  giftHeroCard: {
    backgroundColor: '#18181b',
    borderRadius: 20,
    padding: 18,
    alignItems: 'center',
    gap: 6,
  },
  kindGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  kindCard: {
    width: '47%',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#e4e4e7',
    padding: 13,
    gap: 5,
  },
  yellowIconSquare: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: SNAP_YELLOW,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightChip: {
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: '#d4d4d8',
    backgroundColor: '#f4f4f5',
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  lightInput: {
    backgroundColor: '#f4f4f5',
    borderRadius: 13,
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 14,
    color: '#000',
  },
  modalErrBox: {
    backgroundColor: '#fee2e2',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#fca5a5',
  },
  dropConfirmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: SNAP_YELLOW,
    borderRadius: 999,
    paddingVertical: 14,
    borderWidth: 1.5,
    borderColor: '#000',
    marginTop: 6,
  },
  closetGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 6 },
  closetCard: {
    width: '30.5%',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#000',
    padding: 12,
    alignItems: 'center',
    gap: 6,
  },
});
