import { BadRequestException, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { patchMembershipSettings } from '../../shared/utils/membership-settings.util.js';
import {
  isTaskEngineLanguage,
  type TaskEngineLanguage,
} from '../../core/database/schema/task_engine.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { APP_LANGUAGE_LIST } from '../../shared/i18n/app-languages.js';

const TTL_MS = 60_000;
/**
 * organization_memberships.settings key (per org; older rows fall back to the
 * same users.profile key) — the person's own choice; absent = the org default.
 */
const PROFILE_KEY = 'taskEngineLanguage';

/** The person's choice in this org: membership first, then the old profile key. */
function pickChoice(
  settings: unknown,
  profile: unknown,
): TaskEngineLanguage | null {
  const perOrg = (settings as Record<string, unknown> | null)?.[PROFILE_KEY];
  if (isTaskEngineLanguage(perOrg)) return perOrg;
  const legacy = (profile as Record<string, unknown> | null)?.[PROFILE_KEY];
  return isTaskEngineLanguage(legacy) ? legacy : null;
}

/**
 * Who reads Task Engine text in which language: the person's own choice,
 * else the org default (Rules setup), else English. Cached for a minute.
 */
@Injectable()
export class TaskEngineLanguageService {
  private readonly orgCache = new Map<
    string,
    { at: number; lang: TaskEngineLanguage }
  >();
  private readonly userCache = new Map<
    string,
    { at: number; lang: TaskEngineLanguage | null }
  >();

  constructor(
    private readonly dbService: DatabaseService,
    private readonly settings: TaskEngineSettingsService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  async orgDefault(orgId: string): Promise<TaskEngineLanguage> {
    const hit = this.orgCache.get(orgId);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.lang;
    const lang = (await this.settings.get(orgId)).language;
    this.orgCache.set(orgId, { at: Date.now(), lang });
    return lang;
  }

  /** The person's own choice in this org, or null when they follow the org default. */
  async userChoice(
    orgId: string,
    userId: string,
  ): Promise<TaskEngineLanguage | null> {
    const key = `${orgId}:${userId}`;
    const hit = this.userCache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.lang;
    const [row] = await this.db
      .select({
        profile: users.profile,
        settings: organizationMemberships.settings,
      })
      .from(users)
      .leftJoin(
        organizationMemberships,
        and(
          eq(organizationMemberships.userId, users.id),
          eq(organizationMemberships.organizationId, orgId),
        ),
      )
      .where(eq(users.id, userId))
      .limit(1);
    const lang = pickChoice(row?.settings, row?.profile);
    this.userCache.set(key, { at: Date.now(), lang });
    return lang;
  }

  async forUser(
    orgId: string,
    userId: string | null | undefined,
  ): Promise<TaskEngineLanguage> {
    const own = userId
      ? await this.userChoice(orgId, userId).catch(() => null)
      : null;
    return (
      own ?? (await this.orgDefault(orgId).catch(() => 'english' as const))
    );
  }

  /** Language per user id (for messages to several people at once). */
  async forUsers(
    orgId: string,
    userIds: string[],
  ): Promise<Map<string, TaskEngineLanguage>> {
    const out = new Map<string, TaskEngineLanguage>();
    const ids = [...new Set(userIds.filter(Boolean))];
    if (!ids.length) return out;
    const fallback = await this.orgDefault(orgId).catch(
      () => 'english' as const,
    );
    const rows = await this.db
      .select({
        id: users.id,
        profile: users.profile,
        settings: organizationMemberships.settings,
      })
      .from(users)
      .leftJoin(
        organizationMemberships,
        and(
          eq(organizationMemberships.userId, users.id),
          eq(organizationMemberships.organizationId, orgId),
        ),
      )
      .where(inArray(users.id, ids));
    for (const r of rows) {
      out.set(r.id, pickChoice(r.settings, r.profile) ?? fallback);
    }
    for (const id of ids) if (!out.has(id)) out.set(id, fallback);
    return out;
  }

  async describe(orgId: string, userId: string) {
    const [mine, orgDefault] = await Promise.all([
      this.userChoice(orgId, userId),
      this.orgDefault(orgId),
    ]);
    return { language: mine ?? orgDefault, mine, orgDefault };
  }

  /**
   * Set (or clear with null) a person's own language. They must be in the org.
   * The owner's own choice also becomes the org default, so the whole team
   * reads the owner's language unless they picked one for themselves.
   */
  async setForUser(orgId: string, userId: string, language: unknown) {
    if (language !== null && !isTaskEngineLanguage(language)) {
      throw new BadRequestException(
        `language must be one of: ${APP_LANGUAGE_LIST}, or null`,
      );
    }
    const [member] = await this.db
      .select({
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
      })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.userId, userId),
        ),
      )
      .limit(1);
    if (!member)
      throw new BadRequestException('This person is not in the team');
    // Per org: the same person may read Hindi in one org and English in another.
    // Clearing also drops the old profile key, which would otherwise apply again.
    await patchMembershipSettings(this.db, userId, orgId, {
      [PROFILE_KEY]: language,
    });
    if (language === null) {
      await this.db
        .update(users)
        .set({
          profile: sql`COALESCE(${users.profile}, '{}'::jsonb) - ${PROFILE_KEY}`,
        })
        .where(eq(users.id, userId));
    }
    this.userCache.delete(`${orgId}:${userId}`);
    if (member.role === 'owner' && language !== null) {
      await this.setOrgDefault(orgId, language);
    }
    return this.describe(orgId, userId);
  }

  /** The org default (what everyone without their own choice reads). */
  async setOrgDefault(orgId: string, language: TaskEngineLanguage) {
    if ((await this.orgDefault(orgId)) !== language) {
      await this.settings.update(orgId, { language }, { byOwner: true });
    }
    this.forgetOrg(orgId);
  }

  /** Called after Rules setup saves, so the new org default applies at once. */
  forgetOrg(orgId: string) {
    this.orgCache.delete(orgId);
  }
}
