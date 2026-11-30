import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  conversations,
  leadBuyerStates,
  messages,
} from '../../../core/database/schema/index.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { AiSpendCapExceededError } from '../../ai/utils/ai-spend-cap.util.js';
import { MemorySettingsService } from '../memory-settings.service.js';
import {
  BUYER_MIND_AI_OP,
  BUYER_MIND_LOOKBACK_MS,
  BUYER_MIND_MESSAGES,
  BUYER_MIND_PER_TICK,
  BUYER_MIND_QUIET_MS,
  type BuyerMindField,
  type BuyerMindState,
} from './customer-file.contracts.js';
import {
  buyerMindSystemPrompt,
  buyerMindUserPrompt,
  correctBuyerMind,
  mergeBuyerMind,
  parseBuyerMindReply,
  readBuyerMind,
  type ChatLine,
} from './buyer-mind.util.js';

export type BuyerMindRow = {
  state: BuyerMindState;
  version: number;
  computedAt: string | null;
  model: string | null;
  sourceLastMessageAt: string | null;
};

export type BuyerMindRun =
  | {
      status: 'updated' | 'unchanged';
      changed: BuyerMindField[];
      model: string;
      promptTokens: number;
      completionTokens: number;
    }
  | { status: 'off' | 'empty' | 'budget' | 'error'; error?: string };

/**
 * Buyer-mind state per lead (top-seller deep dive §2.1, sleep-time compute §2.5). One model call per
 * quiet conversation, run by the memory scheduler after the chat has been quiet for
 * BUYER_MIND_QUIET_MS; never inside the customer's turn. The call goes through generateForService
 * (operation memory_buyer_mind), so the org's spend cap applies and the cost is logged in
 * ai_usage_logs; tokens and model are also kept on the row. Off unless settings.memory.customerFile.
 */
