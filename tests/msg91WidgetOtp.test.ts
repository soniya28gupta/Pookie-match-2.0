import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createSeedUsers } from '../server/demoData.js';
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

async function main() {
  const originalFetch = globalThis.fetch;

  const testAuthKey = 'test_msg91_secret_authkey_only_server';
  const testWidgetId = 'test_widget_id_es31';
  const testTokenAuth = 'test_token_auth_public_widget';

  process.env.MSG91_AUTH_KEY = testAuthKey;
  process.env.MSG91_WIDGET_ID = testWidgetId;
  process.env.MSG91_TOKEN_AUTH = testTokenAuth;
  process.env.OTP_HMAC_SECRET = 'test_otp_hmac_secret_value_for_tests_only';

  const testDb = createCleanTestDb();
  let persistCount = 0;
  setDatabaseForTesting(testDb, async () => {
    persistCount += 1;
  });

  const { server } = await createPookieExpressServer({
    enableVite: false,
    demoEnabled: false,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. /api/auth/providers exposes widget public config WITHOUT leaking MSG91_AUTH_KEY
    const providers = await reqJson(baseUrl, '/api/auth/providers');
    assert.equal(providers.status, 200);
    assert.equal(providers.data.otpConfigured, true);
    assert.equal(providers.data.otpProvider, 'msg91_widget');
    assert.equal(providers.data.msg91Widget?.widgetName, 'SecureOTPWidgetES31');
    assert.equal(providers.data.msg91Widget?.widgetId, testWidgetId);
    assert.equal(providers.data.msg91Widget?.tokenAuth, testTokenAuth);
    assert.equal(JSON.stringify(providers.data).includes(testAuthKey), false);

    // 2. Empty / missing accessToken must fail 400
    const missingToken = await reqJson(baseUrl, '/api/auth/otp/widget-verify', {
      method: 'POST',
      body: JSON.stringify({ accessToken: '' }),
    });
    assert.equal(missingToken.status, 400);

    // Intercept outbound fetch ONLY for control.msg91.com while letting localhost pass through
    let lastVerifyBody: any = null;
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      if (url === 'https://control.msg91.com/api/v5/widget/verifyAccessToken') {
        lastVerifyBody = JSON.parse(String(init?.body || '{}'));
        const tok = String(lastVerifyBody['access-token'] || '');
        if (tok === 'hdr.invalidpayload.sigbad') {
          return new Response(
            JSON.stringify({ message: 'invalid access-token', type: 'error', code: 701 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (tok === 'hdr.validpayload.sigone123' || tok === 'hdr.validpayload.sigtwo123') {
          return new Response(
            JSON.stringify({ message: '919876543210', type: 'success' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ message: 'error', type: 'error' }), { status: 200 });
      }
      if (url === 'https://control.msg91.com/api/v5/widget/sendOtp') {
        const body = JSON.parse(String(init?.body || '{}'));
        if (String(body.identifier || '').endsWith('9876543219')) {
          return new Response(
            JSON.stringify({ type: 'error', message: 'Web requests are not allowed for this widget.' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({ type: 'success', message: 'req_test_12345', reqId: 'req_test_12345' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://control.msg91.com/api/v5/widget/sendOtpMobile') {
        return new Response(
          JSON.stringify({ type: 'success', message: 'req_mobile_fallback_99' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://control.msg91.com/api/v5/widget/verifyOtp') {
        const body = JSON.parse(String(init?.body || '{}'));
        if (body.otp === '999999') {
          return new Response(
            JSON.stringify({ type: 'error', message: 'Invalid OTP' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({ type: 'success', message: 'hdr.validpayload.sigtwo123' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    // 3. Invalid MSG91 widget access token rejected (even when MSG91 returns HTTP 200 + type=error)
    const invalidVerify = await reqJson(baseUrl, '/api/auth/otp/widget-verify', {
      method: 'POST',
      body: JSON.stringify({
        accessToken: 'hdr.invalidpayload.sigbad',
        countryCode: '+91',
        phone: '9876543210',
        adultConfirmed: true,
      }),
    });
    assert.equal(invalidVerify.status, 401);
    assert.equal(lastVerifyBody?.authkey, testAuthKey);

    // 4. Mismatched phone rejected even with valid MSG91 token
    const mismatchVerify = await reqJson(baseUrl, '/api/auth/otp/widget-verify', {
      method: 'POST',
      body: JSON.stringify({
        accessToken: 'hdr.validpayload.sigone123',
        countryCode: '+91',
        phone: '9111111111',
        adultConfirmed: true,
      }),
    });
    assert.equal(mismatchVerify.status, 401);

    // 5. New mobile user without 18+ consent rejected (403 requiresAdultConsent) & NOT saved
    const beforeUsersCount = testDb.users.length;
    const noConsentVerify = await reqJson(baseUrl, '/api/auth/otp/widget-verify', {
      method: 'POST',
      body: JSON.stringify({
        accessToken: 'hdr.validpayload.sigone123',
        countryCode: '+91',
        phone: '9876543210',
        adultConfirmed: false,
      }),
    });
    assert.equal(noConsentVerify.status, 403);
    assert.equal(noConsentVerify.data.requiresAdultConsent, true);
    assert.equal(testDb.users.length, beforeUsersCount);

    // 6. Valid widget verification + 18+ consent creates verified phone user & session
    const validCreate = await reqJson(baseUrl, '/api/auth/otp/widget-verify', {
      method: 'POST',
      body: JSON.stringify({
        accessToken: 'hdr.validpayload.sigone123',
        countryCode: '+91',
        phone: '9876543210',
        name: 'Aarav',
        city: 'Jaipur',
        age: 23,
        adultConfirmed: true,
      }),
    });
    assert.equal(validCreate.status, 200);
    assert.ok(validCreate.data.token);
    assert.equal(validCreate.data.user.phone, '+919876543210');
    assert.equal(validCreate.data.user.name, 'Aarav');
    assert.equal(testDb.users.length, beforeUsersCount + 1);
    assert.ok(persistCount >= 1);

    // 7. Replay protection: reusing the same MSG91 access token MUST be rejected
    const replayAttempt = await reqJson(baseUrl, '/api/auth/otp/widget-verify', {
      method: 'POST',
      body: JSON.stringify({
        accessToken: 'hdr.validpayload.sigone123',
        countryCode: '+91',
        phone: '9876543210',
        adultConfirmed: true,
      }),
    });
    assert.equal(replayAttempt.status, 401);

    // 8. Resend cooldown + invalid OTP + login into existing user without duplicate row
    const send1 = await reqJson(baseUrl, '/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ countryCode: '+91', phone: '9876543210' }),
    });
    assert.equal(send1.status, 200);
    assert.equal(send1.data.mode, 'msg91_widget');
    assert.equal(send1.data.reqId, undefined); // server keeps reqId private

    const sendCooldown = await reqJson(baseUrl, '/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ countryCode: '+91', phone: '9876543210' }),
    });
    assert.equal(sendCooldown.status, 429);

    const badOtp = await reqJson(baseUrl, '/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ countryCode: '+91', phone: '9876543210', code: '999999' }),
    });
    assert.equal(badOtp.status, 401);

    const goodOtpLogin = await reqJson(baseUrl, '/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ countryCode: '+91', phone: '9876543210', code: '123456' }),
    });
    assert.equal(goodOtpLogin.status, 200);
    assert.equal(goodOtpLogin.data.user.id, validCreate.data.user.id);
    assert.equal(testDb.users.length, beforeUsersCount + 1); // no duplicate account

    // 9. When MSG91 sendOtp rejects web requests, server automatically falls back to sendOtpMobile
    const mobileFallbackSend = await reqJson(baseUrl, '/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ countryCode: '+91', phone: '9876543219' }),
    });
    assert.equal(mobileFallbackSend.status, 200);
    assert.equal(mobileFallbackSend.data.mode, 'msg91_widget');

    // 10. Web Google OAuth bridge opens full Google Account Chooser (prompt=select_account)
    process.env.GOOGLE_WEB_CLIENT_ID = 'test-web-client.apps.googleusercontent.com';
    process.env.GOOGLE_WEB_CLIENT_SECRET = 'test-web-secret';
    const googleStartRes = await fetch(
      `${baseUrl}/api/auth/google/start?platform=web&returnTo=${encodeURIComponent('https://pookie-match-2-0.onrender.com')}`,
      { redirect: 'manual' }
    );
    assert.equal(googleStartRes.status, 302);
    const redirectLoc = googleStartRes.headers.get('location') || '';
    assert.ok(redirectLoc.startsWith('https://accounts.google.com/o/oauth2/v2/auth?'));
    assert.ok(redirectLoc.includes('prompt=select_account'));

    console.log('ALL_MSG91_WIDGET_OTP_TESTS_PASSED');
  } finally {
    globalThis.fetch = originalFetch;
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
