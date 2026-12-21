import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Clapperboard,
  Compass,
  EyeOff,
  Flame,
  Footprints,
  Heart,
  Image as ImageIcon,
  Layers,
  List,
  LocateFixed,
  Mail,
  MapPin,
  Mic,
  Minus,
  Navigation,
  Pin,
  Plus,
  Search,
  Send,
  Shield,
  Sparkles,
  Trash2,
  UserCircle2,
  Users,
  Video,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { playTone } from '../lib/feedback';
import { VenueWorld3D } from './VenueWorld3D';
import type {
  FriendMapPresence,
  MapDropRecord,
  MapFootstepRecord,
  MapMemoryKind,
  MapMemoryRecord,
  MapReactionType,
  MapVisibility,
  MapVisitRecord,
  SocialMapVenue,
  UserProfile,
} from '../types';

interface SocialMapViewProps {
  currentUser: UserProfile;
  wsLastEvent: { event: string; payload: Record<string, unknown>; ts: number } | null;
  onUserUpdated: (user: UserProfile) => void;
  onOpenAvatarStudio: () => void;
  onPointsUpdated: (newPoints: number, badges?: string[]) => void;
}

type MapExperience = 'pookiematch' | 'snap';
type PookieTab = 'video_drop' | 'memories' | 'people';
type SnapTab = 'memories' | 'top_visited' | 'footsteps';

interface ClosetItem {
  id: string;
  name: string;
  emoji: string;
  isVip: boolean;
  price: number;
  points: number;
  unlocked: boolean;
}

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
  if (km == null || !Number.isFinite(km)) return '400 m';
  if (km < 1) return `${Math.max(15, Math.round(km * 1000))} m`;
  return `${km.toFixed(1)} km`;
}

function formatWalkEta(km?: number): string {
  if (km == null || !Number.isFinite(km)) return '5 min walk';
  if (km <= 2.5) return `~${Math.max(1, Math.round((km * 1000) / 80))} min walk`;
  return `~${Math.max(2, Math.round((km / 28) * 60))} min drive`;
}

