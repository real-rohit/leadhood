import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { platformSettings } from '../../core/database/schema/platform_settings.js';
import {
  DEFAULT_LANDING_PROOF,
  LANDING_PROOF_SETTING_KEY,
  loadLandingProofSettings,
  parseLandingProofSettings,
  pickProof,
  qualifies,
  type LandingProofSettings,
  type OrgUsage,
  type ProofItem,
} from './landing-proof.util.js';

/** The home page proof is recounted at most this often (the query reads 30 days of messages). */
const CACHE_MS = 6 * 60 * 60 * 1000;

/**
 * An AI or system message to a customer: the same rule the reports and escalations use
 * (sender user/ai, sentBy 'system' or 'system_agent', not an internal note).
 */
const AI_MESSAGE = sql`m.deleted_at IS NULL AND NOT m.is_internal
  AND m.sender_type IN ('user', 'ai')
  AND coalesce(m.metadata->>'sentBy', '') IN ('system', 'system_agent')`;

type PublicProof = { updatedAt: string; periodDays: 30; items: ProofItem[] };

/**
 * Website proof: real 30-day numbers from workspaces whose AI does real work (landing-proof.util.ts
 * has the rules). The public endpoint is cached for 6 hours; super admins see every workspace's
 * numbers and change who qualifies, who is named and who is hidden (System Console → Website proof).
 */
@Injectable()
export class LandingProofService {
  private readonly logger = new Logger(LandingProofService.name);
  private cache: { at: number; value: PublicProof } | null = null;
  private inflight: Promise<PublicProof> | null = null;

  constructor(private readonly database: DatabaseService) {}

  private async settings(): Promise<LandingProofSettings> {
    const [row] = await this.database.db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, LANDING_PROOF_SETTING_KEY))
      .limit(1);
    return loadLandingProofSettings(row?.value ?? null);
  }

  /** 30-day AI work per workspace (only workspaces with any AI message). */
  private async usage(): Promise<OrgUsage[]> {
    const rows = (await this.database.db.execute(sql`
      SELECT m.organization_id AS id,
        max(nullif(trim(bp.company_name), '')) AS company_name,
        max(nullif(trim(bp.industry), '')) AS industry,
        count(*)::int AS ai_messages,
        count(DISTINCT m.conversation_id)::int AS chats,
        count(*) FILTER (WHERE extract(hour FROM m.created_at AT TIME ZONE 'Asia/Kolkata') >= 21
          OR extract(hour FROM m.created_at AT TIME ZONE 'Asia/Kolkata') < 9)::int AS after_hours,
        count(*) FILTER (WHERE m.metadata->>'isFollowup' = 'true')::int AS followups
      FROM messages m
      LEFT JOIN business_profiles bp ON bp.organization_id = m.organization_id
      WHERE m.created_at > now() - interval '30 days' AND ${AI_MESSAGE}
      GROUP BY m.organization_id
    `)) as unknown as Array<{
      id: string;
      company_name: string | null;
      industry: string | null;
      ai_messages: number;
      chats: number;
      after_hours: number;
      followups: number;
    }>;
    return rows.map((r) => ({
      organizationId: r.id,
      companyName: r.company_name,
      industry: r.industry,
      aiMessages: Number(r.ai_messages) || 0,
      chats: Number(r.chats) || 0,
      afterHours: Number(r.after_hours) || 0,
      followups: Number(r.followups) || 0,
      medianReplySeconds: null,
    }));
  }

  /** Median seconds from a customer message to the AI's next reply in the same chat (30-minute window). */
  private async medianReplySeconds(organizationId: string): Promise<number | null> {
    const rows = (await this.database.db.execute(sql`
      SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM r.reply_at - c.created_at)))::int AS median
      FROM messages c
      CROSS JOIN LATERAL (
        SELECT min(m.created_at) AS reply_at FROM messages m
        WHERE m.conversation_id = c.conversation_id
          AND m.created_at > c.created_at AND m.created_at < c.created_at + interval '30 minutes'
          AND ${AI_MESSAGE}
      ) r
      WHERE c.organization_id = ${organizationId} AND c.sender_type = 'customer' AND c.deleted_at IS NULL
        AND c.created_at > now() - interval '30 days' AND r.reply_at IS NOT NULL
    `)) as unknown as Array<{ median: number | null }>;
    const v = rows[0]?.median;
    return v === null || v === undefined ? null : Number(v);
  }

  private async compute(): Promise<PublicProof> {
    const settings = await this.settings();
    const usage = await this.usage();
    const shownIds = new Set(
      usage
        .filter((u) => qualifies(u, settings))
        .sort((a, b) => b.aiMessages - a.aiMessages)
        .slice(0, settings.maxShown)
        .map((u) => u.organizationId),
    );
    for (const u of usage) {
      if (shownIds.has(u.organizationId)) u.medianReplySeconds = await this.medianReplySeconds(u.organizationId);
    }
    return { updatedAt: new Date().toISOString(), periodDays: 30, items: pickProof(usage, settings) };
  }

  /** Home page: cached for 6 hours; a failed count keeps the last good one (or an empty list). */
  async publicProof(): Promise<PublicProof> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    if (!this.inflight) {
      this.inflight = this.compute()
        .then((value) => {
          this.cache = { at: Date.now(), value };
          return value;
        })
        .catch((err) => {
          this.logger.warn(`Could not count website proof: ${err?.message ?? err}`);
          return this.cache?.value ?? { updatedAt: new Date().toISOString(), periodDays: 30 as const, items: [] };
        })
        .finally(() => {
          this.inflight = null;
        });
    }
    return this.inflight;
  }

  /** Super admin: the rules, every workspace's 30-day numbers and whether it is shown. */
  async forSuperAdmin() {
    const settings = await this.settings();
    const usage = (await this.usage()).sort((a, b) => b.aiMessages - a.aiMessages);
    const shown = new Set(
      usage
        .filter((u) => qualifies(u, settings))
        .slice(0, settings.maxShown)
        .map((u) => u.organizationId),
    );
    return {
      settings,
      defaults: DEFAULT_LANDING_PROOF,
      workspaces: usage.map((u) => ({
        organizationId: u.organizationId,
        companyName: u.companyName,
        industry: u.industry,
        aiMessages: u.aiMessages,
        chats: u.chats,
        afterHours: u.afterHours,
        followups: u.followups,
        named: settings.namedOrgIds.includes(u.organizationId),
        hidden: settings.hiddenOrgIds.includes(u.organizationId),
        qualifies: qualifies(u, settings),
        shown: shown.has(u.organizationId),
      })),
      live: await this.publicProof(),
    };
  }

  /** Saves the rules (fields left out keep their value) and recounts the home page proof now. */
  async save(input: unknown, userId: string | null) {
    let next: LandingProofSettings;
    try {
      next = parseLandingProofSettings(input, await this.settings());
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    await this.database.db
      .insert(platformSettings)
      .values({ key: LANDING_PROOF_SETTING_KEY, value: next, updatedBy: userId })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value: next, updatedBy: userId, updatedAt: new Date() },
      });
    this.cache = null;
    return this.forSuperAdmin();
  }
}
