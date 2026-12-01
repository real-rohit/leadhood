import { Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  assistantDirectiveEvents,
  assistantDirectiveReads,
  assistantDirectives,
  assistantMessages,
} from '../../core/database/schema/index.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { tr } from '../task-engine/i18n/translate.js';
import { resolveAudienceUserIds } from './assistant-audience.util.js';
import { AssistantContextService, type AssistantMember, type TouchedByUser } from './assistant-context.service.js';
import { occurrenceFor, scheduleOf } from './assistant-directive-schedule.util.js';
import type { AssistantBlock, AssistantLanguage, DirectiveReport, WatchSettings } from './assistant.types.js';

type Row = typeof assistantDirectives.$inferSelect;

export type ReportPerMember = DirectiveReport['perMember'][number];

/** Pure: the report lines + per-member rows from the touch map and reads (exported for the spec). */
export function buildReportRows(input: {
  row: Pick<Row, 'leadIds' | 'text'>;
  reach: Array<{ userId: string; name: string }>;
  touched: Map<string, TouchedByUser>;
  reads: Array<{ userId: string; doneAt: Date | null }>;
  lang: AssistantLanguage;
  day?: string | null;
}): DirectiveReport {
  const total = (input.row.leadIds || []).length;
  const perMember: ReportPerMember[] = input.reach.map((m) => {
    const t = input.touched.get(m.userId);
    const read = input.reads.find((r) => r.userId === m.userId);
    return {
      userId: m.userId,
      name: m.name,
      touched: t?.leads.size ?? 0,
      total,
      calls: t?.calls ?? 0,
      messages: t?.messages ?? 0,
      stageMoves: t?.stageMoves ?? 0,
      done: !!read?.doneAt,
    };
  });
  const lines = perMember
    .filter((m) => m.touched || m.calls || m.messages || m.done)
    .map((m) =>
      tr(input.lang, 'assistant.directive.reportLine', {
        name: m.name,
        touched: String(m.touched),
        total: String(m.total),
        calls: String(m.calls),
        messages: String(m.messages),
      }),
    );
  const allLeads = new Set<string>();
  for (const t of input.touched.values()) for (const id of t.leads) allLeads.add(id);
  if (total > 0 && allLeads.size >= total) lines.push(tr(input.lang, 'assistant.directive.reportDone'));
  return { at: new Date().toISOString(), day: input.day ?? null, lines, perMember };
}

/**
 * Instruction reports (addendum A3). Rule-only: events + reads + touchedLeadsByUser → `report` jsonb,
 * a `report` event, one notification per giver and (giver with the AI Agent on) a `directiveReport`
 * thread block. The evening digest is one notification per giver per org day under a Redis once-key.
 */
