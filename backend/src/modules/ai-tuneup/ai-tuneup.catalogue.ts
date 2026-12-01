import { resolveProductDiscoverySettings } from '../products/discovery/product-discovery-settings.util.js';
import { detectDrops } from '../products/discovery/discovery-label.util.js';
import { productSearchWeeklyTrend } from '../products/discovery/discovery-monitor.js';
import { sql, type SQL } from 'drizzle-orm';
import type { AiTuneupFindings } from '../../core/database/schema/ai_tuneup.js';
import { HUMAN_AGENT_WHERE } from '../ai/services/ai-log-inspect.service.js';
import { DEVANAGARI_PG_PATTERN, HINGLISH_MARKERS_PG_PATTERN } from './ai-tuneup.language.util.js';
import type { TuneupCheckContext, TuneupTaskDef } from './ai-tuneup.types.js';

/** Shown instead of a number while the R2 scalar column is missing on the usage-log table. */
export const AVAILABLE_AFTER_R2 = 'available after R2';

/** R2 scalar columns of the usage-log table the Tune-up reads when present (never its jsonb metadata). */
export const R2_USAGE_COLUMNS = ['lead_id', 'turn_id', 'tools_hash', 'cache_created_tokens', 'language'] as const;

// ---- thresholds (owner decision list in the spec) -----------------------------------------
export const THRESHOLDS = {
  cacheHitFloorPct: 60,
  cacheDropPts: 10,
  pacePctOfCap: 85,
  costPerReplyOkPct: 15,
  costPerReplyFlagPct: 25,
  followupAttempt3ReplyFloorPct: 3,
  stageRevertFlagPct: 25,
  stageRevertMinN: 10,
  judgeFalseBlockFlagPct: 40,
  judgeMinLabels: 5,
  segmentCorrectionFlagPct: 10,
  unsegmentedFlagPct: 5,
  pausedNoisePct: 20,
  noReplySharePct: 20,
  scriptMismatchPct: 1,
  registerDefectionPct: 10,
  labelTarget: 15,
  goldTranscriptTarget: 30,
} as const;

// ---- helpers --------------------------------------------------------------------------------
type Row = Record<string, any>;

async function q<T extends Row = Row>(ctx: TuneupCheckContext, query: SQL): Promise<T[]> {
  const res = await ctx.db.execute(query);
  return res as unknown as T[];
}

const n = (v: unknown): number => {
  const x = typeof v === 'string' ? parseFloat(v) : Number(v);
  return Number.isFinite(x) ? x : 0;
};
const pct = (a: number, b: number): number | null => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const ts = (d: Date) => sql`${d.toISOString()}::timestamptz`;
const daysAgo = (ctx: TuneupCheckContext, days: number) => ts(new Date(ctx.now.getTime() - days * 86_400_000));
const trim = (s: unknown, max = 240) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export function makeFindings(
  partial: Omit<AiTuneupFindings, 'computedAt'> & { computedAt?: string },
): AiTuneupFindings {
  return { computedAt: new Date().toISOString(), ...partial };
}

/**
 * Every finding item carries a stable `id` (what a decision refers to) and an English `label`
 * (what the owner sees), so decision.items can be mapped back to a rule, chat, word or gap.
 */
function item<T extends Record<string, unknown>>(id: unknown, label: string, rest: T): T & { id: string; label: string } {
  return { id: String(id ?? ''), label, ...rest };
}

/** Promise / identity clusters get labelled first (R6 later adds explicit cluster keys). */
export const PROMISE_IDENTITY_RE = /pakka|dealer price|special price|confirm ho gaya|guarantee|not a bot|insaan/i;
const PROMISE_IDENTITY_PG = 'pakka|dealer price|special price|confirm ho gaya|guarantee|not a bot|insaan';

// ---- always-on checks -----------------------------------------------------------------------

async function checkLabelMistakes(ctx: TuneupCheckContext): Promise<AiTuneupFindings> {
  const [[counts], spiking, candidates, reviewedThisWeek, precision] = await Promise.all([
    q(
      ctx,
      sql`SELECT count(*)::int AS unlabelled
          FROM ai_mistakes
          WHERE organization_id = ${ctx.orgId} AND review_verdict IS NULL AND created_at >= ${daysAgo(ctx, 14)}`,
    ),
    q(
      ctx,
      sql`SELECT coalesce(cluster_key, '(none)') AS cluster_key,
                 count(*) FILTER (WHERE created_at >= ${daysAgo(ctx, 7)})::int AS recent,
                 count(*) FILTER (WHERE created_at < ${daysAgo(ctx, 7)})::int AS previous
          FROM ai_mistakes
          WHERE organization_id = ${ctx.orgId} AND created_at >= ${daysAgo(ctx, 14)}
          GROUP BY 1
          HAVING count(*) FILTER (WHERE created_at >= ${daysAgo(ctx, 7)}) >= 5
             AND count(*) FILTER (WHERE created_at >= ${daysAgo(ctx, 7)}) >= 2 * count(*) FILTER (WHERE created_at < ${daysAgo(ctx, 7)})
          ORDER BY 2 DESC LIMIT 1`,
    ),
    q(
      ctx,
      sql`WITH ranked AS (
            SELECT m.id, m.cluster_key, m.description, m.source, m.status, m.created_at, m.message_id, m.conversation_id,
                   CASE
                     WHEN coalesce(m.cluster_key, '') || ' ' || coalesce(m.description, '') ~* ${PROMISE_IDENTITY_PG} THEN 1
                     WHEN m.status = 'needs_review' THEN 3
                     WHEN m.source = 'validate_block' THEN 4
                     ELSE 5
                   END AS prio,
                   row_number() OVER (PARTITION BY coalesce(m.cluster_key, '(none)') ORDER BY m.created_at DESC) AS rn
            FROM ai_mistakes m
            WHERE m.organization_id = ${ctx.orgId} AND m.review_verdict IS NULL AND m.created_at >= ${daysAgo(ctx, 14)}
          )
          SELECT r.id, r.cluster_key, r.description, r.source, r.status, r.created_at, r.message_id, r.conversation_id, r.prio,
                 ai.content AS ai_reply,
                 (SELECT c.content FROM messages c
                    WHERE c.conversation_id = ai.conversation_id AND c.sender_type = 'customer' AND c.deleted_at IS NULL
                      AND c.created_at < ai.created_at ORDER BY c.created_at DESC LIMIT 1) AS customer_line
          FROM ranked r
          LEFT JOIN messages ai ON ai.id = r.message_id
          WHERE r.rn <= 3
          ORDER BY r.prio, r.created_at DESC
          LIMIT 40`,
    ),
    q(
      ctx,
      sql`SELECT count(*)::int AS done FROM ai_mistakes
          WHERE organization_id = ${ctx.orgId} AND reviewed_at >= ${ts(ctx.weekStart)}`,
    ),
    q(
      ctx,
      sql`SELECT coalesce(cluster_key, '(none)') AS cluster_key,
                 count(*)::int AS reviewed,
                 count(*) FILTER (WHERE review_verdict = 'false_positive')::int AS false_positive
          FROM ai_mistakes
          WHERE organization_id = ${ctx.orgId} AND reviewed_at IS NOT NULL
          GROUP BY 1 ORDER BY 2 DESC LIMIT 50`,
    ),
  ]);
  const unlabelled = n(counts?.unlabelled);
  const spikeKey = spiking[0]?.cluster_key as string | undefined;
  // Priority 2 (the spiking cluster) sits between promise/identity (1) and needs_review (3).
  const ordered = [...candidates]
    .map((c): Row => ({ ...c, prio: spikeKey && c.cluster_key === spikeKey && c.prio > 2 ? 2 : c.prio }))
    .sort((a, b) => a.prio - b.prio || new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, THRESHOLDS.labelTarget);
  const items = ordered.map((c) => ({
    id: c.id,
    label: trim(c.customer_line ? `Customer: ${c.customer_line}` : c.description, 160),
    clusterKey: c.cluster_key,
    source: c.source,
    status: c.status,
    description: trim(c.description, 300),
    customerLine: c.customer_line ? trim(c.customer_line) : null,
    aiReply: c.ai_reply ? trim(c.ai_reply) : null,
    conversationId: c.conversation_id,
    messageId: c.message_id,
    createdAt: c.created_at,
  }));
  const done = n(reviewedThisWeek[0]?.done);
  const judgePrecision: Record<string, number | null> = {};
  for (const p of precision) judgePrecision[`judgePrecision.${p.cluster_key}`] = pct(n(p.false_positive), n(p.reviewed));
  return makeFindings({
    severity: unlabelled === 0 ? 'ok' : done >= THRESHOLDS.labelTarget ? 'ok' : 'act',
    nothingToDo: unlabelled === 0,
    summary: [
      unlabelled === 0
        ? 'No unlabelled AI mistakes in the last 14 days.'
        : `${unlabelled} unlabelled AI mistakes in 14 days; ${items.length} picked for this week (${done}/${THRESHOLDS.labelTarget} labelled so far).`,
      ...(spikeKey ? [`Spiking cluster: ${spikeKey} (${spiking[0].recent} in 7d vs ${spiking[0].previous} before).`] : []),
    ],
    numbers: { unlabelled14d: unlabelled, labelledThisWeek: done, picked: items.length, ...judgePrecision },
    items,
    progress: { done, target: THRESHOLDS.labelTarget },
  });
}

