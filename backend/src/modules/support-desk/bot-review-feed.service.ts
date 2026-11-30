import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { EvolutionApiClient } from '../evolution/providers/evolution-api.client.js';
import { bt } from '../block-bot/group-bot-lang.js';
import { GroupBotLanguageService } from '../block-bot/group-bot-language.service.js';
import { buildSentPhotoLink } from '../../infrastructure/storage/sent-photo-link.util.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { AI_REPLY_WHERE } from '../ai/services/ai-log-inspect.service.js';
import { orgAppUrl } from '../app-domains/app-domain.service.js';
import { rememberSent, supportDeskSettings } from './support-desk.util.js';
import { brainV3TurnView, type BrainV3TurnView } from '../ai/brain-v3/brain-v3-trace-view.util.js';
import { BotReviewActionsService, pollRefKey } from './bot-review-actions.service.js';
import { BotReviewImageService, knewLines } from './bot-review-image.service.js';
import {
  botReviewV3Reasons,
  dailySummaryDue,
  dailySummaryText,
  istDay,
  resolveBotReviewOptions,
  reviewChoices,
  reviewPriority,
  v3CardLines,
  v3CardText,
  type BotReviewOptions,
} from './bot-review-v3.util.js';
import {
  BOT_REVIEW_LIMITS,
  botReviewAllowed,
  chatLinks,
  clip,
  customerLabel,
  customerMediaOf,
  onDemandDate,
  replyTextOf,
  type BotReviewReason,
  type BotReviewRef,
} from './bot-review.util.js';

const REF_TTL_SECONDS = 14 * 86400;
/** Cards asked for from the group: default / most per request, and a short gap between sends. */
const ON_DEMAND_DEFAULT = 10;
const ON_DEMAND_MAX = 20;
const ON_DEMAND_GAP_MS = 1200;

/**
 * F3: the chat brain v3 turn of a reply (live turn whose first sent message is this one), whether the
 * message is a v3 message at all, and whether the new brain failed just before (the old path answered).
 * Only the trace fields the card needs (no rounds / prompt sizes).
 */
const V3_TURN_JSON = sql`jsonb_build_object('id', bt.id, 'mode', bt.mode, 'status', bt.status, 'created_at', bt.created_at,
               'version_id', bt.version_id, 'model', bt.model, 'cost_usd', bt.cost_usd, 'latency_ms', bt.latency_ms,
               'customer_message_id', bt.customer_message_id, 'turn_id', bt.turn_id, 'error', left(bt.error, 300), 'draft', bt.draft,
               'trace', jsonb_build_object('gate', bt.trace->'gate', 'safeFallback', bt.trace->'safeFallback', 'handbookTopics', bt.trace->'handbookTopics',
                 'productsFound', bt.trace->'productsFound', 'notStocked', bt.trace->'notStocked', 'toolCalls', bt.trace->'toolCalls',
                 'escalation', bt.trace->'escalation', 'outcome', bt.trace->'outcome', 'roundCount', bt.trace->'roundCount', 'errorKind', bt.trace->'errorKind',
                 'customerFile', bt.trace->'prompt'->'customerFile'))`;
const V3_COLUMNS = sql`(SELECT ${V3_TURN_JSON} FROM brain_v3_turns bt
                WHERE bt.organization_id = m.organization_id AND bt.conversation_id = m.conversation_id
                  AND bt.reply_message_id = m.id AND bt.mode = 'live' LIMIT 1) AS v3_turn,
             COALESCE(m.metadata->'decisionTrace'->>'brainV3', '') = 'true' AS v3_message,
             EXISTS (SELECT 1 FROM brain_v3_turns f WHERE f.organization_id = m.organization_id AND f.conversation_id = m.conversation_id
                AND f.mode = 'live' AND f.status = 'error' AND f.created_at <= m.created_at
                AND f.created_at > m.created_at - interval '10 minutes') AS v3_fallback`;

/** Columns of an AI reply row on `messages m` + conversations c + leads l (the reply, the customer's last text / photo). */
const REPLY_COLUMNS = sql`m.id, m.conversation_id, m.created_at, left(m.content, 2000) AS content, m.metadata,
             c.customer_phone, c.origin_channel, l.name AS lead_name,
             (SELECT jsonb_build_object('mediaType', p.metadata->>'mediaType', 'storageKey', p.metadata->>'storageKey', 'mimeType', p.metadata->>'mimeType')
              FROM messages p
              WHERE p.conversation_id = m.conversation_id AND p.sender_type = 'customer' AND p.deleted_at IS NULL
                AND p.created_at <= m.created_at AND p.created_at > m.created_at - interval '30 minutes'
                AND p.metadata->>'mediaType' IN ('image', 'video')
                AND NOT EXISTS (SELECT 1 FROM messages x WHERE x.conversation_id = m.conversation_id AND x.sender_type = 'user'
                  AND x.deleted_at IS NULL AND x.created_at > p.created_at AND x.created_at < m.created_at)
              ORDER BY p.created_at DESC LIMIT 1) AS customer_media,
             (SELECT left(p.content, 600) FROM messages p
              WHERE p.conversation_id = m.conversation_id AND p.sender_type = 'customer' AND p.deleted_at IS NULL
                AND p.created_at <= m.created_at ORDER BY p.created_at DESC LIMIT 1) AS customer_text,
             NOT EXISTS (SELECT 1 FROM messages e WHERE e.conversation_id = m.conversation_id AND e.created_at < m.created_at
                AND e.sender_type = 'user' AND e.deleted_at IS NULL AND e.metadata->>'sentBy' = 'system_agent') AS first_ai,
             ${V3_COLUMNS}`;

