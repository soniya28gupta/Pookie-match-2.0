import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import { Pool } from 'pg';
import path from 'path';
import { pathToFileURL } from 'url';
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
import {
  applyVerificationDecision,
  createProviderVerificationSession,
  getAgeVerificationProviderConfig,
  parseProviderWebhookPayload,
  ProviderConfigError,
  refreshProviderVerificationStatus,
  verifyProviderWebhookSignature,
} from './server/ageVerification.js';
import type {
  AgeVerificationProviderId,
  AgeVerificationWebhookEvent,
  ArcadeGameId,
  AuthProviderId,
  ChatMessage,
  DiscoverProfile,
  FriendMapPresence,
  MapDropRecord,
  MapFootstepRecord,
  MapMemoryKind,
  MapMemoryRecord,
  MapReactionType,
  MapVisibility,
  MapVisitRecord,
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
const DATA_DIR = (() => {
  const configured = process.env.DATA_DIR?.trim();
  if (configured) {
    try {
      fs.mkdirSync(configured, { recursive: true });
      return path.resolve(configured);
    } catch {
      // Fallback to workspace data directory if configured path is unwritable locally
    }
  }
  return path.resolve(process.cwd(), 'data');
})();
const DB_FILE = process.env.DB_FILE?.trim() ? path.resolve(process.env.DB_FILE.trim()) : path.join(DATA_DIR, 'pookiematch-db.json');
const TILE_CACHE_DIR = path.join(DATA_DIR, 'tile-cache');
const DEMO_ALLOWED = !IS_PROD || process.env.ALLOW_DEMO_LOGIN === 'true';
let pool: Pool | null = null;

function resolvePostgresSslConfig(connectionString?: string): { rejectUnauthorized: false } | undefined {
  if (!connectionString) return { rejectUnauthorized: false };
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      sslMode === 'disable' ||
      /^dpg-[a-z0-9-]+-a$/i.test(host)
    ) {
      return undefined;
    }
  } catch {
    if (connectionString.includes('localhost') || connectionString.includes('127.0.0.1')) {
      return undefined;
    }
  }
  return { rejectUnauthorized: false };
}

function getPgPool(): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: resolvePostgresSslConfig(process.env.DATABASE_URL),
      max: 10,
      connectionTimeoutMillis: 10000,
    });
  }
  return pool;
}


fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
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

export interface DatabaseSchema {
  users: StoredUser[];
  sessions: SessionRecord[];
  swipes: SwipeRecord[];
  matches: MatchRecord[];
  messages: ChatMessage[];
  syncSessions: SyncSession[];
  venueObjects: Record<string, VenueObject3D[]>;
  mapMemories: MapMemoryRecord[];
  mapDrops: MapDropRecord[];
  mapFootsteps: MapFootstepRecord[];
  mapVisits: MapVisitRecord[];
  reports: ReportRecord[];
  arcadeStats: Record<string, { gamesPlayed: number; wins: number; lastPlayedAt: number }>;
  ageVerificationEvents?: AgeVerificationWebhookEvent[];
  schemaMigrations?: Array<{ name: string; appliedAt: number }>;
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
    mapMemories: [],
    mapDrops: [],
    mapFootsteps: [],
    mapVisits: [],
    reports: [],
    arcadeStats: {},
    ageVerificationEvents: [],
    schemaMigrations: [],
  };
}

async function loadDbFromPostgres(): Promise<DatabaseSchema> {
  const result = await getPgPool().query(
    'SELECT data FROM pookiematch_state WHERE id = 1'
  );

  if (result.rows.length !== 1) {
    throw new Error('PostgreSQL state row missing. Refusing demo fallback.');
  }

  const data = typeof result.rows[0].data === 'string'
    ? JSON.parse(result.rows[0].data)
    : result.rows[0].data;

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Invalid PostgreSQL database state.');
  }

  const arrays = ['users', 'sessions', 'swipes', 'matches', 'messages', 'syncSessions', 'mapMemories', 'mapDrops', 'mapFootsteps', 'mapVisits', 'reports'];
  for (const key of arrays) {
    if (!Array.isArray(data[key])) throw new Error('Invalid database field: ' + key);
  }

  for (const key of ['venueObjects', 'arcadeStats']) {
    if (!data[key] || typeof data[key] !== 'object' || Array.isArray(data[key])) {
      throw new Error('Invalid database field: ' + key);
    }
  }

  if (!Array.isArray(data.ageVerificationEvents)) {
    data.ageVerificationEvents = [];
  }
  if (!Array.isArray(data.schemaMigrations)) {
    data.schemaMigrations = [];
  }

  if (data.users.length === 0) throw new Error('Users array is empty.');
  return data as DatabaseSchema;
}

let writeQueue: Promise<void> = Promise.resolve();
let db!: DatabaseSchema;
let customPersistFn: (() => Promise<void>) | null = null;

async function saveDbToPostgres(): Promise<void> {
  const result = await getPgPool().query(
    'UPDATE pookiematch_state SET data = $1::jsonb, updated_at = NOW() WHERE id = 1',
    [JSON.stringify(db)]
  );

  if (result.rowCount !== 1) {
    throw new Error('PostgreSQL state row missing. Save refused.');
  }
}

function persistDb(): Promise<void> {
  const operation = writeQueue
    .catch((err) => {
      console.error('Previous PostgreSQL save failed; retrying with current state:', err);
    })
    .then(() => (customPersistFn ? customPersistFn() : saveDbToPostgres()));

  writeQueue = operation;
  return operation;
}

function isEligibleAdult(
  u: Pick<UserProfile, 'age' | 'adultVerified'> | null | undefined
): boolean {
  return Boolean(u && typeof u.age === 'number' && u.age >= 18 && u.adultVerified === true);
}

function sanitizeUser(u: StoredUser): UserProfile {
  const { passwordHash: _ignored, ...rest } = u;
  const verifiedAdult = isEligibleAdult(u);
  return {
    ...rest,
    adultVerified: verifiedAdult,
    online: isUserOnline(u.id),
  };
}

