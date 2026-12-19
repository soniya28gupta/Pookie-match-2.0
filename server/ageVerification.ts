import crypto from 'crypto';
import type {
  AgeVerificationProviderId,
  AgeVerificationStatus,
  AgeVerificationWebhookEvent,
  UserProfile,
} from '../src/types.js';

export const ALLOWED_AGE_PROVIDERS: readonly AgeVerificationProviderId[] = [
  'persona',
  'veriff',
  'sumsub',
];

export const DEFAULT_VERIFICATION_TTL_MS = 365 * 86400_000; // 12 months

export interface AgeVerificationProviderSummary {
  configured: boolean;
  activeProvider: AgeVerificationProviderId | null;
  availableProviders: Array<{
    id: AgeVerificationProviderId;
    label: string;
    configured: boolean;
    supportsIndia: boolean;
  }>;
  missingEnv: string[];
}

export class ProviderConfigError extends Error {
  missingConfig: string[];
  constructor(message: string, missingConfig: string[]) {
    super(message);
    this.name = 'ProviderConfigError';
    this.missingConfig = missingConfig;
  }
}

export function assertHttpsUrl(rawUrl: string, name: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid URL for ${name}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`${name} must use HTTPS.`);
  }
  return trimmed;
}

export function computeAgeFromBirthdate(birthdate?: string | null, now = Date.now()): number | null {
  if (!birthdate || typeof birthdate !== 'string') return null;
  const m = birthdate.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const today = new Date(now);
  let age = today.getUTCFullYear() - year;
  const curMonth = today.getUTCMonth();
  const curDay = today.getUTCDate();
  if (curMonth < month || (curMonth === month && curDay < day)) {
    age -= 1;
  }
  return Number.isFinite(age) && age >= 0 && age <= 130 ? age : null;
}

export function isTrustedAdultVerified(
  user: Pick<
    UserProfile,
    | 'adultVerified'
    | 'verificationStatus'
    | 'ageVerificationProvider'
    | 'providerVerificationReference'
    | 'verifiedAt'
    | 'verificationExpiresAt'
    | 'age'
  > | null | undefined,
  now = Date.now()
): boolean {
  if (!user) return false;
  if (user.adultVerified !== true) return false;
  if (user.verificationStatus !== 'VERIFIED') return false;
  if (
    !user.ageVerificationProvider ||
    !ALLOWED_AGE_PROVIDERS.includes(user.ageVerificationProvider)
  ) {
    return false;
  }
  if (
    typeof user.providerVerificationReference !== 'string' ||
    user.providerVerificationReference.trim().length < 4
  ) {
    return false;
  }
  if (typeof user.verifiedAt !== 'number' || user.verifiedAt <= 0) return false;
  if (typeof user.verificationExpiresAt === 'number' && now > user.verificationExpiresAt) {
    return false;
  }
  if (typeof user.age !== 'number' || user.age < 18) return false;
  return true;
}

export function evaluateVerificationExpiry(user: UserProfile, now = Date.now()): boolean {
  if (
    user.verificationStatus === 'VERIFIED' &&
    typeof user.verificationExpiresAt === 'number' &&
    now > user.verificationExpiresAt
  ) {
    user.verificationStatus = 'EXPIRED';
    user.adultVerified = false;
    user.verificationUpdatedAt = now;
    user.badges = (user.badges || []).filter((b) => b !== 'Verified 18+');
    return true;
  }
  return false;
}