/** Redis key of a posted card (the WhatsApp id of the card → which AI reply it shows). */
export function botReviewRefKey(groupId: string, waMessageId: string) {
  return `sd:review:ref:${groupId}:${waMessageId}`;
}

type ReplyRow = {
  id: string;
  conversation_id: string;
  created_at: string;
  content: string | null;
  metadata: Record<string, any> | null;
  customer_text: string | null;
  first_ai: boolean;
  customer_phone: string | null;
  origin_channel: string | null;
  lead_name: string | null;
  customer_media: Record<string, any> | null;
  /** F3 */
  v3_turn?: Record<string, any> | null;
  v3_message?: boolean;
  v3_fallback?: boolean;
  /** F3: a v3 turn that handed over with nothing sent (no AI message row). */
  no_reply?: boolean;
};

/** A row picked for a card, with its reasons (F3: sorted so complaints and gate blocks go first). */
type Picked = { row: ReplyRow; reasons: BotReviewReason[]; view: BrainV3TurnView | null };

/**
 * A group that gets cards: a Leadhood support group listed in support_desk.botReviewGroupIds (cards of
 * the workspace it supports), or (F3) a workspace's own group with the Bot review action (own = true;
 * cards of its own workspace, options in action_config.botReview).
 */
type SupportGroup = {
  id: string;
  organization_id: string;
  group_jid: string;
  provider_instance_id: string;
  support_org: string;
  own?: boolean;
  bot_review?: Record<string, unknown> | null;
};

/**
 * Bot review feed: posts selected AI replies of a supported workspace (new customer, photos, rates,
 * customer said "galat") into that workspace's support group, for the groups listed in the support
 * desk setting botReviewGroupIds. Runs on a repeat job every few minutes; starts from "now" (no
 * backfill) and keeps a cursor per group.
 */
@Injectable()
export class BotReviewFeedService {
  private readonly logger = new Logger(BotReviewFeedService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly evolution: EvolutionApiClient,
    private readonly botLanguage: GroupBotLanguageService,
    private readonly storage: StorageService,
    private readonly actions: BotReviewActionsService,
    private readonly images: BotReviewImageService,
  ) {}

  async tick() {
    const settings = await supportDeskSettings(this.db);
    // F3: workspaces' own Bot review groups, plus the Leadhood support groups listed in the desk.
    const own = (await this.db.db.execute(sql`
      SELECT id FROM whatsapp_groups WHERE action_config->>'type' = 'bot_review' ORDER BY id LIMIT 200`)) as unknown as Array<{ id: string }>;
    const groupIds = [...new Set([...(settings.supportPaused ? [] : settings.botReviewGroupIds), ...own.map((g) => g.id)])];
    if (!groupIds.length) return;
    const lock = await this.redis.setIfNotExists('sd:review:lock', '1', 170);
    if (!lock) return;
    try {
      for (const groupId of groupIds) {
        await this.feedGroup(groupId, settings.botReviewWorkspaces).catch((err) => this.logger.warn(`bot review feed ${groupId}: ${err?.message || err}`));
        await this.dailySummary(groupId, settings.botReviewWorkspaces).catch((err) => this.logger.warn(`bot review summary ${groupId}: ${err?.message || err}`));
      }
    } finally {
      await this.redis.del('sd:review:lock');
    }
  }

  /** A group's options: its own Bot review action, else the desk's per-workspace options. */
  private groupOptions(group: SupportGroup, workspaces: Record<string, BotReviewOptions> | undefined): BotReviewOptions {
    return group.own ? resolveBotReviewOptions(group.bot_review) : this.optionsFor(workspaces, group.support_org);
  }

  /** F3: a group's support workspace and options (the support AI asks for approvers / own-group rules). */
  async reviewGroupInfo(groupId: string): Promise<{ supportOrg: string; own: boolean; options: BotReviewOptions } | null> {
    const group = await this.supportGroup(groupId);
    if (!group) return null;
    return { supportOrg: group.support_org, own: !!group.own, options: this.groupOptions(group, (await supportDeskSettings(this.db)).botReviewWorkspaces) };
  }

