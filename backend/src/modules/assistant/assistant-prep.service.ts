import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { addDaysToKey, loadOrgTimezone, zonedDateKey, zonedKeyStart } from '../../shared/utils/org-timezone.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { AssistantContextService } from './assistant-context.service.js';
import { AssistantDirectivesService } from './assistant-directives.service.js';
import {
  NIGHTLY_PREP_MAX,
  NIGHTLY_PREP_TTL,
  buildTalkingPointsPrompt,
  cachedPrepKey,
  needsTalkingPoints,
  nightlyPrepKey,
  nightlyPrepOnceKey,
  parseTalkingPoints,
  pickPrepLeads,
  type PrepBlock,
} from './assistant-prep.util.js';
import { AssistantWatchService } from './assistant-watch.service.js';
import {
  ASSISTANT_BUDGET,
  ASSISTANT_PREP_SOURCE,
  ASSISTANT_TODAY_LINE_SOURCE,
  memberWorkdayFlags,
  prepSkipped,
  scheduleEffective,
  type BudgetGate,
  type PrepSource,
  type TodayLineSource,
  type WorkdayViewer,
} from './assistant-workday.ports.js';

/**
 * Nightly prep (spec §3.10, rule 1c): at the prep hour (default startHour − 2, org time) each member
 * with the AI Agent gets today's first calls prepared — the pack's rule prep block per lead plus
 * ONE batched model call for talking points. Results sit in Redis for the working day, so the dial
 * strip shows prep at once (cached ≤ 1 h rule) and "Prep me" opens without waiting.
 * Background run: never counts against the member's turns; the budget gate still applies.
 */
@Injectable()
export class AssistantPrepService {
  private readonly logger = new Logger(AssistantPrepService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly aiCore: AiCoreService,
    private readonly context: AssistantContextService,
    private readonly directives: AssistantDirectivesService,
    private readonly watch: AssistantWatchService,
    @Optional() @Inject(ASSISTANT_PREP_SOURCE) private readonly prepSource?: PrepSource,
    @Optional() @Inject(ASSISTANT_TODAY_LINE_SOURCE) private readonly todayLine?: TodayLineSource,
    @Optional() @Inject(ASSISTANT_BUDGET) private readonly budget?: BudgetGate,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** The prep batch for every member of one org with the AI Agent on (once per member per org day). */
  async runOrg(orgId: string, day: string): Promise<number> {
    if (!this.prepSource) {
      this.logger.debug?.('Nightly prep skipped: the companion prep source is not bound yet');
      return 0;
    }
    const flags = await this.memberFlags(orgId);
    let prepared = 0;
    for (const m of (await this.context.members(orgId)).filter((x) => x.aiAgent && !x.blocked)) {
      try {
        if (prepSkipped(flags.get(m.userId) ?? memberWorkdayFlags(null))) continue;
        if (!(await scheduleEffective(this.watch, orgId, m.userId, 'nightlyPrep'))) continue;
        const once = await this.redis.setIfNotExists(nightlyPrepOnceKey(orgId, m.userId, day), '1', 36 * 3600).catch(() => false);
        if (!once) continue;
        prepared += await this.prepareMember({ organizationId: orgId, userId: m.userId, role: m.role }, day);
      } catch (err) {
        this.logger.warn(`Nightly prep for ${m.userId} failed: ${String(err)}`);
      }
    }
    return prepared;
  }

  /** Prepares one member's first calls today; returns how many leads got a prep block. */
  async prepareMember(viewer: WorkdayViewer, day: string): Promise<number> {
    if (!this.prepSource) return 0;
    const org = viewer.organizationId;
    const lang = await this.context.languageOf(org, viewer.userId);
    const leadIds = await this.leadsFor(viewer, day);
    if (!leadIds.length) return 0;
    const preps: PrepBlock[] = [];
    for (const leadId of leadIds) {
      const out = await this.prepSource.run(viewer, 'call_prep', { leadId }, { lang, surface: 'agent' }).catch(() => null);
      const block = out?.blocks.find((b): b is PrepBlock => b.type === 'prep');
      if (block) preps.push(block);
    }
    if (!preps.length) return 0;
    const points = await this.talkingPoints(viewer, preps, lang).catch((err) => {
      this.logger.warn(`Nightly prep talking points failed: ${String(err)}`);
      return new Map<string, string[]>();
    });
    for (const p of preps) {
      const tp = points.get(p.lead.id);
      const block: PrepBlock = tp?.length ? { ...p, talkingPoints: tp } : p;
      await this.redis.set(cachedPrepKey(org, p.lead.id, day), JSON.stringify(block), NIGHTLY_PREP_TTL).catch(() => undefined);
    }
    await this.redis
      .set(nightlyPrepKey(org, viewer.userId, day), JSON.stringify({ leadIds: preps.map((p) => p.lead.id), at: new Date().toISOString() }), NIGHTLY_PREP_TTL)
      .catch(() => undefined);
    return preps.length;
  }

  /** The cached prep block of a lead for today (null = not prepared; callers fall back to the live rule prep). */
  async cached(orgId: string, leadId: string): Promise<PrepBlock | null> {
    const tz = await loadOrgTimezone(this.db, orgId);
    const raw = await this.redis.get(cachedPrepKey(orgId, leadId, zonedDateKey(new Date(), tz))).catch(() => null);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as PrepBlock;
    } catch {
      return null;
    }
  }

