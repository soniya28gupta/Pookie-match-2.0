import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Box,
  Compass,
  EyeOff,
  LocateFixed,
  MapPin,
  Navigation,
  RefreshCw,
  Search,
  Shield,
  UserCircle2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { playTone } from '../lib/feedback';
import { useTheme } from '../context/ThemeContext';
import { VenueWorld3D } from './VenueWorld3D';
import type {
  FriendMapPresence,
  SocialMapVenue,
  UserProfile,
  VenueCategory,
} from '../types';

interface SocialMapViewProps {
  currentUser: UserProfile;
  wsLastEvent: { event: string; payload: Record<string, unknown>; ts: number } | null;
  onUserUpdated: (user: UserProfile) => void;
  onOpenAvatarStudio: () => void;
  onPointsUpdated: (newPoints: number, badges?: string[]) => void;
}

type MapCategoryFilter = VenueCategory | 'all' | 'food';

const CATEGORY_TABS: Array<{ id: MapCategoryFilter; label: string; emoji: string }> = [
  { id: 'food', label: 'Cafes & Restaurants', emoji: '🍴' },
  { id: 'cafe', label: 'Cafes', emoji: '☕' },
  { id: 'restaurant', label: 'Restaurants', emoji: '🍽️' },
  { id: 'all', label: 'All Nearby', emoji: '✨' },
  { id: 'mall', label: 'Malls', emoji: '🛍️' },
  { id: 'park', label: 'Parks', emoji: '🌳' },
];

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

export function formatDistanceLabel(km?: number): string {
  if (km == null || !Number.isFinite(km)) return '0.4 km';
  if (km < 1) {
    return `${Math.max(15, Math.round(km * 1000))} m`;
  }
  return `${km.toFixed(1)} km`;
}

function formatWalkEta(km?: number): string {
  if (km == null || !Number.isFinite(km)) return '5 min walk';
  if (km <= 2.5) {
    const mins = Math.max(1, Math.round((km * 1000) / 80));
    return `~${mins} min walk`;
  }
  const driveMins = Math.max(2, Math.round((km / 28) * 60));
  return `~${driveMins} min drive`;
}