  private optionsFor(workspaces: Record<string, BotReviewOptions> | undefined, org: string): BotReviewOptions {
    return resolveBotReviewOptions(workspaces?.[String(org).toLowerCase()]);
  }

  /** A row → its v3 turn view and its reasons; null = no card for this row (later messages of a v3 turn). */
  private pick(r: ReplyRow): Picked | null {
    const meta = r.metadata || {};
    const view = r.v3_turn ? brainV3TurnView(r.v3_turn as any) : null;
    // A v3 turn sends 1 – 3 messages; only its first one (reply_message_id) gets the card.
    if (r.v3_message && !view) return null;
    // Owner 2026-11-25: the new AI is what is reviewed. Replies from the old path get no card,
    // except when the new AI failed on that message (fallback), which is the new AI's problem.
    if (!view && !r.v3_fallback && !r.no_reply) return null;
    const reply = view?.messages.length ? view.messages.join('\n') : replyTextOf(r.content);
    if (!reply && !r.no_reply) return null;
    const photos: string[] = Array.isArray(meta.sentProductNames) ? meta.sentProductNames : [];
    const photoKeys: string[] = Array.isArray(meta.logoPhotos) ? meta.logoPhotos : [];
    const reasons = botReviewV3Reasons({
      customerText: r.customer_text,
      replyText: reply,
      photoCount: photos.length || photoKeys.length,
      firstAiReply: !!r.first_ai,
      turn: view,
      fallback: !view && !!r.v3_fallback,
    });
    return { row: r, reasons, view };
  }

  private async feedGroup(groupId: string, workspaces?: Record<string, BotReviewOptions>) {
    const group = await this.supportGroup(groupId);
    if (!group) return;

    const cursorKey = `sd:review:cursor:${groupId}`;
    const cursor = await this.redis.get(cursorKey);
    if (!cursor) {
      // First run: start from now, never flood the group with old chats.
      await this.redis.set(cursorKey, new Date().toISOString(), 30 * 86400);
      return;
    }
    const rows = (await this.db.db.execute(sql`
      SELECT ${REPLY_COLUMNS}
      FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      LEFT JOIN leads l ON l.id = c.active_lead_id
      WHERE m.organization_id = ${group.support_org} AND ${AI_REPLY_WHERE}
        AND m.created_at > ${cursor}::timestamptz AND m.created_at < now() - interval '20 seconds'
      ORDER BY m.created_at ASC
      LIMIT 60`)) as unknown as ReplyRow[];
    // F3: v3 turns that handed over with nothing sent have no AI message: read them from the turn table.
    const noReply = await this.noReplyTurns(group.support_org, cursor);
    const all = [...rows, ...noReply].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    if (!all.length) return;
    await this.redis.set(cursorKey, new Date(all[all.length - 1].created_at).toISOString(), 30 * 86400);

    // The workspace's own Leadhood address (its app domain when it has one), for the chat link.
    const appUrl = await orgAppUrl(group.support_org);
    const options = this.groupOptions(group, workspaces);
    // Complaints and gate blocks first; then oldest first (the per-tick cap keeps the important ones).
    const picked = all
      .map((r) => this.pick(r))
      .filter((p): p is Picked => !!p && p.reasons.some((x) => options.reasons.includes(x)))
      .map((p, i) => ({ ...p, i }))
      .sort((a, b) => reviewPriority(a.reasons) - reviewPriority(b.reasons) || a.i - b.i);
    let posted = 0;
    for (const p of picked) {
      if (posted >= BOT_REVIEW_LIMITS.maxPerTick) break;
      const r = p.row;
      const hourKey = `sd:review:hour:${groupId}:${new Date().toISOString().slice(0, 13)}`;
      const chatKey = `sd:review:chat:${groupId}:${r.conversation_id}`;
      const chatPhotosKey = `sd:review:chatphotos:${groupId}:${r.conversation_id}`;
      const allowed = botReviewAllowed({
        reasons: p.reasons,
        postedThisHour: Number((await this.redis.get(hourKey)) || 0),
        chatPostedRecently: !!(await this.redis.get(chatKey)),
        chatPhotosPostedRecently: !!(await this.redis.get(chatPhotosKey)),
        perHour: options.perHour,
      });
      if (!allowed) continue;

      const sentIds = await this.sendCard(group, r, p.reasons, appUrl, { view: p.view, options });
      if (!sentIds.length) continue;
      posted++;
      await this.redis.getClient().incr(hourKey);
      await this.redis.getClient().expire(hourKey, 7200);
      await this.redis.set(chatKey, '1', BOT_REVIEW_LIMITS.chatGapHours * 3600);
      if (p.reasons.includes('photos')) await this.redis.set(chatPhotosKey, '1', BOT_REVIEW_LIMITS.chatGapHours * 3600);
    }
  }

