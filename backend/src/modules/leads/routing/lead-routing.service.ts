import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  LEAD_ROUTING_TRIGGERS,
  leadRoutingRules,
  type LeadRoutingAssign,
  type LeadRoutingFilter,
  type LeadRoutingSchedule,
  type LeadRoutingTrigger,
} from '../../../core/database/schema/lead_routing.js';
import {
  conversations,
} from '../../../core/database/schema/conversations.js';
import {
  leadActivities,
  leads,
  leadStages,
  leadStates,
} from '../../../core/database/schema/leads.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { users } from '../../../core/database/schema/users.js';
import { OnEvent } from '@nestjs/event-emitter';
import {
  META_AD_LEAD_HOT_EVENT,
  type MetaAdLeadHotEvent,
} from '../../../shared/events/meta-ad-ai.event.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { writeSyncedAssignees } from '../../../shared/utils/assignee-sync.util.js';
import {
  loadOrgTimezone,
  zonedParts,
} from '../../../shared/utils/org-timezone.util.js';
import { LeadsService } from '../leads.service.js';
import { EscalationTaskService } from '../../tasks/escalation-task.service.js';
import type { LeadQueryDto } from '../dto/lead-query.dto.js';

/** Lead filter params a rule may use (same as GET /leads). Paging/sorting/search are ignored. */
const FILTER_KEYS = [
  'instanceId',
  'phoneCountryCode',
  'leadType',
  'segmentId',
  'excludeSegmentId',
  'stageId',
  'priority',
  'tag',
  'productId',
  'engagementStatusId',
  'intentId',
  'hasBudget',
  'metaAdId',
  'metaCampaignId',
  'metaMatched',
  'adIntent',
  'filters',
] as const;

/**
 * True when a rule's "when" filter looks at the lead's stage (a stage filter, or a Smart Filter
 * condition on the stage). Only such rules re-run on stage_changed: a rule like "new lead on
 * Iliyas's number → Iliyas" matched before the stage moved too, so re-running it on every call
 * outcome took the lead back from the person working it (Stone eXpert, 2026-11-25).
 */
export function ruleWatchesStage(whenFilter: Record<string, unknown> | null | undefined): boolean {
  const f = whenFilter || {};
  const stage = f.stageId;
  if (Array.isArray(stage) ? stage.length > 0 : typeof stage === 'string' && stage.trim() !== '') return true;
  const smart = f.filters;
  if (smart == null || smart === '') return false;
  const text = typeof smart === 'string' ? smart : JSON.stringify(smart);
  return /stage/i.test(text);
}

export type LeadRoutingRuleInput = {
  name?: string;
  enabled?: boolean;
  triggers?: string[];
  whenFilter?: Record<string, unknown>;
  unlessFilter?: Record<string, unknown>;
  schedule?: LeadRoutingSchedule;
  assign?: { userIds?: string[]; strategy?: string };
  overrideOwner?: boolean;
};

type Rule = typeof leadRoutingRules.$inferSelect;

export type RoutingDecision = {
  rule: Rule;
  userId: string;
  /** Current owner already satisfies the rule — nothing to change. */
  unchanged: boolean;
};

