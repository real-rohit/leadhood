import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { morningEmSessions } from '../../core/database/schema/morning_em_sessions.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { languagePromptName } from '../../shared/i18n/app-languages.js';
import {
  addDaysToKey,
  resolveOrgTimezone,
  zonedDateKey,
  zonedKeyStart,
  zonedParts,
} from '../../shared/utils/org-timezone.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import {
  assertBudgetAllowed,
  generateForService,
} from '../assistant/assistant-ai.adapter.js';
import { AssistantBudgetService } from '../assistant/assistant-budget.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { WorkTargetsService } from '../work-targets/work-targets.service.js';
import {
  EMPTY_PREP,
  type EmCallForReview,
  type EmPrep,
  type EmRules,
  DEFAULT_COACH_RULES,
  extractJson,
  type MorningEmSettings,
  parseMorningEmSettings,
  parsePrep,
  pickTraining,
  patchMorningEmSettings,
  scoreYesterday,
  emProgress,
  repeatCounts,
  settingsFor,
  type YesterdayCalls,
} from './morning-em.util.js';

export interface EmViewer {
  organizationId: string;
  userId: string;
  role: string;
}

/** AI operation of the nightly recording review (counted in the member's AI Agent budget). */
export const MORNING_EM_PREP_OP = 'staff_assistant_em_prep';

const MAX_CALLS_REVIEWED = 6;
const MAX_TRANSCRIPT_CHARS = 2500;
const MAX_ANSWERS = 60;
/** A prep still "running" after this long is taken as failed and may run again. */
const PREP_STALE_MS = 3 * 60_000;

type Row = typeof morningEmSessions.$inferSelect;

@Injectable()
export class MorningEmService {
  private readonly logger = new Logger(MorningEmService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly workTargets: WorkTargetsService,
    private readonly tasks: EscalationTaskService,
    private readonly notifications: NotificationsService,
    private readonly moduleRef: ModuleRef,
  ) {}

  // ── setup ────────────────────────────────────────────────────────────────

