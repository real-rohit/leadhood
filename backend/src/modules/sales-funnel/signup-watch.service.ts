import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  leadActivities,
  leadNotes,
  leads,
  organizationMemberships,
  organizations,
  products,
  tasks,
} from '../../core/database/schema/index.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { OnboardingService } from '../onboarding/onboarding.service.js';
import { resolveSubscription } from '../onboarding/subscription.util.js';
import { SalesFunnelService, type SignupEvent, type BillingActivatedEvent } from './sales-funnel.service.js';
import {
  baselineMilestones,
  buildSnapshot,
  milestoneNote,
  newMilestones,
  watchTaskReason,
  watchTaskText,
  type OnboardingSnapshot,
  type SignupWatchSettings,
} from './signup-onboarding.util.js';
import {
  STUCK_STEPS,
  stepTaskPlan,
  stepTaskText,
  stuckStepFor,
  usesStepRules,
  type OpenSignupTask,
  type StuckStep,
} from './signup-stuck.util.js';
import type { TaskEngineLanguage } from '../../core/database/schema/task_engine.js';
import { isAppLanguage } from '../../shared/i18n/app-languages.js';

const PASS_EVERY_MS = 15 * 60_000;
const LOOKBACK_DAYS = 30;
const PASS_LIMIT = 500;
export const SIGNUP_TASK_SOURCE = 'signup_onboarding';
const OPEN_STATUSES = ['todo', 'in_progress', 'blocked'] as const;

type FunnelLeadRow = {
  id: string;
  name: string | null;
  company: string | null;
  assignedUserId: string | null;
  customerData: Record<string, any> | null;
  createdAt?: Date | string | null;
};

const STEP_TASK_HOURS: Record<StuckStep, number> = { popup: 2, whatsapp: 3, products: 6, trial_end: 1 };

/**
 * Keeps each website sign-up lead in the Leadhood workspace up to date with that customer's
 * onboarding (`customer_data.onboarding`): at sign-up, on payment, from a 15-minute pass over
 * sign-up leads of the last 30 days, and on the agent's Refresh. Milestones get one lead note;
 * a stuck sign-up (or a trial about to end) opens one follow-up task for the lead's agent.
 */
