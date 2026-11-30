import { Injectable, Logger, ForbiddenException, BadRequestException } from '@nestjs/common';
import { eq, and, isNull } from 'drizzle-orm';
import { DatabaseService } from './database.service.js';
import { platformSettings } from './schema/platform_settings.js';
import { users } from './schema/users.js';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateMobileAppPolicyDto } from '../../modules/admin/dto/update-mobile-app-policy.dto.js';
import {
  type MobileAppPolicy,
  parsePlatformMobileAppPolicy,
  sanitizeVersionCodes,
} from '../../shared/mobile-app-policy.util.js';

const MOBILE_APP_POLICY_KEY = 'mobileAppPolicy';
const MOBILE_APP_RELEASE_KEY = 'mobileAppRelease';
const CACHE_MS = 60 * 1000;

/** The APK the app offers as an in-app update (stored in object storage). */
export type MobileAppRelease = {
  buildNumber: number;
  versionName: string;
  storageKey: string;
  sizeBytes: number;
  sha256: string;
  notes: string;
  uploadedAt: string;
};

/**
 * Settings shared by every organization, owned by super admins. The mobile
 * app build policy lives here: one app binary serves all orgs, so a per-org
 * "working versions" list made no sense.
 */
@Injectable()
export class PlatformSettingsService {
  private readonly logger = new Logger(PlatformSettingsService.name);
  private policyCache: { value: MobileAppPolicy; at: number } | null = null;
  private releaseCache: { value: MobileAppRelease | null; at: number } | null =
    null;

  constructor(private readonly db: DatabaseService) {}

  private async assertSuperAdmin(userId: string) {
    const [user] = await this.db.db.select({ isSuperAdmin: users.isSuperAdmin })
      .from(users).where(and(eq(users.id, userId), isNull(users.deletedAt))).limit(1);
    if (!user?.isSuperAdmin) throw new ForbiddenException('Super Admin privileges required');
  }

  /** Throws unless the user is a platform super admin. */
  async requireSuperAdmin(userId: string): Promise<void> {
    await this.assertSuperAdmin(userId);
  }

  /**
   * `verifiedSuperAdmin`: the caller's guard already checked Super Admin rights for this request
   * (it may come from the Super Admin gate's PIN / OTP session, which the users row does not show).
   */
  async getMobileAppPolicyForSuperAdmin(userId: string, verifiedSuperAdmin = false) {
    if (!verifiedSuperAdmin) await this.assertSuperAdmin(userId);
    return this.getMobileAppPolicy();
  }

  async setMobileAppPolicyForSuperAdmin(
    input: UpdateMobileAppPolicyDto,
    userId: string,
    verifiedSuperAdmin = false,
  ) {
    if (!verifiedSuperAdmin) await this.assertSuperAdmin(userId);
    const dto = plainToInstance(UpdateMobileAppPolicyDto, input);
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length) throw new BadRequestException('Invalid platform mobile app policy');
    return this.setMobileAppPolicy(dto, userId);
  }

  /** Read on every login / health check — cached for a minute. */
  async getMobileAppPolicy(): Promise<MobileAppPolicy> {
    const cached = this.policyCache;
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
    let raw: unknown = null;
    try {
      const [row] = await this.db.db
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, MOBILE_APP_POLICY_KEY))
        .limit(1);
      raw = row?.value ?? null;
    } catch (err: any) {
      // Table missing before migration 0142 — fall back to env defaults.
      this.logger.warn(`mobile app policy read failed: ${err?.message || err}`);
    }
    const value = parsePlatformMobileAppPolicy(raw);
    this.policyCache = { value, at: Date.now() };
    return value;
  }

  private async setMobileAppPolicy(
    input: Partial<{
      allowedVersionCodes: unknown;
      minBuildNumber: unknown;
      playStoreUrl: unknown;
    }>,
    updatedBy: string | null,
  ): Promise<MobileAppPolicy> {
    const prev = await this.getMobileAppPolicy();
    const min = Number(input.minBuildNumber);
    const next = {
      allowedVersionCodes:
        input.allowedVersionCodes !== undefined
          ? sanitizeVersionCodes(input.allowedVersionCodes)
          : prev.allowedVersionCodes,
      minBuildNumber:
        Number.isFinite(min) && min > 0 ? Math.floor(min) : prev.minBuildNumber,
      playStoreUrl:
        typeof input.playStoreUrl === 'string' && input.playStoreUrl.trim()
          ? input.playStoreUrl.trim()
          : prev.playStoreUrl,
    };
    const now = new Date();
    await this.db.db
      .insert(platformSettings)
      .values({
        key: MOBILE_APP_POLICY_KEY,
        value: next,
        updatedBy,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value: next, updatedBy, updatedAt: now },
      });
    this.policyCache = null;
    return this.getMobileAppPolicy();
  }

  /** Latest uploaded APK, or null. Cached for a minute (read on app resume). */
  async getMobileAppRelease(): Promise<MobileAppRelease | null> {
    const cached = this.releaseCache;
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
    let value: MobileAppRelease | null = null;
    try {
      const [row] = await this.db.db
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, MOBILE_APP_RELEASE_KEY))
        .limit(1);
      const raw = (row?.value ?? null) as Partial<MobileAppRelease> | null;
      if (
        raw &&
        Number(raw.buildNumber) > 0 &&
        typeof raw.storageKey === 'string' &&
        raw.storageKey
      ) {
        value = {
          buildNumber: Math.floor(Number(raw.buildNumber)),
          versionName: String(raw.versionName || ''),
          storageKey: raw.storageKey,
          sizeBytes: Number(raw.sizeBytes) || 0,
          sha256: String(raw.sha256 || ''),
          notes: String(raw.notes || ''),
          uploadedAt: String(raw.uploadedAt || ''),
        };
      }
    } catch (err: any) {
      this.logger.warn(`mobile app release read failed: ${err?.message || err}`);
    }
    this.releaseCache = { value, at: Date.now() };
    return value;
  }

  async setMobileAppRelease(
    release: MobileAppRelease,
    updatedBy: string,
  ): Promise<MobileAppRelease> {
    const now = new Date();
    await this.db.db
      .insert(platformSettings)
      .values({
        key: MOBILE_APP_RELEASE_KEY,
        value: release,
        updatedBy,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value: release, updatedBy, updatedAt: now },
      });
    this.releaseCache = null;
    return release;
  }
}