async function checkPendingRuleReviews(ctx: TuneupCheckContext): Promise<AiTuneupFindings> {
  const [pending, watches] = await Promise.all([
    q(
      ctx,
      sql`SELECT r.id, r.proposed_rule, r.rationale, r.confidence_score, r.mistake_cluster_key, r.created_at,
                 p.status AS replay_status, p.fail_fixed, p.fail_total, p.guard_regressed, p.guard_total, p.created_at AS replay_at
          FROM ai_learning_reviews r
          LEFT JOIN LATERAL (
            SELECT status, fail_fixed, fail_total, guard_regressed, guard_total, created_at
            FROM ai_rule_replays WHERE review_id = r.id ORDER BY created_at DESC LIMIT 1
          ) p ON true
          WHERE r.organization_id = ${ctx.orgId} AND r.status = 'pending'
          ORDER BY r.created_at ASC LIMIT 20`,
    ),
    q(
      ctx,
      sql`SELECT w.id, w.rule_id, w.cluster_key, w.verdict, w.verdict_reason, w.check_7d_at, w.updated_at, b.rule_name
          FROM ai_rule_watches w
          LEFT JOIN ai_behavior_rules b ON b.id = w.rule_id
          WHERE w.organization_id = ${ctx.orgId}
            AND ((w.verdict IN ('not_working', 'regressed') AND w.updated_at >= ${daysAgo(ctx, 28)})
                 OR (w.verdict = 'watching' AND w.check_7d_at IS NOT NULL AND w.check_7d_at < ${ts(ctx.now)}))
          ORDER BY w.updated_at DESC LIMIT 20`,
    ),
  ]);
  const hourAgo = ctx.now.getTime() - 3_600_000;
  const items = [
    ...pending.map((r) => ({
      type: 'proposal',
      id: r.id,
      label: trim(r.proposed_rule, 120) || 'Rule proposal',
      detail: trim(r.rationale, 160),
      proposedRule: trim(r.proposed_rule, 400),
      rationale: trim(r.rationale, 300),
      confidence: r.confidence_score,
      clusterKey: r.mistake_cluster_key,
      ageDays: Math.floor((ctx.now.getTime() - new Date(r.created_at).getTime()) / 86_400_000),
      replay: r.replay_status
        ? {
            status: r.replay_status,
            failFixed: n(r.fail_fixed),
            failTotal: n(r.fail_total),
            guardRegressed: n(r.guard_regressed),
            guardTotal: n(r.guard_total),
            stuck: r.replay_status === 'running' && new Date(r.replay_at).getTime() < hourAgo,
          }
        : null,
      choices: ['approve', 'reject', 'leave'],
    })),
    ...watches.map((w) => ({
      type: 'watch',
      id: w.id,
      label: `Rule watch: ${w.rule_name || w.rule_id} (${w.verdict})`,
      detail: trim(w.verdict_reason, 160),
      ruleId: w.rule_id,
      ruleName: w.rule_name,
      clusterKey: w.cluster_key,
      verdict: w.verdict,
      reason: trim(w.verdict_reason, 300),
      overdue: w.verdict === 'watching',
      choices: w.verdict === 'watching' ? ['watch_more'] : ['undo', 'watch_more'],
    })),
  ];
  const oldest = pending.length ? Math.max(...pending.map((r) => ctx.now.getTime() - new Date(r.created_at).getTime())) : 0;
  const flagged = watches.filter((w) => w.verdict !== 'watching').length;
  return makeFindings({
    severity: pending.length || flagged ? 'act' : watches.length ? 'watch' : 'ok',
    nothingToDo: pending.length === 0 && flagged === 0,
    summary: [
      `${pending.length} rule proposals pending${pending.length ? ` (oldest ${Math.floor(oldest / 86_400_000)} days)` : ''}.`,
      `${flagged} rule watches flagged not working / regressed; ${watches.length - flagged} watches past their 7-day check.`,
      'Replay numbers are not yet calibrated (roadmap R7): present them as "not yet trustworthy".',
    ],
    numbers: {
      pending: pending.length,
      oldestPendingDays: pending.length ? Math.floor(oldest / 86_400_000) : 0,
      flaggedWatches: flagged,
      overdueWatches: watches.length - flagged,
      replayCalibrated: 0,
    },
    items: items.slice(0, 5),
  });
}

async function checkProviderErrors(ctx: TuneupCheckContext): Promise<AiTuneupFindings> {
  const [[waiting], stats, cap] = await Promise.all([
    q(
      ctx,
      sql`SELECT count(*)::int AS waiting, min(coalesce(ai_paused_at, updated_at)) AS oldest
          FROM conversations
          WHERE organization_id = ${ctx.orgId} AND deleted_at IS NULL AND ai_status = 'paused_by_system'
            AND (escalation_category = 'api_failure' OR ai_pause_reason ILIKE 'AI provider unavailable%')`,
    ),
    ctx.monitoringStats ? ctx.monitoringStats().catch(() => null) : Promise.resolve(null),
    ctx.spendCap ? ctx.spendCap().catch(() => null) : Promise.resolve(null),
  ]);
  const waitingN = n(waiting?.waiting);
  const oldestH = waiting?.oldest ? Math.floor((ctx.now.getTime() - new Date(waiting.oldest).getTime()) / 3_600_000) : 0;
  // Failed calls are logged under their own operation type with metadata.failed = true; the cached
  // aggregation (getMonitoringStats) exposes that counter as `errors` in total and per operation.
  // No new usage-log scan here.
  const errorOps = (stats?.breakdown || []).filter((b) => n(b.errors) > 0);
  const errors = stats?.errors != null ? n(stats.errors) : errorOps.reduce((s, b) => s + n(b.errors), 0);
  const paused = !!cap?.pausedAt;
  return makeFindings({
    severity: waitingN > 0 || paused ? 'act' : errors > 0 ? 'watch' : 'ok',
    nothingToDo: waitingN === 0 && errors === 0 && !paused,
    summary: [
      waitingN ? `${waitingN} chats are waiting on the AI provider (oldest ${oldestH} h).` : 'No chats waiting on the AI provider.',
      errors ? `${errors} provider error / fallback calls in the monitoring window.` : 'No provider errors in the monitoring window.',
      paused ? `AI is paused by the daily spend cap since ${cap?.pausedAt}.` : 'Spend cap not tripped.',
    ],
    numbers: { waiting: waitingN, oldestWaitingHours: oldestH, providerErrors: errors, spendCapPaused: paused ? 1 : 0 },
    items: errorOps.map((b) => item(b.operation, `${b.operation}: ${n(b.errors)} failed of ${n(b.count)} calls`, { operation: b.operation, count: b.count, errors: n(b.errors) })),
    decisionNeeded: waitingN > 0,
  });
}

// ---- week 1: money & cache -----------------------------------------------------------------

async function checkMoneyAndCache(ctx: TuneupCheckContext): Promise<AiTuneupFindings> {
  // Nightly task: numbers come from the snapshot the scheduler wrote; never aggregate here.
  const usage = (ctx.nightly || {}) as Record<string, any>;
  const cap = ctx.spendCap ? await ctx.spendCap().catch(() => null) : null;
  const unavailable: string[] = [];
  const spend7 = usage.spend7d == null ? null : n(usage.spend7d);
  const spendPrev = usage.spendPrev7d == null ? null : n(usage.spendPrev7d);
  const capUsd = cap?.dailySpendCapUsd ?? null;
  const dailyAvg = spend7 == null ? null : spend7 / 7;
  const pacePct = capUsd && dailyAvg != null ? round((dailyAvg / capUsd) * 100, 1) : null;
  const cacheHit = usage.cacheHitPct == null ? null : n(usage.cacheHitPct);
  const cachePrev = usage.cacheHitPrevPct == null ? null : n(usage.cacheHitPrevPct);
  const costPerReply = usage.costPerReply == null ? null : n(usage.costPerReply);
  const costPerReplyPrev = usage.costPerReplyPrev == null ? null : n(usage.costPerReplyPrev);
  if (!ctx.usageColumns.has('turn_id')) unavailable.push('costPerReplyExact');
  if (!ctx.usageColumns.has('tools_hash')) unavailable.push('distinctToolArraysPerDay');
  if (!ctx.usageColumns.has('cache_created_tokens')) unavailable.push('cacheWriteSharePct');
  const costDelta = costPerReply != null && costPerReplyPrev ? round(((costPerReply - costPerReplyPrev) / costPerReplyPrev) * 100, 1) : null;
  const cacheDrop = cacheHit != null && cachePrev != null ? round(cachePrev - cacheHit, 1) : null;
  const noSnapshot = usage.computedAt == null;
  // AI money in credits only (customers never see USD).
  const rate = ctx.creditsPerUsd ?? 0;
  const cr = (usd: number | null | undefined) => {
    if (usd == null || !(rate > 0)) return '–';
    const v = usd * rate;
    const shown = v > 0 && v < 10 ? Math.max(0.1, Math.ceil(v * 10) / 10) : Math.ceil(v - 1e-9);
    return `${shown.toLocaleString('en-IN')} credits`;
  };
  const act = !noSnapshot && (capUsd == null || (pacePct != null && pacePct > 100));
  // Spec watch band: pace between 85% and 100% of the cap is watched, not decided.
  const paceWatch = !noSnapshot && pacePct != null && pacePct > THRESHOLDS.pacePctOfCap && pacePct <= 100;
  const watch =
    !noSnapshot &&
    (paceWatch || (cacheDrop != null && cacheDrop > THRESHOLDS.cacheDropPts) || (costDelta != null && costDelta > THRESHOLDS.costPerReplyFlagPct));
  const ok =
    !noSnapshot &&
    capUsd != null &&
    (pacePct ?? 0) <= THRESHOLDS.pacePctOfCap &&
    (cacheHit ?? 100) >= THRESHOLDS.cacheHitFloorPct &&
    (cacheDrop ?? 0) <= THRESHOLDS.cacheDropPts &&
    Math.abs(costDelta ?? 0) <= THRESHOLDS.costPerReplyOkPct;
  const summary = noSnapshot
    ? ['Numbers are computed once a night by the scheduler; no snapshot yet for this org.']
    : [
        `AI spend 7d ${cr(spend7 ?? 0)} vs ${cr(spendPrev ?? 0)} the week before; ${
          capUsd ? `pace ${pacePct}% of the ${cr(capUsd)}/day cap` : 'no daily spend cap set'
        }.`,
        `Cache hit on replies ${cacheHit ?? '–'}% (was ${cachePrev ?? '–'}%).`,
        `Cost per AI reply ${cr(costPerReply)} (was ${cr(costPerReplyPrev)})${
          ctx.usageColumns.has('turn_id') ? '' : ` — approximate, exact count ${AVAILABLE_AFTER_R2}`
        }.`,
        ...(usage.spikeDay ? [`Spike day ${usage.spikeDay}: ${cr(n(usage.spikeDaySpend))}, top operation ${usage.spikeDayTopOperation}.`] : []),
        ...(paceWatch ? [`Pace is between ${THRESHOLDS.pacePctOfCap}% and 100% of the cap: watched this week, no change asked.`] : []),
        ...(watch && !paceWatch ? ['Cache drop / cost rise is an engineering signal (roadmap R1/R3), reported, not decided.'] : []),
      ];
  const byModel: Array<Record<string, any>> = Array.isArray(usage.byModel) ? usage.byModel : [];
  return makeFindings({
    severity: act ? 'act' : watch ? 'watch' : 'ok',
    nothingToDo: ok && !watch,
    summary,
    // The cap question is asked only when there is no cap or the pace is over 100%.
    decisionNeeded: act,
    numbers: {
      spend7d: spend7,
      spendPrev7d: spendPrev,
      dailyCapUsd: capUsd,
      pacePctOfCap: pacePct,
      suggestedCapUsd: dailyAvg != null ? round(dailyAvg * 1.2, 2) : null,
      cacheHitPct: cacheHit,
      cacheHitPrevPct: cachePrev,
      costPerReply: costPerReply,
      costPerReplyPrev: costPerReplyPrev,
      costPerReplyDeltaPct: costDelta,
      distinctToolArraysPerDay: usage.distinctToolArraysPerDay ?? null,
      cacheWriteSharePct: usage.cacheWriteSharePct ?? null,
    },
    items: byModel.map((m) =>
      item(m.model, `${m.model} (${m.provider}): ${n(m.calls)} calls, ${cr(n(m.cost))}${m.costPerReply != null ? `, ${cr(n(m.costPerReply))} per reply` : ''}`, m),
    ),
    unavailable,
    nightly: true,
  });
}

