import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import {
  ACTIVITY_OPTIONS,
  COLLECTIBLE_CATALOG,
  SYNC_QUESTION_BANK,
  buildFallbackVenuesNear,
  createDemoProfiles,
  createSeedUsers,
} from './server/demoData.js';
import type {
  ArcadeGameId,
  ChatMessage,
  DiscoverProfile,
  FriendMapPresence,
  MatchRecord,
  PublicProfileSummary,
  SocialMapVenue,
  SwipeAction,
  SwipeRecord,
  SyncSession,
  UserProfile,
  VenueCategory,
  VenueObject3D,
} from './src/types.js';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'pookiematch-db.json');
const TILE_CACHE_DIR = path.join(DATA_DIR, 'tile-cache');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(TILE_CACHE_DIR, { recursive: true });

interface StoredUser extends UserProfile {
  passwordHash: string;
}

interface SessionRecord {
  token: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

interface ReportRecord {
  id: string;
  reporterId: string;
  targetUserId: string;
  reason: string;
  createdAt: number;
}

interface DatabaseSchema {
  users: StoredUser[];
  sessions: SessionRecord[];
  swipes: SwipeRecord[];
  matches: MatchRecord[];
  messages: ChatMessage[];
  syncSessions: SyncSession[];
  venueObjects: Record<string, VenueObject3D[]>;
  reports: ReportRecord[];
  arcadeStats: Record<string, { gamesPlayed: number; wins: number; lastPlayedAt: number }>;
}

const DEMO_PROFILES = createDemoProfiles();

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, original] = storedHash.split(':');
  if (!salt || !original) return false;
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(original, 'hex'), Buffer.from(derived, 'hex'));
}

function createInitialDb(): DatabaseSchema {
  const seedUsers = createSeedUsers();
  const storedUsers: StoredUser[] = seedUsers.map((u) => ({
    ...u,
    passwordHash: hashPassword('PookieMatch!2026'),
  }));
  const now = Date.now();
  const initialMatch: MatchRecord = {
    id: 'match-soniya-rohan',
    userIds: ['user-soniya', 'user-rohan'],
    via: 'swipe',
    compatibilityScore: 92,
    createdAt: now - 3600_000,
    lastMessageAt: now - 1800_000,
  };
  const initialMessages: ChatMessage[] = [
    {
      id: 'msg-seed-1',
      matchId: initialMatch.id,
      senderId: 'user-rohan',
      text: 'Hey Soniya! Ready for a Compatibility Sync or a Treasure Hunt on the Social Map?',
      createdAt: now - 1800_000,
      deliveredTo: ['user-soniya', 'user-rohan'],
      readBy: ['user-rohan'],
    },
  ];
  return {
    users: storedUsers,
    sessions: [],
    swipes: [],
    matches: [initialMatch],
    messages: initialMessages,
    syncSessions: [],
    venueObjects: {},
    reports: [],
    arcadeStats: {},
  };
}

function loadDb(): DatabaseSchema {
  if (!fs.existsSync(DB_FILE)) {
    const initial = createInitialDb();
    saveDbSync(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
    const fallback = createInitialDb();
    return {
      users: parsed.users && parsed.users.length > 0 ? parsed.users : fallback.users,
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      swipes: Array.isArray(parsed.swipes) ? parsed.swipes : [],
      matches: Array.isArray(parsed.matches) ? parsed.matches : fallback.matches,
      messages: Array.isArray(parsed.messages) ? parsed.messages : fallback.messages,
      syncSessions: Array.isArray(parsed.syncSessions) ? parsed.syncSessions : [],
      venueObjects: parsed.venueObjects && typeof parsed.venueObjects === 'object' ? parsed.venueObjects : {},
      reports: Array.isArray(parsed.reports) ? parsed.reports : [],
      arcadeStats: parsed.arcadeStats && typeof parsed.arcadeStats === 'object' ? parsed.arcadeStats : {},
    };
  } catch {
    const fresh = createInitialDb();
    saveDbSync(fresh);
    return fresh;
  }
}

let writeQueue: Promise<void> = Promise.resolve();
function saveDbSync(data: DatabaseSchema): void {
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpFile, DB_FILE);
}

function persistDb(): void {
  writeQueue = writeQueue
    .then(async () => {
      const tmpFile = `${DB_FILE}.tmp`;
      await fs.promises.writeFile(tmpFile, JSON.stringify(db, null, 2), 'utf-8');
      await fs.promises.rename(tmpFile, DB_FILE);
    })
    .catch((err) => {
      console.error('Failed to persist DB:', err);
    });
}

const db = loadDb();

function sanitizeUser(u: StoredUser): UserProfile {
  const { passwordHash: _ignored, ...rest } = u;
  return {
    ...rest,
    online: isUserOnline(u.id),
  };
}

function toPublicSummary(u: StoredUser): PublicProfileSummary {
  return {
    id: u.id,
    name: u.name,
    age: u.age,
    bio: u.bio,
    interests: u.interests,
    photos: u.photos,
    city: u.city,
    verificationStatus: u.verificationStatus,
    isDemo: Boolean(u.isDemo),
    avatarConfig: u.avatarConfig,
    activityStatus: u.activityStatus,
    online: isUserOnline(u.id),
    lastSeenAt: u.lastSeenAt || u.createdAt,
  };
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

function parseCookies(cookieHeader?: string): Record<string, string> {
  if (!cookieHeader) return {};
  const out: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies.pm_session) return cookies.pm_session;
  return null;
}

function getAuthenticatedUser(token: string | null): StoredUser | null {
  if (!token) return null;
  const now = Date.now();
  const session = db.sessions.find((s) => s.token === token && s.expiresAt > now);
  if (!session) return null;
  return db.users.find((u) => u.id === session.userId) || null;
}

function setSessionCookie(res: Response, req: Request, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `pm_session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${60 * 60 * 24 * 14}`,
  ];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res: Response, req: Request): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = ['pm_session=', 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

// Rate limiter (simple in-memory sliding window)
const rateBuckets = new Map<string, number[]>();
function rateLimit(keyPrefix: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();
    const list = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please slow down briefly.' });
      return;
    }
    list.push(now);
    rateBuckets.set(key, list);
    next();
  };
}

interface AuthedRequest extends Request {
  user?: StoredUser;
  sessionToken?: string;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractToken(req);
  const user = getAuthenticatedUser(token);
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!user.adultVerified || user.age < 18) {
    res.status(403).json({ error: 'Verified 18+ adult status is required.' });
    return;
  }
  req.user = user;
  req.sessionToken = token || undefined;
  next();
}

// WebSocket Client Registry
const wsClients = new Map<string, Set<WebSocket>>();

function isUserOnline(userId: string): boolean {
  const set = wsClients.get(userId);
  return Boolean(set && set.size > 0);
}

function sendToUser(userId: string, event: string, payload: unknown): void {
  const sockets = wsClients.get(userId);
  if (!sockets) return;
  const msg = JSON.stringify({ event, payload, ts: Date.now() });
  for (const sock of sockets) {
    if (sock.readyState === WebSocket.OPEN) {
      sock.send(msg);
    }
  }
}

function broadcastToUsers(userIds: string[], event: string, payload: unknown): void {
  const unique = new Set(userIds);
  for (const uid of unique) {
    sendToUser(uid, event, payload);
  }
}

function getMutualFriendIds(userId: string): string[] {
  const user = db.users.find((u) => u.id === userId);
  const blockedSet = new Set(user?.blockedUserIds || []);
  const ids = new Set<string>();
  for (const m of db.matches) {
    if (m.userIds.includes(userId)) {
      const other = m.userIds[0] === userId ? m.userIds[1] : m.userIds[0];
      const otherUser = db.users.find((u) => u.id === other);
      if (otherUser && !blockedSet.has(other) && !otherUser.blockedUserIds.includes(userId)) {
        ids.add(other);
      }
    }
  }
  return Array.from(ids);
}

function canViewerSeeLocation(owner: StoredUser, viewerId: string): boolean {
  if (!owner.adultVerified || owner.age < 18) return false;
  const lp = owner.locationPrivacy;
  if (!lp.sharingEnabled || lp.ghostMode) return false;
  if (lp.lastLat == null || lp.lastLng == null || !lp.lastUpdatedAt) return false;
  // Stale location check (15 minutes max or explicit expiry)
  const now = Date.now();
  if (lp.expiresAt && now > lp.expiresAt) return false;
  if (now - lp.lastUpdatedAt > 15 * 60 * 1000) return false;
  if (owner.blockedUserIds.includes(viewerId)) return false;
  if (lp.excludedFriendIds.includes(viewerId)) return false;
  const mutuals = getMutualFriendIds(owner.id);
  if (!mutuals.includes(viewerId)) return false;
  if (lp.shareMode === 'selected_friends' && !lp.allowedFriendIds.includes(viewerId)) {
    return false;
  }
  return true;
}

function seedVenueObjectsIfEmpty(venueId: string): VenueObject3D[] {
  if (db.venueObjects[venueId] && db.venueObjects[venueId].length > 0) {
    return db.venueObjects[venueId];
  }
  const now = Date.now();
  const starterSpecs: Array<{
    catalogId: string;
    pos: [number, number, number];
    rotY: number;
  }> = [
    { catalogId: 'cat-key', pos: [-3.8, 0, 2.6], rotY: 0.4 },
    { catalogId: 'cat-chest', pos: [3.6, 0, -2.4], rotY: -0.5 },
    { catalogId: 'cat-heart', pos: [0.4, 0, 3.2], rotY: 0 },
    { catalogId: 'cat-star', pos: [-2.8, 0, -3.1], rotY: 0.8 },
    { catalogId: 'cat-gift', pos: [2.5, 0, 2.4], rotY: 0.2 },
    { catalogId: 'cat-sticker-heart', pos: [0, 0, -3.8], rotY: 0 },
  ];

  const seeded: VenueObject3D[] = starterSpecs.map((spec, idx) => {
    const cat = COLLECTIBLE_CATALOG.find((c) => c.id === spec.catalogId) || COLLECTIBLE_CATALOG[0];
    return {
      id: `vobj-${venueId}-${idx + 1}`,
      venueId,
      catalogId: cat.id,
      name: cat.name,
      kind: cat.kind,
      modelType: cat.modelType,
      emoji: cat.emoji,
      color: cat.color,
      points: cat.points,
      requiresKey: Boolean(cat.requiresKey),
      position: spec.pos,
      rotation: [0, spec.rotY, 0],
      scale: 1,
      ownerId: 'system-arena',
      ownerName: 'Arena Drop',
      collectedBy: null,
      collectedAt: null,
      version: 1,
      createdAt: now,
    };
  });

  db.venueObjects[venueId] = seeded;
  persistDb();
  return seeded;
}

