import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { and, eq, gte, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { assistantSuggestions } from '../../core/database/schema/assistant.js';
import { canDirect } from './assistant-directives.service.js';
import type { SuggestionKind, SuggestionResult, WatchItem } from './assistant.types.js';

export const SUGGESTION_RESULTS: readonly SuggestionResult[] = ['shown', 'acted', 'edited', 'dismissed', 'snoozed', 'fewer', 'expired'];

export type SuggestionSurface = 'agent' | 'inbox' | 'lead' | 'task' | 'call' | 'powerhour' | 'push';

export type SuggestionReportRow = {
  kind: string;
  shown: number;
  acted: number;
  edited: number;
  dismissed: number;
  snoozed: number;
  fewer: number;
  expired: number;
  /** (acted + edited) / shown, 0–1. */
  actedRate: number;
  /** Median seconds from shown to acted / edited, null when none. */
  medianReactionSec: number | null;
};

export type SuggestionReport = {
  days: number;
  rows: SuggestionReportRow[];
  /** Kinds under 15 % acted-on after ≥ 20 shows (spec §9: default off after 3 weeks). */
  lowValueKinds: string[];
  perMember?: Array<{ userId: string; shown: number; acted: number }>;
};

export const LOW_VALUE_RATE = 0.15;
export const LOW_VALUE_MIN_SHOWN = 20;

/**
 * Suggestions telemetry (spec §3.9, CONTRACT §13): one row per suggestion shown
 * (`assistant_suggestions`), updated when the member acts, edits, dismisses, snoozes or asks
 * for fewer. No model, no bodies: kind, key, ids, surface, urgency and timings only.
 */
@Injectable()
export class AssistantSuggestionsService {
  private readonly logger = new Logger(AssistantSuggestionsService.name);

  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  /**
   * A suggestion / nudge was rendered. Returns the row id (the client's `suggestionId`); the same
   * key shown again within the day updates the row instead of adding one. Never throws.
   */
  async shown(input: {
    organizationId: string;
    userId: string;
    kind: SuggestionKind | string;
    key: string;
    leadId?: string | null;
    conversationId?: string | null;
    surface?: SuggestionSurface;
    urgency?: string | null;
    meta?: Record<string, unknown>;
  }): Promise<string | null> {
    try {
      const since = new Date(Date.now() - 24 * 3600_000);
      const [existing] = await this.db
        .select({ id: assistantSuggestions.id })
        .from(assistantSuggestions)
        .where(
          and(
            eq(assistantSuggestions.organizationId, input.organizationId),
            eq(assistantSuggestions.userId, input.userId),
            eq(assistantSuggestions.key, input.key),
            gte(assistantSuggestions.shownAt, since),
          ),
        )
        .limit(1);
      if (existing) return existing.id;
      const [row] = await this.db
        .insert(assistantSuggestions)
        .values({
          organizationId: input.organizationId,
          userId: input.userId,
          kind: String(input.kind).slice(0, 40),
          key: input.key.slice(0, 200),
          leadId: input.leadId || null,
          conversationId: input.conversationId || null,
          surface: input.surface || 'agent',
          urgency: input.urgency || null,
          meta: input.meta || {},
        })
        .returning({ id: assistantSuggestions.id });
      return row?.id ?? null;
    } catch (err) {
      this.logger.warn(`suggestion shown log failed: ${String(err)}`);
      return null;
    }
  }

  /** Watch items as they are rendered: writes `suggestionId` on each (best effort). */
  async stamp(organizationId: string, userId: string, items: WatchItem[], surface: SuggestionSurface = 'agent'): Promise<WatchItem[]> {
    const out: WatchItem[] = [];
    for (const item of items) {
      const suggestionId = await this.shown({
        organizationId,
        userId,
        kind: item.kind,
        key: item.key,
        leadId: item.leadId ?? null,
        conversationId: item.conversationId ?? null,
        surface,
        urgency: item.urgency,
      });
      out.push({ ...item, suggestionId });
    }
    return out;
  }

  /**
   * The member reacted (`POST /assistant/events {type:'suggestion', suggestionId, result}` or MCP
   * `rate_agent_suggestion`). Only the row's own member may rate it; `shown` is not a result.
   */
  async result(
    organizationId: string,
    userId: string,
    suggestionId: string,
    result: SuggestionResult,
    meta?: Record<string, unknown>,
  ): Promise<{ ok: boolean }> {
    if (!SUGGESTION_RESULTS.includes(result) || result === 'shown') throw new ForbiddenException('Unknown result');
    if (!/^[0-9a-f-]{36}$/i.test(suggestionId || '')) throw new ForbiddenException('Unknown suggestion');
    const [row] = await this.db
      .select({ id: assistantSuggestions.id, shownAt: assistantSuggestions.shownAt, userId: assistantSuggestions.userId })
      .from(assistantSuggestions)
      .where(and(eq(assistantSuggestions.id, suggestionId), eq(assistantSuggestions.organizationId, organizationId)))
      .limit(1);
    if (!row || row.userId !== userId) throw new ForbiddenException('Unknown suggestion');
    const now = new Date();
    const reactionSec = Math.max(0, Math.round((now.getTime() - new Date(row.shownAt).getTime()) / 1000));
    await this.db
      .update(assistantSuggestions)
      .set({
        result,
        resultAt: now,
        reactionSec,
        ...(meta ? { meta: sql`COALESCE(${assistantSuggestions.meta}, '{}'::jsonb) || ${JSON.stringify(meta)}::jsonb` } : {}),
      })
      .where(eq(assistantSuggestions.id, suggestionId));
    return { ok: true };
  }

  /** Acceptance per kind over the last N days (owner / admin; a member sees only their own rows). */
  async report(
    organizationId: string,
    viewer: { userId: string; role: string },
    opts: { days?: number; userId?: string | null } = {},
  ): Promise<SuggestionReport> {
    const days = Math.max(1, Math.min(90, Math.round(Number(opts.days) || 28)));
    const boss = canDirect(viewer.role);
    const userId = boss ? (opts.userId || null) : viewer.userId;
    const rows = (await this.db.execute(sql`
      SELECT kind,
        count(*)::int AS shown,
        count(*) FILTER (WHERE result = 'acted')::int AS acted,
        count(*) FILTER (WHERE result = 'edited')::int AS edited,
        count(*) FILTER (WHERE result = 'dismissed')::int AS dismissed,
        count(*) FILTER (WHERE result = 'snoozed')::int AS snoozed,
        count(*) FILTER (WHERE result = 'fewer')::int AS fewer,
        count(*) FILTER (WHERE result = 'expired')::int AS expired,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY reaction_sec) FILTER (WHERE result IN ('acted','edited')) AS median_reaction_sec
      FROM assistant_suggestions
      WHERE organization_id = ${organizationId}
        AND shown_at > now() - (${days}::int * interval '1 day')
        ${userId ? sql`AND user_id = ${userId}` : sql``}
      GROUP BY kind
      ORDER BY shown DESC
    `)) as unknown as Array<Record<string, unknown>>;
    const out: SuggestionReportRow[] = rows.map((r) => {
      const shown = Number(r.shown) || 0;
      const acted = Number(r.acted) || 0;
      const edited = Number(r.edited) || 0;
      const med = r.median_reaction_sec === null || r.median_reaction_sec === undefined ? null : Number(r.median_reaction_sec);
      return {
        kind: String(r.kind),
        shown,
        acted,
        edited,
        dismissed: Number(r.dismissed) || 0,
        snoozed: Number(r.snoozed) || 0,
        fewer: Number(r.fewer) || 0,
        expired: Number(r.expired) || 0,
        actedRate: shown ? (acted + edited) / shown : 0,
        medianReactionSec: med === null || Number.isNaN(med) ? null : Math.round(med),
      };
    });
    const report: SuggestionReport = {
      days,
      rows: out,
      lowValueKinds: out.filter((r) => r.shown >= LOW_VALUE_MIN_SHOWN && r.actedRate < LOW_VALUE_RATE).map((r) => r.kind),
    };
    if (boss && !userId) {
      const members = (await this.db.execute(sql`
        SELECT user_id, count(*)::int AS shown, count(*) FILTER (WHERE result IN ('acted','edited'))::int AS acted
        FROM assistant_suggestions
        WHERE organization_id = ${organizationId} AND shown_at > now() - (${days}::int * interval '1 day')
        GROUP BY user_id ORDER BY shown DESC LIMIT 50
      `)) as unknown as Array<Record<string, unknown>>;
      report.perMember = members.map((m) => ({ userId: String(m.user_id), shown: Number(m.shown) || 0, acted: Number(m.acted) || 0 }));
    }
    return report;
  }

  /** Rows still `shown` after 24 h are expired (nightly, cheap). */
  async expireStale(): Promise<number> {
    try {
      const res = (await this.db.execute(sql`
        UPDATE assistant_suggestions SET result = 'expired', result_at = now()
        WHERE result = 'shown' AND shown_at < now() - interval '24 hours'
      `)) as unknown as { rowCount?: number; count?: number };
      return Number(res?.rowCount ?? res?.count ?? 0);
    } catch (err) {
      this.logger.warn(`suggestion expiry failed: ${String(err)}`);
      return 0;
    }
  }
}