@Injectable()
export class LeadRoutingService {
  private readonly logger = new Logger(LeadRoutingService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly leadsService: LeadsService,
    private readonly realtimeGateway: RealtimeGateway,
    @Optional()
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly escalationTasks?: EscalationTaskService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  // ───────────────────────── CRUD ─────────────────────────

  async list(organizationId: string) {
    const rows = await this.db
      .select()
      .from(leadRoutingRules)
      .where(eq(leadRoutingRules.organizationId, organizationId))
      .orderBy(asc(leadRoutingRules.position), asc(leadRoutingRules.createdAt));
    const names = await this.memberNames(
      organizationId,
      rows.flatMap((r) => r.assign?.userIds ?? []),
    );
    return {
      rules: rows.map((r) => this.present(r, names)),
      howItWorks:
        'Rules run top to bottom; the first enabled rule whose trigger, when-filter, unless-filter and schedule match decides the agent. ' +
        'No match = the normal behaviour (WhatsApp number owner, escalation pool). ' +
        'A lead that already has an owner (incl. the WhatsApp number owner) is moved only if the rule has overrideOwner.',
    };
  }

  async get(organizationId: string, id: string) {
    const row = await this.load(organizationId, id);
    const names = await this.memberNames(organizationId, row.assign?.userIds ?? []);
    return this.present(row, names);
  }

  async create(
    organizationId: string,
    userId: string | null,
    input: LeadRoutingRuleInput,
  ) {
    const clean = await this.validate(organizationId, input, true);
    const [{ max }] = await this.db
      .select({ max: sql<number>`COALESCE(MAX(${leadRoutingRules.position}), -1)::int` })
      .from(leadRoutingRules)
      .where(eq(leadRoutingRules.organizationId, organizationId));
    const [row] = await this.db
      .insert(leadRoutingRules)
      .values({
        organizationId,
        name: clean.name!,
        enabled: clean.enabled ?? true,
        position: Number(max) + 1,
        triggers: clean.triggers!,
        whenFilter: clean.whenFilter ?? {},
        unlessFilter: clean.unlessFilter ?? {},
        schedule: clean.schedule ?? {},
        assign: clean.assign!,
        overrideOwner: clean.overrideOwner ?? false,
        createdById: userId,
      })
      .returning();
    return this.get(organizationId, row.id);
  }

  async update(organizationId: string, id: string, input: LeadRoutingRuleInput) {
    const existing = await this.load(organizationId, id);
    if (input.assign) {
      // Changing only the strategy (or only the agents) keeps the other half.
      input = {
        ...input,
        assign: {
          userIds: input.assign.userIds?.length ? input.assign.userIds : existing.assign.userIds,
          strategy: input.assign.strategy ?? existing.assign.strategy,
        },
      };
    }
    const clean = await this.validate(organizationId, input, false);
    await this.db
      .update(leadRoutingRules)
      .set({ ...clean, updatedAt: new Date() })
      .where(
        and(
          eq(leadRoutingRules.id, id),
          eq(leadRoutingRules.organizationId, organizationId),
        ),
      );
    return this.get(organizationId, id);
  }

  async remove(organizationId: string, id: string) {
    await this.load(organizationId, id);
    await this.db
      .delete(leadRoutingRules)
      .where(
        and(
          eq(leadRoutingRules.id, id),
          eq(leadRoutingRules.organizationId, organizationId),
        ),
      );
    return { ok: true };
  }

  /** Set the order: ids first → position 0. Rules not listed keep their relative order after them. */
  async reorder(organizationId: string, ids: string[]) {
    const rows = await this.db
      .select({ id: leadRoutingRules.id })
      .from(leadRoutingRules)
      .where(eq(leadRoutingRules.organizationId, organizationId))
      .orderBy(asc(leadRoutingRules.position), asc(leadRoutingRules.createdAt));
    const known = new Set(rows.map((r) => r.id));
    const ordered = [
      ...ids.filter((id) => known.has(id)),
      ...rows.map((r) => r.id).filter((id) => !ids.includes(id)),
    ];
    await this.db.transaction(async (tx) => {
      for (const [position, id] of ordered.entries()) {
        await tx
          .update(leadRoutingRules)
          .set({ position, updatedAt: new Date() })
          .where(eq(leadRoutingRules.id, id));
      }
    });
    return this.list(organizationId);
  }

  // ───────────────────── preview / explain ─────────────────────

  /** How many leads a when/unless pair matches right now (open leads, and created in the last 7 days). */
  async preview(
    organizationId: string,
    input: { whenFilter?: Record<string, unknown>; unlessFilter?: Record<string, unknown> },
  ) {
    const when = this.sanitizeFilter(input.whenFilter);
    const unless = this.sanitizeFilter(input.unlessFilter);
    const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000);
    const [open, lastWeek, sample] = await Promise.all([
      this.countMatching(organizationId, when, unless, [eq(leads.isOpen, true)]),
      this.countMatching(organizationId, when, unless, [gte(leads.createdAt, weekAgo)]),
      this.matchingSample(organizationId, when, unless),
    ]);
    return {
      openLeadsMatching: open,
      leadsCreatedLast7DaysMatching: lastWeek,
      sample,
    };
  }