export function getAgeVerificationProviderConfig(): AgeVerificationProviderSummary {
  const personaReady = Boolean(
    process.env.PERSONA_API_KEY?.trim() &&
      process.env.PERSONA_TEMPLATE_ID?.trim() &&
      process.env.PERSONA_WEBHOOK_SECRET?.trim()
  );
  const veriffReady = Boolean(
    process.env.VERIFF_API_KEY?.trim() && process.env.VERIFF_SHARED_SECRET?.trim()
  );
  const sumsubReady = Boolean(
    process.env.SUMSUB_APP_TOKEN?.trim() &&
      process.env.SUMSUB_SECRET_KEY?.trim() &&
      process.env.SUMSUB_LEVEL_NAME?.trim() &&
      process.env.SUMSUB_WEBHOOK_SECRET?.trim()
  );

  const requested = (process.env.AGE_VERIFICATION_PROVIDER || '').trim().toLowerCase();
  const readyMap: Record<AgeVerificationProviderId, boolean> = {
    persona: personaReady,
    veriff: veriffReady,
    sumsub: sumsubReady,
  };

  let activeProvider: AgeVerificationProviderId | null = null;
  if (
    (requested === 'persona' || requested === 'veriff' || requested === 'sumsub') &&
    readyMap[requested]
  ) {
    activeProvider = requested;
  } else if (personaReady) {
    activeProvider = 'persona';
  } else if (veriffReady) {
    activeProvider = 'veriff';
  } else if (sumsubReady) {
    activeProvider = 'sumsub';
  }

  const missingEnv: string[] = [];
  if (!activeProvider) {
    missingEnv.push(
      'Set Persona (PERSONA_API_KEY, PERSONA_TEMPLATE_ID, PERSONA_WEBHOOK_SECRET), or Veriff (VERIFF_API_KEY, VERIFF_SHARED_SECRET), or Sumsub (SUMSUB_APP_TOKEN, SUMSUB_SECRET_KEY, SUMSUB_LEVEL_NAME, SUMSUB_WEBHOOK_SECRET)'
    );
  }

  return {
    configured: Boolean(activeProvider),
    activeProvider,
    availableProviders: [
      {
        id: 'sumsub',
        label: 'Sumsub ID & India DigiLocker KYC',
        configured: sumsubReady,
        supportsIndia: true,
      },
      {
        id: 'persona',
        label: 'Persona Government ID & Age Check',
        configured: personaReady,
        supportsIndia: true,
      },
      {
        id: 'veriff',
        label: 'Veriff Live Identity & Age Verification',
        configured: veriffReady,
        supportsIndia: true,
      },
    ],
    missingEnv,
  };
}