  /** Live v3 turns after the cursor that handed over / were held with no message sent. */
  private async noReplyTurns(org: string, since: string, opts: { limit?: number; turnId?: string } = {}): Promise<ReplyRow[]> {
    const one = opts.turnId ? sql`AND bt.id = ${opts.turnId}` : sql`AND bt.created_at > ${since}::timestamptz AND bt.created_at < now() - interval '20 seconds'`;
    return (await this.db.db.execute(sql`
      SELECT bt.id AS id, bt.conversation_id, bt.created_at, NULL::text AS content, '{}'::jsonb AS metadata,
             c.customer_phone, c.origin_channel, l.name AS lead_name, NULL::jsonb AS customer_media,
             (SELECT left(p.content, 600) FROM messages p WHERE p.id = bt.customer_message_id AND p.organization_id = bt.organization_id) AS customer_text,
             false AS first_ai, ${V3_TURN_JSON} AS v3_turn, true AS v3_message, false AS v3_fallback, true AS no_reply
      FROM brain_v3_turns bt
      JOIN conversations c ON c.id = bt.conversation_id AND c.organization_id = bt.organization_id
      LEFT JOIN leads l ON l.id = c.active_lead_id
      WHERE bt.organization_id = ${org} AND bt.mode = 'live' AND bt.reply_message_id IS NULL
        AND bt.status IN ('handover', 'blocked') ${one}
      ORDER BY bt.created_at ASC
      LIMIT ${opts.limit ?? 20}`)) as unknown as ReplyRow[];
  }

  /**
   * On request from the support group ("aaj ke bot chats ke review card bhejo"): one card per chat
   * the AI answered on that day (Indian date; its latest AI reply), oldest first, optionally only one
   * customer (phone digits) or one chat. Works in any support group, also when the automatic feed
   * is off for it. `skip` pages through a busy day.
   */
  async sendOnDemand(
    groupId: string,
    o: { date?: string | null; phone?: string | null; conversationId?: string | null; limit?: number | null; skip?: number | null } = {},
  ): Promise<{ date: string; chatsThatDay: number; sent: number; skipped: number; nextSkip: number | null; customers: string[] } | { error: string }> {
    const group = await this.supportGroup(groupId);
    if (!group) return { error: 'This group is not a support group.' };
    const date = onDemandDate(o.date);
    if (!date) return { error: 'date must be YYYY-MM-DD, "today" or "yesterday".' };
    const limit = Math.max(1, Math.min(ON_DEMAND_MAX, Math.floor(Number(o.limit) || ON_DEMAND_DEFAULT)));
    const skip = Math.max(0, Math.floor(Number(o.skip) || 0));
    const digits = String(o.phone ?? '').replace(/\D/g, '');
    const phoneFilter = digits.length >= 6 ? sql`AND regexp_replace(COALESCE(c.customer_phone, ''), '[^0-9]', '', 'g') LIKE ${'%' + digits.slice(-10)}` : sql``;
    const convFilter = o.conversationId && /^[0-9a-f-]{36}$/i.test(o.conversationId) ? sql`AND m.conversation_id = ${o.conversationId}` : sql``;
    // F3: the latest AI reply of each chat, but never the 2nd / 3rd message of a v3 turn (its card is the first one).
    const dayWhere = sql`m.organization_id = ${group.support_org} AND ${AI_REPLY_WHERE}
        AND m.created_at >= (${date}::date::timestamp AT TIME ZONE 'Asia/Kolkata')
        AND m.created_at < ((${date}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`;
    const notLaterV3 = sql`AND (COALESCE(m.metadata->'decisionTrace'->>'brainV3', '') <> 'true'
        OR EXISTS (SELECT 1 FROM brain_v3_turns z WHERE z.organization_id = m.organization_id AND z.conversation_id = m.conversation_id AND z.reply_message_id = m.id))`;

    const [count] = (await this.db.db.execute(sql`
      SELECT count(DISTINCT m.conversation_id)::int AS n
      FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE ${dayWhere} ${phoneFilter} ${convFilter}`)) as unknown as Array<{ n: number }>;
    const rows = (await this.db.db.execute(sql`
      SELECT * FROM (
        SELECT DISTINCT ON (m.conversation_id) ${REPLY_COLUMNS}
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id
        LEFT JOIN leads l ON l.id = c.active_lead_id
        WHERE ${dayWhere} ${phoneFilter} ${convFilter} ${notLaterV3}
        ORDER BY m.conversation_id, m.created_at DESC
      ) last ORDER BY last.created_at ASC
      OFFSET ${skip} LIMIT ${limit}`)) as unknown as ReplyRow[];

    const appUrl = await orgAppUrl(group.support_org);
    const options = this.groupOptions(group, (await supportDeskSettings(this.db)).botReviewWorkspaces);
    let sent = 0;
    let skipped = 0;
    const customers: string[] = [];
    for (const r of rows) {
      const p = this.pick(r);
      if (!p) {
        skipped++;
        continue;
      }
      const meta = r.metadata || {};
      const ids = await this.sendCard(group, r, p.reasons, appUrl, { view: p.view, options });
      if (ids.length) {
        sent++;
        customers.push(customerLabel(r.lead_name, r.customer_phone, r.origin_channel || meta.channel));
        // The automatic feed should not post the same chat again right after.
        await this.redis.set(`sd:review:chat:${groupId}:${r.conversation_id}`, '1', BOT_REVIEW_LIMITS.chatGapHours * 3600);
      } else skipped++;
      await new Promise((res) => setTimeout(res, ON_DEMAND_GAP_MS));
    }
    const total = count?.n ?? 0;
    return { date, chatsThatDay: total, sent, skipped, nextSkip: skip + rows.length < total ? skip + rows.length : null, customers };
  }