export function SocialMapView({
  currentUser,
  wsLastEvent,
  onUserUpdated,
  onOpenAvatarStudio,
  onPointsUpdated,
}: SocialMapViewProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  // Dual-Mode Switcher: Primary "PookieMatch Map" (Video 2) & Secondary "Snap Map" (Video 3)
  const [mapExperience, setMapExperience] = useState<MapExperience>('pookiematch');
  const [pookieTab, setPookieTab] = useState<PookieTab>('memories');
  const [snapTab, setSnapTab] = useState<SnapTab>('memories');
  const [filter, setFilter] = useState<MapVisibility>('all');
  const [radiusKm, setRadiusKm] = useState<number>(4);

  const [center, setCenter] = useState<{ lat: number; lng: number }>(() => ({
    lat: currentUser.locationPrivacy.lastLat ?? 19.076,
    lng: currentUser.locationPrivacy.lastLng ?? 72.8777,
  }));
  const [venues, setVenues] = useState<SocialMapVenue[]>([]);
  const [friends, setFriends] = useState<FriendMapPresence[]>([]);
  const [memories, setMemories] = useState<Array<MapMemoryRecord & { distanceKm?: number }>>([]);
  const [drops, setDrops] = useState<Array<MapDropRecord & { distanceKm?: number }>>([]);
  const [closetItems, setClosetItems] = useState<ClosetItem[]>([]);
  const [footsteps, setFootsteps] = useState<MapFootstepRecord[]>([]);
  const [exploredPercent, setExploredPercent] = useState(0);
  const [visits, setVisits] = useState<MapVisitRecord[]>([]);
  const [placeContext, setPlaceContext] = useState<{
    city?: string;
    region?: string;
    tempC?: number | null;
  }>({ city: currentUser.city || 'Mumbai', tempC: null });

  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [selectedVenue, setSelectedVenue] = useState<SocialMapVenue | null>(null);
  const [active3DVenue, setActive3DVenue] = useState<SocialMapVenue | null>(null);
  const [selectedFriend, setSelectedFriend] = useState<FriendMapPresence | null>(null);
  const [selectedMemory, setSelectedMemory] = useState<MapMemoryRecord | null>(null);
  const [selectedDrop, setSelectedDrop] = useState<MapDropRecord | null>(null);
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [listModalOpen, setListModalOpen] = useState(false);
  const [placePickerOpen, setPlacePickerOpen] = useState(false);
  const [closetModalOpen, setClosetModalOpen] = useState(false);
  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);
  const [panelCollapsed, setPanelCollapsed] = useState(false);

  // Composer State
  const [memKind, setMemKind] = useState<MapMemoryKind>('note');
  const [memGiftKind, setMemGiftKind] = useState<'teddy' | 'flowers' | 'cat' | 'lamp'>('teddy');
  const [memTitle, setMemTitle] = useState('');
  const [memText, setMemText] = useState('');
  const [memMedia, setMemMedia] = useState<string | null>(null);
  const [memVisibility, setMemVisibility] = useState<MapVisibility>('matches');
  const [memBusy, setMemBusy] = useState(false);

  const [dropNote, setDropNote] = useState('');
  const [dropVisibility, setDropVisibility] = useState<MapVisibility>('all');
  const [dropBusy, setDropBusy] = useState(false);

  const [replyText, setReplyText] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);

  const [tileError, setTileError] = useState(false);
  const [locationBusy, setLocationBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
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

  const venuesWithDistance = useMemo(() => {
    return venues
      .map((v) => ({
        ...v,
        distanceKm: haversineKm(activeOrigin.lat, activeOrigin.lng, v.lat, v.lng),
      }))
      .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
  }, [venues, activeOrigin.lat, activeOrigin.lng]);

  const activeSelectedVenue = useMemo(() => {
    if (!selectedVenue) return venuesWithDistance[0] || null;
    return (
      venuesWithDistance.find((v) => v.id === selectedVenue.id) || {
        ...selectedVenue,
        distanceKm: haversineKm(activeOrigin.lat, activeOrigin.lng, selectedVenue.lat, selectedVenue.lng),
      }
    );
  }, [selectedVenue, venuesWithDistance, activeOrigin.lat, activeOrigin.lng]);

  const videoMemories = useMemo(
    () => memories.filter((m) => m.kind === 'video' || m.mediaDataUrl?.startsWith('data:video/')),
    [memories]
  );

  const loadMapCollections = useCallback(
    async (lat: number, lng: number) => {
      const qs = new URLSearchParams({
        lat: String(lat),
        lng: String(lng),
        radiusKm: String(radiusKm),
        filter,
      }).toString();

      const [vRes, fRes, mRes, dRes, cRes, fsRes, vsRes, ctxRes] = await Promise.all([
        apiFetch<{ venues: SocialMapVenue[] }>(`/api/map/venues?lat=${lat}&lng=${lng}&category=all`).catch(() => ({ venues: [] })),
        apiFetch<{ friends: FriendMapPresence[] }>('/api/map/friends').catch(() => ({ friends: [] })),
        apiFetch<{ memories: Array<MapMemoryRecord & { distanceKm?: number }> }>(`/api/map/memories?${qs}`).catch(() => ({ memories: [] })),
        apiFetch<{ drops: Array<MapDropRecord & { distanceKm?: number }> }>(`/api/map/drops?${qs}`).catch(() => ({ drops: [] })),
        apiFetch<{ items: ClosetItem[] }>('/api/map/closet').catch(() => ({ items: [] })),
        apiFetch<{ footsteps: MapFootstepRecord[]; exploredPercent?: number }>('/api/map/footsteps').catch(() => ({ footsteps: [], exploredPercent: 0 })),
        apiFetch<{ visits: MapVisitRecord[] }>('/api/map/visits').catch(() => ({ visits: [] })),
        apiFetch<{ city?: string; region?: string; tempC?: number | null }>(`/api/map/context?lat=${lat}&lng=${lng}`).catch(() => null),
      ]);

      setVenues(vRes.venues || []);
      setFriends(fRes.friends || []);
      setMemories(mRes.memories || []);
      setDrops(dRes.drops || []);
      setClosetItems(cRes.items || []);
      setFootsteps(fsRes.footsteps || []);
      setExploredPercent(Number(fsRes.exploredPercent || 0));
      setVisits(vsRes.visits || []);
      if (ctxRes?.city) setPlaceContext(ctxRes);
    },
    [radiusKm, filter]
  );

  useEffect(() => {
    void loadMapCollections(activeOrigin.lat, activeOrigin.lng);
  }, [loadMapCollections, activeOrigin.lat, activeOrigin.lng]);

  useEffect(() => {
    if (!wsLastEvent) return;
    const ev = wsLastEvent.event;
    const payload = wsLastEvent.payload;
    if (
      ev === 'map:friend_location' ||
      ev === 'map:friend_stopped' ||
      ev === 'map:friend_activity' ||
      ev === 'presence:update'
    ) {
      apiFetch<{ friends: FriendMapPresence[] }>('/api/map/friends')
        .then((r) => setFriends(r.friends))
        .catch(() => {});
    } else if (ev === 'map:memory_created' && payload.memory) {
      const m = payload.memory as MapMemoryRecord;
      setMemories((prev) => [m, ...prev.filter((x) => x.id !== m.id)]);
    } else if (ev === 'map:memory_updated' && payload.memory) {
      const m = payload.memory as MapMemoryRecord;
      setMemories((prev) => prev.map((x) => (x.id === m.id ? m : x)));
      setSelectedMemory((cur) => (cur?.id === m.id ? m : cur));
    } else if (ev === 'map:memory_deleted' && payload.memoryId) {
      setMemories((prev) => prev.filter((x) => x.id !== payload.memoryId));
      setSelectedMemory((cur) => (cur?.id === payload.memoryId ? null : cur));
    } else if (ev === 'map:drop_created' && payload.drop) {
      const d = payload.drop as MapDropRecord;
      setDrops((prev) => [d, ...prev.filter((x) => x.id !== d.id)]);
    } else if (ev === 'map:drop_updated' && payload.drop) {
      const d = payload.drop as MapDropRecord;
      setDrops((prev) => prev.map((x) => (x.id === d.id ? d : x)));
      setSelectedDrop((cur) => (cur?.id === d.id ? d : cur));
    }
  }, [wsLastEvent]);

  const tileTheme = mapExperience === 'snap' ? 'dark' : 'bright';

  // Initialize Leaflet interactive map (real OSM/Esri tiles, no API key watermark)
  useEffect(() => {
    const el = mapContainerRef.current;
    if (!el || mapRef.current) return;
    const map = L.map(el, {
      center: [center.lat, center.lng],
      zoom: 14,
      zoomControl: false,
    });
    const markersLayer = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersLayerRef.current = markersLayer;

    let errCount = 0;
    const layer = L.tileLayer(`/api/map/tiles/${tileTheme}/{z}/{x}/{y}`, {
      maxZoom: 19,
      attribution: '© OpenStreetMap · Esri · PookieMatch',
    });
    layer.on('tileerror', () => {
      errCount += 1;
      if (errCount > 6) setTileError(true);
    });
    layer.on('tileload', () => setTileError(false));
    layer.addTo(map);
    tileLayerRef.current = layer;

    const ro = new ResizeObserver(() => map.invalidateSize());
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

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !tileLayerRef.current) return;
    map.removeLayer(tileLayerRef.current);
    const nextLayer = L.tileLayer(`/api/map/tiles/${tileTheme}/{z}/{x}/{y}`, {
      maxZoom: 19,
      attribution: '© OpenStreetMap · Esri · PookieMatch',
    });
    nextLayer.addTo(map);
    tileLayerRef.current = nextLayer;
  }, [tileTheme]);

  // Render Map Markers for Current Mode
  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const isSnap = mapExperience === 'snap';

    // Purple radius circle in PookieMatch Map (matches VIDEO 2)
    if (!isSnap && (pookieTab === 'video_drop' || pookieTab === 'memories')) {
      L.circle([activeOrigin.lat, activeOrigin.lng], {
        radius: radiusKm * 1000,
        color: '#4338ca',
        weight: 2,
        fillColor: '#6366f1',
        fillOpacity: 0.1,
      }).addTo(layer);
    }

    // Footsteps trail dots when Snap Map Footsteps active
    if (isSnap && snapTab === 'footsteps') {
      for (const step of footsteps) {
        L.circleMarker([step.lat, step.lng], {
          radius: 5,
          color: '#a855f7',
          fillColor: '#c084fc',
          fillOpacity: 0.85,
          weight: 2,
        }).addTo(layer);
      }
    }

    // Venues & Drops
    const showVenues =
      (!isSnap && pookieTab === 'video_drop') || (isSnap && snapTab === 'top_visited');

    if (showVenues) {
      for (const v of venuesWithDistance) {
        const selected = activeSelectedVenue?.id === v.id;
        const icon = L.divIcon({
          className: 'pm-venue-pin',
          html: `<div style="padding:5px 10px;border-radius:999px;background:${
            selected ? '#db1459' : isSnap ? '#18181b' : '#ffffff'
          };color:${selected ? '#ffffff' : isSnap ? '#FFFC00' : '#18181b'};border:2px solid ${
            selected ? '#ffffff' : isSnap ? '#FFFC00' : '#db1459'
          };font-size:11px;font-weight:800;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,0.24);">${v.name.slice(0, 18)} · ${formatDistanceLabel(v.distanceKm)}</div>`,
          iconSize: [165, 30],
          iconAnchor: [82, 15],
        });
        const m = L.marker([v.lat, v.lng], { icon });
        m.on('click', () => {
          setSelectedFriend(null);
          setSelectedVenue(v);
          mapRef.current?.setView([v.lat, v.lng], 15, { animate: true });
        });
        m.addTo(layer);
      }

      for (const d of drops) {
        const icon = L.divIcon({
          className: 'pm-drop-pin',
          html: `<div style="width:44px;height:44px;border-radius:50%;background:#ffffff;border:3.5px solid #db1459;display:flex;align-items:center;justify-content:center;font-size:20px;box-shadow:0 6px 16px rgba(219,20,89,0.35);">${d.emoji || '⌚'}</div>`,
          iconSize: [44, 44],
          iconAnchor: [22, 22],
        });
        const dm = L.marker([d.lat, d.lng], { icon });
        dm.on('click', () => setSelectedDrop(d));
        dm.addTo(layer);
      }
    }

    // Memories markers
    if ((!isSnap && (pookieTab === 'memories' || pookieTab === 'video_drop')) || (isSnap && snapTab === 'memories')) {
      for (const mem of memories) {
        const isVid = mem.kind === 'video' || mem.mediaDataUrl?.startsWith('data:video/');
        const iconEmoji = isVid ? '🎬' : mem.kind === '3d_gift' ? '🎁' : mem.kind === 'photo' ? '📸' : mem.kind === 'voice' ? '🎙️' : '💌';
        const ringColor = isSnap ? '#FFFC00' : '#db1459';
        const icon = L.divIcon({
          className: 'pm-mem-pin',
          html: `<div style="position:relative;width:40px;height:40px;border-radius:50%;background:#ffffff;border:3px solid ${ringColor};display:flex;align-items:center;justify-content:center;font-size:18px;box-shadow:0 4px 12px rgba(0,0,0,0.25);">
            ${iconEmoji}
            <span style="position:absolute;top:-5px;right:-5px;background:#18181b;color:${ringColor};font-size:10px;font-weight:900;border-radius:999px;padding:1px 5px;">${mem.replies.length || 1}</span>
          </div>`,
          iconSize: [40, 40],
          iconAnchor: [20, 20],
        });
        const mm = L.marker([mem.lat, mem.lng], { icon });
        mm.on('click', () => setSelectedMemory(mem));
        mm.addTo(layer);
      }
    }

    // Current user blue dot or Snap Me marker
    const meIcon = L.divIcon({
      className: 'pm-me-pin',
      html: isSnap
        ? `<div style="display:flex;flex-direction:column;align-items:center;">
            <div style="width:42px;height:42px;border-radius:50%;border:3px solid #FFFC00;overflow:hidden;background:#18181b;box-shadow:0 4px 12px rgba(0,0,0,0.45);">
              <img src="${currentUser.photos[0]}" style="width:100%;height:100%;object-fit:cover;" />
            </div>
            <div style="padding:1px 7px;border-radius:999px;background:#111827;color:#4ade80;font-size:10px;font-weight:800;margin-top:2px;">Me now</div>
          </div>`
        : `<div style="width:18px;height:18px;border-radius:50%;background:#2563eb;border:3px solid #ffffff;box-shadow:0 2px 8px rgba(37,99,235,0.55);"></div>`,
      iconSize: isSnap ? [64, 64] : [18, 18],
      iconAnchor: isSnap ? [32, 32] : [9, 9],
    });
    L.marker([activeOrigin.lat, activeOrigin.lng], { icon: meIcon }).addTo(layer);

    // Authorized Friend Avatars
    for (const f of friends) {
      if (!f.locationShared || f.lat == null || f.lng == null) continue;
      const borderCol = isSnap ? '#FFFC00' : '#db1459';
      const fIcon = L.divIcon({
        className: 'pm-friend-pin',
        html: `<div style="display:flex;flex-direction:column;align-items:center;">
          <div style="position:relative;width:44px;height:44px;border-radius:50%;border:3px solid ${borderCol};overflow:hidden;background:#fff;box-shadow:0 4px 12px rgba(0,0,0,0.28);">
            <img src="${f.photo}" style="width:100%;height:100%;object-fit:cover;" />
            <span style="position:absolute;bottom:0;right:0;width:10px;height:10px;border-radius:50%;background:${f.online ? '#22c55e' : '#71717a'};border:2px solid #fff;"></span>
          </div>
          <div style="padding:2px 8px;border-radius:999px;background:#18181b;color:#ffffff;font-size:10px;font-weight:800;margin-top:2px;">${f.name}</div>
        </div>`,
        iconSize: [80, 66],
        iconAnchor: [40, 33],
      });
      const fm = L.marker([f.lat, f.lng], { icon: fIcon });
      fm.on('click', () => setSelectedFriend(f));
      fm.addTo(layer);
    }
  }, [
    mapExperience,
    pookieTab,
    snapTab,
    radiusKm,
    venuesWithDistance,
    activeSelectedVenue,
    activeOrigin.lat,
    activeOrigin.lng,
    drops,
    memories,
    friends,
    footsteps,
    currentUser,
  ]);

  async function publishCoords(lat: number, lng: number, isInitial = false) {
    setCenter({ lat, lng });
    if (isInitial) mapRef.current?.setView([lat, lng], 14, { animate: true });
    const res = await apiFetch<{ locationPrivacy: UserProfile['locationPrivacy'] }>('/api/map/location', {
      method: 'POST',
      body: JSON.stringify({ lat, lng, consentGranted: true, expiresInMinutes: 60 }),
    });
    onUserUpdated({ ...currentUserRef.current, locationPrivacy: res.locationPrivacy });
    await loadMapCollections(lat, lng);
  }

  async function startForegroundLiveLocation() {
    setPrivacyModalOpen(false);
    if (!navigator.geolocation) {
      setStatusMessage('GPS unavailable in browser — using map center.');
      return;
    }
    setLocationBusy(true);
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: false, timeout: 8000 })
      );
      await publishCoords(pos.coords.latitude, pos.coords.longitude, true);
      setStatusMessage('Live GPS sharing active.');
      if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = navigator.geolocation.watchPosition(
        (p) => void publishCoords(p.coords.latitude, p.coords.longitude),
        () => {},
        { enableHighAccuracy: false, maximumAge: 15000, timeout: 15000 }
      );
    } catch {
      setStatusMessage('Location permission denied or timed out. Staying in Ghost Mode.');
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
    setStatusMessage('Ghost Mode ON — location stopped.');
  }

  async function updatePrivacyRule(patch: {
    shareMode?: 'all_friends' | 'selected_friends';
    footstepsEnabled?: boolean;
  }) {
    const res = await apiFetch<{ user: UserProfile }>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify({
        locationPrivacy: { ...currentUser.locationPrivacy, ...patch },
      }),
    });
    onUserUpdated(res.user);
  }

  async function handleSearchArea(e: React.FormEvent) {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    try {
      const geo = await apiFetch<{ results: Array<{ name: string; lat: number; lng: number }> }>(
        `/api/map/geocode?q=${encodeURIComponent(searchQuery)}`
      );
      if (geo.results[0]) {
        const dest = geo.results[0];
        setCenter({ lat: dest.lat, lng: dest.lng });
        mapRef.current?.setView([dest.lat, dest.lng], 14, { animate: true });
        setSearchOpen(false);
        void loadMapCollections(dest.lat, dest.lng);
      }
    } catch {
      // ignore
    }
  }

  async function handleLeaveMemory(e: React.FormEvent) {
    e.preventDefault();
    setMemBusy(true);
    try {
      const res = await apiFetch<{ memory: MapMemoryRecord }>('/api/map/memories', {
        method: 'POST',
        body: JSON.stringify({
          kind: memKind,
          giftKind: memKind === '3d_gift' ? memGiftKind : undefined,
          title: memTitle.trim() || undefined,
          text: memText.trim() || (memKind === '3d_gift' ? `Left a ${memGiftKind} gift for you!` : ''),
          mediaDataUrl: memMedia || undefined,
          lat: activeOrigin.lat,
          lng: activeOrigin.lng,
          visibility: memVisibility,
        }),
      });
      setMemories((prev) => [res.memory, ...prev]);
      setLeaveModalOpen(false);
      setMemTitle('');
      setMemText('');
      setMemMedia(null);
      playTone('collect');
    } finally {
      setMemBusy(false);
    }
  }

  async function handleDropClosetItem(item: ClosetItem) {
    setDropBusy(true);
    try {
      const res = await apiFetch<{ drop: MapDropRecord; points: number }>('/api/map/drops', {
        method: 'POST',
        body: JSON.stringify({
          catalogId: item.id,
          lat: activeSelectedVenue?.lat ?? activeOrigin.lat,
          lng: activeSelectedVenue?.lng ?? activeOrigin.lng,
          venueId: activeSelectedVenue?.id,
          venueName: activeSelectedVenue?.name,
          note: dropNote.trim() || `Someone hid a ${item.name} here`,
          visibility: dropVisibility,
        }),
      });
      setDrops((prev) => [res.drop, ...prev]);
      onPointsUpdated(res.points);
      setClosetModalOpen(false);
      setDropNote('');
      playTone('collect');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Unable to drop item');
    } finally {
      setDropBusy(false);
    }
  }

  async function reactToEntry(type: 'memory' | 'drop', id: string, reaction: MapReactionType) {
    const endpoint = type === 'memory' ? `/api/map/memories/${id}/react` : `/api/map/drops/${id}/react`;
    const res = await apiFetch<{ memory?: MapMemoryRecord; drop?: MapDropRecord }>(endpoint, {
      method: 'POST',
      body: JSON.stringify({ reaction }),
    });
    if (res.memory) {
      setMemories((prev) => prev.map((m) => (m.id === id ? res.memory! : m)));
      setSelectedMemory(res.memory);
    }
    if (res.drop) {
      setDrops((prev) => prev.map((d) => (d.id === id ? res.drop! : d)));
      setSelectedDrop(res.drop);
    }
  }

  async function sendEntryReply(type: 'memory' | 'drop', id: string) {
    if (!replyText.trim() || replyBusy) return;
    setReplyBusy(true);
    try {
      const endpoint = type === 'memory' ? `/api/map/memories/${id}/reply` : `/api/map/drops/${id}/reply`;
      const res = await apiFetch<{ memory?: MapMemoryRecord; drop?: MapDropRecord }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ text: replyText.trim() }),
      });
      setReplyText('');
      if (res.memory) {
        setMemories((prev) => prev.map((m) => (m.id === id ? res.memory! : m)));
        setSelectedMemory(res.memory);
      }
      if (res.drop) {
        setDrops((prev) => prev.map((d) => (d.id === id ? res.drop! : d)));
        setSelectedDrop(res.drop);
      }
    } finally {
      setReplyBusy(false);
    }
  }

  const activeDetail = selectedMemory
    ? { type: 'memory' as const, entry: selectedMemory }
    : selectedDrop
    ? { type: 'drop' as const, entry: selectedDrop }
    : null;

  const isSnap = mapExperience === 'snap';
  const venueDropMatch = activeSelectedVenue
    ? drops.find((d) => d.venueId === activeSelectedVenue.id) || drops[0] || null
    : drops[0] || null;

  return (
    <div className={`relative w-full h-[calc(100vh-122px)] sm:h-[calc(100vh-64px)] overflow-hidden ${isSnap ? 'bg-[#121826] text-white' : 'bg-[#f4f1ea] text-zinc-900'}`}>
      <div ref={mapContainerRef} className="w-full h-full" />

      {tileError && (
        <div className="absolute top-28 left-1/2 -translate-x-1/2 z-[410] rounded-full bg-black text-white px-4 py-1.5 text-xs font-bold shadow-lg">
          Map tiles loading slowly ·{' '}
          <button type="button" onClick={() => tileLayerRef.current?.redraw()} className="underline cursor-pointer text-pink-400">
            Retry
          </button>
        </div>
      )}

      {/* TOP NAVIGATION OVERLAY */}
      <div className="absolute top-3 left-3 right-3 z-[400] flex flex-col items-center gap-2 pointer-events-none">
        {/* Dual-Mode Switcher + City/Weather */}
        <div className="w-full max-w-2xl flex items-center justify-between gap-2 pointer-events-auto flex-wrap">
          <div className={`inline-flex items-center rounded-full p-1 shadow-md border ${isSnap ? 'bg-zinc-900/95 border-white/15' : 'bg-white/95 border-black/10'}`}>
            <button
              type="button"
              onClick={() => setMapExperience('pookiematch')}
              className={`rounded-full px-3.5 py-1.5 text-xs font-extrabold cursor-pointer transition-all ${
                mapExperience === 'pookiematch'
                  ? 'bg-[#db1459] text-white shadow'
                  : isSnap
                  ? 'text-zinc-300 hover:text-white'
                  : 'text-zinc-700 hover:bg-zinc-100'
              }`}
            >
              PookieMatch Map
            </button>
            <button
              type="button"
              onClick={() => setMapExperience('snap')}
              className={`rounded-full px-3.5 py-1.5 text-xs font-extrabold cursor-pointer transition-all flex items-center gap-1 ${
                mapExperience === 'snap'
                  ? 'bg-[#FFFC00] text-black shadow'
                  : isSnap
                  ? 'text-zinc-300 hover:text-white'
                  : 'text-zinc-700 hover:bg-zinc-100'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Snap Map</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {isSnap && (
              <div className="rounded-full bg-zinc-900/90 border border-white/15 px-3 py-1.5 text-xs font-bold text-white shadow flex items-center gap-1.5">
                <span>{placeContext.city || currentUser.city}</span>
                {placeContext.tempC != null && <span className="text-[#FFFC00]">{placeContext.tempC}°C</span>}
              </div>
            )}
            <button
              type="button"
              onClick={onOpenAvatarStudio}
              className={`h-9 w-9 rounded-full border flex items-center justify-center shadow-md cursor-pointer ${
                isSnap ? 'bg-zinc-900 border-white/20 text-white' : 'bg-white border-black/15 text-zinc-900'
              }`}
              title="3D Avatar Studio"
            >
              <UserCircle2 className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setClosetModalOpen(true)}
              className={`rounded-full border px-3 py-1.5 text-xs font-extrabold flex items-center gap-1.5 shadow-md cursor-pointer ${
                isSnap ? 'bg-zinc-900 border-white/20 text-white' : 'bg-white border-black/10 text-zinc-900'
              }`}
            >
              <span className="h-4 w-4 rounded-full bg-amber-400 text-black inline-flex items-center justify-center text-[10px]">♥</span>
              <span>{currentUser.points}</span>
            </button>
          </div>
        </div>

        {/* Mode-Specific Tabs */}
        {!isSnap ? (
          <>
            {/* VIDEO 2 Top Rounded Pill Bar: Video Drop | Memories | People */}
            <div className="w-full max-w-md flex items-center rounded-full bg-white/95 border border-black/10 p-1 shadow-lg pointer-events-auto">
              {(
                [
                  { id: 'video_drop', label: 'Video Drop', icon: Clapperboard },
                  { id: 'memories', label: 'Memories', icon: Mail },
                  { id: 'people', label: 'People', icon: Users },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                const active = pookieTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setPookieTab(t.id)}
                    className={`flex-1 flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-extrabold cursor-pointer transition-colors ${
                      active ? 'bg-zinc-100 text-zinc-950 shadow-sm' : 'text-zinc-600 hover:bg-zinc-50'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            {/* VIDEO 2 Filter Row */}
            <div className="flex items-center gap-1.5 pointer-events-auto flex-wrap justify-center">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'us_two', label: 'Us two' },
                  { id: 'matches', label: 'Matches' },
                  { id: 'mine', label: 'Mine' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilter(f.id)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-bold shadow-sm cursor-pointer border transition-colors ${
                    filter === f.id
                      ? 'bg-[#db1459] text-white border-[#db1459]'
                      : 'bg-white/95 text-zinc-800 border-black/10'
                  }`}
                >
                  {f.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setSearchOpen((v) => !v)}
                className="rounded-full bg-white/95 border border-black/10 px-3 py-1.5 text-xs font-bold flex items-center gap-1 shadow-sm cursor-pointer"
              >
                <Search className="h-3.5 w-3.5" /> Search
              </button>
              <button
                type="button"
                onClick={() => setPrivacyModalOpen(true)}
                className={`rounded-full px-3 py-1.5 text-xs font-bold border shadow-sm cursor-pointer flex items-center gap-1 ${
                  sharingEnabled ? 'bg-emerald-500 text-white border-emerald-600' : 'bg-white/95 text-zinc-800 border-black/10'
                }`}
              >
                {sharingEnabled ? <LocateFixed className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                <span>{sharingEnabled ? 'Live On' : 'Ghost'}</span>
              </button>
            </div>
          </>
        ) : (
          /* VIDEO 3 Snap Map Pills: Memories | Top visited | Footsteps */
          <div className="w-full max-w-xl flex items-center justify-center gap-2 pointer-events-auto flex-wrap">
            {(
              [
                { id: 'memories', label: 'Memories', icon: ImageIcon },
                { id: 'top_visited', label: 'Top visited', icon: Flame },
                { id: 'footsteps', label: 'Footsteps', icon: Footprints },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = snapTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSnapTab(t.id)}
                  className={`rounded-full px-4 py-1.5 text-xs font-extrabold flex items-center gap-1.5 shadow cursor-pointer border ${
                    active
                      ? 'bg-[#FFFC00] text-black border-[#FFFC00]'
                      : 'bg-zinc-900/90 text-white border-white/15'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {searchOpen && (
          <form onSubmit={handleSearchArea} className="w-full max-w-sm flex gap-1.5 bg-white text-black p-1.5 rounded-full border border-black/15 shadow-lg pointer-events-auto">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search city or neighborhood..."
              className="flex-1 bg-transparent px-3 text-xs font-medium outline-none"
            />
            <button type="submit" className="rounded-full bg-[#db1459] text-white px-4 py-1.5 text-xs font-bold cursor-pointer">
              Go
            </button>
          </form>
        )}

        {statusMessage && (
          <div className="rounded-full bg-zinc-900 text-white px-3.5 py-1 text-[11px] font-bold shadow pointer-events-auto">
            {statusMessage}
          </div>
        )}
      </div>

      {/* RIGHT-SIDE FLOATING MAP CONTROLS */}
      <div className="absolute right-3 top-1/2 -translate-y-1/2 z-[400] flex flex-col gap-2">
        <button
          type="button"
          onClick={() => setSearchOpen((v) => !v)}
          title="Search places"
          className={`h-10 w-10 rounded-full shadow-lg border flex items-center justify-center cursor-pointer ${
            isSnap ? 'bg-zinc-900/90 border-white/15 text-white' : 'bg-white border-black/10 text-zinc-800'
          }`}
        >
          <Search className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.zoomIn()}
          title="Zoom in"
          className={`h-10 w-10 rounded-full shadow-lg border flex items-center justify-center cursor-pointer ${
            isSnap ? 'bg-zinc-900/90 border-white/15 text-white' : 'bg-white border-black/10 text-zinc-800'
          }`}
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.zoomOut()}
          title="Zoom out"
          className={`h-10 w-10 rounded-full shadow-lg border flex items-center justify-center cursor-pointer ${
            isSnap ? 'bg-zinc-900/90 border-white/15 text-white' : 'bg-white border-black/10 text-zinc-800'
          }`}
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setPrivacyModalOpen(true)}
          title="Ghost Mode & Privacy"
          className={`h-10 w-10 rounded-full shadow-lg border flex items-center justify-center cursor-pointer ${
            isSnap ? 'bg-zinc-900/90 border-white/15 text-[#FFFC00]' : 'bg-white border-black/10 text-zinc-800'
          }`}
        >
          <Shield className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            if (sharingEnabled) mapRef.current?.setView([activeOrigin.lat, activeOrigin.lng], 15, { animate: true });
            else void startForegroundLiveLocation();
          }}
          title="My Current Location"
          className={`h-11 w-11 rounded-full shadow-lg border flex items-center justify-center cursor-pointer ${
            isSnap ? 'bg-[#FFFC00] border-black text-black' : 'bg-white border-black/10 text-zinc-900'
          }`}
        >
          <LocateFixed className="h-5 w-5" />
        </button>
      </div>

      {/* BOTTOM FLOATING PANEL */}
      {!isSnap ? (
        /* VIDEO 2 POOKIEMATCH FLOATING WHITE CARD */
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-[400] w-[94vw] max-w-lg rounded-3xl bg-white text-zinc-900 border border-black/10 p-4 shadow-2xl space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">
              {pookieTab === 'video_drop' ? 'Video & 3D Drops' : pookieTab === 'memories' ? 'Memories' : 'Nearby People'}
            </span>
            <button
              type="button"
              onClick={() => setPanelCollapsed((v) => !v)}
              className="text-xs font-bold text-zinc-500 cursor-pointer"
            >
              {panelCollapsed ? 'Expand' : 'Minimize'}
            </button>
          </div>

          {!panelCollapsed && (
            <>
              {pookieTab === 'memories' && (
                <>
                  <div className="flex items-start gap-3">
                    <div className="h-9 w-9 rounded-xl bg-pink-50 border border-pink-200 flex items-center justify-center shrink-0">
                      <Mail className="h-4 w-4 text-[#db1459]" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="text-sm font-extrabold">
                        {memories.length === 0 ? 'No memories around you yet' : `${memories.length} memories around you`}
                      </h3>
                      <p className="text-xs text-zinc-500">
                        Leave something here for a match. They find it when they walk by.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 text-xs">
                    <span className="font-bold text-zinc-600 shrink-0">Radius: {radiusKm} km</span>
                    <input
                      type="range"
                      min={1}
                      max={25}
                      value={radiusKm}
                      onChange={(e) => setRadiusKm(Number(e.target.value))}
                      className="flex-1 accent-[#db1459] cursor-pointer"
                    />
                  </div>

                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => setLeaveModalOpen(true)}
                      className="w-full rounded-full bg-[#db1459] text-white py-3 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer shadow-md"
                    >
                      <Plus className="h-4 w-4" />
                      <span>Leave a memory</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setListModalOpen(true)}
                      className="w-full py-1.5 text-xs font-bold text-zinc-700 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <List className="h-3.5 w-3.5" />
                      <span>See as a list ({memories.length})</span>
                    </button>
                  </div>
                </>
              )}

              {pookieTab === 'video_drop' && (
                <>
                  {activeSelectedVenue ? (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-base font-extrabold truncate">{activeSelectedVenue.name}</h3>
                          <div className="flex items-center gap-1.5 mt-1 text-[11px] font-bold">
                            <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 uppercase text-[#db1459]">
                              {activeSelectedVenue.category}
                            </span>
                            <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-zinc-700">
                              {formatDistanceLabel(activeSelectedVenue.distanceKm)} · {formatWalkEta(activeSelectedVenue.distanceKm)}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPlacePickerOpen(true)}
                          className="rounded-full bg-[#db1459] text-white px-3.5 py-2 text-xs font-extrabold shrink-0 cursor-pointer"
                        >
                          + Drop
                        </button>
                      </div>

                      <div className="rounded-2xl bg-[#2b1fd9] text-white p-3.5 flex items-center gap-3">
                        <span className="text-2xl">{venueDropMatch?.emoji || '🎬'}</span>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-extrabold truncate">
                            {venueDropMatch
                              ? `${venueDropMatch.ownerName} hid ${venueDropMatch.itemName} here`
                              : `${videoMemories.length} Video Drops · ${venues.length} places nearby`}
                          </div>
                          <div className="text-[11px] text-white/80">
                            {venueDropMatch ? venueDropMatch.note : 'Enter the 3D venue room to hunt items or leave a video drop'}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 text-xs">
                        <span className="font-bold text-zinc-600 shrink-0">{radiusKm} km</span>
                        <input
                          type="range"
                          min={1}
                          max={25}
                          value={radiusKm}
                          onChange={(e) => setRadiusKm(Number(e.target.value))}
                          className="flex-1 accent-[#db1459] cursor-pointer"
                        />
                      </div>

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setActive3DVenue(activeSelectedVenue)}
                          className="flex-1 rounded-full bg-[#db1459] text-white py-2.5 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Search className="h-3.5 w-3.5" />
                          <span>Go inside and hunt</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMemKind('video');
                            setLeaveModalOpen(true);
                          }}
                          className="rounded-full border border-zinc-300 px-3.5 py-2.5 text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Video className="h-3.5 w-3.5 text-[#db1459]" />
                          <span>Add Video Drop</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-xs text-zinc-600">Search a neighborhood or enable GPS to load nearby venues &amp; drops.</p>
                      <button
                        type="button"
                        onClick={() => setPlacePickerOpen(true)}
                        className="w-full rounded-full bg-[#db1459] text-white py-2.5 text-xs font-extrabold cursor-pointer"
                      >
                        + Drop an item
                      </button>
                    </div>
                  )}
                </>
              )}

              {pookieTab === 'people' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-extrabold">People &amp; Shared Locations</h3>
                    <button
                      type="button"
                      onClick={() => setPrivacyModalOpen(true)}
                      className="text-[11px] font-bold rounded-full bg-zinc-100 px-2.5 py-1 cursor-pointer"
                    >
                      {sharingEnabled ? 'Live On' : 'Ghost Mode'}
                    </button>
                  </div>
                  <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                    {friends.length === 0 ? (
                      <p className="text-xs text-zinc-500">Match with explorers to see nearby friends.</p>
                    ) : (
                      friends.map((f) => (
                        <button
                          key={f.userId}
                          type="button"
                          onClick={() => {
                            setSelectedFriend(f);
                            if (f.locationShared && f.lat != null && f.lng != null) {
                              mapRef.current?.setView([f.lat, f.lng], 15, { animate: true });
                            }
                          }}
                          className="shrink-0 flex items-center gap-2 rounded-2xl border border-zinc-200 bg-zinc-50 px-3 py-2 cursor-pointer"
                        >
                          <img src={f.photo} alt={f.name} className="h-9 w-9 rounded-full object-cover border-2 border-[#db1459]" />
                          <div className="text-left">
                            <div className="text-xs font-extrabold">{f.name}</div>
                            <div className="text-[10px] text-zinc-500">
                              {f.locationShared && f.lat != null && f.lng != null
                                ? `${formatDistanceLabel(haversineKm(activeOrigin.lat, activeOrigin.lng, f.lat, f.lng))} away`
                                : f.online
                                ? 'Online · Ghost'
                                : 'Offline'}
                            </div>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        /* VIDEO 3 SNAP MAP BOTTOM CAROUSEL + DARK DRAWER */
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-[400] w-[95vw] max-w-2xl space-y-2">
          {snapTab === 'footsteps' && (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-violet-700 text-white px-3 py-1 text-xs font-extrabold shadow-lg">
              <Footprints className="h-3.5 w-3.5" />
              <span>{exploredPercent.toFixed(1)}% explored</span>
            </div>
          )}

          {/* Friends Horizontal Carousel */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              className="h-12 w-12 shrink-0 rounded-full bg-zinc-900/90 border border-white/20 flex items-center justify-center text-white cursor-pointer"
            >
              <Search className="h-4 w-4" />
            </button>
            {friends.map((f) => (
              <button
                key={f.userId}
                type="button"
                onClick={() => {
                  setSelectedFriend(f);
                  if (f.locationShared && f.lat != null && f.lng != null) {
                    mapRef.current?.setView([f.lat, f.lng], 15, { animate: true });
                  }
                }}
                className="shrink-0 flex flex-col items-center gap-1 cursor-pointer"
              >
                <div className={`relative rounded-full p-0.5 border-2 ${selectedFriend?.userId === f.userId ? 'border-[#FFFC00]' : 'border-white/30'}`}>
                  <img src={f.photo} alt={f.name} className="h-11 w-11 rounded-full object-cover" />
                  <span className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border border-black ${f.online ? 'bg-emerald-500' : 'bg-zinc-500'}`} />
                </div>
                <span className="text-[10px] font-bold text-white truncate max-w-[54px]">{f.name}</span>
              </button>
            ))}
          </div>

          {/* Bottom Dark Snap Controls */}
          <div className="rounded-3xl bg-zinc-950/95 text-white border border-white/15 p-3.5 shadow-2xl space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setPrivacyModalOpen(true)}
                className="rounded-full bg-zinc-800 px-3 py-1.5 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                {sharingEnabled ? <LocateFixed className="h-3.5 w-3.5 text-emerald-400" /> : <EyeOff className="h-3.5 w-3.5 text-sky-400" />}
                <span>{sharingEnabled ? 'Live On' : 'Ghost Mode'}</span>
              </button>

              <div className="flex items-center gap-2">
                {snapTab === 'memories' && (
                  <button
                    type="button"
                    onClick={() => setLeaveModalOpen(true)}
                    className="rounded-full bg-[#FFFC00] text-black px-3.5 py-1.5 text-xs font-extrabold cursor-pointer"
                  >
                    + Leave memory ({memories.length})
                  </button>
                )}
                {snapTab === 'top_visited' && (
                  <span className="text-xs font-bold text-zinc-300">{visits.length} top visited places</span>
                )}
                {snapTab === 'footsteps' && (
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch('/api/map/footsteps', { method: 'DELETE' });
                      setFootsteps([]);
                      setExploredPercent(0);
                    }}
                    className="rounded-full border border-rose-400 text-rose-300 px-3 py-1 text-xs font-bold cursor-pointer"
                  >
                    Clear Footsteps
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenAvatarStudio}
                  className="rounded-full bg-zinc-800 px-3 py-1.5 text-xs font-bold cursor-pointer"
                >
                  Change outfit
                </button>
              </div>
            </div>

            {snapTab === 'top_visited' && visits.length > 0 && (
              <div className="flex gap-2 overflow-x-auto no-scrollbar">
                {visits.slice(0, 6).map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => mapRef.current?.setView([v.lat, v.lng], 15, { animate: true })}
                    className="shrink-0 rounded-2xl bg-zinc-900 border border-white/15 px-3 py-1.5 text-left cursor-pointer"
                  >
                    <div className="text-xs font-extrabold">{v.venueName}</div>
                    <div className="text-[10px] text-zinc-400">{v.visitCount} visits</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Place Picker Modal ("Where? Pick a public place nearby" - VIDEO 2) */}
      {placePickerOpen && (
        <div className="fixed inset-0 z-[500] bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-white text-zinc-900 p-5 space-y-3 shadow-2xl max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xl font-black">Where?</h3>
                <p className="text-xs text-zinc-500">Pick a public place nearby</p>
              </div>
              <button type="button" onClick={() => setPlacePickerOpen(false)} className="cursor-pointer"><X className="h-5 w-5" /></button>
            </div>
            <div className="space-y-2">
              {venuesWithDistance.slice(0, 8).map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    setSelectedVenue(v);
                    setPlacePickerOpen(false);
                    setClosetModalOpen(true);
                  }}
                  className="w-full rounded-2xl border border-zinc-200 p-3 flex items-center justify-between hover:bg-zinc-50 cursor-pointer text-left"
                >
                  <div>
                    <div className="text-sm font-bold">{v.name}</div>
                    <div className="text-xs text-zinc-500 capitalize">{v.category} · {formatDistanceLabel(v.distanceKm)}</div>
                  </div>
                  <MapPin className="h-4 w-4 text-[#db1459]" />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Leave Memory / Video Drop Modal */}
      {leaveModalOpen && (
        <div className="fixed inset-0 z-[500] bg-black/60 flex items-center justify-center p-4">
          <form onSubmit={handleLeaveMemory} className="w-full max-w-md rounded-3xl bg-white text-zinc-900 p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black">Leave a memory or drop</h3>
              <button type="button" onClick={() => setLeaveModalOpen(false)} className="cursor-pointer"><X className="h-5 w-5" /></button>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {(
                [
                  { id: '3d_gift', label: '3D Gift', icon: Sparkles },
                  { id: 'note', label: 'Note', icon: Mail },
                  { id: 'photo', label: 'Photo', icon: ImageIcon },
                  { id: 'voice', label: 'Voice', icon: Mic },
                  { id: 'video', label: 'Video', icon: Video },
                ] as const
              ).map((k) => {
                const Icon = k.icon;
                return (
                  <button
                    key={k.id}
                    type="button"
                    onClick={() => setMemKind(k.id)}
                    className={`rounded-xl py-2 text-[11px] font-bold border flex flex-col items-center gap-1 cursor-pointer ${
                      memKind === k.id ? 'bg-[#db1459] text-white border-[#db1459]' : 'bg-zinc-50 border-zinc-200'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{k.label}</span>
                  </button>
                );
              })}
            </div>
            {memKind === '3d_gift' && (
              <div className="flex gap-2">
                {(['teddy', 'flowers', 'cat', 'lamp'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setMemGiftKind(g)}
                    className={`flex-1 rounded-full py-1 text-xs font-bold border capitalize cursor-pointer ${
                      memGiftKind === g ? 'bg-[#db1459] text-white border-[#db1459]' : 'bg-zinc-100 border-zinc-200'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            )}
            {(memKind === 'photo' || memKind === 'video') && (
              <input
                type="file"
                accept={memKind === 'photo' ? 'image/*' : 'video/*'}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const r = new FileReader();
                  r.onload = () => setMemMedia(String(r.result || ''));
                  r.readAsDataURL(file);
                }}
                className="w-full text-xs"
              />
            )}
            <select
              value={memVisibility}
              onChange={(e) => setMemVisibility(e.target.value as MapVisibility)}
              className="w-full rounded-xl bg-zinc-100 px-3 py-2 text-xs font-bold"
            >
              <option value="all">Visible to: All Friends</option>
              <option value="us_two">Visible to: Us two</option>
              <option value="matches">Visible to: Matches</option>
              <option value="mine">Visible to: Only Me</option>
            </select>
            <input
              type="text"
              value={memTitle}
              onChange={(e) => setMemTitle(e.target.value)}
              placeholder="Title (optional)"
              className="w-full rounded-xl bg-zinc-100 px-3 py-2 text-sm outline-none"
            />
            <textarea
              rows={3}
              value={memText}
              onChange={(e) => setMemText(e.target.value)}
              placeholder="Write your note or caption here..."
              className="w-full rounded-xl bg-zinc-100 px-3 py-2 text-sm outline-none"
            />
            <button
              type="submit"
              disabled={memBusy}
              className="w-full rounded-full bg-[#db1459] text-white py-2.5 text-sm font-extrabold cursor-pointer"
            >
              {memBusy ? 'Dropping...' : 'Drop Memory Here'}
            </button>
          </form>
        </div>
      )}

      {/* Item Closet Modal ("What will you hide?" - VIDEO 2) */}
      {closetModalOpen && (
        <div className="fixed inset-0 z-[500] bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-white text-zinc-900 p-5 space-y-3 shadow-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-black">What will you hide?</h3>
                {activeSelectedVenue && <p className="text-xs text-zinc-500">{activeSelectedVenue.name}</p>}
              </div>
              <button type="button" onClick={() => setClosetModalOpen(false)} className="cursor-pointer"><X className="h-5 w-5" /></button>
            </div>
            <input
              type="text"
              value={dropNote}
              onChange={(e) => setDropNote(e.target.value)}
              placeholder="Add clue for your drop..."
              className="w-full rounded-xl bg-zinc-100 px-3 py-2 text-xs outline-none"
            />
            <select
              value={dropVisibility}
              onChange={(e) => setDropVisibility(e.target.value as MapVisibility)}
              className="w-full rounded-xl bg-zinc-100 px-3 py-2 text-xs font-bold"
            >
              <option value="all">Visible to All Friends</option>
              <option value="us_two">Us two</option>
              <option value="matches">Matches</option>
              <option value="mine">Only Me</option>
            </select>
            <div className="grid grid-cols-3 gap-2">
              {closetItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={dropBusy}
                  onClick={() => void handleDropClosetItem(item)}
                  className={`rounded-2xl border p-3 flex flex-col items-center gap-1 cursor-pointer ${
                    item.isVip ? 'bg-[#2b1fd9] text-white border-[#2b1fd9]' : 'bg-zinc-50 text-zinc-900 border-zinc-200'
                  }`}
                >
                  <span className="text-2xl">{item.emoji}</span>
                  <span className="text-xs font-extrabold">{item.name}</span>
                  <span className={`text-[10px] font-bold ${item.isVip ? 'text-amber-300' : 'text-zinc-500'}`}>
                    {item.isVip ? (item.unlocked ? 'Unlocked' : `♥ ${item.price}`) : 'Free'}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Memories List Modal */}
      {listModalOpen && (
        <div className="fixed inset-0 z-[500] bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-white text-zinc-900 p-5 space-y-2.5 max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black">Nearby Memories ({memories.length})</h3>
              <button type="button" onClick={() => setListModalOpen(false)} className="cursor-pointer"><X className="h-5 w-5" /></button>
            </div>
            {memories.length === 0 ? (
              <p className="text-xs text-zinc-500 py-4 text-center">No memories inside {radiusKm} km yet.</p>
            ) : (
              memories.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setListModalOpen(false);
                    setSelectedMemory(m);
                  }}
                  className="w-full text-left rounded-2xl border border-zinc-200 bg-zinc-50 p-3 flex items-center justify-between cursor-pointer"
                >
                  <div>
                    <div className="text-sm font-extrabold">{m.title}</div>
                    <div className="text-xs text-zinc-600">By {m.ownerName} · {formatDistanceLabel(m.distanceKm)}</div>
                  </div>
                  <MapPin className="h-4 w-4 shrink-0 text-[#db1459]" />
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {/* Memory / Drop Detail Modal */}
      {activeDetail && (
        <div className="fixed inset-0 z-[500] bg-black/60 flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md rounded-3xl bg-white text-zinc-900 p-5 space-y-3 max-h-[85vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black">
                {activeDetail.type === 'memory'
                  ? activeDetail.entry.title
                  : `${activeDetail.entry.emoji} ${activeDetail.entry.itemName}`}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setSelectedMemory(null);
                  setSelectedDrop(null);
                }}
                className="cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-zinc-600">
              Left by {activeDetail.entry.ownerName} · {formatDistanceLabel(haversineKm(activeOrigin.lat, activeOrigin.lng, activeDetail.entry.lat, activeDetail.entry.lng))} away
            </p>
            {activeDetail.entry.mediaDataUrl?.startsWith('data:image/') && (
              <img src={activeDetail.entry.mediaDataUrl} alt="" className="w-full h-48 object-cover rounded-2xl" />
            )}
            {activeDetail.entry.mediaDataUrl?.startsWith('data:video/') && (
              <video src={activeDetail.entry.mediaDataUrl} controls className="w-full h-48 rounded-2xl bg-black" />
            )}
            <p className="text-sm font-medium">
              {activeDetail.type === 'memory' ? activeDetail.entry.text : activeDetail.entry.note}
            </p>

            <div className="flex gap-2">
              {(
                [
                  { id: 'love', label: 'Love', icon: Heart },
                  { id: 'warm', label: 'Warm', icon: Flame },
                  { id: 'keep', label: 'Keep', icon: Pin },
                ] as const
              ).map((r) => {
                const Icon = r.icon;
                const list = activeDetail.entry.reactions[r.id];
                const reacted = list.includes(currentUser.id);
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => void reactToEntry(activeDetail.type, activeDetail.entry.id, r.id)}
                    className={`flex-1 rounded-full py-1.5 text-xs font-extrabold border flex items-center justify-center gap-1 cursor-pointer ${
                      reacted ? 'bg-[#db1459] text-white border-[#db1459]' : 'bg-zinc-100 border-zinc-300'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{r.label} ({list.length})</span>
                  </button>
                );
              })}
            </div>

            <div className="flex gap-2">
              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${activeDetail.entry.lat},${activeDetail.entry.lng}`}
                target="_blank"
                rel="noreferrer"
                className="flex-1 rounded-full bg-zinc-900 text-white py-2 text-xs font-extrabold flex items-center justify-center gap-1.5"
              >
                <Navigation className="h-3.5 w-3.5" />
                <span>Find the Way Back</span>
              </a>
              {activeDetail.type === 'memory' && activeDetail.entry.ownerId === currentUser.id && (
                <button
                  type="button"
                  onClick={() => {
                    apiFetch(`/api/map/memories/${activeDetail.entry.id}`, { method: 'DELETE' })
                      .then(() => {
                        setMemories((prev) => prev.filter((m) => m.id !== activeDetail.entry.id));
                        setSelectedMemory(null);
                      })
                      .catch(() => {});
                  }}
                  className="rounded-full bg-rose-100 text-rose-600 p-2 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="space-y-1.5 pt-2 border-t border-zinc-200">
              <div className="text-xs font-extrabold">Replies ({activeDetail.entry.replies.length})</div>
              {activeDetail.entry.replies.map((rep) => (
                <div key={rep.id} className="rounded-xl bg-zinc-100 px-3 py-2 text-xs">
                  <span className="font-black">{rep.userName}: </span>
                  <span>{rep.text}</span>
                </div>
              ))}
              <div className="flex gap-1.5 pt-1">
                <input
                  type="text"
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Write a reply..."
                  className="flex-1 rounded-full bg-zinc-100 px-3 py-1.5 text-xs outline-none"
                />
                <button
                  type="button"
                  disabled={replyBusy}
                  onClick={() => void sendEntryReply(activeDetail.type, activeDetail.entry.id)}
                  className="rounded-full bg-[#db1459] text-white px-3 py-1.5 text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Send className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Selected Friend Preview Modal */}
      {selectedFriend && (
        <div className="fixed inset-0 z-[500] bg-black/50 flex items-center justify-center p-4" onClick={() => setSelectedFriend(null)}>
          <div className="w-full max-w-sm rounded-3xl bg-white text-zinc-900 p-5 space-y-3 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3">
              <img src={selectedFriend.photo} alt={selectedFriend.name} className="h-12 w-12 rounded-full object-cover border-2 border-[#db1459]" />
              <div>
                <h4 className="text-base font-black">{selectedFriend.name}, {selectedFriend.age}</h4>
                <p className="text-xs text-zinc-600">
                  {selectedFriend.online ? 'Online now' : `Last seen ${new Date(selectedFriend.lastSeenAt).toLocaleTimeString()}`} ·{' '}
                  {selectedFriend.locationShared ? 'Live GPS Shared' : 'Ghost Mode'}
                </p>
              </div>
            </div>
            {selectedFriend.locationShared && selectedFriend.lat != null && selectedFriend.lng != null && (
              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${selectedFriend.lat},${selectedFriend.lng}`}
                target="_blank"
                rel="noreferrer"
                className="w-full rounded-full bg-[#db1459] text-white py-2.5 text-xs font-extrabold flex items-center justify-center gap-1.5"
              >
                <Navigation className="h-3.5 w-3.5" /> Directions
              </a>
            )}
          </div>
        </div>
      )}

      {/* Ghost Mode & Location Privacy Modal */}
      {privacyModalOpen && (
        <div className="fixed inset-0 z-[500] bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-3xl bg-white text-zinc-900 p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black">Location Privacy &amp; Ghost Mode</h3>
              <button type="button" onClick={() => setPrivacyModalOpen(false)} className="cursor-pointer"><X className="h-5 w-5" /></button>
            </div>
            <p className="text-xs text-zinc-600">
              {sharingEnabled
                ? 'Live GPS is ON for approved friends.'
                : 'Ghost Mode is ON. Your coordinates are stopped at the backend and hidden from everyone.'}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void updatePrivacyRule({ shareMode: 'all_friends' })}
                className={`flex-1 rounded-xl py-2 text-xs font-bold border cursor-pointer ${
                  currentUser.locationPrivacy.shareMode === 'all_friends' ? 'bg-[#db1459] text-white border-[#db1459]' : 'bg-zinc-100 border-zinc-200'
                }`}
              >
                All Friends
              </button>
              <button
                type="button"
                onClick={() => void updatePrivacyRule({ shareMode: 'selected_friends' })}
                className={`flex-1 rounded-xl py-2 text-xs font-bold border cursor-pointer ${
                  currentUser.locationPrivacy.shareMode === 'selected_friends' ? 'bg-[#db1459] text-white border-[#db1459]' : 'bg-zinc-100 border-zinc-200'
                }`}
              >
                Selected Friends
              </button>
            </div>
            <label className="flex items-center justify-between text-xs font-bold bg-zinc-100 rounded-xl px-3 py-2 cursor-pointer">
              <span>Record Footsteps History</span>
              <input
                type="checkbox"
                checked={Boolean(currentUser.locationPrivacy.footstepsEnabled)}
                onChange={(e) => void updatePrivacyRule({ footstepsEnabled: e.target.checked })}
                className="accent-[#db1459]"
              />
            </label>
            {sharingEnabled ? (
              <button
                type="button"
                onClick={() => {
                  void stopSharingLocation();
                  setPrivacyModalOpen(false);
                }}
                className="w-full rounded-full bg-zinc-900 text-white py-2.5 text-xs font-extrabold cursor-pointer"
              >
                Enable Ghost Mode (Stop Sharing)
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void startForegroundLiveLocation()}
                disabled={locationBusy}
                className="w-full rounded-full bg-[#db1459] text-white py-2.5 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Compass className="h-4 w-4" /> Share Live GPS Location
              </button>
            )}
          </div>
        </div>
      )}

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
