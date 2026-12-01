import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  addDaysToKey,
  loadOrgTimezone,
  parseNaiveInZone,
  zonedDateKey,
} from '../../../shared/utils/org-timezone.util.js';
import type { TextKind, TextRef } from '../contracts.js';

/** Rupees per dollar for the diary's ₹ line ($0.20 ≈ ₹17, plan §8 D8). Display only. */
export const DIARY_USD_INR = 85;

/** problems first (failures, unknown steps, skipped and late duties), then held / refused, then done. */
export type DiarySection = 'problems' | 'held' | 'done';

export interface DiaryItem extends TextRef {
  section: DiarySection;
  at: string;
  runId?: string | null;
  holdId?: string | null;
  journalId?: string | null;
  leadId?: string | null;
  /** A journal row that still has an undo recipe inside the 7-day window. */
  undoable?: boolean;
}

export interface DiaryDay {
  employeeId: string;
  date: string;
  timezone: string;
  spentUsd: number;
  spentInr: number;
  items: DiaryItem[];
  counts: Record<DiarySection, number>;
}

const SECTION_ORDER: Record<DiarySection, number> = {
  problems: 0,
  held: 1,
  done: 2,
};
const PROBLEM_KINDS = new Set([
  'diary.failed',
  'diary.unknown_step',
  'diary.skipped_duty',
  'diary.late_duty',
  'diary.chain_break',
  'diary.budget_reached',
  'diary.cap_reached',
  'diary.auto_paused',
  'diary.manipulation_flag',
  'diary.dropped_event',
  'diary.stopped',
]);

const JOURNAL_KIND_TO_TEXT: Record<string, TextKind> = {
  write: 'diary.done',
  would_do: 'diary.would_do',
  suggest: 'diary.suggested',
  hold: 'diary.held',
  deny: 'diary.refused',
  undo: 'diary.undone',
  stop: 'diary.stopped',
  skipped_duty: 'diary.skipped_duty',
  dropped_event: 'diary.dropped_event',
  unknown_step: 'diary.unknown_step',
  manipulation_flag: 'diary.manipulation_flag',
  chain_break: 'diary.chain_break',
};

type Row = Record<string, unknown>;
const iso = (v: unknown) =>
  (v instanceof Date ? v : new Date(String(v))).toISOString();
/**
 * A run that stopped at a per-run cap (12 steps / 60k tokens / 10 min / $0.05) is a problem, not
 * "waiting": nobody can approve it. Counted as held it showed "1 waiting" on every daily digest of a
 * Bot Fixer that never finished a run (prod, 11–17 Nov 2026).
 */
export const RUN_CAP_REASON = 'refusal.run_cap';
export const sectionOf = (kind: string, reasonKind?: string | null): DiarySection =>
  PROBLEM_KINDS.has(kind) || (kind === 'diary.refused' && reasonKind === RUN_CAP_REASON)
    ? 'problems'
    : kind === 'diary.held' || kind === 'diary.refused'
      ? 'held'
      : 'done';

/**
 * Diary v0 (plan §2 "Diary", §4 "The system writes the diary"): one org day of an employee, built by
 * SQL from what the system recorded — the journal, the run rows and the holds table — never from
 * what the model says about itself. Failures and skipped duties come first. Texts are `{kind,
 * params}` for i18n (API doc §6).
 */
@Injectable()
export class DiaryService {
  constructor(private readonly database: DatabaseService) {}

  private async rows(query: ReturnType<typeof sql>): Promise<Row[]> {
    return await this.database.db.execute(query);
  }