  /**
   * F3: one test card in a review group (Support desk settings, owner / super admin only, checked by
   * the caller): the newest live v3 reply of the supported workspace (last 7 days), else its newest
   * AI reply, marked as a test. The card works like any other (its actions do the real thing).
   */
  async sendTestCard(groupId: string): Promise<{ sent: boolean; engine: 'v3' | 'old' | null; ids: number; customer?: string; error?: string }> {
    const group = await this.supportGroup(groupId);
    if (!group) return { sent: false, engine: null, ids: 0, error: 'This group is not a support group.' };
    const settings = await supportDeskSettings(this.db);
    const options = this.groupOptions(group, settings.botReviewWorkspaces);
    const [v3] = (await this.db.db.execute(sql`
      SELECT ${REPLY_COLUMNS}
      FROM brain_v3_turns t
      JOIN messages m ON m.id = t.reply_message_id AND m.organization_id = t.organization_id
      JOIN conversations c ON c.id = m.conversation_id
      LEFT JOIN leads l ON l.id = c.active_lead_id
      WHERE t.organization_id = ${group.support_org} AND t.mode = 'live' AND t.created_at > now() - interval '7 days'
      ORDER BY t.created_at DESC LIMIT 1`)) as unknown as ReplyRow[];
    const [old] = v3
      ? [null]
      : ((await this.db.db.execute(sql`
          SELECT ${REPLY_COLUMNS}
          FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN leads l ON l.id = c.active_lead_id
          WHERE m.organization_id = ${group.support_org} AND ${AI_REPLY_WHERE} AND m.created_at > now() - interval '7 days'
          ORDER BY m.created_at DESC LIMIT 1`)) as unknown as ReplyRow[]);
    const row = v3 || old;
    if (!row) return { sent: false, engine: null, ids: 0, error: 'This workspace has no AI reply in the last 7 days.' };
    const p = this.pick(row) ?? { row, reasons: [] as BotReviewReason[], view: null };
    const ids = await this.sendCard(group, row, p.reasons, await orgAppUrl(group.support_org), { view: p.view, options, test: true });
    return {
      sent: ids.length > 0,
      engine: p.view ? 'v3' : 'old',
      ids: ids.length,
      customer: customerLabel(row.lead_name, row.customer_phone, row.origin_channel),
      ...(ids.length ? {} : { error: 'WhatsApp did not take the card (is the group number connected?).' }),
    };
  }

  /**
   * F3: once a day (at the workspace's chosen Indian hour), yesterday's new-AI numbers for the
   * supported workspace. Nothing when the workspace had no live v3 turn yesterday.
   */
  private async dailySummary(groupId: string, workspaces?: Record<string, BotReviewOptions>, now = new Date()) {
    const group = await this.supportGroup(groupId);
    if (!group) return;
    const options = this.groupOptions(group, workspaces);
    const day = istDay(now, -1);
    const sentKey = `sd:review:daily:${groupId}:${day}`;
    if (!dailySummaryDue({ now, options, sentToday: !!(await this.redis.get(sentKey)) })) return;
    const from = new Date(`${day}T00:00:00+05:30`);
    const to = new Date(from.getTime() + 86400_000);
    const [n] = (await this.db.db.execute(sql`
      SELECT count(*) FILTER (WHERE reply_message_id IS NOT NULL)::int AS replies,
             count(*) FILTER (WHERE status IN ('handover', 'blocked'))::int AS handovers,
             count(*) FILTER (WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(trace->'gate') = 'array' THEN trace->'gate' ELSE '[]'::jsonb END) g WHERE (g->>'ok') = 'false'))::int AS gate_blocks,
             count(*) FILTER (WHERE trace ? 'safeFallback')::int AS safe_forms,
             count(*) FILTER (WHERE status = 'error')::int AS fallbacks,
             count(*)::int AS turns,
             COALESCE(sum(cost_usd), 0)::float AS cost
      FROM brain_v3_turns
      WHERE organization_id = ${group.support_org} AND mode = 'live'
        AND created_at >= ${from.toISOString()}::timestamptz AND created_at < ${to.toISOString()}::timestamptz`)) as unknown as Array<Record<string, number>>;
    await this.redis.set(sentKey, '1', 3 * 86400);
    if (!n || !Number(n.turns)) return;
    const marks = await this.actions.verdictCounts(group.support_org, from, to);
    const [ws] = (await this.db.db.execute(sql`
      SELECT coalesce(nullif(trim(bp.company_name), ''), o.slug) AS name
      FROM organizations o LEFT JOIN business_profiles bp ON bp.organization_id = o.id WHERE o.id = ${group.support_org}`)) as unknown as Array<{ name: string }>;
    await this.botLanguage.run(group.organization_id, { groupId, groupJid: group.group_jid }, async () => {
      const text = dailySummaryText(ws?.name || 'Workspace', day, {
        replies: Number(n.replies) || 0,
        handovers: Number(n.handovers) || 0,
        gateBlocks: Number(n.gate_blocks) || 0,
        safeForms: Number(n.safe_forms) || 0,
        fallbacks: Number(n.fallbacks) || 0,
        costUsd: Number(n.cost) || 0,
        ...marks,
      });
      await this.post(group, text, group.support_org);
    });
  }

