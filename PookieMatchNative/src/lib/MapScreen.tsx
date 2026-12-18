import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { api, API_BASE_URL } from './api';
import { VenueWorld3DNative } from './VenueWorld3DNative';

type Props = {
  user: any;
  onUserUpdated: (user: any) => void;
  onOpenAvatarStudio?: () => void;
  dark?: boolean;
  event?: any;
};

type Venue = {
  id: string;
  name: string;
  address?: string;
  category?: string;
  distanceKm?: number;
  image?: string;
  lat?: number;
  lng?: number;
};

type SceneObject = {
  id: string;
  name: string;
  emoji: string;
  points: number;
  collectedBy?: string | null;
  requiresKey?: boolean;
};

const pink = '#ec4899';
const purple = '#8b5cf6';
const mapTileSize = 256;
const defaultMapCenter = { lat: 19.076, lng: 72.8777 };

function geoToWorldPixel(lat: number, lng: number, zoom: number) {
  const scale = mapTileSize * 2 ** zoom;
  const boundedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const sin = Math.sin((boundedLat * Math.PI) / 180);
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}

function worldPixelToGeo(x: number, y: number, zoom: number) {
  const scale = mapTileSize * 2 ** zoom;
  const wrappedX = ((x % scale) + scale) % scale;
  const boundedY = Math.max(0, Math.min(scale, y));
  return {
    lng: (wrappedX / scale) * 360 - 180,
    lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * boundedY) / scale))) * 180) / Math.PI,
  };
}

function formatDistanceLabel(km?: number): string {
  if (km == null || !Number.isFinite(km)) return '0.4 km';
  if (km < 1) return `${Math.max(15, Math.round(km * 1000))} m`;
  return `${km.toFixed(1)} km`;
}

function formatWalkEta(km?: number): string {
  if (km == null || !Number.isFinite(km)) return '5 min walk';
  if (km <= 2.5) return `~${Math.max(1, Math.round((km * 1000) / 80))} min walk`;
  return `~${Math.max(2, Math.round((km / 28) * 60))} min drive`;
}

function resolveMapPhotoUri(photo?: string | null): string | null {
  if (!photo || photo.startsWith('data:image/svg+xml')) return null;
  if (photo.startsWith('http') || photo.startsWith('data:') || photo.startsWith('file:')) {
    return photo;
  }
  return `${API_BASE_URL}${photo}`;
}

