import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  brainV3Turns,
  organizations,
  whatsappGroups,
} from '../../../core/database/schema/index.js';
import {
  resolveRateSettings,
  type RateRequestSettings,
} from './rate-request.util.js';
import { definedOnly } from '../../../shared/utils/defined-only.util.js';
import {
  clearOrgModulesCache,
  orgSettingsCached,
} from '../../../shared/utils/org-modules-gate.util.js';
import { isModuleOn } from '../../admin/org-modules.registry.js';
import {
  BRAIN_V3_MODELS,
  BRAIN_V3_MODULE_KEY,
  resolveBrainV3Flag,
} from './brain-v3-flag.util.js';
import {
  BRAIN_V3_EFFORTS,
  BRAIN_V3_MODES,
  type BrainV3FlagSettings,
} from './contracts.js';
import { brainConfigFromSettings } from './default-providers.js';
import {
  OLD_AI_FALLBACK_KEY,
  oldAiFallbackOn,
} from './brain-v3-fallback.util.js';

/** F4 rate-on-request keys travel in the same patch; stored apart in settings.chatBrainV3Rates. */
export type BrainV3SettingsPatch = Partial<BrainV3FlagSettings> & {
  rateRequests?: boolean;
  showRateRanges?: boolean;
  /** whatsapp_groups.id, '' / null = no group. */
  rateRequestGroupId?: string | null;
  /** F7: old AI answers when a live v3 turn fails (settings.chatBrainV3OldAiFallback, default on). */
  oldAiFallback?: boolean;
};

const RATE_KEYS = [
  'rateRequests',
  'showRateRanges',
  'rateRequestGroupId',
] as const;

/** Owner / admin only (the same people who change AI settings). */
export function assertCanManageBrainV3(
  role: string | null | undefined,
  action: 'change' | 'read' = 'change',
) {
  if (!['owner', 'admin', 'super_admin'].includes(String(role || ''))) {
    throw new ForbiddenException(
      action === 'read'
        ? 'Only an owner or admin can see chat brain v3 turns'
        : 'Only an owner or admin can change the chat brain v3 settings',
    );
  }
}

/** Validates a patch; throws a fixed English sentence (translated by the clients). */
export function validateBrainV3Patch(
  patch: BrainV3SettingsPatch,
): BrainV3SettingsPatch {
  const given = definedOnly(patch) as BrainV3SettingsPatch;
  if (!Object.keys(given).length)
    throw new BadRequestException('Send at least one setting');
  if (
    given.rateRequestGroupId !== undefined &&
    given.rateRequestGroupId !== null &&
    given.rateRequestGroupId !== '' &&
    !/^[0-9a-f-]{36}$/i.test(given.rateRequestGroupId)
  ) {
    throw new BadRequestException('Pick one of your WhatsApp groups');
  }
  if (
    given.mode !== undefined &&
    !(BRAIN_V3_MODES as readonly string[]).includes(given.mode)
  ) {
    throw new BadRequestException('Mode must be off, shadow or live');
  }
  if (
    given.rolloutPercent !== undefined &&
    (!Number.isInteger(given.rolloutPercent) ||
      given.rolloutPercent < 0 ||
      given.rolloutPercent > 100)
  ) {
    throw new BadRequestException(
      'Share of chats must be a whole number from 0 to 100',
    );
  }
  if (
    given.model !== undefined &&
    !(BRAIN_V3_MODELS as readonly string[]).includes(given.model)
  ) {
    throw new BadRequestException(
      'This model is not available for chat brain v3',
    );
  }
  if (
    given.effort !== undefined &&
    !(BRAIN_V3_EFFORTS as readonly string[]).includes(given.effort)
  ) {
    throw new BadRequestException('Effort must be low, medium or high');
  }
  return given;
}

export interface BrainV3SettingsView extends BrainV3FlagSettings {
  /** F4: rate on request without a hand-over (settings.chatBrainV3Rates). */
  rates: RateRequestSettings;
  /** F7: the old AI answers a turn the new AI could not answer (default on). */
  oldAiFallback: boolean;
  /** Super Admin module switch (chatBrainV3). Off: v3 never runs, whatever the mode. */
  moduleOn: boolean;
  config: {
    versionId: string;
    briefingChars: number;
    handbookTopics: number;
    examples: number;
    seeded: boolean;
  };
  last7Days: {
    turns: number;
    byStatus: Record<string, number>;
    avgCostUsd: number | null;
    avgLatencyMs: number | null;
  };
}

/** organizations.settings.chatBrainV3 (mode, share of chats, model, effort) + what v3 did lately. */
@Injectable()
export class BrainV3SettingsService {
  constructor(private readonly database: DatabaseService) {}

  async get(organizationId: string): Promise<BrainV3SettingsView> {
    const settings = await orgSettingsCached(this.database.db, organizationId);
    const flag = resolveBrainV3Flag(settings?.chatBrainV3);
    const cfg = brainConfigFromSettings(settings);
    return {
      ...flag,
      rates: resolveRateSettings(
        (settings as Record<string, any>)?.chatBrainV3Rates,
      ),
      oldAiFallback: oldAiFallbackOn(settings),
      moduleOn: isModuleOn(settings, BRAIN_V3_MODULE_KEY),
      config: {
        versionId: cfg.versionId,
        briefingChars: cfg.briefing.length,
        handbookTopics: cfg.handbook.length,
        examples: cfg.examples.length,
        seeded: cfg.briefing.trim().length > 0,
      },
      last7Days: await this.stats(organizationId),
    };
  }