export function SocialMapView({
  currentUser,
  wsLastEvent,
  onUserUpdated,
  onOpenAvatarStudio,
  onPointsUpdated,
}: SocialMapViewProps) {
  const { resolvedTheme } = useTheme();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  const [center, setCenter] = useState<{ lat: number; lng: number }>(() => ({
    lat: currentUser.locationPrivacy.lastLat ?? 19.076,
    lng: currentUser.locationPrivacy.lastLng ?? 72.8777,
  }));
  const [venues, setVenues] = useState<SocialMapVenue[]>([]);
  const [friends, setFriends] = useState<FriendMapPresence[]>([]);
  const [category, setCategory] = useState<MapCategoryFilter>('food');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedVenue, setSelectedVenue] = useState<SocialMapVenue | null>(null);
  const [active3DVenue, setActive3DVenue] = useState<SocialMapVenue | null>(null);
  const [selectedFriend, setSelectedFriend] = useState<FriendMapPresence | null>(null);
  const [consentPromptOpen, setConsentPromptOpen] = useState(false);
  const [tileError, setTileError] = useState(false);
  const [loadingVenues, setLoadingVenues] = useState(false);
  const [locationBusy, setLocationBusy] = useState(false);
  const [locationBlocked, setLocationBlocked] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [liveAreaName, setLiveAreaName] = useState<string | null>(null);
  const [liveSource, setLiveSource] = useState<'osm' | 'directory'>('osm');

  const watchIdRef = useRef<number | null>(null);
  const lastFetchedCoordsRef = useRef<{ lat: number; lng: number } | null>(null);
  const currentUserRef = useRef<UserProfile>(currentUser);
  currentUserRef.current = currentUser;

  const sharingEnabled = currentUser.locationPrivacy.sharingEnabled && !currentUser.locationPrivacy.ghostMode;

  const userLiveCoords =
    sharingEnabled &&
    currentUser.locationPrivacy.lastLat != null &&
    currentUser.locationPrivacy.lastLng != null
      ? { lat: currentUser.locationPrivacy.lastLat, lng: currentUser.locationPrivacy.lastLng }
      : null;

  const activeOrigin = userLiveCoords || center;

  // Always compute crisp distance from user's live coords (or current map focus)
  const venuesWithDistance = useMemo(() => {
    return venues
      .map((v) => ({
        ...v,
        distanceKm: haversineKm(activeOrigin.lat, activeOrigin.lng, v.lat, v.lng),
      }))
      .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
  }, [venues, activeOrigin.lat, activeOrigin.lng]);

  const activeSelectedVenue = useMemo(() => {
    if (!selectedVenue) return null;
    return venuesWithDistance.find((v) => v.id === selectedVenue.id) || {
      ...selectedVenue,
      distanceKm: haversineKm(activeOrigin.lat, activeOrigin.lng, selectedVenue.lat, selectedVenue.lng),
    };
  }, [selectedVenue, venuesWithDistance, activeOrigin.lat, activeOrigin.lng]);

  const loadVenues = useCallback(
    async (lat: number, lng: number, cat: MapCategoryFilter, q = '', refresh = false) => {
      setLoadingVenues(true);
      try {
        const qs = new URLSearchParams({
          lat: String(lat),
          lng: String(lng),
          category: cat,
        });
        if (q.trim()) qs.set('q', q.trim());
        if (refresh) qs.set('refresh', '1');
        const res = await apiFetch<{
          venues: SocialMapVenue[];
          areaName?: string | null;
          liveSource?: 'osm' | 'directory';
        }>(`/api/map/venues?${qs.toString()}`);
        setVenues(res.venues);
        lastFetchedCoordsRef.current = { lat, lng };
        if (res.areaName !== undefined) setLiveAreaName(res.areaName);
        if (res.liveSource) setLiveSource(res.liveSource);
        return res;
      } catch {
        return { venues: [] as SocialMapVenue[], areaName: null, liveSource: 'directory' as const };
      } finally {
        setLoadingVenues(false);
      }
    },
    []
  );

  const loadFriends = useCallback(async () => {
    try {
      const res = await apiFetch<{ friends: FriendMapPresence[] }>('/api/map/friends');
      setFriends(res.friends);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadVenues(activeOrigin.lat, activeOrigin.lng, category, '', sharingEnabled);
    loadFriends();
  }, []);

  // Listen for live friend WebSocket location & activity events
  useEffect(() => {
    if (!wsLastEvent) return;
    if (
      wsLastEvent.event === 'map:friend_location' ||
      wsLastEvent.event === 'map:friend_stopped' ||
      wsLastEvent.event === 'map:friend_activity' ||
      wsLastEvent.event === 'presence:update'
    ) {
      loadFriends();
    }
  }, [wsLastEvent, loadFriends]);

  // Initialize Leaflet Map with Server Cached Tile Proxy (Zero CARTO errors)
  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [center.lat, center.lng],
      zoom: 15,
      zoomControl: false,
    });
    L.control.zoom({ position: 'topright' }).addTo(map);

    const markersLayer = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersLayerRef.current = markersLayer;

    let errorCount = 0;
    const tileUrl = `/api/map/tiles/${resolvedTheme}/{z}/{x}/{y}`;
    const layer = L.tileLayer(tileUrl, {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors · PookieMatch Cached Tiles',
    });
    layer.on('tileerror', () => {
      errorCount += 1;
      if (errorCount > 6) setTileError(true);
    });
    layer.on('tileload', () => {
      if (tileError) setTileError(false);
    });
    layer.addTo(map);
    tileLayerRef.current = layer;

    const ro = new ResizeObserver(() => {
      map.invalidateSize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  // Update Tile Layer URL on theme switch
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const nextLayer = L.tileLayer(`/api/map/tiles/${resolvedTheme}/{z}/{x}/{y}`, {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors · PookieMatch Cached Tiles',
    });
    nextLayer.addTo(map);
    tileLayerRef.current = nextLayer;
  }, [resolvedTheme]);

  // Render Venue Markers, Distance Line, Current User Avatar Marker, and Consented Friend Avatars
  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    // Dashed distance connector line between You (or map origin) and selected Cafe/Restaurant
    if (activeSelectedVenue) {
      const line = L.polyline(
        [
          [activeOrigin.lat, activeOrigin.lng],
          [activeSelectedVenue.lat, activeSelectedVenue.lng],
        ],
        {
          color: '#ec4899',
          weight: 3,
          dashArray: '6 7',
          opacity: 0.9,
        }
      );
      line.addTo(layer);

      const midLat = (activeOrigin.lat + activeSelectedVenue.lat) / 2;
      const midLng = (activeOrigin.lng + activeSelectedVenue.lng) / 2;
      const distBadge = L.divIcon({
        className: 'pm-dist-badge',
        html: `<div style="padding:3px 9px;border-radius:12px;background:linear-gradient(90deg,#ec4899,#8b5cf6);color:#ffffff;font-size:11px;font-weight:800;white-space:nowrap;box-shadow:0 4px 14px rgba(236,72,153,0.45);border:1.5px solid #ffffff;">
          📍 ${formatDistanceLabel(activeSelectedVenue.distanceKm)}
        </div>`,
        iconSize: [90, 24],
        iconAnchor: [45, 12],
      });
      L.marker([midLat, midLng], { icon: distBadge, interactive: false }).addTo(layer);
    }

    // Venue markers with live distance chip inside label
    for (const v of venuesWithDistance) {
      const isSelected = activeSelectedVenue?.id === v.id;
      const emoji =
        v.category === 'cafe'
          ? '☕'
          : v.category === 'mall'
            ? '🛍️'
            : v.category === 'park'
              ? '🌳'
              : v.category === 'restaurant'
                ? '🍽️'
                : '✨';

      const distText = formatDistanceLabel(v.distanceKm);
      const icon = L.divIcon({
        className: 'pm-venue-pin',
        html: `<div style="display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border-radius:14px;background:${
          isSelected
            ? 'linear-gradient(90deg,#ec4899,#8b5cf6)'
            : resolvedTheme === 'dark'
              ? '#1f1236'
              : '#ffffff'
        };color:${
          isSelected ? '#ffffff' : resolvedTheme === 'dark' ? '#f8f5ff' : '#1b1128'
        };border:2px solid ${isSelected ? '#ffffff' : '#ec4899'};box-shadow:0 4px 12px rgba(0,0,0,0.22);font-size:11px;font-weight:700;white-space:nowrap;">
          <span>${emoji}</span>
          <span>${v.name.slice(0, 16)}</span>
          <span style="opacity:0.85;font-family:monospace;font-size:10px;">· ${distText}</span>
        </div>`,
        iconSize: [165, 28],
        iconAnchor: [82, 14],
      });
      const marker = L.marker([v.lat, v.lng], { icon });
      marker.on('click', () => {
        playTone('click');
        setSelectedFriend(null);
        setSelectedVenue(v);
        mapRef.current?.setView([v.lat, v.lng], 16, { animate: true });
      });
      marker.addTo(layer);
    }

    // Current User Live Marker (only when explicitly sharing)
    if (userLiveCoords) {
      const meIcon = L.divIcon({
        className: 'pm-me-pin',
        html: `<div style="display:flex;flex-direction:column;align-items:center;">
          <div style="padding:2px 8px;border-radius:10px;background:#10b981;color:#fff;font-size:10px;font-weight:800;margin-bottom:2px;box-shadow:0 2px 8px rgba(16,185,129,0.5);">
            ${currentUser.activityStatus.emoji} You · Live
          </div>
          <div style="width:40px;height:40px;border-radius:50%;border:3px solid #10b981;background:#fff;overflow:hidden;box-shadow:0 4px 14px rgba(16,185,129,0.45);">
            <img src="${currentUser.photos[0]}" style="width:100%;height:100%;object-fit:cover;" />
          </div>
        </div>`,
        iconSize: [80, 64],
        iconAnchor: [40, 48],
      });
      L.marker([userLiveCoords.lat, userLiveCoords.lng], { icon: meIcon }).addTo(layer);
    }

    // Mutual Friends with explicit active location sharing
    for (const f of friends) {
      if (!f.locationShared || f.lat == null || f.lng == null) continue;
      const fIcon = L.divIcon({
        className: 'pm-friend-pin',
        html: `<div style="display:flex;flex-direction:column;align-items:center;">
          <div style="padding:2px 7px;border-radius:10px;background:#7c3aed;color:#fff;font-size:10px;font-weight:700;margin-bottom:2px;">
            ${f.activityStatus.emoji} ${f.name}
          </div>
          <div style="width:38px;height:38px;border-radius:50%;border:3px solid #8b5cf6;background:#fff;overflow:hidden;box-shadow:0 4px 14px rgba(139,92,246,0.45);">
            <img src="${f.photo}" style="width:100%;height:100%;object-fit:cover;" />
          </div>
        </div>`,
        iconSize: [72, 62],
        iconAnchor: [36, 46],
      });
      const fm = L.marker([f.lat, f.lng], { icon: fIcon });
      fm.on('click', () => {
        setSelectedVenue(null);
        setSelectedFriend(f);
      });
      fm.addTo(layer);
    }
  }, [venuesWithDistance, activeSelectedVenue, activeOrigin.lat, activeOrigin.lng, friends, userLiveCoords, currentUser, resolvedTheme]);

  function summarizeNearbyFood(list: SocialMapVenue[], area?: string | null): string {
    const cafes = list.filter((v) => v.category === 'cafe').length;
    const restaurants = list.filter((v) => v.category === 'restaurant').length;
    const areaPart = area ? ` near ${area}` : ' near your live location';
    if (cafes + restaurants > 0) {
      return `Live${areaPart} · ${cafes} cafes & ${restaurants} restaurants found nearby!`;
    }
    return `Live${areaPart} · ${list.length} places found nearby!`;
  }

  async function publishCoords(lat: number, lng: number, options: { isInitial?: boolean } = {}) {
    const prevFetched = lastFetchedCoordsRef.current;
    const movedKm = prevFetched ? haversineKm(prevFetched.lat, prevFetched.lng, lat, lng) : 99;
    const shouldFetchVenues = options.isInitial || movedKm >= 0.15;

    setCenter({ lat, lng });
    setLocationBlocked(false);

    // When Live Location activates, prioritize real-time Cafes & Restaurants around the user
    const targetCategory: MapCategoryFilter =
      options.isInitial && (category === 'mall' || category === 'park' || category === 'all')
        ? 'food'
        : category;

    if (options.isInitial) {
      setSearchQuery('');
      if (targetCategory !== category) setCategory(targetCategory);
      mapRef.current?.setView([lat, lng], 15, { animate: true });
    }

    const res = await apiFetch<{ locationPrivacy: UserProfile['locationPrivacy'] }>('/api/map/location', {
      method: 'POST',
      body: JSON.stringify({ lat, lng, consentGranted: true, expiresInMinutes: 60 }),
    });
    onUserUpdated({ ...currentUserRef.current, locationPrivacy: res.locationPrivacy });

    if (shouldFetchVenues) {
      const data = await loadVenues(lat, lng, targetCategory, '', Boolean(options.isInitial));
      if (options.isInitial || movedKm >= 0.35) {
        setStatusMessage(summarizeNearbyFood(data.venues, data.areaName));
      }
      return data.venues;
    }
    return venues;
  }

  function requestPositionPromise(highAccuracy: boolean, timeoutMs: number): Promise<GeolocationPosition> {
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: highAccuracy,
        timeout: timeoutMs,
        maximumAge: highAccuracy ? 15000 : 60000,
      });
    });
  }

  async function startForegroundLiveLocation() {
    setConsentPromptOpen(false);
    if (!navigator.geolocation) {
      setLocationBlocked(true);
      setStatusMessage('Browser GPS unavailable — tap "Use Current Map Area" to load live nearby cafes & restaurants.');
      return;
    }
    setLocationBusy(true);
    setLocationBlocked(false);
    setStatusMessage('Locking your live location & finding nearby cafes & restaurants...');

    try {
      let pos: GeolocationPosition;
      try {
        pos = await requestPositionPromise(true, 5500);
      } catch (firstErr) {
        const geoErr = firstErr as GeolocationPositionError;
        // On desktop/Wi-Fi browsers high-accuracy GPS often times out; fall back to coarse network GPS
        if (geoErr && geoErr.code !== 1) {
          pos = await requestPositionPromise(false, 9000);
        } else {
          throw firstErr;
        }
      }

      setLocationBusy(false);
      await publishCoords(pos.coords.latitude, pos.coords.longitude, { isInitial: true });
      playTone('collect');

      if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = navigator.geolocation.watchPosition(
        (nextPos) => {
          publishCoords(nextPos.coords.latitude, nextPos.coords.longitude).catch(() => {});
        },
        () => {},
        { enableHighAccuracy: false, maximumAge: 15000, timeout: 12000 }
      );
    } catch (err) {
      setLocationBusy(false);
      setLocationBlocked(true);
      const msg = err instanceof Error ? err.message : (err as GeolocationPositionError)?.message || 'Permission denied';
      setStatusMessage(`GPS unavailable (${msg}). Tap "Use Current Map Area" to load nearby cafes & restaurants!`);
    }
  }

  async function enableLiveAtMapCenter() {
    setConsentPromptOpen(false);
    setLocationBusy(true);
    try {
      const mapCenter = mapRef.current?.getCenter();
      const lat = mapCenter?.lat ?? center.lat;
      const lng = mapCenter?.lng ?? center.lng;
      await publishCoords(lat, lng, { isInitial: true });
      playTone('collect');
    } finally {
      setLocationBusy(false);
    }
  }

  async function stopSharingLocation() {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    const res = await apiFetch<{ locationPrivacy: UserProfile['locationPrivacy'] }>('/api/map/location/stop', {
      method: 'POST',
    });
    onUserUpdated({ ...currentUserRef.current, locationPrivacy: res.locationPrivacy });
    setStatusMessage('Ghost Mode enabled. Your live location has been cleared.');
  }

  async function handleSelectCategory(cat: MapCategoryFilter) {
    playTone('click');
    setCategory(cat);
    const data = await loadVenues(activeOrigin.lat, activeOrigin.lng, cat, '');
    if ((cat === 'cafe' || cat === 'restaurant' || cat === 'food') && data.venues.length > 0) {
      const nearest = [...data.venues]
        .map((v) => ({
          ...v,
          distanceKm: haversineKm(activeOrigin.lat, activeOrigin.lng, v.lat, v.lng),
        }))
        .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0))[0];
      setSelectedFriend(null);
      setSelectedVenue(nearest);
      mapRef.current?.setView([nearest.lat, nearest.lng], 16, { animate: true });
      const label =
        cat === 'cafe' ? 'cafes ☕' : cat === 'restaurant' ? 'restaurants 🍽️' : 'cafes & restaurants 🍴';
      setStatusMessage(
        `Showing nearby ${label} · Nearest: ${nearest.name} (${formatDistanceLabel(nearest.distanceKm)})`
      );
    }
  }

  async function handleSearchArea(e: React.FormEvent) {
    e.preventDefault();
    if (!searchQuery.trim()) {
      loadVenues(activeOrigin.lat, activeOrigin.lng, category, '');
      return;
    }
    try {
      const geo = await apiFetch<{ results: Array<{ name: string; lat: number; lng: number }> }>(
        `/api/map/geocode?q=${encodeURIComponent(searchQuery)}`
      );
      if (geo.results.length > 0) {
        const dest = geo.results[0];
        setCenter({ lat: dest.lat, lng: dest.lng });
        mapRef.current?.setView([dest.lat, dest.lng], 15, { animate: true });
        loadVenues(dest.lat, dest.lng, category, '');
        setStatusMessage(`Moved map to ${dest.name}`);
        return;
      }
    } catch {
      // fall back to local venue filter
    }
    loadVenues(activeOrigin.lat, activeOrigin.lng, category, searchQuery);
  }

  return (
    <div className={`relative w-full h-[calc(100vh-122px)] sm:h-[calc(100vh-68px)] overflow-hidden ${resolvedTheme === 'dark' ? 'pm-dark-tiles' : ''}`}>
      {/* Full-Screen Leaflet Map */}
      <div ref={mapContainerRef} className="w-full h-full" />

      {/* Tile Fallback Banner (only if tiles actually fail) */}
      {tileError && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[400] rounded-xl border border-amber-500/40 bg-[var(--pm-surface)] px-4 py-2 text-xs shadow-lg flex items-center gap-2">
          <span>Map tiles are loading slowly in this network.</span>
          <button
            type="button"
            onClick={() => {
              setTileError(false);
              tileLayerRef.current?.redraw();
            }}
            className="font-semibold text-pink-500 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Top Floating Search & Controls Bar */}
      <div className="absolute top-3 left-3 right-3 z-[400] flex flex-col gap-2 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2 pointer-events-auto">
          <form
            onSubmit={handleSearchArea}
            className="flex-1 min-w-[200px] max-w-md flex items-center gap-2 rounded-2xl border border-[var(--pm-border)] bg-[var(--pm-surface)]/95 px-3 py-2 shadow-lg"
          >
            <Search className="h-4 w-4 text-pink-500 shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search city, cafe, restaurant..."
              className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm outline-none"
            />
            <button
              type="submit"
              className="rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 px-3 py-1 text-xs font-semibold text-white cursor-pointer"
            >
              Go
            </button>
          </form>

          <button
            type="button"
            onClick={() => (sharingEnabled ? stopSharingLocation() : setConsentPromptOpen(true))}
            disabled={locationBusy}
            className={`inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2.5 text-xs font-semibold shadow-lg cursor-pointer ${
              sharingEnabled
                ? 'bg-emerald-500 text-white'
                : 'bg-gradient-to-r from-pink-500 to-violet-600 text-white'
            }`}
          >
            {sharingEnabled ? <EyeOff className="h-4 w-4" /> : <LocateFixed className="h-4 w-4" />}
            <span>
              {locationBusy ? 'Locating...' : sharingEnabled ? 'Live On (Ghost)' : 'Enable Live Location'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenAvatarStudio}
            className="inline-flex items-center gap-1.5 rounded-2xl border border-[var(--pm-border)] bg-[var(--pm-surface)]/95 px-3.5 py-2.5 text-xs font-semibold shadow-lg cursor-pointer"
          >
            <UserCircle2 className="h-4 w-4 text-violet-500" />
            <span>3D Avatar</span>
          </button>
        </div>

        {/* Category Filter Tabs & Quick City Jump */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 pointer-events-auto">
          {CATEGORY_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => handleSelectCategory(t.id)}
              className={`shrink-0 inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold shadow-sm border cursor-pointer ${
                category === t.id
                  ? 'border-pink-500 bg-gradient-to-r from-pink-500 to-violet-600 text-white'
                  : 'border-[var(--pm-border)] bg-[var(--pm-surface)]/95'
              }`}
            >
              <span>{t.emoji}</span>
              <span>{t.label}</span>
            </button>
          ))}
          <span className="text-[10px] font-semibold text-[var(--pm-text-muted)] px-1 shrink-0">Explore:</span>
          {[
            { label: 'Mumbai', lat: 19.076, lng: 72.8777 },
            { label: 'Bengaluru', lat: 12.9716, lng: 77.5946 },
            { label: 'Delhi', lat: 28.6139, lng: 77.209 },
            { label: 'Goa', lat: 15.2993, lng: 74.124 },
          ].map((city) => (
            <button
              key={city.label}
              type="button"
              onClick={() => {
                setCenter({ lat: city.lat, lng: city.lng });
                mapRef.current?.setView([city.lat, city.lng], 15, { animate: true });
                loadVenues(city.lat, city.lng, category, '');
                setStatusMessage(`Exploring nearby places in ${city.label}`);
              }}
              className="shrink-0 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface)]/95 px-2.5 py-1.5 text-xs font-medium hover:border-pink-500/60 cursor-pointer shadow-sm"
            >
              {city.label}
            </button>
          ))}
        </div>

        {(statusMessage || locationBlocked || sharingEnabled) && (
          <div className="self-start flex flex-wrap items-center gap-2 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface)]/95 px-3 py-1.5 text-xs shadow pointer-events-auto">
            {sharingEnabled && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {liveAreaName ? `Live · ${liveAreaName}` : 'Live GPS'}
              </span>
            )}
            <span>
              {statusMessage ||
                (liveSource === 'osm'
                  ? `Showing ${venuesWithDistance.length} real nearby places`
                  : `Showing ${venuesWithDistance.length} nearby places`)}
            </span>
            {sharingEnabled && userLiveCoords && (
              <button
                type="button"
                onClick={async () => {
                  playTone('click');
                  mapRef.current?.setView([userLiveCoords.lat, userLiveCoords.lng], 15, { animate: true });
                  const data = await loadVenues(userLiveCoords.lat, userLiveCoords.lng, category, '', true);
                  setStatusMessage(summarizeNearbyFood(data.venues, data.areaName));
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
              >
                <LocateFixed className="h-3 w-3" />
                <span>Near Me</span>
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                playTone('click');
                const data = await loadVenues(activeOrigin.lat, activeOrigin.lng, category, searchQuery, true);
                setStatusMessage(summarizeNearbyFood(data.venues, data.areaName));
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--pm-border)] px-2 py-0.5 text-[11px] font-semibold hover:border-pink-500/60 cursor-pointer"
            >
              <RefreshCw className={`h-3 w-3 ${loadingVenues ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            {locationBlocked && !sharingEnabled && (
              <button
                type="button"
                onClick={enableLiveAtMapCenter}
                className="rounded-lg bg-gradient-to-r from-pink-500 to-violet-600 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
              >
                Use Current Map Area
              </button>
            )}
          </div>
        )}
      </div>

      {/* Bottom Friends Carousel & Nearby Places Tray */}
      <div className="absolute bottom-3 left-3 right-3 z-[400] flex flex-col gap-2 pointer-events-none">
        {/* Nearby Real Venues Quick Strip sorted by live distance */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 pointer-events-auto">
          {loadingVenues && (
            <div className="rounded-2xl bg-[var(--pm-surface)]/95 px-3.5 py-2 text-xs shadow border border-[var(--pm-border)]">
              Finding nearby cafes &amp; restaurants...
            </div>
          )}
          {venuesWithDistance.slice(0, 10).map((v) => {
            const selected = activeSelectedVenue?.id === v.id;
            const icon = v.category === 'cafe' ? '☕' : v.category === 'restaurant' ? '🍽️' : v.category === 'mall' ? '🛍️' : '🌳';
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => {
                  playTone('click');
                  setSelectedFriend(null);
                  setSelectedVenue(v);
                  mapRef.current?.setView([v.lat, v.lng], 16, { animate: true });
                }}
                className={`shrink-0 rounded-2xl border px-3.5 py-2 text-left shadow-md cursor-pointer flex items-center gap-2.5 transition-colors ${
                  selected
                    ? 'border-pink-500 bg-gradient-to-r from-pink-500 to-violet-600 text-white'
                    : 'border-[var(--pm-border)] bg-[var(--pm-surface)]/95 hover:border-pink-500'
                }`}
              >
                <span className="text-base shrink-0">{icon}</span>
                <div className="max-w-[175px]">
                  <div className="text-xs font-bold truncate">{v.name}</div>
                  <div className={`text-[10px] font-mono-num ${selected ? 'text-white/90' : 'text-[var(--pm-text-muted)]'}`}>
                    {formatDistanceLabel(v.distanceKm)} {sharingEnabled ? 'from you' : 'away'} · {formatWalkEta(v.distanceKm)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Friends Carousel */}
        <div className="rounded-2xl border border-[var(--pm-border)] bg-[var(--pm-surface)]/95 p-2.5 shadow-xl pointer-events-auto flex items-center gap-3 overflow-x-auto no-scrollbar">
          <div className="shrink-0 px-2 border-r border-[var(--pm-border)]">
            <div className="text-[11px] font-bold">Friends</div>
            <div className="text-[10px] text-[var(--pm-text-muted)]">
              {sharingEnabled ? 'Live On' : 'Ghost Mode'}
            </div>
          </div>
          {friends.length === 0 ? (
            <span className="text-xs text-[var(--pm-text-muted)]">Match with explorers to see friends here.</span>
          ) : (
            friends.map((f) => (
              <button
                key={f.userId}
                type="button"
                onClick={() => {
                  setSelectedVenue(null);
                  setSelectedFriend(f);
                  if (f.locationShared && f.lat != null && f.lng != null) {
                    mapRef.current?.setView([f.lat, f.lng], 16, { animate: true });
                  }
                }}
                className="shrink-0 flex items-center gap-2 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-2.5 py-1.5 cursor-pointer hover:border-pink-500/50"
              >
                <img src={f.photo} alt={f.name} className="h-8 w-8 rounded-full object-cover" />
                <div className="text-left">
                  <div className="text-xs font-semibold flex items-center gap-1">
                    <span>{f.name}</span>
                    <span>{f.activityStatus.emoji}</span>
                  </div>
                  <div className="text-[10px] text-[var(--pm-text-muted)]">
                    {f.locationShared ? 'Live on map' : f.online ? 'Online · Ghost' : 'Offline'}
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      {/* Selected Cafe / Restaurant / Venue Drawer with Live Distance & Drop Zones Preview */}
      {activeSelectedVenue && (
        <div className="absolute bottom-36 left-1/2 -translate-x-1/2 z-[450] w-[92vw] max-w-md rounded-3xl border border-pink-500/40 bg-[var(--pm-surface)] p-4 shadow-2xl space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-pink-500 capitalize flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5" />
                <span>
                  {activeSelectedVenue.category} · {activeSelectedVenue.source === 'osm' ? 'Nearby Real Place' : 'Nearby Venue'}
                </span>
              </div>
              <h4 className="font-display text-lg font-bold truncate">{activeSelectedVenue.name}</h4>
              <p className="text-xs text-[var(--pm-text-muted)] truncate">{activeSelectedVenue.address}</p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedVenue(null)}
              className="h-8 w-8 rounded-lg bg-[var(--pm-surface-muted)] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-2xl bg-[var(--pm-surface-muted)] px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2 font-semibold">
              <Navigation className="h-4 w-4 text-emerald-500 shrink-0" />
              <span className="font-mono-num">
                {formatDistanceLabel(activeSelectedVenue.distanceKm)}{' '}
                {sharingEnabled ? 'from your live location' : 'from map center'}
              </span>
            </div>
            <span className="text-[11px] text-[var(--pm-text-muted)] font-mono-num shrink-0">
              {formatWalkEta(activeSelectedVenue.distanceKm)}
            </span>
          </div>

          <div className="text-[11px] text-[var(--pm-text-muted)] leading-relaxed">
            <strong>Drop Zones Ready:</strong> Table Drop ☕ · Center Stage ✨ · Lounge Corner 🛋️ · Entrance Mat 💖 — drag &amp; drop both <strong>3D items</strong> and <strong>2D stickers</strong> inside!
          </div>

          <button
            type="button"
            onClick={() => setActive3DVenue(activeSelectedVenue)}
            className="w-full rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 py-2.5 text-sm font-semibold text-white cursor-pointer flex items-center justify-center gap-2 shadow-md"
          >
            <Box className="h-4 w-4" />
            <span>Open &amp; Drag-Drop 3D / 2D Items</span>
          </button>
        </div>
      )}

      {/* Selected Friend Profile Card */}
      {selectedFriend && (
        <div className="absolute bottom-36 left-1/2 -translate-x-1/2 z-[450] w-[92vw] max-w-sm rounded-3xl border border-violet-500/40 bg-[var(--pm-surface)] p-4 shadow-2xl space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <img
                src={selectedFriend.photo}
                alt={selectedFriend.name}
                className="h-12 w-12 rounded-2xl object-cover"
              />
              <div>
                <h4 className="font-display text-base font-bold">
                  {selectedFriend.name}, {selectedFriend.age}
                </h4>
                <div className="text-xs text-[var(--pm-text-muted)]">
                  {selectedFriend.activityStatus.emoji} {selectedFriend.activityStatus.label}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedFriend(null)}
              className="h-8 w-8 rounded-lg bg-[var(--pm-surface-muted)] flex items-center justify-center cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="text-xs text-[var(--pm-text-muted)]">
            {selectedFriend.locationShared
              ? `Sharing live approximate location · Updated ${new Date(selectedFriend.locationUpdatedAt || Date.now()).toLocaleTimeString()}`
              : 'Currently in Ghost Mode (location hidden)'}
          </div>
        </div>
      )}

      {/* Explicit Live Location Consent Modal */}
      {consentPromptOpen && (
        <div className="fixed inset-0 z-[500] bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-6 space-y-4 shadow-2xl">
            <div className="h-12 w-12 rounded-2xl bg-pink-500/15 text-pink-500 flex items-center justify-center">
              <Shield className="h-6 w-6" />
            </div>
            <h3 className="font-display text-xl font-bold">Enable Live Location &amp; Nearby Places?</h3>
            <p className="text-xs sm:text-sm text-[var(--pm-text-muted)] leading-relaxed">
              Your coordinates are only shared while the app is open with mutually connected 18+ friends. Turning this on immediately shows live distances to nearby cafes, restaurants, malls, and parks so you can drag &amp; drop 3D and 2D items inside them.
            </p>
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={startForegroundLiveLocation}
                className="w-full rounded-xl bg-gradient-to-r from-pink-500 to-violet-600 py-2.5 text-sm font-semibold text-white cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Compass className="h-4 w-4" />
                <span>Allow GPS &amp; Show Nearby Cafes</span>
              </button>
              <button
                type="button"
                onClick={enableLiveAtMapCenter}
                className="w-full rounded-xl border border-pink-500/35 bg-pink-500/10 py-2.5 text-xs font-semibold text-pink-600 dark:text-pink-300 cursor-pointer"
              >
                Use Current Map Area (No GPS Prompt)
              </button>
              <button
                type="button"
                onClick={() => setConsentPromptOpen(false)}
                className="w-full rounded-xl border border-[var(--pm-border)] py-2 text-xs font-medium cursor-pointer"
              >
                Stay in Ghost Mode
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen 3D & 2D Drag-Drop Venue World */}
      {active3DVenue && (
        <VenueWorld3D
          venue={active3DVenue}
          distanceLabel={formatDistanceLabel(active3DVenue.distanceKm)}
          isLiveLocation={sharingEnabled}
          currentUser={currentUser}
          wsLastEvent={wsLastEvent}
          onPointsUpdated={onPointsUpdated}
          onClose={() => setActive3DVenue(null)}
        />
      )}
    </div>
  );
}