async function checkOffersAndModels(ctx: TuneupCheckContext): Promise<AiTuneupFindings> {
  const offers = await q(
    ctx,
    sql`SELECT id, title, template_name, valid_until FROM template_offers
        WHERE organization_id = ${ctx.orgId} AND is_active = true AND valid_until IS NOT NULL
          AND valid_until < ${ts(new Date(ctx.now.getTime() + 7 * 86_400_000))}
        ORDER BY valid_until ASC LIMIT 20`,
  );
  // Model sunsets: no sourced list exists yet (MODEL_SUNSET lands with roadmap R3). Until then the
  // card reports models as information only and never opens on them.
  const items = offers.map((o) =>
    item(o.id, `Offer "${o.title}" (${o.template_name}) ${new Date(o.valid_until).getTime() < ctx.now.getTime() ? 'expired' : 'expires'} ${String(o.valid_until).slice(0, 10)}`, {
      type: 'offer',
      title: o.title,
      templateName: o.template_name,
      validUntil: o.valid_until,
      expired: new Date(o.valid_until).getTime() < ctx.now.getTime(),
      choices: ['extend', 'switch_off'],
    }),
  );
  return makeFindings({
    severity: offers.length ? 'act' : 'ok',
    nothingToDo: items.length === 0,
    summary: [
      offers.length ? `${offers.length} active offers expired or expiring within 7 days.` : 'No offers expiring.',
      'Model sunset dates are not tracked yet (roadmap R3): models are information only.',
      'Setup issues: ask get_ai_orchestration_status (information only).',
    ],
    numbers: { expiringOffers: offers.length, sunsetModels: 0 },
    items,
  });
}

async function checkCatalogueGaps(ctx: TuneupCheckContext): Promise<AiTuneupFindings> {
  const discovery = resolveProductDiscoverySettings(ctx.orgSettings?.productDiscovery);
  const [misses, [noPrice], [noMedia], trend] = await Promise.all([
    q(
      ctx,
      sql`SELECT m.name_key, (array_agg(m.name ORDER BY m.created_at DESC))[1] AS name,
                 count(*)::int AS asks, count(DISTINCT m.conversation_id)::int AS customers
          FROM product_demand_misses m
          LEFT JOIN product_demand_ignores i ON i.organization_id = m.organization_id AND i.name_key = m.name_key
          WHERE m.organization_id = ${ctx.orgId} AND m.created_at >= ${daysAgo(ctx, 28)} AND i.name_key IS NULL
          GROUP BY m.name_key ORDER BY 4 DESC, 3 DESC LIMIT 10`,
    ),
    q(
      ctx,
      sql`SELECT count(*)::int AS products FROM products
          WHERE organization_id = ${ctx.orgId} AND deleted_at IS NULL AND is_active = true AND coalesce(base_price, 0) <= 0`,
    ),
    q(
      ctx,
      sql`SELECT count(*)::int AS products FROM products p
          WHERE p.organization_id = ${ctx.orgId} AND p.deleted_at IS NULL AND p.is_active = true
            AND NOT EXISTS (SELECT 1 FROM product_media pm WHERE pm.product_id = p.id)`,
    ),
    // Product search trend (AI Orchestration → Product Discovery): zero results and checked accuracy.
    productSearchWeeklyTrend(ctx.db, ctx.orgId, 6, ctx.now).catch(() => []),
  ]);
  const week = trend[0];
  const drops = detectDrops(trend, discovery.alertDropPoints);
  const items = [
    ...misses.map((m) =>
      item(`missing:${m.name_key}`, `Missing product "${m.name}": asked ${n(m.asks)} times by ${n(m.customers)} customers`, {
        type: 'missing_product',
        nameKey: m.name_key,
        name: m.name,
        asks: m.asks,
        customers: m.customers,
        choices: ['fill', 'leave'],
      }),
    ),
    ...(n(noPrice?.products)
      ? [item('products_without_price', `${n(noPrice.products)} active products without a price`, { type: 'products_without_price', count: n(noPrice.products), choices: ['fill', 'leave'] })]
      : []),
    ...(n(noMedia?.products)
      ? [item('products_without_photo', `${n(noMedia.products)} active products without a photo`, { type: 'products_without_photo', count: n(noMedia.products), choices: ['fill', 'leave'] })]
      : []),
    ...drops.map((d) =>
      item(
        `search_drop:${d.metric}`,
        d.metric === 'accuracy'
          ? `Product search accuracy fell to ${d.now}% (was ${d.before}%): check recent searches`
          : `Searches that found something fell to ${d.now}% (was ${d.before}%): add synonyms or items`,
        { type: 'search_drop', metric: d.metric, now: d.now, before: d.before, choices: ['fill', 'leave'] },
      ),
    ),
  ];
  return makeFindings({
    severity: items.length ? 'act' : 'ok',
    nothingToDo: items.length === 0,
    summary: [
      `${misses.length} products customers asked for that the catalogue lacks (28d).`,
      `${n(noPrice?.products)} active products without a price; ${n(noMedia?.products)} without a photo.`,
      week
        ? `Product search this week: ${week.searches} searches, ${week.zeroResultPct ?? 0}% found nothing; ${week.labelled} checked, ${week.rightPct ?? '-'}% right.`
        : 'No product searches logged this week.',
    ],
    numbers: {
      missingProducts: misses.length,
      productsWithoutPrice: n(noPrice?.products),
      productsWithoutPhoto: n(noMedia?.products),
      searchesThisWeek: week?.searches ?? 0,
      zeroResultPct: week?.zeroResultPct ?? null,
      checkedRightPct: week?.rightPct ?? null,
    },
    items,
  });
}

// ---- week 2: mistakes & judge ---------------------------------------------------------------

