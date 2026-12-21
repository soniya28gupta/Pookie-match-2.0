# PookieMatch — MSG91 `SecureOTPWidgetES31` OTP Integration Status

Last verified: 2026-12-21

## 1. Architecture Overview

PookieMatch integrates MSG91's **OTP Widget (`SecureOTPWidgetES31`)** across both the Web app and Android Native (`PookieMatchNative`) while preserving Email/Password authentication, Google OAuth, 18+ age-verification checks, existing sessions/cookies, and PostgreSQL state persistence.

```
[Web AuthGate.tsx]                         [PookieMatchNative app/index.tsx]
  Loads official MSG91 SDK:                  Calls MSG91 Widget REST endpoints:
  https://verify.msg91.com/otp-provider.js   https://control.msg91.com/api/v5/widget/
  window.initSendOTP({                         - sendOtp   (widgetId + tokenAuth + identifier)
    widgetId, tokenAuth, exposeMethods: true   - retryOtp  (widgetId + tokenAuth + reqId)
  })                                           - verifyOtp (widgetId + tokenAuth + reqId + otp)
  -> window.sendOtp / retryOtp / verifyOtp   -> Receives JWT `access-token`
  -> Receives JWT `access-token`
                   \                             /
                    v                           v
          POST /api/auth/otp/widget-verify  (PookieMatch Backend)
                                  |
                                  v
   POST https://control.msg91.com/api/v5/widget/verifyAccessToken
   Body: { "authkey": process.env.MSG91_AUTH_KEY, "access-token": "..." }
                                  |
          Verifies body.type === "success", extracts E.164 phone,
          checks phone match + HMAC replay protection + 18+ consent,
          looks up or creates user in PostgreSQL, issues session token.
```

> **Security Boundary:** `MSG91_AUTH_KEY` and `OTP_HMAC_SECRET` remain strictly server-side in `server.ts`. Neither key is ever returned by `/api/auth/providers`, bundled into Vite/Expo builds, or logged.

---

## 2. Files Modified / Added

| File | Purpose |
| --- | --- |
| `server.ts` | Added `getMsg91WidgetConfig()`, `verifyMsg91WidgetAccessToken()` (`POST https://control.msg91.com/api/v5/widget/verifyAccessToken`), HMAC-SHA256 replay protection (`usedWidgetTokenHashes`), `POST /api/auth/otp/widget-verify`, `POST /api/auth/otp/retry`, upgraded `/api/auth/otp/send` & `/api/auth/otp/verify` for `msg91_widget`, updated `GET /api/auth/providers` |
| `src/components/AuthGate.tsx` | Integrated official MSG91 `otp-provider.js` SDK (`window.initSendOTP`, `sendOtp`, `retryOtp`, `verifyOtp`) -> `POST /api/auth/otp/widget-verify` inside existing pink/purple Mobile OTP UI; supports 4-8 digit OTPs and 18+ consent on new signups |
| `PookieMatchNative/app/index.tsx` | Integrated MSG91 Widget REST client flow (`widget/sendOtp`, `widget/retryOtp`, `widget/verifyOtp`) -> `POST /api/auth/otp/widget-verify`; supports 4-8 digit OTPs and resend cooldowns without exposing `MSG91_AUTH_KEY` |
| `.env.example` | Documented `MSG91_WIDGET_ID` and `MSG91_TOKEN_AUTH` variable names |
| `tests/msg91WidgetOtp.test.ts` | Automated test suite for `/api/auth/providers`, `verifyAccessToken` validation, phone mismatch rejection, 18+ new-account enforcement, HMAC replay protection, rate-limit/cooldown, and existing user login without duplication |
| `OTP_INTEGRATION_STATUS.md` | This integration and verification status record |

---

## 3. Environment Variables (Names Only)

### Server (`server.ts` / Render Backend Environment)
* `MSG91_AUTH_KEY` — Server-side only; present in local `.env` and Render (used for `verifyAccessToken`).
* `OTP_HMAC_SECRET` — Server-side only; present in local `.env` and Render (HMAC replay protection & OTP hashing).
* `MSG91_WIDGET_ID` — Android `SecureOTPWidgetES31` (`Mobile Integration = ON`) Widget ID; present in local `.env` and Render.
* `MSG91_TOKEN_AUTH` — Android `SecureOTPWidgetES31` Widget Token Auth; present in local `.env` and Render.
* `MSG91_WEB_WIDGET_ID` — Separate Web-enabled MSG91 Widget ID (`Mobile Integration = OFF`) for browser `otp-provider.js` (**missing in `.env` and Render — required to send Web browser OTPs**).
* `MSG91_WEB_TOKEN_AUTH` — Separate Web Widget Token Auth (**missing in `.env` and Render — required to send Web browser OTPs**).
* `MSG91_TEMPLATE_ID` — **Not required** for MSG91 OTP Widget (`getWidgetProcess` confirmed `processes[MOBILE/SMS].use_default: true`); only used by legacy direct `/api/v5/otp` fallback.