  /** Partial update: only the keys given change (definedOnly, never a spread of the DTO). */
  async update(
    organizationId: string,
    role: string,
    patch: BrainV3SettingsPatch,
  ): Promise<BrainV3SettingsView> {
    assertCanManageBrainV3(role);
    const all = validateBrainV3Patch(patch);
    const rateGiven = Object.fromEntries(
      RATE_KEYS.filter((k) => all[k] !== undefined).map((k) => [k, all[k]]),
    ) as Pick<BrainV3SettingsPatch, (typeof RATE_KEYS)[number]>;
    const given = Object.fromEntries(
      Object.entries(all).filter(
        ([k]) =>
          !(RATE_KEYS as readonly string[]).includes(k) &&
          k !== 'oldAiFallback',
      ),
    ) as Partial<BrainV3FlagSettings>;
    if (Object.keys(rateGiven).length)
      await this.updateRates(organizationId, rateGiven);
    if (typeof all.oldAiFallback === 'boolean') {
      await this.database.db
        .update(organizations)
        .set({
          settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), ${`{${OLD_AI_FALLBACK_KEY}}`}::text[], ${JSON.stringify(all.oldAiFallback)}::jsonb)`,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, organizationId));
      clearOrgModulesCache(organizationId);
    }
    if (!Object.keys(given).length) {
      clearOrgModulesCache(organizationId);
      return this.get(organizationId);
    }
    const current = resolveBrainV3Flag(
      (await orgSettingsCached(this.database.db, organizationId))?.chatBrainV3,
    );
    const next = resolveBrainV3Flag({ ...current, ...given });
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{chatBrainV3}', coalesce(${organizations.settings}->'chatBrainV3', '{}'::jsonb) || ${JSON.stringify(next)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    clearOrgModulesCache(organizationId);
    return this.get(organizationId);
  }

  /** F4: settings.chatBrainV3Rates, key by key; a group must be one of this org's groups. */
  private async updateRates(
    organizationId: string,
    given: Pick<BrainV3SettingsPatch, (typeof RATE_KEYS)[number]>,
  ) {
    const current = resolveRateSettings(
      (
        (await orgSettingsCached(this.database.db, organizationId)) as Record<
          string,
          any
        >
      )?.chatBrainV3Rates,
    );
    let groupId = current.groupId;
    if (given.rateRequestGroupId !== undefined) {
      groupId = given.rateRequestGroupId || null;
      if (groupId) {
        const [g] = await this.database.db
          .select({ id: whatsappGroups.id })
          .from(whatsappGroups)
          .where(
            and(
              eq(whatsappGroups.id, groupId),
              eq(whatsappGroups.organizationId, organizationId),
            ),
          )
          .limit(1);
        if (!g)
          throw new BadRequestException('Pick one of your WhatsApp groups');
      }
    }
    const next: RateRequestSettings = {
      enabled: given.rateRequests ?? current.enabled,
      showRanges: given.showRateRanges ?? current.showRanges,
      groupId,
    };
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{chatBrainV3Rates}', ${JSON.stringify(next)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    clearOrgModulesCache(organizationId);
  }

  async stats(
    organizationId: string,
  ): Promise<BrainV3SettingsView['last7Days']> {
    const since = new Date(Date.now() - 7 * 86400_000);
    const rows = await this.database.db
      .select({
        status: brainV3Turns.status,
        n: sql<number>`count(*)::int`,
        cost: sql<number | null>`avg(${brainV3Turns.costUsd})::float`,
        latency: sql<number | null>`avg(${brainV3Turns.latencyMs})::float`,
      })
      .from(brainV3Turns)
      .where(
        and(
          eq(brainV3Turns.organizationId, organizationId),
          gte(brainV3Turns.createdAt, since),
        ),
      )
      .groupBy(brainV3Turns.status);
    const byStatus: Record<string, number> = {};
    let turns = 0;
    let costSum = 0;
    let costN = 0;
    let latSum = 0;
    let latN = 0;
    for (const r of rows) {
      byStatus[r.status] = Number(r.n);
      turns += Number(r.n);
      if (r.cost !== null) {
        costSum += Number(r.cost) * Number(r.n);
        costN += Number(r.n);
      }
      if (r.latency !== null) {
        latSum += Number(r.latency) * Number(r.n);
        latN += Number(r.n);
      }
    }
    return {
      turns,
      byStatus,
      avgCostUsd: costN ? Math.round((costSum / costN) * 1e6) / 1e6 : null,
      avgLatencyMs: latN ? Math.round(latSum / latN) : null,
    };
  }

  /** Recent v3 turns (decision trace included), newest first; optionally one conversation. */
  async turns(
    organizationId: string,
    opts: { conversationId?: string; mode?: string; limit?: number } = {},
  ) {
    const limit = Math.max(1, Math.min(100, Math.round(opts.limit ?? 20)));
    const where = [eq(brainV3Turns.organizationId, organizationId)];
    if (opts.conversationId)
      where.push(eq(brainV3Turns.conversationId, opts.conversationId));
    if (opts.mode === 'shadow' || opts.mode === 'live')
      where.push(eq(brainV3Turns.mode, opts.mode));
    return this.database.db
      .select()
      .from(brainV3Turns)
      .where(and(...where))
      .orderBy(desc(brainV3Turns.createdAt))
      .limit(limit);
  }
}
