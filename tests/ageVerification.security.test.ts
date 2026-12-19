import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { createDemoProfiles, createSeedUsers } from '../server/demoData.js';
import {
  applyVerificationDecision,
  computeAgeFromBirthdate,
  isTrustedAdultVerified,
  parseProviderWebhookPayload,
  verifyProviderWebhookSignature,
} from '../server/ageVerification.js';
import { migrateStateObjectForAgeVerification } from '../server/migration.js';
import {
  type DatabaseSchema,
  createPookieExpressServer,
  setDatabaseForTesting,
} from '../server.js';

function createCleanTestDb(): DatabaseSchema {
  const seedUsers = createSeedUsers().map((u) => ({
    ...u,
    passwordHash: 'salt:hash',
  }));
  return {
    users: seedUsers,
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

async function reqJson(baseUrl: string, path: string, opts: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...((opts.headers as Record<string, string>) || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as any;
  return { status: res.status, data };
}

function signPersona(secret: string, rawBody: string, tsSec = Math.floor(Date.now() / 1000)) {
  const sig = crypto.createHmac('sha256', secret).update(`${tsSec}.${rawBody}`).digest('hex');
  return `t=${tsSec},v1=${sig}`;
}

function signVeriff(secret: string, rawBody: string) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

function signSumsub(secret: string, rawBody: string) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

async function main() {
  // Configure test webhook secrets (in-process test only; never used as fallback in app logic)
  process.env.PERSONA_WEBHOOK_SECRET = 'whsec_test_persona_secret_key';
  process.env.VERIFF_SHARED_SECRET = 'whsec_test_veriff_secret_key';
  process.env.SUMSUB_WEBHOOK_SECRET = 'whsec_test_sumsub_secret_key';
  process.env.GOOGLE_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';

  // 1. Test reversible DB schema migration & untrusted legacy downgrade
  const legacyDb: DatabaseSchema = {
    ...createCleanTestDb(),
    users: [
      {
        ...createSeedUsers()[0],
        id: 'legacy-self-attested',
        email: 'legacy@example.com',
        age: 24,
        adultVerified: true,
        verificationStatus: 'verified' as any,
        ageVerificationProvider: null,
        providerVerificationReference: null,
        verifiedAt: null,
        badges: ['Verified 18+', 'Early Explorer'],
        passwordHash: 'salt:hash',
      },
      {
        ...createSeedUsers()[0],
        id: 'real-provider-verified',
        email: 'real@example.com',
        age: 25,
        adultVerified: true,
        verificationStatus: 'VERIFIED',
        ageVerificationProvider: 'persona',
        providerVerificationReference: 'inq_valid_12345',
        verifiedAt: Date.now() - 86400_000,
        verificationExpiresAt: Date.now() + 300 * 86400_000,
        badges: ['Verified 18+'],
        passwordHash: 'salt:hash',
      },
      {
        ...createSeedUsers()[0],
        id: 'expired-provider-user',
        email: 'expired@example.com',
        age: 26,
        adultVerified: true,
        verificationStatus: 'VERIFIED',
        ageVerificationProvider: 'veriff',
        providerVerificationReference: 'ver_expired_999',
        verifiedAt: Date.now() - 400 * 86400_000,
        verificationExpiresAt: Date.now() - 10_000,
        badges: ['Verified 18+'],
        passwordHash: 'salt:hash',
      },
    ],
  };

  const migReport = migrateStateObjectForAgeVerification(legacyDb);
  assert.equal(migReport.downgradedLegacyVerifiedUsers, 1);
  assert.equal(migReport.preservedProviderVerifiedUsers, 1);
  assert.equal(migReport.expiredUsers, 1);

  const legacyMigrated = legacyDb.users.find((u) => u.id === 'legacy-self-attested')!;
  assert.equal(legacyMigrated.adultVerified, false);
  assert.equal(legacyMigrated.verificationStatus, 'NOT_STARTED');
  assert.equal(legacyMigrated.badges.includes('Verified 18+'), false);
  assert.equal(legacyMigrated.badges.includes('Early Explorer'), true);
  assert.ok(legacyMigrated.legacyUnverifiedMigratedAt);

  const preservedUser = legacyDb.users.find((u) => u.id === 'real-provider-verified')!;
  assert.equal(preservedUser.adultVerified, true);
  assert.equal(preservedUser.verificationStatus, 'VERIFIED');
  assert.equal(isTrustedAdultVerified(preservedUser), true);

  const expiredUser = legacyDb.users.find((u) => u.id === 'expired-provider-user')!;
  assert.equal(expiredUser.adultVerified, false);
  assert.equal(expiredUser.verificationStatus, 'EXPIRED');
  assert.equal(isTrustedAdultVerified(expiredUser), false);

  // 2. Test Age Computation edge cases
  assert.equal(computeAgeFromBirthdate('2005-01-01', Date.UTC(2026, 11, 19)), 21);
  assert.equal(computeAgeFromBirthdate('2010-01-01', Date.UTC(2026, 11, 19)), 16);

  // 3. Spin up real HTTP/Express + WS server with isolated test DB (production-mode demoDisabled)
  const testDb = createCleanTestDb();
  let persistCalls = 0;
  setDatabaseForTesting(testDb, async () => {
    persistCalls += 1;
  });

  const { server } = await createPookieExpressServer({
    enableVite: false,
    demoEnabled: false,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 3a. Demo login MUST be disabled in production mode unless explicitly authorized
    const demoProdBlock = await reqJson(baseUrl, '/api/auth/demo-login', {
      method: 'POST',
      body: JSON.stringify({ account: 'soniya' }),
    });
    assert.equal(demoProdBlock.status, 403);

    // 3b. Registering with age=22 and adultConfirmed=true does NOT verify age
    const reg = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Ananya',
        email: 'ananya@example.com',
        password: 'password123',
        age: 22,
        adultConfirmed: true,
        city: 'Mumbai',
      }),
    });
    assert.equal(reg.status, 201);
    assert.ok(reg.data.token);
    assert.equal(reg.data.user.adultVerified, false);
    assert.equal(reg.data.user.verificationStatus, 'NOT_STARTED');
    assert.equal(reg.data.user.badges.includes('Verified 18+'), false);
    const token = reg.data.token as string;
    const userId = reg.data.user.id as string;

    // 3c. Email login preserves login auth without bypassing verification
    const login = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'ananya@example.com', password: 'password123' }),
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.user.adultVerified, false);

    // 3d. Session refresh succeeds while preserving adultVerified: false
    const refreshed = await reqJson(baseUrl, '/api/auth/refresh', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: '{}',
    });
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.data.user.adultVerified, false);

    // 3e. Unverified user can access /api/auth/me & /api/age-verification/status, NOT dating endpoints
    const me = await reqJson(baseUrl, '/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(me.status, 200);
    assert.equal(me.data.user.adultVerified, false);

    const avStatus = await reqJson(baseUrl, '/api/age-verification/status', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(avStatus.status, 200);
    assert.equal(avStatus.data.adultVerified, false);
    assert.equal(avStatus.data.verificationStatus, 'NOT_STARTED');

    // Missing provider creds returns honest 503 on session initiation (no fake verification)
    const initNoProv = await reqJson(baseUrl, '/api/age-verification/session', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({}),
    });
    assert.equal(initNoProv.status, 503);
    assert.equal(initNoProv.data.code, 'AGE_PROVIDER_NOT_CONFIGURED');

    // 3f. Users CANNOT modify their own verification status via PATCH /api/profile
    const selfVerifyAttempt = await reqJson(baseUrl, '/api/profile', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ adultVerified: true, verificationStatus: 'VERIFIED' }),
    });
    assert.equal(selfVerifyAttempt.status, 403);
    assert.equal(testDb.users.find((u) => u.id === userId)!.adultVerified, false);

    // 3g. Every adult-only endpoint rejects NOT_STARTED / PENDING / REJECTED / EXPIRED users with 403
    const adultEndpoints: Array<{ method: string; path: string; body?: any }> = [
      { method: 'GET', path: '/api/discover' },
      { method: 'POST', path: '/api/swipes', body: { targetUserId: 'demo-0', action: 'like' } },
      { method: 'GET', path: '/api/swipes/history' },
      { method: 'GET', path: '/api/matches' },
      { method: 'GET', path: '/api/sync/active' },
      { method: 'GET', path: '/api/arcade/leaderboard' },
      { method: 'POST', path: '/api/arcade/reward', body: { gameId: 'glass_slipper', won: true, points: 25 } },
      { method: 'GET', path: '/api/map/friends' },
      { method: 'GET', path: '/api/map/memories?lat=19.076&lng=72.8777' },
      { method: 'POST', path: '/api/map/location', body: { lat: 19.076, lng: 72.8777, consentGranted: true } },
    ];

    for (const statusState of ['NOT_STARTED', 'PENDING', 'REJECTED', 'EXPIRED'] as const) {
      const u = testDb.users.find((x) => x.id === userId)!;
      u.verificationStatus = statusState;
      u.adultVerified = false;
      for (const ep of adultEndpoints) {
        const blocked = await reqJson(baseUrl, ep.path, {
          method: ep.method,
          headers: { Authorization: `Bearer ${token}` },
          ...(ep.body ? { body: JSON.stringify(ep.body) } : {}),
        });
        assert.equal(
          blocked.status,
          403,
          `Expected 403 for ${statusState} user on ${ep.method} ${ep.path}, got ${blocked.status}`
        );
        assert.equal(blocked.data.code, 'AGE_VERIFICATION_REQUIRED');
      }
    }

    // 3h. WebSocket rejects dating/map/call actions from unverified user
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`);
      const t = setTimeout(() => reject(new Error('WS unverified timeout')), 4000);
      ws.on('message', (raw) => {
        const pkt = JSON.parse(raw.toString());
        if (pkt.event === 'ws:ready') {
          assert.equal(pkt.payload.adultVerified, false);
          ws.send(JSON.stringify({ event: 'map:location_update', payload: { lat: 19.076, lng: 72.8777 } }));
        } else if (pkt.event === 'age_verification:required') {
          clearTimeout(t);
          ws.close();
          resolve();
        }
      });
      ws.on('error', reject);
    });

    // 3i. Test Google & Phone OTP logins cannot bypass verification (mock global fetch for Google tokeninfo)
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
          return new Response(
            JSON.stringify({
              sub: 'google-sub-777',
              aud: 'test-google-client-id.apps.googleusercontent.com',
              email: 'ananya@example.com',
              email_verified: 'true',
              name: 'Ananya',
              exp: String(Math.floor(Date.now() / 1000) + 3600),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return origFetch(input, init);
      }) as typeof fetch;

      // Linked Google account preserves unverified state
      const gLink = await reqJson(baseUrl, '/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ idToken: 'valid-mock-id-token', adultConfirmed: true, city: 'Mumbai' }),
      });
      assert.equal(gLink.status, 200);
      assert.equal(gLink.data.user.id, userId);
      assert.equal(gLink.data.user.adultVerified, false);

      // Account linking protection: different googleSub claiming the same email is rejected (409)
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
          return new Response(
            JSON.stringify({
              sub: 'google-sub-hijack',
              aud: 'test-google-client-id.apps.googleusercontent.com',
              email: 'ananya@example.com',
              email_verified: 'true',
              exp: String(Math.floor(Date.now() / 1000) + 3600),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return origFetch(input, init);
      }) as typeof fetch;

      const gHijack = await reqJson(baseUrl, '/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ idToken: 'hijack-token', adultConfirmed: true }),
      });
      assert.equal(gHijack.status, 409);

      // New Google user defaults unverified
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
          return new Response(
            JSON.stringify({
              sub: 'google-sub-new-user',
              aud: 'test-google-client-id.apps.googleusercontent.com',
              email: 'newgoogle@example.com',
              email_verified: 'true',
              name: 'Vikram',
              exp: String(Math.floor(Date.now() / 1000) + 3600),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return origFetch(input, init);
      }) as typeof fetch;

      const gNew = await reqJson(baseUrl, '/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ idToken: 'new-google-token', adultConfirmed: true, age: 25 }),
      });
      assert.equal(gNew.status, 200);
      assert.equal(gNew.data.user.adultVerified, false);
      assert.equal(gNew.data.user.verificationStatus, 'NOT_STARTED');
    } finally {
      globalThis.fetch = origFetch;
    }

    // 3i-b. Test Phone OTP login preserves login auth and CANNOT bypass 18+ verification
    process.env.MSG91_AUTH_KEY = 'test-msg91-key';
    process.env.MSG91_TEMPLATE_ID = 'test-msg91-template';
    let capturedOtp = '';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://control.msg91.com/api/v5/otp')) {
        const parsed = JSON.parse(String(init?.body || '{}')) as { otp?: string };
        capturedOtp = String(parsed.otp || '');
        return new Response(JSON.stringify({ type: 'success' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const otpSend = await reqJson(baseUrl, '/api/auth/otp/send', {
        method: 'POST',
        body: JSON.stringify({ countryCode: '+91', phone: '9876543210' }),
      });
      assert.equal(otpSend.status, 200);
      assert.match(capturedOtp, /^\d{6}$/);

      const otpVerify = await reqJson(baseUrl, '/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          countryCode: '+91',
          phone: '9876543210',
          code: capturedOtp,
          name: 'Kavya',
          age: 23,
          adultConfirmed: true,
        }),
      });
      assert.equal(otpVerify.status, 200);
      assert.equal(otpVerify.data.user.adultVerified, false);
      assert.equal(otpVerify.data.user.verificationStatus, 'NOT_STARTED');

      const otpDiscoverBlocked = await reqJson(baseUrl, '/api/discover', {
        headers: { Authorization: `Bearer ${otpVerify.data.token}` },
      });
      assert.equal(otpDiscoverBlocked.status, 403);
      assert.equal(otpDiscoverBlocked.data.code, 'AGE_VERIFICATION_REQUIRED');
    } finally {
      globalThis.fetch = origFetch;
      delete process.env.MSG91_AUTH_KEY;
      delete process.env.MSG91_TEMPLATE_ID;
    }

    // 3i-c. Test Retry endpoint resets REJECTED/PENDING to NOT_STARTED cleanly
    const retryRes = await reqJson(baseUrl, '/api/age-verification/retry', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: '{}',
    });
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.data.user.verificationStatus, 'NOT_STARTED');
    assert.equal(retryRes.data.user.adultVerified, false);

    // 3j. Webhook Security: reject forged signatures & stale timestamps
    const userObj = testDb.users.find((u) => u.id === userId)!;
    userObj.verificationStatus = 'PENDING';
    userObj.ageVerificationProvider = 'persona';
    userObj.providerVerificationReference = 'inq_live_abc123';

    const validPersonaPayload = JSON.stringify({
      data: {
        id: 'evt_persona_approve_1',
        attributes: {
          status: 'approved',
          'reference-id': userId,
          fields: { birthdate: { value: '2001-05-14' } },
        },
        relationships: {},
      },
    });
    // Actually Persona webhook wraps inquiry inside data.attributes.payload.data or top-level; verify exact shape
    const wrappedPersonaPayload = JSON.stringify({
      data: {
        id: 'evt_persona_approve_1',
        attributes: {
          name: 'inquiry.approved',
          payload: {
            data: {
              id: 'inq_live_abc123',
              attributes: {
                status: 'approved',
                'reference-id': userId,
                fields: { birthdate: { value: '2001-05-14' } },
              },
            },
          },
        },
      },
    });

    // Bad signature rejected (401)
    const badSigRes = await fetch(`${baseUrl}/api/age-verification/webhook/persona`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Persona-Signature': signPersona('wrong_secret', wrappedPersonaPayload),
      },
      body: wrappedPersonaPayload,
    });
    assert.equal(badSigRes.status, 401);

    // Stale timestamp (> 5 min) rejected (401)
    const staleSigRes = await fetch(`${baseUrl}/api/age-verification/webhook/persona`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Persona-Signature': signPersona(
          process.env.PERSONA_WEBHOOK_SECRET!,
          wrappedPersonaPayload,
          Math.floor(Date.now() / 1000) - 600
        ),
      },
      body: wrappedPersonaPayload,
    });
    assert.equal(staleSigRes.status, 401);

    // Underage DOB in valid signed Veriff webhook forces REJECTED & adultVerified=false
    const underageVeriffPayload = JSON.stringify({
      id: 'evt_veriff_underage',
      verification: {
        id: 'ver_minor_check',
        status: 'approved',
        vendorData: userId,
        person: { dateOfBirth: '2012-03-01' },
      },
    });
    const underageRes = await fetch(`${baseUrl}/api/age-verification/webhook/veriff`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-HMAC-SIGNATURE': signVeriff(process.env.VERIFF_SHARED_SECRET!, underageVeriffPayload),
      },
      body: underageVeriffPayload,
    });
    assert.equal(underageRes.status, 200);
    assert.equal(userObj.adultVerified, false);
    assert.equal(userObj.verificationStatus, 'REJECTED');

    // Valid signed Persona approval verifies user >= 18 and unlocks adult endpoints!
    const validPersonaRes = await fetch(`${baseUrl}/api/age-verification/webhook/persona`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Persona-Signature': signPersona(process.env.PERSONA_WEBHOOK_SECRET!, wrappedPersonaPayload),
      },
      body: wrappedPersonaPayload,
    });
    assert.equal(validPersonaRes.status, 200);
    assert.equal(userObj.adultVerified, true);
    assert.equal(userObj.verificationStatus, 'VERIFIED');
    assert.equal(userObj.badges.includes('Verified 18+'), true);

    // Replayed identical webhook event is idempotent and does NOT add duplicate event records
    const beforeEvents = testDb.ageVerificationEvents!.length;
    const replayRes = await fetch(`${baseUrl}/api/age-verification/webhook/persona`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Persona-Signature': signPersona(process.env.PERSONA_WEBHOOK_SECRET!, wrappedPersonaPayload),
      },
      body: wrappedPersonaPayload,
    });
    assert.equal(replayRes.status, 200);
    const replayJson = (await replayRes.json()) as any;
    assert.equal(replayJson.duplicate, true);
    assert.equal(testDb.ageVerificationEvents!.length, beforeEvents);

    // Verified user CAN now access adult-only endpoints!
    const discOk = await reqJson(baseUrl, '/api/discover', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(discOk.status, 200);
    assert.ok(Array.isArray(discOk.data.profiles));

    // Sumsub webhook HMAC check unit assertion
    const sumsubPayload = JSON.stringify({
      applicantId: 'app_india_digilocker_1',
      externalUserId: userId,
      correlationId: 'corr_123',
      reviewStatus: 'completed',
      reviewResult: { reviewAnswer: 'GREEN' },
      fixedInfo: { dob: '2000-07-22' },
    });
    const sumsubHeaders = {
      'x-payload-digest': signSumsub(process.env.SUMSUB_WEBHOOK_SECRET!, sumsubPayload),
      'x-payload-digest-alg': 'HMAC_SHA256_HEX',
    };
    const sumsubSigOk = verifyProviderWebhookSignature(
      'sumsub',
      sumsubHeaders,
      Buffer.from(sumsubPayload)
    );
    assert.equal(sumsubSigOk.ok, true);
    const parsedSumsub = parseProviderWebhookPayload('sumsub', JSON.parse(sumsubPayload));
    assert.ok(parsedSumsub);
    assert.equal(parsedSumsub!.status, 'VERIFIED');
    assert.equal(parsedSumsub!.computedAge! >= 18, true);

    assert.ok(persistCalls > 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // 4. Spin up dev/authorized demo server and verify demo accounts STILL cannot bypass age verification!
  const devDb = createCleanTestDb();
  setDatabaseForTesting(devDb, async () => {});
  const devSrv = await createPookieExpressServer({
    enableVite: false,
    demoEnabled: true,
  });
  await new Promise<void>((resolve) => devSrv.server.listen(0, '127.0.0.1', resolve));
  const devPort = (devSrv.server.address() as AddressInfo).port;
  const devBaseUrl = `http://127.0.0.1:${devPort}`;

  try {
    const demoLogin = await reqJson(devBaseUrl, '/api/auth/demo-login', {
      method: 'POST',
      body: JSON.stringify({ account: 'soniya' }),
    });
    assert.equal(demoLogin.status, 200);
    assert.equal(demoLogin.data.user.adultVerified, false);
    assert.equal(demoLogin.data.user.verificationStatus, 'NOT_STARTED');
    assert.equal(demoLogin.data.user.badges.includes('Verified 18+'), false);

    // Demo account CANNOT bypass requireAdultVerified!
    const demoDiscover = await reqJson(devBaseUrl, '/api/discover', {
      headers: { Authorization: `Bearer ${demoLogin.data.token}` },
    });
    assert.equal(demoDiscover.status, 403);
    assert.equal(demoDiscover.data.code, 'AGE_VERIFICATION_REQUIRED');
  } finally {
    await new Promise<void>((resolve) => devSrv.server.close(() => resolve()));
  }

  console.log('ALL_AGE_VERIFICATION_SECURITY_TESTS_PASSED');
}

main().catch((err) => {
  console.error('SECURITY_TEST_FAILED:', err);
  process.exit(1);
});
