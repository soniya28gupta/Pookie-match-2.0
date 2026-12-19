import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { createSeedUsers } from '../server/demoData.js';
import {
  type DatabaseSchema,
  createPookieExpressServer,
  setDatabaseForTesting,
} from '../server.js';

async function api(baseUrl: string, path: string, token?: string, opts: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...((opts.headers as Record<string, string>) || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as any;
  return { status: res.status, data };
}

function makeVerifiedSeedDb(): DatabaseSchema {
  const now = Date.now();
  const [u1, u2] = createSeedUsers().map((u, idx) => ({
    ...u,
    passwordHash: 'salt:hash',
    adultVerified: true,
    verificationStatus: 'VERIFIED' as const,
    ageVerificationProvider: 'persona' as const,
    providerVerificationReference: `inq_test_${idx + 1}`,
    verifiedAt: now - 3600_000,
    verificationExpiresAt: now + 360 * 86400_000,
    badges: ['Verified 18+'],
    isDemo: false,
  }));
  return {
    users: [u1, u2],
    sessions: [],
    swipes: [],
    matches: [],
    messages: [],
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

async function main() {
  const db = makeVerifiedSeedDb();
  setDatabaseForTesting(db, async () => {});
  const { server } = await createPookieExpressServer({ enableVite: false, demoEnabled: true });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Health check
    const h = await api(baseUrl, '/api/health');
    assert.equal(h.status, 200);
    assert.equal(h.data.ok, true);

    // 2. Authenticate two verified users via dev demo login
    const soniya = await api(baseUrl, '/api/auth/demo-login', undefined, {
      method: 'POST',
      body: JSON.stringify({ account: 'soniya' }),
    });
    const rohan = await api(baseUrl, '/api/auth/demo-login', undefined, {
      method: 'POST',
      body: JSON.stringify({ account: 'rohan' }),
    });
    assert.equal(soniya.status, 200);
    assert.equal(rohan.status, 200);
    const t1 = soniya.data.token as string;
    const t2 = rohan.data.token as string;
    const id1 = soniya.data.user.id as string;
    const id2 = rohan.data.user.id as string;

    // 3. Profile update & photo persistence
    const profRes = await api(baseUrl, '/api/profile', t1, {
      method: 'PATCH',
      body: JSON.stringify({
        city: 'Pune',
        bio: 'Updated verified bio',
        photos: ['https://example.com/p1.jpg', 'https://example.com/p2.jpg'],
        notificationPrefs: { matches: true, messages: true, syncChallenges: true, mapTreasures: false },
      }),
    });
    assert.equal(profRes.status, 200);
    assert.equal(profRes.data.user.city, 'Pune');
    assert.equal(profRes.data.user.photos.length, 2);

    // 4. Discover queue & Mutual Swipes -> Match
    const disc = await api(baseUrl, '/api/discover?limit=10', t1);
    assert.equal(disc.status, 200);
    assert.ok(disc.data.profiles.some((p: any) => p.id === id2));

    const sw1 = await api(baseUrl, '/api/swipes', t1, {
      method: 'POST',
      body: JSON.stringify({ targetUserId: id2, action: 'like' }),
    });
    assert.equal(sw1.status, 200);
    assert.equal(sw1.data.matched, false);

    const sw2 = await api(baseUrl, '/api/swipes', t2, {
      method: 'POST',
      body: JSON.stringify({ targetUserId: id1, action: 'like' }),
    });
    assert.equal(sw2.status, 200);
    assert.equal(sw2.data.matched, true);
    const matchId = sw2.data.match.id as string;

    const hist = await api(baseUrl, '/api/swipes/history', t1);
    assert.equal(hist.status, 200);
    assert.ok(hist.data.history.length >= 1);

    // 5. Chat message + WebSocket real-time delivery + WebRTC call signaling
    const ws1 = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(t1)}`);
    const ws2 = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(t2)}`);

    const eventsFor2: any[] = [];
    const eventsFor1: any[] = [];

    await Promise.all([
      new Promise<void>((res) =>
        ws1.on('message', (d) => {
          const p = JSON.parse(d.toString());
          eventsFor1.push(p);
          if (p.event === 'ws:ready') res();
        })
      ),
      new Promise<void>((res) =>
        ws2.on('message', (d) => {
          const p = JSON.parse(d.toString());
          eventsFor2.push(p);
          if (p.event === 'ws:ready') res();
        })
      ),
    ]);

    const msgSend = await api(baseUrl, `/api/messages/${matchId}`, t1, {
      method: 'POST',
      body: JSON.stringify({ text: 'Hello Rohan! Verified match test.' }),
    });
    assert.equal(msgSend.status, 201);

    ws1.send(JSON.stringify({ event: 'call:offer', payload: { targetUserId: id2, mode: 'video', offer: { sdp: 'v=0', type: 'offer' } } }));
    await new Promise((r) => setTimeout(r, 150));

    assert.ok(eventsFor2.some((e) => e.event === 'chat:message'));
    assert.ok(eventsFor2.some((e) => e.event === 'call:offer' && e.payload?.mode === 'video'));

    ws2.send(JSON.stringify({ event: 'call:end', payload: { targetUserId: id1 } }));
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(eventsFor1.some((e) => e.event === 'call:end'));

    ws1.close();
    ws2.close();

    // 6. Compatibility Sync flow
    const syncChal = await api(baseUrl, '/api/sync/challenge', t1, {
      method: 'POST',
      body: JSON.stringify({ targetUserId: id2, thresholdPercent: 60 }),
    });
    assert.equal(syncChal.status, 201);
    const syncId = syncChal.data.session.id as string;

    const syncAcc = await api(baseUrl, `/api/sync/${syncId}/respond`, t2, {
      method: 'POST',
      body: JSON.stringify({ accept: true }),
    });
    assert.equal(syncAcc.status, 200);
    assert.equal(syncAcc.data.session.status, 'active');

    // 7. Arcade reward & leaderboard
    const arc = await api(baseUrl, '/api/arcade/reward', t1, {
      method: 'POST',
      body: JSON.stringify({ gameId: 'glass_slipper', won: true, points: 50 }),
    });
    assert.equal(arc.status, 200);

    const lb = await api(baseUrl, '/api/arcade/leaderboard', t1);
    assert.equal(lb.status, 200);
    assert.ok(Array.isArray(lb.data.leaderboard));

    // 8. Social Map: Location privacy (Ghost Mode -> Live GPS -> Footsteps -> Memories -> Closet -> Drops -> Top Visited -> Stop)
    const friendsGhost = await api(baseUrl, '/api/map/friends', t2);
    assert.equal(friendsGhost.status, 200);
    assert.equal(friendsGhost.data.friends.find((f: any) => f.userId === id1)?.locationShared, false);

    const locOn = await api(baseUrl, '/api/map/location', t1, {
      method: 'POST',
      body: JSON.stringify({ lat: 19.076, lng: 72.8777, consentGranted: true, footstepsEnabled: true, expiresInMinutes: 60 }),
    });
    assert.equal(locOn.status, 200);
    assert.equal(locOn.data.locationPrivacy.sharingEnabled, true);

    const friendsLive = await api(baseUrl, '/api/map/friends', t2);
    assert.equal(friendsLive.data.friends.find((f: any) => f.userId === id1)?.locationShared, true);

    const mem = await api(baseUrl, '/api/map/memories', t1, {
      method: 'POST',
      body: JSON.stringify({ kind: 'note', title: 'Sunset', text: 'Meet here', lat: 19.076, lng: 72.8777, visibility: 'matches' }),
    });
    assert.equal(mem.status, 201);

    const fsRes = await api(baseUrl, '/api/map/footsteps', t1);
    assert.equal(fsRes.status, 200);
    assert.ok(fsRes.data.footsteps.length >= 1);

    const visit = await api(baseUrl, '/api/map/visits', t1, {
      method: 'POST',
      body: JSON.stringify({ venueId: 'v-1', venueName: 'Marine Drive', category: 'park', lat: 18.9432, lng: 72.8235 }),
    });
    assert.equal(visit.status, 201);

    const locStop = await api(baseUrl, '/api/map/location/stop', t1, { method: 'POST', body: '{}' });
    assert.equal(locStop.status, 200);
    assert.equal(locStop.data.locationPrivacy.ghostMode, true);

    // 9. Logout invalidates token
    const lo = await api(baseUrl, '/api/auth/logout', t1, { method: 'POST', body: '{}' });
    assert.equal(lo.status, 200);
    const afterLogout = await api(baseUrl, '/api/auth/me', t1);
    assert.equal(afterLogout.status, 401);

    console.log('ALL_FULL_FEATURES_TESTS_PASSED');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

main().catch((err) => {
  console.error('FEATURE_TEST_FAILED:', err);
  process.exit(1);
});
