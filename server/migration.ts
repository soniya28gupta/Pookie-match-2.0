import type { Pool } from 'pg';
import type { AgeVerificationStatus, AgeVerificationWebhookEvent, UserProfile } from '../src/types.js';
import {
  ALLOWED_AGE_PROVIDERS,
  evaluateVerificationExpiry,
  isTrustedAdultVerified,
} from './ageVerification.js';

export const AGE_VERIFICATION_MIGRATION_NAME = '20261219_secure_18_plus_age_verification';

const FORMAL_STATUSES = new Set<AgeVerificationStatus>([
  'NOT_STARTED',
  'PENDING',
  'VERIFIED',
  'REJECTED',
  'EXPIRED',
  'REVIEW_REQUIRED',
]);

export interface MigrationReport {
  alreadyApplied: boolean;
  migratedUsers: number;
  downgradedLegacyVerifiedUsers: number;
  preservedProviderVerifiedUsers: number;
  expiredUsers: number;
}

export function migrateStateObjectForAgeVerification(
  data: Record<string, any>,
  now = Date.now()
): MigrationReport {
  if (!Array.isArray(data.ageVerificationEvents)) {
    data.ageVerificationEvents = [] as AgeVerificationWebhookEvent[];
  }
  if (!Array.isArray(data.schemaMigrations)) {
    data.schemaMigrations = [] as Array<{ name: string; appliedAt: number }>;
  }

  let migratedUsers = 0;
  let downgradedLegacyVerifiedUsers = 0;
  let preservedProviderVerifiedUsers = 0;
  let expiredUsers = 0;

  const users = Array.isArray(data.users) ? (data.users as UserProfile[]) : [];

  for (const user of users) {
    // Check if an existing provider-backed verification has expired
    if (
      user.ageVerificationProvider &&
      ALLOWED_AGE_PROVIDERS.includes(user.ageVerificationProvider) &&
      user.providerVerificationReference &&
      typeof user.verifiedAt === 'number' &&
      user.verifiedAt > 0
    ) {
      if (evaluateVerificationExpiry(user, now)) {
        expiredUsers += 1;
        migratedUsers += 1;
        continue;
      }
      if (isTrustedAdultVerified(user, now)) {
        preservedProviderVerifiedUsers += 1;
        continue;
      }
    }

    // Legacy self-attested records (e.g., adultVerified: true without third-party provider proof)
    const rawStatus = String(user.verificationStatus || '');
    const hadUntrustedVerifiedFlag =
      user.adultVerified === true || rawStatus === 'verified' || rawStatus === 'VERIFIED';

    if (hadUntrustedVerifiedFlag) {
      downgradedLegacyVerifiedUsers += 1;
      user.legacyUnverifiedMigratedAt = user.legacyUnverifiedMigratedAt || now;
    }

    user.adultVerified = false;
    user.verificationStatus =
      FORMAL_STATUSES.has(rawStatus as AgeVerificationStatus) && rawStatus !== 'VERIFIED'
        ? (rawStatus as AgeVerificationStatus)
        : 'NOT_STARTED';
    user.ageVerificationProvider =
      user.ageVerificationProvider && ALLOWED_AGE_PROVIDERS.includes(user.ageVerificationProvider)
        ? user.ageVerificationProvider
        : null;
    user.providerVerificationReference = user.providerVerificationReference || null;
    user.verifiedAt = null;
    user.verificationExpiresAt = null;
    user.verificationUpdatedAt = now;
    user.badges = (Array.isArray(user.badges) ? user.badges : []).filter(
      (b) => b !== 'Verified 18+'
    );
    migratedUsers += 1;
  }

  const alreadyApplied = data.schemaMigrations.some(
    (m: { name?: string }) => m?.name === AGE_VERIFICATION_MIGRATION_NAME
  );
  if (!alreadyApplied) {
    data.schemaMigrations.push({
      name: AGE_VERIFICATION_MIGRATION_NAME,
      appliedAt: now,
    });
  }

  return {
    alreadyApplied,
    migratedUsers,
    downgradedLegacyVerifiedUsers,
    preservedProviderVerifiedUsers,
    expiredUsers,
  };
}