  private async org(
    organizationId: string,
  ): Promise<{ settings: MorningEmSettings; tz: string; name: string }> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const all = org?.settings || {};
    return {
      settings: parseMorningEmSettings(all.morningEm),
      tz: resolveOrgTimezone(all),
      name: String(all.businessName || all.companyName || all.name || ''),
    };
  }

  /** The setup, plus the built-in call rules used while `coachRules` is empty. */
  async getSettings(
    v: EmViewer,
  ): Promise<MorningEmSettings & { defaultCoachRules: string }> {
    return {
      ...(await this.org(v.organizationId)).settings,
      defaultCoachRules: DEFAULT_COACH_RULES,
    };
  }

  /**
   * Owner / admin: let one member into the app today without the EM (server trouble, a field day).
   * The day is kept as "skipped" with who did it, so it shows in the day's list.
   */
  async skipToday(v: EmViewer, userId: string) {
    if (v.role !== 'owner' && v.role !== 'admin')
      throw new ForbiddenException(
        'Only an owner or admin can change the Morning EM setup',
      );
    const { tz } = await this.org(v.organizationId);
    const day = zonedDateKey(new Date(), tz);
    const [member] = (await this.db.db.execute(sql`
      SELECT 1 FROM organization_memberships
      WHERE organization_id = ${v.organizationId} AND user_id = ${userId} LIMIT 1`)) as unknown as unknown[];
    if (!member) throw new BadRequestException('Morning EM setup is not valid');
    await this.db.db.execute(sql`
      INSERT INTO morning_em_sessions (organization_id, user_id, day, status, plan, completed_at)
      VALUES (${v.organizationId}, ${userId}, ${day}, 'skipped', ${JSON.stringify({ skippedBy: v.userId })}::jsonb, now())
      ON CONFLICT (organization_id, user_id, day) DO UPDATE
        SET status = 'skipped', plan = morning_em_sessions.plan || ${JSON.stringify({ skippedBy: v.userId })}::jsonb,
            completed_at = now(), updated_at = now()
        WHERE morning_em_sessions.status = 'open'`);
    return { day, userId, skipped: true };
  }

  async updateSettings(
    v: EmViewer,
    patch: unknown,
  ): Promise<MorningEmSettings> {
    if (v.role !== 'owner' && v.role !== 'admin')
      throw new ForbiddenException(
        'Only an owner or admin can change the Morning EM setup',
      );
    if (!patch || typeof patch !== 'object' || Array.isArray(patch))
      throw new BadRequestException('Morning EM setup is not valid');
    const current = (await this.org(v.organizationId)).settings;
    const result = patchMorningEmSettings(
      current,
      patch as Record<string, unknown>,
    );
    if ('bad' in result)
      throw new BadRequestException('Morning EM setup is not valid');
    await this.db.db.execute(sql`
      UPDATE organizations
      SET settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{morningEm}', ${JSON.stringify(result.settings)}::jsonb, true),
          updated_at = now()
      WHERE id = ${v.organizationId}`);
    return result.settings;
  }

  private applies(settings: MorningEmSettings, userId: string): boolean {
    return (
      settings.enabled &&
      (settings.userIds.length === 0 || settings.userIds.includes(userId))
    );
  }

  // ── today's EM ───────────────────────────────────────────────────────────

  /** The member's EM for today: off, or the facts to walk through (created on first open). */
  async today(v: EmViewer, lang?: string) {
    const { settings: shared, tz, name } = await this.org(v.organizationId);
    if (!this.applies(shared, v.userId)) return { enabled: false as const };
    const settings = settingsFor(shared, v.userId);
    const day = zonedDateKey(new Date(), tz);
    let row = await this.find(v, day);
    if (!row) {
      const facts = await this.facts(v, day, tz);
      const lowPlanStreak = await this.lowPlanStreak(v, day);
      await this.db.db
        .insert(morningEmSessions)
        .values({
          organizationId: v.organizationId,
          userId: v.userId,
          day,
          facts: { ...facts, lowPlanStreak },
        })
        .onConflictDoNothing();
      row = await this.find(v, day);
    }
    if (!row) throw new BadRequestException('Morning EM could not be opened');
    if (row.status === 'open')
      void this.prepare(v, row, tz, name, settings, lang).catch((err) =>
        this.logger.warn(`EM prep ${row.id}: ${String(err)}`),
      );
    return this.view(row, settings);
  }

  /** What the AI found in yesterday's recordings; ready=false while it is still reading. */
  async prep(v: EmViewer) {
    const org = await this.org(v.organizationId);
    const settings = settingsFor(org.settings, v.userId);
    const tz = org.tz;
    const day = zonedDateKey(new Date(), tz);
    const row = await this.find(v, day);
    if (!row)
      return {
        ready: true,
        ...EMPTY_PREP,
        training: settings.steps.training
          ? pickTraining(settings.training, [], day)
          : [],
        score: null,
      };
    const ready =
      row.prepStatus === 'done' ||
      Date.now() - row.updatedAt.getTime() > PREP_STALE_MS;
    const prep = { ...EMPTY_PREP, ...(row.prep as Partial<EmPrep>) };
    return {
      ready,
      ...prep,
      // A part the owner switched off (for everyone or for this member) is left out.
      ...(settings.steps.mistakes
        ? {}
        : { reviewed: 0, missed: [], mistakes: [] }),
      training: settings.steps.training
        ? pickTraining(settings.training, prep.training, row.day)
        : [],
      score: ready
        ? scoreYesterday(this.callsOf(row), settings, prep.quality)
        : null,
    };
  }

  async answer(
    v: EmViewer,
    input: { key: string; question: string; answer: string },
  ) {
    const { tz } = await this.org(v.organizationId);
    const row = await this.find(v, zonedDateKey(new Date(), tz));
    if (!row) throw new BadRequestException('Morning EM is not open today');
    if (row.answers.length >= MAX_ANSWERS) return { saved: false };
    const entry = {
      key: input.key.slice(0, 64),
      question: input.question.slice(0, 600),
      answer: input.answer.slice(0, 2000),
      at: new Date().toISOString(),
    };
    await this.db.db.execute(sql`
      UPDATE morning_em_sessions SET answers = answers || ${JSON.stringify([entry])}::jsonb, updated_at = now()
      WHERE id = ${row.id}`);
    return { saved: true };
  }

  /** Lock in today's plan and open the app. A calls plan under the minimum is kept, and flagged. */
  async complete(
    v: EmViewer,
    input: {
      calls: number;
      tasks: number;
      visits: number;
      lowAttempts?: number;
      /** Answers to the owner's own plan questions, by question id. */
      extra?: Record<string, number>;
    },
  ) {
    const org = await this.org(v.organizationId);
    const settings = settingsFor(org.settings, v.userId);
    const tz = org.tz;
    const row = await this.find(v, zonedDateKey(new Date(), tz));
    if (!row) throw new BadRequestException('Morning EM is not open today');
    if (row.status !== 'open') return this.view(row, settings);
    const planned = settings.steps.planCalls;
    const calls = Math.max(1, Math.floor(input.calls));
    const tasks = Math.max(1, Math.floor(input.tasks));
    // Same record the daily target popup writes, so Performance and the brief show the plan.
    // With the plan part off nothing was asked, so no target is written and nobody is flagged.
    if (planned)
      await this.workTargets.upsertTargets(
        v.organizationId,
        v.userId,
        v.userId,
        {
          periodType: 'day',
          targets: [
            { metric: 'calls', targetValue: calls },
            { metric: 'tasks_completed', targetValue: tasks },
          ],
        },
      );
    const prep = { ...EMPTY_PREP, ...(row.prep as Partial<EmPrep>) };
    const score = scoreYesterday(
      this.callsOf(row),
      settings,
      prep.quality,
    ).total;
    const [done] = await this.db.db
      .update(morningEmSessions)
      .set({
        status: 'done',
        plan: planned
          ? {
              calls,
              tasks,
              visits: Math.max(0, Math.floor(input.visits)),
              lowAttempts: Math.max(0, Math.floor(input.lowAttempts ?? 0)),
              extra: planExtra(input.extra, settings.planQuestions),
            }
          : {},
        flagged: planned && calls < settings.minCalls,
        score,
        completedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(morningEmSessions.id, row.id))
      .returning();
    if (done.flagged)
      void this.notifyLowPlan(v, calls, settings.minCalls, row.day).catch(
        (err) =>
          this.logger.warn(`EM low plan notice ${row.id}: ${String(err)}`),
      );
    return this.view(done, settings);
  }

  /** The member kept a calls plan under the minimum: tell the owner and admins (not the member). */
  private async notifyLowPlan(
    v: EmViewer,
    calls: number,
    minCalls: number,
    day: string,
  ): Promise<void> {
    const rows = (await this.db.db.execute(sql`
      SELECT m.user_id, (SELECT name FROM users WHERE id = ${v.userId}) AS member_name
      FROM organization_memberships m
      WHERE m.organization_id = ${v.organizationId} AND m.role IN ('owner', 'admin')
        AND m.blocked_at IS NULL AND m.user_id <> ${v.userId}`)) as unknown as Array<
      Record<string, any>
    >;
    for (const r of rows) {
      const name = String(r.member_name || 'A member');
      await this.notifications.createNotification(
        v.organizationId,
        String(r.user_id),
        `Low calls plan: ${name}`,
        `${name} planned ${calls} calls today in the Morning EM (minimum ${minCalls}). See their answers in Settings → Morning EM.`,
        'workflow_alert',
        {
          event: 'morning_em_low_plan',
          memberId: v.userId,
          day,
          link: '/dashboard/settings/morning-em',
        },
      );
    }
  }

  /** Every member's EM of one day with their answers (owner / admin). */
  async list(v: EmViewer, day?: string) {
    if (v.role !== 'owner' && v.role !== 'admin')
      throw new ForbiddenException(
        "Only an owner or admin can read the team's Morning EM",
      );
    return this.dayList(v.organizationId, day);
  }

  /**
   * The day's EMs of an organization, flagged first, plus the members the EM is set for who have
   * not opened it yet (known only when the setup names its members). No role check: callers do it.
   */
  async dayList(organizationId: string, day?: string) {
    const { settings, tz } = await this.org(organizationId);
    const key =
      day && /^\d{4}-\d{2}-\d{2}$/.test(day)
        ? day
        : zonedDateKey(new Date(), tz);
    const v = { organizationId };
    const rows = (await this.db.db.execute(sql`
      SELECT s.*, u.name AS user_name
      FROM morning_em_sessions s LEFT JOIN users u ON u.id = s.user_id
      WHERE s.organization_id = ${v.organizationId} AND s.day = ${key}
      ORDER BY s.flagged DESC, u.name`)) as unknown as Array<
      Record<string, any>
    >;
    const opened = new Set(rows.map((r) => r.user_id as string));
    const waiting = settings.enabled
      ? settings.userIds.filter((id) => !opened.has(id))
      : [];
    const pending = waiting.length
      ? ((await this.db.db.execute(sql`
          SELECT u.id, u.name FROM users u
          JOIN organization_memberships m ON m.user_id = u.id AND m.organization_id = ${v.organizationId}
          WHERE u.id::text IN ${waiting} ORDER BY u.name`)) as unknown as Array<{
          id: string;
          name: string | null;
        }>)
      : [];
    // What each member actually did on that day (the phone's call log), next to the plan.
    const tzStart = zonedKeyStart(key, tz).toISOString();
    const tzEnd = zonedKeyStart(addDaysToKey(key, 1), tz).toISOString();
    const done = rows.length
      ? ((await this.db.db.execute(sql`
          SELECT user_id,
                 count(*)::int AS dialed,
                 count(*) FILTER (WHERE direction IN ('incoming','outgoing') AND coalesce(duration_seconds, 0) >= 5)::int AS connected,
                 count(DISTINCT phone)::int AS unique_phones,
                 count(*) FILTER (WHERE coalesce(duration_seconds, 0) >= 60)::int AS long_calls
          FROM agent_phone_call_events
          WHERE organization_id = ${v.organizationId} AND source = 'call_log'
            AND coalesce(reason_code, '') <> 'timestamp_suspect'
            AND coalesce(called_at, created_at) >= ${tzStart}::timestamptz
            AND coalesce(called_at, created_at) < ${tzEnd}::timestamptz
          GROUP BY user_id`)) as unknown as Array<Record<string, any>>)
      : [];
    const actualOf = new Map(done.map((d) => [d.user_id as string, d]));
    // Tasks finished that day, the same count the daily target uses.
    const tasksDone = new Map<string, number>();
    if (rows.length) {
      try {
        const progress = await this.workTargets.getProgress(organizationId, {
          periodType: 'day',
          from: key,
        });
        for (const a of progress.agents)
          tasksDone.set(
            a.userId,
            a.metrics.find((m) => m.metric === 'tasks_completed')?.actual ?? 0,
          );
      } catch (err) {
        this.logger.warn(`EM tasks done for ${key}: ${String(err)}`);
      }
    }
    // The same kind of mistake on earlier days (30 days back), per member.
    const since = addDaysToKey(key, -30);
    const before = rows.length
      ? ((await this.db.db.execute(sql`
          SELECT user_id, prep->'mistakes' AS mistakes
          FROM morning_em_sessions
          WHERE organization_id = ${v.organizationId} AND day >= ${since} AND day < ${key}`)) as unknown as Array<
          Record<string, any>
        >)
      : [];
    const earlier = new Map<string, unknown[]>();
    for (const b of before) {
      if (!Array.isArray(b.mistakes)) continue;
      const list = earlier.get(b.user_id as string) ?? [];
      list.push(...(b.mistakes as unknown[]));
      earlier.set(b.user_id as string, list);
    }
    return {
      day: key,
      enabled: settings.enabled,
      minCalls: settings.minCalls,
      pending: pending.map((u) => ({ userId: u.id, name: u.name })),
      sessions: rows.map((r) => ({
        userId: r.user_id as string,
        name: (r.user_name as string) ?? null,
        status: r.status as string,
        flagged: !!r.flagged,
        minCalls: settingsFor(settings, r.user_id as string).minCalls,
        progress: emProgress(settingsFor(settings, r.user_id as string), {
          status: r.status as string,
          answers: r.answers,
        }),
        score: r.score == null ? null : Number(r.score),
        plan: r.plan ?? {},
        yesterday: (r.facts ?? {}).yesterday ?? null,
        tasks: (r.facts ?? {}).tasks ?? null,
        answers: Array.isArray(r.answers) ? r.answers : [],
        actual: (() => {
          const d = actualOf.get(r.user_id as string);
          return {
            dialed: Number(d?.dialed || 0),
            connected: Number(d?.connected || 0),
            uniquePhones: Number(d?.unique_phones || 0),
            longCalls: Number(d?.long_calls || 0),
            tasksDone: tasksDone.get(r.user_id as string) ?? null,
          };
        })(),
        mistakes: (() => {
          const seen = repeatCounts(earlier.get(r.user_id as string) ?? []);
          const list: Array<Record<string, unknown>> = Array.isArray(
            (r.prep ?? {}).mistakes,
          )
            ? r.prep.mistakes
            : [];
          return list.map((m) => ({
            ...m,
            kind: typeof m.kind === 'string' ? m.kind : 'other',
            // Times this kind was found for the member in the 30 days before.
            repeats: seen[m.kind as keyof typeof seen] ?? 0,
          }));
        })(),
        training: Array.isArray((r.prep ?? {}).training) ? r.prep.training : [],
        quality: (r.prep ?? {}).quality ?? null,
        missed: Array.isArray((r.prep ?? {}).missed) ? r.prep.missed : [],
        completedAt: r.completed_at
          ? new Date(r.completed_at).toISOString()
          : null,
      })),
    };
  }

  // ── internals ────────────────────────────────────────────────────────────

  private async find(v: EmViewer, day: string): Promise<Row | undefined> {
    const [row] = await this.db.db
      .select()
      .from(morningEmSessions)
      .where(
        and(
          eq(morningEmSessions.organizationId, v.organizationId),
          eq(morningEmSessions.userId, v.userId),
          eq(morningEmSessions.day, day),
        ),
      )
      .limit(1);
    return row;
  }

  private callsOf(row: Row): YesterdayCalls {
    const y = ((row.facts as Record<string, any>) || {}).yesterday || {};
    const n = (x: unknown) => (Number.isFinite(Number(x)) ? Number(x) : 0);
    return {
      plannedCalls: n(y.plannedCalls),
      dialed: n(y.dialed),
      connected: n(y.connected),
      uniquePhones: n(y.uniquePhones),
      longCalls: n(y.longCalls),
      firstCallMinute: y.firstCallMinute == null ? null : n(y.firstCallMinute),
      lastCallMinute: y.lastCallMinute == null ? null : n(y.lastCallMinute),
    };
  }

  private view(row: Row, settings: MorningEmSettings) {
    const facts = (row.facts as Record<string, any>) || {};
    return {
      enabled: true as const,
      day: row.day,
      done: row.status !== 'open',
      flagged: row.flagged,
      minCalls: settings.minCalls,
      officeStart: settings.officeStart,
      officeEnd: settings.officeEnd,
      yesterday: { day: addDaysToKey(row.day, -1), ...this.callsOf(row) },
      tasks: {
        overdue: Number(facts.tasks?.overdue || 0),
        today: Number(facts.tasks?.today || 0),
      },
      lowPlanStreak: Number(facts.lowPlanStreak || 0),
      minVisits: settings.minVisits,
      lateTasksPerDay: settings.lateTasksPerDay,
      warnings: settings.warnings,
      steps: settings.steps,
      questions: settings.steps.ownQuestions ? settings.questions : [],
      planQuestions: settings.planQuestions,
      leadProblems: settings.leadProblems,
      plan: row.plan,
      score: row.score,
    };
  }

  /** Days in a row, ending yesterday, on which the member kept a calls plan under the minimum. */
  private async lowPlanStreak(v: EmViewer, day: string): Promise<number> {
    const rows = await this.db.db
      .select({
        day: morningEmSessions.day,
        flagged: morningEmSessions.flagged,
        status: morningEmSessions.status,
      })
      .from(morningEmSessions)
      .where(
        and(
          eq(morningEmSessions.organizationId, v.organizationId),
          eq(morningEmSessions.userId, v.userId),
        ),
      )
      .orderBy(desc(morningEmSessions.day))
      .limit(14);
    let streak = 0;
    for (const r of rows) {
      if (r.day >= day) continue;
      if (r.status !== 'done' || !r.flagged) break;
      streak += 1;
    }
    return streak;
  }

  private async facts(v: EmViewer, day: string, tz: string) {
    const yesterday = addDaysToKey(day, -1);
    const start = zonedKeyStart(yesterday, tz);
    const end = zonedKeyStart(day, tz);
    // The phone's call log: one row per physical call, connected = 5 seconds or more.
    const [c] = (await this.db.db.execute(sql`
      SELECT count(*)::int AS dialed,
             count(*) FILTER (WHERE direction IN ('incoming','outgoing') AND coalesce(duration_seconds, 0) >= 5)::int AS connected,
             count(DISTINCT phone)::int AS unique_phones,
             count(*) FILTER (WHERE coalesce(duration_seconds, 0) >= 60)::int AS long_calls,
             min(coalesce(called_at, created_at)) FILTER (WHERE coalesce(duration_seconds, 0) >= 5) AS first_at,
             max(coalesce(called_at, created_at)) FILTER (WHERE coalesce(duration_seconds, 0) >= 5) AS last_at
      FROM agent_phone_call_events
      WHERE organization_id = ${v.organizationId} AND user_id = ${v.userId} AND source = 'call_log'
        AND coalesce(reason_code, '') <> 'timestamp_suspect'
        AND coalesce(called_at, created_at) >= ${start.toISOString()}::timestamptz
        AND coalesce(called_at, created_at) < ${end.toISOString()}::timestamptz`)) as unknown as Array<
      Record<string, any>
    >;
    const [p] = (await this.db.db.execute(sql`
      SELECT greatest(committed_value, target_value)::int AS planned
      FROM agent_work_targets
      WHERE organization_id = ${v.organizationId} AND user_id = ${v.userId}
        AND metric = 'calls' AND period_type = 'day' AND period_start = ${yesterday}::date
      LIMIT 1`)) as unknown as Array<Record<string, any>>;
    const minute = (at: unknown) => {
      if (!at) return null;
      const parts = zonedParts(new Date(at as string), tz);
      return parts.hour * 60 + parts.minute;
    };
    let tasks = { overdue: 0, today: 0 };
    try {
      const board = await this.tasks.getBoard(
        v.organizationId,
        v.userId,
        v.role,
        { tab: 'agent', mine: true },
      );
      tasks = { overdue: board.segments.overdue, today: board.segments.today };
    } catch (err) {
      this.logger.warn(`EM task counts for ${v.userId}: ${String(err)}`);
    }
    return {
      yesterday: {
        plannedCalls: Number(p?.planned || 0),
        dialed: Number(c?.dialed || 0),
        connected: Number(c?.connected || 0),
        uniquePhones: Number(c?.unique_phones || 0),
        longCalls: Number(c?.long_calls || 0),
        firstCallMinute: minute(c?.first_at),
        lastCallMinute: minute(c?.last_at),
      },
      tasks,
    };
  }

  /** Yesterday's longest recorded calls of the member that have a transcript. */
  private async callsForReview(
    v: EmViewer,
    day: string,
    tz: string,
  ): Promise<EmCallForReview[]> {
    const start = zonedKeyStart(addDaysToKey(day, -1), tz);
    const end = zonedKeyStart(day, tz);
    const rows = (await this.db.db.execute(sql`
      SELECT coalesce(l.name, cu.name, '') AS customer_name,
             coalesce(l.phone, cu.phone, c.customer_phone, '') AS customer_phone,
             coalesce(nullif(m.metadata->>'calledAt', '')::timestamptz, m.created_at) AS called_at,
             coalesce(nullif(m.metadata->>'durationSeconds', '')::numeric, 0)::int AS duration,
             m.metadata->>'transcript' AS transcript
      FROM messages m
      LEFT JOIN conversations c ON c.id = m.conversation_id
      LEFT JOIN leads l ON l.id = c.active_lead_id
      LEFT JOIN customers cu ON cu.id = c.customer_id
      WHERE m.organization_id = ${v.organizationId} AND m.deleted_at IS NULL AND m.is_internal = true
        AND coalesce(m.metadata->>'isCallRecording', 'false') = 'true'
        AND m.metadata->>'sentBy' = ${v.userId}
        AND m.created_at >= ${start.toISOString()}::timestamptz
        AND m.created_at < ${new Date(end.getTime() + 12 * 3_600_000).toISOString()}::timestamptz
        AND coalesce(nullif(m.metadata->>'calledAt', '')::timestamptz, m.created_at) >= ${start.toISOString()}::timestamptz
        AND coalesce(nullif(m.metadata->>'calledAt', '')::timestamptz, m.created_at) < ${end.toISOString()}::timestamptz
        AND length(coalesce(m.metadata->>'transcript', '')) >= 200
        AND coalesce(c.customer_phone, '') NOT LIKE 'unmatched:%'
      ORDER BY duration DESC
      LIMIT ${MAX_CALLS_REVIEWED}`)) as unknown as Array<Record<string, any>>;
    return rows.map((r) => ({
      customerName: String(r.customer_name || ''),
      phone: String(r.customer_phone || ''),
      calledAt: r.called_at ? new Date(r.called_at).toISOString() : null,
      durationSeconds: Number(r.duration || 0),
      transcript: String(r.transcript || '').slice(0, MAX_TRANSCRIPT_CHARS),
    }));
  }

  /**
   * One model call per member per day over yesterday's longest recordings: what was not asked, up
   * to three mistakes with both sides' words, and two practice questions. Over budget, no
   * recordings or a bad reply = an EM without that part; it never blocks the member.
   */
  private async prepare(
    v: EmViewer,
    row: Row,
    tz: string,
    orgName: string,
    rules: EmRules,
    lang?: string,
  ): Promise<void> {
    const stale = new Date(Date.now() - PREP_STALE_MS).toISOString();
    const claimed = (await this.db.db.execute(sql`
      UPDATE morning_em_sessions SET prep_status = 'running', updated_at = now()
      WHERE id = ${row.id} AND (prep_status = 'pending' OR (prep_status = 'running' AND updated_at < ${stale}::timestamptz))
      RETURNING id`)) as unknown as unknown[];
    if (!claimed.length) return;
    let prep: EmPrep = EMPTY_PREP;
    try {
      // Nothing to read for when both parts that use the recordings are switched off.
      const wanted = rules.steps.mistakes || rules.steps.training;
      const calls = wanted ? await this.callsForReview(v, row.day, tz) : [];
      if (calls.length) {
        const budget = this.moduleRef.get(AssistantBudgetService, {
          strict: false,
        });
        await assertBudgetAllowed(
          budget,
          v.organizationId,
          v.userId,
          MORNING_EM_PREP_OP,
        );
        const aiCore = this.moduleRef.get(AiCoreService, { strict: false });
        const system = [
          `You coach a team member of ${orgName || 'a business'} who talks to customers on the phone, from the transcripts of calls they made yesterday.`,
          `Judge each call against these rules, set by the business: ${rules.coachRules || DEFAULT_COACH_RULES}`,
          'Use only what is in the transcripts. Quote the customer and the caller in their own words, shortened to one line. Speaker labels may be swapped: work out who the caller is from what is said.',
          'Never write a price or amount in "better" or "modelAnswer".',
          `Write "why", "better", "missed" and "modelAnswer" in ${languagePromptName(lang)}, simple words, one or two short sentences each.`,
          'Reply with JSON only: {"quality": 0-100 (how often the right questions and a fixed next step were there), "missed": [short phrases of what was not asked, most common first, max 5], "mistakes": [{"call": call number, "kind": one of no_intro (did not say who is calling and why) | need_not_asked (did not ask what the customer needs) | no_next_step (ended without a next step fixed to a day and time) | invented_promise (made up a price, discount or date) | argued (argued or ran someone down) | other, "customerSaid": "...", "agentSaid": "...", "why": "...", "better": "what to say next time"}] (the 3 that matter most, fewer if there are fewer), "training": [{"customerLine": a real customer line from these calls, "modelAnswer": "..."}] (exactly 2 when possible)}.',
        ].join('\n');
        const prompt = calls
          .map(
            (c, i) =>
              `Call ${i + 1} — ${c.customerName || 'customer'}, ${c.durationSeconds} seconds\n${c.transcript}`,
          )
          .join('\n\n');
        const res = await generateForService(
          aiCore,
          v.organizationId,
          MORNING_EM_PREP_OP,
          prompt,
          system,
          {
            forceJson: true,
            userId: v.userId,
            timeoutMs: 60_000,
          },
        );
        prep = parsePrep(extractJson(res.text), calls);
      }
    } catch (err) {
      this.logger.warn(
        `EM recording review for ${v.userId} skipped: ${String(err)}`,
      );
    }
    await this.db.db
      .update(morningEmSessions)
      .set({
        prep: prep as unknown as Record<string, unknown>,
        prepStatus: 'done',
        updatedAt: new Date(),
      })
      .where(eq(morningEmSessions.id, row.id));
  }
}

/** The numbers planned for the owner's own plan questions, kept only for questions that exist. */
function planExtra(
  raw: Record<string, number> | undefined,
  questions: Array<{ id: string }>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const q of questions) {
    const n = Number(raw?.[q.id]);
    if (Number.isFinite(n) && n >= 0)
      out[q.id] = Math.min(100000, Math.floor(n));
  }
  return out;
}
