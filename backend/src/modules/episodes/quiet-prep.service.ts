import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { leadQuietPreps } from '../../core/database/schema/index.js';
import type { QuietPrepGrounding } from '../../core/database/schema/episodes.js';
import { resolveOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { orgSettingsCached } from '../../shared/utils/org-modules-gate.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { AiSpendCapExceededError } from '../ai/utils/ai-spend-cap.util.js';
import { BuyerMindService } from '../memory/customer-file/buyer-mind.service.js';
import { CustomerFileService } from '../memory/customer-file/customer-file.service.js';
import { DealMemoryService } from '../memory/customer-file/deal-memory.service.js';
import {
  QUIET_PREP_AI_OP,
  QUIET_PREP_LOOKBACK_MS,
  QUIET_PREP_MESSAGES,
  QUIET_PREP_PER_TICK,
  type EpisodeViewer,
  type QuietPrepForPrompt,
  type QuietPrepProvider,
} from './contracts.js';
import { CustomersLikeYouService } from './customers-like-you.service.js';
import { EpisodeSettingsService } from './episode-settings.service.js';
import { callCostUsd, withOrg } from './episodes-db.util.js';
import { visibleLead } from './lead-access.util.js';
import {
  followUpTime,
  parseQuietPrepReply,
  quietPrepPromptText,
  quietPrepSystemPrompt,
  quietPrepUserPrompt,
  usualReplyHour,
  type ChatLine,
} from './quiet-prep.util.js';

const rows = <T = any>(r: unknown): T[] =>
  Array.isArray(r) ? (r as T[]) : (((r as any)?.rows ?? []) as T[]);

export type QuietPrepRun =
  | {
      status: 'ready' | 'empty';
      model?: string;
      promptTokens?: number;
      completionTokens?: number;
      costUsd?: number;
    }
  | { status: 'off' | 'budget' | 'error' | 'fresh'; error?: string };

export type QuietPrepView = {
  leadId: string;
  status: 'ready' | 'error' | 'empty' | 'none';
  questions: QuietPrepForPrompt['questions'];
  nextMove: QuietPrepForPrompt['nextMove'];
  followUpAt: string | null;
  followUpWhy: string | null;
  customersLikeYou: Record<string, unknown> | null;
  computedAt: string | null;
  expiresAt: string | null;
  /** A newer message arrived after it was made, or it expired. */
  stale: boolean;
  model: string | null;
  costUsd: number;
};

/**
 * Thinking while the customer is away (top-seller deep dive §2.5). When a chat has been quiet for the
 * org's quiet threshold, one job per lead: refresh the buyer-mind state through P5 (only when the chat
 * moved since P5 last read it), read the customer file and deal memory, find matching listed products
 * and "customers like you", then one model call predicts the three likely next questions with answers
 * that cite those records, the best next move and the best follow-up time (shifted to the hour the
 * customer usually writes). Stored per lead with an expiry. Never sends anything.
 */
@Injectable()
export class QuietPrepService implements QuietPrepProvider {
  private readonly logger = new Logger(QuietPrepService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: EpisodeSettingsService,
    private readonly likeYou: CustomersLikeYouService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private get db() {
    return this.database.db;
  }
  private get ai(): AiCoreService {
    return this.moduleRef.get(AiCoreService, { strict: false });
  }
  private get buyerMind(): BuyerMindService {
    return this.moduleRef.get(BuyerMindService, { strict: false });
  }
  private get customerFile(): CustomerFileService {
    return this.moduleRef.get(CustomerFileService, { strict: false });
  }
  private get deals(): DealMemoryService {
    return this.moduleRef.get(DealMemoryService, { strict: false });
  }

  /** Quiet chats of one org that changed since their last prep. */
  async due(
    organizationId: string,
    now = new Date(),
    limit = QUIET_PREP_PER_TICK,
  ): Promise<
    { leadId: string; conversationId: string; lastMessageAt: Date }[]
  > {
    const s = await this.settings.get(organizationId);
    if (!s.moduleOn || !s.quietPrepEnabled) return [];
    const quietBefore = new Date(now.getTime() - s.quietMinutes * 60_000);
    const since = new Date(now.getTime() - QUIET_PREP_LOOKBACK_MS);
    return withOrg(this.db, organizationId, async (tx) => {
      const r = await tx.execute(sql`
        SELECT c.active_lead_id AS lead_id, c.id AS conversation_id, c.last_message_at
          FROM conversations c
          JOIN leads l ON l.id = c.active_lead_id AND l.organization_id = c.organization_id AND l.deleted_at IS NULL AND l.is_open = true
          LEFT JOIN lead_quiet_preps p ON p.organization_id = c.organization_id AND p.lead_id = c.active_lead_id
         WHERE c.organization_id = ${organizationId} AND c.deleted_at IS NULL
           AND c.last_message_at <= ${quietBefore.toISOString()}::timestamptz
           AND c.last_message_at >= ${since.toISOString()}::timestamptz
           AND (p.source_last_message_at IS NULL OR p.source_last_message_at < c.last_message_at)
         ORDER BY c.last_message_at DESC
         LIMIT ${limit}`);
      return rows(r).map((x: any) => ({
        leadId: x.lead_id,
        conversationId: x.conversation_id,
        lastMessageAt: new Date(x.last_message_at),
      }));
    });
  }

  /** Listed products that match the need / product family words (read only; "listed", not "in stock"). */
  private async matchingProducts(
    organizationId: string,
    leadId: string,
    needText: string,
  ): Promise<QuietPrepGrounding[]> {
    const [ep] = await withOrg(this.db, organizationId, (tx) =>
      tx.execute(
        sql`SELECT situation->>'productFamily' AS family FROM episodes WHERE organization_id = ${organizationId} AND lead_id = ${leadId} ORDER BY ended_at DESC LIMIT 1`,
      ),
    ).then(rows);
    const words = `${ep?.family ?? ''} ${needText}`
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length >= 4)
      .slice(0, 3);
    if (!words.length) return [];
    const like = sql.join(
      words.map(
        (w) =>
          sql`(p.name ILIKE ${'%' + w + '%'} OR pc.name ILIKE ${'%' + w + '%'})`,
      ),
      sql` OR `,
    );
    const r = await this.db.execute(sql`
      SELECT p.id, p.name, p.base_price, p.unit, p.currency, pc.name AS category
        FROM products p LEFT JOIN product_categories pc ON pc.id = p.category_id
       WHERE p.organization_id = ${organizationId} AND p.is_active = true AND p.deleted_at IS NULL AND (${like})
       ORDER BY p.updated_at DESC LIMIT 5`);
    return rows(r).map((p: any) => ({
      kind: 'product',
      ref: `products:${p.id}`,
      text: `Listed product ${p.name}${p.category ? ` (${p.category})` : ''}: ${p.base_price} ${p.currency ?? ''} per ${p.unit ?? 'unit'}`.trim(),
    }));
  }

  /** One lead: refresh, read, one model call, store. Never throws. */
  async runForLead(
    organizationId: string,
    leadId: string,
    opts: { lastMessageAt?: Date | null; now?: Date } = {},
  ): Promise<QuietPrepRun> {
    const now = opts.now ?? new Date();
    try {
      const s = await this.settings.get(organizationId);
      if (!s.moduleOn || !s.quietPrepEnabled) return { status: 'off' };
      // 1. Buyer-mind state through P5, only when the chat moved since P5 last read it.
      try {
        const bm = await this.buyerMind.get(organizationId, leadId);
        const last = opts.lastMessageAt ?? null;
        if (
          !bm.sourceLastMessageAt ||
          (last && new Date(bm.sourceLastMessageAt) < last)
        ) {
          await this.buyerMind.runForLead(organizationId, leadId, {
            lastMessageAt: last,
          });
        }
      } catch (e) {
        this.logger.debug(
          `buyer mind refresh skipped: ${e instanceof Error ? e.message : e}`,
        );
      }
      // 2. What we know (no model calls).
      const [file, deal, like, chat, bm] = await Promise.all([
        this.customerFile
          .getForPrompt(organizationId, leadId, 500)
          .catch(() => ({ text: '' }) as any),
        this.deals.forLead(organizationId, leadId).catch(() => null),
        this.likeYou.forLead(organizationId, leadId),
        this.buyerMind
          .chat(organizationId, leadId)
          .catch(() => ({ lines: [], lastAt: null }) as any),
        this.buyerMind.get(organizationId, leadId).catch(() => null),
      ]);
      const lines: ChatLine[] = (chat.lines ?? []).slice(-QUIET_PREP_MESSAGES);
      const lastAt: Date = opts.lastMessageAt ?? chat.lastAt ?? now;
      if (!lines.some((l) => l.who === 'customer')) {
        await this.save(organizationId, leadId, {
          status: 'empty',
          sourceLastMessageAt: lastAt,
          computedAt: now,
          lastError: null,
        });
        return { status: 'empty' };
      }
      const records: QuietPrepGrounding[] = [];
      for (const p of deal?.strict.lastPrices ?? []) {
        records.push({
          kind: 'price_quoted',
          ref: `deal:${p.productKey}`,
          text: `We quoted ${p.productName ?? 'a product'} at ${p.amount} ${p.currency ?? ''} per ${p.unit ?? 'unit'} on ${p.at.slice(0, 10)}${p.validUntil ? `, valid until ${p.validUntil.slice(0, 10)}` : ''}`,
        });
      }
      for (const pr of deal?.strict.openPromises ?? []) {
        records.push({
          kind: 'open_promise',
          ref: `deal:${pr.id}`,
          text: `Open promise: ${pr.note ?? 'follow up'}${pr.dueAt ? `, due ${pr.dueAt.slice(0, 10)}` : ''}`,
        });
      }
      const need = String(bm?.state?.fields?.need?.value ?? '');
      records.push(
        ...(await this.matchingProducts(organizationId, leadId, need)),
      );
      if (like.enough && like.wording)
        records.push({
          kind: 'customers_like_you',
          ref: 'episodes:customers_like_you',
          text: like.wording,
        });
      // 3. One model call.
      const { prompt, refIds } = quietPrepUserPrompt({
        lines,
        customerFile: file.text ?? '',
        records,
      });
      let res: any;
      try {
        res = await this.ai.generateForService(
          organizationId,
          QUIET_PREP_AI_OP,
          prompt,
          quietPrepSystemPrompt(),
          { forceJson: true, timeoutMs: 45_000 },
        );
      } catch (e) {
        if (e instanceof AiSpendCapExceededError) return { status: 'budget' };
        throw e;
      }
      const parsed = parseQuietPrepReply(String(res?.text ?? ''), refIds);
      const tz = resolveOrgTimezone(
        (await orgSettingsCached(this.db, organizationId)) as any,
      );
      const customerTimes = lines
        .filter((l) => l.who === 'customer')
        .map((l) => new Date(l.at));
      const followAt = followUpTime(
        now,
        parsed?.followUpInHours ?? null,
        usualReplyHour(customerTimes, tz),
        tz,
      );
      const usage = res?.usage ?? {};
      const model = String(res?.model ?? '');
      const promptTokens = Number(usage.promptTokens ?? 0);
      const completionTokens = Number(usage.completionTokens ?? 0);
      const costUsd = callCostUsd(model, { promptTokens, completionTokens });
      await this.save(organizationId, leadId, {
        status: parsed ? 'ready' : 'error',
        sourceLastMessageAt: lastAt,
        likelyQuestions: parsed?.questions ?? [],
        nextMove: parsed?.nextMove ?? {},
        followupAt: parsed ? followAt : null,
        followupWhy: parsed?.followUpWhy ?? null,
        customersLikeYou: like,
        model: model || null,
        promptTokens,
        completionTokens,
        costUsd: costUsd.toFixed(6),
        lastError: parsed ? null : 'The model reply could not be read.',
        computedAt: now,
        expiresAt: new Date(now.getTime() + s.prepExpiryHours * 3600_000),
      });
      return parsed
        ? { status: 'ready', model, promptTokens, completionTokens, costUsd }
        : { status: 'error', error: 'unreadable reply' };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.logger.warn(`quiet prep failed for lead ${leadId}: ${msg}`);
      try {
        // Move past this burst so one bad chat does not retry every minute.
        await this.save(organizationId, leadId, {
          status: 'error',
          lastError: msg.slice(0, 300),
          sourceLastMessageAt: opts.lastMessageAt ?? now,
        });
      } catch {
        /* ignore */
      }
      return { status: 'error', error: msg };
    }
  }

  private async save(
    organizationId: string,
    leadId: string,
    v: Partial<typeof leadQuietPreps.$inferInsert>,
  ) {
    const now = new Date();
    await withOrg(this.db, organizationId, (tx) =>
      tx
        .insert(leadQuietPreps)
        .values({ organizationId, leadId, ...v, updatedAt: now })
        .onConflictDoUpdate({
          target: [leadQuietPreps.organizationId, leadQuietPreps.leadId],
          set: { ...v, updatedAt: now },
        }),
    );
  }

  /** Scheduler hook: due leads of one org, one call each; stops at the spend cap. */
  async runDue(
    organizationId: string,
    now = new Date(),
  ): Promise<{ ran: number; ready: number }> {
    const due = await this.due(organizationId, now);
    let ready = 0;
    for (const d of due) {
      const r = await this.runForLead(organizationId, d.leadId, {
        lastMessageAt: d.lastMessageAt,
        now,
      });
      if (r.status === 'ready') ready++;
      if (r.status === 'budget' || r.status === 'off') break;
    }
    return { ran: due.length, ready };
  }

  private async row(organizationId: string, leadId: string) {
    const [p] = await withOrg(this.db, organizationId, (tx) =>
      tx.execute(sql`
        SELECT p.*, c.last_message_at AS conv_last
          FROM lead_quiet_preps p
          LEFT JOIN leads l ON l.id = p.lead_id AND l.organization_id = p.organization_id
          LEFT JOIN conversations c ON c.id = coalesce(p.conversation_id, l.conversation_id) AND c.organization_id = p.organization_id
         WHERE p.organization_id = ${organizationId} AND p.lead_id = ${leadId} LIMIT 1`),
    ).then(rows);
    return p ?? null;
  }

  private isStale(
    p: any,
    now: Date,
  ): { stale: boolean; why?: 'expired' | 'stale' } {
    if (p.expires_at && new Date(p.expires_at) < now)
      return { stale: true, why: 'expired' };
    if (
      p.conv_last &&
      p.source_last_message_at &&
      new Date(p.conv_last) > new Date(p.source_last_message_at)
    )
      return { stale: true, why: 'stale' };
    return { stale: false };
  }

  /** For brain v3: the prepared block, or empty text when off / none / expired / a newer message came in. */
  async getForPrompt(
    organizationId: string,
    leadId: string,
  ): Promise<QuietPrepForPrompt> {
    const empty = (why: QuietPrepForPrompt['empty']): QuietPrepForPrompt => ({
      text: '',
      questions: [],
      nextMove: {},
      followUpAt: null,
      computedAt: null,
      expiresAt: null,
      empty: why,
    });
    try {
      if (!(await this.settings.moduleOn(organizationId))) return empty('off');
      const p = await this.row(organizationId, leadId);
      if (!p || p.status !== 'ready') return empty('none');
      const st = this.isStale(p, new Date());
      if (st.stale) return empty(st.why);
      const out: QuietPrepForPrompt = {
        text: '',
        questions: p.likely_questions ?? [],
        nextMove: p.next_move ?? {},
        followUpAt: p.followup_at
          ? new Date(p.followup_at).toISOString()
          : null,
        computedAt: p.computed_at
          ? new Date(p.computed_at).toISOString()
          : null,
        expiresAt: p.expires_at ? new Date(p.expires_at).toISOString() : null,
      };
      out.text = quietPrepPromptText(out);
      return out;
    } catch {
      return empty('none');
    }
  }

  /** Web / MCP view, with the lead page's visibility rule. */
  async view(v: EpisodeViewer, leadId: string): Promise<QuietPrepView> {
    await visibleLead(this.db, v, leadId);
    const p = await this.row(v.organizationId, leadId);
    if (!p) {
      return {
        leadId,
        status: 'none',
        questions: [],
        nextMove: {},
        followUpAt: null,
        followUpWhy: null,
        customersLikeYou: null,
        computedAt: null,
        expiresAt: null,
        stale: false,
        model: null,
        costUsd: 0,
      };
    }
    return {
      leadId,
      status: p.status,
      questions: p.likely_questions ?? [],
      nextMove: p.next_move ?? {},
      followUpAt: p.followup_at ? new Date(p.followup_at).toISOString() : null,
      followUpWhy: p.followup_why ?? null,
      customersLikeYou: p.customers_like_you ?? null,
      computedAt: p.computed_at ? new Date(p.computed_at).toISOString() : null,
      expiresAt: p.expires_at ? new Date(p.expires_at).toISOString() : null,
      stale: this.isStale(p, new Date()).stale,
      model: p.model ?? null,
      costUsd: Number(p.cost_usd ?? 0),
    };
  }

  /** "Prepare again now" from the lead page or MCP (one model call). */
  async refresh(
    v: EpisodeViewer,
    leadId: string,
  ): Promise<QuietPrepView & { run: QuietPrepRun }> {
    await visibleLead(this.db, v, leadId);
    const run = await this.runForLead(v.organizationId, leadId);
    return { ...(await this.view(v, leadId)), run };
  }
}