async function checkJudgePrecision(ctx: TuneupCheckContext): Promise<AiTuneupFindings> {
  const rows = await q(
    ctx,
    sql`SELECT coalesce(cluster_key, '(none)') AS cluster_key, max(rule_id::text) AS rule_id,
               count(*)::int AS reviewed, count(*) FILTER (WHERE review_verdict = 'false_positive')::int AS false_positive
        FROM ai_mistakes
        WHERE organization_id = ${ctx.orgId} AND source = 'validate_block' AND reviewed_at IS NOT NULL
        GROUP BY 1 ORDER BY 3 DESC LIMIT 30`,
  );
  const scored = rows.map((r) => ({
    clusterKey: r.cluster_key,
    ruleId: r.rule_id,
    reviewed: n(r.reviewed),
    falseBlockPct: pct(n(r.false_positive), n(r.reviewed)),
  }));
  const flagged = scored.filter(
    (s) => s.reviewed >= THRESHOLDS.judgeMinLabels && (s.falseBlockPct ?? 0) >= THRESHOLDS.judgeFalseBlockFlagPct,
  );
  const totalReviewed = scored.reduce((s, r) => s + r.reviewed, 0);
  return makeFindings({
    severity: flagged.length ? 'act' : totalReviewed < THRESHOLDS.judgeMinLabels ? 'watch' : 'ok',
    nothingToDo: flagged.length === 0 && totalReviewed >= THRESHOLDS.judgeMinLabels,
    summary: flagged.length
      ? [`${flagged.length} validator rules block real replies too often (>= ${THRESHOLDS.judgeFalseBlockFlagPct}% labelled "not a mistake").`]
      : totalReviewed < THRESHOLDS.judgeMinLabels
        ? [`Not enough labels yet (${totalReviewed}/${THRESHOLDS.judgeMinLabels}); keep labelling in label_mistakes.`]
        : ['No validator rule is over the false-block threshold.'],
    numbers: { labelledBlocks: totalReviewed, flaggedRules: flagged.length },
    items: flagged
      .slice(0, 3)
      .map((f) => item(f.ruleId ?? f.clusterKey, `Validator rule ${f.clusterKey}: ${f.falseBlockPct}% of ${f.reviewed} labelled blocks were not mistakes`, { ...f, choices: ['keep', 'soften', 'off'] })),
  });
}

async function checkNewMistakeCluster(ctx: TuneupCheckContext): Promise<AiTuneupFindings> {
  const rows = await q(
    ctx,
    sql`SELECT coalesce(cluster_key, '(none)') AS cluster_key,
               count(*) FILTER (WHERE created_at >= ${daysAgo(ctx, 7)})::int AS recent,
               count(*) FILTER (WHERE created_at < ${daysAgo(ctx, 7)})::int AS previous,
               count(*) FILTER (WHERE review_verdict = 'confirmed')::int AS confirmed,
               count(review_id)::int AS linked,
               (array_agg(id ORDER BY created_at DESC))[1:3] AS sample_ids
        FROM ai_mistakes
        WHERE organization_id = ${ctx.orgId} AND created_at >= ${daysAgo(ctx, 14)} AND cluster_key IS NOT NULL
        GROUP BY 1
        HAVING count(*) FILTER (WHERE created_at >= ${daysAgo(ctx, 7)}) >= 5
           AND count(*) FILTER (WHERE created_at >= ${daysAgo(ctx, 7)}) >= 2 * count(*) FILTER (WHERE created_at < ${daysAgo(ctx, 7)})
           AND count(review_id) = 0
           AND count(*) FILTER (WHERE review_verdict = 'confirmed') >= 3
        ORDER BY 2 DESC LIMIT 3`,
  );
  const top = rows[0];
  return makeFindings({
    severity: top ? 'act' : 'ok',
    nothingToDo: !top,
    summary: top
      ? [`Biggest new cluster: ${top.cluster_key} — ${top.recent} in 7d vs ${top.previous} before, ${top.confirmed} confirmed by the owner, no proposal yet.`]
      : ['No new mistake cluster spiking with confirmed labels and no proposal.'],
    numbers: { clusters: rows.length, topRecent: top ? n(top.recent) : 0, topConfirmed: top ? n(top.confirmed) : 0 },
    items: rows.map((r) =>
      item(r.cluster_key, `Cluster ${r.cluster_key}: ${n(r.recent)} in 7d vs ${n(r.previous)} before, ${n(r.confirmed)} confirmed`, {
        clusterKey: r.cluster_key,
        recent: r.recent,
        previous: r.previous,
        confirmed: r.confirmed,
        sampleIds: r.sample_ids,
      }),
    ),
  });
}

async function checkPromptHygiene(ctx: TuneupCheckContext): Promise<AiTuneupFindings> {
  const [[core], maxCore] = await Promise.all([
    q(
      ctx,
      sql`SELECT count(*)::int AS rules, coalesce(sum(length(content)), 0)::int AS chars
          FROM ai_behavior_rules
          WHERE organization_id = ${ctx.orgId} AND is_active = true AND is_core_rule = true`,
    ),
    ctx.maxCoreRules ? ctx.maxCoreRules().catch(() => 25) : Promise.resolve(25),
  ]);
  const rules = n(core?.rules);
  const over = rules > maxCore;
  return makeFindings({
    severity: over ? 'act' : 'ok',
    // Conflict pairs come from check_rule_conflicts (costly, agent-driven); the SQL part only
    // closes the task when the rule count is under the cap. The owner question is one choice for
    // the whole set (trim / keep), so the card can be decided on the web without pair rows.
    nothingToDo: !over,
    summary: [
      `${rules} always-on rules (${n(core?.chars)} characters) against a budget of ${maxCore}.`,
      'Conflicting pairs: run check_rule_conflicts only with the owner\'s yes (costly); put the pair ids in the decision note.',
      'Unused-rule lists are not shown: rulesApplied is not recorded in decision traces yet.',
    ],
    numbers: { alwaysOnRules: rules, alwaysOnChars: n(core?.chars), maxCoreRules: maxCore, overBudgetBy: Math.max(0, rules - maxCore) },
    items: [],
    decisionNeeded: over,
  });
}

// ---- week 3: conversations -----------------------------------------------------------------

async function checkHandoffHealth(ctx: TuneupCheckContext): Promise<AiTuneupFindings> {
  const ignoreWords: string[] = Array.isArray(ctx.orgSettings?.pausedReplyIgnoreWords)
    ? (ctx.orgSettings.pausedReplyIgnoreWords as unknown[]).map((w) => String(w).toLowerCase())
    : [];
  // "Human reply" means a person (HUMAN_AGENT_WHERE): the bot's holding text, template sends and
  // MCP sends are also sender_type 'user' and must not count as the team answering.
  const [[esc], stale, [noise], tokens] = await Promise.all([
    q(
      ctx,
      sql`SELECT count(*)::int AS opened,
                 count(*) FILTER (WHERE NOT EXISTS (
                   SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND ${HUMAN_AGENT_WHERE}
                     AND m.created_at > c.escalated_at))::int AS no_human_reply
          FROM conversations c
          WHERE c.organization_id = ${ctx.orgId} AND c.deleted_at IS NULL AND c.escalated_at >= ${daysAgo(ctx, 7)}`,
    ),
    q(
      ctx,
      sql`SELECT c.id, c.customer_phone, c.ai_status, c.ai_pause_reason, c.active_lead_id, c.assigned_user_id,
                 coalesce(c.ai_paused_at, c.escalated_at, c.updated_at) AS paused_at
          FROM conversations c
          WHERE c.organization_id = ${ctx.orgId} AND c.deleted_at IS NULL
            AND c.ai_status IN ('paused_by_human', 'paused_by_system')
            AND coalesce(c.ai_paused_at, c.escalated_at, c.updated_at) < ${daysAgo(ctx, 2)}
            AND NOT EXISTS (
              SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND ${HUMAN_AGENT_WHERE}
                AND m.created_at > coalesce(c.ai_paused_at, c.escalated_at, c.updated_at))
          ORDER BY paused_at ASC LIMIT 50`,
    ),
    q(
      ctx,
      sql`SELECT count(*)::int AS total,
                 count(*) FILTER (WHERE completed_at IS NOT NULL AND completed_at - created_at < interval '10 minutes')::int AS quick
          FROM tasks
          WHERE organization_id = ${ctx.orgId} AND source = 'customer_reply_while_paused' AND created_at >= ${daysAgo(ctx, 7)}`,
    ),
    // Ignore-word candidates come from the customer text that opened each quickly-closed task:
    // metadata.triggerText when the producer stores it, else the last inbound message before the
    // task. Never the task's fixed description (that would suggest "customer", "replied", …).
    q(
      ctx,
      sql`SELECT lower(w) AS token, count(*)::int AS hits
          FROM tasks t,
               LATERAL regexp_split_to_table(coalesce(
                 nullif(t.metadata->>'triggerText', ''),
                 (SELECT c.content FROM messages c
                    WHERE c.conversation_id = t.conversation_id AND c.sender_type = 'customer' AND c.deleted_at IS NULL
                      AND c.created_at <= t.created_at ORDER BY c.created_at DESC LIMIT 1),
                 ''), '\\s+') AS w
          WHERE t.organization_id = ${ctx.orgId} AND t.source = 'customer_reply_while_paused' AND t.created_at >= ${daysAgo(ctx, 7)}
            AND t.completed_at IS NOT NULL AND t.completed_at - t.created_at < interval '10 minutes'
            AND length(w) BETWEEN 3 AND 20
            AND NOT EXISTS (SELECT 1 FROM products p WHERE p.organization_id = ${ctx.orgId} AND p.deleted_at IS NULL AND lower(p.name) = lower(w))
          GROUP BY 1 ORDER BY 2 DESC LIMIT 25`,
    ),
  ]);
  const noReplyPct = pct(n(esc?.no_human_reply), n(esc?.opened));
  const noisePct = pct(n(noise?.quick), n(noise?.total));
  const suggested = tokens.filter((t) => !ignoreWords.includes(String(t.token))).slice(0, 10);
  const items = [
    ...stale.slice(0, 10).map((s) =>
      item(s.id, `Chat paused since ${String(s.paused_at).slice(0, 10)} (${s.ai_status}${s.ai_pause_reason ? `: ${trim(s.ai_pause_reason, 60)}` : ''})${s.assigned_user_id ? '' : ', unassigned'}`, {
        type: 'stale_chat',
        conversationId: s.id,
        leadId: s.active_lead_id,
        assignedUserId: s.assigned_user_id,
        aiStatus: s.ai_status,
        pauseReason: s.ai_pause_reason,
        pausedAt: s.paused_at,
        choices: ['resume_ai', 'assign', 'leave'],
      }),
    ),
    ...suggested
      .slice(0, 5)
      .map((t) => item(`word:${t.token}`, `Ignore word "${t.token}" (${n(t.hits)} noise tasks)`, { type: 'ignore_word', token: t.token, hits: t.hits, choices: ['add_ignore_word', 'leave'] })),
  ];
  const act = stale.length > 0 || (noReplyPct ?? 0) >= THRESHOLDS.noReplySharePct || (noisePct ?? 0) >= THRESHOLDS.pausedNoisePct;
  return makeFindings({
    severity: act ? 'act' : 'ok',
    nothingToDo: !act,
    summary: [
      `${n(esc?.opened)} escalations in 7d, ${noReplyPct ?? 0}% without a human reply.`,
      `${stale.length} chats paused > 48 h with no human message.`,
      `${n(noise?.total)} paused-chat reply tasks, ${noisePct ?? 0}% closed within 10 minutes (noise).`,
    ],
    numbers: {
      escalations7d: n(esc?.opened),
      noHumanReplyPct: noReplyPct,
      staleChats: stale.length,
      pausedReplyTasks: n(noise?.total),
      noisePct,
      suggestedIgnoreWords: suggested.length,
    },
    items: items.slice(0, 15),
  });
}

