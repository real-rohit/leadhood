import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { FcmPushService } from '../notifications/fcm-push.service.js';
import { assistantDirectives, assistantMessages } from '../../core/database/schema/index.js';
import { loadOrgTimezone, zonedDateKey, zonedKeyStart, addDaysToKey, zonedParts } from '../../shared/utils/org-timezone.util.js';
import { randomUUID } from 'node:crypto';
import { tr } from '../task-engine/i18n/translate.js';
import { guessImportMapping } from '../vendors/capture-schedule.util.js';
import { TaskLoadService } from '../organizations/task-load.service.js';
import { taskLoadBriefBlock } from './task-load-brief.util.js';
import { webJobsSummary, type WebJobImport, type WebJobRun } from './assistant-webjobs.util.js';
import { WorkTargetsService } from '../work-targets/work-targets.service.js';
import { AssistantAutopilotService, EDITION_PLAN_TTL } from './assistant-autopilot.service.js';
import { briefCap, briefDueNow, briefShows, resolveBrief, type MemberBrief } from '../../shared/policies/member-brief.js';
import { AssistantBriefService } from './assistant-brief.service.js';
import { AssistantBriefingService } from './assistant-briefing.service.js';
import { AssistantCoachingService } from './assistant-coaching.service.js';
import { AssistantDirectivesService, canDirect } from './assistant-directives.service.js';
import {
  editionSummary,
  editionTopThree,
  editionWindows,
  instructionLine,
  orderEditionBy,
  pickDontLose,
  type DontLoseRow,
  type InstructionRowLike,
  type TopPick,
} from './assistant-edition.util.js';
import { AssistantPrepService } from './assistant-prep.service.js';
import { ASSISTANT_TODAY_LINE_SOURCE, scheduleEffective, type DirectiveExtras, type TodayLineSource, type WatchExtras } from './assistant-workday.ports.js';
import { AssistantContextService } from './assistant-context.service.js';
import { AssistantWatchService } from './assistant-watch.service.js';
import type { AssistantBlock, AssistantLanguage, AssistantMessage, PlanItem, TaskCard, TeamRow } from './assistant.types.js';
import { languageLocale } from '../../shared/i18n/app-languages.js';

type Viewer = { organizationId: string; userId: string; role: string };

/**
 * The Morning Edition (CONTRACT §9): the first message of each day in the member's one thread,
 * written by the server from rules (no LLM) — what the boss said, today's plan, who is waiting,
 * the pulse and yesterday's recap. The member scrolls it like a newspaper, then chats below.
 */
