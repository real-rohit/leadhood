import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { aiUsageLogs } from '../../../core/database/schema/ai.js';
import { STUDIO_OPS } from '../../video-studio/studio.types.js';

/** Marketing AI calls are logged under these operation types (budget = their sum). */
export const MARKETING_OPS = {
  draft: 'marketing_post_draft',
  critic: 'marketing_post_critic',
  rewrite: 'marketing_post_rewrite',
  siteCopy: 'marketing_site_copy',
  brief: 'marketing_weekly_brief',
  questions: 'marketing_inbox_questions',
  siteArt: 'marketing_site_art',
  siteFixes: 'marketing_site_fixes',
  blogBrief: 'marketing_blog_brief',
  blogDraft: 'marketing_blog_draft',
  blogAssist: 'marketing_blog_assist',
  videoScript: 'marketing_video_script',
  videoCaptions: 'marketing_video_captions',
  mediaCaption: 'marketing_media_caption',
  offerIdeas: 'marketing_offer_ideas',
  // AI + Human Video Studio: every studio AI job counts toward the marketing monthly budget.
  studioScript: STUDIO_OPS.script,
  studioTranscribe: STUDIO_OPS.transcribe,
  studioPick: STUDIO_OPS.pick,
  studioBroll: STUDIO_OPS.broll,
  studioAiVideo: STUDIO_OPS.aiVideo,
  studioImage: STUDIO_OPS.image,
  studioCaption: STUDIO_OPS.caption,
  studioTts: STUDIO_OPS.tts,
  studioVoiceClone: STUDIO_OPS.voiceClone,
  studioBrainstorm: STUDIO_OPS.brainstorm,
  studioSkillDraft: STUDIO_OPS.skillDraft,
  studioReferenceWatch: STUDIO_OPS.referenceWatch,
  studioReferenceProfile: STUDIO_OPS.referenceProfile,
  studioRevisionPlan: STUDIO_OPS.revisionPlan,
  studioQa: STUDIO_OPS.qa,
  studioTranslate: STUDIO_OPS.translate,
  studioAssetPlace: STUDIO_OPS.assetPlace,
  studioAgent: STUDIO_OPS.agent,
  studioAgentEdit: STUDIO_OPS.agentEdit,
  studioWatermark: STUDIO_OPS.watermark,
  studioCaptionScript: STUDIO_OPS.captionScript,
  // Credits back for a failed run are logged as negative credits, so they lower the month's sum.
  studioRefund: STUDIO_OPS.refund,
  /** G12.4: questions asked to AI assistants with web search, to see if they name the business. */
  aiVisibility: 'marketing_ai_visibility',
} as const;

const MARKETING_OP_SET = new Set<string>(Object.values(MARKETING_OPS));
const TTL_SECONDS = 40 * 86_400;

/** INCRBYFLOAT only when the month total is already cached (else the DB seed would be skipped). */
const INCR_IF_EXISTS = `if redis.call('EXISTS', KEYS[1]) == 1 then return redis.call('INCRBYFLOAT', KEYS[1], ARGV[1]) end return nil`;

/**
 * Month-to-date marketing AI spend per org. Kept as a Redis running total fed by the
 * `ai.usage.logged` event, seeded from ai_usage_logs on a miss — so budget checks don't sum a
 * large usage table on every request.
 */
@Injectable()
export class SocialSpendService {
  private readonly logger = new Logger(SocialSpendService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  /** UTC month, matching date_trunc('month', now()) on a UTC database. */
  key(organizationId: string, at = new Date()): string {
    return `social:ai-spend:${organizationId}:${at.toISOString().slice(0, 7)}`;
  }

  @OnEvent('ai.usage.logged')
  async onUsageLogged(payload: {
    organizationId: string;
    log?: { operationType?: string; costEstimate?: string | number };
  }): Promise<void> {
    const op = payload?.log?.operationType;
    if (!op || !MARKETING_OP_SET.has(op)) return;
    const cost = Number(payload.log?.costEstimate);
    // Refunds are logged as negative cost: they lower the cached month total like the DB sum.
    if (!Number.isFinite(cost) || cost === 0) return;
    try {
      await this.redis
        .getClient()
        .eval(
          INCR_IF_EXISTS,
          1,
          this.key(payload.organizationId),
          String(cost),
        );
    } catch (err) {
      this.logger.warn(
        `Marketing spend counter update failed: ${(err as Error).message}`,
      );
    }
  }

  async monthSpend(organizationId: string): Promise<number> {
    const key = this.key(organizationId);
    try {
      const cached = await this.redis.get(key);
      if (cached !== null) return Number(cached) || 0;
    } catch (err) {
      this.logger.warn(
        `Marketing spend cache read failed: ${(err as Error).message}`,
      );
    }
    const total = await this.sumFromLogs(organizationId);
    try {
      await this.redis.setIfNotExists(key, String(total), TTL_SECONDS);
    } catch {
      // Cache is an optimisation; the DB total is authoritative.
    }
    return total;
  }

  async sumFromLogs(organizationId: string): Promise<number> {
    const [row] = await this.database.db
      .select({
        total: sql<string>`coalesce(sum(nullif(${aiUsageLogs.costEstimate}, '')::numeric), 0)`,
      })
      .from(aiUsageLogs)
      .where(
        and(
          eq(aiUsageLogs.organizationId, organizationId),
          inArray(aiUsageLogs.operationType, [...MARKETING_OP_SET]),
          gte(aiUsageLogs.createdAt, sql`date_trunc('month', now())`),
        ),
      );
    return Number(row?.total ?? 0);
  }
}