function toPublicSummary(u: StoredUser): PublicProfileSummary {
  const verifiedAdult = isEligibleAdult(u);
  return {
    id: u.id,
    name: u.name,
    age: u.age,
    bio: u.bio,
    interests: u.interests,
    photos: u.photos,
    city: u.city,
    verificationStatus: verifiedAdult ? 'VERIFIED' : u.verificationStatus,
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

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractToken(req);
  const user = getAuthenticatedUser(token);
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  req.user = user;
  req.sessionToken = token || undefined;
  next();
}

function requireAdultVerified(req: AuthedRequest, res: Response, next: NextFunction): void {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!isEligibleAdult(user)) {
    res.status(403).json({
      error: 'Only verified 18+ adult accounts can access dating features.',
      code: 'AGE_VERIFICATION_REQUIRED',
      verificationStatus: user.verificationStatus,
      adultVerified: false,
    });
    return;
  }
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
  if (!isEligibleAdult(owner)) return false;
  const viewer = db.users.find((u) => u.id === viewerId);
  if (!isEligibleAdult(viewer)) return false;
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
      theme === 'dark'
        ? `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`
        : `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
    ];
  }
  if (theme === 'dark') {
    return [
      `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`,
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
    `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
    `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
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

export interface PookieServerOptions {
  enableVite?: boolean;
  demoEnabled?: boolean;
}

export async function createPookieExpressServer(opts: PookieServerOptions = {}) {
  const app = express();
  app.set('trust proxy', 1);
  const allowDemoLogin = opts.demoEnabled ?? DEMO_ALLOWED;
  const mountStaticOrVite = opts.enableVite ?? true;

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
    if (
      origin &&
      (allowedOrigins.size === 0 ||
        allowedOrigins.has(origin) ||
        origin.includes('localhost') ||
        origin.includes('127.0.0.1') ||
        origin.startsWith('capacitor://') ||
        origin.startsWith('ionic://') ||
        origin.includes('.onrender.com') ||
        origin.includes('.run.app'))
    ) {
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

  app.use(
    express.json({
      limit: '20mb',
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = Buffer.from(buf);
      },
    })
  );

  // Health Check
  app.get('/api/health', (_req, res) => {
    const tileCfg = getMapProviderConfig();
    const ageCfg = getAgeVerificationProviderConfig();
    let wsConnections = 0;
    for (const set of wsClients.values()) wsConnections += set.size;
    res.json({
      ok: true,
      env: IS_PROD ? 'production' : 'development',
      mapProvider: tileCfg.provider,
      ageVerificationConfigured: ageCfg.configured,
      ageVerificationProvider: ageCfg.activeProvider,
      demoLoginAllowed: allowDemoLogin,
      wsConnections,
      usersCount: db.users.length,
      demoProfilesCount: DEMO_PROFILES.length,
      uptimeSec: Math.round(process.uptime()),
    });
  });

  // Auth Endpoints & Identity Providers (Email/Password, Google OAuth, Mobile SMS OTP)
  const OTP_SECRET = process.env.OTP_HMAC_SECRET || crypto.randomBytes(32).toString('hex');
  interface OtpChallenge {
    codeHash?: string;
    widgetReqId?: string;
    widgetSide?: 'android' | 'web';
    mode: 'direct' | 'msg91_widget';
    expiresAt: number;
    lastSentAt: number;
    attempts: number;
  }
  const otpChallenges = new Map<string, OtpChallenge>();
  const usedWidgetTokenHashes = new Map<string, number>();
  let msg91WidgetPreferMobileEndpoint = false;
  let msg91IpBlockedUntil = 0;

  function isMsg91IpBlockedResponse(body: { code?: unknown; message?: unknown } | null | undefined): boolean {
    return (
      String(body?.code ?? '').trim() === '408' ||
      /ipblocked/i.test(String(body?.message ?? ''))
    );
  }

  function hashWidgetAccessToken(token: string): string {
    return crypto.createHmac('sha256', OTP_SECRET).update(`msg91_widget:${token}`).digest('hex');
  }

  function pruneUsedWidgetTokens() {
    const now = Date.now();
    for (const [h, exp] of usedWidgetTokenHashes.entries()) {
      if (exp <= now) usedWidgetTokenHashes.delete(h);
    }
  }

  function getMsg91WidgetConfig() {
    const widgetId = (process.env.MSG91_WIDGET_ID || '').trim();
    const tokenAuth = (process.env.MSG91_TOKEN_AUTH || '').trim();
    const webWidgetId = (process.env.MSG91_WEB_WIDGET_ID || '').trim();
    const webTokenAuth = (process.env.MSG91_WEB_TOKEN_AUTH || '').trim();
    const authKey = (process.env.MSG91_AUTH_KEY || '').trim();
    return {
      widgetName: 'SecureOTPWidgetES31',
      scriptUrl: 'https://verify.msg91.com/otp-provider.js',
      widgetId,
      tokenAuth,
      webWidgetId,
      webTokenAuth,
      hasAuthKey: Boolean(authKey),
      clientReady: Boolean(widgetId && tokenAuth),
      webClientReady: Boolean(webWidgetId && webTokenAuth),
      serverReady: Boolean(authKey),
      fullyConfigured: Boolean(widgetId && tokenAuth && authKey),
      webFullyConfigured: Boolean(webWidgetId && webTokenAuth && authKey),
    };
  }

  function getGoogleClientIds(): string[] {
    return [
      process.env.GOOGLE_CLIENT_ID || '',
      process.env.GOOGLE_WEB_CLIENT_ID || '',
      process.env.GOOGLE_ANDROID_CLIENT_ID || '',
      ...(process.env.GOOGLE_ALLOWED_CLIENT_IDS ? process.env.GOOGLE_ALLOWED_CLIENT_IDS.split(',') : []),
    ]
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function getSmsProviderInfo(): {
    configured: boolean;
    provider: 'msg91_widget' | 'twilio' | 'msg91' | null;
    missingEnv: string[];
  } {
    const widget = getMsg91WidgetConfig();
    if (widget.fullyConfigured) {
      return { configured: true, provider: 'msg91_widget', missingEnv: [] };
    }
    const twilioReady = Boolean(
      process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      (process.env.TWILIO_FROM_NUMBER || process.env.TWILIO_MESSAGING_SERVICE_SID)
    );
    if (twilioReady) return { configured: true, provider: 'twilio', missingEnv: [] };
    const msg91LegacyReady = Boolean(process.env.MSG91_AUTH_KEY && process.env.MSG91_TEMPLATE_ID);
    if (msg91LegacyReady) return { configured: true, provider: 'msg91', missingEnv: [] };

    const missing: string[] = [];
    if (!widget.hasAuthKey) missing.push('MSG91_AUTH_KEY');
    if (!widget.widgetId) missing.push('MSG91_WIDGET_ID');
    if (!widget.tokenAuth) missing.push('MSG91_TOKEN_AUTH');
    if (missing.length === 0) {
      missing.push('MSG91_WIDGET_ID', 'MSG91_TOKEN_AUTH');
    }
    return {
      configured: false,
      provider: null,
      missingEnv: missing,
    };
  }

  function normalizePhoneNumber(countryCodeRaw: unknown, phoneRaw: unknown): string | null {
    const cc = String(countryCodeRaw || '+91').replace(/[^\d+]/g, '');
    const rawDigits = String(phoneRaw || '').replace(/\D/g, '');
    const digits = rawDigits.replace(/^0+/, '');
    if (digits.length < 7 || digits.length > 14) return null;
    const prefix = cc.startsWith('+') ? cc : `+${cc || '91'}`;
    const full = `${prefix}${digits}`;
    return /^\+[1-9]\d{7,14}$/.test(full) ? full : null;
  }

  function normalizeVerifiedIdentifierToE164(rawIdentifier: unknown): string | null {
    if (typeof rawIdentifier !== 'string' && typeof rawIdentifier !== 'number') return null;
    const cleaned = String(rawIdentifier).trim().replace(/[^\d+]/g, '');
    const digits = cleaned.replace(/\D/g, '');
    if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
    return `+${digits}`;
  }

  function hashOtpCode(phone: string, code: string): string {
    return crypto.createHmac('sha256', OTP_SECRET).update(`${phone}:${code}`).digest('hex');
  }

  async function verifyMsg91WidgetAccessToken(
    accessToken: string
  ): Promise<{ ok: true; verifiedPhone: string } | { ok: false; status: number; error: string }> {
    const authkey = (process.env.MSG91_AUTH_KEY || '').trim();
    if (!authkey) {
      return {
        ok: false,
        status: 503,
        error: 'MSG91 server verification requires MSG91_AUTH_KEY configured in server environment variables.',
      };
    }

    const trimmedToken = accessToken.trim();
    if (!trimmedToken || trimmedToken.length < 16 || trimmedToken.length > 4096) {
      return { ok: false, status: 400, error: 'Valid MSG91 widget access-token is required.' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const resp = await fetch('https://control.msg91.com/api/v5/widget/verifyAccessToken', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          authkey,
          'access-token': trimmedToken,
        }),
        signal: controller.signal,
      });
      const body = (await resp.json().catch(() => ({}))) as {
        type?: string;
        status?: string;
        message?: unknown;
        mobile?: unknown;
        identifier?: unknown;
        phone?: unknown;
        data?: { mobile?: unknown; identifier?: unknown; phone?: unknown; contact?: unknown } | unknown;
        code?: number | string;
      };

      const statusFlag = String(body?.type || body?.status || '').toLowerCase();
      if (!resp.ok || statusFlag !== 'success') {
        const msg =
          typeof body?.message === 'string' && body.message.trim()
            ? body.message.trim()
            : `MSG91 access-token verification failed (${resp.status}).`;
        return { ok: false, status: resp.ok ? 401 : 502, error: msg };
      }

      const candidates: unknown[] = [body.message];
      if (typeof body.data === 'object' && body.data !== null) {
        const d = body.data as Record<string, unknown>;
        candidates.push(d.mobile, d.identifier, d.phone, d.contact);
      } else if (body.data !== undefined) {
        candidates.push(body.data);
      }
      candidates.push(body.mobile, body.identifier, body.phone);

      // MSG91 sometimes returns prose in body.message ("Token verified"); inspect verified JWT claims
      const jwtParts = trimmedToken.split('.');
      if (jwtParts.length === 3) {
        try {
          const decoded = JSON.parse(Buffer.from(jwtParts[1], 'base64url').toString('utf8')) as Record<
            string,
            unknown
          >;
          candidates.push(
            decoded.identifier,
            decoded.mobile,
            decoded.phone,
            decoded.userMobile,
            decoded.contact
          );
          if (typeof decoded.data === 'object' && decoded.data !== null) {
            const dd = decoded.data as Record<string, unknown>;
            candidates.push(dd.identifier, dd.mobile, dd.phone);
          }
        } catch {
          // non-JSON or opaque token
        }
      }

      let verifiedPhone: string | null = null;
      for (const candidate of candidates) {
        const parsed = normalizeVerifiedIdentifierToE164(candidate);
        if (parsed) {
          verifiedPhone = parsed;
          break;
        }
      }

      if (!verifiedPhone) {
        return {
          ok: false,
          status: 401,
          error: 'MSG91 verification succeeded without a valid verified mobile number.',
        };
      }
      return { ok: true, verifiedPhone };
    } catch {
      return { ok: false, status: 502, error: 'Unable to reach MSG91 verification gateway right now.' };
    } finally {
      clearTimeout(timer);
    }
  }

  async function issueVerifiedPhoneSession(
    verifiedPhone: string,
    meta: { name?: unknown; adultConfirmed?: unknown; age?: unknown; city?: unknown },
    res: Response,
    req: Request
  ): Promise<boolean> {
    let user = db.users.find((u) => u.phone === verifiedPhone);
    if (!user) {
      const parsedAge = Number(meta.age) || 22;
      if (meta.adultConfirmed !== true || parsedAge < 18) {
        res.status(403).json({
          error: 'Confirm you are 18+ to create an account with your mobile number.',
          requiresAdultConsent: true,
        });
        return false;
      }
      const displayName =
        typeof meta.name === 'string' && meta.name.trim().length >= 2
          ? meta.name.trim()
          : `Explorer ${verifiedPhone.slice(-4)}`;
      user = buildNewStoredUser({
        email: `phone.${verifiedPhone.replace(/\+/g, '')}@phone.pookiematch.local`,
        name: displayName,
        age: parsedAge,
        city: typeof meta.city === 'string' ? meta.city : undefined,
        phone: verifiedPhone,
        provider: 'phone',
      });
      db.users.push(user);
    } else {
      user.phone = verifiedPhone;
      const providers = new Set<AuthProviderId>(user.authProviders || ['phone']);
      providers.add('phone');
      user.authProviders = Array.from(providers);
    }

    await issueUserSession(user, res, req);
    return true;
  }

  async function dispatchSmsOtp(phone: string, code: string): Promise<{ ok: boolean; error?: string }> {
    const info = getSmsProviderInfo();
    if (!info.configured) {
      return {
        ok: false,
        error: `SMS provider not configured. Set ${info.missingEnv.join(', ')} in server environment variables.`,
      };
    }

    if (info.provider === 'twilio') {
      const sid = process.env.TWILIO_ACCOUNT_SID!;
      const token = process.env.TWILIO_AUTH_TOKEN!;
      const params = new URLSearchParams({
        To: phone,
        Body: `Your PookieMatch verification code is ${code}. It expires in 5 minutes.`,
      });
      if (process.env.TWILIO_MESSAGING_SERVICE_SID) {
        params.set('MessagingServiceSid', process.env.TWILIO_MESSAGING_SERVICE_SID);
      } else {
        params.set('From', process.env.TWILIO_FROM_NUMBER!);
      }
      const auth = Buffer.from(`${sid}:${token}`).toString('base64');
      const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
      });
      if (!resp.ok) {
        const body = (await resp.json().catch(() => ({}))) as { message?: string };
        return { ok: false, error: body.message || `SMS gateway error (${resp.status}).` };
      }
      return { ok: true };
    }

    const resp = await fetch('https://control.msg91.com/api/v5/otp', {
      method: 'POST',
      headers: {
        authkey: process.env.MSG91_AUTH_KEY!,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        template_id: process.env.MSG91_TEMPLATE_ID!,
        mobile: phone.replace(/^\+/, ''),
        otp: code,
      }),
    });
    if (!resp.ok) {
      const body = (await resp.json().catch(() => ({}))) as { message?: string };
      return { ok: false, error: body.message || `MSG91 gateway error (${resp.status}).` };
    }
    return { ok: true };
  }

  function buildNewStoredUser(opts: {
    email: string;
    name: string;
    age: number;
    city?: string;
    passwordHash?: string;
    phone?: string;
    googleSub?: string;
    photo?: string;
    provider: 'email' | 'google' | 'phone';
  }): StoredUser {
    const now = Date.now();
    const safeName = opts.name.trim() || 'Explorer';
    const svgInitials = `data:image/svg+xml;utf8,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 540"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ec4899"/><stop offset="100%" stop-color="#8b5cf6"/></linearGradient></defs><rect width="420" height="540" fill="url(#g)"/><text x="210" y="290" text-anchor="middle" font-family="sans-serif" font-size="110" font-weight="800" fill="#ffffff">${safeName.slice(0, 2).toUpperCase()}</text></svg>`
    )}`;
    return {
      id: `user-${crypto.randomUUID().slice(0, 8)}`,
      email: opts.email,
      ...(opts.phone ? { phone: opts.phone } : {}),
      ...(opts.googleSub ? { googleSub: opts.googleSub } : {}),
      authProviders: [opts.provider],
      passwordHash: opts.passwordHash || hashPassword(crypto.randomBytes(24).toString('hex')),
      name: safeName,
      age: opts.age,
      adultVerified: opts.age >= 18,
      bio: 'New to PookieMatch 2.0! Ready for Compatibility Sync & Social Map treasure hunts.',
      interests: ['Coffee Dates', 'Arcade', 'Music'],
      photos: [opts.photo || svgInitials],
      city: opts.city && opts.city.trim() ? opts.city.trim() : 'Mumbai',
      verificationStatus: opts.age >= 18 ? 'VERIFIED' : 'REJECTED',
      ageVerificationProvider: null,
      providerVerificationReference: null,
      providerVerificationUrl: null,
      verifiedAt: opts.age >= 18 ? now : null,
      verificationExpiresAt: null,
      verificationUpdatedAt: now,
      verificationRejectionReason: null,
      isDemo: false,
      points: 100,
      badges: opts.age >= 18 ? ['Verified 18+'] : [],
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
  }

  function ensureDirectAdultAccess(user: StoredUser, now: number): boolean {
    if (
      typeof user.age === 'number' &&
      user.age >= 18 &&
      user.verificationStatus !== 'REJECTED' &&
      !user.adultVerified
    ) {
      user.adultVerified = true;
      user.verificationStatus = 'VERIFIED';
      user.verifiedAt = user.verifiedAt || now;
      user.verificationUpdatedAt = now;
      if (!user.badges.includes('Verified 18+')) {
        user.badges.push('Verified 18+');
      }
      return true;
    }
    return false;
  }

  async function issueUserSession(user: StoredUser, res: Response, req: Request, statusCode = 200): Promise<void> {
    const now = Date.now();
    ensureDirectAdultAccess(user, now);
    const token = crypto.randomBytes(32).toString('hex');
    db.sessions = db.sessions.filter((session) => session.expiresAt > now);
    db.sessions.push({ token, userId: user.id, createdAt: now, expiresAt: now + 14 * 86400_000 });
    user.lastSeenAt = now;

    try {
      await persistDb();
    } catch (err) {
      console.error('Failed to persist new user session:', err);
      res.status(503).json({ error: 'Unable to save your session. Please try again.' });
      return;
    }

    setSessionCookie(res, req, token);
    res.status(statusCode).json({ user: sanitizeUser(user), token, expiresAt: now + 14 * 86400_000 });
  }

  app.get('/api/auth/providers', (_req, res) => {
    const googleIds = getGoogleClientIds();
    const sms = getSmsProviderInfo();
    const msg91Widget = getMsg91WidgetConfig();
    const ageCfg = getAgeVerificationProviderConfig();
    const webClientId = process.env.GOOGLE_WEB_CLIENT_ID || googleIds[0] || '';
    const webBridgeConfigured = Boolean(webClientId && process.env.GOOGLE_WEB_CLIENT_SECRET);
    res.json({
      googleConfigured: googleIds.length > 0,
      googleClientId: webClientId || null,
      googleWebBridgeConfigured: webBridgeConfigured,
      otpConfigured: sms.configured,
      otpProvider: sms.provider,
      otpServerVerifyConfigured: msg91Widget.serverReady,
      otpMissingEnv: sms.missingEnv,
      msg91Widget: msg91Widget.fullyConfigured
        ? {
            widgetName: msg91Widget.widgetName,
            scriptUrl: msg91Widget.scriptUrl,
            widgetId: msg91Widget.widgetId,
            tokenAuth: msg91Widget.tokenAuth,
            mobileIntegration: true,
          }
        : null,
      msg91AndroidWidget: msg91Widget.fullyConfigured
        ? {
            widgetName: msg91Widget.widgetName,
            widgetId: msg91Widget.widgetId,
            tokenAuth: msg91Widget.tokenAuth,
          }
        : null,
      msg91WebWidget: msg91Widget.webFullyConfigured
        ? {
            scriptUrl: msg91Widget.scriptUrl,
            widgetId: msg91Widget.webWidgetId,
            tokenAuth: msg91Widget.webTokenAuth,
          }
        : null,
      msg91WebConfigured: msg91Widget.webFullyConfigured,
      msg91WebMissingEnv: msg91Widget.webFullyConfigured
        ? []
        : ['MSG91_WEB_WIDGET_ID', 'MSG91_WEB_TOKEN_AUTH'],
      ageVerificationConfigured: ageCfg.configured,
      ageVerificationProvider: ageCfg.activeProvider,
      demoLoginAllowed: allowDemoLogin,
    });
  });

  app.get('/api/auth/google/start', (req, res) => {
    const clientId = (process.env.GOOGLE_WEB_CLIENT_ID || getGoogleClientIds()[0] || '').trim();
    const clientSecret = (process.env.GOOGLE_WEB_CLIENT_SECRET || '').trim();
    if (!clientId || !clientSecret) {
      res.status(503).json({
        error: 'Google OAuth mobile bridge requires GOOGLE_WEB_CLIENT_ID and GOOGLE_WEB_CLIENT_SECRET configured on the server.',
        missingConfig: ['GOOGLE_WEB_CLIENT_ID', 'GOOGLE_WEB_CLIENT_SECRET'],
      });
      return;
    }
    const baseUrl =
      (process.env.APP_URL || '').trim().replace(/\/+$/, '') ||
      `${req.headers['x-forwarded-proto'] || req.protocol}://${req.get('host')}`;
    const callbackUrl = `${baseUrl}/api/auth/google/callback`;
    const rawReturnTo = typeof req.query.returnTo === 'string' ? req.query.returnTo.trim().replace(/\/+$/, '') : '';
    const allowedOriginPattern = /^https:\/\/[a-z0-9.-]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;
    const returnTo = allowedOriginPattern.test(rawReturnTo) ? rawReturnTo : baseUrl;
    const state = Buffer.from(
      JSON.stringify({
        platform: req.query.platform === 'mobile' ? 'mobile' : 'web',
        returnTo,
        ts: Date.now(),
      })
    ).toString('base64url');
    const url =
      'https://accounts.google.com/o/oauth2/v2/auth?' +
      new URLSearchParams({
        client_id: clientId,
        redirect_uri: callbackUrl,
        response_type: 'code',
        scope: 'openid email profile',
        access_type: 'online',
        prompt: 'select_account',
        state,
      }).toString();
    res.redirect(url);
  });

  app.get('/api/auth/google/callback', async (req, res) => {
    const baseUrl =
      (process.env.APP_URL || '').trim().replace(/\/+$/, '') ||
      `${req.headers['x-forwarded-proto'] || req.protocol}://${req.get('host')}`;
    let statePlatform: 'web' | 'mobile' = 'mobile';
    let stateReturnTo = baseUrl;
    try {
      const rawState = typeof req.query.state === 'string' ? req.query.state : '';
      if (rawState) {
        const parsed = JSON.parse(Buffer.from(rawState, 'base64url').toString('utf8')) as {
          platform?: string;
          returnTo?: string;
        };
        if (parsed.platform === 'web') statePlatform = 'web';
        if (
          typeof parsed.returnTo === 'string' &&
          /^https:\/\/[a-z0-9.-]+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(parsed.returnTo)
        ) {
          stateReturnTo = parsed.returnTo.replace(/\/+$/, '');
        }
      }
    } catch {
      // default to mobile deep link fallback
    }

    const redirectSuccess = (idToken: string) =>
      statePlatform === 'web'
        ? `${stateReturnTo}/#google_id_token=${encodeURIComponent(idToken)}`
        : `pookiematch://auth/google?id_token=${encodeURIComponent(idToken)}`;
    const redirectError = (message: string) =>
      statePlatform === 'web'
        ? `${stateReturnTo}/#google_auth_error=${encodeURIComponent(message)}`
        : `pookiematch://auth/google?error=${encodeURIComponent(message)}`;

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const errParam = typeof req.query.error === 'string' ? req.query.error : '';
    if (errParam || !code) {
      res.redirect(redirectError(errParam || 'cancelled'));
      return;
    }
    const clientId = (process.env.GOOGLE_WEB_CLIENT_ID || getGoogleClientIds()[0] || '').trim();
    const clientSecret = (process.env.GOOGLE_WEB_CLIENT_SECRET || '').trim();
    if (!clientId || !clientSecret) {
      res.redirect(redirectError('Google OAuth is not configured on server'));
      return;
    }
    const callbackUrl = `${baseUrl}/api/auth/google/callback`;
    try {
      const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: callbackUrl,
          grant_type: 'authorization_code',
        }).toString(),
      });
      const tokenData = (await tokenResp.json().catch(() => ({}))) as { id_token?: string; error?: string };
      if (!tokenResp.ok || !tokenData.id_token) {
        res.redirect(redirectError(tokenData.error || 'Token exchange failed'));
        return;
      }
      res.redirect(redirectSuccess(tokenData.id_token));
    } catch {
      res.redirect(redirectError('Google token exchange failed'));
    }
  });

  app.post('/api/auth/register', rateLimit('auth', 20, 60_000), async (req, res) => {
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

    const newUser = buildNewStoredUser({
      email: cleanEmail,
      name,
      age: parsedAge,
      city: typeof city === 'string' ? city : undefined,
      passwordHash: hashPassword(password),
      provider: 'email',
    });
    db.users.push(newUser);
    await issueUserSession(newUser, res, req, 201);
  });

  app.post('/api/auth/login', rateLimit('auth', 25, 60_000), async (req, res) => {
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
    await issueUserSession(user, res, req);
  });

  app.post('/api/auth/google', rateLimit('auth', 20, 60_000), async (req, res) => {
    const allowedClientIds = getGoogleClientIds();
    if (allowedClientIds.length === 0) {
      res.status(503).json({
        error: 'Google Sign-In is not configured on the server yet. Set GOOGLE_CLIENT_ID in environment variables.',
        missingConfig: ['GOOGLE_CLIENT_ID'],
      });
      return;
    }
    const { idToken, adultConfirmed, city, age } = req.body || {};
    if (!idToken || typeof idToken !== 'string') {
      res.status(400).json({ error: 'A valid Google ID token is required.' });
      return;
    }

    let tokenInfo: {
      sub?: string;
      aud?: string;
      email?: string;
      email_verified?: string | boolean;
      name?: string;
      picture?: string;
      exp?: string;
    };
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const resp = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) {
        res.status(401).json({ error: 'Google token verification failed.' });
        return;
      }
      tokenInfo = (await resp.json()) as typeof tokenInfo;
    } catch {
      res.status(502).json({ error: 'Unable to verify Google identity right now.' });
      return;
    }

    const emailVerified = tokenInfo.email_verified === true || tokenInfo.email_verified === 'true';
    const expMs = Number(tokenInfo.exp || 0) * 1000;
    if (!tokenInfo.sub || !tokenInfo.email || !emailVerified || !tokenInfo.aud || !allowedClientIds.includes(tokenInfo.aud) || (expMs && Date.now() > expMs)) {
      res.status(401).json({ error: 'Google account verification failed or client ID mismatch.' });
      return;
    }

    const cleanEmail = tokenInfo.email.trim().toLowerCase();
    let user = db.users.find((u) => u.googleSub === tokenInfo.sub);
    if (!user) {
      const emailMatchedUser = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
      if (emailMatchedUser) {
        if (emailMatchedUser.googleSub && emailMatchedUser.googleSub !== tokenInfo.sub) {
          res.status(409).json({
            error: 'This email is already linked to a different Google identity.',
          });
          return;
        }
        // Link only after server verified email_verified === true from Google
        emailMatchedUser.googleSub = tokenInfo.sub;
        const providers = new Set<AuthProviderId>(emailMatchedUser.authProviders || ['email']);
        providers.add('google');
        emailMatchedUser.authProviders = Array.from(providers);
        user = emailMatchedUser;
      }
    }

    if (!user) {
      const parsedAge = Number(age) || 22;
      if (adultConfirmed !== true || parsedAge < 18) {
        res.status(403).json({ error: 'Please confirm you are 18+ to create your account with Google.', requiresAdultConsent: true });
        return;
      }
      user = buildNewStoredUser({
        email: cleanEmail,
        name: tokenInfo.name || cleanEmail.split('@')[0],
        age: parsedAge,
        city: typeof city === 'string' ? city : undefined,
        googleSub: tokenInfo.sub,
        photo: typeof tokenInfo.picture === 'string' && tokenInfo.picture.startsWith('https://') ? tokenInfo.picture : undefined,
        provider: 'google',
      });
      db.users.push(user);
    }

    await issueUserSession(user, res, req);
  });

  app.post('/api/auth/otp/widget-verify', rateLimit('otp-verify', 15, 60_000), async (req, res) => {
    const { accessToken, countryCode, phone, name, adultConfirmed, age, city } = req.body || {};
    if (typeof accessToken !== 'string' || !accessToken.trim()) {
      res.status(400).json({ error: 'MSG91 widget accessToken is required.' });
      return;
    }

    pruneUsedWidgetTokens();
    const tokenHash = hashWidgetAccessToken(accessToken.trim());
    if (usedWidgetTokenHashes.has(tokenHash)) {
      res.status(401).json({ error: 'OTP verification token has already been used. Please request a new OTP.' });
      return;
    }

    const verified = await verifyMsg91WidgetAccessToken(accessToken);
    if (!verified.ok) {
      res.status(verified.status).json({ error: verified.error });
      return;
    }

    let resolvedVerifiedPhone = verified.verifiedPhone;
    if (phone) {
      const requestedPhone = normalizePhoneNumber(countryCode || '+91', phone);
      const verifiedDigits = resolvedVerifiedPhone.replace(/\D/g, '');
      const requestedDigits = requestedPhone ? requestedPhone.replace(/\D/g, '') : '';
      const localDigitsMatch =
        Boolean(requestedPhone) &&
        verifiedDigits.length === 10 &&
        requestedDigits.endsWith(verifiedDigits);
      if (!requestedPhone || (requestedPhone !== resolvedVerifiedPhone && !localDigitsMatch)) {
        res.status(401).json({
          error: 'Verified mobile number from MSG91 does not match the entered mobile number.',
        });
        return;
      }
      if (localDigitsMatch && requestedPhone) {
        resolvedVerifiedPhone = requestedPhone;
      }
    }

    const issued = await issueVerifiedPhoneSession(
      resolvedVerifiedPhone,
      { name, adultConfirmed, age, city },
      res,
      req
    );
    if (issued) {
      usedWidgetTokenHashes.set(tokenHash, Date.now() + 24 * 60 * 60_000);
    }
  });

  app.post('/api/auth/otp/send', rateLimit('otp-send', 10, 60_000), async (req, res) => {
    const { countryCode, phone, platform } = req.body || {};
    const normalized = normalizePhoneNumber(countryCode || '+91', phone);
    if (!normalized) {
      res.status(400).json({ error: 'Please enter a valid mobile number.' });
      return;
    }

    const smsInfo = getSmsProviderInfo();
    if (!smsInfo.configured) {
      res.status(503).json({
        error: `MSG91 SecureOTPWidgetES31 requires ${smsInfo.missingEnv.join(', ')} in server environment variables.`,
        missingConfig: smsInfo.missingEnv,
      });
      return;
    }

    const now = Date.now();
    if (smsInfo.provider === 'msg91_widget' && msg91IpBlockedUntil > now) {
      const waitSec = Math.ceil((msg91IpBlockedUntil - now) / 1000);
      res.status(429).json({
        error: 'MSG91 temporarily throttled OTP requests from this IP (code 408: IPBlocked). Switch network or review IP security settings in MSG91 Dashboard before trying again.',
        code: 'MSG91_IP_BLOCKED',
        retryAfterSec: waitSec,
      });
      return;
    }

    const existing = otpChallenges.get(normalized);
    if (existing && now - existing.lastSentAt < 60_000) {
      const waitSec = Math.ceil((60_000 - (now - existing.lastSentAt)) / 1000);
      res.status(429).json({ error: `Please wait ${waitSec}s before requesting another OTP.`, retryAfterSec: waitSec });
      return;
    }

    if (smsInfo.provider === 'msg91_widget') {
      const w = getMsg91WidgetConfig();
      const requestedSide: 'web' | 'android' = platform === 'web' ? 'web' : 'android';
      if (requestedSide === 'web' && !w.webClientReady) {
        res.status(503).json({
          error: 'Web OTP requires a separate browser-enabled MSG91 widget (Mobile Integration OFF): configure MSG91_WEB_WIDGET_ID and MSG91_WEB_TOKEN_AUTH on the server. Android mobile OTP uses SecureOTPWidgetES31.',
          code: 'WEB_WIDGET_NOT_CONFIGURED',
          missingConfig: ['MSG91_WEB_WIDGET_ID', 'MSG91_WEB_TOKEN_AUTH'],
        });
        return;
      }

      const activeWidgetId = requestedSide === 'web' ? w.webWidgetId : w.widgetId;
      const activeTokenAuth = requestedSide === 'web' ? w.webTokenAuth : w.tokenAuth;

      const sendViaWidgetEndpoint = async (endpointUrl: string) => {
        const resp = await fetch(endpointUrl, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            tokenAuth: activeTokenAuth,
          },
          body: JSON.stringify({
            widgetId: activeWidgetId,
            tokenAuth: activeTokenAuth,
            identifier: normalized.replace(/^\+/, ''),
          }),
        });
        const body = (await resp.json().catch(() => ({}))) as {
          type?: string;
          message?: string;
          code?: number | string;
          reqId?: string;
          data?: { reqId?: string; requestId?: string; request_id?: string };
        };
        const reqId =
          (typeof body?.reqId === 'string' && body.reqId) ||
          (typeof body?.data?.reqId === 'string' && body.data.reqId) ||
          (typeof body?.data?.requestId === 'string' && body.data.requestId) ||
          (typeof body?.data?.request_id === 'string' && body.data.request_id) ||
          (typeof body?.message === 'string' ? body.message : '');
        return { resp, body, reqId };
      };

      try {
        const primaryUrl =
          requestedSide === 'web'
            ? 'https://control.msg91.com/api/v5/widget/sendOtp'
            : platform === 'mobile' || msg91WidgetPreferMobileEndpoint
            ? 'https://control.msg91.com/api/v5/widget/sendOtpMobile'
            : 'https://control.msg91.com/api/v5/widget/sendOtp';
        let result = await sendViaWidgetEndpoint(primaryUrl);
        if (
          requestedSide === 'android' &&
          !msg91WidgetPreferMobileEndpoint &&
          String(result.body?.type || '').toLowerCase() !== 'success' &&
          /web requests are not allowed/i.test(String(result.body?.message || ''))
        ) {
          msg91WidgetPreferMobileEndpoint = true;
          result = await sendViaWidgetEndpoint('https://control.msg91.com/api/v5/widget/sendOtpMobile');
        }
        if (isMsg91IpBlockedResponse(result.body)) {
          msg91IpBlockedUntil = Date.now() + 15 * 60_000;
          res.status(429).json({
            error: 'MSG91 temporarily throttled OTP requests from this IP (code 408: IPBlocked). Switch network or unblock this IP in MSG91 Dashboard before retrying.',
            code: 'MSG91_IP_BLOCKED',
            retryAfterSec: 900,
          });
          return;
        }
        if (!result.resp.ok || String(result.body?.type || '').toLowerCase() !== 'success' || !result.reqId) {
          res
            .status(502)
            .json({ error: result.body?.message || 'Failed to send OTP via MSG91 OTP widget.' });
          return;
        }
        otpChallenges.set(normalized, {
          widgetReqId: result.reqId,
          widgetSide: requestedSide,
          mode: 'msg91_widget',
          expiresAt: now + 5 * 60_000,
          lastSentAt: now,
          attempts: 0,
        });
        res.json({ ok: true, phone: normalized, cooldownSec: 60, expiresInSec: 300, mode: 'msg91_widget', widgetSide: requestedSide });
        return;
      } catch {
        res.status(502).json({ error: 'Unable to reach MSG91 OTP widget gateway right now.' });
        return;
      }
    }

    const code = String(crypto.randomInt(100000, 999999));
    const delivery = await dispatchSmsOtp(normalized, code);
    if (!delivery.ok) {
      res.status(502).json({ error: delivery.error || 'Failed to deliver OTP SMS.' });
      return;
    }

    otpChallenges.set(normalized, {
      codeHash: hashOtpCode(normalized, code),
      mode: 'direct',
      expiresAt: now + 5 * 60_000,
      lastSentAt: now,
      attempts: 0,
    });
    res.json({ ok: true, phone: normalized, cooldownSec: 60, expiresInSec: 300, mode: 'direct' });
  });

  app.post('/api/auth/otp/retry', rateLimit('otp-send', 10, 60_000), async (req, res) => {
    const { countryCode, phone, retryChannel } = req.body || {};
    const normalized = normalizePhoneNumber(countryCode || '+91', phone);
    if (!normalized) {
      res.status(400).json({ error: 'Please enter a valid mobile number.' });
      return;
    }
    const now = Date.now();
    const existing = otpChallenges.get(normalized);
    if (existing && now - existing.lastSentAt < 60_000) {
      const waitSec = Math.ceil((60_000 - (now - existing.lastSentAt)) / 1000);
      res.status(429).json({ error: `Please wait ${waitSec}s before requesting another OTP.`, retryAfterSec: waitSec });
      return;
    }
    const smsInfo = getSmsProviderInfo();
    if (smsInfo.provider === 'msg91_widget' && existing?.mode === 'msg91_widget' && existing.widgetReqId) {
      if (msg91IpBlockedUntil > now) {
        const waitSec = Math.ceil((msg91IpBlockedUntil - now) / 1000);
        res.status(429).json({
          error: 'MSG91 temporarily throttled OTP requests from this IP (code 408: IPBlocked). Switch network or review IP security settings in MSG91 Dashboard.',
          code: 'MSG91_IP_BLOCKED',
          retryAfterSec: waitSec,
        });
        return;
      }
      const w = getMsg91WidgetConfig();
      const useWeb = existing.widgetSide === 'web' && w.webClientReady;
      const activeWidgetId = useWeb ? w.webWidgetId : w.widgetId;
      const activeTokenAuth = useWeb ? w.webTokenAuth : w.tokenAuth;
      try {
        const resp = await fetch('https://control.msg91.com/api/v5/widget/retryOtp', {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            tokenAuth: activeTokenAuth,
          },
          body: JSON.stringify({
            widgetId: activeWidgetId,
            tokenAuth: activeTokenAuth,
            reqId: existing.widgetReqId,
            retryChannel: retryChannel ? String(retryChannel) : null,
          }),
        });
        const body = (await resp.json().catch(() => ({}))) as { type?: string; message?: string; code?: number | string };
        if (isMsg91IpBlockedResponse(body)) {
          msg91IpBlockedUntil = Date.now() + 15 * 60_000;
          res.status(429).json({
            error: 'MSG91 temporarily throttled OTP requests from this IP (code 408: IPBlocked).',
            code: 'MSG91_IP_BLOCKED',
            retryAfterSec: 900,
          });
          return;
        }
        if (!resp.ok || String(body?.type || '').toLowerCase() !== 'success') {
          res.status(502).json({ error: body?.message || 'Could not resend OTP via MSG91 widget.' });
          return;
        }
        existing.lastSentAt = now;
        existing.expiresAt = now + 5 * 60_000;
        res.json({ ok: true, phone: normalized, cooldownSec: 60, expiresInSec: 300 });
        return;
      } catch {
        res.status(502).json({ error: 'Unable to reach MSG91 retry endpoint.' });
        return;
      }
    }
    res.status(400).json({ error: 'Request an OTP first before resending.' });
  });

  app.post('/api/auth/otp/verify', rateLimit('otp-verify', 15, 60_000), async (req, res) => {
    const { countryCode, phone, code, name, adultConfirmed, age, city } = req.body || {};
    const normalized = normalizePhoneNumber(countryCode || '+91', phone);
    const cleanCode = String(code || '').trim();
    if (!normalized || !/^\d{4,8}$/.test(cleanCode)) {
      res.status(400).json({ error: 'Valid mobile number and OTP code are required.' });
      return;
    }

    const challenge = otpChallenges.get(normalized);
    const now = Date.now();
    if (!challenge || now > challenge.expiresAt) {
      otpChallenges.delete(normalized);
      res.status(400).json({ error: 'OTP has expired or was not requested. Please send a new code.' });
      return;
    }
    if (challenge.attempts >= 5) {
      otpChallenges.delete(normalized);
      res.status(429).json({ error: 'Too many invalid OTP attempts. Please request a new code.' });
      return;
    }
    challenge.attempts += 1;

    if (challenge.mode === 'msg91_widget' && challenge.widgetReqId) {
      const w = getMsg91WidgetConfig();
      const useWeb = challenge.widgetSide === 'web' && w.webClientReady;
      const activeWidgetId = useWeb ? w.webWidgetId : w.widgetId;
      const activeTokenAuth = useWeb ? w.webTokenAuth : w.tokenAuth;
      try {
        const verifyResp = await fetch('https://control.msg91.com/api/v5/widget/verifyOtp', {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            tokenAuth: activeTokenAuth,
          },
          body: JSON.stringify({
            widgetId: activeWidgetId,
            tokenAuth: activeTokenAuth,
            reqId: challenge.widgetReqId,
            otp: cleanCode,
          }),
        });
        const verifyBody = (await verifyResp.json().catch(() => ({}))) as {
          type?: string;
          message?: string;
          'access-token'?: string;
          accessToken?: string;
          data?: { 'access-token'?: string; accessToken?: string };
        };
        const rawAccessToken =
          verifyBody['access-token'] ||
          verifyBody.accessToken ||
          verifyBody.data?.['access-token'] ||
          verifyBody.data?.accessToken ||
          (typeof verifyBody.message === 'string' && verifyBody.message.split('.').length === 3
            ? verifyBody.message
            : '');
        if (!verifyResp.ok || String(verifyBody?.type || '').toLowerCase() !== 'success' || !rawAccessToken) {
          res.status(401).json({ error: verifyBody?.message || 'Incorrect or expired OTP code.' });
          return;
        }

        pruneUsedWidgetTokens();
        const tokenHash = hashWidgetAccessToken(rawAccessToken);
        if (usedWidgetTokenHashes.has(tokenHash)) {
          res.status(401).json({ error: 'OTP verification token has already been used.' });
          return;
        }

        const verified = await verifyMsg91WidgetAccessToken(rawAccessToken);
        if (!verified.ok) {
          res.status(verified.status).json({ error: verified.error });
          return;
        }
        if (verified.verifiedPhone !== normalized) {
          res.status(401).json({ error: 'Verified mobile number mismatch.' });
          return;
        }

        const issued = await issueVerifiedPhoneSession(
          verified.verifiedPhone,
          { name, adultConfirmed, age, city },
          res,
          req
        );
        if (issued) {
          usedWidgetTokenHashes.set(tokenHash, Date.now() + 24 * 60 * 60_000);
          otpChallenges.delete(normalized);
        }
        return;
      } catch {
        res.status(502).json({ error: 'Unable to verify OTP with MSG91 gateway right now.' });
        return;
      }
    }

    if (!challenge.codeHash) {
      res.status(400).json({ error: 'OTP challenge invalid. Please request a new code.' });
      return;
    }

    const candidateHash = hashOtpCode(normalized, cleanCode);
    const matched = crypto.timingSafeEqual(Buffer.from(challenge.codeHash, 'hex'), Buffer.from(candidateHash, 'hex'));
    if (!matched) {
      res.status(401).json({ error: 'Incorrect OTP code. Please try again.' });
      return;
    }

    otpChallenges.delete(normalized);
    await issueVerifiedPhoneSession(normalized, { name, adultConfirmed, age, city }, res, req);
  });

  app.post('/api/auth/refresh', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const now = Date.now();
    ensureDirectAdultAccess(user, now);
    const token = req.sessionToken!;
    const session = db.sessions.find((s) => s.token === token && s.userId === user.id);
    if (session) {
      session.expiresAt = now + 14 * 86400_000;
    }
    user.lastSeenAt = now;
    try {
      await persistDb();
    } catch (err) {
      console.error('Failed to persist refreshed session:', err);
      res.status(503).json({ error: 'Unable to refresh your session. Please try again.' });
      return;
    }
    setSessionCookie(res, req, token);
    res.json({ user: sanitizeUser(user), token, expiresAt: session?.expiresAt || now + 14 * 86400_000 });
  });

  app.post('/api/auth/demo-login', async (req, res) => {
    if (!allowDemoLogin) {
      res.status(403).json({
        error: 'Explorer test accounts are disabled in production unless explicitly authorized.',
      });
      return;
    }
    const { account } = req.body || {};
    const targetId = account === 'rohan' ? 'user-rohan' : 'user-soniya';
    const user = db.users.find((u) => u.id === targetId);
    if (!user) {
      res.status(404).json({ error: 'Explorer test account not found.' });
      return;
    }
    // Demo accounts are clearly flagged and NEVER bypass third-party age verification
    user.isDemo = true;
    await issueUserSession(user, res, req);
  });

  app.post('/api/auth/logout', async (req, res) => {
    const token = extractToken(req);
    if (token) {
      db.sessions = db.sessions.filter((s) => s.token !== token);
      try {
        await persistDb();
      } catch (err) {
        console.error('Failed to persist logout:', err);
        res.status(503).json({ error: 'Unable to complete logout. Please try again.' });
        return;
      }
    }
    clearSessionCookie(res, req);
    res.json({ ok: true });
  });

  app.get('/favicon.ico', (_req, res) => {
    res.status(204).end();
  });

  app.get('/api/auth/session', async (req, res) => {
    const token = extractToken(req);
    const session = token ? db.sessions.find((s) => s.token === token && s.expiresAt > Date.now()) : undefined;
    const user = session ? db.users.find((u) => u.id === session.userId) : undefined;
    if (!user || !session) {
      res.json({ authenticated: false, user: null });
      return;
    }
    if (ensureDirectAdultAccess(user, Date.now())) {
      try {
        await persistDb();
      } catch (err) {
        console.error('Failed to persist direct adult promotion:', err);
      }
    }
    res.json({ authenticated: true, user: sanitizeUser(user), token: session.token });
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    if (ensureDirectAdultAccess(user, Date.now())) {
      try {
        await persistDb();
      } catch (err) {
        console.error('Failed to persist direct adult promotion:', err);
      }
    }
    res.json({ user: sanitizeUser(user), token: req.sessionToken });
  });

  // 18+ Third-Party Age Verification Endpoints (Never trusts client verification flags)
  app.get('/api/age-verification/status', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const cfg = getAgeVerificationProviderConfig();
    res.json({
      adultVerified: isEligibleAdult(user),
      verificationStatus: user.verificationStatus,
      provider: user.ageVerificationProvider || null,
      providerVerificationReference: user.providerVerificationReference || null,
      providerVerificationUrl: user.providerVerificationUrl || null,
      verifiedAt: user.verifiedAt || null,
      verificationExpiresAt: user.verificationExpiresAt || null,
      verificationUpdatedAt: user.verificationUpdatedAt || null,
      rejectionReason: user.verificationRejectionReason || null,
      providerConfig: cfg,
    });
  });

  app.post('/api/age-verification/session', requireAuth, rateLimit('age-verify-init', 10, 60_000), async (req: AuthedRequest, res) => {
    const user = req.user!;
    if (isEligibleAdult(user)) {
      res.json({
        alreadyVerified: true,
        user: sanitizeUser(user),
        verificationStatus: user.verificationStatus,
      });
      return;
    }

    const { preferredProvider, redirectUrl } = req.body || {};
    const validProvider =
      preferredProvider === 'persona' || preferredProvider === 'veriff' || preferredProvider === 'sumsub'
        ? (preferredProvider as AgeVerificationProviderId)
        : undefined;

    const appBaseUrl =
      (process.env.APP_URL || '').trim().replace(/\/+$/, '') ||
      `${req.headers['x-forwarded-proto'] || req.protocol}://${req.get('host')}`;
    const safeRedirect =
      typeof redirectUrl === 'string' && (redirectUrl.startsWith('https://') || redirectUrl.startsWith('pookiematch://'))
        ? redirectUrl
        : `${appBaseUrl}/?verification=returned`;

    try {
      const session = await createProviderVerificationSession(user, {
        preferredProvider: validProvider,
        redirectUrl: safeRedirect,
      });
      const now = Date.now();
      user.verificationStatus = 'PENDING';
      user.adultVerified = false;
      user.ageVerificationProvider = session.provider;
      user.providerVerificationReference = session.referenceId;
      user.providerVerificationUrl = session.verificationUrl;
      user.verificationRejectionReason = null;
      user.verificationUpdatedAt = now;
      await persistDb();

      res.status(201).json({
        ok: true,
        provider: session.provider,
        referenceId: session.referenceId,
        verificationUrl: session.verificationUrl,
        expiresAt: session.expiresAt,
        verificationStatus: user.verificationStatus,
        user: sanitizeUser(user),
      });
    } catch (err) {
      if (err instanceof ProviderConfigError) {
        res.status(503).json({
          error: err.message,
          code: 'AGE_PROVIDER_NOT_CONFIGURED',
          missingConfig: err.missingConfig,
          providerConfig: getAgeVerificationProviderConfig(),
        });
        return;
      }
      console.error('Age verification session initiation error:', err instanceof Error ? err.message : 'unknown');
      res.status(502).json({
        error: 'Unable to initiate 18+ verification with the provider right now. Please try again.',
      });
    }
  });

  app.post('/api/age-verification/refresh', requireAuth, rateLimit('age-verify-refresh', 20, 60_000), async (req: AuthedRequest, res) => {
    const user = req.user!;

    if (
      (user.verificationStatus === 'PENDING' || user.verificationStatus === 'REVIEW_REQUIRED') &&
      user.ageVerificationProvider &&
      user.providerVerificationReference
    ) {
      try {
        const latest = await refreshProviderVerificationStatus(user);
        if (latest) {
          db.ageVerificationEvents = db.ageVerificationEvents || [];
          applyVerificationDecision(db.users, db.ageVerificationEvents, {
            eventKey: latest.eventKey,
            provider: latest.provider,
            referenceId: latest.referenceId,
            userId: user.id,
            status: latest.status,
            computedAge: latest.computedAge ?? null,
            rejectionReason: latest.rejectionReason ?? null,
          });
          await persistDb();
        }
      } catch (err) {
        console.error('Provider verification status refresh failed:', err instanceof Error ? err.message : 'unknown');
      }
    }

    res.json({
      adultVerified: isEligibleAdult(user),
      verificationStatus: user.verificationStatus,
      provider: user.ageVerificationProvider || null,
      providerVerificationReference: user.providerVerificationReference || null,
      providerVerificationUrl: user.providerVerificationUrl || null,
      verifiedAt: user.verifiedAt || null,
      verificationExpiresAt: user.verificationExpiresAt || null,
      rejectionReason: user.verificationRejectionReason || null,
      providerConfig: getAgeVerificationProviderConfig(),
      user: sanitizeUser(user),
    });
  });

  app.post('/api/age-verification/retry', requireAuth, rateLimit('age-verify-retry', 10, 60_000), async (req: AuthedRequest, res) => {
    const user = req.user!;
    if (isEligibleAdult(user)) {
      res.json({ ok: true, user: sanitizeUser(user) });
      return;
    }
    const now = Date.now();
    user.adultVerified = false;
    user.verificationStatus = 'NOT_STARTED';
    user.providerVerificationReference = null;
    user.providerVerificationUrl = null;
    user.verificationRejectionReason = null;
    user.verificationUpdatedAt = now;
    await persistDb();
    res.json({ ok: true, user: sanitizeUser(user) });
  });

  app.post('/api/age-verification/webhook/:provider', rateLimit('age-verify-webhook', 60, 60_000), async (req: RawBodyRequest, res) => {
    const providerRaw = String(req.params.provider || '').toLowerCase();
    if (providerRaw !== 'persona' && providerRaw !== 'veriff' && providerRaw !== 'sumsub') {
      res.status(400).json({ error: 'Unsupported verification provider.' });
      return;
    }
    const provider = providerRaw as AgeVerificationProviderId;
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
    const sigCheck = verifyProviderWebhookSignature(provider, req.headers, rawBody);
    if (!sigCheck.ok) {
      res.status(401).json({ error: sigCheck.error || 'Invalid webhook signature.' });
      return;
    }

    const decision = parseProviderWebhookPayload(provider, req.body);
    if (!decision) {
      res.status(400).json({ error: 'Unrecognized verification webhook payload.' });
      return;
    }

    db.ageVerificationEvents = db.ageVerificationEvents || [];
    const outcome = applyVerificationDecision(db.users, db.ageVerificationEvents, decision);
    if (outcome.replayed) {
      res.status(200).json({ ok: true, duplicate: true });
      return;
    }
    if (!outcome.applied || !outcome.user) {
      res.status(404).json({ error: outcome.reason || 'Verification target user not found.' });
      return;
    }

    await persistDb();
    sendToUser(outcome.user.id, 'age_verification:updated', {
      adultVerified: outcome.user.adultVerified,
      verificationStatus: outcome.user.verificationStatus,
    });
    res.status(200).json({ ok: true, status: outcome.user.verificationStatus });
  });

  // Profile & Settings
  app.patch('/api/profile', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const previousUser = JSON.parse(JSON.stringify(user)) as typeof user;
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
    // Reject any attempt to self-assert adultVerified or verification status from the client
    if (
      req.body &&
      ('adultVerified' in req.body ||
        'verificationStatus' in req.body ||
        'ageVerificationProvider' in req.body ||
        'providerVerificationReference' in req.body ||
        'verifiedAt' in req.body)
    ) {
      res.status(403).json({
        error: 'Age verification status is strictly managed by server-verified provider callbacks.',
      });
      return;
    }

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
        footstepsEnabled: Boolean(locationPrivacy.footstepsEnabled ?? user.locationPrivacy.footstepsEnabled),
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

  // Unlimited Cursor-Based Discover Queue (Strict 18+ Verified Only)
  app.get('/api/discover', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const limit = Math.min(Math.max(Number(req.query.limit) || 12, 1), 30);
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : '';

    const swipedIds = new Set(db.swipes.filter((s) => s.fromUserId === user.id).map((s) => s.toUserId));
    const blockedSet = new Set(user.blockedUserIds);

    // Combine eligible real verified 18+ users + clearly labeled synthetic demo profiles
    const realCandidates: DiscoverProfile[] = db.users
      .filter(
        (u) =>
          u.id !== user.id &&
          isEligibleAdult(u) &&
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
        verificationStatus: 'VERIFIED',
        isDemo: Boolean(u.isDemo),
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
  app.post('/api/swipes', requireAuth, requireAdultVerified, rateLimit('swipe', 180, 60_000), (req: AuthedRequest, res) => {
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
    if (!String(targetUserId).startsWith('demo-')) {
      const targetReal = db.users.find((u) => u.id === targetUserId);
      if (targetReal && !isEligibleAdult(targetReal)) {
        res.status(403).json({ error: 'Target account has not completed 18+ age verification.' });
        return;
      }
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

  app.get('/api/swipes/history', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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
  app.get('/api/matches', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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

  app.post('/api/matches/:matchId/unmatch', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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

  app.post('/api/safety/block', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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

  app.post('/api/safety/unblock', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { targetUserId } = req.body || {};
    user.blockedUserIds = user.blockedUserIds.filter((id) => id !== targetUserId);
    persistDb();
    res.json({ ok: true, blockedUserIds: user.blockedUserIds });
  });

  app.post('/api/safety/report', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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
  app.get('/api/sync/active', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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

  app.get('/api/sync/:sessionId', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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

  app.post('/api/sync/challenge', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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
    if (realTarget && !isEligibleAdult(realTarget)) {
      res.status(403).json({ error: 'Target explorer is not 18+ eligible.' });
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

  app.post('/api/sync/:sessionId/respond', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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

  app.post('/api/sync/:sessionId/answer', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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
    if (!isEligibleAdult(uA)) return false;
    if (uB && !isEligibleAdult(uB)) return false;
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

  async function saveAndDispatchMessage(
    sender: StoredUser,
    otherId: string,
    threadId: string,
    match: MatchRecord | undefined,
    body: { text?: unknown; imageDataUrl?: unknown; voiceDataUrl?: unknown; voiceDurationSec?: unknown }
  ): Promise<{ error?: string; status?: number; message?: ChatMessage }> {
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

    const previousLastMessageAt = match?.lastMessageAt;
    db.messages.push(msg);
    if (match) match.lastMessageAt = msg.createdAt;
    try {
      await persistDb();
    } catch (err) {
      const index = db.messages.findIndex((item) => item.id === msg.id);
      if (index >= 0) db.messages.splice(index, 1);
      if (match && previousLastMessageAt !== undefined) match.lastMessageAt = previousLastMessageAt;
      console.error('Message PostgreSQL save failed:', err);
      return { status: 503, error: 'Message could not be saved. Please try again.' };
    }

    broadcastToUsers([otherId, sender.id], 'chat:message', {
      message: msg,
      senderName: sender.name,
    });
    scheduleInstantDemoReply(sender, otherId, threadId, match, cleanText || 'voice or photo');
    return { message: msg };
  }

  // Chat Messaging (Match conversations + Live Sync partner threads)
  app.get('/api/messages/partner/:partnerUserId', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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

  app.post('/api/messages/partner/:partnerUserId', requireAuth, requireAdultVerified, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const { partnerUserId } = req.params;
    if (!canPartnersCommunicate(user.id, partnerUserId)) {
      res.status(403).json({ error: 'Match or active Sync session required to message.' });
      return;
    }
    const match = db.matches.find((m) => m.userIds.includes(user.id) && m.userIds.includes(partnerUserId));
    const threadId = match ? match.id : syncThreadId(user.id, partnerUserId);
    const result = await saveAndDispatchMessage(user, partnerUserId, threadId, match, req.body || {});
    if (result.error) {
      res.status(result.status || 400).json({ error: result.error });
      return;
    }
    res.status(201).json({ message: result.message, threadId, matchId: match?.id || null });
  });

  app.post('/api/messages/:matchId/read', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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

  app.get('/api/messages/:matchId', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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

  app.post('/api/messages/:matchId', requireAuth, requireAdultVerified, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const match = db.matches.find((m) => m.id === req.params.matchId && m.userIds.includes(user.id));
    if (!match) {
      res.status(404).json({ error: 'Match conversation not found.' });
      return;
    }
    const otherId = match.userIds[0] === user.id ? match.userIds[1] : match.userIds[0];
    const result = await saveAndDispatchMessage(user, otherId, match.id, match, req.body || {});
    if (result.error) {
      res.status(result.status || 400).json({ error: result.error });
      return;
    }
    res.status(201).json({ message: result.message });
  });

  // Arcade Rewards & Leaderboard
  app.post('/api/arcade/reward', requireAuth, requireAdultVerified, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const { gameId, won, points } = req.body || {};
    const validGames: ArcadeGameId[] = ['glass_slipper', 'compat_sync', 'sketch_mode', 'escape_room', 'truth_dare'];
    if (!validGames.includes(gameId)) {
      res.status(400).json({ error: 'Invalid arcade game ID.' });
      return;
    }
    const previousPoints = user.points;
    const previousBadges = [...user.badges];
    const previousStats = db.arcadeStats[user.id] ? { ...db.arcadeStats[user.id] } : undefined;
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
    try {
      await persistDb();
    } catch (err) {
      user.points = previousPoints;
      user.badges.splice(0, user.badges.length, ...previousBadges);
      if (previousStats) db.arcadeStats[user.id] = previousStats;
      else delete db.arcadeStats[user.id];
      console.error('Arcade reward PostgreSQL save failed:', err);
      res.status(503).json({ error: 'Reward could not be saved. Please try again.' });
      return;
    }
    res.json({ points: user.points, awarded, stats, badges: user.badges });
  });

  app.get('/api/arcade/leaderboard', requireAuth, requireAdultVerified, (_req, res) => {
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
          fs.promises.writeFile(diskPath, buf).catch(() => { });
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
  app.get('/api/map/geocode', requireAuth, requireAdultVerified, async (req, res) => {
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

  // Real Weather & Geographic Context (City / Region / Country + Open-Meteo Temperature)
  const mapContextCache = new Map<string, { ts: number; data: Record<string, unknown> }>();
  app.get('/api/map/context', requireAuth, requireAdultVerified, async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng query parameters required.' });
      return;
    }
    const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
    const cached = mapContextCache.get(key);
    if (cached && Date.now() - cached.ts < 10 * 60_000) {
      res.json(cached.data);
      return;
    }

    let city = '';
    let region = '';
    let country = '';
    let tempC: number | null = null;
    let weatherCode: number | null = null;
    let isDay = true;

    try {
      const revUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=10`;
      const wxUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,weather_code,is_day`;
      const [revRes, wxRes] = await Promise.allSettled([
        fetch(revUrl, { headers: { 'User-Agent': 'PookieMatch/2.0 (SocialMap)' } }),
        fetch(wxUrl),
      ]);
      if (revRes.status === 'fulfilled' && revRes.value.ok) {
        const j = (await revRes.value.json()) as {
          name?: string;
          address?: { city?: string; town?: string; village?: string; county?: string; state_district?: string; state?: string; country?: string };
        };
        const a = j.address || {};
        city = a.city || a.town || a.village || a.county || j.name || '';
        region = a.state_district || a.state || '';
        country = a.country || '';
      }
      if (wxRes.status === 'fulfilled' && wxRes.value.ok) {
        const w = (await wxRes.value.json()) as {
          current?: { temperature_2m?: number; weather_code?: number; is_day?: number };
        };
        if (typeof w.current?.temperature_2m === 'number') tempC = Math.round(w.current.temperature_2m);
        if (typeof w.current?.weather_code === 'number') weatherCode = w.current.weather_code;
        if (typeof w.current?.is_day === 'number') isDay = w.current.is_day === 1;
      }
    } catch {
      // keep safe partial response
    }

    if (!city) {
      const fallbackArea = await fetchReverseAreaName(lat, lng).catch(() => null);
      if (fallbackArea) city = fallbackArea;
    }

    const data = { city: city || 'Nearby', region, country, tempC, weatherCode, isDay };
    mapContextCache.set(key, { ts: Date.now(), data });
    res.json(data);
  });

  // Authorized Location Footsteps & Real Top Visited Places (Zero fabricated history)
  app.get('/api/map/footsteps', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const range = String(req.query.range || 'all');
    const now = Date.now();
    const minTs = range === 'today' ? now - 86400_000 : range === 'week' ? now - 7 * 86400_000 : 0;
    const steps = db.mapFootsteps
      .filter((s) => s.userId === user.id && s.createdAt >= minTs)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 250);
    const uniqueCells = new Set(steps.map((s) => `${s.lat.toFixed(2)},${s.lng.toFixed(2)}`)).size;
    res.json({
      footstepsEnabled: Boolean(user.locationPrivacy.footstepsEnabled),
      footsteps: steps,
      exploredPercent: steps.length ? Number(Math.min(100, uniqueCells * 0.4).toFixed(1)) : 0,
    });
  });

  app.delete('/api/map/footsteps', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    db.mapFootsteps = db.mapFootsteps.filter((s) => s.userId !== user.id);
    persistDb();
    res.json({ ok: true, footsteps: [] });
  });

  app.get('/api/map/visits', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const visits = db.mapVisits
      .filter((v) => v.userId === user.id)
      .sort((a, b) => b.lastVisitedAt - a.lastVisitedAt)
      .slice(0, 30);
    res.json({ visits });
  });

  app.post('/api/map/visits', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { venueId, venueName, category, lat, lng } = req.body || {};
    const nLat = Number(lat);
    const nLng = Number(lng);
    if (!venueId || !venueName || !Number.isFinite(nLat) || !Number.isFinite(nLng)) {
      res.status(400).json({ error: 'Valid venue and coordinates required.' });
      return;
    }
    const existing = db.mapVisits.find((v) => v.userId === user.id && v.venueId === String(venueId));
    const now = Date.now();
    if (existing) {
      existing.visitCount += 1;
      existing.lastVisitedAt = now;
    } else {
      db.mapVisits.unshift({
        id: `vis-${crypto.randomUUID().slice(0, 8)}`,
        userId: user.id,
        venueId: String(venueId),
        venueName: String(venueName).slice(0, 80),
        category: typeof category === 'string' ? category : undefined,
        lat: nLat,
        lng: nLng,
        visitCount: 1,
        lastVisitedAt: now,
      });
    }
    persistDb();
    res.status(201).json({ ok: true, visits: db.mapVisits.filter((v) => v.userId === user.id) });
  });

  app.delete('/api/map/visits', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    db.mapVisits = db.mapVisits.filter((v) => v.userId !== user.id);
    persistDb();
    res.json({ ok: true, visits: [] });
  });

  // Real Nearby Cafes, Malls, Restaurants & Parks
  app.get('/api/map/venues', requireAuth, requireAdultVerified, async (req, res) => {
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
  app.post('/api/map/location', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { lat, lng, consentGranted, shareMode, allowedFriendIds, expiresInMinutes, footstepsEnabled } = req.body || {};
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
      footstepsEnabled: typeof footstepsEnabled === 'boolean' ? footstepsEnabled : user.locationPrivacy.footstepsEnabled,
      lastLat: nLat,
      lastLng: nLng,
      lastUpdatedAt: now,
      expiresAt: Number.isFinite(expMin) && expMin > 0 ? now + expMin * 60_000 : null,
    };
    if (user.locationPrivacy.footstepsEnabled) {
      const lastStep = db.mapFootsteps.find((s) => s.userId === user.id);
      if (!lastStep || haversineKm(lastStep.lat, lastStep.lng, nLat, nLng) >= 0.05) {
        db.mapFootsteps.unshift({
          id: `step-${crypto.randomUUID().slice(0, 8)}`,
          userId: user.id,
          lat: nLat,
          lng: nLng,
          city: user.city,
          createdAt: now,
        });
      }
    }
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

  app.post('/api/map/location/stop', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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

  app.get('/api/map/friends', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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

  // Snapchat-Inspired Social Map: Memories, Vibe Drops, Item Closet, Reactions & Replies
  const ITEM_CLOSET_ITEMS = [
    { id: 'closet-sandals', name: 'Sandals', emoji: '🩴', isVip: false, price: 0, points: 35, category: 'Free' },
    { id: 'closet-watch', name: 'Watch', emoji: '⌚', isVip: false, price: 0, points: 45, category: 'Free' },
    { id: 'closet-purse', name: 'Purse', emoji: '👜', isVip: false, price: 0, points: 50, category: 'Free' },
    { id: 'closet-golden-cap', name: 'Golden Cap', emoji: '🧢', isVip: true, price: 150, points: 120, category: 'VIP' },
    { id: 'closet-golden-boot', name: 'Golden Boot', emoji: '🥾', isVip: true, price: 200, points: 150, category: 'VIP' },
    { id: 'closet-luxury-watch', name: 'Luxury Gold Watch', emoji: '🕰️', isVip: true, price: 300, points: 220, category: 'VIP' },
  ];

  function canViewerSeeMapEntry(
    entry: { ownerId: string; visibility: MapVisibility; targetUserId?: string; expiresAt?: number | null },
    viewer: StoredUser,
    filter: MapVisibility,
    partnerId?: string
  ): boolean {
    if (entry.expiresAt && Date.now() > entry.expiresAt) return false;
    const owner = db.users.find((u) => u.id === entry.ownerId);
    if (owner && (owner.blockedUserIds.includes(viewer.id) || viewer.blockedUserIds.includes(owner.id))) {
      return false;
    }
    const mutualIds = getMutualFriendIds(viewer.id);
    const isMine = entry.ownerId === viewer.id;
    const isAuthorizedPeer = isMine || mutualIds.includes(entry.ownerId);
    if (!isAuthorizedPeer) return false;

    if (entry.visibility === 'mine' && !isMine) return false;
    if (entry.visibility === 'us_two') {
      const allowedUsTwo = isMine || entry.targetUserId === viewer.id || mutualIds.includes(entry.ownerId);
      if (!allowedUsTwo) return false;
    }

    if (filter === 'mine') return isMine;
    if (filter === 'us_two') {
      if (partnerId) {
        return (entry.ownerId === viewer.id && entry.targetUserId === partnerId) || entry.ownerId === partnerId;
      }
      return entry.visibility === 'us_two' || (!isMine && mutualIds.includes(entry.ownerId));
    }
    if (filter === 'matches') {
      return mutualIds.includes(entry.ownerId) || isMine;
    }
    return true;
  }

  function mapAuthorizedRecipients(entry: { ownerId: string; visibility: MapVisibility; targetUserId?: string }): string[] {
    if (entry.visibility === 'mine') return [entry.ownerId];
    if (entry.visibility === 'us_two' && entry.targetUserId) return [entry.ownerId, entry.targetUserId];
    return [entry.ownerId, ...getMutualFriendIds(entry.ownerId)];
  }

  app.get('/api/map/closet', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const unlockedIds = new Set(user.treasureInventory.map((t) => t.catalogId));
    res.json({
      items: ITEM_CLOSET_ITEMS.map((item) => ({
        ...item,
        unlocked: !item.isVip || unlockedIds.has(item.id),
      })),
      points: user.points,
    });
  });

  app.post('/api/map/closet/unlock', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { itemId } = req.body || {};
    const item = ITEM_CLOSET_ITEMS.find((i) => i.id === itemId);
    if (!item) {
      res.status(404).json({ error: 'Closet item not found.' });
      return;
    }
    const alreadyOwned = !item.isVip || user.treasureInventory.some((t) => t.catalogId === item.id);
    if (alreadyOwned) {
      res.json({ ok: true, unlocked: true, points: user.points, item });
      return;
    }
    if (user.points < item.price) {
      res.status(400).json({ error: `Need ${item.price} pts to unlock ${item.name}.` });
      return;
    }
    user.points -= item.price;
    user.treasureInventory.unshift({
      id: `closet-${crypto.randomUUID().slice(0, 8)}`,
      catalogId: item.id,
      name: item.name,
      venueName: 'Item Closet VIP',
      pointsAwarded: 0,
      collectedAt: Date.now(),
    });
    persistDb();
    res.json({ ok: true, unlocked: true, points: user.points, treasureInventory: user.treasureInventory, item });
  });

  app.get('/api/map/memories', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const radiusKm = Math.max(0.5, Math.min(200, Number(req.query.radiusKm) || 25));
    const filter = (['all', 'us_two', 'matches', 'mine'].includes(String(req.query.filter))
      ? String(req.query.filter)
      : 'all') as MapVisibility;
    const partnerId = typeof req.query.partnerId === 'string' ? req.query.partnerId : undefined;

    const visible = db.mapMemories
      .filter((m) => canViewerSeeMapEntry(m, user, filter, partnerId))
      .map((m) => ({
        ...m,
        distanceKm: Number.isFinite(lat) && Number.isFinite(lng) ? haversineKm(lat, lng, m.lat, m.lng) : undefined,
      }))
      .filter((m) => (m.distanceKm == null ? true : m.distanceKm <= radiusKm))
      .sort((a, b) => b.createdAt - a.createdAt);

    res.json({ memories: visible });
  });

  app.post('/api/map/memories', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const {
      kind,
      giftKind,
      title,
      text,
      mediaDataUrl,
      lat,
      lng,
      venueId,
      venueName,
      visibility,
      targetUserId,
      expiresInMinutes,
    } = req.body || {};

    const validKinds: MapMemoryKind[] = ['3d_gift', 'note', 'photo', 'voice', 'video'];
    const safeKind: MapMemoryKind = validKinds.includes(kind) ? kind : 'note';
    const nLat = Number(lat);
    const nLng = Number(lng);
    if (!Number.isFinite(nLat) || !Number.isFinite(nLng) || Math.abs(nLat) > 90 || Math.abs(nLng) > 180) {
      res.status(400).json({ error: 'Valid geographic coordinates are required.' });
      return;
    }

    const safeVis: MapVisibility = ['all', 'us_two', 'matches', 'mine'].includes(visibility) ? visibility : 'matches';
    const cleanText = typeof text === 'string' ? text.trim().slice(0, 500) : '';
    const cleanTitle =
      typeof title === 'string' && title.trim()
        ? title.trim().slice(0, 80)
        : safeKind === '3d_gift'
          ? `3D Gift (${giftKind || 'teddy'})`
          : safeKind === 'photo'
            ? 'Photo Memory'
            : safeKind === 'voice'
              ? 'Voice Memory'
              : safeKind === 'video'
                ? 'Video Memory'
                : 'Love Note';

    if (!cleanText && !mediaDataUrl && safeKind !== '3d_gift') {
      res.status(400).json({ error: 'Add a note or media for your memory.' });
      return;
    }

    const safeMedia =
      typeof mediaDataUrl === 'string' &&
        (mediaDataUrl.startsWith('data:image/') ||
          mediaDataUrl.startsWith('data:audio/') ||
          mediaDataUrl.startsWith('data:video/')) &&
        mediaDataUrl.length <= 6_000_000
        ? mediaDataUrl
        : undefined;

    const expMin = Number(expiresInMinutes);
    const now = Date.now();
    const record: MapMemoryRecord = {
      id: `mem-${crypto.randomUUID().slice(0, 8)}`,
      kind: safeKind,
      ...(safeKind === '3d_gift' ? { giftKind: ['teddy', 'flowers', 'cat', 'lamp'].includes(giftKind) ? giftKind : 'teddy' } : {}),
      title: cleanTitle,
      text: cleanText,
      ...(safeMedia ? { mediaDataUrl: safeMedia } : {}),
      lat: nLat,
      lng: nLng,
      ...(typeof venueId === 'string' && venueId ? { venueId } : {}),
      ...(typeof venueName === 'string' && venueName ? { venueName: venueName.slice(0, 80) } : {}),
      ownerId: user.id,
      ownerName: user.name,
      ownerPhoto: user.photos[0] || '',
      visibility: safeVis,
      ...(typeof targetUserId === 'string' && targetUserId ? { targetUserId } : {}),
      reactions: { love: [], warm: [], keep: [] },
      replies: [],
      createdAt: now,
      expiresAt: Number.isFinite(expMin) && expMin > 0 ? now + expMin * 60_000 : null,
    };

    db.mapMemories.unshift(record);
    persistDb();
    broadcastToUsers(mapAuthorizedRecipients(record), 'map:memory_created', { memory: record });
    res.status(201).json({ memory: record });
  });

  app.delete('/api/map/memories/:id', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const idx = db.mapMemories.findIndex((m) => m.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Memory not found.' });
      return;
    }
    const record = db.mapMemories[idx];
    if (record.ownerId !== user.id) {
      res.status(403).json({ error: 'Only the creator can delete this memory.' });
      return;
    }
    db.mapMemories.splice(idx, 1);
    persistDb();
    broadcastToUsers(mapAuthorizedRecipients(record), 'map:memory_deleted', { memoryId: record.id });
    res.json({ ok: true });
  });

  app.post('/api/map/memories/:id/react', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { reaction } = req.body || {};
    const valid: MapReactionType[] = ['love', 'warm', 'keep'];
    if (!valid.includes(reaction)) {
      res.status(400).json({ error: 'Invalid reaction type.' });
      return;
    }
    const mem = db.mapMemories.find((m) => m.id === req.params.id);
    if (!mem || !canViewerSeeMapEntry(mem, user, 'all')) {
      res.status(404).json({ error: 'Memory not found or inaccessible.' });
      return;
    }
    const list = mem.reactions[reaction as MapReactionType];
    const pos = list.indexOf(user.id);
    if (pos >= 0) list.splice(pos, 1);
    else list.push(user.id);
    persistDb();
    broadcastToUsers(mapAuthorizedRecipients(mem), 'map:memory_updated', { memory: mem });
    res.json({ memory: mem });
  });

  app.post('/api/map/memories/:id/reply', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const cleanText = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 300) : '';
    if (!cleanText) {
      res.status(400).json({ error: 'Reply cannot be empty.' });
      return;
    }
    const mem = db.mapMemories.find((m) => m.id === req.params.id);
    if (!mem || !canViewerSeeMapEntry(mem, user, 'all')) {
      res.status(404).json({ error: 'Memory not found or inaccessible.' });
      return;
    }
    mem.replies.push({
      id: `rep-${crypto.randomUUID().slice(0, 8)}`,
      userId: user.id,
      userName: user.name,
      text: cleanText,
      createdAt: Date.now(),
    });
    persistDb();
    broadcastToUsers(mapAuthorizedRecipients(mem), 'map:memory_updated', { memory: mem });
    res.status(201).json({ memory: mem });
  });

  app.get('/api/map/drops', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const radiusKm = Math.max(0.5, Math.min(200, Number(req.query.radiusKm) || 10));
    const filter = (['all', 'us_two', 'matches', 'mine'].includes(String(req.query.filter))
      ? String(req.query.filter)
      : 'all') as MapVisibility;
    const partnerId = typeof req.query.partnerId === 'string' ? req.query.partnerId : undefined;

    const visible = db.mapDrops
      .filter((d) => canViewerSeeMapEntry(d, user, filter, partnerId))
      .map((d) => ({
        ...d,
        distanceKm: Number.isFinite(lat) && Number.isFinite(lng) ? haversineKm(lat, lng, d.lat, d.lng) : undefined,
      }))
      .filter((d) => (d.distanceKm == null ? true : d.distanceKm <= radiusKm))
      .sort((a, b) => b.createdAt - a.createdAt);

    res.json({ drops: visible });
  });

  app.post('/api/map/drops', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { catalogId, lat, lng, venueId, venueName, note, visibility, targetUserId, expiresInMinutes, mediaDataUrl } = req.body || {};
    const closetItem = ITEM_CLOSET_ITEMS.find((i) => i.id === catalogId) || ITEM_CLOSET_ITEMS[1];
    const nLat = Number(lat);
    const nLng = Number(lng);
    if (!Number.isFinite(nLat) || !Number.isFinite(nLng) || Math.abs(nLat) > 90 || Math.abs(nLng) > 180) {
      res.status(400).json({ error: 'Valid geographic coordinates are required.' });
      return;
    }
    if (closetItem.isVip && !user.treasureInventory.some((t) => t.catalogId === closetItem.id)) {
      if (user.points < closetItem.price) {
        res.status(403).json({ error: `Unlock ${closetItem.name} (${closetItem.price} pts) in Item Closet first.` });
        return;
      }
      user.points -= closetItem.price;
      user.treasureInventory.unshift({
        id: `closet-${crypto.randomUUID().slice(0, 8)}`,
        catalogId: closetItem.id,
        name: closetItem.name,
        venueName: 'Item Closet VIP',
        pointsAwarded: 0,
        collectedAt: Date.now(),
      });
    }

    const safeVis: MapVisibility = ['all', 'us_two', 'matches', 'mine'].includes(visibility) ? visibility : 'all';
    const expMin = Number(expiresInMinutes);
    const now = Date.now();
    const drop: MapDropRecord = {
      id: `drop-${crypto.randomUUID().slice(0, 8)}`,
      catalogId: closetItem.id,
      itemName: closetItem.name,
      emoji: closetItem.emoji,
      isVip: closetItem.isVip,
      note: typeof note === 'string' ? note.trim().slice(0, 220) : `Someone hid a ${closetItem.name} here`,
      ...(typeof mediaDataUrl === 'string' && mediaDataUrl.startsWith('data:image/') ? { mediaDataUrl } : {}),
      lat: nLat,
      lng: nLng,
      ...(typeof venueId === 'string' && venueId ? { venueId } : {}),
      ...(typeof venueName === 'string' && venueName ? { venueName: venueName.slice(0, 80) } : {}),
      ownerId: user.id,
      ownerName: user.name,
      ownerPhoto: user.photos[0] || '',
      visibility: safeVis,
      ...(typeof targetUserId === 'string' && targetUserId ? { targetUserId } : {}),
      reactions: { love: [], warm: [], keep: [] },
      replies: [],
      collectedBy: null,
      createdAt: now,
      expiresAt: Number.isFinite(expMin) && expMin > 0 ? now + expMin * 60_000 : now + 60 * 60_000,
    };

    db.mapDrops.unshift(drop);
    persistDb();
    broadcastToUsers(mapAuthorizedRecipients(drop), 'map:drop_created', { drop });
    res.status(201).json({ drop, points: user.points });
  });

  app.post('/api/map/drops/:id/react', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { reaction } = req.body || {};
    const valid: MapReactionType[] = ['love', 'warm', 'keep'];
    if (!valid.includes(reaction)) {
      res.status(400).json({ error: 'Invalid reaction type.' });
      return;
    }
    const drop = db.mapDrops.find((d) => d.id === req.params.id);
    if (!drop || !canViewerSeeMapEntry(drop, user, 'all')) {
      res.status(404).json({ error: 'Vibe drop not found.' });
      return;
    }
    const list = drop.reactions[reaction as MapReactionType];
    const pos = list.indexOf(user.id);
    if (pos >= 0) list.splice(pos, 1);
    else list.push(user.id);
    persistDb();
    broadcastToUsers(mapAuthorizedRecipients(drop), 'map:drop_updated', { drop });
    res.json({ drop });
  });

  app.post('/api/map/drops/:id/reply', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
    const user = req.user!;
    const cleanText = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 300) : '';
    if (!cleanText) {
      res.status(400).json({ error: 'Reply cannot be empty.' });
      return;
    }
    const drop = db.mapDrops.find((d) => d.id === req.params.id);
    if (!drop || !canViewerSeeMapEntry(drop, user, 'all')) {
      res.status(404).json({ error: 'Vibe drop not found.' });
      return;
    }
    drop.replies.push({
      id: `rep-${crypto.randomUUID().slice(0, 8)}`,
      userId: user.id,
      userName: user.name,
      text: cleanText,
      createdAt: Date.now(),
    });
    persistDb();
    broadcastToUsers(mapAuthorizedRecipients(drop), 'map:drop_updated', { drop });
    res.status(201).json({ drop });
  });

  // 3D Venue Treasure Scene & Multiplayer Objects
  app.get('/api/map/catalog', (_req, res) => {
    res.json({ catalog: COLLECTIBLE_CATALOG });
  });

  app.get('/api/map/venues/:venueId/scene', requireAuth, requireAdultVerified, (req, res) => {
    const objects = seedVenueObjectsIfEmpty(req.params.venueId);
    res.json({ venueId: req.params.venueId, objects });
  });

  app.post('/api/map/venues/:venueId/objects', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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

  app.patch('/api/map/venues/:venueId/objects/:objectId', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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

  app.delete('/api/map/venues/:venueId/objects/:objectId', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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

  app.post('/api/map/venues/:venueId/collect/:objectId', requireAuth, requireAdultVerified, (req: AuthedRequest, res) => {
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
        if (!isEligibleAdult(authedUser)) return;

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
        } else if (event === 'map:location_update') {
          const nLat = Number(payload.lat);
          const nLng = Number(payload.lng);
          if (
            authedUser.locationPrivacy.sharingEnabled &&
            !authedUser.locationPrivacy.ghostMode &&
            Number.isFinite(nLat) &&
            Number.isFinite(nLng) &&
            Math.abs(nLat) <= 90 &&
            Math.abs(nLng) <= 180
          ) {
            const now = Date.now();
            authedUser.locationPrivacy.lastLat = nLat;
            authedUser.locationPrivacy.lastLng = nLng;
            authedUser.locationPrivacy.lastUpdatedAt = now;
            persistDb();
            for (const fid of getMutualFriendIds(authedUser.id)) {
              if (canViewerSeeLocation(authedUser, fid)) {
                sendToUser(fid, 'map:friend_location', {
                  userId: authedUser.id,
                  name: authedUser.name,
                  lat: nLat,
                  lng: nLng,
                  activityStatus: authedUser.activityStatus,
                  avatarConfig: authedUser.avatarConfig,
                  updatedAt: now,
                });
              }
            }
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
    const socketUser = db.users.find((u) => u.id === userId);
    const verified = isEligibleAdult(socketUser);
    ws.send(JSON.stringify({ event: 'ws:ready', payload: { userId, adultVerified: verified }, ts: Date.now() }));
    if (verified) {
      broadcastToUsers(getMutualFriendIds(userId), 'presence:update', {
        userId,
        online: true,
        lastSeenAt: Date.now(),
      });
    }
  }

  // JSON 404 for unknown /api routes (before SPA static fallback)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Mount Vite middleware in dev or static dist in production
  if (mountStaticOrVite) {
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
  }

  return { app, server, wss };
}

export function setDatabaseForTesting(testDb: DatabaseSchema, persistFn: () => Promise<void>) {
  db = testDb;
  customPersistFn = persistFn;
}

async function bootstrap() {
  try {
    if (!process.env.DATABASE_URL?.trim()) {
      throw new Error('DATABASE_URL is missing.');
    }

    const activePool = getPgPool();
    await activePool.query('SELECT 1');

    db = await loadDbFromPostgres();
    console.log('PostgreSQL loaded:', {
      users: db.users.length,
      swipes: db.swipes.length,
      matches: db.matches.length,
      messages: db.messages.length,
    });

    const { server, wss } = await createPookieExpressServer();
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`PookieMatch 2.0 server listening on http://0.0.0.0:${PORT} (${IS_PROD ? 'prod' : 'dev'})`);
    });

    const gracefulShutdown = async (signal: string) => {
      console.log(`Received ${signal}, flushing database and closing server...`);
      try {
        await writeQueue;
        await saveDbToPostgres();
      } catch {
        // ignore final flush error
      }
      await pool?.end();
      wss.close();
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 3000);
    };
    process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
    process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
  } catch (error) {
    console.error('FATAL SERVER STARTUP ERROR:', error);
    await pool?.end().catch(() => {});
    process.exit(1);
  }
}

const isDirectEntry =
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectEntry) {
  void bootstrap();
}