@Injectable()
export class SignupWatchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SignupWatchService.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly database: DatabaseService,
    private readonly funnel: SalesFunnelService,
    private readonly onboarding: OnboardingService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeGateway,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.pass(), PASS_EVERY_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** One worker at a time (Redis lock); only sign-up leads of the last 30 days, never all leads. */
  async pass(now = new Date()): Promise<number> {
    const claimed = await this.redis.setIfNotExists('signup-watch:lock', String(process.pid), 14 * 60).catch(() => false);
    if (!claimed) return 0;
    let n = 0;
    try {
      const salesOrg = (await this.funnel.getSettings()).organizationId;
      if (!salesOrg) return 0;
      const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000).toISOString();
      const rows = await this.db
        .select({ id: leads.id })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, salesOrg),
            isNull(leads.deletedAt),
            sql`${leads.createdAt} >= ${since}::timestamptz`,
            sql`${leads.customerData} ? 'signupOrgId'`,
          ),
        )
        .limit(PASS_LIMIT);
      for (const r of rows) {
        try {
          if (await this.refreshLead(salesOrg, r.id, now)) n++;
        } catch (err: any) {
          this.logger.warn(`Onboarding refresh for lead ${r.id} failed: ${err.message}`);
        }
      }
    } finally {
      await this.redis.del('signup-watch:lock').catch(() => undefined);
    }
    return n;
  }

  @OnEvent('auth.registered', { async: true, promisify: true })
  async onRegistered(e: SignupEvent) {
    // The funnel's own listener makes the lead; give it a moment, then take the first snapshot.
    await new Promise((r) => setTimeout(r, 1500));
    await this.refreshByOrg(e.organizationId).catch((err) => this.logger.warn(`Sign-up snapshot failed: ${err.message}`));
  }

  @OnEvent('billing.activated', { async: true, promisify: true })
  async onActivated(e: BillingActivatedEvent) {
    await new Promise((r) => setTimeout(r, 1500));
    await this.refreshByOrg(e.organizationId).catch((err) => this.logger.warn(`Paid snapshot failed: ${err.message}`));
  }

  private async refreshByOrg(signupOrgId: string) {
    const salesOrg = (await this.funnel.getSettings()).organizationId;
    if (!salesOrg || salesOrg === signupOrgId) return;
    const rows = await this.db
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, salesOrg),
          isNull(leads.deletedAt),
          sql`${leads.customerData}->>'signupOrgId' = ${signupOrgId}`,
        ),
      )
      .limit(3);
    for (const r of rows) await this.refreshLead(salesOrg, r.id);
  }

  /**
   * Agent's Refresh (web / app / MCP). The caller already checked that this user may see the
   * lead in the Leadhood workspace. Returns the fresh snapshot.
   */
  async refreshForLead(organizationId: string, leadId: string): Promise<OnboardingSnapshot | null> {
    const salesOrg = (await this.funnel.getSettings()).organizationId;
    if (!salesOrg || salesOrg !== organizationId) {
      throw new BadRequestException('Onboarding progress is only kept on sign-up leads in the Leadhood workspace.');
    }
    const [lead] = await this.db
      .select({ id: leads.id, signupOrgId: sql<string | null>`${leads.customerData}->>'signupOrgId'` })
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, salesOrg)))
      .limit(1);
    if (!lead) throw new NotFoundException('Lead not found');
    if (!lead.signupOrgId) throw new BadRequestException('This lead is not a website sign-up.');
    await this.refreshLead(salesOrg, leadId);
    return this.readSnapshot(salesOrg, leadId);
  }

  async readSnapshot(organizationId: string, leadId: string): Promise<OnboardingSnapshot | null> {
    return (await this.readLead(organizationId, leadId)).onboarding;
  }

  /** Whether the lead is a website sign-up, and its saved onboarding snapshot. */
  async readLead(organizationId: string, leadId: string): Promise<{ signup: boolean; onboarding: OnboardingSnapshot | null }> {
    const [row] = await this.db
      .select({
        signupOrgId: sql<string | null>`${leads.customerData}->>'signupOrgId'`,
        onboarding: sql<OnboardingSnapshot | null>`${leads.customerData}->'onboarding'`,
      })
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
      .limit(1);
    return { signup: Boolean(row?.signupOrgId), onboarding: row?.onboarding ?? null };
  }

  /** Recompute one sign-up lead. Returns true when the snapshot was written. */
  async refreshLead(salesOrg: string, leadId: string, now = new Date()): Promise<boolean> {
    const [lead] = (await this.db
      .select({
        id: leads.id,
        name: leads.name,
        company: leads.company,
        assignedUserId: leads.assignedUserId,
        customerData: leads.customerData,
        createdAt: leads.createdAt,
      })
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, salesOrg)))
      .limit(1)) as FunnelLeadRow[];
    const cd = lead?.customerData || {};
    const signupOrgId = typeof cd.signupOrgId === 'string' ? cd.signupOrgId : null;
    if (!lead || !signupOrgId || signupOrgId === salesOrg) return false;

    const [org] = await this.db
      .select({ settings: organizations.settings, deletedAt: organizations.deletedAt })
      .from(organizations)
      .where(eq(organizations.id, signupOrgId))
      .limit(1);
    if (!org || org.deletedAt) return false;
    const [owner] = await this.db
      .select({ userId: organizationMemberships.userId, lastActiveAt: organizationMemberships.lastActiveAt })
      .from(organizationMemberships)
      .where(and(eq(organizationMemberships.organizationId, signupOrgId), eq(organizationMemberships.role, 'owner')))
      .orderBy(organizationMemberships.createdAt)
      .limit(1);
    if (!owner) return false;

    const status = await this.onboarding.getStatus(owner.userId, signupOrgId, 'owner');
    const [pc] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(products)
      .where(and(eq(products.organizationId, signupOrgId), isNull(products.deletedAt)));
    const sub = resolveSubscription(org.settings || {}, now);
    const prev = (cd.onboarding && typeof cd.onboarding === 'object' ? cd.onboarding : null) as Partial<OnboardingSnapshot> | null;
    const firstSeen = !prev || typeof prev.stepsDone !== 'number';
    const brief = ((org.settings as Record<string, any> | null)?.signupBrief ?? {}) as Record<string, unknown>;
    const createdIso = lead.createdAt ? new Date(lead.createdAt).toISOString() : null;
    const signedUpAt = typeof cd.signedUpAt === 'string' ? cd.signedUpAt : createdIso;

    const next = buildSnapshot(
      prev,
      {
        steps: status.steps.map((s) => ({ id: s.id, title: s.title, done: s.done, required: s.required })),
        productCount: Number(pc?.n || 0),
        subscriptionStatus: sub.status,
        trialEndsAt: sub.trialEndsAt,
        paid: cd.funnelStage === 'paid' || Boolean(sub.paidUntil),
        ownerLastActiveAt: owner.lastActiveAt ? new Date(owner.lastActiveAt).toISOString() : null,
        signedUpAt,
        popupRequired: brief.required === true,
        popupDone: Boolean(brief.submittedAt),
      },
      now,
    );
    const settings = (await this.funnel.getSettings()).signupWatch;
    const stepRulesFrom = settings.stepRulesFrom ?? (await this.funnel.ensureStepRulesFrom(now));
    if (firstSeen) next.milestones = { ...baselineMilestones(next, now), ...next.milestones };

    const reached = newMilestones(prev, next, settings, now);
    for (const key of reached) next.milestones[key] = now.toISOString();

    // Sign-ups from the step-rules cut-over: one task naming the exact step; older ones keep the old rules.
    next.stepRules = usesStepRules(signedUpAt, stepRulesFrom);
    const reason = next.stepRules ? null : watchTaskReason(next, settings, now);
    let stepChanged = false;
    if (next.stepRules) {
      const step = stuckStepFor(next, settings, now);
      next.stuckStep = step;
      stepChanged = (prev?.stuckStep ?? null) !== step;
      try {
        const open = await this.findOpenTask(salesOrg, lead.id);
        const plan = stepTaskPlan(step, open, next);
        if (plan.close) {
          await this.closeTask(salesOrg, lead.id, plan.close, step);
          stepChanged = true;
        }
        if (plan.open) {
          const taskId = await this.openStepTask(salesOrg, lead, plan.open, next, settings, now);
          next.stepTasks = {
            ...(next.stepTasks ?? {}),
            [plan.open]: { at: now.toISOString(), taskId: taskId ?? '', trialEndsAt: next.trialEndsAt },
          };
          stepChanged = true;
        }
      } catch (err: any) {
        this.logger.warn(`Sign-up step task for lead ${lead.id} failed: ${err.message}`);
      }
    }
    let openedTask: string | null = null;
    if (reason) {
      openedTask = await this.openTask(salesOrg, lead, reason, next).catch((err) => {
        this.logger.warn(`Sign-up task for lead ${lead.id} failed: ${err.message}`);
        return null;
      });
      // Record the reason even when an open task already covered it, so it is not retried every pass.
      next.tasks[reason] = { at: now.toISOString(), taskId: openedTask ?? '', steps: next.stepsDone, trialEndsAt: next.trialEndsAt };
    }

    const unchanged =
      !firstSeen &&
      !reached.length &&
      !reason &&
      !stepChanged &&
      JSON.stringify({ ...prev, updatedAt: null }) === JSON.stringify({ ...next, updatedAt: null });
    if (unchanged) return false;

    await this.db
      .update(leads)
      .set({ customerData: sql`jsonb_set(COALESCE(${leads.customerData}, '{}'::jsonb), '{onboarding}', ${JSON.stringify(next)}::jsonb)` })
      .where(and(eq(leads.id, lead.id), eq(leads.organizationId, salesOrg)));

    if (settings.milestoneNotes && reached.length) {
      for (const key of reached) await this.addNote(salesOrg, lead.id, milestoneNote(key, next));
    }
    return true;
  }

  private async addNote(organizationId: string, leadId: string, content: string) {
    await this.db.transaction(async (tx) => {
      await tx.insert(leadNotes).values({ organizationId, leadId, content, createdById: null });
      await tx.insert(leadActivities).values({
        organizationId,
        leadId,
        type: 'note_added',
        description: content.slice(0, 500),
        performedById: null,
      });
    });
  }

  /** One open task per lead: an open sign-up task (any reason) means none is added. */
  private async openTask(
    organizationId: string,
    lead: FunnelLeadRow,
    reason: 'stuck' | 'trial_ending',
    s: OnboardingSnapshot,
  ): Promise<string | null> {
    const [open] = await this.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.leadId, lead.id),
          eq(tasks.source, SIGNUP_TASK_SOURCE),
          inArray(tasks.status, [...OPEN_STATUSES]),
        ),
      )
      .limit(1);
    if (open) return null;
    const assignee = await this.pickAssignee(organizationId, lead, (await this.funnel.getSettings()).signupWatch);
    const business = String(lead.customerData?.signupBusiness || lead.company || lead.name || 'the new sign-up');
    const text = watchTaskText(reason, business, s);
    const [task] = await this.db
      .insert(tasks)
      .values({
        organizationId,
        leadId: lead.id,
        assignedToId: assignee,
        title: text.title,
        description: text.description,
        status: 'todo',
        priority: reason === 'trial_ending' ? 'urgent' : 'high',
        taskType: 'escalation_follow_up',
        source: SIGNUP_TASK_SOURCE,
        dueAt: new Date(Date.now() + (reason === 'trial_ending' ? 1 : 3) * 60 * 60 * 1000),
        metadata: { signupOnboarding: true, reason, stepsDone: s.stepsDone, stepsTotal: s.stepsTotal },
      })
      .returning({ id: tasks.id });
    await this.db.insert(leadActivities).values({
      organizationId,
      leadId: lead.id,
      type: 'other',
      description: `Onboarding follow-up task opened: ${text.title}`,
      performedById: null,
      metadata: { taskId: task.id, reason },
    });
    if (assignee) {
      await this.notifications
        .createNotification(organizationId, assignee, text.title, text.description, 'workflow_alert', {
          link: `/dashboard/leads/${lead.id}`,
          leadId: lead.id,
          taskId: task.id,
        })
        .catch(() => undefined);
    }
    this.realtime.emitToOrganization(organizationId, 'task:updated', { timestamp: new Date().toISOString() });
    return task.id;
  }

  /** The lead's agent, else the default telecaller (still an unblocked member), else the workspace owner. */
  async pickAssignee(organizationId: string, lead: FunnelLeadRow, settings: SignupWatchSettings): Promise<string | null> {
    if (lead.assignedUserId) return lead.assignedUserId;
    if (settings.defaultTelecallerUserId) {
      const [member] = await this.db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            eq(organizationMemberships.userId, settings.defaultTelecallerUserId),
            isNull(organizationMemberships.blockedAt),
          ),
        )
        .limit(1);
      if (member) return member.userId;
    }
    const [owner] = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(and(eq(organizationMemberships.organizationId, organizationId), eq(organizationMemberships.role, 'owner')))
      .orderBy(organizationMemberships.createdAt)
      .limit(1);
    return owner?.userId ?? null;
  }

  /** The Leadhood workspace's task language (Settings → AI Settings → Task brief language). */
  async taskLanguage(organizationId: string): Promise<TaskEngineLanguage> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const raw = (org?.settings as Record<string, unknown> | null)?.taskBriefLanguage;
    return isAppLanguage(raw) ? raw : 'english';
  }

  /** The one open sign-up task of a lead, with the step it was opened for (null: older rules). */
  private async findOpenTask(organizationId: string, leadId: string): Promise<OpenSignupTask | null> {
    const [open] = await this.db
      .select({ id: tasks.id, metadata: tasks.metadata })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.leadId, leadId),
          eq(tasks.source, SIGNUP_TASK_SOURCE),
          inArray(tasks.status, [...OPEN_STATUSES]),
        ),
      )
      .limit(1);
    if (!open) return null;
    const step = open.metadata?.stuckStep;
    return { id: open.id, step: STUCK_STEPS.includes(step as StuckStep) ? (step as StuckStep) : null };
  }

  /** The owner moved past the step (or paid): the old task is closed as not needed any more. */
  private async closeTask(organizationId: string, leadId: string, taskId: string, nextStep: StuckStep | null) {
    await this.db
      .update(tasks)
      .set({ status: 'skipped', completedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(tasks.id, taskId), eq(tasks.organizationId, organizationId)));
    await this.db.insert(leadActivities).values({
      organizationId,
      leadId,
      type: 'other',
      description: nextStep
        ? `Onboarding follow-up task closed: the sign-up moved on (now: ${nextStep}).`
        : 'Onboarding follow-up task closed: the sign-up is no longer stuck.',
      performedById: null,
      metadata: { taskId, nextStep },
    });
    this.realtime.emitToOrganization(organizationId, 'task:updated', { timestamp: new Date().toISOString() });
  }

  /** One task that names the step the owner is stuck on and what to say on the call. */
  private async openStepTask(
    organizationId: string,
    lead: FunnelLeadRow,
    step: StuckStep,
    s: OnboardingSnapshot,
    settings: SignupWatchSettings,
    now: Date,
  ): Promise<string | null> {
    const assignee = await this.pickAssignee(organizationId, lead, settings);
    const lang = await this.taskLanguage(organizationId);
    const business = String(lead.customerData?.signupBusiness || lead.company || lead.name || 'the new sign-up');
    const text = stepTaskText(step, business, s, lang, now);
    const [task] = await this.db
      .insert(tasks)
      .values({
        organizationId,
        leadId: lead.id,
        assignedToId: assignee,
        title: text.title,
        description: text.description,
        status: 'todo',
        priority: step === 'trial_end' ? 'urgent' : 'high',
        taskType: 'escalation_follow_up',
        source: SIGNUP_TASK_SOURCE,
        dueAt: new Date(now.getTime() + STEP_TASK_HOURS[step] * 3_600_000),
        metadata: { signupOnboarding: true, stuckStep: step, stepsDone: s.stepsDone, stepsTotal: s.stepsTotal },
      })
      .returning({ id: tasks.id });
    await this.db.insert(leadActivities).values({
      organizationId,
      leadId: lead.id,
      type: 'other',
      description: `Onboarding follow-up task opened: ${text.title}`.slice(0, 500),
      performedById: null,
      metadata: { taskId: task.id, stuckStep: step },
    });
    if (assignee) {
      await this.notifications
        .createNotification(organizationId, assignee, text.title, text.description, 'workflow_alert', {
          link: `/dashboard/leads/${lead.id}`,
          leadId: lead.id,
          taskId: task.id,
        })
        .catch(() => undefined);
    }
    this.realtime.emitToOrganization(organizationId, 'task:updated', { timestamp: new Date().toISOString() });
    return task.id;
  }
}