  /** Why a lead would (not) be routed by each rule for a trigger. */
  async explain(organizationId: string, leadId: string, trigger: LeadRoutingTrigger) {
    const lead = await this.loadLead(organizationId, leadId);
    if (!lead) throw new NotFoundException('Lead not found');
    const rules = await this.enabledRules(organizationId, null);
    const now = new Date();
    const timeZone = await loadOrgTimezone(this.db, organizationId);
    const steps: Array<Record<string, unknown>> = [];
    let decision: Record<string, unknown> | null = null;
    for (const rule of rules) {
      const triggerOk = rule.triggers.includes(trigger);
      const scheduleOk = this.inSchedule(rule.schedule, now, timeZone);
      const whenOk = triggerOk && scheduleOk
        ? await this.leadMatches(organizationId, leadId, rule.whenFilter)
        : null;
      const unlessHit =
        whenOk && Object.keys(rule.unlessFilter || {}).length
          ? await this.leadMatches(organizationId, leadId, rule.unlessFilter)
          : false;
      const matched = !!(triggerOk && scheduleOk && whenOk && !unlessHit);
      steps.push({
        rule: rule.name,
        ruleId: rule.id,
        trigger: triggerOk ? 'ok' : `not for ${trigger}`,
        schedule: scheduleOk ? 'ok' : 'outside its days/hours',
        when: whenOk == null ? 'not checked' : whenOk ? 'matches' : 'does not match',
        unless: unlessHit ? 'excluded by unless-filter' : 'ok',
        matched,
      });
      if (matched && !decision) {
        const owned = !!lead.assignedUserId;
        if (owned && rule.assign.userIds.includes(lead.assignedUserId!)) {
          decision = { rule: rule.name, result: 'keeps current owner (already one of this rule’s agents)' };
        } else if (owned && !rule.overrideOwner) {
          decision = { rule: rule.name, result: 'keeps current owner (rule does not override owners)' };
        } else {
          const pick = await this.pickAssignee(organizationId, rule, false);
          decision = { rule: rule.name, result: pick ? `assign to ${pick.name}` : 'no active agent in this rule' };
        }
        break;
      }
    }
    return {
      lead: { id: lead.id, name: lead.name, currentOwnerId: lead.assignedUserId },
      trigger,
      decision: decision ?? { result: 'no rule matches — normal behaviour applies' },
      rules: steps,
    };
  }

  /**
   * Audit R8 fallback: the agent the first matching enabled rule (any trigger, inside its schedule)
   * would give this lead to. Read-only: the rule's round-robin cursor does not move.
   */
  async ruleAgentFor(organizationId: string, leadId: string): Promise<string | null> {
    const rules = await this.enabledRules(organizationId, null);
    if (!rules.length) return null;
    const timeZone = await loadOrgTimezone(this.db, organizationId);
    const now = new Date();
    for (const rule of rules) {
      if (!this.inSchedule(rule.schedule, now, timeZone)) continue;
      if (!(await this.leadMatches(organizationId, leadId, rule.whenFilter))) continue;
      if (
        Object.keys(rule.unlessFilter || {}).length &&
        (await this.leadMatches(organizationId, leadId, rule.unlessFilter))
      )
        continue;
      const pick = await this.pickAssignee(organizationId, rule, false);
      return pick?.id ?? null;
    }
    return null;
  }