async function checkLanguageRegister(ctx: TuneupCheckContext): Promise<AiTuneupFindings> {
  // Nightly task: the scheduler sampled AI replies and wrote the counts to the snapshot.
  const lang = ((ctx.nightly || {}) as Record<string, any>).language as Record<string, any> | undefined;
  if (!lang || lang.sampled == null) {
    return makeFindings({
      severity: 'ok',
      nothingToDo: false,
      summary: ['Reply language numbers are computed once a night by the scheduler; no snapshot yet.'],
      numbers: { sampled: null, scriptMismatchPct: null, registerDefectionPct: null },
      items: [],
      unavailable: ctx.usageColumns.has('language') ? [] : ['languageFromUsageLog'],
      nightly: true,
    });
  }
  const mismatchPct = pct(n(lang.scriptMismatch), n(lang.sampled));
  const defectionPct = pct(n(lang.registerDefection), n(lang.hinglish));
  const ok = (mismatchPct ?? 0) < THRESHOLDS.scriptMismatchPct && (defectionPct ?? 0) < THRESHOLDS.registerDefectionPct;
  const examples: Array<Record<string, unknown>> = Array.isArray(lang.examples) ? lang.examples : [];
  return makeFindings({
    severity: ok ? 'ok' : 'watch',
    nothingToDo: ok && examples.length === 0,
    summary: [
      `${n(lang.sampled)} AI replies sampled (7d): ${mismatchPct ?? 0}% wrong script, ${defectionPct ?? 0}% of Hinglish replies read as plain English.`,
      `Languages used: ${Object.entries(lang.byLanguage || {})
        .map(([k, v]) => `${k} ${v}`)
        .join(', ') || 'none recorded'}.`,
    ],
    numbers: {
      sampled: n(lang.sampled),
      scriptMismatchPct: mismatchPct,
      registerDefectionPct: defectionPct,
      hinglishReplies: n(lang.hinglish),
    },
    items: examples
      .slice(0, 3)
      .map((e) => item(e.conversationId ?? e.language, `${String(e.language)}: "${trim(e.agentReply, 100)}"`, { ...e, choices: ['approve', 'leave'] })),
    // Nothing to approve without an example exchange.
    decisionNeeded: examples.length > 0,
    unavailable: ctx.usageColumns.has('language') ? [] : ['languageFromUsageLog'],
    nightly: true,
  });
}

async function checkFollowupEffect(ctx: TuneupCheckContext): Promise<AiTuneupFindings> {
  const policy = ((ctx.orgSettings?.aiSettings || {}) as Record<string, any>).followupPolicy || {};
  const pauseHours = n(policy.agentContactPauseHours);
  const [attempts, [stops], [fallbacks], [breaches]] = await Promise.all([
    q(
      ctx,
      sql`WITH sent AS (
            SELECT f.id, f.lead_id, f.conversation_id, coalesce(f.completed_at, f.due_at) AS sent_at,
                   row_number() OVER (PARTITION BY f.lead_id ORDER BY coalesce(f.completed_at, f.due_at)) AS attempt
            FROM lead_followups f
            WHERE f.organization_id = ${ctx.orgId} AND f.type IN ('ai_initiated', 'rule_triggered')
              AND f.status IN ('sent', 'responded', 'completed')
              AND coalesce(f.completed_at, f.due_at) >= ${daysAgo(ctx, 28)} AND coalesce(f.completed_at, f.due_at) < ${daysAgo(ctx, 2)}
          )
          SELECT least(attempt, 3) AS attempt_bucket, count(*)::int AS sent,
                 count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM messages m WHERE m.conversation_id = sent.conversation_id AND m.sender_type = 'customer'
                     AND m.deleted_at IS NULL AND m.created_at > sent.sent_at AND m.created_at < sent.sent_at + interval '48 hours'))::int AS replied
          FROM sent GROUP BY 1 ORDER BY 1`,
    ),
    q(
      ctx,
      sql`SELECT count(*)::int AS stops FROM messages m
          JOIN conversations c ON c.id = m.conversation_id
          WHERE c.organization_id = ${ctx.orgId} AND m.sender_type = 'customer' AND m.deleted_at IS NULL
            AND m.created_at >= ${daysAgo(ctx, 28)} AND m.content ~* '^\\s*(stop|unsubscribe|mat bhejo|band karo)\\b'`,
    ),
    q(
      ctx,
      sql`SELECT count(*)::int AS sent FROM followup_fallbacks
          WHERE organization_id = ${ctx.orgId} AND created_at >= ${daysAgo(ctx, 28)}`,
    ),
    pauseHours > 0
      ? q(
          ctx,
          sql`SELECT count(*)::int AS breaches FROM lead_followups f
              WHERE f.organization_id = ${ctx.orgId} AND f.type IN ('ai_initiated', 'rule_triggered')
                AND f.status IN ('sent', 'responded', 'completed') AND f.completed_at >= ${daysAgo(ctx, 28)}
                AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = f.conversation_id AND ${HUMAN_AGENT_WHERE}
                              AND m.created_at > f.completed_at - make_interval(hours => ${pauseHours}) AND m.created_at < f.completed_at)`,
        )
      : Promise.resolve([{ breaches: 0 }]),
  ]);
  const byAttempt = attempts.map((a) => ({ attempt: n(a.attempt_bucket), sent: n(a.sent), replied: n(a.replied), replyPct: pct(n(a.replied), n(a.sent)) }));
  const a3 = byAttempt.find((a) => a.attempt === 3);
  const a3Pct = a3?.replyPct ?? null;
  const breachN = n(breaches?.breaches);
  const lowA3 = a3 != null && a3.sent >= 20 && (a3Pct ?? 0) < THRESHOLDS.followupAttempt3ReplyFloorPct;
  return makeFindings({
    // The ladder question is asked only on a low attempt-3+ reply rate; pause breaches are
    // reported as information (watch) for engineering, not decided by the owner.
    severity: lowA3 ? 'act' : breachN > 0 ? 'watch' : 'ok',
    nothingToDo: !lowA3 && breachN === 0,
    decisionNeeded: lowA3,
    summary: [
      byAttempt.length
        ? `Reply within 48 h: ${byAttempt.map((a) => `attempt ${a.attempt === 3 ? '3+' : a.attempt} ${a.replyPct ?? 0}% (${a.sent})`).join(', ')}.`
        : 'No AI follow-ups sent in the last 28 days.',
      `${n(stops?.stops)} STOP / opt-out messages; ${n(fallbacks?.sent)} DoubleTick fallbacks; ${breachN} sends inside the agent-contact pause${breachN ? ' (information: a send after a human contact, not an owner decision)' : ''}.`,
    ],
    numbers: {
      attempt3PlusReplyPct: a3Pct,
      attempt3PlusSent: a3?.sent ?? 0,
      stops: n(stops?.stops),
      fallbacksSent: n(fallbacks?.sent),
      pauseBreaches: breachN,
      maxAttempts: n(policy.maxAttempts) || null,
    },
    items: byAttempt.map((a) => item(`attempt:${a.attempt}`, `Attempt ${a.attempt === 3 ? '3+' : a.attempt}: ${a.replyPct ?? 0}% replied within 48 h (${a.sent} sent)`, a)),
  });
}

// ---- week 4: segments, pipeline, calls -------------------------------------------------------

