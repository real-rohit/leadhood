import {
  buildLeadProfile,
  profileAsFacts,
  profileValueForRole,
  type ProfileEntry,
} from './utils/lead-profile.util.js';
import { BUYING_SIGNAL_WARM } from '../ai/services/buying-signals/buying-signals.util.js';
import { Injectable, Logger, Inject, Optional, forwardRef } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  leadActivities,
  leadStages,
  leads,
  leadStates,
  stageProgressionRules,
  type StageProgressionRuleConfig,
} from '../../core/database/schema/leads.js';
import {
  buildDefaultProgressionRules,
  type SeedProgressionRule,
  type StageProgressionTrigger,
} from './utils/stage-progression-seed.util.js';
import {
  checkStageExitCriteria,
  type ExitCriterion,
} from './gates/propose-stage-change.gate.js';
import { checkMustReadBeforeWrite } from './gates/must-read-before-write.gate.js';
import { conversationEvents } from '../../core/database/schema/orchestration_events.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { LeadFieldsService } from './lead-fields/lead-fields.service.js';
import { isLeadSignalKey } from './utils/lead-fields.util.js';
import { UNDO_ACTIVITY_TYPE } from './utils/stage-undo.util.js';
import { isSellMode } from '../ai/services/orchestration-v2/customer-type-mode.util.js';
import {
  customerTypeModeForLeadRow,
  type LeadSegmentRow,
} from '../ai/services/segment-playbooks/customer-type-mode.query.js';

export type ProgressionSignal = {
  trigger: StageProgressionTrigger;
  confidence?: number;
  intent?: string;
  nurtureIntentSlug?: string;
  outcome?: 'won' | 'lost' | 'future';
  messageText?: string;
};

const HUMAN_SHIELD_MS = 2 * 60 * 60 * 1000;

/** A rule's move blocked by exit criteria, remembered on lead_states.runtime_context (§10bb). */
export type PendingStageMove = {
  toStageSlug: string | null;
  fromStageSlug: string | null;
  trigger: string;
  ruleId: string | null;
  /** Labels of the exit criteria that were missing. */
  missing: string[];
  at: string;
};

/** A remembered blocked move is dropped after this long. */
export const PENDING_MOVE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

type ReevalStage = {
  id: string;
  slug: string | null;
  order: number;
  kind: string;
  name: string;
  exitCriteria: ExitCriterion[];
  handoffToHuman: boolean;
  autoAdvanceToStageId: string | null;
};

export type StageReevaluation =
  | { action: 'none'; clearPending: boolean }
  | {
      action: 'retry';
      target: ReevalStage;
      pending: PendingStageMove;
      clearPending: false;
    }
  | { action: 'advance'; target: ReevalStage; clearPending: boolean };

/**
 * Pure decision for `reevaluateAfterLeadInfoChanged` (§10bb). A remembered blocked move out of the
 * current stage is retried while valid (same stage, forward, target exists, < 14 days); otherwise
 * it is cleared. With no valid pending move, an auto-advance target is used once every exit criterion
 * of the current stage is met. Gate for the retry itself runs in applyMove.
 */
export function decideStageReevaluation(input: {
  current: ReevalStage;
  stages: ReevalStage[];
  pending: PendingStageMove | null;
  facts: Record<string, unknown>;
  now: number;
}): StageReevaluation {
  const { current, stages, pending } = input;
  let clearPending = false;
  if (pending) {
    const target = stages.find((st) => st.slug === pending.toStageSlug);
    const valid =
      Date.parse(pending.at) + PENDING_MOVE_TTL_MS > input.now &&
      pending.fromStageSlug === current.slug &&
      !!target &&
      target.order > current.order;
    if (valid)
      return { action: 'retry', target: target!, pending, clearPending: false };
    clearPending = true;
  }
  const target = current.autoAdvanceToStageId
    ? stages.find((st) => st.id === current.autoAdvanceToStageId)
    : undefined;
  if (
    target &&
    target.id !== current.id &&
    current.exitCriteria?.length &&
    checkStageExitCriteria(current.exitCriteria, input.facts).allowed
  ) {
    return { action: 'advance', target, clearPending };
  }
  return { action: 'none', clearPending };
}