// Tile Proxy Cache (LRU in-memory + disk)
const tileMemCache = new Map<string, { buf: Buffer; contentType: string; ts: number }>();
const TILE_MEM_LIMIT = 400;

function getMapProviderConfig() {
  const maptilerKey = process.env.MAPTILER_API_KEY?.trim();
  if (maptilerKey) {
    return {
      provider: 'MapTiler Streets (Server Proxy)',
      attribution: '© MapTiler © OpenStreetMap contributors',
      maxZoom: 19,
    };
  }
  if (IS_PROD) {
    return {
      provider: 'Esri World Street & Topo (Server Cached)',
      attribution: 'Tiles © Esri & GIS Community',
      maxZoom: 18,
    };
  }
  return {
    provider: 'OpenStreetMap Standard (Server Cached)',
    attribution: '© OpenStreetMap contributors',
    maxZoom: 19,
  };
}

function getUpstreamTileUrl(theme: string, z: number, x: number, y: number): string[] {
  const maptilerKey = process.env.MAPTILER_API_KEY?.trim();
  if (maptilerKey) {
    const style = theme === 'dark' ? 'streets-v2-dark' : 'streets-v2';
    return [
      `https://api.maptiler.com/maps/${style}/256/${z}/${x}/${y}.png?key=${encodeURIComponent(maptilerKey)}`,
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
    ];
  }
  if (IS_PROD) {
    return [
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${y}/${x}`,
    ];
  }
  return [
    `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
  ];
}

// Spatial POI Cache (ONLY stores real OSM results, never synthetic fallbacks)
const poiCache = new Map<string, { ts: number; lat: number; lng: number; venues: SocialMapVenue[] }>();
const reverseAreaCache = new Map<string, { ts: number; label: string }>();

function mapOsmTagsToCategory(tags: Record<string, string> | undefined): VenueCategory {
  if (!tags) return 'attraction';
  const amenity = (tags.amenity || '').toLowerCase();
  const shop = (tags.shop || '').toLowerCase();
  const leisure = (tags.leisure || '').toLowerCase();
  if (amenity === 'cafe' || amenity === 'coffee_shop' || amenity === 'ice_cream' || shop === 'coffee' || shop === 'bakery') {
    return 'cafe';
  }
  if (amenity === 'restaurant' || amenity === 'fast_food' || amenity === 'bistro' || amenity === 'food_court') {
    return 'restaurant';
  }
  if (shop === 'mall' || shop === 'department_store') return 'mall';
  if (leisure === 'park' || leisure === 'garden') return 'park';
  return 'attraction';
}

function formatOsmAddress(tags: Record<string, string> | undefined, category: VenueCategory): string {
  if (!tags) return 'OpenStreetMap Venue';
  const streetPart = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
  const parts = [streetPart, tags['addr:suburb'] || tags['addr:neighbourhood'], tags['addr:city']].filter(Boolean);
  const cuisine = tags.cuisine ? tags.cuisine.split(';')[0].replace(/_/g, ' ') : '';
  const addrText = parts.join(', ');
  if (cuisine && addrText) return `${cuisine} · ${addrText}`;
  if (addrText) return addrText;
  if (cuisine) return `${cuisine} · Nearby ${category}`;
  return tags['addr:full'] || `Nearby ${category}`;
}

async function fetchReverseAreaName(lat: number, lng: number): Promise<string | null> {
  const key = `${lat.toFixed(2)}:${lng.toFixed(2)}`;
  const cached = reverseAreaCache.get(key);
  if (cached && Date.now() - cached.ts < 15 * 60_000) {
    return cached.label;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2200);
    const resp = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=14&addressdetails=1`,
      {
        headers: { 'User-Agent': 'PookieMatch/2.0 (SocialMap)', 'Accept-Language': 'en' },
        signal: controller.signal,
      }
    );
    clearTimeout(timer);
    if (resp.ok) {
      const data = (await resp.json()) as {
        address?: Record<string, string>;
        display_name?: string;
      };
      const a = data.address || {};
      const area =
        a.suburb || a.neighbourhood || a.city_district || a.town || a.village || a.city || '';
      const city = a.city || a.town || a.state_district || a.state || '';
      const label = [area, city && city !== area ? city : ''].filter(Boolean).join(', ') ||
        (data.display_name ? data.display_name.split(',').slice(0, 2).join(', ') : '');
      if (label) {
        reverseAreaCache.set(key, { ts: Date.now(), label });
        return label;
      }
    }
  } catch {
    // non-fatal
  }
  return null;
}

async function fetchOverpassVenues(lat: number, lng: number): Promise<SocialMapVenue[]> {
  const radius = 3500;
  const overpassQuery = `[out:json][timeout:7];(
    nwr["amenity"="cafe"](around:${radius},${lat},${lng});
    nwr["amenity"~"^(restaurant|fast_food|coffee_shop|ice_cream|bistro)$"](around:${radius},${lat},${lng});
    nwr["shop"~"^(coffee|bakery|mall)$"](around:${radius},${lat},${lng});
    nwr["leisure"="park"](around:${radius},${lat},${lng});
  );out center 60;`;

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];

  for (const endpoint of endpoints) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'PookieMatch/2.0 (SocialMap)',
        },
        body: `data=${encodeURIComponent(overpassQuery)}`,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!resp.ok) continue;
      const json = (await resp.json()) as {
        elements?: Array<{
          type?: string;
          id: number;
          lat?: number;
          lon?: number;
          center?: { lat: number; lon: number };
          tags?: Record<string, string>;
        }>;
      };

      const seenNames = new Set<string>();
      const mapped: SocialMapVenue[] = [];
      for (const el of json.elements || []) {
        const elLat = el.lat ?? el.center?.lat;
        const elLng = el.lon ?? el.center?.lon;
        const name = el.tags?.name?.trim();
        if (!elLat || !elLng || !name) continue;
        const cat = mapOsmTagsToCategory(el.tags);
        const dedupKey = `${name.toLowerCase()}:${cat}`;
        if (seenNames.has(dedupKey)) continue;
        seenNames.add(dedupKey);

        mapped.push({
          id: `osm-${el.type || 'n'}-${el.id}`,
          name,
          category: cat,
          lat: elLat,
          lng: elLng,
          address: formatOsmAddress(el.tags, cat),
          source: 'osm',
          distanceKm: haversineKm(lat, lng, elLat, elLng),
        });
      }

      if (mapped.length >= 2) {
        return mapped.sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0)).slice(0, 42);
      }
    } catch {
      // try next Overpass mirror
    }
  }
  return [];
}

async function fetchNominatimNearbyFood(lat: number, lng: number): Promise<SocialMapVenue[]> {
  const delta = 0.045; // ~5 km bounding box around live coordinates
  const viewbox = `${(lng - delta).toFixed(5)},${(lat + delta).toFixed(5)},${(lng + delta).toFixed(5)},${(lat - delta).toFixed(5)}`;

  const queryType = async (term: 'cafe' | 'restaurant'): Promise<SocialMapVenue[]> => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=12&bounded=1&viewbox=${encodeURIComponent(viewbox)}&q=${term}`;
      const resp = await fetch(url, {
        headers: { 'User-Agent': 'PookieMatch/2.0 (SocialMap)', 'Accept-Language': 'en' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) return [];
      const rows = (await resp.json()) as Array<{
        place_id: number;
        lat: string;
        lon: string;
        name?: string;
        display_name?: string;
        address?: Record<string, string>;
      }>;
      const out: SocialMapVenue[] = [];
      for (const r of rows) {
        const rLat = Number(r.lat);
        const rLng = Number(r.lon);
        const rawName = r.name?.trim() || r.display_name?.split(',')[0]?.trim();
        if (!Number.isFinite(rLat) || !Number.isFinite(rLng) || !rawName) continue;
        const a = r.address || {};
        const addr =
          [a.road, a.suburb || a.neighbourhood, a.city || a.town].filter(Boolean).join(', ') ||
          r.display_name?.split(',').slice(1, 3).join(', ').trim() ||
          `Nearby ${term}`;
        out.push({
          id: `nom-${r.place_id}`,
          name: rawName,
          category: term,
          lat: rLat,
          lng: rLng,
          address: addr,
          source: 'osm',
          distanceKm: haversineKm(lat, lng, rLat, rLng),
        });
      }
      return out;
    } catch {
      return [];
    }
  };

  const [cafes, restaurants] = await Promise.all([queryType('cafe'), queryType('restaurant')]);
  const combined = [...cafes, ...restaurants];
  const seen = new Set<string>();
  return combined
    .filter((v) => {
      const k = `${v.name.toLowerCase()}:${v.category}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
}

async function fetchNearbyVenues(
  lat: number,
  lng: number,
  category?: string,
  query?: string,
  forceRefresh = false
): Promise<{ venues: SocialMapVenue[]; liveSource: 'osm' | 'directory' }> {
  const cellKey = `${lat.toFixed(2)}:${lng.toFixed(2)}`;
  const cached = poiCache.get(cellKey);
  let venues: SocialMapVenue[] | null = null;
  let liveSource: 'osm' | 'directory' = 'osm';

  if (
    !forceRefresh &&
    cached &&
    Date.now() - cached.ts < 5 * 60 * 1000 &&
    haversineKm(lat, lng, cached.lat, cached.lng) < 0.6
  ) {
    venues = cached.venues;
  } else {
    const osmPlaces = await fetchOverpassVenues(lat, lng);
    if (osmPlaces.length >= 2) {
      venues = osmPlaces;
      poiCache.set(cellKey, { ts: Date.now(), lat, lng, venues });
    } else {
      const nominatimPlaces = await fetchNominatimNearbyFood(lat, lng);
      if (nominatimPlaces.length > 0) {
        venues = nominatimPlaces;
        poiCache.set(cellKey, { ts: Date.now(), lat, lng, venues });
      }
    }
  }

  if (!venues || venues.length === 0) {
    // Do NOT poison poiCache with synthetic directory fallback
    venues = buildFallbackVenuesNear(lat, lng);
    liveSource = 'directory';
  }

  const withDistances = venues
    .map((v) => ({ ...v, distanceKm: haversineKm(lat, lng, v.lat, v.lng) }))
    .filter((v) => {
      if (!category || category === 'all') return true;
      if (category === 'food') return v.category === 'cafe' || v.category === 'restaurant';
      return v.category === category;
    })
    .filter((v) =>
      !query
        ? true
        : v.name.toLowerCase().includes(query.toLowerCase()) ||
          v.address.toLowerCase().includes(query.toLowerCase()) ||
          v.category.includes(query.toLowerCase())
    )
    .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));

  return { venues: withDistances, liveSource };
}

const CITY_DIRECTORY: Array<{ name: string; lat: number; lng: number }> = [
  { name: 'Mumbai', lat: 19.076, lng: 72.8777 },
  { name: 'Bandra, Mumbai', lat: 19.0596, lng: 72.8295 },
  { name: 'Bengaluru', lat: 12.9716, lng: 77.5946 },
  { name: 'Indiranagar, Bengaluru', lat: 12.9784, lng: 77.6408 },
  { name: 'Delhi', lat: 28.6139, lng: 77.209 },
  { name: 'Connaught Place, Delhi', lat: 28.6315, lng: 77.2167 },
  { name: 'Pune', lat: 18.5204, lng: 73.8567 },
  { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  { name: 'Jaipur', lat: 26.9124, lng: 75.7873 },
  { name: 'Goa', lat: 15.2993, lng: 74.124 },
  { name: 'London', lat: 51.5072, lng: -0.1276 },
  { name: 'New York', lat: 40.7128, lng: -74.006 },
  { name: 'Tokyo', lat: 35.6762, lng: 139.6503 },
];

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  const allowedOrigins = new Set<string>(
    [
      process.env.APP_URL,
      ...(process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : []),
    ]
      .map((s) => s?.trim())
      .filter((s): s is string => Boolean(s))
  );

  // Security headers & CORS
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (allowedOrigins.size === 0 || allowedOrigins.has(origin) || origin.includes('localhost') || origin.includes('.run.app'))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)');
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '20mb' }));

  // Health Check
  app.get('/api/health', (_req, res) => {
    const tileCfg = getMapProviderConfig();
    let wsConnections = 0;
    for (const set of wsClients.values()) wsConnections += set.size;
    res.json({
      ok: true,
      env: IS_PROD ? 'production' : 'development',
      mapProvider: tileCfg.provider,
      wsConnections,
      usersCount: db.users.length,
      demoProfilesCount: DEMO_PROFILES.length,
      uptimeSec: Math.round(process.uptime()),
    });
  });

  // Auth Endpoints
  app.post('/api/auth/register', rateLimit('auth', 20, 60_000), (req, res) => {
    const { name, email, password, age, adultConfirmed, city } = req.body || {};
    const parsedAge = Number(age);
    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      res.status(400).json({ error: 'Please enter your first name (at least 2 characters).' });
      return;
    }
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (!password || typeof password !== 'string' || password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    if (!Number.isFinite(parsedAge) || parsedAge < 18 || adultConfirmed !== true) {
      res.status(403).json({ error: 'Access denied: PookieMatch 2.0 is strictly restricted to verified adults aged 18+.' });
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (db.users.some((u) => u.email.toLowerCase() === cleanEmail)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const now = Date.now();
    const newUser: StoredUser = {
      id: `user-${crypto.randomUUID().slice(0, 8)}`,
      email: cleanEmail,
      passwordHash: hashPassword(password),
      name: name.trim(),
      age: parsedAge,
      adultVerified: true,
      bio: 'New to PookieMatch 2.0! Ready for Compatibility Sync & Social Map treasure hunts.',
      interests: ['Coffee Dates', 'Arcade', 'Music'],
      photos: [
        `data:image/svg+xml;utf8,${encodeURIComponent(
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 540"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ec4899"/><stop offset="100%" stop-color="#8b5cf6"/></linearGradient></defs><rect width="420" height="540" fill="url(#g)"/><text x="210" y="290" text-anchor="middle" font-family="sans-serif" font-size="110" font-weight="800" fill="#ffffff">${name.trim().slice(0, 2).toUpperCase()}</text></svg>`
        )}`,
      ],
      city: typeof city === 'string' && city.trim() ? city.trim() : 'Mumbai',
      verificationStatus: 'verified',
      isDemo: false,
      points: 100,
      badges: ['Verified 18+'],
      treasureInventory: [],
      themePreference: 'system',
      avatarConfig: {
        skinTone: '#eab896',
        hairStyle: 'wavy',
        hairColor: '#1c1426',
        outfit: 'hoodie',
        outfitColor: '#ec4899',
        accessory: 'none',
        expression: 'happy',
        pose: 'idle',
      },
      activityStatus: {
        type: 'relaxing',
        label: 'Relaxing',
        emoji: '🌴',
        updatedAt: now,
        expiresAt: null,
      },
      locationPrivacy: {
        sharingEnabled: false,
        ghostMode: true,
        shareMode: 'all_friends',
        allowedFriendIds: [],
        excludedFriendIds: [],
        lastLat: null,
        lastLng: null,
        lastUpdatedAt: null,
        expiresAt: null,
      },
      blockedUserIds: [],
      notificationPrefs: {
        matches: true,
        messages: true,
        syncChallenges: true,
        mapTreasures: true,
      },
      lastSeenAt: now,
      createdAt: now,
    };

    db.users.push(newUser);
    const token = crypto.randomBytes(32).toString('hex');
    db.sessions.push({ token, userId: newUser.id, createdAt: now, expiresAt: now + 14 * 86400_000 });
    persistDb();
    setSessionCookie(res, req, token);
    res.status(201).json({ user: sanitizeUser(newUser), token });
  });

  app.post('/api/auth/login', rateLimit('auth', 25, 60_000), (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const cleanEmail = String(email).trim().toLowerCase();
    const user = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
    if (!user || !verifyPassword(String(password), user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (!user.adultVerified || user.age < 18) {
      res.status(403).json({ error: 'Only verified 18+ adults can sign in.' });
      return;
    }
    const now = Date.now();
    const token = crypto.randomBytes(32).toString('hex');
    db.sessions.push({ token, userId: user.id, createdAt: now, expiresAt: now + 14 * 86400_000 });
    user.lastSeenAt = now;
    persistDb();
    setSessionCookie(res, req, token);
    res.json({ user: sanitizeUser(user), token });
  });

  app.post('/api/auth/demo-login', (req, res) => {
    const { account } = req.body || {};
    const targetId = account === 'rohan' ? 'user-rohan' : 'user-soniya';
    const user = db.users.find((u) => u.id === targetId);
    if (!user) {
      res.status(404).json({ error: 'Explorer test account not found.' });
      return;
    }
    const now = Date.now();
    const token = crypto.randomBytes(32).toString('hex');
    db.sessions.push({ token, userId: user.id, createdAt: now, expiresAt: now + 14 * 86400_000 });
    user.lastSeenAt = now;
    persistDb();
    setSessionCookie(res, req, token);
    res.json({ user: sanitizeUser(user), token });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractToken(req);
    if (token) {
      db.sessions = db.sessions.filter((s) => s.token !== token);
      persistDb();
    }
    clearSessionCookie(res, req);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: sanitizeUser(req.user!), token: req.sessionToken });
  });

  // Profile & Settings
  app.patch('/api/profile', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const {
      name,
      bio,
      interests,
      photos,
      city,
      themePreference,
      avatarConfig,
      activityStatus,
      notificationPrefs,
      locationPrivacy,
    } = req.body || {};

    if (typeof name === 'string' && name.trim().length >= 2) user.name = name.trim().slice(0, 40);
    if (typeof bio === 'string') user.bio = bio.trim().slice(0, 320);
    if (Array.isArray(interests)) {
      user.interests = interests.filter((i): i is string => typeof i === 'string').slice(0, 12);
    }
    if (Array.isArray(photos)) {
      user.photos = photos
        .filter(
          (p): p is string =>
            typeof p === 'string' &&
            (p.startsWith('data:image/') ||
              p.startsWith('https://') ||
              p.startsWith('http://') ||
              p.startsWith('/src/assets/')) &&
            p.length <= 5_000_000
        )
        .slice(0, 6);
    }
    if (typeof city === 'string' && city.trim()) user.city = city.trim().slice(0, 50);
    if (themePreference === 'bright' || themePreference === 'dark' || themePreference === 'system') {
      user.themePreference = themePreference;
    }
    if (avatarConfig && typeof avatarConfig === 'object') {
      user.avatarConfig = { ...user.avatarConfig, ...avatarConfig };
    }
    if (activityStatus && typeof activityStatus === 'object') {
      const found = ACTIVITY_OPTIONS.find((a) => a.type === activityStatus.type);
      if (found) {
        const expMin = Number(activityStatus.expiresInMinutes);
        user.activityStatus = {
          type: found.type,
          label: found.label,
          emoji: found.emoji,
          updatedAt: Date.now(),
          expiresAt: Number.isFinite(expMin) && expMin > 0 ? Date.now() + expMin * 60_000 : null,
        };
        const friends = getMutualFriendIds(user.id);
        broadcastToUsers(friends, 'map:friend_activity', {
          userId: user.id,
          activityStatus: user.activityStatus,
        });
      }
    }
    if (notificationPrefs && typeof notificationPrefs === 'object') {
      user.notificationPrefs = { ...user.notificationPrefs, ...notificationPrefs };
    }
    if (locationPrivacy && typeof locationPrivacy === 'object') {
      const prevSharing = user.locationPrivacy.sharingEnabled;
      user.locationPrivacy = {
        ...user.locationPrivacy,
        sharingEnabled: Boolean(locationPrivacy.sharingEnabled ?? user.locationPrivacy.sharingEnabled),
        ghostMode: Boolean(locationPrivacy.ghostMode ?? user.locationPrivacy.ghostMode),
        shareMode: locationPrivacy.shareMode === 'selected_friends' ? 'selected_friends' : 'all_friends',
        allowedFriendIds: Array.isArray(locationPrivacy.allowedFriendIds)
          ? locationPrivacy.allowedFriendIds
          : user.locationPrivacy.allowedFriendIds,
        excludedFriendIds: Array.isArray(locationPrivacy.excludedFriendIds)
          ? locationPrivacy.excludedFriendIds
          : user.locationPrivacy.excludedFriendIds,
      };
      if (user.locationPrivacy.ghostMode || !user.locationPrivacy.sharingEnabled) {
        user.locationPrivacy.sharingEnabled = false;
        user.locationPrivacy.ghostMode = true;
        user.locationPrivacy.lastLat = null;
        user.locationPrivacy.lastLng = null;
        user.locationPrivacy.lastUpdatedAt = null;
        if (prevSharing) {
          broadcastToUsers(getMutualFriendIds(user.id), 'map:friend_stopped', { userId: user.id });
        }
      }
    }

    persistDb();
    res.json({ user: sanitizeUser(user) });
  });

  app.delete('/api/profile', requireAuth, (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    db.users = db.users.filter((u) => u.id !== uid);
    db.sessions = db.sessions.filter((s) => s.userId !== uid);
    db.swipes = db.swipes.filter((s) => s.fromUserId !== uid && s.toUserId !== uid);
    db.matches = db.matches.filter((m) => !m.userIds.includes(uid));
    persistDb();
    clearSessionCookie(res, req);
    res.json({ ok: true });
  });

  // Unlimited Cursor-Based Discover Queue
  app.get('/api/discover', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const limit = Math.min(Math.max(Number(req.query.limit) || 12, 1), 30);
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : '';

    const swipedIds = new Set(db.swipes.filter((s) => s.fromUserId === user.id).map((s) => s.toUserId));
    const blockedSet = new Set(user.blockedUserIds);

    // Combine eligible real 18+ users (not self, not blocked, not already swiped) + 54 clearly labeled synthetic demo profiles
    const realCandidates: DiscoverProfile[] = db.users
      .filter(
        (u) =>
          u.id !== user.id &&
          u.adultVerified &&
          u.age >= 18 &&
          !blockedSet.has(u.id) &&
          !u.blockedUserIds.includes(user.id) &&
          !swipedIds.has(u.id)
      )
      .map((u) => ({
        id: u.id,
        name: u.name,
        age: u.age,
        bio: u.bio,
        interests: u.interests,
        photos: u.photos,
        city: u.city,
        distanceKm: 3,
        verificationStatus: 'verified',
        isDemo: false,
        compatibilityHint: 88,
        compatibilityTraits: u.interests.slice(0, 2),
        avatarConfig: u.avatarConfig,
        online: isUserOnline(u.id),
      }));

    const demoCandidates: DiscoverProfile[] = DEMO_PROFILES.filter(
      (d) => !swipedIds.has(d.id) && !blockedSet.has(d.id)
    );

    const pool = [...realCandidates, ...demoCandidates];
    let startIndex = 0;
    if (cursor) {
      const idx = pool.findIndex((p) => p.id === cursor);
      if (idx !== -1) startIndex = idx + 1;
    }

    const slice = pool.slice(startIndex, startIndex + limit);
    const nextCursor = slice.length > 0 && startIndex + slice.length < pool.length ? slice[slice.length - 1].id : null;

    res.json({
      profiles: slice,
      nextCursor,
      hasMore: nextCursor !== null,
      totalRemaining: pool.length,
      swipedCount: swipedIds.size,
    });
  });

  // Swipes & Mutual Matching
  app.post('/api/swipes', requireAuth, rateLimit('swipe', 180, 60_000), (req: AuthedRequest, res) => {
    const user = req.user!;
    const { targetUserId, action } = req.body || {};
    if (!targetUserId || (action !== 'like' && action !== 'superlike' && action !== 'pass')) {
      res.status(400).json({ error: 'Valid targetUserId and swipe action are required.' });
      return;
    }
    if (targetUserId === user.id) {
      res.status(400).json({ error: 'Cannot swipe on your own profile.' });
      return;
    }

    const existing = db.swipes.find((s) => s.fromUserId === user.id && s.toUserId === targetUserId);
    if (existing) {
      res.json({ swipe: existing, matched: false, duplicate: true });
      return;
    }

    const swipe: SwipeRecord = {
      id: `swp-${crypto.randomUUID().slice(0, 10)}`,
      fromUserId: user.id,
      toUserId: targetUserId,
      action: action as SwipeAction,
      createdAt: Date.now(),
    };
    db.swipes.push(swipe);

    let matched = false;
    let matchRecord: MatchRecord | undefined;

    if (action === 'like' || action === 'superlike') {
      const isTargetDemo = targetUserId.startsWith('demo-');
      const reciprocal = db.swipes.find(
        (s) =>
          s.fromUserId === targetUserId &&
          s.toUserId === user.id &&
          (s.action === 'like' || s.action === 'superlike')
      );

      // Real users require reciprocal like; demo profiles match on superlike or alternating demo reciprocity
      const demoIdx = isTargetDemo ? Number(targetUserId.replace('demo-', '')) : 0;
      const demoReciprocates = isTargetDemo && (action === 'superlike' || demoIdx % 3 === 1);

      if (reciprocal || demoReciprocates) {
        const existingMatch = db.matches.find(
          (m) => m.userIds.includes(user.id) && m.userIds.includes(targetUserId)
        );
        if (!existingMatch) {
          matchRecord = {
            id: `match-${crypto.randomUUID().slice(0, 8)}`,
            userIds: [user.id, targetUserId],
            via: 'swipe',
            compatibilityScore: action === 'superlike' ? 95 : 86,
            createdAt: Date.now(),
          };
          db.matches.push(matchRecord);
          matched = true;

          if (!isTargetDemo) {
            sendToUser(targetUserId, 'match:new', {
              match: matchRecord,
              fromUser: toPublicSummary(user),
            });
          }
        }
      }
    }

    persistDb();
    res.json({ swipe, matched, match: matchRecord });
  });

  app.get('/api/swipes/history', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const mySwipes = db.swipes
      .filter((s) => s.fromUserId === user.id)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 120)
      .map((s) => {
        const real = db.users.find((u) => u.id === s.toUserId);
        const demo = DEMO_PROFILES.find((d) => d.id === s.toUserId);
        return {
          ...s,
          targetName: real?.name || demo?.name || 'Explorer',
          targetPhoto: real?.photos[0] || demo?.photos[0] || '',
          isDemo: Boolean(demo),
        };
      });
    res.json({ history: mySwipes });
  });

  // Matches & Safety (Unmatch, Block, Report)
  app.get('/api/matches', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const blocked = new Set(user.blockedUserIds);
    const list = db.matches
      .filter((m) => m.userIds.includes(user.id))
      .map((m) => {
        const otherId = m.userIds[0] === user.id ? m.userIds[1] : m.userIds[0];
        if (blocked.has(otherId)) return null;
        const realOther = db.users.find((u) => u.id === otherId);
        if (realOther) {
          if (realOther.blockedUserIds.includes(user.id)) return null;
          return { ...m, otherUser: toPublicSummary(realOther) };
        }
        const demoOther = DEMO_PROFILES.find((d) => d.id === otherId);
        if (demoOther) {
          return {
            ...m,
            otherUser: {
              id: demoOther.id,
              name: demoOther.name,
              age: demoOther.age,
              bio: demoOther.bio,
              interests: demoOther.interests,
              photos: demoOther.photos,
              city: demoOther.city,
              verificationStatus: 'demo' as const,
              isDemo: true,
              avatarConfig: demoOther.avatarConfig,
              activityStatus: ACTIVITY_OPTIONS[0]
                ? { ...ACTIVITY_OPTIONS[0], updatedAt: Date.now() }
                : { type: 'relaxing' as const, label: 'Relaxing', emoji: '🌴', updatedAt: Date.now() },
              online: Boolean(demoOther.online),
              lastSeenAt: Date.now(),
            },
          };
        }
        return null;
      })
      .filter(Boolean)
      .sort((a, b) => (b!.lastMessageAt || b!.createdAt) - (a!.lastMessageAt || a!.createdAt));

    res.json({ matches: list });
  });

  app.post('/api/matches/:matchId/unmatch', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { matchId } = req.params;
    const match = db.matches.find((m) => m.id === matchId && m.userIds.includes(user.id));
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const otherId = match.userIds[0] === user.id ? match.userIds[1] : match.userIds[0];
    db.matches = db.matches.filter((m) => m.id !== matchId);
    persistDb();
    sendToUser(otherId, 'match:removed', { matchId });
    res.json({ ok: true });
  });

  app.post('/api/safety/block', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { targetUserId } = req.body || {};
    if (!targetUserId || targetUserId === user.id) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    if (!user.blockedUserIds.includes(targetUserId)) {
      user.blockedUserIds.push(targetUserId);
    }
    db.matches = db.matches.filter((m) => !(m.userIds.includes(user.id) && m.userIds.includes(targetUserId)));
    persistDb();
    res.json({ ok: true, blockedUserIds: user.blockedUserIds });
  });

  app.post('/api/safety/unblock', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { targetUserId } = req.body || {};
    user.blockedUserIds = user.blockedUserIds.filter((id) => id !== targetUserId);
    persistDb();
    res.json({ ok: true, blockedUserIds: user.blockedUserIds });
  });

  app.post('/api/safety/report', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { targetUserId, reason } = req.body || {};
    if (!targetUserId || !reason) {
      res.status(400).json({ error: 'Target user and reason are required.' });
      return;
    }
    db.reports.push({
      id: `rep-${crypto.randomUUID().slice(0, 8)}`,
      reporterId: user.id,
      targetUserId: String(targetUserId),
      reason: String(reason).slice(0, 400),
      createdAt: Date.now(),
    });
    persistDb();
    res.json({ ok: true });
  });

  // Two-Device Live Compatibility Sync
  app.get('/api/sync/active', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const sessions = db.syncSessions
      .filter(
        (s) =>
          (s.challengerId === user.id || s.targetId === user.id) &&
          s.status !== 'declined' &&
          s.status !== 'abandoned'
      )
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 10);
    res.json({ sessions });
  });

  app.get('/api/sync/:sessionId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const session = db.syncSessions.find((s) => s.id === req.params.sessionId);
    if (!session || (session.challengerId !== user.id && session.targetId !== user.id)) {
      res.status(404).json({ error: 'Sync session not found.' });
      return;
    }
    res.json({ session: redactSyncAnswersForUser(session, user.id) });
  });

  function redactSyncAnswersForUser(session: SyncSession, viewerId: string): SyncSession {
    if (session.status === 'completed') return session;
    // Never reveal the other user's answer before the round or session finishes
    const redacted: Record<string, Record<string, number>> = {};
    for (const q of session.questions) {
      const qAnswers = session.answers[q.id] || {};
      const bothAnswered =
        qAnswers[session.challengerId] !== undefined && qAnswers[session.targetId] !== undefined;
      if (bothAnswered) {
        redacted[q.id] = qAnswers;
      } else {
        redacted[q.id] = qAnswers[viewerId] !== undefined ? { [viewerId]: qAnswers[viewerId] } : {};
      }
    }
    return { ...session, answers: redacted };
  }

  app.post('/api/sync/challenge', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { targetUserId, thresholdPercent } = req.body || {};
    if (!targetUserId || targetUserId === user.id) {
      res.status(400).json({ error: 'Select another explorer to challenge.' });
      return;
    }

    const realTarget = db.users.find((u) => u.id === targetUserId);
    const demoTarget = DEMO_PROFILES.find((d) => d.id === targetUserId);
    if (!realTarget && !demoTarget) {
      res.status(404).json({ error: 'Target explorer not found.' });
      return;
    }

    // Pick 5 random questions deterministically for this session
    const shuffled = [...SYNC_QUESTION_BANK].sort(() => Math.random() - 0.5).slice(0, 5);
    const threshold = Math.min(Math.max(Number(thresholdPercent) || 60, 20), 100);

    const existingMatch = db.matches.find(
      (m) => m.userIds.includes(user.id) && m.userIds.includes(targetUserId)
    );

    const session: SyncSession = {
      id: `sync-${crypto.randomUUID().slice(0, 8)}`,
      challengerId: user.id,
      targetId: targetUserId,
      challengerName: user.name,
      targetName: realTarget?.name || demoTarget!.name,
      status: demoTarget ? 'active' : 'pending',
      questions: shuffled,
      currentQuestionIndex: 0,
      thresholdPercent: threshold,
      answers: {},
      matchId: existingMatch?.id,
      createdAt: Date.now(),
      startedAt: demoTarget ? Date.now() : undefined,
    };

    // If challenging a synthetic demo profile, pre-compute their private answers server-side (still hidden per round!)
    if (demoTarget) {
      for (let i = 0; i < shuffled.length; i++) {
        session.answers[shuffled[i].id] = {
          [demoTarget.id]: (demoTarget.name.charCodeAt(0) + i) % 4,
        };
      }
    }

    db.syncSessions.push(session);
    persistDb();

    if (realTarget) {
      sendToUser(realTarget.id, 'sync:challenge', {
        session: redactSyncAnswersForUser(session, realTarget.id),
      });
    }

    res.status(201).json({ session: redactSyncAnswersForUser(session, user.id) });
  });

  app.post('/api/sync/:sessionId/respond', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { accept } = req.body || {};
    const session = db.syncSessions.find((s) => s.id === req.params.sessionId);
    if (!session || session.targetId !== user.id) {
      res.status(404).json({ error: 'Sync challenge not found.' });
      return;
    }
    if (session.status !== 'pending') {
      res.status(409).json({ error: 'Challenge already responded to.' });
      return;
    }

    if (accept) {
      session.status = 'active';
      session.startedAt = Date.now();
      const existingMatch = db.matches.find(
        (m) => m.userIds.includes(session.challengerId) && m.userIds.includes(session.targetId)
      );
      if (existingMatch && !session.matchId) {
        session.matchId = existingMatch.id;
      }
      persistDb();
      sendToUser(session.challengerId, 'sync:accepted', {
        session: redactSyncAnswersForUser(session, session.challengerId),
      });
      sendToUser(session.targetId, 'sync:accepted', {
        session: redactSyncAnswersForUser(session, session.targetId),
      });
    } else {
      session.status = 'declined';
      persistDb();
      sendToUser(session.challengerId, 'sync:declined', { sessionId: session.id, byName: user.name });
    }

    res.json({ session: redactSyncAnswersForUser(session, user.id) });
  });

  app.post('/api/sync/:sessionId/answer', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { questionId, optionIndex } = req.body || {};
    const session = db.syncSessions.find((s) => s.id === req.params.sessionId);
    if (!session || (session.challengerId !== user.id && session.targetId !== user.id)) {
      res.status(404).json({ error: 'Sync session not found.' });
      return;
    }
    if (session.status !== 'active') {
      res.status(409).json({ error: 'Sync session is not active.' });
      return;
    }
    const q = session.questions.find((item) => item.id === questionId);
    const idx = Number(optionIndex);
    if (!q || !Number.isInteger(idx) || idx < 0 || idx > 3) {
      res.status(400).json({ error: 'Invalid question or answer option.' });
      return;
    }

    if (!session.answers[q.id]) session.answers[q.id] = {};
    session.answers[q.id][user.id] = idx;

    const currentQ = session.questions[session.currentQuestionIndex];
    const bothAnsweredCurrent =
      currentQ &&
      session.answers[currentQ.id]?.[session.challengerId] !== undefined &&
      session.answers[currentQ.id]?.[session.targetId] !== undefined;

    if (bothAnsweredCurrent) {
      if (session.currentQuestionIndex < session.questions.length - 1) {
        session.currentQuestionIndex += 1;
        persistDb();
        sendToUser(session.challengerId, 'sync:round_advance', {
          session: redactSyncAnswersForUser(session, session.challengerId),
        });
        sendToUser(session.targetId, 'sync:round_advance', {
          session: redactSyncAnswersForUser(session, session.targetId),
        });
      } else {
        // Compute compatibility %
        let matchesCount = 0;
        for (const item of session.questions) {
          const ans = session.answers[item.id] || {};
          if (ans[session.challengerId] !== undefined && ans[session.challengerId] === ans[session.targetId]) {
            matchesCount += 1;
          }
        }
        const pct = Math.round((matchesCount / session.questions.length) * 100);
        session.sharedCount = matchesCount;
        session.compatibilityPercent = pct;
        session.matched = pct >= session.thresholdPercent;
        session.status = 'completed';
        session.completedAt = Date.now();

        // Award points to active participants
        const cUser = db.users.find((u) => u.id === session.challengerId);
        const tUser = db.users.find((u) => u.id === session.targetId);
        if (cUser) cUser.points += 40 + matchesCount * 10;
        if (tUser) tUser.points += 40 + matchesCount * 10;

        if (session.matched) {
          let matchRec = db.matches.find(
            (m) => m.userIds.includes(session.challengerId) && m.userIds.includes(session.targetId)
          );
          let createdNewMatch = false;
          if (!matchRec) {
            matchRec = {
              id: `match-${crypto.randomUUID().slice(0, 8)}`,
              userIds: [session.challengerId, session.targetId],
              via: 'sync',
              compatibilityScore: pct,
              createdAt: Date.now(),
            };
            db.matches.push(matchRec);
            createdNewMatch = true;
          } else {
            matchRec.compatibilityScore = pct;
          }
          session.matchId = matchRec.id;

          // Migrate any messages sent during Sync mode into the unlocked match thread
          const preSyncThreadId = syncThreadId(session.challengerId, session.targetId);
          for (const m of db.messages) {
            if (m.matchId === preSyncThreadId) {
              m.matchId = matchRec.id;
              matchRec.lastMessageAt = Math.max(matchRec.lastMessageAt || 0, m.createdAt);
            }
          }

          if (createdNewMatch) {
            if (cUser && tUser) {
              sendToUser(session.challengerId, 'match:new', {
                match: matchRec,
                fromUser: toPublicSummary(tUser),
              });
              sendToUser(session.targetId, 'match:new', {
                match: matchRec,
                fromUser: toPublicSummary(cUser),
              });
            } else if (cUser) {
              sendToUser(session.challengerId, 'match:new', {
                match: matchRec,
                fromUser: getPartnerSummary(session.targetId),
              });
            }
          }
        }

        persistDb();
        sendToUser(session.challengerId, 'sync:completed', { session });
        sendToUser(session.targetId, 'sync:completed', { session });
      }
    } else {
      persistDb();
      const otherId = session.challengerId === user.id ? session.targetId : session.challengerId;
      sendToUser(otherId, 'sync:partner_answered', {
        sessionId: session.id,
        questionId: q.id,
      });
    }

    res.json({ session: redactSyncAnswersForUser(session, user.id) });
  });

  function syncThreadId(userA: string, userB: string): string {
    return `sync-thread:${[userA, userB].sort().join('--')}`;
  }

  function getPartnerSummary(partnerId: string): PublicProfileSummary | null {
    const real = db.users.find((u) => u.id === partnerId);
    if (real) return toPublicSummary(real);
    const demo = DEMO_PROFILES.find((d) => d.id === partnerId);
    if (!demo) return null;
    return {
      id: demo.id,
      name: demo.name,
      age: demo.age,
      bio: demo.bio,
      interests: demo.interests,
      photos: demo.photos,
      city: demo.city,
      verificationStatus: 'demo',
      isDemo: true,
      avatarConfig: demo.avatarConfig,
      activityStatus: ACTIVITY_OPTIONS[0]
        ? { ...ACTIVITY_OPTIONS[0], updatedAt: Date.now() }
        : { type: 'relaxing', label: 'Relaxing', emoji: '🌴', updatedAt: Date.now() },
      online: true,
      lastSeenAt: Date.now(),
    };
  }

  function canPartnersCommunicate(userA: string, userB: string): boolean {
    const uA = db.users.find((u) => u.id === userA);
    const uB = db.users.find((u) => u.id === userB);
    if (uA?.blockedUserIds.includes(userB) || uB?.blockedUserIds.includes(userA)) return false;
    const hasMatch = db.matches.some((m) => m.userIds.includes(userA) && m.userIds.includes(userB));
    if (hasMatch) return true;
    const hasSync = db.syncSessions.some(
      (s) =>
        ((s.challengerId === userA && s.targetId === userB) ||
          (s.challengerId === userB && s.targetId === userA)) &&
        s.status !== 'declined' &&
        s.status !== 'abandoned'
    );
    return hasSync;
  }

  function buildInstantDemoReply(demoId: string, userText: string, senderName: string): string {
    const demo = DEMO_PROFILES.find((d) => d.id === demoId);
    const lower = userText.toLowerCase();
    const firstInterest = demo?.interests[0] || 'coffee & music';
    if (lower.includes('call') || lower.includes('audio') || lower.includes('video')) {
      return `I'm totally down for a quick call, ${senderName}! Tap the Audio or Video button anytime 📞✨`;
    }
    if (lower.includes('sync') || lower.includes('guess') || lower.includes('vibe') || lower.includes('question')) {
      return `Haha lock your Sync answer! Pretty sure we're hitting a high compatibility vibe right now ⚡💖`;
    }
    if (lower.includes('coffee') || lower.includes('cafe') || lower.includes('chai')) {
      return `Yes please! A cozy cafe meetup sounds awesome — I love ${firstInterest.toLowerCase()} too ☕✨`;
    }
    if (lower.includes('map') || lower.includes('treasure') || lower.includes('hunt') || lower.includes('3d')) {
      return `Let's race to the next venue treasure on the Social Map! Meet you in the 3D Arena 🗺️💎`;
    }
    if (lower.includes('hi') || lower.includes('hey') || lower.includes('hello') || lower.includes('hii')) {
      return `Hey ${senderName}! Super glad we connected — how's your vibe today? 😊✨`;
    }
    return `Love that, ${senderName}! ${demo?.name || 'Demo'} here — always down to chat, play Sync, or hop on a quick call 💖`;
  }

  function scheduleInstantDemoReply(
    user: StoredUser,
    demoId: string,
    threadId: string,
    match: MatchRecord | undefined,
    incomingText: string
  ) {
    if (!demoId.startsWith('demo-')) return;
    const demoName = DEMO_PROFILES.find((d) => d.id === demoId)?.name || 'Explorer';

    setTimeout(() => {
      const targetMsg = db.messages
        .filter((m) => m.matchId === threadId && m.senderId === user.id)
        .slice(-1)[0];
      if (targetMsg && !targetMsg.readBy.includes(demoId)) {
        targetMsg.readBy.push(demoId);
        persistDb();
        sendToUser(user.id, 'chat:read', { matchId: threadId, readerId: demoId });
      }
      sendToUser(user.id, 'chat:typing', {
        matchId: threadId,
        userId: demoId,
        isTyping: true,
      });
    }, 150);

    setTimeout(() => {
      const replyText = buildInstantDemoReply(demoId, incomingText, user.name);
      const replyMsg: ChatMessage = {
        id: `msg-${crypto.randomUUID().slice(0, 10)}`,
        matchId: threadId,
        senderId: demoId,
        text: replyText,
        createdAt: Date.now(),
        deliveredTo: [demoId, user.id],
        readBy: [demoId],
      };
      db.messages.push(replyMsg);
      if (match) match.lastMessageAt = replyMsg.createdAt;
      persistDb();
      sendToUser(user.id, 'chat:typing', {
        matchId: threadId,
        userId: demoId,
        isTyping: false,
      });
      sendToUser(user.id, 'chat:message', {
        message: replyMsg,
        senderName: demoName,
      });
    }, 450);
  }

  function saveAndDispatchMessage(
    sender: StoredUser,
    otherId: string,
    threadId: string,
    match: MatchRecord | undefined,
    body: { text?: unknown; imageDataUrl?: unknown; voiceDataUrl?: unknown; voiceDurationSec?: unknown }
  ): { error?: string; status?: number; message?: ChatMessage } {
    const cleanText = typeof body.text === 'string' ? body.text.trim().slice(0, 2000) : '';
    const imageDataUrl =
      typeof body.imageDataUrl === 'string' && body.imageDataUrl.startsWith('data:image/')
        ? body.imageDataUrl
        : undefined;
    const voiceDataUrl =
      typeof body.voiceDataUrl === 'string' && body.voiceDataUrl.startsWith('data:audio/')
        ? body.voiceDataUrl
        : undefined;
    const voiceDurationSec = typeof body.voiceDurationSec === 'number' ? body.voiceDurationSec : undefined;

    if (!cleanText && !imageDataUrl && !voiceDataUrl) {
      return { status: 400, error: 'Message content cannot be empty.' };
    }

    const msg: ChatMessage = {
      id: `msg-${crypto.randomUUID().slice(0, 10)}`,
      matchId: threadId,
      senderId: sender.id,
      text: cleanText,
      imageDataUrl,
      voiceDataUrl,
      voiceDurationSec,
      createdAt: Date.now(),
      deliveredTo: [sender.id, ...(isUserOnline(otherId) || otherId.startsWith('demo-') ? [otherId] : [])],
      readBy: [sender.id],
    };

    db.messages.push(msg);
    if (match) match.lastMessageAt = msg.createdAt;
    persistDb();

    broadcastToUsers([otherId, sender.id], 'chat:message', {
      message: msg,
      senderName: sender.name,
    });
    scheduleInstantDemoReply(sender, otherId, threadId, match, cleanText || 'voice or photo');
    return { message: msg };
  }

  // Chat Messaging (Match conversations + Live Sync partner threads)
  app.get('/api/messages/partner/:partnerUserId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { partnerUserId } = req.params;
    if (!canPartnersCommunicate(user.id, partnerUserId)) {
      res.status(403).json({ error: 'Match or active Sync session required to message.' });
      return;
    }
    const match = db.matches.find((m) => m.userIds.includes(user.id) && m.userIds.includes(partnerUserId));
    const threadId = match ? match.id : syncThreadId(user.id, partnerUserId);
    const altSyncId = syncThreadId(user.id, partnerUserId);

    const msgs = db.messages
      .filter((m) => m.matchId === threadId || (match && m.matchId === altSyncId))
      .sort((a, b) => a.createdAt - b.createdAt);

    let updatedRead = false;
    for (const m of msgs) {
      if (!m.readBy.includes(user.id)) {
        m.readBy.push(user.id);
        updatedRead = true;
      }
    }
    if (updatedRead) {
      persistDb();
      sendToUser(partnerUserId, 'chat:read', { matchId: threadId, readerId: user.id });
    }
    res.json({
      threadId,
      matchId: match?.id || null,
      partner: getPartnerSummary(partnerUserId),
      messages: msgs,
    });
  });

  app.post('/api/messages/partner/:partnerUserId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { partnerUserId } = req.params;
    if (!canPartnersCommunicate(user.id, partnerUserId)) {
      res.status(403).json({ error: 'Match or active Sync session required to message.' });
      return;
    }
    const match = db.matches.find((m) => m.userIds.includes(user.id) && m.userIds.includes(partnerUserId));
    const threadId = match ? match.id : syncThreadId(user.id, partnerUserId);
    const result = saveAndDispatchMessage(user, partnerUserId, threadId, match, req.body || {});
    if (result.error) {
      res.status(result.status || 400).json({ error: result.error });
      return;
    }
    res.status(201).json({ message: result.message, threadId, matchId: match?.id || null });
  });

  app.post('/api/messages/:matchId/read', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { matchId } = req.params;
    const match = db.matches.find((m) => m.id === matchId && m.userIds.includes(user.id));
    let otherId: string | null = null;
    if (match) {
      otherId = match.userIds[0] === user.id ? match.userIds[1] : match.userIds[0];
    } else if (matchId.startsWith('sync-thread:')) {
      const pair = matchId.slice('sync-thread:'.length).split('--');
      if (pair.length === 2 && pair.includes(user.id)) {
        otherId = pair[0] === user.id ? pair[1] : pair[0];
      }
    }
    if (!otherId) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    let updated = false;
    for (const m of db.messages) {
      if (m.matchId === matchId && !m.readBy.includes(user.id)) {
        m.readBy.push(user.id);
        updated = true;
      }
    }
    if (updated) {
      persistDb();
      sendToUser(otherId, 'chat:read', { matchId, readerId: user.id });
    }
    res.json({ ok: true });
  });

  app.get('/api/messages/:matchId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const match = db.matches.find((m) => m.id === req.params.matchId && m.userIds.includes(user.id));
    if (!match) {
      res.status(404).json({ error: 'Match conversation not found.' });
      return;
    }
    const msgs = db.messages.filter((m) => m.matchId === match.id).sort((a, b) => a.createdAt - b.createdAt);
    let updatedRead = false;
    for (const m of msgs) {
      if (!m.readBy.includes(user.id)) {
        m.readBy.push(user.id);
        updatedRead = true;
      }
    }
    if (updatedRead) {
      persistDb();
      const otherId = match.userIds[0] === user.id ? match.userIds[1] : match.userIds[0];
      sendToUser(otherId, 'chat:read', { matchId: match.id, readerId: user.id });
    }
    res.json({ messages: msgs });
  });

  app.post('/api/messages/:matchId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const match = db.matches.find((m) => m.id === req.params.matchId && m.userIds.includes(user.id));
    if (!match) {
      res.status(404).json({ error: 'Match conversation not found.' });
      return;
    }
    const otherId = match.userIds[0] === user.id ? match.userIds[1] : match.userIds[0];
    const result = saveAndDispatchMessage(user, otherId, match.id, match, req.body || {});
    if (result.error) {
      res.status(result.status || 400).json({ error: result.error });
      return;
    }
    res.status(201).json({ message: result.message });
  });

  // Arcade Rewards & Leaderboard
  app.post('/api/arcade/reward', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { gameId, won, points } = req.body || {};
    const validGames: ArcadeGameId[] = ['glass_slipper', 'compat_sync', 'sketch_mode', 'escape_room', 'truth_dare'];
    if (!validGames.includes(gameId)) {
      res.status(400).json({ error: 'Invalid arcade game ID.' });
      return;
    }
    const awarded = Math.min(Math.max(Number(points) || 25, 5), 150);
    user.points += awarded;
    const stats = db.arcadeStats[user.id] || { gamesPlayed: 0, wins: 0, lastPlayedAt: 0 };
    stats.gamesPlayed += 1;
    if (won) stats.wins += 1;
    stats.lastPlayedAt = Date.now();
    db.arcadeStats[user.id] = stats;

    if (stats.wins >= 3 && !user.badges.includes('Arcade Champion')) {
      user.badges.push('Arcade Champion');
    }
    persistDb();
    res.json({ points: user.points, awarded, stats, badges: user.badges });
  });

  app.get('/api/arcade/leaderboard', requireAuth, (_req, res) => {
    const board = [...db.users]
      .sort((a, b) => b.points - a.points)
      .slice(0, 20)
      .map((u, idx) => ({
        rank: idx + 1,
        userId: u.id,
        name: u.name,
        photo: u.photos[0] || '',
        points: u.points,
        treasuresCollected: u.treasureInventory.length,
        badges: u.badges,
      }));
    res.json({ leaderboard: board });
  });

  // Social Map Tile Config & Cached Proxy (Zero CARTO errors)
  app.get('/api/map/tile-config', (_req, res) => {
    const cfg = getMapProviderConfig();
    res.json({
      ...cfg,
      lightTileUrl: '/api/map/tiles/bright/{z}/{x}/{y}',
      darkTileUrl: '/api/map/tiles/dark/{z}/{x}/{y}',
    });
  });

  app.get('/api/map/tiles/:theme/:z/:x/:y', async (req, res) => {
    const { theme, z, x, y } = req.params;
    const zn = Number(z);
    const xn = Number(x);
    const yn = Number(y);
    if (!Number.isInteger(zn) || !Number.isInteger(xn) || !Number.isInteger(yn) || zn < 0 || zn > 20) {
      res.status(400).end();
      return;
    }

    const cacheKey = `${theme}-${zn}-${xn}-${yn}`;
    const memHit = tileMemCache.get(cacheKey);
    if (memHit) {
      res.setHeader('Content-Type', memHit.contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(memHit.buf);
      return;
    }

    const diskPath = path.join(TILE_CACHE_DIR, `${cacheKey}.bin`);
    if (fs.existsSync(diskPath)) {
      try {
        const buf = await fs.promises.readFile(diskPath);
        if (buf.length > 100) {
          tileMemCache.set(cacheKey, { buf, contentType: 'image/png', ts: Date.now() });
          res.setHeader('Content-Type', 'image/png');
          res.setHeader('Cache-Control', 'public, max-age=86400');
          res.send(buf);
          return;
        }
      } catch {
        // continue to fetch
      }
    }

    const urls = getUpstreamTileUrl(theme, zn, xn, yn);
    for (const url of urls) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4500);
        const upstream = await fetch(url, {
          headers: { 'User-Agent': 'PookieMatch/2.0 (https://pookiematch.app)' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (upstream.ok) {
          const arrayBuf = await upstream.arrayBuffer();
          const buf = Buffer.from(arrayBuf);
          const contentType = upstream.headers.get('content-type') || 'image/png';
          if (tileMemCache.size >= TILE_MEM_LIMIT) {
            const firstKey = tileMemCache.keys().next().value;
            if (firstKey) tileMemCache.delete(firstKey);
          }
          tileMemCache.set(cacheKey, { buf, contentType, ts: Date.now() });
          fs.promises.writeFile(diskPath, buf).catch(() => {});
          res.setHeader('Content-Type', contentType);
          res.setHeader('Cache-Control', 'public, max-age=86400');
          res.send(buf);
          return;
        }
      } catch {
        // Try next backup provider
      }
    }

    res.status(502).json({ error: 'Tile provider temporarily unavailable.' });
  });

  // Geocode City / Neighborhood Search
  app.get('/api/map/geocode', requireAuth, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.json({ results: CITY_DIRECTORY.slice(0, 6) });
      return;
    }
    const localMatches = CITY_DIRECTORY.filter((c) => c.name.toLowerCase().includes(q.toLowerCase()));
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const resp = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`,
        {
          headers: { 'User-Agent': 'PookieMatch/2.0 (SocialMap)' },
          signal: controller.signal,
        }
      );
      clearTimeout(timer);
      if (resp.ok) {
        const rows = (await resp.json()) as Array<{ display_name: string; lat: string; lon: string }>;
        if (rows.length > 0) {
          res.json({
            results: rows.map((r) => ({
              name: r.display_name.split(',').slice(0, 2).join(', '),
              lat: Number(r.lat),
              lng: Number(r.lon),
            })),
          });
          return;
        }
      }
    } catch {
      // Fallback to directory
    }
    res.json({ results: localMatches });
  });

  // Real Nearby Cafes, Malls, Restaurants & Parks
  app.get('/api/map/venues', requireAuth, async (req, res) => {
    const rawLat = Number(req.query.lat);
    const rawLng = Number(req.query.lng);
    const lat = Number.isFinite(rawLat) ? rawLat : 19.076;
    const lng = Number.isFinite(rawLng) ? rawLng : 72.8777;
    const category = typeof req.query.category === 'string' ? req.query.category : 'all';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

    const [{ venues, liveSource }, areaName] = await Promise.all([
      fetchNearbyVenues(lat, lng, category, q, forceRefresh),
      fetchReverseAreaName(lat, lng),
    ]);

    res.json({ venues, center: { lat, lng }, areaName, liveSource });
  });

  // Privacy-First Live Location Sharing
  app.post('/api/map/location', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { lat, lng, consentGranted, shareMode, allowedFriendIds, expiresInMinutes } = req.body || {};
    if (consentGranted !== true) {
      res.status(403).json({ error: 'Explicit location-sharing consent is required.' });
      return;
    }
    const nLat = Number(lat);
    const nLng = Number(lng);
    if (!Number.isFinite(nLat) || !Number.isFinite(nLng) || Math.abs(nLat) > 90 || Math.abs(nLng) > 180) {
      res.status(400).json({ error: 'Invalid coordinates.' });
      return;
    }
    const now = Date.now();
    const expMin = Number(expiresInMinutes);
    user.locationPrivacy = {
      ...user.locationPrivacy,
      sharingEnabled: true,
      ghostMode: false,
      shareMode: shareMode === 'selected_friends' ? 'selected_friends' : user.locationPrivacy.shareMode,
      allowedFriendIds: Array.isArray(allowedFriendIds) ? allowedFriendIds : user.locationPrivacy.allowedFriendIds,
      lastLat: nLat,
      lastLng: nLng,
      lastUpdatedAt: now,
      expiresAt: Number.isFinite(expMin) && expMin > 0 ? now + expMin * 60_000 : null,
    };
    persistDb();

    // Broadcast ONLY to authorized mutual friends
    const mutuals = getMutualFriendIds(user.id);
    for (const fid of mutuals) {
      if (canViewerSeeLocation(user, fid)) {
        sendToUser(fid, 'map:friend_location', {
          userId: user.id,
          name: user.name,
          lat: nLat,
          lng: nLng,
          activityStatus: user.activityStatus,
          avatarConfig: user.avatarConfig,
          updatedAt: now,
        });
      }
    }

    res.json({ locationPrivacy: user.locationPrivacy });
  });

  app.post('/api/map/location/stop', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    user.locationPrivacy.sharingEnabled = false;
    user.locationPrivacy.ghostMode = true;
    user.locationPrivacy.lastLat = null;
    user.locationPrivacy.lastLng = null;
    user.locationPrivacy.lastUpdatedAt = null;
    user.locationPrivacy.expiresAt = null;
    persistDb();

    broadcastToUsers(getMutualFriendIds(user.id), 'map:friend_stopped', { userId: user.id });
    res.json({ locationPrivacy: user.locationPrivacy });
  });

  app.get('/api/map/friends', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const mutualIds = getMutualFriendIds(user.id);
    const friends: FriendMapPresence[] = [];
    for (const fid of mutualIds) {
      const friend = db.users.find((u) => u.id === fid);
      if (!friend) continue;
      const canSee = canViewerSeeLocation(friend, user.id);
      friends.push({
        userId: friend.id,
        name: friend.name,
        age: friend.age,
        photo: friend.photos[0] || '',
        avatarConfig: friend.avatarConfig,
        activityStatus: friend.activityStatus,
        online: isUserOnline(friend.id),
        lastSeenAt: friend.lastSeenAt || friend.createdAt,
        locationShared: canSee,
        lat: canSee ? friend.locationPrivacy.lastLat! : undefined,
        lng: canSee ? friend.locationPrivacy.lastLng! : undefined,
        locationUpdatedAt: canSee ? friend.locationPrivacy.lastUpdatedAt! : undefined,
      });
    }
    res.json({ friends });
  });

  // 3D Venue Treasure Scene & Multiplayer Objects
  app.get('/api/map/catalog', (_req, res) => {
    res.json({ catalog: COLLECTIBLE_CATALOG });
  });

  app.get('/api/map/venues/:venueId/scene', requireAuth, (req, res) => {
    const objects = seedVenueObjectsIfEmpty(req.params.venueId);
    res.json({ venueId: req.params.venueId, objects });
  });

  app.post('/api/map/venues/:venueId/objects', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { venueId } = req.params;
    const { catalogId, position, rotation, scale, customLabel, customImageUrl } = req.body || {};
    const cat = COLLECTIBLE_CATALOG.find((c) => c.id === catalogId);
    if (!cat) {
      res.status(400).json({ error: 'Invalid collectible catalog item.' });
      return;
    }

    const pos: [number, number, number] = Array.isArray(position) && position.length === 3
      ? [
          Math.max(-9, Math.min(9, Number(position[0]) || 0)),
          Math.max(0, Math.min(4, Number(position[1]) || 0)),
          Math.max(-9, Math.min(9, Number(position[2]) || 0)),
        ]
      : [0, 0, 0];

    const rot: [number, number, number] = Array.isArray(rotation) && rotation.length === 3
      ? [Number(rotation[0]) || 0, Number(rotation[1]) || 0, Number(rotation[2]) || 0]
      : [0, 0, 0];

    const scl = Math.max(0.5, Math.min(2.4, Number(scale) || 1));

    const obj: VenueObject3D = {
      id: `vobj-${crypto.randomUUID().slice(0, 8)}`,
      venueId,
      catalogId: cat.id,
      name: typeof customLabel === 'string' && customLabel.trim() ? customLabel.trim().slice(0, 36) : cat.name,
      kind: cat.kind,
      modelType: cat.modelType,
      emoji: cat.emoji,
      color: cat.color,
      points: cat.points,
      requiresKey: Boolean(cat.requiresKey),
      customImageUrl: typeof customImageUrl === 'string' && customImageUrl.startsWith('data:image/') ? customImageUrl : undefined,
      position: pos,
      rotation: rot,
      scale: scl,
      ownerId: user.id,
      ownerName: user.name,
      collectedBy: null,
      collectedAt: null,
      version: 1,
      createdAt: Date.now(),
    };

    const list = seedVenueObjectsIfEmpty(venueId);
    list.push(obj);
    persistDb();

    broadcastToUsers([user.id, ...getMutualFriendIds(user.id)], 'venue:object_placed', { venueId, object: obj });
    res.status(201).json({ object: obj });
  });

  app.patch('/api/map/venues/:venueId/objects/:objectId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { venueId, objectId } = req.params;
    const list = seedVenueObjectsIfEmpty(venueId);
    const obj = list.find((o) => o.id === objectId);
    if (!obj) {
      res.status(404).json({ error: 'Object not found.' });
      return;
    }
    if (obj.ownerId !== user.id && obj.ownerId !== 'system-arena') {
      res.status(403).json({ error: 'Only the creator can modify this object.' });
      return;
    }
    const { position, rotation, scale, expectedVersion } = req.body || {};
    if (typeof expectedVersion === 'number' && expectedVersion !== obj.version) {
      res.status(409).json({ error: 'Scene edit conflict. Reloaded latest object transform.', object: obj });
      return;
    }
    if (Array.isArray(position) && position.length === 3) {
      obj.position = [
        Math.max(-9, Math.min(9, Number(position[0]) || 0)),
        Math.max(0, Math.min(4, Number(position[1]) || 0)),
        Math.max(-9, Math.min(9, Number(position[2]) || 0)),
      ];
    }
    if (Array.isArray(rotation) && rotation.length === 3) {
      obj.rotation = [Number(rotation[0]) || 0, Number(rotation[1]) || 0, Number(rotation[2]) || 0];
    }
    if (typeof scale === 'number') {
      obj.scale = Math.max(0.5, Math.min(2.4, scale));
    }
    obj.version += 1;
    persistDb();

    broadcastToUsers([user.id, ...getMutualFriendIds(user.id)], 'venue:object_updated', { venueId, object: obj });
    res.json({ object: obj });
  });

  app.delete('/api/map/venues/:venueId/objects/:objectId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { venueId, objectId } = req.params;
    const list = seedVenueObjectsIfEmpty(venueId);
    const obj = list.find((o) => o.id === objectId);
    if (!obj) {
      res.status(404).json({ error: 'Object not found.' });
      return;
    }
    if (obj.ownerId !== user.id) {
      res.status(403).json({ error: 'Only the creator can delete this object.' });
      return;
    }
    db.venueObjects[venueId] = list.filter((o) => o.id !== objectId);
    persistDb();

    broadcastToUsers([user.id, ...getMutualFriendIds(user.id)], 'venue:object_deleted', { venueId, objectId });
    res.json({ ok: true });
  });

  app.post('/api/map/venues/:venueId/collect/:objectId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { venueId, objectId } = req.params;
    const { venueName, hasArenaKey } = req.body || {};
    const list = seedVenueObjectsIfEmpty(venueId);
    const obj = list.find((o) => o.id === objectId);
    if (!obj) {
      res.status(404).json({ error: 'Collectible not found.' });
      return;
    }
    if (obj.collectedBy) {
      res.status(409).json({ error: 'This treasure has already been collected!' });
      return;
    }
    if (obj.requiresKey && !hasArenaKey) {
      const userHasKey = user.treasureInventory.some((t) => t.catalogId === 'cat-key');
      if (!userHasKey) {
        res.status(403).json({ error: 'Locked Mystery Chest! Collect a Golden Arena Key first to unlock it.' });
        return;
      }
    }

    const now = Date.now();
    obj.collectedBy = user.id;
    obj.collectedAt = now;
    obj.version += 1;

    user.points += obj.points;
    user.treasureInventory.unshift({
      id: `inv-${crypto.randomUUID().slice(0, 8)}`,
      catalogId: obj.catalogId,
      name: obj.name,
      venueName: typeof venueName === 'string' && venueName ? venueName : 'Social Map Arena',
      pointsAwarded: obj.points,
      collectedAt: now,
    });
    if (user.treasureInventory.length >= 5 && !user.badges.includes('Master Collector')) {
      user.badges.push('Master Collector');
    }
    persistDb();

    broadcastToUsers([user.id, ...getMutualFriendIds(user.id), obj.ownerId], 'venue:object_collected', {
      venueId,
      objectId: obj.id,
      collectedBy: user.id,
      collectorName: user.name,
      pointsAwarded: obj.points,
    });

    res.json({
      ok: true,
      points: user.points,
      pointsAwarded: obj.points,
      object: obj,
      treasureInventory: user.treasureInventory,
      badges: user.badges,
    });
  });

  // Global error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled API error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  // Create HTTP server & WebSocket engine
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
    let token = url.searchParams.get('token');
    if (!token) {
      const cookies = parseCookies(req.headers.cookie);
      token = cookies.pm_session || null;
    }

    let authedUser = getAuthenticatedUser(token);
    if (authedUser) {
      registerSocket(authedUser.id, ws);
    }

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { event?: string; payload?: Record<string, unknown>; token?: string };
        if (msg.event === 'auth' && typeof msg.token === 'string') {
          const u = getAuthenticatedUser(msg.token);
          if (u) {
            authedUser = u;
            registerSocket(u.id, ws);
          }
          return;
        }
        if (!authedUser) return;

        const event = msg.event || '';
        const payload = msg.payload || {};

        if (event === 'chat:typing') {
          let otherId: string | null = null;
          let resolvedThreadId = typeof payload.matchId === 'string' ? payload.matchId : '';
          if (resolvedThreadId) {
            const match = db.matches.find((m) => m.id === resolvedThreadId && m.userIds.includes(authedUser!.id));
            if (match) {
              otherId = match.userIds[0] === authedUser.id ? match.userIds[1] : match.userIds[0];
            } else if (resolvedThreadId.startsWith('sync-thread:')) {
              const pair = resolvedThreadId.slice('sync-thread:'.length).split('--');
              if (pair.length === 2 && pair.includes(authedUser.id)) {
                otherId = pair[0] === authedUser.id ? pair[1] : pair[0];
              }
            }
          } else if (typeof payload.partnerUserId === 'string' && canPartnersCommunicate(authedUser.id, payload.partnerUserId)) {
            otherId = payload.partnerUserId;
            const match = db.matches.find((m) => m.userIds.includes(authedUser!.id) && m.userIds.includes(otherId!));
            resolvedThreadId = match ? match.id : syncThreadId(authedUser.id, otherId);
          }

          if (otherId && resolvedThreadId) {
            sendToUser(otherId, 'chat:typing', {
              matchId: resolvedThreadId,
              userId: authedUser.id,
              isTyping: Boolean(payload.isTyping),
            });
          }
        } else if (
          (event === 'call:offer' ||
            event === 'call:answer' ||
            event === 'call:ice' ||
            event === 'call:end' ||
            event === 'call:decline') &&
          typeof payload.targetUserId === 'string'
        ) {
          // Verify mutual match OR active/completed Sync session before allowing WebRTC call signaling
          if (canPartnersCommunicate(authedUser.id, payload.targetUserId)) {
            sendToUser(payload.targetUserId, event, {
              ...payload,
              fromUserId: authedUser.id,
              fromName: authedUser.name,
            });
          }
        } else if (event === 'sketch:stroke' && typeof payload.matchId === 'string') {
          const match = db.matches.find((m) => m.id === payload.matchId && m.userIds.includes(authedUser!.id));
          if (match) {
            const otherId = match.userIds[0] === authedUser.id ? match.userIds[1] : match.userIds[0];
            sendToUser(otherId, 'sketch:stroke', { ...payload, fromUserId: authedUser.id });
          }
        }
      } catch {
        // Ignore malformed socket frames
      }
    });

    ws.on('close', () => {
      if (authedUser) {
        const set = wsClients.get(authedUser.id);
        if (set) {
          set.delete(ws);
          if (set.size === 0) {
            wsClients.delete(authedUser.id);
            authedUser.lastSeenAt = Date.now();
            broadcastToUsers(getMutualFriendIds(authedUser.id), 'presence:update', {
              userId: authedUser.id,
              online: false,
              lastSeenAt: authedUser.lastSeenAt,
            });
          }
        }
      }
    });
  });

  function registerSocket(userId: string, ws: WebSocket) {
    let set = wsClients.get(userId);
    if (!set) {
      set = new Set();
      wsClients.set(userId, set);
    }
    set.add(ws);
    ws.send(JSON.stringify({ event: 'ws:ready', payload: { userId }, ts: Date.now() }));
    broadcastToUsers(getMutualFriendIds(userId), 'presence:update', {
      userId,
      online: true,
      lastSeenAt: Date.now(),
    });
  }

  // Mount Vite middleware in dev or static dist in production
  if (IS_PROD) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`PookieMatch 2.0 server listening on http://0.0.0.0:${PORT} (${IS_PROD ? 'prod' : 'dev'})`);
  });
}

startServer();