async function checkSegmentAccuracy(ctx: TuneupCheckContext): Promise<AiTuneupFindings> {
  const [pairs, [unseg], [hasSource]] = await Promise.all([
    q(
      ctx,
      sql`WITH ai_sets AS (
            SELECT a.lead_id, a.metadata->>'fromType' AS from_type, a.metadata->>'toType' AS to_type, a.created_at
            FROM lead_activities a
            WHERE a.organization_id = ${ctx.orgId} AND a.type = 'lead_type_change'
              AND a.metadata->>'source' = 'ai_classifier' AND a.created_at >= ${daysAgo(ctx, 28)}
          ), corrected AS (
            SELECT s.*, h.metadata->>'toType' AS corrected_to
            FROM ai_sets s
            LEFT JOIN LATERAL (
              SELECT metadata FROM lead_activities h
              WHERE h.lead_id = s.lead_id AND h.type = 'lead_type_change' AND h.created_at > s.created_at
                AND h.created_at < s.created_at + interval '14 days'
                AND coalesce(h.metadata->>'source', 'user') <> 'ai_classifier'
              ORDER BY h.created_at ASC LIMIT 1
            ) h ON true
          )
          SELECT to_type AS ai_type, corrected_to, count(*)::int AS n,
                 (array_agg(lead_id ORDER BY created_at DESC))[1:3] AS lead_ids
          FROM corrected GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 20`,
    ),
    q(
      ctx,
      sql`SELECT count(*)::int AS active, count(*) FILTER (WHERE l.segment_id IS NULL)::int AS unsegmented
          FROM leads l LEFT JOIN lead_stages s ON s.id = l.stage_id
          WHERE l.organization_id = ${ctx.orgId} AND l.deleted_at IS NULL AND coalesce(s.kind, 'open') = 'open'`,
    ),
    q(
      ctx,
      sql`SELECT count(*)::int AS tagged FROM lead_activities
          WHERE organization_id = ${ctx.orgId} AND type = 'lead_type_change' AND metadata ? 'source' AND created_at >= ${daysAgo(ctx, 28)}`,
    ),
  ]);
  const total = pairs.reduce((s, p) => s + n(p.n), 0);
  const corrected = pairs.filter((p) => p.corrected_to).reduce((s, p) => s + n(p.n), 0);
  const correctionPct = pct(corrected, total);
  const unsegPct = pct(n(unseg?.unsegmented), n(unseg?.active));
  const sourceTagged = n(hasSource?.tagged) > 0;
  const topPairs = pairs.filter((p) => p.corrected_to).slice(0, 2);
  const act = (correctionPct ?? 0) >= THRESHOLDS.segmentCorrectionFlagPct || (unsegPct ?? 0) >= THRESHOLDS.unsegmentedFlagPct;
  return makeFindings({
    severity: act ? 'act' : 'ok',
    nothingToDo: !act,
    summary: [
      sourceTagged
        ? `${total} AI customer-type sets in 28d, ${correctionPct ?? 0}% corrected by staff within 14 days.`
        : 'Customer-type changes carry no source tag yet (leads.service writes it after this release); AI sets cannot be separated from staff edits.',
      `${n(unseg?.unsegmented)} of ${n(unseg?.active)} active leads (${unsegPct ?? 0}%) have no customer type.`,
    ],
    numbers: { aiSets: total, corrected, correctionPct, activeLeads: n(unseg?.active), unsegmented: n(unseg?.unsegmented), unsegmentedPct: unsegPct },
    items: topPairs.map((p) =>
      item(`${p.ai_type}->${p.corrected_to}`, `AI set "${p.ai_type}", staff corrected to "${p.corrected_to}" (${n(p.n)} leads)`, {
        aiType: p.ai_type,
        correctedTo: p.corrected_to,
        n: p.n,
        leadIds: p.lead_ids,
        choices: ['approve', 'leave'],
      }),
    ),
    unavailable: sourceTagged ? [] : ['aiSets'],
  });
}

async function checkStageRuleReverts(ctx: TuneupCheckContext): Promise<AiTuneupFindings> {
  // Auto moves (StageProgressionService) carry fromSlug/toSlug; staff moves (leads.service, ops
  // forms) carry fromStageId/toStageId. A revert is a non-auto move back to the auto move's
  // from-stage, so the from-slug is resolved to the org's stage id and both keys are compared.
  const rows = await q(
    ctx,
    sql`WITH auto AS (
          SELECT a.lead_id, a.metadata->>'ruleId' AS rule_id, a.metadata->>'fromSlug' AS from_slug, a.metadata->>'toSlug' AS to_slug, a.created_at,
                 fs.id::text AS from_stage_id
          FROM lead_activities a
          LEFT JOIN lead_stages fs ON fs.organization_id = a.organization_id AND fs.slug = a.metadata->>'fromSlug'
          WHERE a.organization_id = ${ctx.orgId} AND a.type = 'stage_change'
            AND a.metadata->>'source' = 'auto_progression' AND a.created_at >= ${daysAgo(ctx, 28)}
        )
        SELECT rule_id, to_slug, count(*)::int AS moves,
               count(*) FILTER (WHERE EXISTS (
                 SELECT 1 FROM lead_activities b
                 WHERE b.lead_id = auto.lead_id AND b.type = 'stage_change' AND b.created_at > auto.created_at
                   AND b.created_at < auto.created_at + interval '7 days'
                   AND coalesce(b.metadata->>'source', '') <> 'auto_progression'
                   AND ((auto.from_stage_id IS NOT NULL AND b.metadata->>'toStageId' = auto.from_stage_id)
                        OR (auto.from_slug IS NOT NULL AND b.metadata->>'toSlug' = auto.from_slug))))::int AS reverted
        FROM auto GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 20`,
  );
  const scored = rows.map((r) => ({ ruleId: r.rule_id, toSlug: r.to_slug, moves: n(r.moves), reverted: n(r.reverted), revertPct: pct(n(r.reverted), n(r.moves)) }));
  const flagged = scored.filter((s) => s.moves >= THRESHOLDS.stageRevertMinN && (s.revertPct ?? 0) > THRESHOLDS.stageRevertFlagPct);
  return makeFindings({
    severity: flagged.length ? 'act' : 'ok',
    nothingToDo: flagged.length === 0,
    summary: [
      `${scored.reduce((s, r) => s + r.moves, 0)} automatic stage moves in 28d across ${scored.length} rules.`,
      flagged.length ? `${flagged.length} rules get reverted by staff more than ${THRESHOLDS.stageRevertFlagPct}% of the time.` : 'No rule over the revert threshold.',
    ],
    numbers: { autoMoves: scored.reduce((s, r) => s + r.moves, 0), rules: scored.length, flaggedRules: flagged.length },
    items: flagged
      .slice(0, 3)
      .map((f) => item(f.ruleId ?? f.toSlug, `Rule to "${f.toSlug}": ${f.reverted} of ${f.moves} moves reverted (${f.revertPct}%)`, { ...f, choices: ['require_exit', 'raise_confidence', 'switch_off'] })),
  });
}

async function checkCallTranscripts(ctx: TuneupCheckContext): Promise<AiTuneupFindings> {
  const [[stats], [gold], pick] = await Promise.all([
    q(
      ctx,
      sql`SELECT count(*)::int AS recordings28d,
                 count(*) FILTER (WHERE m.created_at >= ${daysAgo(ctx, 7)})::int AS recordings7d,
                 count(*) FILTER (WHERE m.created_at >= ${daysAgo(ctx, 7)} AND coalesce(m.metadata->>'transcript', '') <> '')::int AS transcribed7d,
                 count(*) FILTER (WHERE m.created_at >= ${daysAgo(ctx, 7)} AND m.metadata->>'transcript' ~ ${DEVANAGARI_PG_PATTERN})::int AS devanagari7d,
                 count(*) FILTER (WHERE m.created_at >= ${daysAgo(ctx, 7)} AND coalesce(m.metadata->>'transcript', '') <> '' AND m.metadata->>'transcript' !~ '(?n)^[A-Za-z ]{2,30}:')::int AS no_speaker7d,
                 count(*) FILTER (WHERE m.created_at >= ${daysAgo(ctx, 7)} AND coalesce(m.metadata->>'transcript', '') <> '' AND coalesce((m.metadata->>'durationSeconds')::numeric, 0) < 12)::int AS short_transcribed7d
          FROM messages m
          WHERE m.organization_id = ${ctx.orgId} AND m.deleted_at IS NULL AND m.is_internal = true
            AND coalesce(m.metadata->>'isCallRecording', 'false') = 'true' AND m.created_at >= ${daysAgo(ctx, 28)}`,
    ),
    q(
      ctx,
      sql`SELECT count(*)::int AS corrected FROM messages m
          WHERE m.organization_id = ${ctx.orgId} AND m.deleted_at IS NULL AND m.is_internal = true
            AND coalesce(m.metadata->>'isCallRecording', 'false') = 'true' AND m.metadata->>'transcriptionSource' = 'human'`,
    ),
    q(
      ctx,
      sql`SELECT m.id, m.conversation_id, c.active_lead_id, s.name AS stage, (m.metadata->>'durationSeconds')::numeric AS duration,
                 left(m.metadata->>'transcript', 400) AS transcript_head
          FROM messages m
          JOIN conversations c ON c.id = m.conversation_id
          LEFT JOIN leads l ON l.id = c.active_lead_id
          LEFT JOIN lead_stages s ON s.id = l.stage_id
          WHERE m.organization_id = ${ctx.orgId} AND m.deleted_at IS NULL AND m.is_internal = true
            AND coalesce(m.metadata->>'isCallRecording', 'false') = 'true' AND m.created_at >= ${daysAgo(ctx, 7)}
            AND coalesce(m.metadata->>'transcript', '') <> '' AND coalesce(m.metadata->>'transcriptionSource', '') <> 'human'
            AND coalesce((m.metadata->>'durationSeconds')::numeric, 0) >= 60
            AND coalesce(s.kind, 'open') = 'open'
          ORDER BY (s.counts_as_qualified IS TRUE) DESC, m.created_at DESC LIMIT 1`,
    ),
  ]);
  const transcriptionOff = ((ctx.orgSettings?.aiSettings || {}) as Record<string, any>).callTranscription === false;
  const rec28 = n(stats?.recordings28d);
  const nothing = rec28 === 0 || transcriptionOff;
  const devPct = pct(n(stats?.devanagari7d), n(stats?.transcribed7d));
  return makeFindings({
    severity: nothing ? 'ok' : pick.length ? 'act' : 'watch',
    nothingToDo: nothing,
    summary: nothing
      ? [transcriptionOff ? 'Call transcription is off for this org.' : 'No call recordings in the last 28 days.']
      : [
          `${n(stats?.recordings7d)} recordings in 7d, ${n(stats?.transcribed7d)} transcribed; ${devPct ?? 0}% in Devanagari, ${n(stats?.no_speaker7d)} without speaker labels, ${n(stats?.short_transcribed7d)} under 12 s transcribed.`,
          pick.length ? 'One call picked for a human correction this week.' : 'No call >= 60 s from an open stage left to correct this week.',
        ],
    numbers: {
      recordings28d: rec28,
      recordings7d: n(stats?.recordings7d),
      transcribed7d: n(stats?.transcribed7d),
      devanagariPct: devPct,
      noSpeakerLabels7d: n(stats?.no_speaker7d),
      shortTranscribed7d: n(stats?.short_transcribed7d),
      goldTranscripts: n(gold?.corrected),
    },
    items: pick.map((p) =>
      item(p.id, `Call of ${Math.round(n(p.duration))} s${p.stage ? ` (stage ${p.stage})` : ''}: "${trim(p.transcript_head, 100)}"`, {
        noteId: p.id,
        conversationId: p.conversation_id,
        leadId: p.active_lead_id,
        stage: p.stage,
        durationSeconds: n(p.duration),
        transcriptHead: p.transcript_head,
        choices: ['fill', 'leave'],
      }),
    ),
    decisionNeeded: !nothing && pick.length > 0,
    progress: nothing ? undefined : { done: n(gold?.corrected), target: THRESHOLDS.goldTranscriptTarget },
  });
}