  private async supportGroup(groupId: string): Promise<SupportGroup | null> {
    if (!/^[0-9a-f-]{36}$/i.test(String(groupId || ''))) return null;
    const [group] = (await this.db.db.execute(sql`
      SELECT id, organization_id, group_jid, provider_instance_id,
             CASE WHEN action_config->>'type' = 'bot_review' THEN organization_id::text ELSE action_config->>'supportOrgId' END AS support_org,
             action_config->>'type' = 'bot_review' AS own, action_config->'botReview' AS bot_review
      FROM whatsapp_groups WHERE id = ${groupId} AND action_config->>'type' IN ('provide_support', 'bot_review')`)) as unknown as SupportGroup[];
    return group?.support_org ? group : null;
  }

  /** Posts one card (with the customer's photo / video and the bot's photo when there are any); returns the WhatsApp ids. */
  private async sendCard(
    group: SupportGroup,
    r: ReplyRow,
    reasons: BotReviewReason[],
    appUrl: string,
    f3: { view?: BrainV3TurnView | null; options?: BotReviewOptions; test?: boolean } = {},
  ): Promise<string[]> {
    const groupId = group.id;
    const meta = r.metadata || {};
    const view = f3.view ?? null;
    const options = f3.options ?? resolveBotReviewOptions(null);
    const reply = view ? view.messages.join('\n') : replyTextOf(r.content);
    const photos: string[] = Array.isArray(meta.sentProductNames) ? meta.sentProductNames.map(String).slice(0, 6) : [];
    const photoKeys: string[] = Array.isArray(meta.logoPhotos) ? meta.logoPhotos.filter((x: unknown) => typeof x === 'string') : [];
    const channel = r.origin_channel || (typeof meta.channel === 'string' ? meta.channel : null);
    const customer = customerLabel(r.lead_name, r.customer_phone, channel);
    const media = customerMediaOf(r.customer_media);
    const ref: BotReviewRef = {
      tenantOrgId: group.support_org,
      conversationId: r.conversation_id,
      messageId: r.no_reply ? '' : r.id,
      customer,
      customerText: clip(r.customer_text, 600),
      reply: clip(reply, 1200),
      photos,
      engine: view ? 'v3' : 'old',
      ...(view ? { turnRowId: view.turnRowId, customerMessageId: (r.v3_turn as any)?.customer_message_id ?? null } : {}),
    };
    const sentIds = await this.botLanguage.run(group.organization_id, { groupId, groupJid: group.group_jid }, async () => {
      const links = chatLinks({
        appUrl,
        conversationId: r.conversation_id,
        phone: r.customer_phone,
        channel,
        organizationId: group.support_org,
      });
      const why = reasons.length ? ` (${reasons.map((x) => bt(`sd.review.why.${x}` as any)).join(', ')})` : '';
      const chat = bt('sd.review.chat', { link: links.chat }) + (links.wa ? bt('sd.review.wa', { link: links.wa }) : '');
      let text: string;
      if (view) {
        const lines = v3CardLines(view);
        ref.v3Lines = lines;
        text = v3CardText({ customer, why, chat, customerText: r.customer_text || '', replies: view.messages, photos, lines, actionFormat: options.actionFormat, test: f3.test });
      } else {
        // Old pipeline: today's card, with one line on top so the team can tell the two apart.
        text =
          (f3.test ? `${bt('sd.review.test')}\n` : '') +
          `${bt(r.v3_fallback ? 'sd.review.engineFallback' : 'sd.review.engineOld')}\n` +
          bt(group.own ? 'sd.review.cardOwn' : 'sd.review.card', {
            customer,
            why,
            chat,
            customerText: clip(r.customer_text, 300) || '—',
            reply: clip(reply, 700),
            photos: photos.length ? bt('sd.review.photos', { names: photos.join(', ') }) : '',
            // A workspace's own review group has no support AI: old-AI cards take 1 / 2 / 3 too.
            actions: group.own ? bt(options.actionFormat === 'poll' ? 'sd.review.actionsPoll' : 'sd.review.actions') : '',
          });
      }
      const photoOrg = typeof meta.logoOrgId === 'string' ? meta.logoOrgId : group.support_org;
      const ids: string[] = [];
      const custLink = media?.storageKey ? await this.mediaLink(media.storageKey, media.kind, media.mimeType) : null;
      const botPhotosAll = photoKeys.slice(0, BOT_REVIEW_LIMITS.photosPerCard);
      // F3 (owner 2026-11-25): the picture of the chat carries the card, then the customer's and the
      // bot's own photos follow as before. No picture (off / failed) → today's card.
      const pictures = options.screenshot ? await this.chatPictures(group, r, view, customer, channel, options) : [];
      if (pictures.length) {
        const captionFits = text.length <= 1000;
        for (let i = 0; i < pictures.length; i++) {
          const last = i === pictures.length - 1;
          const id = await this.sendMedia(group, pictures[i].toString('base64'), 'image', 'image/jpeg', last && captionFits ? text : '');
          if (id) ids.push(id);
        }
        if (ids.length && !captionFits) {
          const id = await this.post(group, text, photoOrg);
          if (id) ids.push(id);
        }
        if (ids.length) {
          if (custLink) {
            const id = await this.sendMedia(group, custLink, media!.kind, media!.mimeType || (media!.kind === 'video' ? 'video/mp4' : 'image/jpeg'), bt('sd.review.customerMedia'));
            if (id) ids.push(id);
          }
          for (let i = 0; i < botPhotosAll.length; i++) {
            const caption = bt('sd.review.botPhoto', { names: photos[i] || photos.join(', ') || '—' });
            const botId = await this.sendMedia(group, this.botPhotoLink(photoOrg, botPhotosAll[i]), 'image', 'image/jpeg', caption);
            if (botId) ids.push(botId);
          }
          if ((view || group.own) && options.actionFormat !== 'numbered') {
            const extra = await this.sendChoices(group, options.actionFormat, customer);
            if (extra) {
              if (options.actionFormat === 'poll') await this.redis.set(pollRefKey(groupId, extra), JSON.stringify(ref), REF_TTL_SECONDS);
              else ids.push(extra);
            }
          }
          return ids;
        }
      }
      // 1) The card, on the photo / video the customer sent when there is one (owner 2026-11-22).
      const cardId = custLink
        ? await this.sendMedia(group, custLink, media!.kind, media!.mimeType || (media!.kind === 'video' ? 'video/mp4' : 'image/jpeg'), text)
        : null;
      // Every photo the bot sent (up to photosPerCard), not only the first (owner 2026-11-22).
      const botPhotos = photoKeys.slice(0, BOT_REVIEW_LIMITS.photosPerCard);
      let nextPhoto = 0;
      if (cardId) {
        ids.push(cardId);
      } else {
        const note = media && !custLink ? `\n${bt(media.kind === 'video' ? 'sd.review.videoMissing' : 'sd.review.photoMissing')}` : '';
        const id = await this.post(group, text + note, photoOrg, botPhotos[0]);
        if (id) ids.push(id);
        nextPhoto = 1;
      }
      // 2) What the bot sent back: its (other) photos, each with its product name.
      if (ids.length) {
        for (let i = nextPhoto; i < botPhotos.length; i++) {
          const caption = bt('sd.review.botPhoto', { names: photos[i] || photos.join(', ') || '—' });
          const botId = await this.sendMedia(group, this.botPhotoLink(photoOrg, botPhotos[i]), 'image', 'image/jpeg', caption);
          if (botId) ids.push(botId);
        }
      }
      // 3) F3, v3 cards only: the poll (or the experimental buttons) with the three actions.
      if (ids.length && (view || group.own) && options.actionFormat !== 'numbered') {
        const extra = await this.sendChoices(group, options.actionFormat, customer);
        if (extra) {
          if (options.actionFormat === 'poll') await this.redis.set(pollRefKey(groupId, extra), JSON.stringify(ref), REF_TTL_SECONDS);
          else ids.push(extra);
        }
      }
      return ids;
    });
    for (const sentId of sentIds) await this.redis.set(botReviewRefKey(groupId, sentId), JSON.stringify(ref), REF_TTL_SECONDS);
    return sentIds;
  }