### Frontend Web & Native Build
* `VITE_API_BASE_URL` (`.env.production`) — Already set to production Render HTTPS URL.
* `EXPO_PUBLIC_API_URL` (`PookieMatchNative/.env`) — Already set to production Render HTTPS URL.
* *(No MSG91 secret keys are placed in frontend/Expo env variables; `widgetId` & `tokenAuth` are fetched from `/api/auth/providers`.)*

---

## 4. API Endpoints Summary

* `GET /api/auth/providers` — Reports `otpConfigured`, `otpProvider` (`"msg91_widget"` | `"twilio"` | `"msg91"` | `null`), `otpServerVerifyConfigured`, `otpMissingEnv` (names only), and public `msg91Widget` config (`{ widgetName, scriptUrl, widgetId, tokenAuth }`) only when fully configured.
* `POST /api/auth/otp/widget-verify` — Validates client-submitted MSG91 widget `accessToken` server-side via `POST https://control.msg91.com/api/v5/widget/verifyAccessToken`, checks HMAC replay cache and entered phone match, enforces 18+ consent for new users, and issues a PookieMatch session token.
* `POST /api/auth/otp/send` — Rate-limited OTP initiation (supports `msg91_widget`, `twilio`, and legacy `msg91` without exposing `reqId`).
* `POST /api/auth/otp/retry` — Rate-limited resend enforcing 60s cooldown.
* `POST /api/auth/otp/verify` — Verifies OTP against MSG91 widget (`verifyOtp` -> `verifyAccessToken`) or HMAC direct challenge, enforcing max 5 attempts.

---

## 5. Verification & Test Evidence

* **Live MSG91 `verifyAccessToken` Server Endpoint Probe (`control.msg91.com`):**
  * Executed `POST https://control.msg91.com/api/v5/widget/verifyAccessToken` with `process.env.MSG91_AUTH_KEY` and test invalid token `'invalid.token.test'`.
  * Observed response: `HTTP 200`, `{"message":"invalid access-token","type":"error","code":701}`, confirming server `MSG91_AUTH_KEY` is accepted by MSG91's server-side verification endpoint and invalid tokens are rejected.
* **Automated Test Suites (`exit 0`):**
  * `npx tsx tests/msg91WidgetOtp.test.ts` -> `ALL_MSG91_WIDGET_OTP_TESTS_PASSED` (mocked MSG91 widget gateway responses + real Express HTTP/auth/HMAC/session verification).
  * `npx tsx tests/ageVerification.security.test.ts` -> `ALL_DIRECT_AUTH_AND_SECURITY_TESTS_PASSED`.
  * `npx tsx tests/fullFeatures.integration.test.ts` -> `ALL_FULL_FEATURES_TESTS_PASSED`.
* **TypeScript & Production Builds (`exit 0`):**
  * `npm run lint` (`tsc --noEmit`) — Passed.
  * `npm run build` (`vite build`, 1681 modules) — Passed.
  * `cd PookieMatchNative; npx tsc --noEmit` — Passed.
* **Live Render Check (`https://pookie-match-2-0.onrender.com/api/auth/providers`):**
  * Currently returns `googleConfigured: true`, `otpConfigured: false` because Render has not yet received the updated `server.ts` deploy + `MSG91_AUTH_KEY`, `MSG91_WIDGET_ID`, `MSG91_TOKEN_AUTH`, and `OTP_HMAC_SECRET` env vars.
* **PostgreSQL Check (`DATABASE_URL` in local `.env`):**
  * Connection succeeded (`pg` Pool SSL). Note: local `.env`'s `DATABASE_URL` targets a Postgres instance without the `pookiematch_state` table initialized yet (Supabase `auth`/`storage`/`realtime` schemas present); production Render backend maintains its own Render PostgreSQL database.

---

## 6. Remaining Blockers for Live SMS & Production Cutover

1. **Add `MSG91_WIDGET_ID` and `MSG91_TOKEN_AUTH`:** Copy `widgetId` and `tokenAuth` from MSG91 Dashboard -> OTP -> Widget -> `SecureOTPWidgetES31` into local `.env` (for local live SMS testing) and into **Render Dashboard -> Environment** alongside `MSG91_AUTH_KEY` and `OTP_HMAC_SECRET`.
2. **Deploy Updated Code to Render:** Push updated `server.ts`, `src/components/AuthGate.tsx`, and `PookieMatchNative/` changes to trigger a Render production deploy.
3. **End-to-End Real SMS Test:** Pending `MSG91_WIDGET_ID`, `MSG91_TOKEN_AUTH`, and a real mobile phone number so an actual SMS OTP can be received and redeemed through `SecureOTPWidgetES31` -> `/api/auth/otp/widget-verify`.