/** Lazy resolve to avoid circular import with LeadsService. */
type LeadsUpdater = {
  update: (
    organizationId: string,
    performedById: string | null,
    id: string,
    dto: { stageId: string },
    scope?: unknown,
    options?: {
      stageChangeMetadata?: Record<string, unknown>;
      stageChangeDescription?: string;
    },
  ) => Promise<unknown>;
};

@Injectable()
export class StageProgressionService {
  private readonly logger = new Logger(StageProgressionService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly moduleRef: ModuleRef,
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly escalationTasks: EscalationTaskService,
    @Optional() private readonly leadFields?: LeadFieldsService,
  ) {}

  /** False when the lead's customer type runs in collect / ignore mode. No query for untyped leads; fails open. */
  private async isSellModeType(
    organizationId: string,
    lead: LeadSegmentRow | null | undefined,
  ): Promise<boolean> {
    if (!lead?.segmentId) return true;
    return isSellMode(
      await customerTypeModeForLeadRow(this.dbService, organizationId, lead),
    );
  }

  /**
   * Facts the exit-criteria gate checks: the merged lead profile in the org's Lead Fields (every
   * alias of a field meets a criterion), plus system signals when a criterion names one.
   */
  private async gateFacts(
    organizationId: string,
    leadId: string,
    stored: {
      facts?: unknown;
      extractedData?: unknown;
      customerData?: unknown;
      record?: { name?: string | null; email?: string | null; phone?: string | null; company?: string | null } | null;
    },
    criteria: Array<{ key: string }>,
  ): Promise<Record<string, unknown>> {
    const index = this.leadFields ? await this.leadFields.index(organizationId) : undefined;
    const facts = profileAsFacts(
      buildLeadProfile({
        facts: stored.facts as Record<string, unknown>,
        extractedData: stored.extractedData as Record<string, unknown>,
        customerData: stored.customerData as Record<string, unknown>,
        record: stored.record,
        index,
      }),
    );
    if (this.leadFields && criteria.some((c) => isLeadSignalKey(c.key))) {
      for (const [k, v] of Object.entries(await this.leadFields.signals(leadId)))
        if (v) facts[k] = true;
    }
    return facts;
  }

  private get db() {
    return this.dbService.db;
  }

  private getLeadsService(): LeadsUpdater {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { LeadsService } = require('./leads.service.js');
    return this.moduleRef.get(LeadsService, { strict: false });
  }