export async function runPostgresAgeVerificationMigration(
  pool: Pool,
  now = Date.now()
): Promise<{ backupId: number | null; report: MigrationReport }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const regCheck = await client.query(
      "SELECT to_regclass('public.pookiematch_state') AS state_tbl"
    );
    if (!regCheck.rows[0]?.state_tbl) {
      throw new Error(
        'Table public.pookiematch_state does not exist in DATABASE_URL. Ensure DATABASE_URL points to pookiematch-db (dpg-dcin4v0m7kps73cvoe40-a) where pookiematch_state is initialized.'
      );
    }

    await client.query(`
      CREATE TABLE IF NOT EXISTS pookiematch_state_backups (
        id SERIAL PRIMARY KEY,
        migration_name TEXT NOT NULL,
        snapshot JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const stateRes = await client.query(
      'SELECT data FROM pookiematch_state WHERE id = 1 FOR UPDATE'
    );
    if (stateRes.rows.length !== 1) {
      throw new Error('PostgreSQL state row missing. Migration aborted.');
    }

    const rawData =
      typeof stateRes.rows[0].data === 'string'
        ? JSON.parse(stateRes.rows[0].data)
        : stateRes.rows[0].data;

    const clonedForCheck = JSON.parse(JSON.stringify(rawData)) as Record<string, any>;
    const alreadyTagged =
      Array.isArray(clonedForCheck.schemaMigrations) &&
      clonedForCheck.schemaMigrations.some(
        (m: { name?: string }) => m?.name === AGE_VERIFICATION_MIGRATION_NAME
      );

    // Always re-verify safety invariants on untrusted records even if previously tagged
    const report = migrateStateObjectForAgeVerification(clonedForCheck, now);
    const needsSave =
      !alreadyTagged ||
      report.downgradedLegacyVerifiedUsers > 0 ||
      report.expiredUsers > 0 ||
      !Array.isArray(rawData.ageVerificationEvents);

    let backupId: number | null = null;
    if (needsSave) {
      const backupRes = await client.query(
        'INSERT INTO pookiematch_state_backups (migration_name, snapshot) VALUES ($1, $2::jsonb) RETURNING id',
        [AGE_VERIFICATION_MIGRATION_NAME, JSON.stringify(rawData)]
      );
      backupId = backupRes.rows[0]?.id ?? null;

      await client.query(
        'UPDATE pookiematch_state SET data = $1::jsonb, updated_at = NOW() WHERE id = 1',
        [JSON.stringify(clonedForCheck)]
      );
    }

    await client.query('COMMIT');
    return { backupId, report };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function rollbackPostgresMigration(
  pool: Pool,
  migrationName = AGE_VERIFICATION_MIGRATION_NAME
): Promise<{ restoredFromBackupId: number }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const backupRes = await client.query(
      'SELECT id, snapshot FROM pookiematch_state_backups WHERE migration_name = $1 ORDER BY id DESC LIMIT 1',
      [migrationName]
    );
    if (backupRes.rows.length !== 1) {
      throw new Error(`No backup found for migration: ${migrationName}`);
    }
    const backupId = Number(backupRes.rows[0].id);
    const snapshot =
      typeof backupRes.rows[0].snapshot === 'string'
        ? JSON.parse(backupRes.rows[0].snapshot)
        : backupRes.rows[0].snapshot;

    await client.query(
      'UPDATE pookiematch_state SET data = $1::jsonb, updated_at = NOW() WHERE id = 1',
      [JSON.stringify(snapshot)]
    );
    await client.query('COMMIT');
    return { restoredFromBackupId: backupId };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