@Injectable()
export class AssistantDirectiveReportService {
  private readonly logger = new Logger(AssistantDirectiveReportService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly context: AssistantContextService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeGateway,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Progress window: daily rows count since today's occurrence minute, others since creation. */
  async sinceFor(row: Row, tz: string, settings: WatchSettings): Promise<Date> {
    if (scheduleOf(row.schedule) !== 'daily') return row.createdAt;
    const { zonedParts } = await import('../../shared/utils/org-timezone.util.js');
    return occurrenceFor(row, zonedParts(new Date(), tz), tz, settings.startHour).since;
  }

  /** Builds and stores the report for one row (SQL only). Returns the report. */
  async buildReport(
    orgId: string,
    row: Row,
    opts: { members?: AssistantMember[]; tz: string; settings: WatchSettings; day?: string | null; actor?: { userId: string; actorKind: 'owner' | 'manager' | 'system' } },
  ): Promise<DirectiveReport> {
    const members = opts.members ?? (await this.context.members(orgId));
    const teams = await this.context.teams(orgId);
    const live = members.filter((m) => !m.blocked);
    const reachIds = resolveAudienceUserIds(row.audience, live, teams);
    const reach = reachIds.map((id) => ({ userId: id, name: live.find((m) => m.userId === id)?.name || '' }));
    const ids = (row.leadIds || []).map(String);
    const since = await this.sinceFor(row, opts.tz, opts.settings);
    const [touched, reads, lang] = await Promise.all([
      ids.length ? this.context.touchedLeadsByUser(orgId, ids, since).catch(() => new Map<string, TouchedByUser>()) : Promise.resolve(new Map<string, TouchedByUser>()),
      this.db.select().from(assistantDirectiveReads).where(eq(assistantDirectiveReads.directiveId, row.id)),
      this.context.languageOf(orgId, row.createdBy),
    ]);
    const report = buildReportRows({ row, reach, touched, reads, lang, day: opts.day ?? null });
    await this.db
      .update(assistantDirectives)
      .set({ report, updatedAt: new Date() })
      .where(eq(assistantDirectives.id, row.id));
    await this.db.insert(assistantDirectiveEvents).values({
      organizationId: orgId,
      directiveId: row.id,
      kind: 'report',
      actor: opts.actor?.actorKind ?? 'system',
      byUserId: opts.actor?.userId ?? null,
      note: report.lines.slice(0, 3).join(' · ').slice(0, 400),
      data: { day: report.day, perMember: report.perMember },
    });
    return report;
  }

  /** Immediate completion report (always sent, even with directiveReports=false). */
  async doneReport(orgId: string, row: Row, opts: { members?: AssistantMember[]; tz: string; settings: WatchSettings }): Promise<DirectiveReport> {
    const report = await this.buildReport(orgId, row, opts);
    const lang = await this.context.languageOf(orgId, row.createdBy);
    const title = tr(lang, 'assistant.directive.reportTitle', { text: row.text.slice(0, 80) });
    const body = [tr(lang, 'assistant.directive.reportDone'), ...report.lines.slice(0, 3)].join('\n').slice(0, 400);
    await this.deliver(orgId, row.createdBy, title, body, 'assistant_directive_report', [
      this.reportBlock(row.id, title, report, true, false),
    ], opts.members);
    return report;
  }

  /**
   * One combined evening digest per giver per org day for open `daily` / `until_done` rows (A3 (b)).
   * Caller (the directive tick) runs it when `hour >= endHour - 1` (endHour 24 → 23). Returns givers told.
   */
  async eveningDigest(orgId: string, opts: { day: string; tz: string; settings: WatchSettings; members?: AssistantMember[] }): Promise<number> {
    if (opts.settings.directiveReports === false) return 0;
    const rows = await this.db
      .select()
      .from(assistantDirectives)
      .where(
        and(
          eq(assistantDirectives.organizationId, orgId),
          eq(assistantDirectives.kind, 'instruction'),
          inArray(assistantDirectives.status, ['active', 'snoozed']),
          sql`${assistantDirectives.schedule} <> 'once'`,
        ),
      )
      .limit(200);
    if (!rows.length) return 0;
    const members = opts.members ?? (await this.context.members(orgId));
    const byGiver = new Map<string, Row[]>();
    for (const r of rows) byGiver.set(r.createdBy, [...(byGiver.get(r.createdBy) || []), r]);
    let told = 0;
    for (const [giver, list] of byGiver) {
      const once = await this.redis
        .setIfNotExists(`assistant:directive:digest:${orgId}:${giver}:${opts.day}`, '1', 36 * 3600)
        .catch(() => false);
      if (!once) continue;
      try {
        const lang = await this.context.languageOf(orgId, giver);
        const reports = await Promise.all(list.map((r) => this.buildReport(orgId, r, { members, tz: opts.tz, settings: opts.settings, day: opts.day })));
        const doneCount = reports.filter((rep) => rep.perMember.length > 0 && rep.perMember.every((m) => m.done)).length;
        const title = tr(lang, 'assistant.directive.digestTitle', { done: String(doneCount), open: String(list.length - doneCount) });
        const lines = list.map((r, i) => {
          const touched = new Set<string>();
          for (const m of reports[i].perMember) if (m.touched) touched.add(m.userId);
          const touchedLeads = reports[i].perMember.reduce((a, m) => Math.max(a, m.touched), 0);
          return tr(lang, 'assistant.directive.digestLine', { text: r.text.slice(0, 60), touched: String(touchedLeads), total: String((r.leadIds || []).length) });
        });
        await this.db.insert(assistantDirectiveEvents).values({
          organizationId: orgId,
          directiveId: list[0].id,
          kind: 'digest',
          actor: 'system',
          byUserId: null,
          userId: giver,
          note: title,
          data: { day: opts.day, directiveIds: list.map((r) => r.id) },
        });
        const perMember = reports.flatMap((rep, i) => rep.perMember.map((m) => ({ ...m, directiveId: list[i].id })));
        await this.deliver(orgId, giver, title, lines.join('\n').slice(0, 400), 'assistant_directive_digest', [
          {
            type: 'directiveReport',
            directiveId: list[0].id,
            title,
            lines,
            perMember: perMember.map((m) => ({ userId: m.userId, name: m.name, touched: m.touched, total: m.total, done: m.done })),
            done: false,
            digest: true,
          },
        ], members);
        told += 1;
      } catch (err) {
        this.logger.warn(`Instruction digest for ${giver} failed: ${String(err)}`);
      }
    }
    return told;
  }

  /** Legacy "{member} finished" notice kept as a thin wrapper (A3: tellFinished becomes a call here). */
  async tellFinished(orgId: string, row: Row, userId: string) {
    if (row.createdBy === userId) return;
    const names = await this.context.userNames([userId]);
    const lang = await this.context.languageOf(orgId, row.createdBy);
    await this.notifications
      .createNotification(
        orgId,
        row.createdBy,
        tr(lang, 'assistant.directiveFinishedTitle', { name: names.get(userId) || '' }),
        row.text.slice(0, 200),
        'workflow_alert',
        { event: 'assistant_directive_done', directiveId: row.id, memberUserId: userId },
      )
      .catch(() => undefined);
  }

  reportBlock(directiveId: string, title: string, report: DirectiveReport, done: boolean, digest: boolean): AssistantBlock {
    return {
      type: 'directiveReport',
      directiveId,
      title,
      lines: report.lines,
      perMember: report.perMember.map((m) => ({ userId: m.userId, name: m.name, touched: m.touched, total: m.total, done: m.done })),
      done,
      digest,
    };
  }

  /** Notification always; thread copy only when the giver has the AI Agent on (owner decision 8). */
  private async deliver(
    orgId: string,
    giver: string,
    title: string,
    body: string,
    event: 'assistant_directive_report' | 'assistant_directive_digest',
    blocks: AssistantBlock[],
    members?: AssistantMember[],
  ) {
    await this.notifications
      .createNotification(orgId, giver, title.slice(0, 120), body, 'workflow_alert', { event, link: '/dashboard/agent/instructions' })
      .catch(() => undefined);
    const list = members ?? (await this.context.members(orgId));
    const giverRow = list.find((m) => m.userId === giver);
    if (!giverRow?.aiAgent) return;
    await this.db
      .insert(assistantMessages)
      .values({
        organizationId: orgId,
        userId: giver,
        role: 'assistant',
        text: title,
        blocks,
        llm: [{ role: 'assistant', content: `${title}\n${body}` }],
      })
      .catch(() => undefined);
    this.realtime.emitToUser(orgId, giver, 'assistant:directive', { report: true });
  }
}