  async evaluate(
    organizationId: string,
    leadId: string,
    signal: ProgressionSignal,
  ): Promise<'moved' | 'skipped' | 'blocked'> {
    const [lead] = await this.db
      .select({
        id: leads.id,
        stageId: leads.stageId,
        isOpen: leads.isOpen,
        name: leads.name,
        conversationId: leads.conversationId,
        assignedUserId: leads.assignedUserId,
        updatedAt: leads.updatedAt,
        segmentId: leads.segmentId,
        segmentClassificationStatus: leads.segmentClassificationStatus,
        nurtureMeta: leads.nurtureMeta,
      })
      .from(leads)
      .where(
        and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)),
      )
      .limit(1);

    if (!lead) {
      this.logger.warn(
        `Stage progression skipped: lead ${leadId} not found in org ${organizationId}`,
      );
      return 'skipped';
    }

    const isFutureOutcome =
      signal.trigger === 'outcome' && signal.outcome === 'future';

    if (!lead.isOpen && !isFutureOutcome) {
      return 'skipped';
    }

    // A lead whose customer type is not in sell mode (vendor / supplier, ignore) never moves through
    // the sales pipeline on its own — see orchestration-v2/customer-type-mode.util.ts.
    if (!(await this.isSellModeType(organizationId, lead))) {
      this.logger.debug(
        `Stage progression skipped for lead ${leadId}: customer type is not in sell mode`,
      );
      return 'skipped';
    }

    let currentStage: {
      id: string;
      slug: string | null;
      order: number;
      kind: 'open' | 'won' | 'lost' | 'future';
      name: string;
      exitCriteria: ExitCriterion[];
    } | null = null;

    if (lead.stageId) {
      const [row] = await this.db
        .select({
          id: leadStages.id,
          slug: leadStages.slug,
          order: leadStages.order,
          kind: leadStages.kind,
          name: leadStages.name,
          exitCriteria: leadStages.exitCriteria,
        })
        .from(leadStages)
        .where(eq(leadStages.id, lead.stageId))
        .limit(1);
      currentStage = row || null;
    }

    if (
      currentStage &&
      (currentStage.kind === 'won' || currentStage.kind === 'lost')
    ) {
      return 'skipped';
    }
    if (currentStage?.kind === 'future' && !isFutureOutcome) {
      return 'skipped';
    }

    if (await this.isHumanShieldActive(organizationId, leadId)) {
      this.logger.debug(
        `Stage progression skipped for lead ${leadId}: human shield`,
      );
      return 'skipped';
    }

    const rules = await this.db
      .select()
      .from(stageProgressionRules)
      .where(
        and(
          eq(stageProgressionRules.organizationId, organizationId),
          eq(stageProgressionRules.enabled, true),
          eq(stageProgressionRules.trigger, signal.trigger),
        ),
      );

    const confidence = signal.confidence ?? 1;
    const matching = rules
      .filter((rule) =>
        this.ruleMatchesSignal(rule, signal, confidence, currentStage?.slug),
      )
      .sort((a, b) => b.priority - a.priority);

    if (matching.length === 0) {
      return 'skipped';
    }

    const chosen = matching[0];
    const [target] = await this.db
      .select({
        id: leadStages.id,
        slug: leadStages.slug,
        order: leadStages.order,
        kind: leadStages.kind,
        name: leadStages.name,
        handoffToHuman: leadStages.handoffToHuman,
      })
      .from(leadStages)
      .where(
        and(
          eq(leadStages.organizationId, organizationId),
          eq(leadStages.slug, chosen.toStageSlug),
        ),
      )
      .limit(1);

    if (!target) {
      this.logger.warn(
        `Stage progression skipped: missing slug "${chosen.toStageSlug}" for org ${organizationId}`,
      );
      return 'skipped';
    }

    return this.applyMove(organizationId, leadId, lead, currentStage, target, {
      trigger: signal.trigger,
      ruleId: chosen.id,
      forwardOnly: chosen.forwardOnly !== false,
      rememberIfBlocked: true,
    });
  }

  /**
   * The actual move (§10bb: shared by rule-driven `evaluate` and criteria-driven
   * `reevaluateAfterLeadInfoChanged`): forward-only check, exit-criteria gate on the merged lead
   * profile, must-read-before-write, the write, and handoff on arrival.
   */
  private async applyMove(
    organizationId: string,
    leadId: string,
    lead: {
      stageId: string | null;
      updatedAt: Date;
      conversationId: string | null;
      assignedUserId: string | null;
      name: string;
    },
    currentStage: {
      id: string;
      slug: string | null;
      order: number;
      name: string;
      exitCriteria: ExitCriterion[];
    } | null,
    target: {
      id: string;
      slug: string | null;
      order: number;
      name: string;
      handoffToHuman: boolean;
    },
    opts: {
      trigger: string;
      ruleId: string | null;
      forwardOnly: boolean;
      rememberIfBlocked: boolean;
    },
  ): Promise<'moved' | 'skipped' | 'blocked'> {
    if (lead.stageId === target.id) {
      return 'skipped';
    }

    const forwardOnly = opts.forwardOnly;
    if (forwardOnly && currentStage && target.order <= currentStage.order) {
      return 'skipped';
    }

    // AI orchestration redesign, Phase 3 (see ai-orchestration-redesign/02-plan.md §3.4): deterministic
    // gate — only actually enforced for genuine forward moves out of a stage with exit criteria set.
    if (forwardOnly && currentStage && currentStage.exitCriteria?.length) {
      // Checked against the merged lead profile (§10ba): new-engine facts + old extracted data +
      // IndiaMART import + lead columns, with aliases — so a lead whose city was collected by the old
      // engine as "location" meets a "customerCity" criterion.
      const [state] = await this.db
        .select({
          facts: leadStates.facts,
          extractedData: leadStates.extractedData,
          customerData: leads.customerData,
          name: leads.name,
          email: leads.email,
          phone: leads.phone,
          company: leads.company,
        })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .where(eq(leads.id, leadId))
        .limit(1);
      const gate = checkStageExitCriteria(
        currentStage.exitCriteria,
        await this.gateFacts(
          organizationId,
          leadId,
          {
            facts: state?.facts,
            extractedData: state?.extractedData,
            customerData: state?.customerData,
            record: state,
          },
          currentStage.exitCriteria,
        ),
      );
      if (!gate.allowed) {
        this.logger.log(
          `Stage progression blocked for lead ${leadId}: ${gate.reason}`,
        );
        this.db
          .insert(conversationEvents)
          .values({
            organizationId,
            leadId,
            eventType: 'gate_decision',
            payload: {
              gate: 'propose_stage_change',
              allowed: false,
              reason: gate.reason,
              fromStageSlug: currentStage.slug,
              toStageSlug: target.slug,
              trigger: opts.trigger,
            },
          })
          .catch((err) =>
            this.logger.warn(`conversation_events gate log failed: ${err}`),
          );
        if (opts.rememberIfBlocked) {
          await this.rememberBlockedMove(leadId, {
            toStageSlug: target.slug,
            fromStageSlug: currentStage.slug,
            trigger: opts.trigger,
            ruleId: opts.ruleId,
            missing: (gate.missingCriteria || []).map((c) => c.label),
            at: new Date().toISOString(),
          });
        }
        return 'blocked';
      }
    }

    // AI orchestration redesign — must_read_before_write gate (§7 item 4, see
    // gates/must-read-before-write.gate.ts's file header). Immediately before the write, re-check the
    // lead hasn't changed since this evaluate() call first read it — catches a real race (a concurrent
    // dashboard edit, or another turn for the same lead) rather than silently overwriting it.
    const [freshLead] = await this.db
      .select({ updatedAt: leads.updatedAt })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1);

    const readGate = checkMustReadBeforeWrite(
      lead.updatedAt,
      freshLead?.updatedAt,
    );
    if (!readGate.allowed) {
      this.logger.log(
        `Stage progression blocked for lead ${leadId}: ${readGate.reason}`,
      );
      this.db
        .insert(conversationEvents)
        .values({
          organizationId,
          leadId,
          eventType: 'gate_decision',
          payload: {
            gate: 'must_read_before_write',
            allowed: false,
            reason: readGate.reason,
            fromStageSlug: currentStage?.slug ?? null,
            toStageSlug: target.slug,
            trigger: opts.trigger,
          },
        })
        .catch((err) =>
          this.logger.warn(`conversation_events gate log failed: ${err}`),
        );
      return 'blocked';
    }

    await this.getLeadsService().update(
      organizationId,
      null,
      leadId,
      { stageId: target.id },
      undefined,
      {
        stageChangeMetadata: {
          source: 'auto_progression',
          trigger: opts.trigger,
          fromSlug: currentStage?.slug ?? null,
          toSlug: target.slug,
          ruleId: opts.ruleId,
        },
        stageChangeDescription: `Moved to ${target.name} (auto: ${opts.trigger})`,
      },
    );

    this.logger.log(
      `Auto-moved lead ${leadId} → ${target.slug} via ${opts.trigger}`,
    );

    if (target.handoffToHuman) {
      try {
        await this.escalationTasks.onLeadQualifiedForHandoff({
          organizationId,
          leadId,
          conversationId: lead.conversationId,
          assignedUserId: lead.assignedUserId,
          leadName: lead.name,
          stageName: target.name,
        });
      } catch (err: any) {
        this.logger.warn(
          `Qualified-handoff task failed for lead ${leadId}: ${err?.message || err}`,
        );
      }
    }

    return 'moved';
  }

  async seedRulesForOrganization(
    organizationId: string,
    options?: {
      includeStoneTemplate?: boolean;
      includeMarbleTemplate?: boolean;
    },
  ): Promise<{ created: number; skipped: number }> {
    const stages = await this.db
      .select({ slug: leadStages.slug })
      .from(leadStages)
      .where(eq(leadStages.organizationId, organizationId));

    const slugSet = new Set(
      stages.map((s) => s.slug).filter((s): s is string => !!s),
    );
    const toSeed = buildDefaultProgressionRules(slugSet, options);
    return this.insertMissingRules(organizationId, toSeed);
  }

  async listRules(organizationId: string) {
    return this.db
      .select()
      .from(stageProgressionRules)
      .where(eq(stageProgressionRules.organizationId, organizationId))
      .orderBy(desc(stageProgressionRules.priority));
  }

  async updateRule(
    organizationId: string,
    ruleId: string,
    patch: Partial<{
      enabled: boolean;
      priority: number;
      minConfidence: string;
      forwardOnly: boolean;
      fromStageSlug: string | null;
      toStageSlug: string;
      trigger: StageProgressionTrigger;
      config: StageProgressionRuleConfig;
    }>,
  ) {
    const [updated] = await this.db
      .update(stageProgressionRules)
      .set({
        ...patch,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(stageProgressionRules.id, ruleId),
          eq(stageProgressionRules.organizationId, organizationId),
        ),
      )
      .returning();
    return updated || null;
  }

  async createRule(
    organizationId: string,
    data: {
      toStageSlug: string;
      fromStageSlug?: string | null;
      trigger: StageProgressionTrigger;
      config?: StageProgressionRuleConfig;
      minConfidence?: string;
      priority?: number;
      enabled?: boolean;
      forwardOnly?: boolean;
    },
  ) {
    const [created] = await this.db
      .insert(stageProgressionRules)
      .values({
        organizationId,
        toStageSlug: data.toStageSlug,
        fromStageSlug: data.fromStageSlug ?? null,
        trigger: data.trigger,
        config: data.config || {},
        minConfidence: data.minConfidence ?? '0.75',
        priority: data.priority ?? 0,
        enabled: data.enabled ?? true,
        forwardOnly: data.forwardOnly ?? true,
      })
      .returning();
    return created;
  }

  async disableRule(organizationId: string, ruleId: string) {
    return this.updateRule(organizationId, ruleId, { enabled: false });
  }

  private async insertMissingRules(
    organizationId: string,
    toSeed: SeedProgressionRule[],
  ): Promise<{ created: number; skipped: number }> {
    const existing = await this.listRules(organizationId);
    const existingKeys = new Set(
      existing.map((r) =>
        this.ruleIdentityKey(r.trigger, r.toStageSlug, r.config),
      ),
    );

    let created = 0;
    let skipped = 0;
    for (const rule of toSeed) {
      const key = this.ruleIdentityKey(
        rule.trigger,
        rule.toStageSlug,
        rule.config || {},
      );
      if (existingKeys.has(key)) {
        skipped += 1;
        continue;
      }
      await this.db.insert(stageProgressionRules).values({
        organizationId,
        toStageSlug: rule.toStageSlug,
        fromStageSlug: rule.fromStageSlug ?? null,
        trigger: rule.trigger,
        config: rule.config || {},
        minConfidence: rule.minConfidence ?? '0.75',
        priority: rule.priority,
        enabled: rule.enabled ?? true,
        forwardOnly: rule.forwardOnly ?? true,
      });
      existingKeys.add(key);
      created += 1;
    }
    return { created, skipped };
  }

  private ruleIdentityKey(
    trigger: string,
    toStageSlug: string,
    config: StageProgressionRuleConfig | null | undefined,
  ): string {
    return `${trigger}|${toStageSlug}|${JSON.stringify(config || {})}`;
  }

  private ruleMatchesSignal(
    rule: typeof stageProgressionRules.$inferSelect,
    signal: ProgressionSignal,
    confidence: number,
    currentSlug: string | null | undefined,
  ): boolean {
    const minConf = Number(rule.minConfidence ?? 0.75);
    if (confidence < minConf) return false;

    if (
      rule.fromStageSlug &&
      (!currentSlug || rule.fromStageSlug !== currentSlug)
    ) {
      return false;
    }

    const cfg = (rule.config || {}) as StageProgressionRuleConfig;

    switch (signal.trigger) {
      case 'sales_intent':
        return !cfg.intent || cfg.intent === signal.intent;
      case 'nurture_intent':
        return (
          !cfg.nurtureIntentSlug ||
          cfg.nurtureIntentSlug === signal.nurtureIntentSlug
        );
      case 'outcome':
        return !cfg.outcome || cfg.outcome === signal.outcome;
      case 'keyword_any': {
        const keywords = cfg.keywords || [];
        if (keywords.length === 0 || !signal.messageText) return false;
        const text = signal.messageText.toLowerCase();
        return keywords.some((k) => text.includes(k.toLowerCase()));
      }
      case 'first_customer_reply':
      case 'memory_qualified':
      case 'artifact_sent':
      case 'artifact_accepted':
      case 'artifact_rejected':
        return true;
      default:
        return false;
    }
  }

  /** §10bb: per stage slug, last 7 days — auto moves in, and moves blocked by its exit criteria. */
  async progressionStats(
    organizationId: string,
  ): Promise<
    Record<
      string,
      { movedIn: number; blockedOut: number; topMissing: string[] }
    >
  > {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [moved, blocked] = await Promise.all([
      this.db
        .select({
          slug: sql<string>`${leadActivities.metadata}->>'toSlug'`,
          n: sql<number>`count(*)::int`,
        })
        .from(leadActivities)
        .where(
          and(
            eq(leadActivities.organizationId, organizationId),
            eq(leadActivities.type, 'stage_change'),
            sql`${leadActivities.metadata}->>'source' = 'auto_progression'`,
            gte(leadActivities.createdAt, since),
          ),
        )
        .groupBy(sql`${leadActivities.metadata}->>'toSlug'`),
      this.db
        .select({
          slug: sql<string>`${conversationEvents.payload}->>'fromStageSlug'`,
          reason: sql<string>`${conversationEvents.payload}->>'reason'`,
        })
        .from(conversationEvents)
        .where(
          and(
            eq(conversationEvents.organizationId, organizationId),
            eq(conversationEvents.eventType, 'gate_decision'),
            sql`${conversationEvents.payload}->>'gate' = 'propose_stage_change'`,
            gte(conversationEvents.createdAt, since),
          ),
        ),
    ]);
    const out: Record<
      string,
      { movedIn: number; blockedOut: number; topMissing: string[] }
    > = {};
    const entry = (slug: string) =>
      (out[slug] ||= { movedIn: 0, blockedOut: 0, topMissing: [] });
    for (const m of moved) if (m.slug) entry(m.slug).movedIn += m.n;
    const missingCounts: Record<string, Record<string, number>> = {};
    for (const b of blocked) {
      if (!b.slug) continue;
      entry(b.slug).blockedOut += 1;
      const labels = String(b.reason || '')
        .replace(/^Missing required facts before advancing:\s*/, '')
        .split(',');
      for (const l of labels.map((x) => x.trim()).filter(Boolean)) {
        (missingCounts[b.slug] ||= {})[l] ||= 0;
        missingCounts[b.slug][l] += 1;
      }
    }
    for (const [slug, counts] of Object.entries(missingCounts)) {
      entry(slug).topMissing = Object.entries(counts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([l]) => l);
    }
    return out;
  }

  /** A rule's move that exit criteria blocked — retried when the lead's info changes (§10bb). */
  private async rememberBlockedMove(
    leadId: string,
    pending: PendingStageMove,
  ): Promise<void> {
    await this.db
      .update(leadStates)
      .set({
        runtimeContext: sql`jsonb_set(coalesce(${leadStates.runtimeContext}, '{}'::jsonb), '{pendingStageMove}', ${JSON.stringify(pending)}::jsonb)`,
      })
      .where(eq(leadStates.leadId, leadId));
  }

  private async clearPendingMove(leadId: string): Promise<void> {
    await this.db
      .update(leadStates)
      .set({
        runtimeContext: sql`coalesce(${leadStates.runtimeContext}, '{}'::jsonb) - 'pendingStageMove'`,
      })
      .where(eq(leadStates.leadId, leadId));
  }

  /**
   * Call whenever a lead's info changed (update_lead_info, memory extraction) — §10bb. In order:
   *  1. a remembered, blocked rule move out of the CURRENT stage is retried (dropped once the lead has
   *     left that stage, after 14 days, or when it is no longer a forward move);
   *  2. otherwise, if the current stage has an auto-advance target and all its exit criteria are met,
   *     the lead moves there.
   * Same safety as rule moves: human shield, must-read-before-write, handoff on arrival.
   */
  async reevaluateAfterLeadInfoChanged(
    organizationId: string,
    leadId: string,
  ): Promise<'moved' | 'skipped' | 'blocked'> {
    const [lead] = await this.db
      .select({
        id: leads.id,
        stageId: leads.stageId,
        isOpen: leads.isOpen,
        name: leads.name,
        conversationId: leads.conversationId,
        assignedUserId: leads.assignedUserId,
        updatedAt: leads.updatedAt,
        customerData: leads.customerData,
        email: leads.email,
        phone: leads.phone,
        company: leads.company,
        facts: leadStates.facts,
        extractedData: leadStates.extractedData,
        runtimeContext: leadStates.runtimeContext,
      })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .where(
        and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)),
      )
      .limit(1);
    if (!lead?.isOpen || !lead.stageId) return 'skipped';

    const stageRows = await this.db
      .select({
        id: leadStages.id,
        slug: leadStages.slug,
        order: leadStages.order,
        kind: leadStages.kind,
        name: leadStages.name,
        exitCriteria: leadStages.exitCriteria,
        handoffToHuman: leadStages.handoffToHuman,
        autoAdvanceToStageId: leadStages.autoAdvanceToStageId,
      })
      .from(leadStages)
      .where(eq(leadStages.organizationId, organizationId));
    const current = stageRows.find((st) => st.id === lead.stageId);
    if (!current || current.kind !== 'open') return 'skipped';

    const gateFacts = await this.gateFacts(
      organizationId,
      leadId,
      {
        facts: lead.facts,
        extractedData: lead.extractedData,
        customerData: lead.customerData,
        record: lead,
      },
      stageRows.flatMap((st) => st.exitCriteria || []),
    );
    const decision = decideStageReevaluation({
      current,
      stages: stageRows,
      pending: ((lead.runtimeContext as any)?.pendingStageMove ||
        null) as PendingStageMove | null,
      facts: gateFacts,
      now: Date.now(),
    });
    if (decision.clearPending) await this.clearPendingMove(leadId);
    if (decision.action === 'none') return 'skipped';
    if (await this.isHumanShieldActive(organizationId, leadId))
      return 'skipped';

    if (decision.action === 'retry') {
      const result = await this.applyMove(
        organizationId,
        leadId,
        lead,
        current,
        decision.target,
        {
          trigger: `${decision.pending.trigger} (retry)`,
          ruleId: decision.pending.ruleId,
          forwardOnly: true,
          rememberIfBlocked: true,
        },
      );
      if (result !== 'blocked') await this.clearPendingMove(leadId);
      return result;
    }
    // Criteria were just checked; the admin chose this target explicitly, so no order check.
    return this.applyMove(
      organizationId,
      leadId,
      lead,
      current,
      decision.target,
      {
        trigger: 'criteria_met',
        ruleId: null,
        forwardOnly: false,
        rememberIfBlocked: false,
      },
    );
  }

  private async isHumanShieldActive(
    organizationId: string,
    leadId: string,
  ): Promise<boolean> {
    const since = new Date(Date.now() - HUMAN_SHIELD_MS);
    const [latest] = await this.db
      .select({
        performedById: leadActivities.performedById,
        createdAt: leadActivities.createdAt,
      })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          eq(leadActivities.leadId, leadId),
          // A person's Brain History stage undo shields the lead like a manual move (WS-M).
          sql`(${leadActivities.type} = 'stage_change' OR (${leadActivities.type} = ${UNDO_ACTIVITY_TYPE} AND ${leadActivities.metadata}->>'undo' = 'stage'))`,
          gte(leadActivities.createdAt, since),
        ),
      )
      .orderBy(desc(leadActivities.createdAt))
      .limit(1);

    return !!latest?.performedById;
  }

  static isMemoryQualified(
    memory: Record<string, any> | null | undefined,
    facts: Record<string, any> | null | undefined,
    minConfidence = 0.75,
    /** The lead profile (Lead Fields): a budget / city / material the AI or an agent saved counts. */
    profile?: Map<string, ProfileEntry>,
  ): boolean {
    if (
      profile &&
      (['budget', 'city', 'material'] as const).some(
        (role) => profileValueForRole(profile, role) !== undefined,
      )
    )
      return true;
    const m = memory || {};
    const f = facts || {};
    const budget =
      m.budget ||
      f.budget ||
      (typeof m.estimated_value === 'number'
        ? String(m.estimated_value)
        : null);
    const budgetConf = Number(m.budget_confidence ?? f.budget_confidence ?? 1);
    if (budget && budgetConf >= minConfidence) return true;

    const location = m.location || f.location;
    const locationConf = Number(
      m.location_confidence ?? f.location_confidence ?? 1,
    );
    if (location && locationConf >= minConfidence) return true;

    const propertyType = m.property_type || f.property_type;
    if (propertyType) return true;

    // Buying-signal score from the org's configured signals (§10az) — Warm or better qualifies.
    const buyingSignals = Number(m.buying_signals ?? 0);
    if (buyingSignals >= BUYING_SIGNAL_WARM) return true;

    return false;
  }
}