function getTileUrlCandidates(
  theme: 'bright' | 'dark',
  zoom: number,
  tileX: number,
  tileY: number
): string[] {
  const carto =
    theme === 'dark'
      ? `https://a.basemaps.cartocdn.com/dark_all/${zoom}/${tileX}/${tileY}.png`
      : `https://a.basemaps.cartocdn.com/rastertiles/voyager/${zoom}/${tileX}/${tileY}.png`;
  const arcgis = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${zoom}/${tileY}/${tileX}`;
  return [
    `${API_BASE_URL}/api/map/tiles/${theme}/${zoom}/${tileX}/${tileY}`,
    carto,
    arcgis,
  ];
}

function MapTileImage({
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
  theme: 'bright' | 'dark';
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

  if (stage >= candidates.length) {
    return null;
  }

  return (
    <Image
      key={`${tileKey}-${stage}-${retryNonce}`}
      source={{
        uri: candidates[stage],
        headers: { 'User-Agent': 'PookieMatchNative/2.0' },
      }}
      onLoad={() => onLoaded(tileKey)}
      onError={() => {
        const next = stage + 1;
        if (next < candidates.length) {
          setStage(next);
        } else {
          onAllFailed(tileKey);
        }
      }}
      resizeMode="cover"
      style={{
        position: 'absolute',
        width: size,
        height: size,
        left,
        top,
        backgroundColor: theme === 'dark' ? '#292333' : '#eeeaf2',
      }}
    />
  );
}

const palette = {
  light: {
    text: { color: '#1b1128' },
    sub: { color: '#65557a' },
    card: { backgroundColor: '#fff', borderColor: 'rgba(147, 51, 234, 0.14)' },
    input: { backgroundColor: '#f7f1fc', borderColor: 'rgba(147, 51, 234, 0.14)', color: '#1b1128' },
    border: { borderColor: 'rgba(147, 51, 234, 0.14)' },
  },
  dark: {
    text: { color: '#f8f5ff' },
    sub: { color: '#b5a6cc' },
    card: { backgroundColor: '#160e24', borderColor: 'rgba(236,72,153,0.22)' },
    input: { backgroundColor: '#211536', borderColor: 'rgba(236,72,153,0.22)', color: '#f8f5ff' },
    border: { borderColor: 'rgba(236,72,153,0.22)' },
  },
};

export function MapScreen({ user, onUserUpdated, onOpenAvatarStudio, dark = false, event }: Props) {
  const window = useWindowDimensions();
  const mapWidth = Math.max(260, window.width - 64);
  const [mapCenter, setMapCenter] = useState(() =>
    Number.isFinite(user?.locationPrivacy?.lastLat) && Number.isFinite(user?.locationPrivacy?.lastLng)
      ? { lat: user.locationPrivacy.lastLat, lng: user.locationPrivacy.lastLng }
      : defaultMapCenter
  );
  const [mapZoom, setMapZoom] = useState(14);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [friends, setFriends] = useState<any[]>([]);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [scene, setScene] = useState<SceneObject[]>([]);
  const [selected, setSelected] = useState<Venue | null>(null);
  const [active3DVenue, setActive3DVenue] = useState<Venue | null>(null);
  const [deviceCoords, setDeviceCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locationBusy, setLocationBusy] = useState(false);
  const [category, setCategory] = useState('food');
  const [query, setQuery] = useState('');
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeSearchBusy, setPlaceSearchBusy] = useState(false);
  const [mapPlaceLabel, setMapPlaceLabel] = useState('');
  const [mapWasPanned, setMapWasPanned] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sharingBusy, setSharingBusy] = useState(false);
  const [mapTileError, setMapTileError] = useState(false);
  const [tileRetryNonce, setTileRetryNonce] = useState(0);
  const loadedTileKeysRef = useRef<Set<string>>(new Set());
  const [placeMessage, setPlaceMessage] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const collectionBusy = useRef(false);
  const sharingLock = useRef(false);
  const shareConfirmed = useRef(false);
  const placeSearchLock = useRef(false);
  const lat = user?.locationPrivacy?.lastLat;
  const lng = user?.locationPrivacy?.lastLng;
  const venueOriginRef = useRef<{ lat: number; lng: number } | null>(null);
  const deviceCoordsRef = useRef<{ lat: number; lng: number } | null>(deviceCoords);
  deviceCoordsRef.current = deviceCoords;
  const hasSavedLocation = Number.isFinite(lat) && Number.isFinite(lng);
  const hasVenueOrigin = hasSavedLocation || deviceCoords !== null || venueOriginRef.current !== null;
  const ownLocationShared = Boolean(
    user?.locationPrivacy?.sharingEnabled && !user?.locationPrivacy?.ghostMode && hasSavedLocation
  );
  const darkStyles = dark ? palette.dark : palette.light;
  const mapCenterPixel = geoToWorldPixel(mapCenter.lat, mapCenter.lng, mapZoom);
  const mapCenterRef = useRef(mapCenter);
  const mapZoomRef = useRef(mapZoom);
  mapCenterRef.current = mapCenter;
  mapZoomRef.current = mapZoom;
  const centerTileX = Math.floor(mapCenterPixel.x / mapTileSize);
  const centerTileY = Math.floor(mapCenterPixel.y / mapTileSize);
  const mapOriginX = mapWidth / 2 - mapCenterPixel.x;
  const mapOriginY = 230 / 2 - mapCenterPixel.y;

  const mapPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_event, gesture) =>
        Math.abs(gesture.dx) > 8 || Math.abs(gesture.dy) > 8,
      onPanResponderRelease: (_event, gesture) => {
        const currentPixel = geoToWorldPixel(
          mapCenterRef.current.lat,
          mapCenterRef.current.lng,
          mapZoomRef.current
        );
        const next = worldPixelToGeo(
          currentPixel.x - gesture.dx,
          currentPixel.y - gesture.dy,
          mapZoomRef.current
        );
        setMapCenter(next);
        venueOriginRef.current = next;
        setMapPlaceLabel('');
        setMapWasPanned(true);
      },
    })
  ).current;

  const tileImages = [];
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      const tileX = (((centerTileX + dx) % 2 ** mapZoom) + 2 ** mapZoom) % 2 ** mapZoom;
      const tileY = centerTileY + dy;
      if (tileY < 0 || tileY >= 2 ** mapZoom) continue;
      const tileTheme = dark ? 'dark' : 'bright';
      tileImages.push(
        <MapTileImage
          key={`${mapZoom}-${tileX}-${tileY}-${tileTheme}`}
          zoom={mapZoom}
          tileX={tileX}
          tileY={tileY}
          theme={tileTheme}
          left={mapOriginX + (centerTileX + dx) * mapTileSize}
          top={mapOriginY + (centerTileY + dy) * mapTileSize}
          size={mapTileSize}
          retryNonce={tileRetryNonce}
          onLoaded={(key) => {
            loadedTileKeysRef.current.add(key);
            setMapTileError(false);
          }}
          onAllFailed={(key) => {
            loadedTileKeysRef.current.delete(key);
            if (loadedTileKeysRef.current.size === 0) {
              setMapTileError(true);
            }
          }}
        />
      );
    }
  }

  const loadFriends = useCallback(async () => {
    const result: any = await api('/api/map/friends');
    setFriends(Array.isArray(result.friends) ? result.friends : []);
  }, []);

  const loadVenues = useCallback(
    async (searchText = '', origin?: { lat: number; lng: number }) => {
      const center =
        origin ||
        venueOriginRef.current ||
        deviceCoordsRef.current ||
        (hasSavedLocation ? { lat, lng } : null);
      if (!center) {
        setLoading(false);
        setVenues([]);
        return;
      }
      setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams({
          lat: String(center.lat),
          lng: String(center.lng),
          category,
        });
        if (searchText.trim()) params.set('q', searchText.trim());
        const result: any = await api(`/api/map/venues?${params.toString()}`);
        setVenues(Array.isArray(result.venues) ? result.venues : []);
      } catch (e: any) {
        setError(e?.message || 'Could not load nearby venues.');
      } finally {
        setLoading(false);
      }
    },
    [category, hasSavedLocation, lat, lng]
  );

  async function locateDevice() {
    if (locationBusy) return;
    setLocationBusy(true);
    setError('');
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        throw new Error(
          'Location permission was not granted. You can still search for a place manually.'
        );
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const coords = { lat: position.coords.latitude, lng: position.coords.longitude };
      setDeviceCoords(coords);
      venueOriginRef.current = coords;
      setMapCenter(coords);
      setMapZoom(15);
      setMapPlaceLabel('your current device location');
      setMapWasPanned(false);
      setPlaceMessage('Current location loaded on this device. It has not been shared with friends.');
      await loadVenues(query, coords);
    } catch (e: any) {
      setError(e?.message || 'Could not read your current location.');
    } finally {
      setLocationBusy(false);
    }
  }

  async function searchMapPlace() {
    const place = placeQuery.trim();
    if (!place || placeSearchLock.current) return;
    placeSearchLock.current = true;
    setPlaceSearchBusy(true);
    setError('');
    try {
      const result: any = await api(`/api/map/geocode?q=${encodeURIComponent(place)}`);
      const destination = Array.isArray(result.results) ? result.results[0] : null;
      if (!destination || !Number.isFinite(destination.lat) || !Number.isFinite(destination.lng)) {
        throw new Error('No map location matched that search.');
      }
      const nextCenter = { lat: Number(destination.lat), lng: Number(destination.lng) };
      setMapCenter(nextCenter);
      setMapPlaceLabel(String(destination.name || place));
      setMapWasPanned(false);
      venueOriginRef.current = nextCenter;
      setMapZoom(14);
      setPlaceMessage(`Map moved to ${destination.name || place}.`);
      await loadVenues(query, nextCenter);
    } catch (e: any) {
      setError(e?.message || 'Could not search for that map location.');
    } finally {
      placeSearchLock.current = false;
      setPlaceSearchBusy(false);
    }
  }

  function recenterMap() {
    const nextCenter =
      deviceCoords || (hasSavedLocation ? { lat: Number(lat), lng: Number(lng) } : defaultMapCenter);
    setMapCenter(nextCenter);
    setMapZoom(14);
    setMapPlaceLabel('');
    setMapWasPanned(false);
    venueOriginRef.current = null;
    if (deviceCoords || hasSavedLocation) void loadVenues(query, nextCenter);
  }

  useEffect(() => {
    let alive = true;
    Promise.all([api('/api/map/friends'), api('/api/map/catalog')])
      .then(([friendResult, catalogResult]: any[]) => {
        if (!alive) return;
        setFriends(Array.isArray(friendResult.friends) ? friendResult.friends : []);
        setCatalog(Array.isArray(catalogResult.catalog) ? catalogResult.catalog : []);
      })
      .catch((e: any) => alive && setError(e?.message || 'Could not load Map data.'));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    void loadVenues();
  }, [loadVenues]);

  useEffect(() => {
    const name = String(event?.event || '');
    if (name === 'map:friend_location' || name === 'map:friend_stopped') {
      loadFriends().catch((e: any) =>
        setError(e?.message || 'Could not refresh friend locations.')
      );
    }
    if (name.startsWith('venue:') && selected && event?.payload?.venueId === selected.id) {
      api(`/api/map/venues/${encodeURIComponent(selected.id)}/scene`)
        .then((r: any) => setScene(Array.isArray(r.objects) ? r.objects : []))
        .catch((e: any) => setError(e?.message || 'Could not refresh venue collectibles.'));
    }
  }, [event, loadFriends, selected]);

  async function openVenue(venue: Venue) {
    setSelected(venue);
    setActive3DVenue(venue);
    setScene([]);
    setError('');
    try {
      const result: any = await api(`/api/map/venues/${encodeURIComponent(venue.id)}/scene`);
      setScene(Array.isArray(result.objects) ? result.objects : []);
    } catch (e: any) {
      setError(e?.message || 'Could not load this venue scene.');
    }
  }

  async function collect(object: SceneObject) {
    if (!selected || object.collectedBy || collectionBusy.current) return;
    collectionBusy.current = true;
    setBusyId(object.id);
    setError('');
    setMessage('');
    try {
      const result: any = await api(
        `/api/map/venues/${encodeURIComponent(selected.id)}/collect/${encodeURIComponent(object.id)}`,
        {
          method: 'POST',
          body: JSON.stringify({ venueName: selected.name }),
        }
      );
      if (!result?.ok) throw new Error('The server did not confirm this collectible.');
      setScene((current) =>
        current.map((item) => (item.id === object.id ? { ...item, collectedBy: user.id } : item))
      );
      onUserUpdated({
        ...user,
        points: result.points,
        treasureInventory: result.treasureInventory || user.treasureInventory,
        badges: result.badges || user.badges,
      });
      setMessage(`${object.name} collected · +${result.pointsAwarded} points`);
    } catch (e: any) {
      setError(e?.message || 'Could not collect this item.');
    } finally {
      collectionBusy.current = false;
      setBusyId(null);
    }
  }

  function shareSavedLocation() {
    const shareCoords =
      deviceCoords || (hasSavedLocation ? { lat: Number(lat), lng: Number(lng) } : null);
    if (!shareCoords || sharingLock.current) return;
    sharingLock.current = true;
    shareConfirmed.current = false;
    Alert.alert(
      deviceCoords ? 'Share current location?' : 'Share saved location?',
      'Your coordinates will be visible to friends allowed by your Map privacy settings for 1 hour.',
      [
        {
          text: 'Cancel',
          style: 'cancel',
          onPress: () => {
            sharingLock.current = false;
          },
        },
        {
          text: 'Share for 1 hour',
          onPress: async () => {
            shareConfirmed.current = true;
            setSharingBusy(true);
            setError('');
            try {
              const result: any = await api('/api/map/location', {
                method: 'POST',
                body: JSON.stringify({
                  lat: shareCoords.lat,
                  lng: shareCoords.lng,
                  consentGranted: true,
                  expiresInMinutes: 60,
                }),
              });
              if (!result.locationPrivacy) {
                throw new Error('The server did not confirm location sharing.');
              }
              onUserUpdated({ ...user, locationPrivacy: result.locationPrivacy });
            } catch (e: any) {
              setError(e?.message || 'Could not share location.');
            } finally {
              sharingLock.current = false;
              setSharingBusy(false);
            }
          },
        },
      ],
      {
        onDismiss: () => {
          if (!shareConfirmed.current) sharingLock.current = false;
        },
      }
    );
  }

  async function stopSharing() {
    if (sharingLock.current) return;
    sharingLock.current = true;
    setSharingBusy(true);
    setError('');
    try {
      const result: any = await api('/api/map/location/stop', { method: 'POST', body: '{}' });
      if (!result.locationPrivacy) {
        throw new Error('The server did not confirm that sharing stopped.');
      }
      onUserUpdated({ ...user, locationPrivacy: result.locationPrivacy });
    } catch (e: any) {
      setError(e?.message || 'Could not stop location sharing.');
    } finally {
      sharingLock.current = false;
      setSharingBusy(false);
    }
  }

  const inventory = Array.isArray(user?.treasureInventory) ? user.treasureInventory : [];

  return (
    <ScrollView contentContainerStyle={s.page}>
      <View style={s.topRow}>
        <View style={{ flex: 1 }}>
          <Text style={[s.title, darkStyles.text]}>3D Social Map</Text>
          <Text style={[s.sub, darkStyles.sub]}>
            Discover nearby cafes & parks, view friend activity, and hunt venue treasures.
          </Text>
        </View>
        {onOpenAvatarStudio && (
          <Pressable onPress={onOpenAvatarStudio} style={s.avatarBtn}>
            <Ionicons name="person-circle-outline" size={16} color="#fff" />
            <Text style={s.avatarBtnText}>3D Avatar</Text>
          </Pressable>
        )}
      </View>

      <View style={[s.card, darkStyles.card]}>
        <View style={s.sceneHeading}>
          <Text style={[s.heading, darkStyles.text]}>Explore Map</Text>
          <Text style={[s.mapAttribution, darkStyles.sub]}>© OpenStreetMap</Text>
        </View>
        <Text style={[s.sub, darkStyles.sub]}>
          {mapPlaceLabel
            ? `Map centered on ${mapPlaceLabel}.`
            : mapWasPanned
            ? 'Map moved manually. Venue search uses this center.'
            : hasSavedLocation
            ? 'Centered on your saved account location.'
            : 'Search a city or tap Use my current location to find nearby venues.'}
        </Text>

        <View {...mapPanResponder.panHandlers} style={[s.mapViewport, { width: mapWidth }]}>
          {tileImages}
          {venues.map((venue) => {
            if (!Number.isFinite(venue.lat) || !Number.isFinite(venue.lng)) return null;
            const point = geoToWorldPixel(venue.lat!, venue.lng!, mapZoom);
            const left = mapWidth / 2 + point.x - mapCenterPixel.x;
            const top = 115 + point.y - mapCenterPixel.y;
            if (left < 0 || left > mapWidth - 30 || top < 0 || top > 195) return null;
            return (
              <Pressable
                key={`pin-${venue.id}`}
                onPress={() => openVenue(venue)}
                style={[s.mapPin, { left, top }]}
                accessibilityLabel={`Open ${venue.name}`}
              >
                <Text style={s.mapPinText}>📍</Text>
              </Pressable>
            );
          })}
          {friends.map((friend: any) => {
            if (
              !friend.locationShared ||
              !Number.isFinite(friend.lat) ||
              !Number.isFinite(friend.lng)
            ) {
              return null;
            }
            const point = geoToWorldPixel(friend.lat, friend.lng, mapZoom);
            const left = mapWidth / 2 + point.x - mapCenterPixel.x;
            const top = 115 + point.y - mapCenterPixel.y;
            if (left < 0 || left > mapWidth - 34 || top < 0 || top > 195) return null;
            const photo = resolveMapPhotoUri(friend.photo);
            return (
              <Pressable
                key={`friend-pin-${friend.userId}`}
                onPress={() =>
                  Alert.alert(
                    friend.name || 'Friend',
                    friend.activityStatus?.label || 'Sharing their location with you.'
                  )
                }
                style={[s.friendMapPin, { left, top }]}
                accessibilityLabel={`${friend.name}'s shared location`}
              >
                {photo ? (
                  <Image source={{ uri: photo }} style={s.friendMapPhoto} />
                ) : (
                  <Text style={s.friendMapEmoji}>💗</Text>
                )}
              </Pressable>
            );
          })}
          {ownLocationShared &&
            Number.isFinite(lat) &&
            Number.isFinite(lng) &&
            (() => {
              const point = geoToWorldPixel(Number(lat), Number(lng), mapZoom);
              const left = mapWidth / 2 + point.x - mapCenterPixel.x;
              const top = 115 + point.y - mapCenterPixel.y;
              if (left < 0 || left > mapWidth - 30 || top < 0 || top > 195) return null;
              return (
                <View key="my-location-pin" style={[s.ownMapPin, { left, top }]}>
                  <Text style={s.mapPinText}>💗</Text>
                </View>
              );
            })()}
          <View style={s.mapZoomControls}>
            <Pressable
              onPress={() => setMapZoom((value) => Math.min(19, value + 1))}
              style={s.mapZoomButton}
            >
              <Text style={s.mapZoomText}>+</Text>
            </Pressable>
            <Pressable
              onPress={() => setMapZoom((value) => Math.max(3, value - 1))}
              style={s.mapZoomButton}
            >
              <Text style={s.mapZoomText}>−</Text>
            </Pressable>
          </View>
          <Pressable onPress={recenterMap} style={s.mapRecenter}>
            <Ionicons name="locate" size={18} color="#342445" />
          </Pressable>
        </View>

        <View style={s.searchRow}>
          <TextInput
            value={placeQuery}
            onChangeText={setPlaceQuery}
            onSubmitEditing={searchMapPlace}
            returnKeyType="search"
            placeholder="Search city or place"
            placeholderTextColor={dark ? '#b5a6cc' : '#8c7d9d'}
            style={[s.input, darkStyles.input]}
          />
          <Pressable
            disabled={placeSearchBusy || !placeQuery.trim()}
            onPress={searchMapPlace}
            style={[s.search, (placeSearchBusy || !placeQuery.trim()) && s.disabled]}
          >
            <Text style={s.white}>{placeSearchBusy ? 'Searching…' : 'Find place'}</Text>
          </Pressable>
        </View>

        <Pressable
          disabled={locationBusy}
          onPress={locateDevice}
          style={[s.locationButton, locationBusy && s.disabled]}
        >
          <Text style={s.locationButtonText}>
            {locationBusy ? 'Getting location…' : '◎ Use my current location'}
          </Text>
        </Pressable>
        {!!placeMessage && <Text style={s.success}>{placeMessage}</Text>}
        {mapTileError && (
          <View style={s.tileErrorRow}>
            <Text style={[s.sub, s.tileError, { flex: 1 }]}>
              Map tiles could not load. Check internet/Wi-Fi or server connection.
            </Text>
            <Pressable
              onPress={() => {
                loadedTileKeysRef.current.clear();
                setMapTileError(false);
                setTileRetryNonce((n) => n + 1);
              }}
              style={s.retryTilesBtn}
            >
              <Text style={s.retryTilesText}>Retry tiles</Text>
            </Pressable>
          </View>
        )}
        <Text style={[s.mapHint, darkStyles.sub]}>Drag to pan · use + / − to zoom</Text>
      </View>

      <View style={[s.card, darkStyles.card]}>
        <Text style={[s.heading, darkStyles.text]}>Nearby Venues</Text>
        <View style={s.searchRow}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search cafes, malls, parks..."
            placeholderTextColor={dark ? '#b5a6cc' : '#8c7d9d'}
            style={[s.input, darkStyles.input]}
          />
          <Pressable
            disabled={loading}
            onPress={() => loadVenues(query)}
            style={[s.search, loading && s.disabled]}
          >
            <Text style={s.white}>{loading ? '…' : 'Search'}</Text>
          </Pressable>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
          {[
            { id: 'food', label: '🍴 Cafes & Restaurants' },
            { id: 'cafe', label: '☕ Cafes' },
            { id: 'restaurant', label: '🍽️ Restaurants' },
            { id: 'all', label: '✨ All Nearby' },
            { id: 'mall', label: '🛍️ Malls' },
            { id: 'park', label: '🌳 Parks' },
          ].map(({ id, label }) => (
            <Pressable
              key={id}
              onPress={() => setCategory(id)}
              style={[s.chip, dark && { backgroundColor: '#211536' }, category === id && s.chipOn]}
            >
              <Text style={[s.chipText, dark && { color: '#b5a6cc' }, category === id && s.white]}>
                {label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
        {loading ? (
          <ActivityIndicator color={pink} style={s.loader} />
        ) : (
          venues.map((venue, i) => (
            <Pressable
              key={venue.id || String(i)}
              onPress={() => openVenue(venue)}
              style={[s.venue, darkStyles.border]}
            >
              {venue.image ? (
                <Image
                  source={{
                    uri: venue.image.startsWith('http')
                      ? venue.image
                      : `${API_BASE_URL}${venue.image}`,
                  }}
                  style={s.venueImage}
                />
              ) : (
                <Text style={s.venueEmoji}>📍</Text>
              )}
              <View style={s.venueInfo}>
                <Text style={[s.venueName, darkStyles.text]}>{venue.name}</Text>
                <Text style={[s.sub, darkStyles.sub]}>
                  {venue.category || 'Venue'} · {formatDistanceLabel(venue.distanceKm)} ·{' '}
                  {formatWalkEta(venue.distanceKm)}
                </Text>
                {venue.address ? (
                  <Text style={[s.address, darkStyles.sub]} numberOfLines={2}>
                    {venue.address}
                  </Text>
                ) : null}
              </View>
              <Ionicons name="cube-outline" size={18} color={purple} />
            </Pressable>
          ))
        )}
        {!loading && hasVenueOrigin && !venues.length && (
          <Text style={[s.sub, darkStyles.sub]}>No venues found for this search.</Text>
        )}
      </View>

      <View style={[s.card, darkStyles.card]}>
        <Text style={[s.heading, darkStyles.text]}>Friends</Text>
        {friends.map((friend: any) => {
          const friendPhotoUri = resolveMapPhotoUri(friend.photo);
          return (
            <View key={friend.userId} style={[s.friend, darkStyles.border]}>
              {friendPhotoUri ? (
                <Image
                  source={{ uri: friendPhotoUri }}
                  style={s.avatar}
                />
              ) : (
                <Text style={s.avatarEmoji}>💗</Text>
              )}
              <View style={s.venueInfo}>
                <Text style={[s.venueName, darkStyles.text]}>
                  {friend.name}
                  {friend.age ? `, ${friend.age}` : ''}
                </Text>
                <Text style={[s.sub, darkStyles.sub]}>
                  {friend.activityStatus?.label ||
                    (friend.online ? 'Online' : 'Last seen recently')}
                  {friend.locationShared ? ' · Sharing location' : ' · Location private'}
                </Text>
              </View>
            </View>
          );
        })}
        {!friends.length && (
          <Text style={[s.sub, darkStyles.sub]}>
            No mutual friends are available on the Map yet.
          </Text>
        )}
      </View>

      <View style={[s.card, darkStyles.card]}>
        <Text style={[s.heading, darkStyles.text]}>Location & Ghost Mode</Text>
        <Text style={[s.sub, darkStyles.sub]}>
          {user?.locationPrivacy?.sharingEnabled && !user?.locationPrivacy?.ghostMode
            ? 'Sharing live foreground location with mutual friends.'
            : 'Ghost Mode is active (Location OFF).'}
          {user?.locationPrivacy?.expiresAt
            ? ` Expires ${new Date(user.locationPrivacy.expiresAt).toLocaleTimeString()}.`
            : ''}
        </Text>
        {user?.locationPrivacy?.sharingEnabled ? (
          <Pressable disabled={sharingBusy} onPress={stopSharing} style={s.outline}>
            <Text style={s.actionText}>
              {sharingBusy ? 'Updating…' : 'Turn On Ghost Mode (Stop Sharing)'}
            </Text>
          </Pressable>
        ) : (
          <Pressable
            disabled={sharingBusy || !(deviceCoords || hasSavedLocation)}
            onPress={shareSavedLocation}
            style={[
              s.search,
              { marginTop: 12 },
              sharingBusy || !(deviceCoords || hasSavedLocation) ? s.disabled : null,
            ]}
          >
            <Text style={s.white}>
              {sharingBusy ? 'Updating…' : 'Share Location for 1 Hour'}
            </Text>
          </Pressable>
        )}
      </View>

      {selected && (
        <View style={[s.card, darkStyles.card]}>
          <View style={s.sceneHeading}>
            <Text style={[s.heading, darkStyles.text]}>{selected.name} · 3D Treasures</Text>
            <Pressable onPress={() => setSelected(null)}>
              <Text style={s.actionText}>Close</Text>
            </Pressable>
          </View>
          <Text style={[s.sub, darkStyles.sub]}>
            Tap an available treasure to collect it and earn points!
          </Text>
          {scene.map((object) => (
            <View key={object.id} style={[s.collectible, darkStyles.border]}>
              <Text style={s.collectEmoji}>{object.emoji || '✨'}</Text>
              <View style={s.venueInfo}>
                <Text style={[s.venueName, darkStyles.text]}>{object.name}</Text>
                <Text style={[s.sub, darkStyles.sub]}>
                  {object.points} points{object.requiresKey ? ' · Key required' : ''}
                  {object.collectedBy ? ' · Collected' : ''}
                </Text>
              </View>
              <Pressable
                disabled={Boolean(object.collectedBy) || Boolean(busyId)}
                onPress={() => collect(object)}
                style={[s.collectButton, Boolean(object.collectedBy) && s.disabled]}
              >
                <Text style={s.white}>
                  {busyId === object.id ? '…' : object.collectedBy ? 'Found' : 'Collect'}
                </Text>
              </Pressable>
            </View>
          ))}
          {!scene.length && (
            <Text style={[s.sub, darkStyles.sub]}>This venue has no available collectibles.</Text>
          )}
          {!!message && <Text style={s.success}>{message}</Text>}
          <Pressable
            onPress={() => setActive3DVenue(selected)}
            style={[s.search, { marginTop: 12 }]}
          >
            <Text style={s.white}>Open Interactive 3D World</Text>
          </Pressable>
        </View>
      )}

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

      <View style={[s.card, darkStyles.card]}>
        <Text style={[s.heading, darkStyles.text]}>My Collectibles · {inventory.length}</Text>
        {inventory.slice(0, 8).map((item: any, index: number) => (
          <Text key={item.id || index} style={[s.inventoryItem, darkStyles.text]}>
            ✨ {item.name} · {item.venueName} · +{item.pointsAwarded} pts
          </Text>
        ))}
        {!inventory.length && (
          <Text style={[s.sub, darkStyles.sub]}>
            No collectibles yet. Tap a venue above to find treasures!
          </Text>
        )}
        {catalog.length > 0 && (
          <Text style={[s.catalogNote, darkStyles.sub]}>
            {catalog.length} collectible types in the venue catalog
          </Text>
        )}
      </View>
      {!!error && <Text style={s.error}>{error}</Text>}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { paddingBottom: 40 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 22, fontWeight: '800' },
  sub: { fontSize: 13, lineHeight: 18, marginTop: 4 },
  avatarBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: purple,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
  },
  avatarBtnText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  card: { borderWidth: 1, borderRadius: 24, padding: 16, marginTop: 14 },
  heading: { fontSize: 18, fontWeight: '800' },
  searchRow: { flexDirection: 'row', gap: 8, marginTop: 12, alignItems: 'center' },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  search: {
    backgroundColor: pink,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  white: { color: 'white', fontWeight: '700', textAlign: 'center', fontSize: 13 },
  chips: { gap: 7, paddingVertical: 11 },
  chip: { borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#f5eef9' },
  chipOn: { backgroundColor: pink },
  chipText: { fontWeight: '700', color: '#65557a', fontSize: 12 },
  loader: { margin: 18 },
  venue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    borderBottomWidth: 1,
  },
  venueImage: { width: 52, height: 52, borderRadius: 14, backgroundColor: '#fde7f3' },
  venueEmoji: { width: 52, textAlign: 'center', fontSize: 28 },
  venueInfo: { flex: 1 },
  venueName: { fontSize: 15, fontWeight: '700' },
  address: { fontSize: 12, marginTop: 2 },
  friend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    borderBottomWidth: 1,
  },
  avatar: { height: 44, width: 44, borderRadius: 22, backgroundColor: '#fde7f3' },
  avatarEmoji: { width: 44, textAlign: 'center', fontSize: 26 },
  outline: {
    borderWidth: 1,
    borderColor: pink,
    borderRadius: 12,
    padding: 12,
    alignItems: 'center',
    marginTop: 12,
  },
  actionText: { color: pink, fontWeight: '800' },
  sceneHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  collectible: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  collectEmoji: { fontSize: 27, width: 36, textAlign: 'center' },
  collectButton: {
    backgroundColor: pink,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  inventoryItem: { fontSize: 13, paddingVertical: 7 },
  catalogNote: { fontSize: 11, marginTop: 8 },
  success: { color: '#15803d', marginTop: 10, fontWeight: '700' },
  error: { color: '#dc2626', marginTop: 12 },
  disabled: { opacity: 0.45 },
  mapAttribution: { fontSize: 10 },
  mapViewport: {
    height: 230,
    marginTop: 12,
    alignSelf: 'center',
    overflow: 'hidden',
    borderRadius: 18,
    backgroundColor: '#eeeaf2',
  },
  mapPin: { position: 'absolute', marginLeft: -12, marginTop: -24, zIndex: 5 },
  mapPinText: { fontSize: 24, textShadowColor: 'white', textShadowRadius: 3 },
  friendMapPin: {
    position: 'absolute',
    marginLeft: -16,
    marginTop: -16,
    zIndex: 6,
    height: 32,
    width: 32,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: 'white',
    backgroundColor: '#ec4899',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    elevation: 4,
  },
  friendMapPhoto: { height: 28, width: 28, borderRadius: 14 },
  friendMapEmoji: { fontSize: 17 },
  ownMapPin: { position: 'absolute', marginLeft: -12, marginTop: -12, zIndex: 4 },
  mapZoomControls: { position: 'absolute', right: 10, top: 10, gap: 6 },
  mapZoomButton: {
    height: 34,
    width: 34,
    borderRadius: 10,
    backgroundColor: 'white',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  mapZoomText: { fontSize: 22, fontWeight: '700', color: '#342445', lineHeight: 25 },
  mapRecenter: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    height: 36,
    width: 36,
    borderRadius: 18,
    backgroundColor: 'white',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  mapHint: { fontSize: 11, marginTop: 7, textAlign: 'right' },
  tileErrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  tileError: { color: '#dc2626' },
  retryTilesBtn: {
    backgroundColor: pink,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  retryTilesText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  locationButton: {
    marginTop: 10,
    borderWidth: 1,
    borderColor: pink,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  locationButtonText: { color: pink, fontWeight: '700', fontSize: 13 },
});