@Injectable()
export class BuyerMindService {
  private readonly logger = new Logger(BuyerMindService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: MemorySettingsService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private get db() {
    return this.database.db;
  }

  private get ai(): AiCoreService {
    return this.moduleRef.get(AiCoreService, { strict: false });
  }

  async get(organizationId: string, leadId: string): Promise<BuyerMindRow> {
    const [row] = await this.db
      .select()
      .from(leadBuyerStates)
      .where(
        and(
          eq(leadBuyerStates.organizationId, organizationId),
          eq(leadBuyerStates.leadId, leadId),
        ),
      )
      .limit(1);
    if (!row)
      return {
        state: readBuyerMind(null),
        version: 0,
        computedAt: null,
        model: null,
        sourceLastMessageAt: null,
      };
    return {
      state: readBuyerMind(row.state),
      version: row.version,
      computedAt: row.computedAt?.toISOString() ?? null,
      model: row.model ?? null,
      sourceLastMessageAt: row.sourceLastMessageAt?.toISOString() ?? null,
    };
  }

  private async save(
    organizationId: string,
    leadId: string,
    state: BuyerMindState,
    extra: Partial<typeof leadBuyerStates.$inferInsert>,
  ): Promise<number> {
    const now = new Date();
    const [row] = await this.db
      .insert(leadBuyerStates)
      .values({
        organizationId,
        leadId,
        state: state as any,
        version: 1,
        ...extra,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [leadBuyerStates.organizationId, leadBuyerStates.leadId],
        set: {
          state: state as any,
          version: sql`${leadBuyerStates.version} + 1`,
          ...extra,
          updatedAt: now,
        },
      })
      .returning({ version: leadBuyerStates.version });
    return row.version;
  }

  /** A person's correction (UI / MCP). The caller has checked the viewer may write this lead. */
  async correct(
    organizationId: string,
    leadId: string,
    field: BuyerMindField,
    input: { value?: string | null; verdict: 'confirm' | 'wrong' },
    byUserId: string,
  ): Promise<BuyerMindRow> {
    const cur = await this.get(organizationId, leadId);
    const next = correctBuyerMind(cur.state, field, input, byUserId);
    await this.save(organizationId, leadId, next, { updatedBy: byUserId });
    return this.get(organizationId, leadId);
  }

  /** Orgs with the customer file on (memory v2 module on + settings.memory.customerFile). */
  private async orgEnabled(organizationId: string): Promise<boolean> {
    try {
      const s = await this.settings.state(organizationId);
      return s.enabled && s.mode !== 'off' && s.customerFile;
    } catch {
      return false;
    }
  }

  /**
   * Leads whose chat went quiet: last message older than the quiet time, inside the look-back, and
   * newer than what the job last read for that lead.
   */
  async due(
    organizationIds: string[],
    now = new Date(),
    limit = BUYER_MIND_PER_TICK,
  ): Promise<
    { organizationId: string; leadId: string; lastMessageAt: Date }[]
  > {
    const orgs: string[] = [];
    for (const id of organizationIds)
      if (await this.orgEnabled(id)) orgs.push(id);
    if (!orgs.length) return [];
    const quietBefore = new Date(now.getTime() - BUYER_MIND_QUIET_MS);
    const since = new Date(now.getTime() - BUYER_MIND_LOOKBACK_MS);
    const rows = await this.db
      .select({
        organizationId: conversations.organizationId,
        leadId: conversations.activeLeadId,
        lastMessageAt: conversations.lastMessageAt,
      })
      .from(conversations)
      .leftJoin(
        leadBuyerStates,
        and(
          eq(leadBuyerStates.organizationId, conversations.organizationId),
          eq(leadBuyerStates.leadId, conversations.activeLeadId),
        ),
      )
      .where(
        and(
          inArray(conversations.organizationId, orgs),
          sql`${conversations.activeLeadId} IS NOT NULL`,
          isNull(conversations.deletedAt),
          lte(conversations.lastMessageAt, quietBefore),
          gte(conversations.lastMessageAt, since),
          or(
            isNull(leadBuyerStates.sourceLastMessageAt),
            sql`${leadBuyerStates.sourceLastMessageAt} < ${conversations.lastMessageAt}`,
          ),
        ),
      )
      .orderBy(desc(conversations.lastMessageAt))
      .limit(limit);
    return rows.filter((r) => r.leadId && r.lastMessageAt) as {
      organizationId: string;
      leadId: string;
      lastMessageAt: Date;
    }[];
  }

  /** The chat of a lead, newest BUYER_MIND_MESSAGES, oldest first. Internal notes stay out. */
  async chat(
    organizationId: string,
    leadId: string,
  ): Promise<{ lines: ChatLine[]; lastAt: Date | null }> {
    const convs = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          eq(conversations.activeLeadId, leadId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(5);
    if (!convs.length) return { lines: [], lastAt: null };
    const rows = await this.db
      .select({
        id: messages.id,
        sender: messages.senderType,
        text: messages.content,
        at: messages.createdAt,
      })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, organizationId),
          inArray(
            messages.conversationId,
            convs.map((c) => c.id),
          ),
          eq(messages.isInternal, false),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(BUYER_MIND_MESSAGES);
    rows.reverse();
    const who = (s: string): ChatLine['who'] =>
      s === 'customer' ? 'customer' : s === 'system' ? 'system' : 'agent';
    return {
      lines: rows
        .filter((r) => r.text?.trim())
        .map((r) => ({
          id: r.id,
          at: r.at.toISOString(),
          who: who(String(r.sender)),
          text: r.text,
        })),
      lastAt: rows.length ? rows[rows.length - 1].at : null,
    };
  }

  /** One quiet conversation → one model call → merged state. Never throws. */
  async runForLead(
    organizationId: string,
    leadId: string,
    opts: { force?: boolean; lastMessageAt?: Date | null } = {},
  ): Promise<BuyerMindRun> {
    try {
      if (!opts.force && !(await this.orgEnabled(organizationId)))
        return { status: 'off' };
      const cur = await this.get(organizationId, leadId);
      const { lines, lastAt } = await this.chat(organizationId, leadId);
      const mark = opts.lastMessageAt ?? lastAt ?? new Date();
      if (!lines.some((l) => l.who === 'customer')) {
        await this.save(organizationId, leadId, cur.state, {
          sourceLastMessageAt: mark,
          lastError: null,
        });
        return { status: 'empty' };
      }
      const { prompt, refs } = buyerMindUserPrompt(cur.state, lines);
      let res;
      try {
        res = await this.ai.generateForService(
          organizationId,
          BUYER_MIND_AI_OP,
          prompt,
          buyerMindSystemPrompt(),
          {
            forceJson: true,
            timeoutMs: 45_000,
          },
        );
      } catch (e) {
        if (e instanceof AiSpendCapExceededError) return { status: 'budget' };
        throw e;
      }
      const proposed = parseBuyerMindReply(String(res?.text ?? ''), refs);
      const { state, changed } = mergeBuyerMind(cur.state, proposed);
      const usage = res?.usage ?? { promptTokens: 0, completionTokens: 0 };
      await this.save(organizationId, leadId, state, {
        sourceLastMessageAt: mark,
        computedAt: new Date(),
        model: res?.model ?? null,
        promptTokens: usage.promptTokens ?? 0,
        completionTokens: usage.completionTokens ?? 0,
        lastError: null,
      });
      return {
        status: changed.length ? 'updated' : 'unchanged',
        changed,
        model: String(res?.model ?? ''),
        promptTokens: usage.promptTokens ?? 0,
        completionTokens: usage.completionTokens ?? 0,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.logger.warn(`buyer mind failed for lead ${leadId}: ${msg}`);
      try {
        // Record the error and move past this burst, so one bad chat does not retry every minute.
        await this.db
          .update(leadBuyerStates)
          .set({
            lastError: msg.slice(0, 300),
            sourceLastMessageAt: opts.lastMessageAt ?? new Date(),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(leadBuyerStates.organizationId, organizationId),
              eq(leadBuyerStates.leadId, leadId),
            ),
          );
      } catch {
        /* ignore */
      }
      return { status: 'error', error: msg };
    }
  }

  /** Scheduler hook: run the due leads of these orgs, one call each. */
  async runDue(
    organizationIds: string[],
    now = new Date(),
  ): Promise<{ ran: number; updated: number }> {
    const due = await this.due(organizationIds, now);
    let updated = 0;
    for (const d of due) {
      const r = await this.runForLead(d.organizationId, d.leadId, {
        lastMessageAt: d.lastMessageAt,
      });
      if (r.status === 'updated') updated++;
      if (r.status === 'budget') break;
    }
    return { ran: due.length, updated };
  }
}
