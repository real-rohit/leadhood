import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { episodeLinks, episodes } from '../../core/database/schema/index.js';
import type {
  EpisodeChose,
  EpisodeLinkKind,
} from '../../core/database/schema/episodes.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { AiSpendCapExceededError } from '../ai/utils/ai-spend-cap.util.js';
import { claudeCallCostUsd } from '../ai/utils/claude-pricing.util.js';
import {
  EPISODE_AI_OP,
  EPISODE_MODEL_HINT,
  EPISODE_NIGHTLY_LOOKBACK_DAYS,
  EPISODE_QUIET_MS,
  type OutcomeMark,
  type Stretch,
  type StretchMessage,
} from './contracts.js';
import {
  mergeSituation,
  normalizeValue,
  segmentKey,
  situationFromLead,
  splitStretches,
  whoHandled,
} from './episode-boundaries.util.js';
import { loadSituationLookup } from './episode-situation.lookup.js';
import {
  episodeSystemPrompt,
  episodeUserPrompt,
  parseEpisodeReply,
  roughTokens,
} from './episode-prompt.util.js';
import { EpisodeSettingsService } from './episode-settings.service.js';
import { callCostUsd, withOrg } from './episodes-db.util.js';

const rows = <T = any>(r: unknown): T[] =>
  Array.isArray(r) ? (r as T[]) : (((r as any)?.rows ?? []) as T[]);
/** Expected reply size per episode call (JSON with moves, quality, summary). */
const COMPLETION_TOKENS_EST = 350;

export type PendingConversation = {
  conversationId: string;
  leadId: string | null;
  lastMessageAt: Date;
  builtUntil: Date | null;
};

export type BuildOptions = {
  /** Only conversations with a message on or after this time (default: 30 days back). */
  since?: Date;
  /** Only conversations whose last message is on or before this time. */
  until?: Date;
  /** Most episodes this run builds (one model call each). */
  maxEpisodes?: number;
  /** Count and estimate only: no model call, no write. */
  dryRun?: boolean;
  now?: Date;
  /** Stop after this time (scheduler ticks); the next run continues where this one stopped. */
  deadline?: number;
};

export type BuildResult = {
  dryRun: boolean;
  conversations: number;
  stretches: number;
  built: number;
  failed: number;
  stoppedBy: 'cap' | 'budget' | 'deadline' | null;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  /** Dry run: estimated cost of building every stretch found (at most maxEpisodes). */
  estimate?: {
    stretches: number;
    promptTokens: number;
    completionTokens: number;
    costUsd: number;
    model: string;
  };
};

/**
 * Nightly episode builder (design §2.2). One episode per conversation stretch closed by an outcome or
 * 7 quiet days, built from the messages and the ledger with one model call each.
 * - Idempotent: unique (org, conversation, first message); a repeat insert writes nothing, and stretches
 *   that end before the last built episode of that chat are never looked at again.
 * - Resumable: each episode commits on its own; a stop (cap, spend cap, deadline, crash) leaves the rest
 *   for the next run.
 * - The model call goes through generateForService (operation episode_build), so the org's spend cap
 *   applies and the cost is in ai_usage_logs; tokens, model and cost are also kept on the row.
 * A reply that is not readable still stores the episode (without summary) so it is not paid for twice.
 */
