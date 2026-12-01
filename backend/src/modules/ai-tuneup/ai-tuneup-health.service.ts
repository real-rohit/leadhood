import { Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import type { AiTuneupHealthSnapshot, AiTuneupHealthTile } from '../../core/database/schema/ai_tuneup.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { swrCache } from '../../core/redis/swr-cache.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { AI_REPLY_WHERE, HUMAN_AGENT_WHERE } from '../ai/services/ai-log-inspect.service.js';
import { AVAILABLE_AFTER_R2, R2_USAGE_COLUMNS, THRESHOLDS } from './ai-tuneup.catalogue.js';
import { DEVANAGARI_PG_PATTERN, HINGLISH_MARKERS_PG_PATTERN } from './ai-tuneup.language.util.js';

type Row = Record<string, any>;

/**
 * Resolved reply language of a message `m`: older traces carry it at the top level, the pipeline
 * trace under understand.language (ai-log-inspect reads the same two places).
 */
const REPLY_LANGUAGE_SQL = sql`lower(coalesce(m.metadata->'decisionTrace'->>'language', m.metadata->'decisionTrace'->'pipeline'->'understand'->>'language', ''))`;
const n = (v: unknown): number => {
  const x = typeof v === 'string' ? parseFloat(v) : Number(v);
  return Number.isFinite(x) ? x : 0;
};
const pct = (a: number, b: number): number | null => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const round = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d;
const ts = (d: Date) => sql`${d.toISOString()}::timestamptz`;
const DAY = 86_400_000;

/** Phone / name scrub for the one example exchange per language (owner approves the text). */
export function scrubExample(text: string): string {
  return text
    .replace(/\+?\d[\d\s-]{7,}\d/g, '[phone]')
    .replace(/\b(?:mr|mrs|ms|shri|smt|ji)\.?\s+[A-Z][a-z]+/gi, '[name]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);
}

/**
 * Health strip (7 tiles, 7 days vs the 7 before). The usage-log aggregation runs only from the
 * nightly scheduler over scalar columns (R2 composite index); page open reads the snapshot and
 * adds the cheap indexed counts under swrCache.
 */
@Injectable()
export class AiTuneupHealthService {
  private readonly logger = new Logger(AiTuneupHealthService.name);
  private usageColumnsCache: { at: number; cols: Set<string> } | null = null;

  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly aiCore?: AiCoreService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Which R2 scalar columns exist on ai_usage_logs right now (cached 10 min). */
  async usageColumns(): Promise<Set<string>> {
    if (this.usageColumnsCache && Date.now() - this.usageColumnsCache.at < 600_000) return this.usageColumnsCache.cols;
    const rows = (await this.db.execute(
      sql`SELECT column_name FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'ai_usage_logs'`,
    )) as unknown as Row[];
    const present = new Set(rows.map((r) => String(r.column_name)));
    const cols = new Set(R2_USAGE_COLUMNS.filter((c) => present.has(c)));
    this.usageColumnsCache = { at: Date.now(), cols };
    return cols;
  }

  /**
   * Nightly usage aggregation for one org: spend, pace, cache, cost per reply, spike day, model
   * breakdown and the reply-language sample. One grouped query per window over scalar columns.
   */
  async computeNightly(orgId: string, now = new Date()): Promise<AiTuneupHealthSnapshot> {
    const cols = await this.usageColumns();
    const d7 = new Date(now.getTime() - 7 * DAY);
    const d14 = new Date(now.getTime() - 14 * DAY);
    const hasTurn = cols.has('turn_id');
    const hasTools = cols.has('tools_hash');
    const hasCacheW = cols.has('cache_created_tokens');
    const hasLang = cols.has('language');

    const window = async (from: Date, to: Date) => {
      const [row] = (await this.db.execute(sql`
        SELECT coalesce(sum(cost_estimate::numeric), 0) AS spend,
               coalesce(sum(prompt_tokens) FILTER (WHERE operation_type = 'general_chat'), 0) AS chat_prompt,
               coalesce(sum(cached_tokens) FILTER (WHERE operation_type = 'general_chat'), 0) AS chat_cached,
               coalesce(sum(cost_estimate::numeric) FILTER (WHERE operation_type IN ('general_chat', 'validate_reply', 'validate_correction')), 0) AS reply_cost,
               count(*) FILTER (WHERE operation_type = 'general_chat')::int AS chat_calls
               ${hasTurn ? sql`, count(DISTINCT turn_id) FILTER (WHERE operation_type = 'general_chat')::int AS turns` : sql``}
               ${hasCacheW ? sql`, coalesce(sum(cache_created_tokens) FILTER (WHERE operation_type = 'general_chat'), 0) AS chat_cache_created` : sql``}
        FROM ai_usage_logs
        WHERE organization_id = ${orgId} AND created_at >= ${ts(from)} AND created_at < ${ts(to)}`)) as unknown as Row[];
      return row || {};
    };

    const [cur, prev, byDay, byModel, replies, langSample] = await Promise.all([
      window(d7, now),
      window(d14, d7),
      this.db.execute(sql`
        SELECT date_trunc('day', created_at) AS day, sum(cost_estimate::numeric) AS spend,
               (array_agg(operation_type ORDER BY cost_estimate::numeric DESC))[1] AS top_operation
               ${hasTools ? sql`, count(DISTINCT tools_hash)::int AS tool_arrays` : sql``}
        FROM ai_usage_logs
        WHERE organization_id = ${orgId} AND created_at >= ${ts(d7)}
        GROUP BY 1 ORDER BY 1`) as unknown as Promise<Row[]>,
      this.db.execute(sql`
        SELECT model, provider, count(*)::int AS calls, sum(cost_estimate::numeric) AS cost
               ${hasTurn ? sql`, count(DISTINCT turn_id)::int AS turns` : sql``}
        FROM ai_usage_logs
        WHERE organization_id = ${orgId} AND created_at >= ${ts(d7)} AND operation_type = 'general_chat'
        GROUP BY 1, 2 ORDER BY 4 DESC LIMIT 10`) as unknown as Promise<Row[]>,
      // Approximate denominator before R2: outbound AI replies (AI_REPLY_WHERE), counted once nightly.
      this.db.execute(sql`
        SELECT count(*) FILTER (WHERE m.created_at >= ${ts(d7)})::int AS cur,
               count(*) FILTER (WHERE m.created_at < ${ts(d7)})::int AS prev
        FROM messages m
        WHERE m.organization_id = ${orgId} AND ${AI_REPLY_WHERE} AND m.created_at >= ${ts(d14)}`) as unknown as Promise<Row[]>,
      this.db.execute(sql`
        SELECT language,
               count(*)::int AS sampled,
               count(*) FILTER (WHERE content ~ ${DEVANAGARI_PG_PATTERN})::int AS devanagari,
               count(*) FILTER (WHERE content !~ ${DEVANAGARI_PG_PATTERN}
                                  AND array_length(regexp_split_to_array(content, '[^A-Za-z]+'), 1) >= 7
                                  AND content !~* ${HINGLISH_MARKERS_PG_PATTERN})::int AS plain_english
        FROM (SELECT m.content, ${REPLY_LANGUAGE_SQL} AS language FROM messages m
              WHERE m.organization_id = ${orgId} AND ${AI_REPLY_WHERE} AND m.created_at >= ${ts(d7)}
              ORDER BY m.created_at DESC LIMIT 3000) s
        GROUP BY 1`) as unknown as Promise<Row[]>,
    ]);

    const spend7 = n(cur.spend);
    const spendPrev = n(prev.spend);
    const cacheHit = pct(n(cur.chat_cached), n(cur.chat_prompt));
    const cacheHitPrev = pct(n(prev.chat_cached), n(prev.chat_prompt));
    const repliesCur = hasTurn ? n(cur.turns) : n(replies[0]?.cur);
    const repliesPrev = hasTurn ? n(prev.turns) : n(replies[0]?.prev);
    const costPerReply = repliesCur > 0 ? round(n(cur.reply_cost) / repliesCur) : null;
    const costPerReplyPrev = repliesPrev > 0 ? round(n(prev.reply_cost) / repliesPrev) : null;
    const daySpend = byDay.map((d) => n(d.spend)).sort((a, b) => a - b);
    const median = daySpend.length ? daySpend[Math.floor(daySpend.length / 2)] : 0;
    const spike = byDay.find((d) => median > 0 && n(d.spend) > 2 * median);
    const toolArrays = hasTools ? byDay.map((d) => n(d.tool_arrays)) : null;

    // Reply language sample (script mismatch / register defection) per resolved language.
    let sampled = 0;
    let scriptMismatch = 0;
    let hinglish = 0;
    let registerDefection = 0;
    const byLanguage: Record<string, number> = {};
    for (const r of langSample) {
      const lang = String(r.language || 'unknown') || 'unknown';
      const s = n(r.sampled);
      sampled += s;
      byLanguage[lang] = (byLanguage[lang] || 0) + s;
      if (lang === 'hinglish' || lang === 'english') scriptMismatch += n(r.devanagari);
      if (lang === 'hindi') scriptMismatch += s - n(r.devanagari);
      if (lang === 'hinglish') {
        hinglish += s;
        registerDefection += n(r.plain_english);
      }
    }
    const examples = await this.languageExamples(orgId, Object.keys(byLanguage).filter((l) => ['hinglish', 'hindi', 'english'].includes(l)), d7);

    const usage: Record<string, unknown> = {
      computedAt: now.toISOString(),
      spend7d: round(spend7, 2),
      spendPrev7d: round(spendPrev, 2),
      cacheHitPct: cacheHit,
      cacheHitPrevPct: cacheHitPrev,
      replies7d: repliesCur,
      repliesPrev7d: repliesPrev,
      repliesExact: hasTurn,
      costPerReply,
      costPerReplyPrev,
      spikeDay: spike ? String(spike.day).slice(0, 10) : null,
      spikeDaySpend: spike ? round(n(spike.spend), 2) : null,
      spikeDayTopOperation: spike ? spike.top_operation : null,
      distinctToolArraysPerDay: toolArrays && toolArrays.length ? round(toolArrays.reduce((a, b) => a + b, 0) / toolArrays.length, 1) : null,
      cacheWriteSharePct: hasCacheW ? pct(n(cur.chat_cache_created), n(cur.chat_prompt)) : null,
      byModel: byModel.map((m) => ({
        model: m.model,
        provider: m.provider,
        calls: n(m.calls),
        cost: round(n(m.cost), 4),
        costPerReply: hasTurn && n(m.turns) > 0 ? round(n(m.cost) / n(m.turns)) : null,
      })),
      language: { sampled, scriptMismatch, hinglish, registerDefection, byLanguage, examples, source: hasLang ? 'decisionTrace (usage-log column next)' : 'decisionTrace' },
    };
    return { usage, usageColumns: [...cols] };
  }

  /**
   * One scrubbed human-agent reply per language from leads that reached a qualified stage. Only
   * people (HUMAN_AGENT_WHERE): bot replies, template / system sends and MCP sends are never
   * offered to the owner as a human style example.
   */
  private async languageExamples(orgId: string, languages: string[], since: Date) {
    if (!languages.length) return [];
    const rows = (await this.db.execute(sql`
      SELECT DISTINCT ON (lang) lang, customer_line, agent_reply, conversation_id FROM (
        SELECT lower(coalesce(nullif(${REPLY_LANGUAGE_SQL}, ''), c.metadata->>'language', '')) AS lang,
               m.content AS agent_reply, m.conversation_id,
               (SELECT x.content FROM messages x WHERE x.conversation_id = m.conversation_id AND x.sender_type = 'customer'
                  AND x.deleted_at IS NULL AND x.created_at < m.created_at ORDER BY x.created_at DESC LIMIT 1) AS customer_line
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id
        JOIN leads l ON l.id = c.active_lead_id
        JOIN lead_stages s ON s.id = l.stage_id
        WHERE m.organization_id = ${orgId} AND ${HUMAN_AGENT_WHERE}
          AND m.created_at >= ${ts(since)} AND length(m.content) BETWEEN 40 AND 400 AND s.counts_as_qualified = true
        ORDER BY m.created_at DESC LIMIT 300) t
      WHERE lang = ANY(${languages}) AND customer_line IS NOT NULL
      ORDER BY lang, random()`)) as unknown as Row[];
    return rows.slice(0, 3).map((r) => ({
      language: r.lang,
      customerLine: scrubExample(String(r.customer_line)),
      agentReply: scrubExample(String(r.agent_reply)),
      conversationId: r.conversation_id,
    }));
  }

  /** Cheap indexed counts, live under swrCache: mistakes, validator blocks, follow-ups, waiting. */
  async liveCounts(orgId: string, now = new Date()) {
    const compute = async () => {
      const d7 = new Date(now.getTime() - 7 * DAY);
      const d14 = new Date(now.getTime() - 14 * DAY);
      const [[m], [f], [w]] = await Promise.all([
        this.db.execute(sql`
          SELECT count(*) FILTER (WHERE created_at >= ${ts(d7)})::int AS mistakes_cur,
                 count(*) FILTER (WHERE created_at < ${ts(d7)})::int AS mistakes_prev,
                 count(*) FILTER (WHERE created_at >= ${ts(d7)} AND source = 'validate_block')::int AS blocks_cur,
                 count(*) FILTER (WHERE created_at < ${ts(d7)} AND source = 'validate_block')::int AS blocks_prev
          FROM ai_mistakes WHERE organization_id = ${orgId} AND created_at >= ${ts(d14)}`) as unknown as Promise<Row[]>,
        this.db.execute(sql`
          SELECT count(*) FILTER (WHERE coalesce(completed_at, due_at) >= ${ts(d7)})::int AS sent_cur,
                 count(*) FILTER (WHERE coalesce(completed_at, due_at) < ${ts(d7)})::int AS sent_prev,
                 count(*) FILTER (WHERE coalesce(completed_at, due_at) >= ${ts(d7)} AND status = 'responded')::int AS replied_cur,
                 count(*) FILTER (WHERE coalesce(completed_at, due_at) < ${ts(d7)} AND status = 'responded')::int AS replied_prev,
                 (SELECT count(*)::int FROM lead_followups o WHERE o.organization_id = ${orgId} AND o.status = 'scheduled' AND o.due_at < ${ts(now)}) AS overdue
          FROM lead_followups
          WHERE organization_id = ${orgId} AND type IN ('ai_initiated', 'rule_triggered')
            AND status IN ('sent', 'responded', 'completed') AND coalesce(completed_at, due_at) >= ${ts(d14)}`) as unknown as Promise<Row[]>,
        this.db.execute(sql`
          SELECT count(*) FILTER (WHERE ai_status IN ('paused_by_human', 'paused_by_system')
                                    AND coalesce(ai_paused_at, escalated_at, updated_at) < ${ts(new Date(now.getTime() - 2 * DAY))})::int AS paused48,
                 count(*) FILTER (WHERE ai_status = 'paused_by_system'
                                    AND (escalation_category = 'api_failure' OR ai_pause_reason ILIKE 'AI provider unavailable%'))::int AS provider_waiting
          FROM conversations WHERE organization_id = ${orgId} AND deleted_at IS NULL`) as unknown as Promise<Row[]>,
      ]);
      return {
        mistakesCur: n(m?.mistakes_cur),
        mistakesPrev: n(m?.mistakes_prev),
        blocksCur: n(m?.blocks_cur),
        blocksPrev: n(m?.blocks_prev),
        sentCur: n(f?.sent_cur),
        sentPrev: n(f?.sent_prev),
        repliedCur: n(f?.replied_cur),
        repliedPrev: n(f?.replied_prev),
        overdue: n(f?.overdue),
        paused48: n(w?.paused48),
        providerWaiting: n(w?.provider_waiting),
      };
    };
    if (!this.redis) return compute();
    return swrCache(this.redis, `ai:tuneup:live:v1:${orgId}`, { freshSeconds: 600, maxAgeSeconds: 24 * 3600 }, compute);
  }

  /** The 7 tiles from a nightly snapshot + live counts + spend cap. */
  async tiles(orgId: string, snapshot: AiTuneupHealthSnapshot | null, now = new Date()): Promise<AiTuneupHealthTile[]> {
    const usage = (snapshot?.usage || {}) as Record<string, any>;
    const cols = new Set(snapshot?.usageColumns || []);
    const [live, cap] = await Promise.all([
      this.liveCounts(orgId, now),
      this.aiCore ? this.aiCore.getSpendCapStatus(orgId).catch(() => null) : Promise.resolve(null),
    ]);
    const has = usage.computedAt != null;
    const capUsd = cap?.dailySpendCapUsd ?? null;
    const pace = has && capUsd ? Math.round(((n(usage.spend7d) / 7) / capUsd) * 1000) / 10 : null;
    const mistakesPer1k = (m: number, r: number) => (r > 0 ? Math.round((m / r) * 10000) / 10 : null);
    const status = (ok: boolean, watch: boolean): AiTuneupHealthTile['status'] => (ok ? 'ok' : watch ? 'watch' : 'act');
    const tiles: AiTuneupHealthTile[] = [
      {
        key: 'spend',
        value: has ? n(usage.spend7d) : null,
        previous: has ? n(usage.spendPrev7d) : null,
        unit: 'usd',
        direction: 'down',
        status: !has ? 'na' : capUsd == null ? 'act' : status((pace ?? 0) <= THRESHOLDS.pacePctOfCap, (pace ?? 0) <= 100),
        extra: { dailyCapUsd: capUsd, pacePctOfCap: pace },
        note: has ? undefined : 'computed nightly',
      },
      {
        key: 'costPerReply',
        value: has ? usage.costPerReply ?? null : null,
        previous: has ? usage.costPerReplyPrev ?? null : null,
        unit: 'usd_per_reply',
        direction: 'down',
        status: !has || usage.costPerReply == null ? 'na' : status(
          usage.costPerReplyPrev == null || Math.abs(usage.costPerReply - usage.costPerReplyPrev) / usage.costPerReplyPrev <= THRESHOLDS.costPerReplyOkPct / 100,
          usage.costPerReplyPrev == null || (usage.costPerReply - usage.costPerReplyPrev) / usage.costPerReplyPrev <= THRESHOLDS.costPerReplyFlagPct / 100,
        ),
        note: cols.has('turn_id') ? undefined : `approximate; exact count ${AVAILABLE_AFTER_R2}`,
      },
      {
        key: 'cacheHit',
        value: has ? usage.cacheHitPct ?? null : null,
        previous: has ? usage.cacheHitPrevPct ?? null : null,
        unit: 'pct',
        direction: 'up',
        status: !has || usage.cacheHitPct == null ? 'na' : status(
          usage.cacheHitPct >= THRESHOLDS.cacheHitFloorPct && (usage.cacheHitPrevPct == null || usage.cacheHitPrevPct - usage.cacheHitPct <= THRESHOLDS.cacheDropPts),
          usage.cacheHitPct >= THRESHOLDS.cacheHitFloorPct - 10,
        ),
        extra: { cacheWriteSharePct: usage.cacheWriteSharePct ?? null },
        note: cols.has('cache_created_tokens') ? undefined : `cache-write share ${AVAILABLE_AFTER_R2}`,
      },
      {
        key: 'mistakesPer1k',
        value: has ? mistakesPer1k(live.mistakesCur, n(usage.replies7d)) : null,
        previous: has ? mistakesPer1k(live.mistakesPrev, n(usage.repliesPrev7d)) : null,
        unit: 'per1k',
        direction: 'down',
        status: has ? 'ok' : 'na',
        extra: { mistakes7d: live.mistakesCur, mistakesPrev7d: live.mistakesPrev },
      },
      {
        key: 'validatorBlocked',
        value: has ? pct(live.blocksCur, n(usage.replies7d)) : null,
        previous: has ? pct(live.blocksPrev, n(usage.repliesPrev7d)) : null,
        unit: 'pct',
        direction: 'down',
        status: has ? 'ok' : 'na',
        extra: { blocks7d: live.blocksCur },
      },
      {
        key: 'followups',
        value: pct(live.repliedCur, live.sentCur),
        previous: pct(live.repliedPrev, live.sentPrev),
        unit: 'pct',
        direction: 'up',
        status: live.overdue > 0 ? 'watch' : 'ok',
        extra: { sent7d: live.sentCur, replied48h: live.repliedCur, overdue: live.overdue },
      },
      {
        key: 'waitingOnHumans',
        value: live.paused48 + live.providerWaiting,
        previous: null,
        unit: 'count',
        direction: 'down',
        status: live.providerWaiting > 0 ? 'act' : live.paused48 > 0 ? 'watch' : 'ok',
        extra: { paused48h: live.paused48, providerWaiting: live.providerWaiting },
      },
    ];
    return tiles;
  }
}