  /** Lead ids prepared for the member today (edition line "I prepared N calls"). */
  async preparedToday(orgId: string, userId: string, day: string): Promise<string[]> {
    const raw = await this.redis.get(nightlyPrepKey(orgId, userId, day)).catch(() => null);
    if (!raw) return [];
    try {
      const v = JSON.parse(raw) as { leadIds?: string[] };
      return Array.isArray(v.leadIds) ? v.leadIds.map(String) : [];
    } catch {
      return [];
    }
  }

  /** Today's first calls: Top 3 (shared scorer) → boss leads → overdue / today tasks → follow-ups due today. */
  private async leadsFor(viewer: WorkdayViewer, day: string): Promise<string[]> {
    const org = viewer.organizationId;
    const tz = await loadOrgTimezone(this.db, org);
    const [line, directives, tasks, followups] = await Promise.all([
      this.todayLine?.todayLine(viewer).catch(() => null) ?? Promise.resolve(null),
      this.directives.forMember(org, viewer.userId, viewer.role).catch(() => []),
      this.context.openTasks(org, viewer.userId, 60).catch(() => []),
      this.followupLeadsToday(org, viewer.userId, day, tz).catch(() => [] as string[]),
    ]);
    const taskLeads = tasks
      .filter((t) => t.leadId && (t.overdue || (t.dueAt && zonedDateKey(new Date(t.dueAt), tz) === day)))
      .map((t) => t.leadId as string);
    const all = [
      ...(line?.items || []).map((i) => i.leadId),
      ...directives.filter((d) => !d.done).flatMap((d) => d.leadIds),
      ...taskLeads,
      ...followups,
    ];
    const cards = await this.context.leadCards(org, [...new Set(all)].slice(0, 60));
    const phone = new Map(cards.map((c) => [c.id, !!c.phone]));
    return pickPrepLeads(
      {
        top: (line?.items || []).map((i) => i.leadId),
        directive: directives.filter((d) => !d.done).flatMap((d) => d.leadIds),
        tasks: taskLeads,
        followups,
      },
      (id) => phone.get(id) === true,
      NIGHTLY_PREP_MAX,
    );
  }

  private async followupLeadsToday(orgId: string, userId: string, day: string, tz: string): Promise<string[]> {
    const start = zonedKeyStart(day, tz).toISOString();
    const end = zonedKeyStart(addDaysToKey(day, 1), tz).toISOString();
    const rows = (await this.db.execute(sql`
      SELECT f.lead_id FROM lead_followups f
      JOIN leads l ON l.id = f.lead_id AND l.deleted_at IS NULL
      WHERE f.organization_id = ${orgId} AND f.status = 'scheduled'
        AND f.due_at >= ${start}::timestamptz AND f.due_at < ${end}::timestamptz
        AND (f.assigned_to_id = ${userId} OR (f.assigned_to_id IS NULL AND l.assigned_user_id = ${userId}))
      ORDER BY f.due_at ASC LIMIT 20
    `)) as unknown as Array<{ lead_id: string }>;
    return rows.map((r) => String(r.lead_id));
  }

  /** One batched JSON call for the preps worth it; over budget / model error → rule prep only. */
  private async talkingPoints(viewer: WorkdayViewer, preps: PrepBlock[], lang: Parameters<typeof buildTalkingPointsPrompt>[1]) {
    const worth = preps.filter(needsTalkingPoints);
    if (!worth.length) return new Map<string, string[]>();
    if (this.budget) {
      const allowed = await this.budget
        .assertAllowed(viewer.organizationId, viewer.userId, 'staff_assistant_prep')
        .then(() => true)
        .catch(() => false);
      if (!allowed) return new Map<string, string[]>();
    }
    const keyed = worth.map((prep, i) => ({ key: String(i + 1), prep }));
    const { system, user } = buildTalkingPointsPrompt(keyed, lang);
    const res = await this.aiCore.generateForService(viewer.organizationId, 'staff_assistant_prep', user, system, {
      forceJson: true,
      userId: viewer.userId,
      timeoutMs: 30_000,
    });
    const parsed = parseTalkingPoints(res.text);
    const out = new Map<string, string[]>();
    for (const { key, prep } of keyed) {
      const pts = parsed.get(key);
      if (pts?.length) out.set(prep.lead.id, pts);
    }
    return out;
  }

  /** Raw member app keys WS-E needs (coaching, skip prep) — parseAppSettings drops keys it does not know yet. */
  async memberFlags(orgId: string) {
    const rows = (await this.db.execute(sql`
      SELECT user_id, settings->'app' AS app FROM organization_memberships
      WHERE organization_id = ${orgId} AND blocked_at IS NULL
    `)) as unknown as Array<{ user_id: string; app: unknown }>;
    return new Map(rows.map((r) => [String(r.user_id), memberWorkdayFlags(r.app)]));
  }
}