export async function createProviderVerificationSession(
  user: UserProfile,
  opts: { preferredProvider?: AgeVerificationProviderId; redirectUrl?: string }
): Promise<{
  provider: AgeVerificationProviderId;
  referenceId: string;
  verificationUrl: string;
  expiresAt: number | null;
}> {
  const cfg = getAgeVerificationProviderConfig();
  if (!cfg.configured || !cfg.activeProvider) {
    throw new ProviderConfigError(
      'Age verification provider credentials are not configured on the server.',
      cfg.missingEnv
    );
  }

  const chosen =
    opts.preferredProvider &&
    cfg.availableProviders.some((p) => p.id === opts.preferredProvider && p.configured)
      ? opts.preferredProvider
      : cfg.activeProvider;

  if (chosen === 'persona') {
    const baseUrl = assertHttpsUrl(
      process.env.PERSONA_BASE_URL || 'https://withpersona.com',
      'PERSONA_BASE_URL'
    );
    const apiKey = process.env.PERSONA_API_KEY!.trim();
    const templateId = process.env.PERSONA_TEMPLATE_ID!.trim();

    const resp = await fetch(`${baseUrl}/api/v1/inquiries`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Persona-Version': '2023-01-05',
      },
      body: JSON.stringify({
        data: {
          attributes: {
            'inquiry-template-id': templateId,
            'reference-id': user.id,
            'redirect-uri': opts.redirectUrl || undefined,
          },
        },
      }),
    });
    if (!resp.ok) {
      throw new Error(`Persona session creation failed (${resp.status}).`);
    }
    const body = (await resp.json()) as {
      data?: { id?: string; attributes?: { 'session-token'?: string } };
      meta?: { 'session-token'?: string };
    };
    const inquiryId = body?.data?.id;
    const sessionToken =
      body?.meta?.['session-token'] || body?.data?.attributes?.['session-token'] || '';
    if (!inquiryId) throw new Error('Persona did not return an inquiry reference.');

    const hosted = new URL('https://withpersona.com/verify');
    hosted.searchParams.set('inquiry-id', inquiryId);
    if (sessionToken) hosted.searchParams.set('session-token', sessionToken);
    if (opts.redirectUrl) hosted.searchParams.set('redirect-uri', opts.redirectUrl);

    return {
      provider: 'persona',
      referenceId: inquiryId,
      verificationUrl: hosted.toString(),
      expiresAt: Date.now() + 24 * 3600_000,
    };
  }

  if (chosen === 'veriff') {
    const baseUrl = assertHttpsUrl(
      process.env.VERIFF_BASE_URL || 'https://stationapi.veriff.com',
      'VERIFF_BASE_URL'
    );
    const apiKey = process.env.VERIFF_API_KEY!.trim();
    const resp = await fetch(`${baseUrl}/v1/sessions`, {
      method: 'POST',
      headers: {
        'X-AUTH-CLIENT': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        verification: {
          callback: opts.redirectUrl || undefined,
          vendorData: user.id,
          person: { firstName: user.name.slice(0, 40) },
          timestamp: new Date().toISOString(),
        },
      }),
    });
    if (!resp.ok) {
      throw new Error(`Veriff session creation failed (${resp.status}).`);
    }
    const body = (await resp.json()) as {
      verification?: { id?: string; url?: string };
    };
    if (!body?.verification?.id || !body?.verification?.url) {
      throw new Error('Veriff did not return a verification session URL.');
    }
    return {
      provider: 'veriff',
      referenceId: body.verification.id,
      verificationUrl: assertHttpsUrl(body.verification.url, 'Veriff verification URL'),
      expiresAt: Date.now() + 24 * 3600_000,
    };
  }

  // Sumsub (supports Indian Aadhaar/DigiLocker eKYC, PAN, and Passport externally)
  const baseUrl = assertHttpsUrl(
    process.env.SUMSUB_BASE_URL || 'https://api.sumsub.com',
    'SUMSUB_BASE_URL'
  );
  const appToken = process.env.SUMSUB_APP_TOKEN!.trim();
  const secretKey = process.env.SUMSUB_SECRET_KEY!.trim();
  const levelName = process.env.SUMSUB_LEVEL_NAME!.trim();
  const reqPath = `/resources/accessTokens/sdk`;
  const payloadObj = {
    userId: user.id,
    levelName,
    ttlInSecs: 1800,
  };
  const payloadStr = JSON.stringify(payloadObj);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto
    .createHmac('sha256', secretKey)
    .update(`${ts}POST${reqPath}${payloadStr}`)
    .digest('hex');

  const resp = await fetch(`${baseUrl}${reqPath}`, {
    method: 'POST',
    headers: {
      'X-App-Token': appToken,
      'X-App-Access-Ts': ts,
      'X-App-Access-Sig': sig,
      'Content-Type': 'application/json',
    },
    body: payloadStr,
  });
  if (!resp.ok) {
    throw new Error(`Sumsub verification token request failed (${resp.status}).`);
  }
  const body = (await resp.json()) as { token?: string; userId?: string };
  if (!body?.token) {
    throw new Error('Sumsub did not return an SDK access token.');
  }

  // Sumsub WebSDK permalink path with external reference tracked safely
  const referenceId = `sumsub-${user.id}-${ts}`;
  const sdkUrl = new URL('https://cockpit.sumsub.com/idensic/l/#/uni_link');
  sdkUrl.searchParams.set('accessToken', body.token);
  if (opts.redirectUrl) sdkUrl.searchParams.set('redirectUrl', opts.redirectUrl);

  return {
    provider: 'sumsub',
    referenceId,
    verificationUrl: sdkUrl.toString(),
    expiresAt: Date.now() + 1800_000,
  };
}