@Injectable()
export class AssistantEditionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AssistantEditionService.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly database: DatabaseService,
    private readonly context: AssistantContextService,
    private readonly briefing: AssistantBriefingService,
    private readonly watch: AssistantWatchService,
    private readonly redis: RedisService,
    private readonly fcm: FcmPushService,
    private readonly autopilot: AssistantAutopilotService,
    private readonly workTargets: WorkTargetsService,
    private readonly directives: AssistantDirectivesService,
    private readonly prep: AssistantPrepService,
    private readonly coaching: AssistantCoachingService,
    private readonly briefs: AssistantBriefService,
    @Optional() @Inject(ASSISTANT_TODAY_LINE_SOURCE) private readonly todayLine?: TodayLineSource,
    /** Audit R8: daily task cap / overflow numbers for the leaders' "Task load" section. */
    @Optional() private readonly taskLoad?: TaskLoadService,
  ) {
    // Morning Brief preview (web editor / MCP): built by this service, never saved or pushed.
    this.briefs.bindPreview((v, brief) => this.previewBuild(v, brief));
  }

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.morningRun(), 10 * 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * The edition loop (every 10 min, one worker via a Redis lock), per org-local hour:
   * - the instruction pass for every org with open instructions (not only orgs with the AI Agent):
   *   daily occurrences + segment refresh once per org day and, from endHour − 1, the evening report
   *   (WS-K `directives.tick`, idempotent — once-keys and an atomic occurrence UPDATE);
   * - the nightly prep batch at the prep hour (default startHour − 2);
   * - at startHour … +3 each member's edition is written ahead with a "ready" push, and on Mondays
   *   the weekly coaching digest goes to members who switched it on;
   * - 3 h before endHour the wrap-up push. Each once per member per org day.
   */
  async morningRun(now = new Date()): Promise<number> {
    const claimed = await this.redis.setIfNotExists('assistant:edition:lock', String(process.pid), 9 * 60).catch(() => false);
    if (!claimed) return 0;
    let pushed = 0;
    try {
      await this.directivePass(now).catch((err) => this.logger.warn(`Instruction pass failed: ${String(err)}`));
      const orgRows = (await this.db.execute(sql`
        SELECT DISTINCT organization_id FROM organization_memberships
        WHERE coalesce(settings->'app'->>'aiAgent', 'true') <> 'false' AND blocked_at IS NULL
      `)) as unknown as Array<{ organization_id: string }>;
      for (const { organization_id } of orgRows) {
        const orgId = String(organization_id);
        try {
          const [settings, tz] = await Promise.all([this.watch.getSettings(orgId), loadOrgTimezone(this.db, orgId)]);
          const parts = zonedParts(now, tz);
          const day = zonedDateKey(now, tz);
          const w = editionWindows(settings, parts.hour, parts.weekday);
          if (w.prep) {
            await this.prep.runOrg(orgId, day).catch((err) => this.logger.warn(`Nightly prep for ${orgId} failed: ${String(err)}`));
          }
          // Three hours before the day ends: a wrap-up push (done, pending, first thing tomorrow).
          if (w.wrap) pushed += await this.wrapUp(orgId, day);
          // The org's own morning window, exactly as before a member had their own ready time.
          const orgMorning = w.morning && !w.wrap;
          if (orgMorning && w.coaching) {
            await this.coaching.deliverWeekly(orgId, day).catch((err) => this.logger.warn(`Coaching digest for ${orgId} failed: ${String(err)}`));
          }
          // Members with a Morning Brief setup follow their own time and days.
          const briefs = await this.briefs.savedBriefs(orgId).catch(() => new Map<string, MemberBrief>());
          if (!orgMorning && !briefs.size) continue;
          pushed += await this.morningPush(orgId, day, {
            orgMorning,
            minutes: parts.hour * 60 + parts.minute,
            weekday: parts.weekday,
            startHour: settings.startHour,
            briefs,
          });
        } catch (err) {
          this.logger.warn(`Morning Edition run for ${orgId} failed: ${String(err)}`);
        }
      }
    } catch (err) {
      this.logger.warn(`Morning Edition run failed: ${String(err)}`);
    }
    return pushed;
  }

  /**
   * Writes each member's edition ahead and pushes "ready" (once per member per org day). A member
   * with a Morning Brief setup gets it from their own ready time (for three hours) on their own
   * days; everyone else in the org's morning window, as before. No `when` = everyone now.
   */
  private async morningPush(
    orgId: string,
    day: string,
    when?: { orgMorning: boolean; minutes: number; weekday: number; startHour: number; briefs: Map<string, MemberBrief> },
  ): Promise<number> {
    let pushed = 0;
    for (const m of (await this.context.members(orgId)).filter((x) => x.aiAgent && !x.blocked)) {
      if (when) {
        const brief = when.briefs.get(m.userId);
        const due = brief ? briefDueNow(resolveBrief(brief, { startHour: when.startHour }), when) : when.orgMorning;
        if (!due) continue;
      }
      // Brain → Schedules member override (on:false, optional until).
      if (!(await scheduleEffective(this.watch, orgId, m.userId, 'edition'))) continue;
      const once = await this.redis
        .setIfNotExists(`assistant:edition:pushed:${orgId}:${m.userId}:${day}`, '1', 36 * 3600)
        .catch(() => false);
      if (!once) continue;
      const v = { organizationId: orgId, userId: m.userId, role: m.role };
      await this.ensureToday(v);
      const { row } = await this.todayRow(v);
      const lang = await this.context.languageOf(orgId, m.userId);
      const masthead = ((row?.blocks as AssistantBlock[]) || []).find((b) => b.type === 'edition');
      await this.fcm
        .sendToUser(m.userId, {
          title: tr(lang, 'assistant.edition.pushTitle'),
          body: masthead && masthead.type === 'edition' ? masthead.subtitle : row?.text?.slice(0, 120) || '',
          organizationId: orgId,
          androidChannelId: 'agent_quiet',
          data: { type: 'assistant_nudge', urgency: 'info', key: `edition:${day}`, route: '/home/agent' },
        })
        .then(() => pushed++)
        .catch((err) => this.logger.warn(`Morning Edition push failed: ${String(err)}`));
    }
    return pushed;
  }

  /**
   * Instruction pass over every org with open instructions (addendum A3: not the AI-Agent org list).
   * Runs WS-K's per-org tick at most once per 4 min per org, sharing its claim key with the watch loop; the tick itself opens
   * daily occurrences, refreshes segments once per org day and sends the evening digest per giver
   * under its own once-keys, so a second caller (the watch loop) never doubles anything.
   */
  async directivePass(now = new Date()): Promise<number> {
    const tick = (this.directives as unknown as DirectiveExtras).tick;
    if (typeof tick !== 'function') return 0;
    const rows = (await this.db.execute(sql`
      SELECT DISTINCT organization_id FROM assistant_directives
      WHERE kind = 'instruction' AND status IN ('active', 'snoozed')
    `)) as unknown as Array<{ organization_id: string }>;
    let ran = 0;
    for (const { organization_id } of rows) {
      const orgId = String(organization_id);
      // Same claim key as the watch loop: whichever loop gets there first runs the tick for this window.
      const mine = await this.redis.setIfNotExists(`assistant:directives:tick:${orgId}`, '1', 4 * 60).catch(() => false);
      if (!mine) continue;
      try {
        await tick.call(this.directives, orgId, now);
        ran += 1;
      } catch (err) {
        this.logger.warn(`Instruction pass for ${orgId} failed: ${String(err)}`);
      }
    }
    return ran;
  }

  private get db() {
    return this.database.db;
  }

  /** Evening push for each member with the agent on: today's done vs pending and tomorrow's first task. */
  private async wrapUp(orgId: string, day: string): Promise<number> {
    let pushed = 0;
    for (const m of (await this.context.members(orgId)).filter((x) => x.aiAgent && !x.blocked)) {
      if (!(await scheduleEffective(this.watch, orgId, m.userId, 'wrapup'))) continue;
      const once = await this.redis
        .setIfNotExists(`assistant:wrapup:${orgId}:${m.userId}:${day}`, '1', 36 * 3600)
        .catch(() => false);
      if (!once) continue;
      const b = await this.briefing.briefing(orgId, { userId: m.userId, role: m.role }).catch(() => null);
      if (!b?.recap) continue;
      const lang = b.language;
      const first = b.recap.tomorrow[0]?.title;
      const body = [
        tr(lang, 'assistant.wrapup.body', { done: b.recap.done, pending: b.recap.pending }),
        first ? tr(lang, 'assistant.wrapup.tomorrow', { task: first.slice(0, 60) }) : '',
      ]
        .filter(Boolean)
        .join(' · ');
      await this.fcm
        .sendToUser(m.userId, {
          title: tr(lang, 'assistant.wrapup.title'),
          body,
          organizationId: orgId,
          androidChannelId: 'agent_quiet',
          data: { type: 'assistant_nudge', urgency: 'info', key: `wrapup:${day}`, route: '/home/agent' },
        })
        .then(() => pushed++)
        .catch((err) => this.logger.warn(`Wrap-up push failed: ${String(err)}`));
    }
    return pushed;
  }

  /** Today's edition row (if written), and the org day. */
  private async todayRow(v: Viewer) {
    const tz = await loadOrgTimezone(this.db, v.organizationId);
    const day = zonedDateKey(new Date(), tz);
    const [row] = await this.db
      .select()
      .from(assistantMessages)
      .where(
        and(
          eq(assistantMessages.organizationId, v.organizationId),
          eq(assistantMessages.userId, v.userId),
          gte(assistantMessages.createdAt, zonedKeyStart(day, tz)),
          sql`${assistantMessages.blocks} -> 0 ->> 'type' = 'edition'`,
        ),
      )
      .orderBy(asc(assistantMessages.createdAt))
      .limit(1);
    return { row, day, tz };
  }

  /** Writes today's edition the first time the thread is read today. */
  async ensureToday(v: Viewer): Promise<void> {
    const { row, day, tz } = await this.todayRow(v);
    if (row) return;
    const built = await this.build(v, day, tz);
    await this.db.insert(assistantMessages).values({
      organizationId: v.organizationId,
      userId: v.userId,
      role: 'assistant',
      text: built.text,
      blocks: built.blocks,
      llm: null,
    });
    // Two tabs opening at once can both write one; keep the first.
    await this.db.execute(sql`
      DELETE FROM assistant_messages
      WHERE organization_id = ${v.organizationId} AND user_id = ${v.userId}
        AND created_at >= ${zonedKeyStart(day, tz).toISOString()}::timestamptz
        AND blocks -> 0 ->> 'type' = 'edition'
        AND id <> (
          SELECT id FROM assistant_messages
          WHERE organization_id = ${v.organizationId} AND user_id = ${v.userId}
            AND created_at >= ${zonedKeyStart(day, tz).toISOString()}::timestamptz
            AND blocks -> 0 ->> 'type' = 'edition'
          ORDER BY created_at ASC LIMIT 1
        )
    `);
  }

  /** Rebuilds today's edition in place (same spot in the thread). */
  async refresh(v: Viewer): Promise<AssistantMessage> {
    const { row, day, tz } = await this.todayRow(v);
    const built = await this.build(v, day, tz);
    const [saved] = row
      ? await this.db
          .update(assistantMessages)
          .set({ text: built.text, blocks: built.blocks })
          .where(eq(assistantMessages.id, row.id))
          .returning()
      : await this.db
          .insert(assistantMessages)
          .values({
            organizationId: v.organizationId,
            userId: v.userId,
            role: 'assistant',
            text: built.text,
            blocks: built.blocks,
            llm: null,
          })
          .returning();
    return {
      id: saved.id,
      role: 'assistant',
      text: saved.text,
      blocks: saved.blocks as AssistantBlock[],
      createdAt: saved.createdAt.toISOString(),
      kind: 'edition',
      day,
    };
  }

  /** Today's edition as a few plain lines for the model's context (no ids it could misuse). */
  async summaryForModel(v: Viewer): Promise<string | null> {
    const { row } = await this.todayRow(v);
    if (!row) return null;
    const blocks = (row.blocks as AssistantBlock[]) || [];
    const lines: string[] = [];
    for (const b of blocks) {
      if (b.type === 'directive') lines.push(`Boss instruction from ${b.directive.fromName}: ${b.directive.text}`);
      if (b.type === 'plan') {
        lines.push(
          `Today's plan: ${b.items
            .slice(0, 10)
            .map((i) => `${i.time || (i.overdue ? 'overdue' : 'any time')} ${i.title}${i.leadName ? ` (lead ${JSON.stringify(i.leadName.slice(0, 60))})` : ''}`)
            .join('; ')}`,
        );
      }
      if (b.type === 'leads' && !b.queue) lines.push(`${b.title}: ${b.leads.map((l) => JSON.stringify(l.name.slice(0, 60))).join(', ')}`);
      if (b.type === 'recap') lines.push(`Yesterday: ${b.lines.join('; ')}`);
    }
    return lines.length ? lines.join('\n').slice(0, 1500) : null;
  }

  /** The saved Morning Brief setup of a member (null = none: today's fixed recipe). */
  private async briefOf(v: Viewer): Promise<MemberBrief | null> {
    return this.briefs.savedBrief(v.organizationId, v.userId).catch((err) => {
      this.logger.warn(`Morning Brief setup of ${v.userId} could not be read: ${String(err)}`);
      return null;
    });
  }

  /**
   * The brief of a member built now for a preview (web editor, MCP): nothing is written to their
   * thread, no push goes out, the first-run digest is not used up and no new Autopilot plan is
   * drafted (today's one is shown when their edition already has it).
   */
  async previewBuild(v: Viewer, brief: MemberBrief | null): Promise<{ text: string; blocks: AssistantBlock[] }> {
    const { row, day, tz } = await this.todayRow(v);
    const autopilot = ((row?.blocks as AssistantBlock[]) || []).find((b) => b.type === 'autopilot') ?? null;
    return this.build(v, day, tz, { brief, preview: true, autopilot });
  }

  /**
   * Builds the edition by the member's Morning Brief setup: only the sections that are on are
   * computed (a hidden section runs no query), list sections are capped by `length` / `size`, the
   * owner's own sections are added and everything is laid out in the setup's order. Without a
   * saved setup this is the fixed recipe: every section, standard length, the default order.
   */
  private async build(
    v: Viewer,
    day: string,
    tz: string,
    opts: { brief?: MemberBrief | null; preview?: boolean; autopilot?: AssistantBlock | null } = {},
  ): Promise<{ text: string; blocks: AssistantBlock[] }> {
    const org = v.organizationId;
    const saved = opts.brief !== undefined ? opts.brief : await this.briefOf(v);
    const settings = await this.watch.getSettings(org);
    const r = resolveBrief(saved, { startHour: settings.startHour });
    const show = (id: string) => briefShows(r, id);
    // Open tasks and today's follow-ups feed the plan, the Top 3 fallback and yesterday's recap.
    const needsTasks = show('plan') || show('top3') || show('recap');
    const [b, tasks, followups, members] = await Promise.all([
      this.briefing.briefing(org, v, { pulse: show('pulse') }),
      needsTasks ? this.context.openTasks(org, v.userId, 100) : Promise.resolve([] as TaskCard[]),
      show('plan') || show('top3') ? this.todayFollowups(org, v.userId, day, tz) : Promise.resolve([]),
      this.context.members(org),
    ]);
    const lang = b.language;
    const waiting =
      show('waiting') || show('top3')
        ? await this.context.waitingReplies(org, v.userId, settings.hotReplyMinutes, briefCap(r, 'waiting', 8, 15)).catch(() => [])
        : [];
    const waitingIds = waiting.map((w) => w.leadId).filter((x): x is string => !!x);
    const waitingCards = show('waiting') ? await this.context.leadCards(org, waitingIds) : [];
    const recap = show('recap')
      ? await this.yesterday(org, v.userId, day, tz, lang, tasks).catch((err) => {
          this.logger.warn(`Edition recap failed: ${String(err)}`);
          return null;
        })
      : null;
    const plan = show('plan') || show('top3') ? this.plan(tasks, followups, day, tz, briefCap(r, 'plan', 14, 30)) : [];
    const reports = members.filter((m) => m.reportsToUserId === v.userId && !m.blocked).map((m) => m.userId);
    const leadsTeam = b.canDirect || v.role === 'manager' || reports.length > 0;
    const sections: Record<string, AssistantBlock | AssistantBlock[] | null> = {};

    // The owner's pinned line, above everything.
    if (r.note) sections.note = { type: 'recap', title: tr(lang, 'assistant.brief.noteTitle'), done: 0, pending: 0, lines: [r.note] };

    // Top 3: the same scorer as GET /assistant/today-line (WS-B); edition order as the fallback.
    let top: TopPick[] = [];
    let topCards: Awaited<ReturnType<AssistantContextService['leadCards']>> = [];
    if (show('top3')) {
      const line = this.todayLine ? await this.todayLine.todayLine(v).catch(() => null) : null;
      const fallback: TopPick[] = [
        ...b.directives.flatMap((d) => d.leads.map((l) => ({ leadId: l.id, reason: tr(lang, 'assistant.todayLine.instruction', { name: d.fromName, text: d.text.slice(0, 60) }) }))),
        ...waiting.filter((w) => w.leadId).map((w) => ({ leadId: w.leadId as string, reason: tr(lang, 'assistant.edition.waitingTitle') })),
        ...plan.filter((p) => p.overdue && p.leadId).map((p) => ({ leadId: p.leadId as string, reason: p.title.slice(0, 60) })),
      ];
      top = editionTopThree({ todayLine: line, fallback }, briefCap(r, 'top3', 3));
      topCards = await this.context.leadCards(org, top.map((t) => t.leadId), Object.fromEntries(top.map((t) => [t.leadId, t.reason])));
      if (topCards.length) sections.top = { type: 'leads', title: tr(lang, 'assistant.edition.topTitle'), leads: topCards, queue: true };
    }

    // First run after deploy (WS-C): the held pushes become one digest line here, once.
    const firstRun = opts.preview ? null : await this.firstRunDigest(org, v.userId);
    if (firstRun) {
      sections.firstRun = { type: 'recap', title: tr(lang, 'assistant.edition.firstRunTitle'), done: 0, pending: firstRun.count, lines: [firstRun.line] };
    }

    // Handed to you: escalations given to the member since yesterday.
    const shown = new Set([...top.map((t) => t.leadId)]);
    let handedFresh: TopPick[] = [];
    if (show('handoff')) {
      const handed = await this.handedOver(org, v.userId, lang).catch((err) => {
        this.logger.warn(`Edition handoff section failed: ${String(err)}`);
        return [] as TopPick[];
      });
      handedFresh = handed.filter((h) => !shown.has(h.leadId)).slice(0, briefCap(r, 'handoff', 8));
      if (handedFresh.length) {
        const cards = await this.context.leadCards(org, handedFresh.map((h) => h.leadId), Object.fromEntries(handedFresh.map((h) => [h.leadId, h.reason])));
        if (cards.length) sections.handoff = { type: 'leads', title: tr(lang, 'assistant.edition.handoffTitle'), leads: cards };
        for (const h of handedFresh) shown.add(h.leadId);
      }
    }

    // Owner / manager: one line per open instruction with per-member counts.
    if (leadsTeam && show('instructions')) {
      const lines = (
        await this.instructionLines(org, v, lang).catch((err) => {
          this.logger.warn(`Edition instruction lines failed: ${String(err)}`);
          return [] as string[];
        })
      ).slice(0, briefCap(r, 'instructions', 6));
      if (lines.length) sections.instructions = { type: 'recap', title: tr(lang, 'assistant.edition.instructionsTitle'), done: 0, pending: lines.length, lines };
    }

    // Member: the boss's instructions, each with its leads.
    const directiveBlocks: AssistantBlock[] = [];
    for (const d of show('directives') ? b.directives : []) {
      directiveBlocks.push({
        type: 'directive',
        directive: {
          id: d.id,
          text: d.text,
          fromName: d.fromName,
          createdAt: d.createdAt,
          leadCount: d.leads.length,
          voiceUrl: d.voiceUrl ?? null,
          voiceSeconds: d.voiceSeconds ?? null,
          progress: d.progress ?? null,
          kind: d.kind ?? 'instruction',
        },
      });
      if (d.leads.length) {
        directiveBlocks.push({ type: 'leads', title: tr(lang, 'assistant.edition.directiveLeads', { name: d.fromName }), leads: d.leads, queue: true });
      }
    }
    sections.directives = directiveBlocks;

    // The day's work, already drafted: one batched call per member per day, count 0 (background).
    if (show('autopilot')) {
      if (opts.preview) {
        sections.autopilot = opts.autopilot ?? null;
      } else {
        const pilot = await this.autopilot
          .plan(v, { background: true, language: lang, ttlSeconds: EDITION_PLAN_TTL })
          .catch((err) => {
            this.logger.warn(`Edition autopilot failed: ${String(err)}`);
            return null;
          });
        if (pilot?.items.length) sections.autopilot = { type: 'autopilot', planId: pilot.planId, summary: pilot.summary, items: pilot.items };
      }
    }
    if (show('plan') && plan.length) sections.plan = { type: 'plan', title: tr(lang, 'assistant.edition.planTitle'), items: plan };
    const waitingRest = waitingCards.filter((c) => !shown.has(c.id));
    if (waitingRest.length) sections.waiting = { type: 'leads', title: tr(lang, 'assistant.edition.waitingTitle'), leads: waitingRest };
    for (const c of waitingCards) shown.add(c.id);

    // Don't lose these: quotes waiting, keen leads gone quiet (not already shown above).
    if (show('dontLose')) {
      const dontLose = pickDontLose(await this.dontLoseRows(org, v.userId).catch(() => [] as DontLoseRow[]), shown, lang, briefCap(r, 'dontLose', 5, 10));
      if (dontLose.length) {
        const cards = await this.context.leadCards(org, dontLose.map((d) => d.leadId), Object.fromEntries(dontLose.map((d) => [d.leadId, d.reason])));
        if (cards.length) sections.dontLose = { type: 'leads', title: tr(lang, 'assistant.edition.dontLoseTitle'), leads: cards };
      }
    }

    // Web jobs: what the capture schedules read since yesterday (people who lead; only with a schedule).
    if (show('webJobs') && leadsTeam) {
      const wj = await this.webJobs(org, v.userId, lang, !!opts.preview, briefCap(r, 'webJobs', 8, 15)).catch((err) => {
        this.logger.warn(`Edition web jobs failed: ${String(err)}`);
        return [] as AssistantBlock[];
      });
      if (wj.length) sections.webJobs = wj;
    }
    // Task load (audit R8): overflow, who hit the daily limit, fallback people (people who lead).
    if (show('taskLoad') && leadsTeam && this.taskLoad) {
      const tl = await this.taskLoadBlock(org, lang, briefCap(r, 'taskLoad', 6, 12)).catch((err) => {
        this.logger.warn(`Edition task load failed: ${String(err)}`);
        return null;
      });
      if (tl) sections.taskLoad = tl;
    }
    if (show('pulse') && b.pulse) sections.pulse = { type: 'pulse', pulse: b.pulse };
    if (show('target')) sections.target = await this.todayTarget(org, v.userId, lang).catch(() => null);
    // Team managers see their own people; owner / admin see everyone.
    const teamCap = briefCap(r, 'team', 12);
    if (show('team') && !b.canDirect && reports.length) {
      const team = (await this.teamYesterday(org, day, tz, reports).catch(() => [])).slice(0, teamCap);
      if (team.length) sections.team = { type: 'team', title: tr(lang, 'assistant.edition.teamTitle'), rows: team };
    }
    if (b.canDirect) {
      if (show('team')) {
        const team = (
          await this.teamYesterday(org, day, tz).catch((err) => {
            this.logger.warn(`Edition team board failed: ${String(err)}`);
            return [];
          })
        ).slice(0, teamCap);
        if (team.length) sections.team = { type: 'team', title: tr(lang, 'assistant.edition.teamTitle'), rows: team };
      }
      // Mondays: last week vs the week before, best performer, quotes waiting too long.
      if (show('week') && new Date(`${day}T12:00:00Z`).getUTCDay() === 1) {
        sections.week = await this.weekReview(org, day, tz, lang).catch((err) => {
          this.logger.warn(`Edition week review failed: ${String(err)}`);
          return null;
        });
      }
    }
    sections.recap = recap;

    // Coach line (member's own, private) and the nightly prep line.
    const coachLine = show('coach') || show('chips') ? await this.coaching.editionLine(v).catch(() => null) : null;
    const prepared = show('coach') || show('chips') ? await this.prep.preparedToday(org, v.userId, day).catch(() => [] as string[]) : [];
    const coachLines = [...(coachLine ? [coachLine] : []), ...(prepared.length ? [tr(lang, 'assistant.edition.prepReady', { n: prepared.length })] : [])];
    if (show('coach') && coachLines.length) sections.coach = { type: 'recap', title: tr(lang, 'assistant.edition.coachTitle'), done: 0, pending: 0, lines: coachLines };

    if (show('chips')) {
      const chips = [...b.chips];
      if (prepared.length) chips.unshift(tr(lang, 'assistant.chip.prep'));
      if (topCards.some((c) => c.phone) || plan.some((p) => p.kind === 'task' && p.leadId)) chips.push(tr(lang, 'assistant.chip.powerHour'));
      if (coachLine) chips.push(tr(lang, 'assistant.chip.coaching'));
      const chipItems = [...new Set(chips)].slice(0, 6);
      if (chipItems.length) sections.chips = { type: 'chips', items: chipItems };
    }

    const things = (show('directives') ? b.directives.length : 0) + plan.filter((p) => p.overdue).length + waiting.length + handedFresh.length;
    sections.masthead = {
      type: 'edition',
      day,
      title: new Date(`${day}T12:00:00Z`).toLocaleDateString(languageLocale(lang), {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC',
      }),
      subtitle: things ? tr(lang, 'assistant.edition.subtitle', { n: things }) : tr(lang, 'assistant.edition.subtitleCalm'),
    };

    // The owner's own sections (saved filter, task list, a question the agent answers, fixed text).
    if (r.custom.length) {
      const custom = await this.briefs
        .customBlocks(v, r, { lang, day, tz, summary: () => editionSummary(orderEditionBy(sections, r.order)) })
        .catch((err) => {
          this.logger.warn(`Edition owner sections failed: ${String(err)}`);
          return {};
        });
      Object.assign(sections, custom);
    }
    const blocks = orderEditionBy(sections, r.order);

    const first = (b.userName || '').split(' ')[0];
    const hour = zonedParts(new Date(), tz).hour;
    const greet = tr(lang, hour < 12 ? 'assistant.edition.morning' : hour < 17 ? 'assistant.edition.afternoon' : 'assistant.edition.evening', {
      name: first,
    });
    const overdue = plan.filter((p) => p.overdue).length;
    const firstDirective = show('directives') ? b.directives[0] : undefined;
    const lead = firstDirective
      ? tr(lang, 'assistant.edition.leadDirective', { name: firstDirective.fromName, text: firstDirective.text.slice(0, 90) })
      : waiting.length
        ? tr(lang, 'assistant.edition.leadWaiting', { n: waiting.length })
        : overdue
          ? tr(lang, 'assistant.edition.leadOverdue', { n: overdue })
          : plan.length
            ? tr(lang, 'assistant.edition.leadPlan', { n: plan.length })
            : tr(lang, 'assistant.edition.leadCalm');
    return { text: `${greet} ${lead}`, blocks };
  }

  /**
   * "Task load today" (audit R8): one task set and one window for the header and every line
   * (task-load-brief.util.ts). The window is today in the org time zone, so `now` is the real time.
   */
  private async taskLoadBlock(org: string, lang: AssistantLanguage, max: number): Promise<AssistantBlock | null> {
    const load = await this.taskLoad!.getTodayLoad(org, new Date());
    return taskLoadBriefBlock(load, lang, max);
  }

  /**
   * The "Web jobs" section (docs/extension/build-plan.md 4.3): capture schedule runs of the last 24 h,
   * broken readers, and one Approve per data set to add its rows with a phone to leads (dry-run count
   * here; the import runs only when the member taps Confirm). No AI. Hidden when the org has no schedule.
   */
  private async webJobs(org: string, userId: string, lang: AssistantLanguage, preview: boolean, max: number): Promise<AssistantBlock[]> {
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const runs = (await this.db.execute(sql`
      select r.schedule_id, s.name as schedule_name, s.kind, r.status, r.added, r.detail_merged, r.dataset_key,
             d.label as dataset_label, cs.label as site_label, r.repair, r.error, r.created_at
        from capture_schedule_runs r
        join capture_schedules s on s.id = r.schedule_id
        left join capture_datasets d on d.organization_id = r.organization_id and d.key = r.dataset_key
        left join capture_sources cs on cs.organization_id = s.organization_id and cs.key = s.recipe_key
       where r.organization_id = ${org} and r.created_at >= ${since}::timestamptz
       order by r.created_at desc
       limit 200`)) as unknown as Array<Record<string, unknown>>;
    const datasets = (await this.db.execute(sql`
      select distinct d.id, d.key, d.label, d.columns
        from capture_schedules s
        join capture_datasets d on d.organization_id = s.organization_id and d.key = s.dataset_key
       where s.organization_id = ${org}`)) as unknown as Array<{ id: string; key: string; label: string; columns: string[] }>;
    if (!runs.length && !datasets.length) return [];
    const imports: WebJobImport[] = [];
    for (const d of datasets) {
      const mapping = guessImportMapping(Array.isArray(d.columns) ? d.columns : []);
      if (!mapping) continue;
      const [row] = (await this.db.execute(sql`
        select count(*)::int as n from capture_dataset_rows
         where dataset_id = ${d.id} and lead_id is null
           and length(regexp_replace(coalesce(data ->> ${mapping.phone}, ''), '[^0-9]', '', 'g')) >= 7`)) as unknown as Array<{ n: number }>;
      imports.push({ datasetKey: d.key, datasetLabel: d.label, count: Number(row?.n) || 0, mapping });
    }
    const list: WebJobRun[] = runs.map((x) => ({
      scheduleId: String(x.schedule_id),
      scheduleName: String(x.schedule_name),
      kind: String(x.kind),
      status: String(x.status),
      added: Number(x.added) || 0,
      detailMerged: Number(x.detail_merged) || 0,
      datasetKey: (x.dataset_key as string) ?? null,
      datasetLabel: (x.dataset_label as string) ?? null,
      siteLabel: (x.site_label as string) ?? null,
      repair: (x.repair as WebJobRun['repair']) ?? null,
      error: (x.error as string) ?? null,
      createdAt: x.created_at as string,
    }));
    const sum = webJobsSummary(list, imports, lang, max);
    const blocks: AssistantBlock[] = [];
    const lines = [...sum.lines];
    // A preview never parks a hold: it says what the morning brief will offer.
    if (preview) for (const o of sum.offers) lines.push(tr(lang, 'assistant.edition.webJobs.importReady', { n: o.count, dataset: o.datasetLabel }));
    if (!lines.length && !sum.offers.length) return [];
    if (lines.length) blocks.push({ type: 'recap', title: tr(lang, 'assistant.edition.webJobsTitle'), done: sum.ran, pending: sum.failed + sum.missed + sum.broken, lines });
    if (!preview) {
      for (const o of sum.offers) {
        const actionId = randomUUID();
        const hold = {
          orgId: org,
          userId,
          tool: 'import_capture_dataset',
          kind: 'confirm',
          args: { key: o.datasetKey, mapping: o.mapping },
          summary: o.summary,
          continueAfter: false,
        };
        // Lives until the next morning's brief (the edition is read later in the day).
        const ok = await this.redis.set(`assistant:confirm:${actionId}`, JSON.stringify(hold), 20 * 3600).then(() => true).catch(() => false);
        if (ok) blocks.push({ type: 'confirm', actionId, summary: o.summary, tool: 'import_capture_dataset' });
      }
    }
    return blocks;
  }

  /** WS-C: the first-run digest line (once; reading it also ends the first-run hold). */
  private async firstRunDigest(orgId: string, userId: string): Promise<{ line: string; count: number } | null> {
    const fn = (this.watch as unknown as WatchExtras).takeFirstRunDigest;
    if (typeof fn !== 'function') return null;
    const d = await fn.call(this.watch, orgId, userId).catch(() => null);
    return d && d.line ? { line: d.line, count: Number(d.count) || 0 } : null;
  }

  /** Open escalation tasks given to the member in the last 36 h (the handoff), newest first. */
  private async handedOver(orgId: string, userId: string, lang: AssistantLanguage): Promise<TopPick[]> {
    const rows = (await this.db.execute(sql`
      SELECT DISTINCT ON (t.lead_id) t.lead_id,
        COALESCE(NULLIF(t.metadata->'agentBrief'->>'customerSaid', ''), t.title) AS reason
      FROM tasks t
      WHERE t.organization_id = ${orgId} AND t.assigned_to_id = ${userId} AND t.deleted_at IS NULL
        AND t.task_type IN ('escalation_follow_up', 'human_owned_follow_up')
        AND t.status IN ('todo', 'in_progress') AND t.lead_id IS NOT NULL
        AND t.created_at > now() - interval '36 hours'
      ORDER BY t.lead_id, t.created_at DESC
      LIMIT 8
    `)) as unknown as Array<{ lead_id: string; reason: string | null }>;
    return rows.map((r) => ({
      leadId: String(r.lead_id),
      reason: tr(lang, 'assistant.edition.reason.handoff', { reason: String(r.reason || '').replace(/\s+/g, ' ').slice(0, 70) }),
    }));
  }

  /**
   * Owner / admin: every open instruction of the org; a manager: the ones they gave. One line each
   * from the row's last report (directive tick), else the org-wide touched count.
   */
  private async instructionLines(orgId: string, v: Viewer, lang: AssistantLanguage): Promise<string[]> {
    const rows = await this.db
      .select({
        text: assistantDirectives.text,
        leadIds: assistantDirectives.leadIds,
        report: assistantDirectives.report,
        createdAt: assistantDirectives.createdAt,
      })
      .from(assistantDirectives)
      .where(
        and(
          eq(assistantDirectives.organizationId, orgId),
          eq(assistantDirectives.kind, 'instruction'),
          inArray(assistantDirectives.status, ['active', 'snoozed']),
          ...(canDirect(v.role) ? [] : [eq(assistantDirectives.createdBy, v.userId)]),
          or(isNull(assistantDirectives.expiresAt), gt(assistantDirectives.expiresAt, new Date())),
        ),
      )
      .orderBy(desc(assistantDirectives.createdAt))
      .limit(6);
    const out: string[] = [];
    for (const r of rows) {
      const ids = (r.leadIds || []).map(String);
      const touched = r.report?.perMember?.length || !ids.length ? 0 : (await this.context.touchedLeads(orgId, ids, r.createdAt).catch(() => new Set())).size;
      out.push(instructionLine({ text: r.text, leadIds: ids, report: r.report }, lang, touched));
    }
    return out;
  }

  /** Quotes sent 2–30 days ago without a customer reply since, and high-priority leads quiet 4–21 days. */
  private async dontLoseRows(orgId: string, userId: string): Promise<DontLoseRow[]> {
    const day = 86_400_000;
    const quotes = (await this.db.execute(sql`
      SELECT DISTINCT ON (pi.lead_id) pi.lead_id, pi.sent_at
      FROM proforma_invoices pi
      JOIN leads l ON l.id = pi.lead_id AND l.deleted_at IS NULL AND l.assigned_user_id = ${userId}
      WHERE pi.organization_id = ${orgId} AND pi.deleted_at IS NULL AND pi.status = 'sent'
        AND pi.sent_at < now() - interval '2 days' AND pi.sent_at > now() - interval '30 days'
        AND NOT EXISTS (
          SELECT 1 FROM conversations c JOIN messages m ON m.conversation_id = c.id
          WHERE c.organization_id = pi.organization_id AND (c.id = l.conversation_id OR c.active_lead_id = l.id)
            AND m.sender_type = 'customer' AND m.deleted_at IS NULL AND m.created_at > pi.sent_at
        )
      ORDER BY pi.lead_id, pi.sent_at ASC
      LIMIT 10
    `)) as unknown as Array<{ lead_id: string; sent_at: Date | string }>;
    const cold = (await this.db.execute(sql`
      SELECT l.id, c.last_message_at
      FROM leads l
      JOIN conversations c ON c.id = l.conversation_id AND c.deleted_at IS NULL
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      WHERE l.organization_id = ${orgId} AND l.assigned_user_id = ${userId} AND l.deleted_at IS NULL
        AND COALESCE(l.is_open, true) AND (s.kind IS NULL OR s.kind NOT IN ('won', 'lost'))
        AND l.priority IN ('high', 'urgent')
        AND c.last_message_at < now() - interval '4 days' AND c.last_message_at > now() - interval '21 days'
      ORDER BY c.last_message_at ASC
      LIMIT 10
    `)) as unknown as Array<{ id: string; last_message_at: Date | string }>;
    const at = (v: Date | string) => new Date(v).getTime();
    return [
      ...quotes.map((q) => ({ leadId: String(q.lead_id), kind: 'quote' as const, days: (Date.now() - at(q.sent_at)) / day, at: at(q.sent_at) })),
      ...cold.map((c) => ({ leadId: String(c.id), kind: 'cold' as const, days: (Date.now() - at(c.last_message_at)) / day, at: at(c.last_message_at) })),
    ];
  }

  /** Today's timeline: overdue first, then by time (boss leads have their own section). */
  private plan(
    tasks: TaskCard[],
    followups: Array<{ id: string; leadId: string | null; leadName: string | null; subject: string | null; conversationId: string | null; dueAt: string }>,
    day: string,
    tz: string,
    max = 14,
  ): PlanItem[] {
    const hhmm = (iso: string) => {
      const p = zonedParts(new Date(iso), tz);
      return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
    };
    const items: Array<PlanItem & { at: number }> = [];
    for (const t of tasks) {
      // FMS / factory steps often have no due time: they still belong on today's plan.
      if (!t.dueAt && t.kind && t.kind !== 'lead') {
        items.push({
          time: null,
          title: t.title,
          kind: 'task',
          leadId: t.leadId ?? null,
          leadName: t.leadName ?? null,
          taskId: t.id,
          conversationId: t.conversationId ?? null,
          overdue: false,
          at: Number.MAX_SAFE_INTEGER,
        });
        continue;
      }
      if (!t.dueAt) continue;
      const due = new Date(t.dueAt);
      const today = zonedDateKey(due, tz) === day;
      if (!t.overdue && !today) continue;
      items.push({
        time: today ? hhmm(t.dueAt) : null,
        title: t.title,
        kind: 'task',
        leadId: t.leadId ?? null,
        leadName: t.leadName ?? null,
        taskId: t.id,
        conversationId: t.conversationId ?? null,
        overdue: t.overdue,
        at: t.overdue ? 0 : due.getTime(),
      });
    }
    const taskLeads = new Set(items.map((i) => i.leadId).filter(Boolean));
    for (const f of followups) {
      if (f.leadId && taskLeads.has(f.leadId)) continue;
      items.push({
        time: hhmm(f.dueAt),
        title: f.subject || 'Follow up',
        kind: 'followup',
        leadId: f.leadId,
        leadName: f.leadName,
        conversationId: f.conversationId,
        overdue: new Date(f.dueAt).getTime() < Date.now(),
        at: new Date(f.dueAt).getTime(),
      });
    }
    return items
      .sort((a, b) => Number(!a.overdue) - Number(!b.overdue) || a.at - b.at)
      .slice(0, max)
      .map(({ at: _at, ...rest }) => rest);
  }

  private async todayFollowups(orgId: string, userId: string, day: string, tz: string) {
    const start = zonedKeyStart(day, tz).toISOString();
    const end = zonedKeyStart(addDaysToKey(day, 1), tz).toISOString();
    const rows = (await this.db.execute(sql`
      SELECT f.id, f.lead_id, f.subject, f.due_at, COALESCE(f.conversation_id, l.conversation_id) AS conversation_id,
             l.name AS lead_name
      FROM lead_followups f
      JOIN leads l ON l.id = f.lead_id AND l.deleted_at IS NULL
      WHERE f.organization_id = ${orgId} AND f.status = 'scheduled' AND f.type = 'human_initiated'
        AND f.due_at >= ${start}::timestamptz AND f.due_at < ${end}::timestamptz
        AND (f.assigned_to_id = ${userId} OR (f.assigned_to_id IS NULL AND l.assigned_user_id = ${userId}))
      ORDER BY f.due_at ASC LIMIT 20
    `)) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      leadId: (r.lead_id as string) ?? null,
      leadName: (r.lead_name as string) ?? null,
      subject: (r.subject as string) ?? null,
      conversationId: (r.conversation_id as string) ?? null,
      dueAt: r.due_at instanceof Date ? r.due_at.toISOString() : String(r.due_at),
    }));
  }

  /** The member's own daily target (Settings → targets) as "Calls: 12 of 30"; null without one. */
  private async todayTarget(orgId: string, userId: string, lang: AssistantLanguage): Promise<AssistantBlock | null> {
    const progress = await this.workTargets.getProgress(orgId, { periodType: 'day', userId });
    const mine = progress.agents.find((a) => a.userId === userId);
    const set = (mine?.metrics || []).filter((m) => Number(m.target) > 0);
    if (!set.length) return null;
    const lines = set.map((m) =>
      tr(lang, m.metric === 'calls' ? 'assistant.target.calls' : 'assistant.target.tasks', {
        done: Number(m.actual),
        target: Number(m.target),
      }),
    );
    const done = set.reduce((a, m) => a + Math.min(Number(m.actual), Number(m.target)), 0);
    const total = set.reduce((a, m) => a + Number(m.target), 0);
    return { type: 'recap', title: tr(lang, 'assistant.target.title'), done, pending: Math.max(0, total - done), lines };
  }

  /** Owner/admin: yesterday per member (calls, tasks done) and what is overdue now. */
  private async teamYesterday(orgId: string, day: string, tz: string, onlyUserIds?: string[]): Promise<TeamRow[]> {
    if (onlyUserIds && !onlyUserIds.length) return [];
    const start = zonedKeyStart(addDaysToKey(day, -1), tz).toISOString();
    const end = zonedKeyStart(day, tz).toISOString();
    const rows = (await this.db.execute(sql`
      SELECT m.user_id, u.name,
        (SELECT count(*)::int FROM agent_phone_call_events e
          WHERE e.organization_id = ${orgId} AND e.user_id = m.user_id
            AND e.called_at >= ${start}::timestamptz AND e.called_at < ${end}::timestamptz) AS calls,
        (SELECT count(*)::int FROM tasks t
          WHERE t.organization_id = ${orgId} AND t.assigned_to_id = m.user_id AND t.deleted_at IS NULL
            AND t.status = 'done' AND t.completed_at >= ${start}::timestamptz AND t.completed_at < ${end}::timestamptz) AS done,
        (SELECT count(*)::int FROM tasks t
          WHERE t.organization_id = ${orgId} AND t.assigned_to_id = m.user_id AND t.deleted_at IS NULL
            AND t.status IN ('todo', 'in_progress') AND t.due_at < now()) AS overdue
      FROM organization_memberships m
      JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = ${orgId} AND m.blocked_at IS NULL AND m.role IN ('agent', 'manager')
        ${onlyUserIds ? sql`AND m.user_id IN (${sql.join(onlyUserIds.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``}
    `)) as unknown as Array<Record<string, unknown>>;
    return rows
      .map((r) => ({
        userId: String(r.user_id),
        name: typeof r.name === 'string' ? r.name : '',
        calls: Number(r.calls || 0),
        tasksDone: Number(r.done || 0),
        overdue: Number(r.overdue || 0),
      }))
      .filter((r) => r.calls || r.tasksDone || r.overdue)
      .sort((a, b) => b.calls + b.tasksDone * 2 - (a.calls + a.tasksDone * 2))
      .slice(0, 12);
  }

  /** Owner/admin, Mondays: the last 7 days against the 7 before (rules, no AI). */
  private async weekReview(orgId: string, day: string, tz: string, lang: AssistantLanguage): Promise<AssistantBlock | null> {
    const end = zonedKeyStart(day, tz).toISOString();
    const mid = zonedKeyStart(addDaysToKey(day, -7), tz).toISOString();
    const start = zonedKeyStart(addDaysToKey(day, -14), tz).toISOString();
    const [r] = (await this.db.execute(sql`
      SELECT
        (SELECT count(*)::int FROM agent_phone_call_events WHERE organization_id = ${orgId} AND called_at >= ${mid}::timestamptz AND called_at < ${end}::timestamptz) AS calls,
        (SELECT count(*)::int FROM agent_phone_call_events WHERE organization_id = ${orgId} AND called_at >= ${start}::timestamptz AND called_at < ${mid}::timestamptz) AS calls_prev,
        (SELECT count(*)::int FROM leads WHERE organization_id = ${orgId} AND deleted_at IS NULL AND created_at >= ${mid}::timestamptz AND created_at < ${end}::timestamptz) AS leads,
        (SELECT count(*)::int FROM leads WHERE organization_id = ${orgId} AND deleted_at IS NULL AND created_at >= ${start}::timestamptz AND created_at < ${mid}::timestamptz) AS leads_prev,
        (SELECT count(*)::int FROM tasks WHERE organization_id = ${orgId} AND deleted_at IS NULL AND status = 'done' AND completed_at >= ${mid}::timestamptz AND completed_at < ${end}::timestamptz) AS done,
        (SELECT count(*)::int FROM lead_activities a JOIN lead_stages s ON s.id::text = a.metadata->>'toStageId'
          WHERE a.organization_id = ${orgId} AND a.type = 'stage_change' AND s.kind = 'won'
            AND a.created_at >= ${mid}::timestamptz AND a.created_at < ${end}::timestamptz) AS won,
        (SELECT count(*)::int FROM proforma_invoices WHERE organization_id = ${orgId} AND deleted_at IS NULL
          AND status IN ('sent', 'approved') AND COALESCE(sent_at, updated_at) < now() - interval '7 days') AS stuck_quotes
    `)) as unknown as Array<Record<string, number>>;
    if (!r) return null;
    const [best] = (await this.db.execute(sql`
      SELECT u.name, count(*)::int AS n FROM agent_phone_call_events e JOIN users u ON u.id = e.user_id
      WHERE e.organization_id = ${orgId} AND e.called_at >= ${mid}::timestamptz AND e.called_at < ${end}::timestamptz
      GROUP BY u.name ORDER BY n DESC LIMIT 1
    `)) as unknown as Array<{ name: string; n: number }>;
    const change = (now: number, prev: number) =>
      prev ? `${now >= prev ? '+' : ''}${Math.round(((now - prev) / prev) * 100)}%` : '—';
    const n = (k: string) => Number(r[k] || 0);
    if (!n('calls') && !n('leads') && !n('done') && !n('won')) return null;
    const lines = [
      tr(lang, 'assistant.week.calls', { n: n('calls'), change: change(n('calls'), n('calls_prev')) }),
      tr(lang, 'assistant.week.leads', { n: n('leads'), change: change(n('leads'), n('leads_prev')) }),
      tr(lang, 'assistant.week.won', { n: n('won') }),
      tr(lang, 'assistant.week.tasks', { n: n('done') }),
      ...(best?.n ? [tr(lang, 'assistant.week.best', { name: best.name, n: best.n })] : []),
      ...(n('stuck_quotes') ? [tr(lang, 'assistant.week.stuckQuotes', { n: n('stuck_quotes') })] : []),
    ];
    return { type: 'recap', title: tr(lang, 'assistant.week.title'), done: n('done'), pending: n('stuck_quotes'), lines };
  }

  /** Yesterday in numbers: tasks done, calls, what is still pending. */
  private async yesterday(
    orgId: string,
    userId: string,
    day: string,
    tz: string,
    lang: AssistantLanguage,
    open: TaskCard[],
  ): Promise<AssistantBlock | null> {
    const start = zonedKeyStart(addDaysToKey(day, -1), tz).toISOString();
    const end = zonedKeyStart(day, tz).toISOString();
    const [row] = (await this.db.execute(sql`
      SELECT
        (SELECT count(*)::int FROM tasks
          WHERE organization_id = ${orgId} AND assigned_to_id = ${userId} AND deleted_at IS NULL
            AND status = 'done' AND completed_at >= ${start}::timestamptz AND completed_at < ${end}::timestamptz) AS done,
        (SELECT count(*)::int FROM agent_phone_call_events
          WHERE organization_id = ${orgId} AND user_id = ${userId}
            AND called_at >= ${start}::timestamptz AND called_at < ${end}::timestamptz) AS calls
    `)) as unknown as Array<{ done: number; calls: number }>;
    const done = Number(row?.done || 0);
    const calls = Number(row?.calls || 0);
    const pending = open.filter((t) => t.overdue).length;
    if (!done && !calls && !pending) return null;
    const lines = [
      tr(lang, 'assistant.edition.recapDone', { n: done }),
      tr(lang, 'assistant.edition.recapCalls', { n: calls }),
      ...(pending ? [tr(lang, 'assistant.edition.recapPending', { n: pending })] : []),
    ];
    return { type: 'recap', title: tr(lang, 'assistant.edition.recapTitle'), done, pending, lines };
  }
}