@Injectable()
export class EpisodeBuilderService {
  private readonly logger = new Logger(EpisodeBuilderService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: EpisodeSettingsService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private get db() {
    return this.database.db;
  }

  private get ai(): AiCoreService {
    return this.moduleRef.get(AiCoreService, { strict: false });
  }

  /** Conversations with messages after their last built episode, oldest first. */
  async pending(
    organizationId: string,
    opts: { since: Date; until?: Date; limit: number },
  ): Promise<PendingConversation[]> {
    return withOrg(this.db, organizationId, async (tx) => {
      const r = await tx.execute(sql`
        SELECT c.id AS conversation_id, c.active_lead_id AS lead_id, c.last_message_at,
               (SELECT max(e.ended_at) FROM episodes e WHERE e.organization_id = c.organization_id AND e.conversation_id = c.id) AS built_until
          FROM conversations c
         WHERE c.organization_id = ${organizationId}
           AND c.deleted_at IS NULL
           AND c.last_message_at IS NOT NULL
           AND c.last_message_at >= ${opts.since.toISOString()}::timestamptz
           ${opts.until ? sql`AND c.last_message_at <= ${opts.until.toISOString()}::timestamptz` : sql``}
           AND NOT EXISTS (
             SELECT 1 FROM episodes e2
              WHERE e2.organization_id = c.organization_id AND e2.conversation_id = c.id AND e2.ended_at >= c.last_message_at)
           -- Only chats where the customer wrote after the last built episode (broadcast-only chats
           -- would otherwise be read again every night).
           AND EXISTS (
             SELECT 1 FROM messages m
              WHERE m.organization_id = c.organization_id AND m.conversation_id = c.id AND m.sender_type = 'customer'
                AND m.is_internal = false AND m.deleted_at IS NULL
                AND m.created_at > coalesce(
                  (SELECT max(e3.ended_at) FROM episodes e3 WHERE e3.organization_id = c.organization_id AND e3.conversation_id = c.id),
                  ${new Date(opts.since.getTime() - EPISODE_QUIET_MS).toISOString()}::timestamptz))
         ORDER BY c.last_message_at ASC
         LIMIT ${opts.limit}`);
      return rows(r).map((x: any) => ({
        conversationId: x.conversation_id,
        leadId: x.lead_id ?? null,
        lastMessageAt: new Date(x.last_message_at),
        builtUntil: x.built_until ? new Date(x.built_until) : null,
      }));
    });
  }

  /** Messages (no internal notes) of one chat from `from` on, oldest first. */
  async messagesOf(
    organizationId: string,
    conversationId: string,
    from: Date | null,
  ): Promise<StretchMessage[]> {
    const r = await this.db.execute(sql`
      SELECT id, created_at, sender_type, content FROM messages
       WHERE organization_id = ${organizationId} AND conversation_id = ${conversationId}
         AND is_internal = false AND deleted_at IS NULL
         ${from ? sql`AND created_at > ${from.toISOString()}::timestamptz` : sql``}
       ORDER BY created_at ASC
       LIMIT 3000`);
    return rows(r).map((m: any) => ({
      id: m.id,
      at: new Date(m.created_at),
      sender: m.sender_type,
      text: String(m.content ?? ''),
    }));
  }

  /**
   * Closing outcomes of the chat's leads: ledger `outcome` events (won / lost), stage changes into a
   * won / lost stage or a stage whose name says visit (works with the ledger off), accepted proformas.
   */
  async outcomesOf(
    organizationId: string,
    conversationId: string,
    leadIds: string[],
    from: Date | null,
  ): Promise<OutcomeMark[]> {
    const ids = leadIds.filter(Boolean);
    const fromSql = from
      ? sql`AND x.at > ${from.toISOString()}::timestamptz`
      : sql``;
    const leadList = ids.length
      ? sql.join(
          ids.map((i) => sql`${i}::uuid`),
          sql`, `,
        )
      : sql`NULL::uuid`;
    const r = await this.db.execute(sql`
      SELECT * FROM (
        SELECT ce.created_at AS at, ce.payload->>'kind' AS kind, NULL::text AS reason, 'conversation_events:' || ce.id AS ref
          FROM conversation_events ce
         WHERE ce.organization_id = ${organizationId} AND ce.event_type = 'outcome'
           AND (ce.conversation_id = ${conversationId} OR ce.lead_id IN (${leadList}))
           AND ce.payload->>'kind' IN ('won', 'lost')
        UNION ALL
        SELECT la.created_at AS at,
               CASE WHEN s.kind = 'won' THEN 'won' WHEN s.kind = 'lost' THEN 'lost' ELSE 'visit' END AS kind,
               left(la.description, 160) AS reason, 'lead_activities:' || la.id AS ref
          FROM lead_activities la
          JOIN lead_stages s ON s.id::text = la.metadata->>'toStageId' AND s.organization_id = la.organization_id
         WHERE la.organization_id = ${organizationId} AND la.type = 'stage_change' AND la.lead_id IN (${leadList})
           AND (s.kind IN ('won', 'lost') OR s.name ~* 'visit')
        UNION ALL
        SELECT p.accepted_at AS at, 'won' AS kind, 'proforma accepted' AS reason, 'proforma_invoices:' || p.id AS ref
          FROM proforma_invoices p
         WHERE p.organization_id = ${organizationId} AND p.lead_id IN (${leadList})
           AND p.accepted_at IS NOT NULL AND p.deleted_at IS NULL
      ) x
      WHERE x.at IS NOT NULL ${fromSql}
      ORDER BY x.at ASC`);
    const marks: OutcomeMark[] = [];
    for (const m of rows(r)) {
      const at = new Date(m.at);
      // The same move reported twice (ledger + activity row) within a minute counts once.
      if (
        marks.some(
          (k) =>
            k.kind === m.kind &&
            Math.abs(k.at.getTime() - at.getTime()) < 60_000,
        )
      )
        continue;
      marks.push({ kind: m.kind, at, reason: m.reason ?? null, ref: m.ref });
    }
    return marks;
  }

  private async leadRow(organizationId: string, leadId: string | null) {
    if (!leadId) return null;
    const [l] = rows(
      await this.db.execute(
        sql`SELECT id, customer_data, source FROM leads WHERE organization_id = ${organizationId} AND id = ${leadId} AND deleted_at IS NULL LIMIT 1`,
      ),
    );
    return l ?? null;
  }

  private async leadIdsOf(
    organizationId: string,
    conversationId: string,
    activeLeadId: string | null,
  ): Promise<string[]> {
    const r = rows(
      await this.db.execute(
        sql`SELECT id FROM leads WHERE organization_id = ${organizationId} AND conversation_id = ${conversationId} AND deleted_at IS NULL LIMIT 20`,
      ),
    ).map((x: any) => x.id as string);
    return [...new Set([activeLeadId, ...r].filter(Boolean) as string[])];
  }

  /** Closed stretches of one chat not built yet. */
  async stretchesFor(
    organizationId: string,
    p: PendingConversation,
    now: Date,
    since: Date | null,
  ): Promise<{ stretches: Stretch[]; leadIds: string[] }> {
    // Read from the end of the last built episode, or a week before `since` so a stretch that began
    // just before the window is seen whole.
    const from =
      p.builtUntil ??
      (since ? new Date(since.getTime() - EPISODE_QUIET_MS) : null);
    const [msgs, leadIds] = await Promise.all([
      this.messagesOf(organizationId, p.conversationId, from),
      this.leadIdsOf(organizationId, p.conversationId, p.leadId),
    ]);
    const outcomes = await this.outcomesOf(
      organizationId,
      p.conversationId,
      leadIds,
      from,
    );
    return {
      stretches: splitStretches(msgs, outcomes, now, { after: p.builtUntil }),
      leadIds,
    };
  }

  /** What the buyer chose: lines of this lead's accepted (else sent) proforma inside the stretch. */
  private async choseFromProforma(
    organizationId: string,
    leadId: string | null,
    s: Stretch,
  ): Promise<EpisodeChose | null> {
    if (!leadId) return null;
    const [p] = rows(
      await this.db.execute(sql`
        SELECT data FROM proforma_invoices
         WHERE organization_id = ${organizationId} AND lead_id = ${leadId} AND deleted_at IS NULL
           AND kind = 'proforma' AND status IN ('accepted', 'sent', 'viewed')
           AND created_at <= ${new Date(s.endedAt.getTime() + 86_400_000).toISOString()}::timestamptz
         ORDER BY (status = 'accepted') DESC, created_at DESC LIMIT 1`),
    );
    const items = Array.isArray(p?.data?.items) ? p.data.items : [];
    const names = items
      .map((i: any) =>
        String(i?.description ?? '')
          .trim()
          .slice(0, 80),
      )
      .filter(Boolean);
    if (!names.length) return null;
    return {
      productIds: items
        .map((i: any) => i?.productId)
        .filter((x: unknown) => typeof x === 'string'),
      productNames: [...new Set(names as string[])].slice(0, 5),
      from: 'proforma',
    };
  }

  /** First / last ledger event of the stretch and the newest brain version stamped in it. */
  private async ledgerRange(
    organizationId: string,
    conversationId: string,
    leadIds: string[],
    s: Stretch,
  ) {
    const leadList = leadIds.length
      ? sql.join(
          leadIds.map((i) => sql`${i}::uuid`),
          sql`, `,
        )
      : sql`NULL::uuid`;
    const [r] = rows(
      await this.db.execute(sql`
        SELECT
          (SELECT id FROM conversation_events ce WHERE ${rangeSql()} ORDER BY created_at ASC, id ASC LIMIT 1) AS first_id,
          (SELECT id FROM conversation_events ce WHERE ${rangeSql()} ORDER BY created_at DESC, id DESC LIMIT 1) AS last_id,
          (SELECT agent_version_id FROM conversation_events ce WHERE ${rangeSql()} AND agent_version_id IS NOT NULL ORDER BY created_at DESC LIMIT 1) AS version_id`),
    );
    function rangeSql() {
      return sql`ce.organization_id = ${organizationId}
        AND (ce.conversation_id = ${conversationId} OR ce.lead_id IN (${leadList}))
        AND ce.created_at >= ${s.startedAt.toISOString()}::timestamptz
        AND ce.created_at <= ${new Date(s.endedAt.getTime() + 1000).toISOString()}::timestamptz`;
    }
    return {
      firstEventId: r?.first_id ?? null,
      lastEventId: r?.last_id ?? null,
      agentVersionId: r?.version_id ?? null,
    };
  }

  /** Build and store one stretch. Returns 'built' | 'exists' | 'budget' | 'error'. */
  async buildStretch(
    organizationId: string,
    p: PendingConversation,
    leadIds: string[],
    s: Stretch,
  ): Promise<{
    status: 'built' | 'exists' | 'budget' | 'error';
    promptTokens: number;
    completionTokens: number;
    costUsd: number;
    error?: string;
  }> {
    const zero = { promptTokens: 0, completionTokens: 0, costUsd: 0 };
    const leadId = p.leadId ?? leadIds[0] ?? null;
    const first = s.messages[0];
    const last = s.messages[s.messages.length - 1];
    // Already built (another replica, an earlier crashed run): no model call.
    const [have] = await withOrg(this.db, organizationId, (tx) =>
      tx.execute(
        sql`SELECT id FROM episodes WHERE organization_id = ${organizationId} AND conversation_id = ${p.conversationId} AND first_message_id = ${first.id} LIMIT 1`,
      ),
    ).then(rows);
    if (have) return { status: 'exists', ...zero };

    const lead = await this.leadRow(organizationId, leadId);
    const known = situationFromLead(
      lead?.customer_data ?? null,
      lead?.source ?? null,
      await loadSituationLookup(this.database, organizationId),
    );
    let res: any;
    try {
      res = await this.ai.generateForService(
        organizationId,
        EPISODE_AI_OP,
        episodeUserPrompt(s, known),
        episodeSystemPrompt(),
        {
          forceJson: true,
          timeoutMs: 60_000,
        },
      );
    } catch (e) {
      if (e instanceof AiSpendCapExceededError)
        return { status: 'budget', ...zero };
      return {
        status: 'error',
        ...zero,
        error: e instanceof Error ? e.message : String(e),
      };
    }
    const usage = res?.usage ?? {};
    const model = String(res?.model ?? '');
    const promptTokens = Number(usage.promptTokens ?? 0);
    const completionTokens = Number(usage.completionTokens ?? 0);
    const costUsd = callCostUsd(model, {
      promptTokens,
      completionTokens,
      cachedTokens: usage.cachedTokens,
    });
    const parsed = parseEpisodeReply(String(res?.text ?? ''));
    const situation = mergeSituation(known, parsed?.situation ?? {});
    const chose: EpisodeChose =
      s.outcome === 'won'
        ? ((await this.choseFromProforma(organizationId, leadId, s)) ??
          (parsed?.chose.length
            ? { productNames: parsed.chose, from: 'chat' }
            : {}))
        : {};
    const range = await this.ledgerRange(
      organizationId,
      p.conversationId,
      leadIds,
      s,
    );
    let embedding: number[] | null = null;
    if (parsed?.summary) {
      try {
        const v = await this.ai.generateEmbedding(
          organizationId,
          parsed.summary,
        );
        embedding = Array.isArray(v) && v.length === 3072 ? v : null;
      } catch {
        embedding = null;
      }
    }

    const inserted = await withOrg(this.db, organizationId, async (tx) => {
      const [row] = await tx
        .insert(episodes)
        .values({
          organizationId,
          leadId,
          conversationId: p.conversationId,
          firstEventId: range.firstEventId,
          lastEventId: range.lastEventId,
          firstMessageId: first.id,
          lastMessageId: last.id,
          messageCount: s.messages.length,
          startedAt: s.startedAt,
          endedAt: s.endedAt,
          closeReason: s.closeReason,
          situation,
          segmentKey: segmentKey(situation),
          objections: parsed?.objections ?? [],
          moves: parsed?.moves ?? [],
          whoHandled: whoHandled(s.messages),
          outcome: s.outcome,
          outcomeReason: s.outcomeReason,
          outcomeAt: s.outcomeAt,
          chose,
          quality: parsed?.quality ?? {
            note: 'The model reply could not be read.',
          },
          agentVersionId: range.agentVersionId,
          summary: parsed?.summary ?? '',
          embedding,
          model: model || null,
          promptTokens,
          completionTokens,
          costUsd: costUsd.toFixed(6),
        })
        .onConflictDoNothing()
        .returning({ id: episodes.id });
      if (!row) return null;
      const links = (
        [
          { kind: 'outcome' as const, value: s.outcome },
          { kind: 'city', value: normalizeValue(situation.city) },
          {
            kind: 'product_family',
            value: normalizeValue(situation.productFamily),
          },
          {
            kind: 'customer_type',
            value: normalizeValue(situation.customerType),
          },
          { kind: 'use', value: normalizeValue(situation.use) },
          { kind: 'budget_band', value: normalizeValue(situation.budgetBand) },
          ...(parsed?.objections ?? []).map((o) => ({
            kind: 'objection' as const,
            value: o,
          })),
        ] as { kind: EpisodeLinkKind; value: string }[]
      ).filter((l) => l.value);
      if (links.length) {
        await tx
          .insert(episodeLinks)
          .values(
            links.map((l) => ({
              organizationId,
              episodeId: row.id,
              kind: l.kind,
              value: l.value,
            })),
          )
          .onConflictDoNothing();
      }
      return row.id as string;
    });
    return {
      status: inserted ? 'built' : 'exists',
      promptTokens,
      completionTokens,
      costUsd,
    };
  }

  /**
   * Build (or with dryRun, count and estimate) the closed stretches of one org. Used by the nightly job,
   * the backfill CLI and the owner's "build now" (REST / MCP).
   */
  async run(
    organizationId: string,
    opts: BuildOptions = {},
  ): Promise<BuildResult> {
    const now = opts.now ?? new Date();
    const since =
      opts.since ??
      new Date(now.getTime() - EPISODE_NIGHTLY_LOOKBACK_DAYS * 86_400_000);
    const cap = Math.max(
      1,
      Math.min(5000, Math.round(opts.maxEpisodes ?? 200)),
    );
    const dryRun = !!opts.dryRun;
    const out: BuildResult = {
      dryRun,
      conversations: 0,
      stretches: 0,
      built: 0,
      failed: 0,
      stoppedBy: null,
      promptTokens: 0,
      completionTokens: 0,
      costUsd: 0,
    };
    // Module off: nothing is built (a dry run still counts, so the owner can see the cost first).
    if (!dryRun && !(await this.settings.moduleOn(organizationId))) return out;
    let estPrompt = 0;
    let estStretches = 0;
    const system = episodeSystemPrompt();
    const pending = await this.pending(organizationId, {
      since,
      until: opts.until,
      limit: Math.min(5000, cap * 4),
    });
    outer: for (const p of pending) {
      if (opts.deadline && Date.now() > opts.deadline) {
        out.stoppedBy = 'deadline';
        break;
      }
      out.conversations++;
      const { stretches, leadIds } = await this.stretchesFor(
        organizationId,
        p,
        now,
        opts.since ?? null,
      );
      for (const s of stretches) {
        out.stretches++;
        if (dryRun) {
          if (estStretches >= cap) {
            out.stoppedBy = 'cap';
            break outer;
          }
          estStretches++;
          estPrompt +=
            roughTokens(system) + roughTokens(episodeUserPrompt(s, {}));
          continue;
        }
        if (out.built >= cap) {
          out.stoppedBy = 'cap';
          break outer;
        }
        const r = await this.buildStretch(organizationId, p, leadIds, s);
        out.promptTokens += r.promptTokens;
        out.completionTokens += r.completionTokens;
        out.costUsd += r.costUsd;
        if (r.status === 'built') out.built++;
        else if (r.status === 'error') {
          out.failed++;
          this.logger.warn(
            `episode build failed for chat ${p.conversationId}: ${r.error}`,
          );
          // Leave the rest of this chat for the next run (its stretches must be built in order).
          continue outer;
        } else if (r.status === 'budget') {
          out.stoppedBy = 'budget';
          break outer;
        }
      }
    }
    if (dryRun) {
      const estCompletion = estStretches * COMPLETION_TOKENS_EST;
      out.estimate = {
        stretches: estStretches,
        promptTokens: estPrompt,
        completionTokens: estCompletion,
        costUsd: Number(
          claudeCallCostUsd(EPISODE_MODEL_HINT, {
            promptTokens: estPrompt,
            completionTokens: estCompletion,
          }).toFixed(4),
        ),
        model: EPISODE_MODEL_HINT,
      };
    }
    out.costUsd = Number(out.costUsd.toFixed(6));
    return out;
  }
}
