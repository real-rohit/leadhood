import { BadRequestException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { assistantMessages, assistantPowerHours } from '../../core/database/schema/index.js';
import { canAccessAssignedUser, resolveTeamDataScope } from '../../core/auth/rbac/scope.util.js';
import { tr } from '../task-engine/i18n/translate.js';
import { AssistantContextService } from './assistant-context.service.js';
import { AssistantDirectivesService, canDirect } from './assistant-directives.service.js';
import {
  applyOutcome,
  applySkip,
  clampMinutes,
  cleanOutcomes,
  emptyProgress,
  nextLeadId,
  pickPowerHourLeads,
  powerHourSummary,
  progressOf,
  sessionExpired,
  type PowerHourProgress,
  type PowerHourSummary,
} from './assistant-power-hour.util.js';
import { AssistantWatchService } from './assistant-watch.service.js';
import { ASSISTANT_TODAY_LINE_SOURCE, type TodayLineSource, type WorkdayViewer } from './assistant-workday.ports.js';
import { CALL_OUTCOMES, type AssistantBlock, type AssistantMessage, type CallOutcome, type LeadCard, type PowerHourSession } from './assistant.types.js';

type Row = typeof assistantPowerHours.$inferSelect;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PowerHourState = { session: PowerHourSession | null; lead: LeadCard | null; remaining: number };

/**
 * Power Hour as a server session (spec §3.10): a focused calling run of 15–120 min. The server
 * lines up the leads once (same order as the queue: Top 3 → boss → tasks → follow-ups → waiting →
 * opportunities), counts calls / outcomes / streak, hands out the next lead (no LLM, no turn) and
 * writes the summary into the member's thread at the end. The client keeps the countdown.
 */
@Injectable()
export class AssistantPowerHourService {
  private readonly logger = new Logger(AssistantPowerHourService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly context: AssistantContextService,
    private readonly directives: AssistantDirectivesService,
    private readonly watch: AssistantWatchService,
    @Optional() @Inject(ASSISTANT_TODAY_LINE_SOURCE) private readonly todayLine?: TodayLineSource,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Starts a session, or returns the one already running (one per member). */
  async start(viewer: WorkdayViewer, minutes?: number): Promise<PowerHourState & { message?: string }> {
    const running = await this.running(viewer);
    if (running) return this.state(viewer, running);
    const leadIds = await this.lineUp(viewer);
    const lang = await this.context.languageOf(viewer.organizationId, viewer.userId);
    if (!leadIds.length) return { session: null, lead: null, remaining: 0, message: tr(lang, 'assistant.powerHour.empty') };
    const [row] = await this.db
      .insert(assistantPowerHours)
      .values({
        organizationId: viewer.organizationId,
        userId: viewer.userId,
        plannedMinutes: clampMinutes(minutes),
        status: 'running',
        leadIds,
        calls: 0,
        outcomes: {},
        streak: 0,
        summary: { ...emptyProgress() },
      })
      .returning();
    const out = await this.state(viewer, row);
    return { ...out, message: tr(lang, 'assistant.powerHour.started', { n: leadIds.length }) };
  }

  /** The running session (an overdue one is closed as abandoned first). */
  async current(viewer: WorkdayViewer): Promise<PowerHourState> {
    const row = await this.running(viewer);
    return row ? this.state(viewer, row) : { session: null, lead: null, remaining: 0 };
  }

  /** One call's outcome inside the session; returns the next lead. */
  async logCall(viewer: WorkdayViewer, id: string, leadId: string, outcome: CallOutcome): Promise<PowerHourState> {
    if (!CALL_OUTCOMES.includes(outcome)) throw new BadRequestException('Unknown call outcome');
    const row = await this.own(viewer, id);
    if (!row.leadIds.includes(leadId)) throw new BadRequestException('This lead is not in your Power Hour');
    const next = applyOutcome(
      { calls: row.calls, outcomes: cleanOutcomes(row.outcomes), streak: row.streak, progress: progressOf(row.summary) },
      leadId,
      outcome,
    );
    const [saved] = await this.db
      .update(assistantPowerHours)
      .set({ calls: next.calls, outcomes: next.outcomes, streak: next.streak, summary: { ...(row.summary || {}), ...next.progress } })
      .where(eq(assistantPowerHours.id, row.id))
      .returning();
    return this.state(viewer, saved);
  }

  /** Moves on without an outcome (the lead can come back only by a new session). */
  async skip(viewer: WorkdayViewer, id: string, leadId: string): Promise<PowerHourState> {
    const row = await this.own(viewer, id);
    const progress = applySkip(progressOf(row.summary), leadId);
    const [saved] = await this.db
      .update(assistantPowerHours)
      .set({ summary: { ...(row.summary || {}), ...progress } })
      .where(eq(assistantPowerHours.id, row.id))
      .returning();
    return this.state(viewer, saved);
  }

  /** Ends the session: summary on the row and one message in the member's thread. */
  async end(viewer: WorkdayViewer, id: string): Promise<{ session: PowerHourSession; summary: PowerHourSummary; message: AssistantMessage | null }> {
    const row = await this.own(viewer, id, { allowEnded: true });
    const lang = await this.context.languageOf(viewer.organizationId, viewer.userId);
    const progress = progressOf(row.summary);
    const summary = powerHourSummary(
      { calls: row.calls, outcomes: cleanOutcomes(row.outcomes), startedAt: row.startedAt, plannedMinutes: row.plannedMinutes, progress },
      lang,
    );
    if (row.status !== 'running') return { session: this.toSession(row), summary, message: null };
    const [saved] = await this.db
      .update(assistantPowerHours)
      .set({ status: 'done', endedAt: new Date(), summary: { ...(row.summary || {}), ...progress, final: summary } })
      .where(and(eq(assistantPowerHours.id, row.id), eq(assistantPowerHours.status, 'running')))
      .returning();
    if (!saved) return { session: this.toSession(row), summary, message: null };
    const blocks: AssistantBlock[] = [
      { type: 'recap', title: tr(lang, 'assistant.powerHour.summaryTitle'), done: summary.calls, pending: summary.callBacks, lines: summary.lines },
    ];
    const [msg] = await this.db
      .insert(assistantMessages)
      .values({ organizationId: viewer.organizationId, userId: viewer.userId, role: 'assistant', text: summary.lines[0], blocks, llm: null })
      .returning()
      .catch((err) => {
        this.logger.warn(`Power Hour summary message failed: ${String(err)}`);
        return [] as Array<typeof assistantMessages.$inferSelect>;
      });
    const message: AssistantMessage | null = msg
      ? { id: msg.id, role: 'assistant', text: msg.text, blocks, createdAt: msg.createdAt.toISOString() }
      : null;
    return { session: this.toSession(saved), summary, message };
  }

  // ---- internals ---------------------------------------------------------------------

  private async running(viewer: WorkdayViewer): Promise<Row | null> {
    const [row] = await this.db
      .select()
      .from(assistantPowerHours)
      .where(
        and(
          eq(assistantPowerHours.organizationId, viewer.organizationId),
          eq(assistantPowerHours.userId, viewer.userId),
          eq(assistantPowerHours.status, 'running'),
        ),
      )
      .orderBy(desc(assistantPowerHours.startedAt))
      .limit(1);
    if (!row) return null;
    if (sessionExpired(row.startedAt, row.plannedMinutes)) {
      await this.db
        .update(assistantPowerHours)
        .set({ status: 'abandoned', endedAt: new Date() })
        .where(eq(assistantPowerHours.id, row.id))
        .catch(() => undefined);
      return null;
    }
    return row;
  }

  /** The member's own running session (another member's id → 404, ended → 400). */
  private async own(viewer: WorkdayViewer, id: string, opts: { allowEnded?: boolean } = {}): Promise<Row> {
    if (!UUID.test(id || '')) throw new NotFoundException('Power Hour not found');
    const [row] = await this.db
      .select()
      .from(assistantPowerHours)
      .where(
        and(
          eq(assistantPowerHours.id, id),
          eq(assistantPowerHours.organizationId, viewer.organizationId),
          eq(assistantPowerHours.userId, viewer.userId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Power Hour not found');
    if (!opts.allowEnded && row.status !== 'running') {
      const lang = await this.context.languageOf(viewer.organizationId, viewer.userId);
      throw new BadRequestException(tr(lang, 'assistant.powerHour.notRunning'));
    }
    return row;
  }

  private async state(viewer: WorkdayViewer, row: Row): Promise<PowerHourState> {
    const progress = progressOf(row.summary);
    const nextId = nextLeadId(row.leadIds, progress);
    const [lead] = nextId ? await this.context.leadCards(viewer.organizationId, [nextId]) : [];
    return { session: this.toSession(row), lead: lead ?? null, remaining: this.remaining(row.leadIds, progress) };
  }

  private remaining(ids: string[], p: PowerHourProgress) {
    const gone = new Set([...p.doneLeadIds, ...p.skippedLeadIds]);
    return ids.filter((x) => !gone.has(x)).length;
  }

  private toSession(row: Row): PowerHourSession {
    return {
      id: row.id,
      startedAt: row.startedAt.toISOString(),
      endedAt: row.endedAt ? row.endedAt.toISOString() : null,
      plannedMinutes: row.plannedMinutes,
      status: (row.status as PowerHourSession['status']) || 'running',
      leadIds: row.leadIds,
      calls: row.calls,
      outcomes: cleanOutcomes(row.outcomes),
      streak: row.streak,
    };
  }

  /** The hour's leads, in queue order, callable (phone) and visible to the member. */
  private async lineUp(viewer: WorkdayViewer): Promise<string[]> {
    const org = viewer.organizationId;
    const settings = await this.watch.getSettings(org);
    const [line, directives, tasks, followups, waiting, opportunities] = await Promise.all([
      this.todayLine?.todayLine(viewer).catch(() => null) ?? Promise.resolve(null),
      this.directives.forMember(org, viewer.userId, viewer.role).catch(() => []),
      this.context.openTasks(org, viewer.userId, 60).catch(() => []),
      this.watch.dueFollowups(org, viewer.userId).catch(() => []),
      this.context.waitingReplies(org, viewer.userId, settings.hotReplyMinutes, 20).catch(() => []),
      this.context.opportunityLeads(org, viewer.userId, 30).catch(() => [] as Array<{ leadId: string }>),
    ]);
    const lists: string[][] = [
      (line?.items || []).map((i) => i.leadId),
      directives.filter((d) => !d.done).flatMap((d) => d.leadIds),
      tasks.filter((t) => t.leadId && (t.overdue || t.dueAt)).map((t) => t.leadId as string),
      followups.map((f) => f.leadId).filter((x): x is string => !!x),
      waiting.map((w) => w.leadId).filter((x): x is string => !!x),
      opportunities.map((o) => o.leadId).filter(Boolean),
    ];
    const all = [...new Set(lists.flat())].filter((x) => UUID.test(x)).slice(0, 120);
    const visible = await this.visibleLeadIds(viewer, all);
    const cards = await this.context.leadCards(org, all.filter((id) => visible.has(id)));
    const phone = new Map(cards.map((c) => [c.id, !!c.phone]));
    return pickPowerHourLeads(lists, (id) => phone.get(id) === true);
  }

  /** Same rule as the agent's lead cards: own scope, plus leads a boss instruction gave them. */
  private async visibleLeadIds(viewer: WorkdayViewer, ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const owners = await this.context.leadOwners(viewer.organizationId, ids);
    if (canDirect(viewer.role)) return new Set(owners.keys());
    const scope = await resolveTeamDataScope(this.db, viewer.organizationId, { userId: viewer.userId, role: viewer.role });
    const given = new Set(await this.directives.directiveLeadIds(viewer.organizationId, viewer.userId, viewer.role));
    return new Set([...owners.entries()].filter(([id, owner]) => given.has(id) || canAccessAssignedUser(scope, owner)).map(([id]) => id));
  }
}