  /** Recent assignments made by a rule (from lead activities). */
  async hits(organizationId: string, ruleId: string, limit = 20) {
    await this.load(organizationId, ruleId);
    const rows = await this.db
      .select({
        leadId: leadActivities.leadId,
        leadName: leads.name,
        description: leadActivities.description,
        metadata: leadActivities.metadata,
        at: leadActivities.createdAt,
      })
      .from(leadActivities)
      .leftJoin(leads, eq(leads.id, leadActivities.leadId))
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          sql`${leadActivities.metadata}->>'routingRuleId' = ${ruleId}`,
        ),
      )
      .orderBy(desc(leadActivities.createdAt))
      .limit(Math.min(Math.max(limit, 1), 100));
    return { hits: rows };
  }

  // ───────────────────────── routing ─────────────────────────

  /**
   * New lead: route it if a rule matches. Never throws (lead creation must not fail on routing).
   */
  async onLeadCreated(organizationId: string, leadId: string): Promise<string | null> {
    try {
      const lead = await this.loadLead(organizationId, leadId);
      if (!lead) return null;
      const decision = await this.decide(organizationId, lead, 'lead_created');
      if (!decision || decision.unchanged) return null;
      await this.apply(organizationId, lead, decision, 'lead_created');
      return decision.userId;
    } catch (err) {
      this.logger.warn(`Routing new lead ${leadId} failed: ${(err as Error)?.message || err}`);
      return null;
    }
  }

  /**
   * Escalation start: returns the agent chosen by a rule (and applies it), or null to
   * fall back to the normal escalation behaviour.
   */
  async onEscalated(organizationId: string, leadId: string): Promise<string | null> {
    try {
      const lead = await this.loadLead(organizationId, leadId);
      if (!lead) return null;
      const decision = await this.decide(organizationId, lead, 'escalated');
      if (!decision) return null;
      if (!decision.unchanged) await this.apply(organizationId, lead, decision, 'escalated');
      return decision.userId;
    } catch (err) {
      this.logger.warn(`Routing escalation ${leadId} failed: ${(err as Error)?.message || err}`);
      return null;
    }
  }

  /**
   * A person moved the lead to another stage (lead edit, pipeline drag, mobile app).
   * Re-checks the stage_changed rules against the lead's NEW stage. Never throws.
   */
  async onStageChanged(organizationId: string, leadId: string): Promise<string | null> {
    try {
      const lead = await this.loadLead(organizationId, leadId);
      if (!lead) return null;
      // Won / Lost / Future leads are done with sales — every caller relies on this.
      if (lead.stageKind === 'won' || lead.stageKind === 'lost' || lead.stageKind === 'future') {
        return null;
      }
      const decision = await this.decide(organizationId, lead, 'stage_changed');
      if (!decision || decision.unchanged) return null;
      await this.apply(organizationId, lead, decision, 'stage_changed');
      // The lead was moved off someone's desk mid-deal: tell the new owner.
      await this.escalationTasks?.notifyLeadAssigned({
        organizationId,
        userId: decision.userId,
        leadId: lead.id,
        leadName: lead.name || 'Lead',
        conversationId: lead.conversationId,
        content: `"${lead.name || 'Lead'}" moved to you by rule “${decision.rule.name}” after its stage changed.`,
      });
      return decision.userId;
    } catch (err) {
      this.logger.warn(`Routing stage change ${leadId} failed: ${(err as Error)?.message || err}`);
      return null;
    }
  }

  /**
   * A Meta ad lead's score became hot: the `ad_hot_lead` rules pick the closer. Rules without
   * "override owner" only fill an empty owner, as everywhere else. Never throws.
   */
  @OnEvent(META_AD_LEAD_HOT_EVENT, { async: true })
  async onAdHotLead(e: MetaAdLeadHotEvent): Promise<string | null> {
    if (!e?.organizationId || !e.leadId) return null;
    try {
      const lead = await this.loadLead(e.organizationId, e.leadId);
      if (!lead) return null;
      if (lead.stageKind === 'won' || lead.stageKind === 'lost' || lead.stageKind === 'future') {
        return null;
      }
      const decision = await this.decide(e.organizationId, lead, 'ad_hot_lead');
      if (!decision || decision.unchanged) return null;
      await this.apply(e.organizationId, lead, decision, 'ad_hot_lead');
      const why = (e.reasons || []).slice(0, 3).join(', ');
      await this.escalationTasks?.notifyLeadAssigned({
        organizationId: e.organizationId,
        userId: decision.userId,
        leadId: lead.id,
        leadName: lead.name || 'Lead',
        conversationId: lead.conversationId,
        content: `Hot ad lead "${lead.name || 'Lead'}" (score ${e.score}${why ? `: ${why}` : ''}) moved to you by rule “${decision.rule.name}”.`,
      });
      return decision.userId;
    } catch (err) {
      this.logger.warn(`Routing hot ad lead ${e.leadId} failed: ${(err as Error)?.message || err}`);
      return null;
    }
  }

  private async decide(
    organizationId: string,
    lead: { id: string; assignedUserId: string | null },
    trigger: LeadRoutingTrigger,
  ): Promise<RoutingDecision | null> {
    const rules = await this.enabledRules(organizationId, trigger);
    if (!rules.length) return null;
    const timeZone = await loadOrgTimezone(this.db, organizationId);
    const now = new Date();
    for (const rule of rules) {
      if (trigger === 'stage_changed' && !ruleWatchesStage(rule.whenFilter)) continue;
      if (!this.inSchedule(rule.schedule, now, timeZone)) continue;
      if (!(await this.leadMatches(organizationId, lead.id, rule.whenFilter))) continue;
      if (
        Object.keys(rule.unlessFilter || {}).length &&
        (await this.leadMatches(organizationId, lead.id, rule.unlessFilter))
      ) {
        continue;
      }
      // First matching rule decides.
      const owner = lead.assignedUserId;
      if (owner && rule.assign.userIds.includes(owner)) {
        return { rule, userId: owner, unchanged: true };
      }
      if (owner && !rule.overrideOwner) return null;
      const pick = await this.pickAssignee(organizationId, rule, true);
      if (!pick) return null;
      return { rule, userId: pick.id, unchanged: pick.id === owner };
    }
    return null;
  }

  private async apply(
    organizationId: string,
    lead: { id: string; name: string | null; conversationId: string | null; assignedUserId: string | null },
    decision: RoutingDecision,
    trigger: LeadRoutingTrigger,
  ) {
    const { rule, userId } = decision;
    const [agent] = await this.db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    await this.db.transaction(async (tx) => {
      await writeSyncedAssignees(tx, {
        leadId: lead.id,
        conversationId: lead.conversationId,
        assignee: userId,
        syncOpenTasks: true,
      });
      if (lead.conversationId) {
        // The WhatsApp number owner must not take the chat back on the next message.
        await tx
          .update(conversations)
          .set({ routingRuleId: rule.id })
          .where(eq(conversations.id, lead.conversationId));
      }
      await tx.insert(leadActivities).values({
        organizationId,
        leadId: lead.id,
        type: 'assignment',
        description: `Assigned to ${agent?.name || 'agent'} by routing rule “${rule.name}”`,
        metadata: {
          source: 'routing_rule',
          routingRuleId: rule.id,
          routingRuleName: rule.name,
          trigger,
          assignedUserId: userId,
          previousAssignedUserId: lead.assignedUserId,
        },
      });
      await tx
        .update(leadRoutingRules)
        .set({
          hitCount: sql`${leadRoutingRules.hitCount} + 1`,
          lastHitAt: new Date(),
          lastAssignedUserId: userId,
        })
        .where(eq(leadRoutingRules.id, rule.id));
    });
    this.realtimeGateway.emitToOrganization(organizationId, 'lead:lead:assigned', {
      id: lead.id,
      assignedUserId: userId,
      routingRuleId: rule.id,
    });
    this.realtimeGateway.emitToOrganization(organizationId, 'task:updated', {
      timestamp: new Date().toISOString(),
    });
  }

  // ───────────────────────── helpers ─────────────────────────

  private async enabledRules(organizationId: string, trigger: LeadRoutingTrigger | null) {
    const rows = await this.db
      .select()
      .from(leadRoutingRules)
      .where(
        and(
          eq(leadRoutingRules.organizationId, organizationId),
          eq(leadRoutingRules.enabled, true),
        ),
      )
      .orderBy(asc(leadRoutingRules.position), asc(leadRoutingRules.createdAt));
    return trigger ? rows.filter((r) => r.triggers.includes(trigger)) : rows;
  }

  private async loadLead(organizationId: string, leadId: string) {
    const [lead] = await this.db
      .select({
        id: leads.id,
        name: leads.name,
        conversationId: leads.conversationId,
        assignedUserId: leads.assignedUserId,
        stageKind: leadStages.kind,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
      .where(
        and(
          eq(leads.id, leadId),
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);
    return lead ?? null;
  }

  private async load(organizationId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(leadRoutingRules)
      .where(
        and(
          eq(leadRoutingRules.id, id),
          eq(leadRoutingRules.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Routing rule not found');
    return row;
  }

  /** Does this one lead match a lead filter? (Empty filter = every lead.) */
  private async leadMatches(
    organizationId: string,
    leadId: string,
    filter: LeadRoutingFilter,
  ): Promise<boolean> {
    const { conditions } = await this.leadsService.collectLeadListConditions(
      organizationId,
      { ...(filter || {}) } as LeadQueryDto,
      { extraLeadId: leadId },
    );
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .leftJoin(conversations, eq(leads.conversationId, conversations.id))
      .where(and(...conditions));
    return Number(row?.n || 0) > 0;
  }

  private async matchingWhere(
    organizationId: string,
    when: LeadRoutingFilter,
    unless: LeadRoutingFilter,
    extra: any[],
  ) {
    const { conditions } = await this.leadsService.collectLeadListConditions(
      organizationId,
      { ...when } as LeadQueryDto,
    );
    const parts = [...conditions, ...extra];
    if (Object.keys(unless).length) {
      const { conditions: unlessConds } =
        await this.leadsService.collectLeadListConditions(
          organizationId,
          { ...unless } as LeadQueryDto,
        );
      const excluded = this.db
        .select({ id: leads.id })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .leftJoin(conversations, eq(leads.conversationId, conversations.id))
        .where(and(...unlessConds));
      parts.push(sql`${leads.id} NOT IN (${excluded})`);
    }
    return and(...parts);
  }

  private async countMatching(
    organizationId: string,
    when: LeadRoutingFilter,
    unless: LeadRoutingFilter,
    extra: any[],
  ) {
    const where = await this.matchingWhere(organizationId, when, unless, extra);
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .leftJoin(conversations, eq(leads.conversationId, conversations.id))
      .where(where);
    return Number(row?.n || 0);
  }

  private async matchingSample(
    organizationId: string,
    when: LeadRoutingFilter,
    unless: LeadRoutingFilter,
  ) {
    const where = await this.matchingWhere(organizationId, when, unless, [
      eq(leads.isOpen, true),
    ]);
    return this.db
      .select({ id: leads.id, name: leads.name, phone: leads.phone, source: leads.source })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .leftJoin(conversations, eq(leads.conversationId, conversations.id))
      .where(where)
      .orderBy(desc(leads.createdAt))
      .limit(5);
  }

  private inSchedule(schedule: LeadRoutingSchedule | null, now: Date, timeZone: string) {
    if (!schedule) return true;
    const p = zonedParts(now, timeZone);
    if (schedule.days?.length && !schedule.days.includes(p.weekday)) return false;
    if (schedule.from && schedule.to) {
      const toMin = (hhmm: string) => {
        const [h, m] = hhmm.split(':').map(Number);
        return h * 60 + (m || 0);
      };
      const cur = p.hour * 60 + p.minute;
      const from = toMin(schedule.from);
      const to = toMin(schedule.to);
      const inside = from <= to ? cur >= from && cur < to : cur >= from || cur < to;
      if (!inside) return false;
    }
    return true;
  }

  /** Next agent from the rule's list who is still in the org. */
  private async pickAssignee(
    organizationId: string,
    rule: Rule,
    _forReal: boolean,
  ): Promise<{ id: string; name: string } | null> {
    const ids = rule.assign?.userIds ?? [];
    if (!ids.length) return null;
    const members = await this.db
      .select({ id: users.id, name: users.name })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          inArray(organizationMemberships.userId, ids),
          // A blocked member gets no new leads; the rule skips them.
          isNull(organizationMemberships.blockedAt),
        ),
      );
    const byId = new Map(members.map((m) => [m.id, m]));
    const active = ids.filter((id) => byId.has(id));
    if (!active.length) return null;
    if (active.length === 1) return byId.get(active[0])!;

    if (rule.assign.strategy === 'least_loaded') {
      const loads = await this.db
        .select({
          userId: leads.assignedUserId,
          n: sql<number>`count(*)::int`,
        })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, organizationId),
            isNull(leads.deletedAt),
            eq(leads.isOpen, true),
            inArray(leads.assignedUserId, active),
          ),
        )
        .groupBy(leads.assignedUserId);
      const load = new Map(loads.map((l) => [l.userId, Number(l.n)]));
      const best = [...active].sort(
        (a, b) => (load.get(a) ?? 0) - (load.get(b) ?? 0),
      )[0];
      return byId.get(best)!;
    }
    // Round-robin in the rule's own order.
    const lastIdx = rule.lastAssignedUserId
      ? active.indexOf(rule.lastAssignedUserId)
      : -1;
    return byId.get(active[(lastIdx + 1) % active.length])!;
  }

  private sanitizeFilter(raw: unknown): LeadRoutingFilter {
    if (!raw || typeof raw !== 'object') return {};
    const out: LeadRoutingFilter = {};
    for (const key of FILTER_KEYS) {
      const value = (raw as Record<string, unknown>)[key];
      if (value == null || value === '') continue;
      if (key === 'filters') {
        const json = typeof value === 'string' ? value : JSON.stringify(value);
        try {
          const parsed = JSON.parse(json);
          if (!parsed || !Array.isArray(parsed.filters)) throw new Error('shape');
        } catch {
          throw new BadRequestException(
            'filters must be the AI Smart Filter spec: {"filters":[{field,source,op,value}],"logic":"AND"|"OR"}',
          );
        }
        out.filters = json;
        continue;
      }
      const str = Array.isArray(value) ? value.join(',') : String(value);
      if (str.trim() && str.trim().toLowerCase() !== 'all') out[key] = str.trim();
    }
    const unknown = Object.keys(raw as object).filter(
      (k) => !(FILTER_KEYS as readonly string[]).includes(k),
    );
    if (unknown.length) {
      throw new BadRequestException(
        `Unknown filter keys: ${unknown.join(', ')}. Allowed: ${FILTER_KEYS.join(', ')}`,
      );
    }
    return out;
  }

  private async validate(
    organizationId: string,
    input: LeadRoutingRuleInput,
    creating: boolean,
  ) {
    const out: Partial<typeof leadRoutingRules.$inferInsert> = {};
    if (input.name !== undefined || creating) {
      const name = String(input.name ?? '').trim();
      if (!name) throw new BadRequestException('name is required');
      out.name = name.slice(0, 200);
    }
    if (input.enabled !== undefined) out.enabled = !!input.enabled;
    if (input.triggers !== undefined || creating) {
      const triggers = [...new Set((input.triggers ?? ['lead_created']).map(String))];
      const bad = triggers.filter(
        (t) => !(LEAD_ROUTING_TRIGGERS as readonly string[]).includes(t),
      );
      if (!triggers.length || bad.length) {
        throw new BadRequestException(
          `triggers must be from: ${LEAD_ROUTING_TRIGGERS.join(', ')}`,
        );
      }
      out.triggers = triggers as LeadRoutingTrigger[];
    }
    if (input.whenFilter !== undefined) out.whenFilter = this.sanitizeFilter(input.whenFilter);
    if (input.unlessFilter !== undefined) out.unlessFilter = this.sanitizeFilter(input.unlessFilter);
    if (input.schedule !== undefined) {
      const s = input.schedule || {};
      const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
      if ((s.from && !hhmm.test(s.from)) || (s.to && !hhmm.test(s.to)) || (!!s.from !== !!s.to)) {
        throw new BadRequestException('schedule.from and schedule.to must both be HH:mm (24h)');
      }
      const days = (s.days ?? []).map(Number).filter((d) => d >= 0 && d <= 6);
      out.schedule = { ...(days.length ? { days } : {}), ...(s.from ? { from: s.from, to: s.to } : {}) };
    }
    if (input.assign !== undefined || creating) {
      const userIds = [...new Set((input.assign?.userIds ?? []).map(String))];
      if (!userIds.length) throw new BadRequestException('assign.userIds needs at least one agent');
      const members = await this.db
        .select({ id: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            inArray(organizationMemberships.userId, userIds),
          ),
        );
      const found = new Set(members.map((m) => m.id));
      const missing = userIds.filter((id) => !found.has(id));
      if (missing.length) {
        throw new BadRequestException(`Not members of this organization: ${missing.join(', ')}`);
      }
      const strategy = input.assign?.strategy === 'least_loaded' ? 'least_loaded' : 'round_robin';
      out.assign = { userIds, strategy } satisfies LeadRoutingAssign;
    }
    if (input.overrideOwner !== undefined) out.overrideOwner = !!input.overrideOwner;
    else if (creating) {
      // Escalation / stage-change rules move owned leads by default (that is their point);
      // new-lead rules don't.
      out.overrideOwner = (out.triggers ?? []).some((t) => t === 'escalated' || t === 'stage_changed' || t === 'ad_hot_lead');
    }
    return out;
  }

  private async memberNames(organizationId: string, ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const rows = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .innerJoin(
        organizationMemberships,
        and(
          eq(organizationMemberships.userId, users.id),
          eq(organizationMemberships.organizationId, organizationId),
        ),
      )
      .where(inArray(users.id, [...new Set(ids)]));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private present(row: Rule, names: Map<string, string>) {
    return {
      id: row.id,
      name: row.name,
      enabled: row.enabled,
      position: row.position,
      triggers: row.triggers,
      whenFilter: row.whenFilter,
      unlessFilter: row.unlessFilter,
      schedule: row.schedule,
      assign: {
        ...row.assign,
        agents: (row.assign?.userIds ?? []).map((id) => ({
          id,
          name: names.get(id) ?? '(removed member)',
        })),
      },
      overrideOwner: row.overrideOwner,
      hitCount: row.hitCount,
      lastHitAt: row.lastHitAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
