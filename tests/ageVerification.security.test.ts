import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createSeedUsers } from '../server/demoData.js';
import {
  computeAgeFromBirthdate,
  parseProviderWebhookPayload,
  verifyProviderWebhookSignature,
} from '../server/ageVerification.js';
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

function signSumsub(secret: string, rawBody: string) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

async function main() {
  process.env.PERSONA_WEBHOOK_SECRET = 'whsec_test_persona_secret_key';
  process.env.SUMSUB_WEBHOOK_SECRET = 'whsec_test_sumsub_secret_key';
  process.env.GOOGLE_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';

  assert.equal(computeAgeFromBirthdate('2005-01-01', Date.UTC(2026, 11, 19)), 21);
  assert.equal(computeAgeFromBirthdate('2010-01-01', Date.UTC(2026, 11, 19)), 16);

  const testDb = createCleanTestDb();
  setDatabaseForTesting(testDb, async () => {});

  const { server } = await createPookieExpressServer({
    enableVite: false,
    demoEnabled: false,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Demo login disabled in production mode unless explicitly authorized
    const demoProdBlock = await reqJson(baseUrl, '/api/auth/demo-login', {
      method: 'POST',
      body: JSON.stringify({ account: 'soniya' }),
    });
    assert.equal(demoProdBlock.status, 403);

    // 2. Underage registration (< 18) MUST be rejected
    const underageReg = await reqJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Minor',
        email: 'minor@example.com',
        password: 'password123',
        age: 16,
        adultConfirmed: true,
      }),
    });
    assert.equal(underageReg.status, 403);

    // 3. 18+ Registration signs in directly into app without third-party KYC blocker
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
    assert.equal(reg.data.user.adultVerified, true);
    const token = reg.data.token as string;
    const userId = reg.data.user.id as string;

    // 4. Direct access to /api/discover right after sign in!
    const discOk = await reqJson(baseUrl, '/api/discover', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(discOk.status, 200);
    assert.ok(Array.isArray(discOk.data.profiles));

    // 5. Email login & session refresh preserve 18+ access
    const login = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'ananya@example.com', password: 'password123' }),
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.user.adultVerified, true);

    const refreshed = await reqJson(baseUrl, '/api/auth/refresh', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: '{}',
    });
    assert.equal(refreshed.status, 200);

    // 6. Client still cannot forge verification fields via PATCH /api/profile
    const selfVerifyAttempt = await reqJson(baseUrl, '/api/profile', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ adultVerified: true, verificationStatus: 'VERIFIED' }),
    });
    assert.equal(selfVerifyAttempt.status, 403);

    // 7. Underage user injected in DB is still blocked by requireAdultVerified (403)
    const targetUser = testDb.users.find((u) => u.id === userId)!;
    targetUser.age = 17;
    const minorBlocked = await reqJson(baseUrl, '/api/discover', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(minorBlocked.status, 403);
    targetUser.age = 22;

    // 8. Google Auth linking & conflict protection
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

      const gLink = await reqJson(baseUrl, '/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ idToken: 'valid-mock-id-token', adultConfirmed: true, city: 'Mumbai' }),
      });
      assert.equal(gLink.status, 200);
      assert.equal(gLink.data.user.adultVerified, true);

      // Existing legacy pre-c70d329 adult user (adultVerified: false) is promoted on Google sign-in
      const legacyUser = testDb.users.find((u) => u.id === userId)!;
      legacyUser.adultVerified = false;
      legacyUser.verificationStatus = 'NOT_STARTED';
      const gLegacyLogin = await reqJson(baseUrl, '/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ idToken: 'valid-mock-id-token', adultConfirmed: true, city: 'Mumbai' }),
      });
      assert.equal(gLegacyLogin.status, 200);
      assert.equal(gLegacyLogin.data.user.adultVerified, true);
      const discAfterPromo = await reqJson(baseUrl, '/api/discover', {
        headers: { Authorization: `Bearer ${gLegacyLogin.data.token}` },
      });
      assert.equal(discAfterPromo.status, 200);

      // Different googleSub claiming same email rejected (409)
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
    } finally {
      globalThis.fetch = origFetch;
    }

    // 9. Webhook HMAC checks still work securely when configured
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
    const badSigRes = await fetch(`${baseUrl}/api/age-verification/webhook/persona`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Persona-Signature': signPersona('wrong_secret', wrappedPersonaPayload),
      },
      body: wrappedPersonaPayload,
    });
    assert.equal(badSigRes.status, 401);

    const sumsubPayload = JSON.stringify({
      applicantId: 'app_india_digilocker_1',
      externalUserId: userId,
      correlationId: 'corr_123',
      reviewStatus: 'completed',
      reviewResult: { reviewAnswer: 'GREEN' },
      fixedInfo: { dob: '2000-07-22' },
    });
    const sumsubSigOk = verifyProviderWebhookSignature(
      'sumsub',
      {
        'x-payload-digest': signSumsub(process.env.SUMSUB_WEBHOOK_SECRET!, sumsubPayload),
        'x-payload-digest-alg': 'HMAC_SHA256_HEX',
      },
      Buffer.from(sumsubPayload)
    );
    assert.equal(sumsubSigOk.ok, true);
    assert.equal(parseProviderWebhookPayload('sumsub', JSON.parse(sumsubPayload))?.status, 'VERIFIED');

    console.log('ALL_DIRECT_AUTH_AND_SECURITY_TESTS_PASSED');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

main().catch((err) => {
  console.error('TEST_FAILED:', err);
  process.exit(1);
});
