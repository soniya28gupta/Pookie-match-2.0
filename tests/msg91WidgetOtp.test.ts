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
  delete process.env.MSG91_WEB_WIDGET_ID;
  delete process.env.MSG91_WEB_TOKEN_AUTH;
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
    // 1. /api/auth/providers separates Android (SecureOTPWidgetES31) from unconfigured Web widget cleanly
    const providers = await reqJson(baseUrl, '/api/auth/providers');
    assert.equal(providers.status, 200);
    assert.equal(providers.data.otpConfigured, true);
    assert.equal(providers.data.otpProvider, 'msg91_widget');
    assert.equal(providers.data.msg91AndroidWidget?.widgetName, 'SecureOTPWidgetES31');
    assert.equal(providers.data.msg91AndroidWidget?.widgetId, testWidgetId);
    assert.equal(providers.data.msg91AndroidWidget?.tokenAuth, testTokenAuth);
    assert.equal(providers.data.msg91WebConfigured, false);
    assert.equal(providers.data.msg91WebWidget, null);
    assert.equal(JSON.stringify(providers.data).includes(testAuthKey), false);

    // 1b. Web OTP send returns 503 WEB_WIDGET_NOT_CONFIGURED (never silently sends SecureOTPWidgetES31)
    const webNotCfg = await reqJson(baseUrl, '/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ countryCode: '+91', phone: '9876543210', platform: 'web' }),
    });
    assert.equal(webNotCfg.status, 503);
    assert.equal(webNotCfg.data.code, 'WEB_WIDGET_NOT_CONFIGURED');

    // 2. Empty / missing accessToken must fail 400
    const missingToken = await reqJson(baseUrl, '/api/auth/otp/widget-verify', {
      method: 'POST',
      body: JSON.stringify({ accessToken: '' }),
    });
    assert.equal(missingToken.status, 400);

    // Intercept outbound fetch ONLY for control.msg91.com while letting localhost pass through
    let lastVerifyBody: any = null;
    let msg91SendCount = 0;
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
        if (tok === 'hdr.proseplusdata.sig999') {
          return new Response(
            JSON.stringify({ type: 'success', message: 'Token verified successfully', data: { mobile: '919876543210' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        const jwtPayloadTok = Buffer.from(JSON.stringify({ identifier: '919876543210' })).toString('base64url');
        if (tok === `hdr.${jwtPayloadTok}.sigjwt`) {
          return new Response(
            JSON.stringify({ type: 'success', message: 'Access token verified' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (
          tok === 'hdr.validpayload.sigone123' ||
          tok === 'hdr.validpayload.sigtwo123' ||
          tok === 'hdr.webvalid.sigthree123'
        ) {
          return new Response(
            JSON.stringify({ message: '919876543210', type: 'success' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ message: 'error', type: 'error' }), { status: 200 });
      }
      if (url === 'https://control.msg91.com/api/v5/widget/sendOtp') {
        msg91SendCount += 1;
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
        msg91SendCount += 1;
        const body = JSON.parse(String(init?.body || '{}'));
        if (String(body.identifier || '').endsWith('9876500408')) {
          return new Response(
            JSON.stringify({ type: 'error', message: 'IPBlocked', code: '408' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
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

    // 9. Android explicit platform='mobile' uses sendOtpMobile & SecureOTPWidgetES31; Web widget works when configured
    const mobileSend = await reqJson(baseUrl, '/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ countryCode: '+91', phone: '09876543219', platform: 'mobile' }),
    });
    assert.equal(mobileSend.status, 200);
    assert.equal(mobileSend.data.phone, '+919876543219'); // leading zero normalized
    assert.equal(mobileSend.data.widgetSide, 'android');

    // Web widget flow once MSG91_WEB_WIDGET_ID & MSG91_WEB_TOKEN_AUTH are set (prose message + data.mobile)
    process.env.MSG91_WEB_WIDGET_ID = 'test_web_widget_id';
    process.env.MSG91_WEB_TOKEN_AUTH = 'test_web_token_auth';
    const webProviders = await reqJson(baseUrl, '/api/auth/providers');
    assert.equal(webProviders.data.msg91WebConfigured, true);
    assert.equal(webProviders.data.msg91WebWidget?.widgetId, 'test_web_widget_id');
    const webSend = await reqJson(baseUrl, '/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ countryCode: '+91', phone: '9876543218', platform: 'web' }),
    });
    assert.equal(webSend.status, 200);
    assert.equal(webSend.data.widgetSide, 'web');
    const webVerify = await reqJson(baseUrl, '/api/auth/otp/widget-verify', {
      method: 'POST',
      body: JSON.stringify({
        accessToken: 'hdr.proseplusdata.sig999',
        countryCode: '+91',
        phone: '9876543210',
      }),
    });
    assert.equal(webVerify.status, 200);

    // 10. Expired/missing OTP rejected (400) & 5 wrong-attempt brute-force lockout (429)
    const unrequestedVerify = await reqJson(baseUrl, '/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ countryCode: '+91', phone: '9876500111', code: '123456' }),
    });
    assert.equal(unrequestedVerify.status, 400);

    for (let i = 0; i < 5; i++) {
      const attempt = await reqJson(baseUrl, '/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ countryCode: '+91', phone: '9876543218', code: '999999' }),
      });
      assert.equal(attempt.status, 401);
    }
    const lockedAttempt = await reqJson(baseUrl, '/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ countryCode: '+91', phone: '9876543218', code: '123456' }),
    });
    assert.equal(lockedAttempt.status, 429);

    // 11. IPBlocked (code 408) stops immediately without retrying & activates circuit breaker
    const ipBlockedRes = await reqJson(baseUrl, '/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ countryCode: '+91', phone: '9876500408', platform: 'mobile' }),
    });
    assert.equal(ipBlockedRes.status, 429);
    assert.equal(ipBlockedRes.data.code, 'MSG91_IP_BLOCKED');

    const countBeforeCooldown = msg91SendCount;
    const circuitBrokenRes = await reqJson(baseUrl, '/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ countryCode: '+91', phone: '9876500409', platform: 'mobile' }),
    });
    assert.equal(circuitBrokenRes.status, 429);
    assert.equal(circuitBrokenRes.data.code, 'MSG91_IP_BLOCKED');
    assert.equal(msg91SendCount, countBeforeCooldown); // zero outbound retries to MSG91 while blocked

    // 12. Web Google OAuth bridge opens full Google Account Chooser (prompt=select_account)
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