export async function refreshProviderVerificationStatus(user: UserProfile): Promise<{
  eventKey: string;
  provider: AgeVerificationProviderId;
  referenceId: string;
  status: AgeVerificationStatus;
  computedAge?: number | null;
  rejectionReason?: string | null;
} | null> {
  const provider = user.ageVerificationProvider;
  const referenceId = user.providerVerificationReference;
  if (!provider || !referenceId) return null;

  if (provider === 'persona' && process.env.PERSONA_API_KEY?.trim()) {
    const baseUrl = assertHttpsUrl(
      process.env.PERSONA_BASE_URL || 'https://withpersona.com',
      'PERSONA_BASE_URL'
    );
    const resp = await fetch(
      `${baseUrl}/api/v1/inquiries/${encodeURIComponent(referenceId)}`,
      {
        headers: {
          Authorization: `Bearer ${process.env.PERSONA_API_KEY.trim()}`,
          'Persona-Version': '2023-01-05',
        },
      }
    );
    if (!resp.ok) return null;
    const body = (await resp.json()) as {
      data?: {
        id?: string;
        attributes?: {
          status?: string;
          birthdate?: string;
          fields?: { birthdate?: { value?: string } };
        };
      };
    };
    const rawStatus = String(body?.data?.attributes?.status || '').toLowerCase();
    const dob =
      body?.data?.attributes?.fields?.birthdate?.value || body?.data?.attributes?.birthdate || null;
    const computedAge = computeAgeFromBirthdate(dob);

    let mapped: AgeVerificationStatus = 'PENDING';
    let rejectionReason: string | null = null;
    if (rawStatus === 'approved' || rawStatus === 'completed') {
      if (computedAge !== null && computedAge < 18) {
        mapped = 'REJECTED';
        rejectionReason = 'Verified date of birth is under 18.';
      } else {
        mapped = 'VERIFIED';
      }
    } else if (rawStatus === 'declined' || rawStatus === 'failed') {
      mapped = 'REJECTED';
      rejectionReason = 'Identity or age verification was declined by provider.';
    } else if (rawStatus === 'needs_review') {
      mapped = 'REVIEW_REQUIRED';
    } else if (rawStatus === 'expired') {
      mapped = 'EXPIRED';
    }
    return {
      eventKey: `poll:persona:${referenceId}:${mapped}:${Date.now()}`,
      provider: 'persona',
      referenceId,
      status: mapped,
      computedAge,
      rejectionReason,
    };
  }

  if (provider === 'veriff' && process.env.VERIFF_API_KEY?.trim() && process.env.VERIFF_SHARED_SECRET?.trim()) {
    const baseUrl = assertHttpsUrl(
      process.env.VERIFF_BASE_URL || 'https://stationapi.veriff.com',
      'VERIFF_BASE_URL'
    );
    const sig = crypto
      .createHmac('sha256', process.env.VERIFF_SHARED_SECRET.trim())
      .update(referenceId)
      .digest('hex');
    const resp = await fetch(
      `${baseUrl}/v1/sessions/${encodeURIComponent(referenceId)}/decision`,
      {
        headers: {
          'X-AUTH-CLIENT': process.env.VERIFF_API_KEY.trim(),
          'X-HMAC-SIGNATURE': sig,
        },
      }
    );
    if (!resp.ok) return null;
    const body = (await resp.json()) as {
      verification?: {
        status?: string;
        reason?: string;
        person?: { dateOfBirth?: string };
      };
    };
    const rawStatus = String(body?.verification?.status || '').toLowerCase();
    const computedAge = computeAgeFromBirthdate(body?.verification?.person?.dateOfBirth || null);
    let mapped: AgeVerificationStatus = 'PENDING';
    let rejectionReason: string | null = null;
    if (rawStatus === 'approved') {
      if (computedAge !== null && computedAge < 18) {
        mapped = 'REJECTED';
        rejectionReason = 'Verified date of birth is under 18.';
      } else {
        mapped = 'VERIFIED';
      }
    } else if (rawStatus === 'declined') {
      mapped = 'REJECTED';
      rejectionReason = body?.verification?.reason || 'Verification declined.';
    } else if (rawStatus === 'resubmission_requested' || rawStatus === 'review') {
      mapped = 'REVIEW_REQUIRED';
    } else if (rawStatus === 'expired' || rawStatus === 'abandoned') {
      mapped = 'EXPIRED';
    }
    return {
      eventKey: `poll:veriff:${referenceId}:${mapped}:${Date.now()}`,
      provider: 'veriff',
      referenceId,
      status: mapped,
      computedAge,
      rejectionReason,
    };
  }

  return null;
}