// ---- catalogue -------------------------------------------------------------------------------

const C = (key: string, label: string) => ({ key, label });

export const AI_TUNEUP_CATALOGUE: TuneupTaskDef[] = [
  {
    key: 'label_mistakes',
    kind: 'always_on',
    week: 0,
    position: 1,
    estimatedMinutes: 10,
    title: 'Label 15 AI mistakes',
    why: 'Owner labels make validator precision per rule measurable before any rule is touched.',
    ownerPart: {
      questionKey: 'label_mistakes',
      question: 'Was this a real mistake?',
      choices: [C('confirmed', 'Confirmed'), C('false_positive', 'Not a mistake'), C('unsure', 'Unsure')],
      perItem: true,
      maxItems: 15,
    },
    mcpTools: [{ name: 'list_ai_mistakes' }, { name: 'get_messages' }, { name: 'update_ai_mistake', write: true }],
    steps: [
      'Show each item as "customer said … / AI replied …" with the description.',
      'Take Confirmed / Not a mistake / Unsure per item; record with decide_ai_tuneup_task (items).',
      'One update_ai_mistake(reviewVerdict) per labelled item; stop at 15 or when the owner stops.',
    ],
    autoCloseWhen: 'No unlabelled AI mistakes in the last 14 days.',
    check: checkLabelMistakes,
  },
  {
    key: 'pending_rule_reviews',
    kind: 'always_on',
    week: 0,
    position: 2,
    estimatedMinutes: 5,
    title: 'Rule proposals & watches',
    why: 'Proposals rot in the queue and regressed rules keep hurting replies until someone decides.',
    ownerPart: {
      questionKey: 'pending_rule_reviews',
      question: 'Approve, reject or leave each proposal; undo or keep watching each regressed rule?',
      choices: [C('approve', 'Approve'), C('reject', 'Reject'), C('leave', 'Leave'), C('undo', 'Undo'), C('watch_more', 'Keep and watch 14 more days')],
      perItem: true,
      maxItems: 5,
    },
    mcpTools: [
      { name: 'list_ai_rule_reviews' },
      { name: 'get_rule_replay' },
      { name: 'list_rule_watches' },
      { name: 'check_rule_watch' },
      { name: 'run_rule_replay', costly: true },
      { name: 'approve_ai_rule_review', write: true },
      { name: 'reject_ai_rule_review', write: true },
      { name: 'rollback_ai_rule_review', write: true },
    ],
    steps: [
      'Summarise each proposal in 3 lines (rule, why, replay numbers marked "not yet trustworthy").',
      'Run a replay only on an explicit yes with the cost quoted first.',
      'Record the decisions, then one write call per approved / rejected / undone item.',
    ],
    autoCloseWhen: '0 pending proposals and 0 flagged watches.',
    check: checkPendingRuleReviews,
  },
  {
    key: 'provider_errors',
    kind: 'always_on',
    week: 0,
    position: 3,
    estimatedMinutes: 2,
    title: 'Provider failures & chats waiting on AI',
    why: 'A chat parked on a provider failure stays silent until someone resumes it.',
    ownerPart: {
      questionKey: 'provider_errors',
      question: 'Resume the waiting chats now?',
      choices: [C('resume_ai', 'Resume now'), C('leave', 'Leave')],
    },
    mcpTools: [
      { name: 'list_ai_provider_waiting' },
      { name: 'get_ai_monitoring' },
      { name: 'resume_ai_provider_waiting', write: true },
      { name: 'update_ai_orchestration_settings', write: true },
    ],
    steps: [
      'Confirm with get_ai_monitoring that the last hour had successful calls.',
      'Ask the owner whether to resume the N waiting chats; on yes call resume_ai_provider_waiting.',
      'update_ai_orchestration_settings only for resumeAfterSpendCap.',
    ],
    autoCloseWhen: '0 waiting chats, 0 provider errors, spend cap not tripped.',
    check: checkProviderErrors,
  },
  {
    key: 'money_and_cache',
    kind: 'rotating',
    week: 1,
    position: 4,
    estimatedMinutes: 5,
    title: 'Spend, pace, cache & cost per reply',
    why: 'Spend pace against the cap and cache hit decide the AI bill; a drop is caught in a week, not a month.',
    ownerPart: {
      questionKey: 'money_and_cache',
      question: 'Set the daily cap to the suggested amount?',
      choices: [C('set_cap', 'Set the cap'), C('leave', 'Leave as is')],
    },
    mcpTools: [
      { name: 'get_ai_monitoring' },
      { name: 'get_ai_spend_cap' },
      { name: 'get_ai_model_settings' },
      { name: 'list_ai_models' },
      { name: 'update_ai_orchestration_settings', write: true },
    ],
    steps: [
      'Report spend 7d vs previous, pace vs cap, cache hit and cost per reply from the findings (nightly snapshot).',
      'Only when there is no cap or pace is over 100%: propose 1.2 × the 7-day daily average and ask.',
      'A cache drop or cost rise is reported with its drivers (prompt tokens, rounds, model change), not decided.',
    ],
    autoCloseWhen: 'Cap set, pace <= 85%, cache >= 60% and not down > 10 pts, cost per reply within ±15%.',
    nightly: true,
    check: checkMoneyAndCache,
  },
  {
    key: 'offers_and_models',
    kind: 'rotating',
    week: 1,
    position: 5,
    estimatedMinutes: 4,
    title: 'Housekeeping: offers, models, setup issues',
    why: 'Expired offers and sunset models quietly break follow-ups and replies.',
    ownerPart: {
      questionKey: 'offers_and_models',
      question: 'Extend or switch off each expiring offer?',
      choices: [C('extend', 'Extend'), C('switch_off', 'Switch off')],
      perItem: true,
      maxItems: 5,
    },
    mcpTools: [
      { name: 'list_template_offers' },
      { name: 'update_template_offer', write: true },
      { name: 'get_ai_model_settings' },
      { name: 'get_ai_orchestration_status' },
    ],
    steps: [
      'Per expiring offer ask Extend / Switch off; one update_template_offer per decision.',
      'Models and setup issues (get_ai_orchestration_status) are information only.',
    ],
    autoCloseWhen: 'No expiring offers (models and setup issues are information only).',
    check: checkOffersAndModels,
  },
  {
    key: 'catalogue_gaps',
    kind: 'rotating',
    week: 1,
    position: 6,
    estimatedMinutes: 4,
    title: 'Catalogue & knowledge gaps the bot hit',
    why: 'Every product the bot could not find is a reply it could not give.',
    ownerPart: {
      questionKey: 'catalogue_gaps',
      question: 'Which one gap do we fill this week?',
      choices: [C('fill', 'Fill this one'), C('leave', 'Leave')],
      perItem: true,
      maxItems: 1,
    },
    mcpTools: [
      { name: 'get_missing_demand_report' },
      { name: 'list_products_missing_media' },
      { name: 'search_products' },
      { name: 'update_product', write: true },
      { name: 'update_category', write: true },
      { name: 'ignore_missing_demand', write: true },
      { name: 'get_product_search_trend' },
      { name: 'list_product_search_checks' },
      { name: 'suggest_product_search_synonyms', costly: true },
    ],
    steps: [
      'List the top gaps; ask the owner for the one to fill this week.',
      'When product search dropped (search_drop), show get_product_search_trend and the weak searches; offer synonym suggestions.',
      'Make the edit with the owner\'s numbers (price, photo, category) in one write call.',
    ],
    autoCloseWhen: 'No missing products, no products without price or photo.',
    check: checkCatalogueGaps,
  },
  {
    key: 'judge_precision',
    kind: 'rotating',
    week: 2,
    position: 4,
    estimatedMinutes: 5,
    title: 'Validator false blocks per rule',
    why: 'A rule that blocks good replies costs sales; the owner labels tell which one.',
    ownerPart: {
      questionKey: 'judge_precision',
      question: 'Keep, soften or switch off this rule?',
      choices: [C('keep', 'Keep'), C('soften', 'Soften wording'), C('off', 'Switch off')],
      perItem: true,
      maxItems: 3,
    },
    mcpTools: [
      { name: 'get_ai_mistake_clusters' },
      { name: 'get_ai_rule' },
      { name: 'check_rule_conflicts', costly: true },
      { name: 'update_ai_behavior_rule', write: true },
    ],
    steps: ['Per flagged rule show the false-block rate and the rule text.', 'Soften = draft one line and apply with update_ai_behavior_rule after yes.'],
    autoCloseWhen: 'No rule with >= 5 labelled blocks and >= 40% false.',
    check: checkJudgePrecision,
  },
  {
    key: 'new_mistake_cluster',
    kind: 'rotating',
    week: 2,
    position: 5,
    estimatedMinutes: 4,
    title: 'Biggest new mistake cluster',
    why: 'A spiking, confirmed cluster with no proposal is the best next rule.',
    ownerPart: {
      questionKey: 'new_mistake_cluster',
      question: 'Draft a rule proposal for this cluster?',
      choices: [C('approve', 'Draft it'), C('leave', 'Leave')],
    },
    mcpTools: [
      { name: 'get_ai_mistake_clusters' },
      { name: 'list_ai_mistakes' },
      { name: 'get_messages' },
      { name: 'check_rule_conflicts', costly: true },
      { name: 'create_ai_rule_review', write: true },
    ],
    steps: ['Show the cluster with 3 confirmed examples.', 'On yes draft the proposal with create_ai_rule_review (lands in pending reviews, not live).'],
    autoCloseWhen: 'No cluster with recent >= 5, >= 2x previous, >= 3 confirmed and no proposal.',
    check: checkNewMistakeCluster,
  },
  {
    key: 'prompt_hygiene',
    kind: 'rotating',
    week: 2,
    position: 6,
    estimatedMinutes: 3,
    title: 'Rule set size & conflicting rules',
    why: 'Too many always-on rules bloat every prompt; conflicting pairs confuse the model.',
    ownerPart: {
      questionKey: 'prompt_hygiene',
      question: 'Trim the always-on rule set or keep it as it is?',
      choices: [C('trim', 'Trim the rule set'), C('keep', 'Keep as is')],
    },
    mcpTools: [{ name: 'list_ai_behavior_rules' }, { name: 'check_rule_conflicts', costly: true }, { name: 'update_ai_behavior_rule', write: true }],
    steps: [
      'Report always-on count vs budget.',
      'check_rule_conflicts only after quoting its cost; propose which rules to merge or demote and record Trim / Keep with the pair ids in the note.',
    ],
    autoCloseWhen: 'Under the always-on budget and 0 conflict pairs.',
    check: checkPromptHygiene,
  },
  {
    key: 'handoff_health',
    kind: 'rotating',
    week: 3,
    position: 4,
    estimatedMinutes: 5,
    title: 'Escalations, paused chats & noise',
    why: 'Paused chats nobody answers and noisy reply tasks hide the real customers.',
    ownerPart: {
      questionKey: 'handoff_health',
      question: 'Resume AI or assign each stale chat; add each suggested word as an ignore word?',
      choices: [C('resume_ai', 'Resume AI'), C('assign', 'Assign'), C('add_ignore_word', 'Add as ignore word'), C('leave', 'Leave')],
      // 10 stale chats + 5 ignore words at most.
      perItem: true,
      maxItems: 15,
    },
    mcpTools: [
      { name: 'get_escalation_summary' },
      { name: 'list_escalations' },
      { name: 'get_task_facets' },
      { name: 'get_paused_reply_ignore_words' },
      { name: 'assign_escalation', write: true },
      { name: 'renotify_escalation_agent', write: true },
      { name: 'resume_ai', write: true },
      { name: 'update_paused_reply_ignore_words', write: true },
    ],
    steps: ['One typed checklist: stale chats and suggested ignore words.', 'One write call per decided row.'],
    autoCloseWhen: '0 stale chats, no-reply share < 20%, noise < 20%.',
    check: checkHandoffHealth,
  },
  {
    key: 'language_register',
    kind: 'rotating',
    week: 3,
    position: 5,
    estimatedMinutes: 4,
    title: 'Reply language & script',
    why: 'A Hinglish customer answered in textbook English or Devanagari stops replying.',
    ownerPart: {
      questionKey: 'language_register',
      question: 'Approve this example exchange for the language?',
      choices: [C('approve', 'Approve'), C('leave', 'Leave')],
      perItem: true,
      maxItems: 3,
    },
    mcpTools: [
      { name: 'search_conversations' },
      { name: 'get_messages' },
      { name: 'update_ai_orchestration_settings', write: true },
      { name: 'create_ai_behavior_rule', write: true },
    ],
    steps: [
      'Report script mismatch and register defection from the nightly snapshot.',
      'Per language show one scrubbed example; on yes save it (replyExamples after R8, else a tagged rule "Reply language examples").',
    ],
    autoCloseWhen: 'Mismatch < 1% and defection < 10% with no example waiting.',
    nightly: true,
    check: checkLanguageRegister,
  },
  {
    key: 'followup_effect',
    kind: 'rotating',
    week: 3,
    position: 6,
    estimatedMinutes: 4,
    title: 'Follow-ups: effect & don\'t-disturb',
    why: 'Late attempts that never get a reply only annoy; sends inside a pause break trust.',
    ownerPart: {
      questionKey: 'followup_effect',
      question: 'Cut the attempts, lengthen the ladder or keep it?',
      choices: [C('cut_attempts', 'Cut maxAttempts'), C('lengthen', 'Lengthen the ladder'), C('keep', 'Keep')],
    },
    mcpTools: [
      { name: 'get_followup_monitor' },
      { name: 'get_followup_campaign_settings' },
      { name: 'list_followup_fallbacks' },
      { name: 'update_followup_campaign_settings', write: true },
    ],
    steps: ['Show reply rate per attempt, opt-outs and pause breaches (breaches are information only).', 'Only when attempt-3+ reply rate < 3%: ask Cut / Lengthen / Keep.'],
    autoCloseWhen: 'Attempt-3+ reply rate >= 3% and 0 pause breaches.',
    check: checkFollowupEffect,
  },
  {
    key: 'segment_accuracy',
    kind: 'rotating',
    week: 4,
    position: 4,
    estimatedMinutes: 5,
    title: 'Customer types vs staff corrections',
    why: 'Every type the staff corrects is a playbook the bot ran on the wrong customer.',
    ownerPart: {
      questionKey: 'segment_accuracy',
      question: 'Approve the drafted distinguishing line for the top confusable pair?',
      choices: [C('approve', 'Approve'), C('leave', 'Leave')],
    },
    mcpTools: [
      { name: 'list_nurture_segments' },
      { name: 'search_leads' },
      { name: 'get_lead' },
      { name: 'get_messages' },
      { name: 'update_customer_type', write: true },
    ],
    steps: ['Show the top from→to pairs with 3 leads each.', 'Draft one distinguishing line from the corrected chats; on yes update the type description.'],
    autoCloseWhen: 'Correction rate < 10% and unsegmented < 5% of active leads.',
    check: checkSegmentAccuracy,
  },
  {
    key: 'stage_rule_reverts',
    kind: 'rotating',
    week: 4,
    position: 5,
    estimatedMinutes: 4,
    title: 'Auto stage moves that got reverted',
    why: 'A rule the team keeps undoing moves leads to the wrong stage every day.',
    ownerPart: {
      questionKey: 'stage_rule_reverts',
      question: 'Require exit criteria, raise the confidence or switch this rule off?',
      choices: [C('require_exit', 'Require exit criteria'), C('raise_confidence', 'Raise min confidence'), C('switch_off', 'Switch off')],
      perItem: true,
      maxItems: 3,
    },
    mcpTools: [
      { name: 'get_stage_progression_stats' },
      { name: 'list_stage_progression_rules' },
      { name: 'update_stage_progression_rule', write: true },
      { name: 'disable_stage_progression_rule', write: true },
    ],
    steps: ['Per flagged rule show moves and revert %.', 'One write call per decision.'],
    autoCloseWhen: 'No rule with revert > 25% and n >= 10.',
    check: checkStageRuleReverts,
  },
  {
    key: 'call_transcripts_check',
    kind: 'rotating',
    week: 4,
    position: 6,
    estimatedMinutes: 4,
    title: 'Call transcript spot check',
    why: 'One corrected transcript a week builds the gold set that measures the speech model.',
    ownerPart: {
      questionKey: 'call_transcripts_check',
      question: 'Correct this one transcript now?',
      choices: [C('fill', 'Correct it'), C('leave', 'Skip this week')],
    },
    mcpTools: [
      { name: 'get_call_recordings_report' },
      { name: 'list_call_recordings' },
      { name: 'get_call_recording' },
      { name: 'save_call_transcript', write: true },
    ],
    steps: ['Show the picked call and its transcript.', 'Owner replies with fixes; save_call_transcript marks it human-corrected.'],
    autoCloseWhen: '0 recordings in 28 days or transcription off.',
    check: checkCallTranscripts,
  },
];

export const AI_TUNEUP_TASKS_BY_KEY: Record<string, TuneupTaskDef> = Object.fromEntries(
  AI_TUNEUP_CATALOGUE.map((t) => [t.key, t]),
);

/** The six task definitions of a given rotation week, in card order. */
export function tasksForWeek(weekNo: number): TuneupTaskDef[] {
  return AI_TUNEUP_CATALOGUE.filter((t) => t.week === 0 || t.week === weekNo).sort((a, b) => a.position - b.position);
}

/** Catalogue shape without the check function (for API payloads). */
export function describeTask(def: TuneupTaskDef) {
  const { check: _check, ...rest } = def;
  void _check;
  return rest;
}