  /** F3: the picture(s) of this chat up to the reviewed reply, with "What the AI knew" when set. */
  private async chatPictures(group: SupportGroup, r: ReplyRow, view: BrainV3TurnView | null, customer: string, channel: string | null, options: BotReviewOptions): Promise<Buffer[]> {
    let knew: string[] | null = null;
    if (options.knowBox) {
      const t = (r.v3_turn as any)?.trace || {};
      knew = view
        ? knewLines({ customerFile: typeof t.customerFile === 'string' ? t.customerFile : null, handbookTopics: view.handbookTopics, productsFound: view.productsFound })
        : knewLines({ facts: await this.images.leadFacts(group.support_org, r.conversation_id).catch(() => null) });
    }
    return this.images.render({
      organizationId: group.support_org,
      conversationId: r.conversation_id,
      customer,
      channel: channelLabel(channel),
      reviewedMessageId: r.no_reply ? null : r.id,
      reviewedAt: new Date(r.created_at).toISOString(),
      cap: options.screenshotMessages,
      knew,
    });
  }

  /** The poll (verified path) or the reply buttons (experimental) after a v3 card; returns its id. */
  private async sendChoices(group: SupportGroup, format: 'poll' | 'buttons', customer: string): Promise<string | null> {
    const choices = reviewChoices();
    const res: any =
      format === 'poll'
        ? await this.evolution.sendPoll(group.provider_instance_id, group.group_jid, bt('sd.review.poll.question', { customer }), choices).catch((err) => {
            this.logger.warn(`bot review poll failed: ${err?.message || err}`);
            return null;
          })
        : await this.evolution
            .sendButtons(
              group.provider_instance_id,
              group.group_jid,
              bt('sd.review.poll.question', { customer: '' }).trim(),
              customer,
              choices.map((c, i) => ({ id: `review_${i + 1}`, displayText: c })),
            )
            .catch((err) => {
              this.logger.warn(`bot review buttons failed: ${err?.message || err}`);
              return null;
            });
    const id = res?.key?.id ? String(res.key.id) : null;
    await rememberSent(this.redis, id);
    return id;
  }