function timingSafeHexEqual(expectedHex: string, receivedHex: string): boolean {
  const cleanExp = expectedHex.trim().toLowerCase();
  const cleanRec = receivedHex.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(cleanExp) || cleanExp.length !== cleanRec.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(cleanExp, 'hex'), Buffer.from(cleanRec, 'hex'));
}

export function verifyProviderWebhookSignature(
  provider: AgeVerificationProviderId,
  headers: Record<string, string | string[] | undefined>,
  rawBody: Buffer,
  nowSec = Math.floor(Date.now() / 1000)
): { ok: boolean; error?: string } {
  const getHeader = (name: string): string => {
    const val = headers[name.toLowerCase()] ?? headers[name];
    if (Array.isArray(val)) return String(val[0] || '');
    return String(val || '');
  };

  if (provider === 'persona') {
    const secret = process.env.PERSONA_WEBHOOK_SECRET?.trim();
    if (!secret) return { ok: false, error: 'PERSONA_WEBHOOK_SECRET is not configured.' };
    const sigHeader = getHeader('persona-signature');
    if (!sigHeader) return { ok: false, error: 'Missing Persona-Signature header.' };
    // Format: t=1600000000,v1=hex[,v1=hex]
    let timestamp = '';
    const v1Sigs: string[] = [];
    for (const part of sigHeader.split(',')) {
      const [k, v] = part.trim().split('=');
      if (k === 't' && v) timestamp = v;
      if (k === 'v1' && v) v1Sigs.push(v);
    }
    const tsNum = Number(timestamp);
    if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > 300) {
      return { ok: false, error: 'Stale or invalid Persona webhook timestamp.' };
    }
    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${timestamp}.`)
      .update(rawBody)
      .digest('hex');
    const matched = v1Sigs.some((sig) => timingSafeHexEqual(expected, sig));
    return matched ? { ok: true } : { ok: false, error: 'Invalid Persona webhook signature.' };
  }

  if (provider === 'veriff') {
    const secret = process.env.VERIFF_SHARED_SECRET?.trim();
    if (!secret) return { ok: false, error: 'VERIFF_SHARED_SECRET is not configured.' };
    const sig = getHeader('x-hmac-signature');
    if (!sig) return { ok: false, error: 'Missing X-HMAC-SIGNATURE header.' };
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    return timingSafeHexEqual(expected, sig)
      ? { ok: true }
      : { ok: false, error: 'Invalid Veriff HMAC signature.' };
  }

  if (provider === 'sumsub') {
    const secret = process.env.SUMSUB_WEBHOOK_SECRET?.trim();
    if (!secret) return { ok: false, error: 'SUMSUB_WEBHOOK_SECRET is not configured.' };
    const digest = getHeader('x-payload-digest');
    if (!digest) return { ok: false, error: 'Missing X-Payload-Digest header.' };
    const algHeader = getHeader('x-payload-digest-alg').toUpperCase();
    const alg = algHeader.includes('SHA1') ? 'sha1' : algHeader.includes('SHA512') ? 'sha512' : 'sha256';
    const expected = crypto.createHmac(alg, secret).update(rawBody).digest('hex');
    return timingSafeHexEqual(expected, digest)
      ? { ok: true }
      : { ok: false, error: 'Invalid Sumsub webhook digest.' };
  }

  return { ok: false, error: 'Unsupported age verification provider.' };
}

export interface ParsedWebhookDecision {
  eventKey: string;
  provider: AgeVerificationProviderId;
  referenceId: string;
  userId?: string;
  status: AgeVerificationStatus;
  computedAge: number | null;
  rejectionReason: string | null;
  expiresAt?: number | null;
}

export function parseProviderWebhookPayload(
  provider: AgeVerificationProviderId,
  payload: any
): ParsedWebhookDecision | null {
  if (!payload || typeof payload !== 'object') return null;

  if (provider === 'persona') {
    const eventId = String(payload?.data?.id || '');
    const inquiry = payload?.data?.attributes?.payload?.data || payload?.data;
    const referenceId = String(inquiry?.id || payload?.inquiryId || '');
    const attrs = inquiry?.attributes || {};
    const userId = typeof attrs['reference-id'] === 'string' ? attrs['reference-id'] : undefined;
    const rawStatus = String(attrs.status || payload?.data?.attributes?.name || '').toLowerCase();
    const birthdate = attrs?.fields?.birthdate?.value || attrs?.birthdate || null;
    const computedAge = computeAgeFromBirthdate(birthdate);

    if (!referenceId || !eventId) return null;

    let status: AgeVerificationStatus = 'PENDING';
    let rejectionReason: string | null = null;
    if (rawStatus.includes('approved') || rawStatus === 'completed') {
      if (computedAge !== null && computedAge < 18) {
        status = 'REJECTED';
        rejectionReason = 'Verified age is below 18.';
      } else {
        status = 'VERIFIED';
      }
    } else if (rawStatus.includes('declined') || rawStatus.includes('failed')) {
      status = 'REJECTED';
      rejectionReason = 'Age/identity check could not be approved.';
    } else if (rawStatus.includes('review')) {
      status = 'REVIEW_REQUIRED';
    } else if (rawStatus.includes('expired')) {
      status = 'EXPIRED';
    }

    return {
      eventKey: `persona:${eventId}`,
      provider: 'persona',
      referenceId,
      userId,
      status,
      computedAge,
      rejectionReason,
    };
  }

  if (provider === 'veriff') {
    const v = payload?.verification || {};
    const referenceId = String(v.id || '');
    if (!referenceId) return null;
    const userId = typeof v.vendorData === 'string' ? v.vendorData : undefined;
    const rawStatus = String(v.status || payload?.action || '').toLowerCase();
    const birthdate = v?.person?.dateOfBirth || null;
    const computedAge = computeAgeFromBirthdate(birthdate);
    const eventKey = `veriff:${String(payload?.id || referenceId)}:${rawStatus}:${v.decisionTime || ''}`;

    let status: AgeVerificationStatus = 'PENDING';
    let rejectionReason: string | null = null;
    if (rawStatus === 'approved') {
      if (computedAge !== null && computedAge < 18) {
        status = 'REJECTED';
        rejectionReason = 'Verified age is below 18.';
      } else {
        status = 'VERIFIED';
      }
    } else if (rawStatus === 'declined') {
      status = 'REJECTED';
      rejectionReason = typeof v.reason === 'string' ? v.reason : 'Verification declined.';
    } else if (rawStatus === 'resubmission_requested' || rawStatus === 'review') {
      status = 'REVIEW_REQUIRED';
    } else if (rawStatus === 'expired' || rawStatus === 'abandoned') {
      status = 'EXPIRED';
    }

    return {
      eventKey,
      provider: 'veriff',
      referenceId,
      userId,
      status,
      computedAge,
      rejectionReason,
    };
  }

  if (provider === 'sumsub') {
    const referenceId = String(payload?.applicantId || payload?.externalUserId || '');
    const userId = typeof payload?.externalUserId === 'string' ? payload.externalUserId : undefined;
    if (!referenceId && !userId) return null;
    const reviewAnswer = String(payload?.reviewResult?.reviewAnswer || '').toUpperCase();
    const reviewStatus = String(payload?.reviewStatus || '').toLowerCase();
    const computedAge = computeAgeFromBirthdate(payload?.fixedInfo?.dob || payload?.info?.dob || null);
    const eventKey = `sumsub:${String(payload?.correlationId || referenceId)}:${reviewStatus}:${reviewAnswer}:${payload?.createdAtMs || ''}`;

    let status: AgeVerificationStatus = 'PENDING';
    let rejectionReason: string | null = null;
    if (reviewAnswer === 'GREEN') {
      if (computedAge !== null && computedAge < 18) {
        status = 'REJECTED';
        rejectionReason = 'Verified age is below 18.';
      } else {
        status = 'VERIFIED';
      }
    } else if (reviewAnswer === 'RED') {
      status = 'REJECTED';
      rejectionReason =
        payload?.reviewResult?.moderationComment ||
        'Verification rejected by provider.';
    } else if (reviewStatus === 'onhold' || reviewStatus === 'awaitinguser') {
      status = 'REVIEW_REQUIRED';
    }

    return {
      eventKey,
      provider: 'sumsub',
      referenceId,
      userId,
      status,
      computedAge,
      rejectionReason,
    };
  }

  return null;
}

export function applyVerificationDecision(
  users: UserProfile[],
  events: AgeVerificationWebhookEvent[],
  decision: ParsedWebhookDecision,
  now = Date.now()
): { applied: boolean; replayed?: boolean; user?: UserProfile; reason?: string } {
  if (events.some((e) => e.eventKey === decision.eventKey)) {
    return { applied: false, replayed: true, reason: 'Duplicate webhook event ignored.' };
  }

  const user = users.find(
    (u) =>
      (decision.referenceId && u.providerVerificationReference === decision.referenceId) ||
      (decision.userId && u.id === decision.userId)
  );
  if (!user) {
    return { applied: false, reason: 'Matching user verification reference not found.' };
  }

  // Enforce computed age >= 18 regardless of raw provider review status
  let finalStatus = decision.status;
  let rejectionReason = decision.rejectionReason;
  if (finalStatus === 'VERIFIED' && decision.computedAge !== null && decision.computedAge < 18) {
    finalStatus = 'REJECTED';
    rejectionReason = 'Verified age is under 18.';
  }
  if (finalStatus === 'VERIFIED' && user.age < 18) {
    finalStatus = 'REJECTED';
    rejectionReason = 'Account age is under 18.';
  }

  user.ageVerificationProvider = decision.provider;
  if (decision.referenceId) {
    user.providerVerificationReference = decision.referenceId;
  }
  user.verificationUpdatedAt = now;
  user.verificationStatus = finalStatus;

  if (finalStatus === 'VERIFIED') {
    if (decision.computedAge !== null && decision.computedAge >= 18) {
      user.age = decision.computedAge;
    }
    user.adultVerified = true;
    user.verifiedAt = now;
    user.verificationExpiresAt = decision.expiresAt ?? now + DEFAULT_VERIFICATION_TTL_MS;
    user.verificationRejectionReason = null;
    if (!user.badges.includes('Verified 18+')) {
      user.badges = [...user.badges, 'Verified 18+'];
    }
  } else {
    user.adultVerified = false;
    user.verifiedAt = finalStatus === 'EXPIRED' ? user.verifiedAt ?? null : null;
    user.verificationRejectionReason = rejectionReason || null;
    user.badges = (user.badges || []).filter((b) => b !== 'Verified 18+');
  }

  events.unshift({
    id: `avt-${crypto.randomUUID().slice(0, 8)}`,
    eventKey: decision.eventKey,
    provider: decision.provider,
    referenceId: decision.referenceId || user.providerVerificationReference || '',
    userId: user.id,
    status: finalStatus,
    processedAt: now,
  });
  if (events.length > 2000) {
    events.length = 2000;
  }

  return { applied: true, user };
}