  /** `date` = YYYY-MM-DD in the org time zone (default: today there). */
  async forDay(
    organizationId: string,
    employeeId: string,
    date?: string | null,
  ): Promise<DiaryDay> {
    const tz = await loadOrgTimezone(this.database.db, organizationId);
    const day =
      date && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? date
        : zonedDateKey(new Date(), tz);
    const from =
      parseNaiveInZone(`${day}T00:00`, tz) ?? new Date(`${day}T00:00:00Z`);
    const to =
      parseNaiveInZone(`${addDaysToKey(day, 1)}T00:00`, tz) ??
      new Date(from.getTime() + 86_400_000);
    const f = from.toISOString();
    const t = to.toISOString();

    const [runs, holds, journal, spend, employee] = await Promise.all([
      this.rows(sql`
        SELECT id, duty_kind, status, error, outcome, started_at, cost_usd
        FROM ai_employee_runs
        WHERE organization_id = ${organizationId} AND employee_id = ${employeeId}
          AND started_at >= ${f}::timestamptz AND started_at < ${t}::timestamptz
        ORDER BY started_at`),
      this.rows(sql`
        SELECT id, tool, status, lead_id, run_id, created_at
        FROM ai_employee_holds
        WHERE organization_id = ${organizationId} AND employee_id = ${employeeId}
          AND created_at >= ${f}::timestamptz AND created_at < ${t}::timestamptz
        ORDER BY created_at`),
      this.rows(sql`
        SELECT id, kind, tool, run_id, hold_id, lead_id, result, undo, created_at
        FROM ai_employee_journal
        WHERE organization_id = ${organizationId} AND employee_id = ${employeeId}
          AND created_at >= ${f}::timestamptz AND created_at < ${t}::timestamptz
          AND erased_at IS NULL AND kind <> 'hold_decision'
        ORDER BY seq
        LIMIT 500`),
      this.rows(sql`
        SELECT COALESCE(sum(cost_estimate::numeric), 0)::float AS usd
        FROM ai_usage_logs
        WHERE organization_id = ${organizationId} AND employee_id = ${employeeId}
          AND created_at >= ${f}::timestamptz AND created_at < ${t}::timestamptz`),
      this.rows(sql`
        SELECT daily_budget_usd FROM ai_employees
        WHERE organization_id = ${organizationId} AND id = ${employeeId} LIMIT 1`),
    ]);

    const items: DiaryItem[] = [];
    const push = (
      kind: TextKind,
      params: TextRef['params'],
      extra: Omit<DiaryItem, 'kind' | 'params' | 'section'>,
    ) =>
      items.push({
        section: sectionOf(kind, typeof params?.reasonKind === 'string' ? params.reasonKind : null),
        kind,
        ...(params ? { params } : {}),
        ...extra,
      });

    // Runs: the runner writes these rows itself (status, its own action list), not the model.
    let runCost = 0;
    for (const r of runs) {
      const at = iso(r.started_at);
      const runId = String(r.id);
      const outcome = (r.outcome ?? {}) as {
        actions?: Array<{ tool: string; ok: boolean }>;
        lateMinutes?: number;
        scheduledAt?: string;
        stopped?: string | null;
      };
      runCost += Number(r.cost_usd) || 0;
      const dutyKind = String(r.duty_kind);
      if (r.status === 'skipped') {
        push(
          'diary.skipped_duty',
          { dutyKind, at: outcome.scheduledAt ?? at },
          { at, runId },
        );
        continue;
      }
      if (r.status === 'failed')
        push(
          'diary.failed',
          {
            tool: dutyKind,
            error: (typeof r.error === 'string' ? r.error : '').slice(0, 200),
          },
          { at, runId },
        );
      if (r.status === 'budget')
        push(
          'diary.budget_reached',
          { spentInr: 0, limitInr: 0 },
          { at, runId },
        );
      if (typeof outcome.lateMinutes === 'number' && outcome.lateMinutes > 0) {
        push(
          'diary.late_duty',
          { dutyKind, minutesLate: outcome.lateMinutes },
          { at, runId },
        );
      }
      const done = new Map<string, number>();
      for (const a of outcome.actions ?? []) {
        if (a.ok) done.set(a.tool, (done.get(a.tool) ?? 0) + 1);
        else
          push(
            'diary.failed',
            { tool: a.tool, error: 'failed' },
            { at, runId },
          );
      }
      for (const [tool, count] of done)
        push('diary.done', { tool, count }, { at, runId });
    }

    for (const h of holds) {
      push(
        'diary.held',
        {
          tool: String(h.tool),
          holdId: String(h.id),
          status: String(h.status),
        },
        {
          at: iso(h.created_at),
          holdId: String(h.id),
          runId: (h.run_id as string) ?? null,
          leadId: (h.lead_id as string) ?? null,
        },
      );
    }

    const undoUntil = Date.now() - 7 * 86_400_000;
    for (const j of journal) {
      const kind = JOURNAL_KIND_TO_TEXT[String(j.kind)];
      if (!kind) continue;
      // Holds already have their row from the holds table.
      if (kind === 'diary.held') continue;
      const result = j.result as TextRef | null;
      const at = iso(j.created_at);
      const params: TextRef['params'] =
        kind === 'diary.refused'
          ? {
              tool: typeof j.tool === 'string' ? j.tool : '',
              reasonKind: result?.kind ?? '',
            }
          : {
              tool: typeof j.tool === 'string' ? j.tool : '',
              ...(result?.params ?? {}),
            };
      push(kind, params, {
        at,
        journalId: String(j.id),
        runId: (j.run_id as string) ?? null,
        holdId: (j.hold_id as string) ?? null,
        leadId: (j.lead_id as string) ?? null,
        ...(kind === 'diary.done' &&
        j.undo &&
        new Date(at).getTime() > undoUntil
          ? { undoable: true }
          : {}),
      });
    }

    items.sort(
      (a, z) =>
        SECTION_ORDER[a.section] - SECTION_ORDER[z.section] ||
        a.at.localeCompare(z.at),
    );
    // Usage rows carry employee_id since P0; older days fall back to what the runs recorded.
    const logged = Number(spend[0]?.usd) || 0;
    const spentUsd = Math.round(Math.max(logged, runCost) * 1e4) / 1e4;
    const inr = (usd: number) => Math.round(usd * DIARY_USD_INR * 100) / 100;
    const limitUsd = Number(employee[0]?.daily_budget_usd) || 0;
    for (const i of items) {
      if (i.kind === 'diary.budget_reached')
        i.params = { spentInr: inr(spentUsd), limitInr: inr(limitUsd) };
    }
    const counts: Record<DiarySection, number> = {
      problems: 0,
      held: 0,
      done: 0,
    };
    for (const i of items) counts[i.section]++;
    return {
      employeeId,
      date: day,
      timezone: tz,
      spentUsd,
      spentInr: inr(spentUsd),
      items,
      counts,
    };
  }
}
