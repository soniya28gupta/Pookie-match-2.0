import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Box,
  Compass,
  EyeOff,
  Flame,
  Heart,
  Image as ImageIcon,
  List,
  LocateFixed,
  Mail,
  MapPin,
  Mic,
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
import { useTheme } from '../context/ThemeContext';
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

type MapMode = 'vibe_drop' | 'memories' | 'people' | 'top_visited' | 'footsteps';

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
  if (km == null || !Number.isFinite(km)) return '0.4 km';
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
  const { resolvedTheme } = useTheme();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  const [mode, setMode] = useState<MapMode>('memories');
  const [filter, setFilter] = useState<MapVisibility>('all');
  const [radiusKm, setRadiusKm] = useState<number>(6);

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
  const [closetModalOpen, setClosetModalOpen] = useState(false);
  const [consentPromptOpen, setConsentPromptOpen] = useState(false);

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
  const [arStatus, setArStatus] = useState<string | null>(null);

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
      lastFetchedCoordsRef.current = { lat, lng };
    },
    [radiusKm, filter]
  );

  useEffect(() => {
    void loadMapCollections(activeOrigin.lat, activeOrigin.lng);
  }, [loadMapCollections, activeOrigin.lat, activeOrigin.lng]);

  // Listen for live WebSocket events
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

  // Initialize Leaflet Map (preserved provider + cached tile route)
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

    let errCount = 0;
    const layer = L.tileLayer(`/api/map/tiles/${resolvedTheme}/{z}/{x}/{y}`, {
      maxZoom: 19,
      attribution: '© OpenStreetMap · PookieMatch',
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
    const nextLayer = L.tileLayer(`/api/map/tiles/${resolvedTheme}/{z}/{x}/{y}`, {
      maxZoom: 19,
      attribution: '© OpenStreetMap · PookieMatch',
    });
    nextLayer.addTo(map);
    tileLayerRef.current = nextLayer;
  }, [resolvedTheme]);

  // Render Snapchat-themed Markers: Circular Yellow Ring Avatars, Memories, Vibe Drops, Venues
  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    if (mode === 'vibe_drop') {
      L.circle([activeOrigin.lat, activeOrigin.lng], {
        radius: 550,
        color: '#000000',
        weight: 2,
        fillColor: '#FFFC00',
        fillOpacity: 0.14,
      }).addTo(layer);

      for (const v of venuesWithDistance) {
        const selected = activeSelectedVenue?.id === v.id;
        const icon = L.divIcon({
          className: 'pm-snap-venue',
          html: `<div style="padding:4px 10px;border-radius:999px;background:${selected ? '#000000' : '#FFFFFF'};color:${selected ? '#FFFC00' : '#000000'};border:2px solid #000000;font-size:11px;font-weight:800;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,0.22);">${v.name.slice(0, 18)} · ${formatDistanceLabel(v.distanceKm)}</div>`,
          iconSize: [160, 28],
          iconAnchor: [80, 14],
        });
        const m = L.marker([v.lat, v.lng], { icon });
        m.on('click', () => {
          setSelectedFriend(null);
          setSelectedVenue(v);
          mapRef.current?.setView([v.lat, v.lng], 16, { animate: true });
        });
        m.addTo(layer);
      }

      for (const d of drops) {
        const icon = L.divIcon({
          className: 'pm-snap-drop',
          html: `<div style="width:42px;height:42px;border-radius:50%;background:#FFFC00;border:2.5px solid #000;display:flex;align-items:center;justify-content:center;font-size:20px;box-shadow:0 6px 14px rgba(0,0,0,0.3);">${d.emoji || '⌚'}</div>`,
          iconSize: [42, 42],
          iconAnchor: [21, 21],
        });
        const dm = L.marker([d.lat, d.lng], { icon });
        dm.on('click', () => setSelectedDrop(d));
        dm.addTo(layer);
      }
    }

    if (mode !== 'people') {
      for (const mem of memories) {
        const iconEmoji = mem.kind === '3d_gift' ? '🎁' : mem.kind === 'photo' ? '📸' : mem.kind === 'voice' ? '🎙️' : mem.kind === 'video' ? '🎬' : '💌';
        const icon = L.divIcon({
          className: 'pm-snap-mem',
          html: `<div style="position:relative;width:40px;height:40px;border-radius:50%;background:#FFFFFF;border:3px solid #FFFC00;outline:1.5px solid #000;display:flex;align-items:center;justify-content:center;font-size:18px;box-shadow:0 4px 12px rgba(0,0,0,0.25);">
            ${iconEmoji}
            <span style="position:absolute;top:-5px;right:-5px;background:#000;color:#FFFC00;font-size:10px;font-weight:900;border-radius:999px;padding:1px 5px;">${mem.replies.length || 1}</span>
          </div>`,
          iconSize: [40, 40],
          iconAnchor: [20, 20],
        });
        const mm = L.marker([mem.lat, mem.lng], { icon });
        mm.on('click', () => setSelectedMemory(mem));
        mm.addTo(layer);
      }
    }

    if (userLiveCoords) {
      const meIcon = L.divIcon({
        className: 'pm-snap-me',
        html: `<div style="display:flex;flex-direction:column;align-items:center;">
          <div style="padding:2px 8px;border-radius:999px;background:#000000;color:#FFFC00;font-size:10px;font-weight:900;margin-bottom:2px;">You · Live</div>
          <div style="width:44px;height:44px;border-radius:50%;border:3px solid #FFFC00;outline:2px solid #000;overflow:hidden;background:#fff;">
            <img src="${currentUser.photos[0]}" style="width:100%;height:100%;object-fit:cover;" />
          </div>
        </div>`,
        iconSize: [80, 66],
        iconAnchor: [40, 48],
      });
      L.marker([userLiveCoords.lat, userLiveCoords.lng], { icon: meIcon }).addTo(layer);
    }

    for (const f of friends) {
      if (!f.locationShared || f.lat == null || f.lng == null) continue;
      const fIcon = L.divIcon({
        className: 'pm-snap-friend',
        html: `<div style="display:flex;flex-direction:column;align-items:center;">
          <div style="padding:2px 8px;border-radius:999px;background:#FFFFFF;color:#000000;border:1.5px solid #000;font-size:10px;font-weight:800;margin-bottom:2px;">${f.name}</div>
          <div style="position:relative;width:42px;height:42px;border-radius:50%;border:3px solid #FFFC00;outline:1.5px solid #000;overflow:hidden;background:#fff;">
            <img src="${f.photo}" style="width:100%;height:100%;object-fit:cover;" />
            <span style="position:absolute;bottom:0;right:0;width:10px;height:10px;border-radius:50%;background:${f.online ? '#22c55e' : '#71717a'};border:2px solid #fff;"></span>
          </div>
        </div>`,
        iconSize: [80, 64],
        iconAnchor: [40, 46],
      });
      const fm = L.marker([f.lat, f.lng], { icon: fIcon });
      fm.on('click', () => setSelectedFriend(f));
      fm.addTo(layer);
    }
  }, [mode, venuesWithDistance, activeSelectedVenue, activeOrigin.lat, activeOrigin.lng, drops, memories, friends, userLiveCoords, currentUser]);

  async function publishCoords(lat: number, lng: number, isInitial = false) {
    setCenter({ lat, lng });
    if (isInitial) mapRef.current?.setView([lat, lng], 15, { animate: true });
    const res = await apiFetch<{ locationPrivacy: UserProfile['locationPrivacy'] }>('/api/map/location', {
      method: 'POST',
      body: JSON.stringify({ lat, lng, consentGranted: true, expiresInMinutes: 60 }),
    });
    onUserUpdated({ ...currentUserRef.current, locationPrivacy: res.locationPrivacy });
    await loadMapCollections(lat, lng);
  }

  async function startForegroundLiveLocation() {
    setConsentPromptOpen(false);
    if (!navigator.geolocation) {
      setStatusMessage('GPS unavailable in browser — using map area.');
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
    setStatusMessage('Ghost Mode ON — location paused.');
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
        mapRef.current?.setView([dest.lat, dest.lng], 15, { animate: true });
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

  async function checkRealArSupport() {
    try {
      const xr = (navigator as unknown as { xr?: { isSessionSupported?: (m: string) => Promise<boolean> } }).xr;
      if (xr?.isSessionSupported && (await xr.isSessionSupported('immersive-ar'))) {
        setArStatus('WebXR immersive-ar supported on this device!');
      } else {
        setArStatus('WebXR AR is unavailable in this browser — use "Go inside and hunt" for live 3D room exploration.');
      }
    } catch {
      setArStatus('AR requires WebXR on supported Chrome Android devices.');
    }
  }

  const activeDetail = selectedMemory
    ? { type: 'memory' as const, entry: selectedMemory }
    : selectedDrop
    ? { type: 'drop' as const, entry: selectedDrop }
    : null;

  return (
    <div className="relative w-full h-[calc(100vh-122px)] sm:h-[calc(100vh-68px)] overflow-hidden bg-zinc-100 text-black">
      <div ref={mapContainerRef} className="w-full h-full" />

      {tileError && (
        <div className="absolute top-24 left-1/2 -translate-x-1/2 z-[410] rounded-full bg-[#FFFC00] border-2 border-black px-4 py-1.5 text-xs font-black shadow-lg">
          Map tiles loading slowly · <button type="button" onClick={() => tileLayerRef.current?.redraw()} className="underline cursor-pointer">Retry</button>
        </div>
      )}

      {/* Top Snapchat-Inspired Floating Controls */}
      <div className="absolute top-3 left-3 right-3 z-[400] flex flex-col items-center gap-2 pointer-events-none">
        <div className="w-full max-w-md flex items-center justify-between gap-2 pointer-events-auto">
          <button
            type="button"
            onClick={onOpenAvatarStudio}
            className="h-10 w-10 rounded-full bg-white border-2 border-black flex items-center justify-center shadow-md cursor-pointer"
            title="3D Avatar"
          >
            <UserCircle2 className="h-5 w-5 text-black" />
          </button>

          {/* Segmented Snap Map Modes */}
          <div className="flex-1 flex items-center rounded-full bg-white/95 border-2 border-black p-1 shadow-lg overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'memories', label: 'Memories', icon: Mail },
                { id: 'vibe_drop', label: 'Vibe Drop', icon: Box },
                { id: 'top_visited', label: 'Top visited', icon: Flame },
                { id: 'footsteps', label: 'Footsteps', icon: Navigation },
                { id: 'people', label: 'People', icon: Users },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = mode === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setMode(t.id)}
                  className={`flex-1 flex items-center justify-center gap-1 rounded-full px-2 py-1.5 text-[11px] font-extrabold whitespace-nowrap cursor-pointer transition-colors ${
                    active ? 'bg-[#FFFC00] text-black' : 'text-zinc-700 hover:bg-zinc-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          <div className="hidden sm:flex rounded-full bg-black text-white border-2 border-white px-3 py-1.5 text-xs font-black items-center gap-1.5 shadow-md">
            <span>{placeContext.city || currentUser.city}</span>
            {placeContext.tempC != null && (
              <span className="text-[#FFFC00]">{placeContext.tempC}°C</span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setClosetModalOpen(true)}
            className="rounded-full bg-white border-2 border-black px-3 py-1.5 text-xs font-black flex items-center gap-1 shadow-md cursor-pointer"
          >
            <span className="h-4 w-4 rounded-full bg-[#FFFC00] border border-black inline-flex items-center justify-center text-[9px]">♥</span>
            <span>{currentUser.points}</span>
          </button>
        </div>

        {/* All | Us two | Matches | Mine Filters */}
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
              className={`rounded-full px-3.5 py-1 text-xs font-extrabold border cursor-pointer shadow-sm ${
                filter === f.id
                  ? 'bg-[#FFFC00] text-black border-black'
                  : 'bg-white text-black border-black/20'
              }`}
            >
              {f.label}
            </button>
          ))}

          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            className="rounded-full bg-white border border-black/20 px-3 py-1 text-xs font-bold flex items-center gap-1 shadow-sm cursor-pointer"
          >
            <Search className="h-3 w-3" /> Search
          </button>

          <button
            type="button"
            onClick={() => (sharingEnabled ? stopSharingLocation() : setConsentPromptOpen(true))}
            className={`rounded-full px-3 py-1 text-xs font-extrabold border border-black shadow-sm cursor-pointer flex items-center gap-1 ${
              sharingEnabled ? 'bg-[#FFFC00] text-black' : 'bg-white text-black'
            }`}
          >
            {sharingEnabled ? <LocateFixed className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            <span>{locationBusy ? 'Locating...' : sharingEnabled ? 'Live On' : 'Ghost'}</span>
          </button>
        </div>

        {searchOpen && (
          <form onSubmit={handleSearchArea} className="w-full max-w-sm flex gap-1.5 bg-white p-1.5 rounded-full border-2 border-black shadow-lg pointer-events-auto">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search city or neighborhood..."
              className="flex-1 bg-transparent px-3 text-xs font-medium outline-none"
            />
            <button type="submit" className="rounded-full bg-black text-[#FFFC00] px-4 py-1.5 text-xs font-black cursor-pointer">
              Go
            </button>
          </form>
        )}

        {statusMessage && (
          <div className="rounded-full bg-black text-[#FFFC00] px-3.5 py-1 text-[11px] font-bold shadow pointer-events-auto">
            {statusMessage}
          </div>
        )}
      </div>

      {/* Bottom Snapchat Floating White Sheet */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-[400] w-[94vw] max-w-lg rounded-3xl bg-white border-2 border-black p-4 shadow-2xl space-y-3">
        {mode === 'memories' && (
          <>
            <div className="flex items-start gap-3">
              <div className="h-9 w-9 rounded-xl bg-[#FFFC00] border border-black flex items-center justify-center shrink-0">
                <Mail className="h-4 w-4 text-black" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-black">{memories.length} memories around you</h3>
                <p className="text-xs text-zinc-600">Leave something here for a match. They find it when they walk by.</p>
              </div>
            </div>

            <div className="flex items-center gap-3 text-xs">
              <span className="font-extrabold shrink-0">Distance: {radiusKm} km</span>
              <input
                type="range"
                min={1}
                max={25}
                value={radiusKm}
                onChange={(e) => setRadiusKm(Number(e.target.value))}
                className="flex-1 accent-black cursor-pointer"
              />
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setLeaveModalOpen(true)}
                className="flex-1 rounded-full bg-[#FFFC00] border-2 border-black py-2.5 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>Leave a memory</span>
              </button>
              <button
                type="button"
                onClick={() => setListModalOpen(true)}
                className="rounded-full bg-zinc-100 border border-black/20 px-4 py-2.5 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <List className="h-3.5 w-3.5" />
                <span>List ({memories.length})</span>
              </button>
            </div>
          </>
        )}

        {mode === 'vibe_drop' && (
          <>
            {activeSelectedVenue ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-black truncate">{activeSelectedVenue.name}</h3>
                    <div className="flex items-center gap-1.5 mt-0.5 text-[11px] font-bold">
                      <span className="rounded bg-zinc-100 px-2 py-0.5 uppercase">{activeSelectedVenue.category}</span>
                      <span className="rounded bg-[#FFFC00] border border-black px-2 py-0.5">
                        {formatDistanceLabel(activeSelectedVenue.distanceKm)} · {formatWalkEta(activeSelectedVenue.distanceKm)}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setClosetModalOpen(true)}
                    className="rounded-full bg-[#FFFC00] border border-black px-3 py-1.5 text-xs font-black shrink-0 cursor-pointer"
                  >
                    + Drop an item
                  </button>
                </div>

                <div className="flex items-center gap-3 text-xs">
                  <span className="font-extrabold shrink-0">Radius: {radiusKm} km</span>
                  <input
                    type="range"
                    min={1}
                    max={25}
                    value={radiusKm}
                    onChange={(e) => setRadiusKm(Number(e.target.value))}
                    className="flex-1 accent-black cursor-pointer"
                  />
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setActive3DVenue(activeSelectedVenue)}
                    className="flex-1 rounded-full bg-black text-[#FFFC00] py-2.5 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Search className="h-3.5 w-3.5" />
                    <span>Go inside and hunt</span>
                  </button>
                  <button
                    type="button"
                    onClick={checkRealArSupport}
                    className="rounded-full border border-black px-3 py-2.5 text-xs font-extrabold cursor-pointer"
                  >
                    See in AR
                  </button>
                </div>
                {arStatus && <p className="text-[11px] text-zinc-700 font-medium">{arStatus}</p>}
              </>
            ) : (
              <p className="text-xs text-zinc-600">Search a place or enable live GPS to load nearby Vibe Drops.</p>
            )}
          </>
        )}

        {mode === 'top_visited' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black">Top Visited Places</h3>
              <span className="text-[11px] font-bold text-zinc-500">{visits.length} places</span>
            </div>
            {visits.length === 0 ? (
              <p className="text-xs text-zinc-600">No visited places recorded yet. Enable live GPS and drop or explore a venue to record real visits.</p>
            ) : (
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                {visits.slice(0, 6).map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => mapRef.current?.setView([v.lat, v.lng], 15, { animate: true })}
                    className="shrink-0 rounded-2xl border border-black/15 bg-zinc-50 px-3 py-2 text-left cursor-pointer"
                  >
                    <p className="text-xs font-black">{v.venueName}</p>
                    <p className="text-[10px] text-zinc-600 font-bold">{v.visitCount} visit{v.visitCount > 1 ? 's' : ''}</p>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {mode === 'footsteps' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black">Footsteps History</h3>
                <p className="text-[11px] text-zinc-600 font-bold">{exploredPercent.toFixed(1)}% explored · {footsteps.length} GPS crumbs</p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await apiFetch('/api/map/footsteps', { method: 'DELETE' });
                  setFootsteps([]);
                  setExploredPercent(0);
                  setStatusMessage('Footsteps history cleared.');
                }}
                className="rounded-full border border-red-400 text-red-600 px-3 py-1 text-[11px] font-extrabold cursor-pointer"
              >
                Clear History
              </button>
            </div>
          </div>
        )}

        {mode === 'people' && (
          <>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black">People &amp; Live Presence</h3>
              <span className="text-[11px] font-bold rounded-full bg-[#FFFC00] border border-black px-2.5 py-0.5">
                {sharingEnabled ? 'Live GPS Active' : 'Ghost Mode ON'}
              </span>
            </div>
            <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
              {friends.length === 0 ? (
                <p className="text-xs text-zinc-600">Match with explorers to see live friends.</p>
              ) : (
                friends.map((f) => (
                  <button
                    key={f.userId}
                    type="button"
                    onClick={() => {
                      setSelectedFriend(f);
                      if (f.locationShared && f.lat != null && f.lng != null) {
                        mapRef.current?.setView([f.lat, f.lng], 16, { animate: true });
                      }
                    }}
                    className="shrink-0 flex items-center gap-2 rounded-2xl border border-black/15 bg-zinc-50 px-3 py-1.5 cursor-pointer"
                  >
                    <div className="relative">
                      <img src={f.photo} alt={f.name} className="h-8 w-8 rounded-full object-cover border-2 border-[#FFFC00]" />
                      <span className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border border-white ${f.online ? 'bg-emerald-500' : 'bg-zinc-400'}`} />
                    </div>
                    <div className="text-left">
                      <div className="text-xs font-extrabold">{f.name}</div>
                      <div className="text-[10px] text-zinc-500">{f.locationShared ? 'Live GPS' : f.online ? 'Online · Ghost' : 'Offline'}</div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </>
        )}
      </div>

      {/* Leave Memory Modal */}
      {leaveModalOpen && (
        <div className="fixed inset-0 z-[500] bg-black/60 flex items-center justify-center p-4">
          <form onSubmit={handleLeaveMemory} className="w-full max-w-md rounded-3xl bg-white border-2 border-black p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black">What will you leave?</h3>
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
                    className={`rounded-xl py-2 text-[11px] font-extrabold border flex flex-col items-center gap-1 cursor-pointer ${
                      memKind === k.id ? 'bg-[#FFFC00] border-black' : 'bg-zinc-50 border-zinc-200'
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
                      memGiftKind === g ? 'bg-[#FFFC00] border-black' : 'bg-zinc-100 border-zinc-200'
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
              placeholder="Write your note here..."
              className="w-full rounded-xl bg-zinc-100 px-3 py-2 text-sm outline-none"
            />
            <button
              type="submit"
              disabled={memBusy}
              className="w-full rounded-full bg-[#FFFC00] border-2 border-black py-2.5 text-sm font-black cursor-pointer"
            >
              {memBusy ? 'Dropping...' : 'Drop Memory Here'}
            </button>
          </form>
        </div>
      )}

      {/* Item Closet Modal */}
      {closetModalOpen && (
        <div className="fixed inset-0 z-[500] bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-white border-2 border-black p-5 space-y-3 shadow-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black">Item Closet</h3>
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
                  className={`rounded-2xl border-2 p-3 flex flex-col items-center gap-1 cursor-pointer ${
                    item.isVip ? 'bg-black text-white border-black' : 'bg-white text-black border-black'
                  }`}
                >
                  <span className="text-2xl">{item.emoji}</span>
                  <span className="text-xs font-extrabold">{item.name}</span>
                  <span className={`text-[10px] font-black ${item.isVip ? 'text-[#FFFC00]' : 'text-zinc-500'}`}>
                    {item.isVip ? (item.unlocked ? 'Unlocked' : `🪙 ${item.price}`) : 'Free'}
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
          <div className="w-full max-w-md rounded-3xl bg-white border-2 border-black p-5 space-y-2.5 max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black">Nearby Memories ({memories.length})</h3>
              <button type="button" onClick={() => setListModalOpen(false)} className="cursor-pointer"><X className="h-5 w-5" /></button>
            </div>
            {memories.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setListModalOpen(false);
                  setSelectedMemory(m);
                }}
                className="w-full text-left rounded-2xl border border-black/15 bg-zinc-50 p-3 flex items-center justify-between cursor-pointer"
              >
                <div>
                  <div className="text-sm font-extrabold">{m.title}</div>
                  <div className="text-xs text-zinc-600">By {m.ownerName} · {formatDistanceLabel(m.distanceKm)}</div>
                </div>
                <MapPin className="h-4 w-4 shrink-0" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Memory / Drop Detail Modal with Reactions, Replies & Find Way Back */}
      {activeDetail && (
        <div className="fixed inset-0 z-[500] bg-black/60 flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md rounded-3xl bg-white border-2 border-black p-5 space-y-3 max-h-[85vh] overflow-y-auto shadow-2xl">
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
                      reacted ? 'bg-[#FFFC00] border-black' : 'bg-zinc-100 border-zinc-300'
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
                className="flex-1 rounded-full bg-black text-[#FFFC00] py-2 text-xs font-black flex items-center justify-center gap-1.5"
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
                  className="rounded-full bg-black text-[#FFFC00] px-3 py-1.5 text-xs font-black flex items-center gap-1 cursor-pointer"
                >
                  <Send className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Selected Friend Modal */}
      {selectedFriend && (
        <div className="fixed inset-0 z-[500] bg-black/50 flex items-center justify-center p-4" onClick={() => setSelectedFriend(null)}>
          <div className="w-full max-w-sm rounded-3xl bg-white border-2 border-[#FFFC00] p-5 space-y-2 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h4 className="text-base font-black">{selectedFriend.name}, {selectedFriend.age}</h4>
            <p className="text-xs text-zinc-600">
              {selectedFriend.online ? 'Online' : `Last seen ${new Date(selectedFriend.lastSeenAt).toLocaleTimeString()}`} ·{' '}
              {selectedFriend.locationShared ? 'Live GPS Shared' : 'Ghost Mode'}
            </p>
            {selectedFriend.locationShared && selectedFriend.lat != null && selectedFriend.lng != null && (
              <a
                href={`https://www.google.com/maps/dir/?api=1&destination=${selectedFriend.lat},${selectedFriend.lng}`}
                target="_blank"
                rel="noreferrer"
                className="w-full rounded-full bg-[#FFFC00] border-2 border-black py-2 text-xs font-black flex items-center justify-center gap-1.5"
              >
                <Navigation className="h-3.5 w-3.5" /> Directions
              </a>
            )}
          </div>
        </div>
      )}

      {/* Consent Prompt */}
      {consentPromptOpen && (
        <div className="fixed inset-0 z-[500] bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-3xl bg-white border-2 border-black p-5 space-y-3 shadow-2xl">
            <div className="h-10 w-10 rounded-full bg-[#FFFC00] border border-black flex items-center justify-center">
              <Shield className="h-5 w-5 text-black" />
            </div>
            <h3 className="text-lg font-black">Share Live Map Location?</h3>
            <p className="text-xs text-zinc-600">Only mutually permitted matches see your foreground coordinates. You can switch back to Ghost Mode anytime.</p>
            <button
              type="button"
              onClick={startForegroundLiveLocation}
              className="w-full rounded-full bg-[#FFFC00] border-2 border-black py-2.5 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Compass className="h-4 w-4" /> Allow Live GPS
            </button>
            <button
              type="button"
              onClick={() => setConsentPromptOpen(false)}
              className="w-full rounded-full border border-black/20 py-2 text-xs font-bold cursor-pointer"
            >
              Stay in Ghost Mode
            </button>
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