  /** A link Evolution can fetch for a stored customer photo / video (signed bucket link, else base64). */
  private async mediaLink(key: string, kind: 'image' | 'video', mimeType: string | null): Promise<string | null> {
    const type = mimeType || this.storage.mimeTypeForKey(key) || (kind === 'video' ? 'video/mp4' : 'image/jpeg');
    const signed = await this.storage.signedDownloadUrl(key, { fileName: kind === 'video' ? 'video.mp4' : 'photo.jpg', contentType: type, expiresInSeconds: 6 * 3600, inline: true });
    if (signed) return signed;
    const obj = await this.storage.readObject(key).catch(() => null);
    if (obj?.buffer && obj.buffer.length <= 15 * 1024 * 1024) return obj.buffer.toString('base64');
    return null;
  }

  private botPhotoLink(photoOrg: string, photoKey: string) {
    return buildSentPhotoLink(photoOrg, /^https?:\/\//i.test(photoKey) ? { url: photoKey } : { key: photoKey });
  }

  private async sendMedia(group: SupportGroup, link: string, kind: 'image' | 'video', mimeType: string, caption: string): Promise<string | null> {
    const res: any = await this.evolution
      .sendMedia(group.provider_instance_id, group.group_jid, link, kind, caption, kind === 'video' ? 'video.mp4' : 'photo.jpg', mimeType)
      .catch((err) => {
        this.logger.warn(`bot review media failed: ${err?.message || err}`);
        return null;
      });
    const id = res?.key?.id ? String(res.key.id) : null;
    await rememberSent(this.redis, id);
    return id;
  }

  /** The card: the first photo the customer got with the card as its caption, else plain text. */
  private async post(group: SupportGroup, text: string, photoOrg: string, photoKey?: string): Promise<string | null> {
    let res: any = null;
    if (photoKey) {
      const link = buildSentPhotoLink(photoOrg, /^https?:\/\//i.test(photoKey) ? { url: photoKey } : { key: photoKey });
      res = await this.evolution
        .sendMedia(group.provider_instance_id, group.group_jid, link, 'image', text, 'photo.jpg', 'image/jpeg')
        .catch((err) => {
          this.logger.warn(`bot review photo card failed, sending text: ${err?.message || err}`);
          return null;
        });
    }
    if (!res?.key?.id) {
      res = await this.evolution.sendText(group.provider_instance_id, group.group_jid, text).catch((err) => {
        this.logger.warn(`bot review card failed: ${err?.message || err}`);
        return null;
      });
    }
    const id = res?.key?.id ? String(res.key.id) : null;
    await rememberSent(this.redis, id);
    return id;
  }
}

/** The channel as the picture's header says it. */
function channelLabel(channel: string | null): string {
  const c = String(channel || 'whatsapp').toLowerCase();
  return c === 'instagram' ? 'Instagram' : c === 'messenger' || c === 'facebook' ? 'Messenger' : 'WhatsApp';
}
