import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  forwardRef,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { OnEvent } from '@nestjs/event-emitter';
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { leadActivities, leads } from '../../core/database/schema/leads.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { vendorOutreachCampaigns, vendorProfiles } from '../../core/database/schema/vendors.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { canAccessVendorsFor } from './vendor-access.util.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { InboxService } from '../inbox/inbox.service.js';
import type {
  CreateVendorOutreachDto,
  PreviewVendorOutreachDto,
  UpdateVendorOutreachDto,
  VendorOutreachFilterDto,
  VendorOutreachListQueryDto,
} from './dto/vendor-outreach.dto.js';
import type { VendorQueryDto } from './dto/vendor.dto.js';
import { VendorsService } from './vendors.service.js';
import {
  VENDOR_CATALOGUE_RECEIVED_EVENT,
  VENDOR_OUTREACH_OUTCOMES,
  VENDOR_OUTREACH_TASK_SOURCE,
  VENDOR_OUTREACH_TASK_TYPE,
  vendorWorkersDisabled,
  type VendorCatalogueReceivedEvent,
  type VendorOutreachGoal,
  type VendorOutreachOutcome,
  type VendorOutreachProgress,
  type VendorOutreachTaskMetadata,
} from './vendor-suite.types.js';

export type VendorOutreachCampaignRow = typeof vendorOutreachCampaigns.$inferSelect;

export interface VendorOutreachTaskView {
  taskId: string;
  vendorId: string;
  vendorName: string | null;
  leadId: string;
  conversationId: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  status: string;
  outcome: VendorOutreachOutcome | null;
  dueAt: string | null;
  completedAt: string | null;
}

/** Vendors per campaign (preview / create). */
const MAX_CAMPAIGN_VENDORS = 500;
const MANAGER_ROLES = ['owner', 'admin', 'manager', 'super_admin'];
const MANAGERS_ONLY = 'Only owners, admins and managers can do this.';
const OPEN_STATUSES = ['todo', 'in_progress', 'blocked', 'on_hold'] as const;
const REPEAT_TICK_MS = 6 * 60 * 60_000;
const REPEAT_FIRST_DELAY_MS = 10 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

/** Default English request by goal; {name} / {company} are filled per vendor. */
export const VENDOR_OUTREACH_DEFAULT_TEMPLATES: Record<VendorOutreachGoal, string> = {
  catalogue: 'Hello {name}, could you please send your latest catalogue with photos and rates?',
  rates: 'Hello {name}, could you please share your latest rates?',
  custom: 'Hello {name}, could you please share your latest catalogue and rates?',
};

const OUTCOME_LABELS: Record<VendorOutreachOutcome, string> = {
  catalogue_received: 'catalogue received',
  no_answer: 'no answer',
  not_interested: 'not interested',
  wrong_number: 'wrong number',
};

type Skip = { vendorId: string; reason: string };
/** An assignee dropped from outreach (reason 'no_vendors_page': cannot open the Vendors page). */
type SkippedAssignee = { userId: string; reason: string };
type Eligible = {
  vendorId: string;
  leadId: string;
  conversationId: string | null;
  name: string;
  company: string | null;
  city: string | null;
};

function taskTitle(goal: VendorOutreachGoal, name: string, campaignName: string): string {
  const t =
    goal === 'catalogue'
      ? `Ask ${name} for their catalogue`
      : goal === 'rates'
        ? `Ask ${name} for their latest rates`
        : `Contact ${name}: ${campaignName}`;
  return t.slice(0, 255);
}

export function fillOutreachTemplate(template: string, v: { name: string; company: string | null }): string {
  return template
    .replace(/\{name\}/gi, v.name)
    .replace(/\{company\}/gi, v.company || v.name)
    .trim()
    .slice(0, 2000);
}

/**
 * Vendor outreach campaigns (plan §G): vendor_outreach tasks split evenly over agents, the lead owner
 * never changes, auto-done when the vendor sends a catalogue. Owner: be-flows.
 * Contract: docs/vendors/contracts.md §4.6.
 */
@Injectable()
export class VendorOutreachService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VendorOutreachService.name);
  private repeatTimer: NodeJS.Timeout | null = null;
  private repeatFirst: NodeJS.Timeout | null = null;

  constructor(
    private readonly dbService: DatabaseService,
    @Inject(forwardRef(() => VendorsService))
    private readonly vendors: VendorsService,
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly escalationTasks: EscalationTaskService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  onModuleInit(): void {
    if (vendorWorkersDisabled()) return;
    this.repeatFirst = setTimeout(() => void this.repeatTick(), REPEAT_FIRST_DELAY_MS);
    this.repeatFirst.unref?.();
    this.repeatTimer = setInterval(() => void this.repeatTick(), REPEAT_TICK_MS);
    this.repeatTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.repeatFirst) clearTimeout(this.repeatFirst);
    if (this.repeatTimer) clearInterval(this.repeatTimer);
  }

  // ── Who ───────────────────────────────────────────────────────────────────────────────────────

  private async roleOf(organizationId: string, userId: string | null | undefined): Promise<string | null> {
    if (!userId) return null;
    const [m] = await this.db
      .select({ role: organizationMemberships.role })
      .from(organizationMemberships)
      .where(and(eq(organizationMemberships.organizationId, organizationId), eq(organizationMemberships.userId, userId)))
      .limit(1);
    return m?.role ? String(m.role) : null;
  }

  private assertManager(role: string | null | undefined): void {
    if (!role || !MANAGER_ROLES.includes(role)) throw new ForbiddenException(MANAGERS_ONLY);
  }

  /**
   * Members of the org, split into those who may open the Vendors page (they can get outreach
   * tasks: the task shows the vendor's name and phone) and those who may not (dropped, with a reason).
   */
  private async vendorAssignees(
    organizationId: string,
    ids: string[],
  ): Promise<{ allowed: string[]; skipped: SkippedAssignee[]; missing: string[] }> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return { allowed: [], skipped: [], missing: [] };
    const rows = await this.db
      .select({
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
        allowedNavSections: organizationMemberships.allowedNavSections,
      })
      .from(organizationMemberships)
      .where(and(eq(organizationMemberships.organizationId, organizationId), inArray(organizationMemberships.userId, unique)));
    const byId = new Map(rows.map((r) => [r.userId, r]));
    const allowed: string[] = [];
    const skipped: SkippedAssignee[] = [];
    const missing: string[] = [];
    for (const id of unique) {
      const m = byId.get(id);
      if (!m) missing.push(id);
      else if (canAccessVendorsFor({ role: m.role, allowedNavSections: m.allowedNavSections ?? null })) allowed.push(id);
      else skipped.push({ userId: id, reason: 'no_vendors_page' });
    }
    return { allowed, skipped, missing };
  }

  private async assertAssignees(
    organizationId: string,
    ids: string[],
  ): Promise<{ assignees: string[]; skippedAssignees: SkippedAssignee[] }> {
    const { allowed, skipped, missing } = await this.vendorAssignees(organizationId, ids);
    if (missing.length) throw new BadRequestException('Every assignee must be a member of this organization.');
    if (!allowed.length) {
      throw new BadRequestException('None of these people can open the Vendors page, so they cannot get vendor tasks.');
    }
    return { assignees: allowed, skippedAssignees: skipped };
  }

  // ── Vendors to contact ────────────────────────────────────────────────────────────────────────

  /** Vendor ids from the selection, or every vendor matching the list filter (≤ 500). */
  private async resolveVendorIds(organizationId: string, dto: PreviewVendorOutreachDto): Promise<string[]> {
    if (dto.vendorIds?.length) return [...new Set(dto.vendorIds)].slice(0, MAX_CAMPAIGN_VENDORS);
    if (!dto.filter) throw new BadRequestException('Pick vendors or a filter.');
    const f: VendorOutreachFilterDto = dto.filter;
    const ids: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < Math.ceil(MAX_CAMPAIGN_VENDORS / 100) + 1; page++) {
      const q = definedOnly({
        search: f.search,
        product: f.product,
        category: f.category,
        city: f.city,
        kind: f.kind,
        hasCatalogue: f.hasCatalogue,
        hasPhotos: f.hasPhotos,
        noChat: f.noChat,
        source: f.source,
        tab: 'all',
        sort: 'name',
        limit: 100,
        cursor,
      }) as unknown as VendorQueryDto;
      const res = (await this.vendors.list(organizationId, q)) as unknown as {
        items: Array<{ id: string }>;
        nextCursor?: string | null;
      };
      for (const it of res.items || []) {
        if (!ids.includes(it.id)) ids.push(it.id);
        if (ids.length >= MAX_CAMPAIGN_VENDORS) return ids;
      }
      if (!res.nextCursor) break;
      cursor = res.nextCursor;
    }
    return ids;
  }

  /** Splits the picked vendors into those that get a task and those skipped (with the reason). */
  private async eligibility(
    organizationId: string,
    vendorIds: string[],
  ): Promise<{ eligible: Eligible[]; skipped: Skip[] }> {
    if (!vendorIds.length) return { eligible: [], skipped: [] };
    const rows = await this.db
      .select({
        vendorId: vendorProfiles.id,
        leadId: vendorProfiles.leadId,
        status: vendorProfiles.status,
        mergedIntoId: vendorProfiles.mergedIntoId,
        company: vendorProfiles.company,
        contactName: vendorProfiles.contactName,
        city: vendorProfiles.city,
        phone: vendorProfiles.phone,
        leadName: leads.name,
        leadPhone: leads.phone,
        leadDeletedAt: leads.deletedAt,
        conversationId: leads.conversationId,
      })
      .from(vendorProfiles)
      .leftJoin(leads, eq(leads.id, vendorProfiles.leadId))
      .where(and(eq(vendorProfiles.organizationId, organizationId), inArray(vendorProfiles.id, vendorIds)));
    const open = await this.db
      .select({ vendorId: sql<string>`${tasks.metadata}->>'vendorId'` })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.taskType, VENDOR_OUTREACH_TASK_TYPE),
          isNull(tasks.deletedAt),
          inArray(tasks.status, [...OPEN_STATUSES]),
          sql`${tasks.metadata}->>'vendorId' IN (${sql.join(vendorIds.map((id) => sql`${id}`), sql`, `)})`,
        ),
      );
    const withOpenTask = new Set(open.map((r) => r.vendorId));
    const byId = new Map(rows.map((r) => [r.vendorId, r]));
    const eligible: Eligible[] = [];
    const skipped: Skip[] = [];
    for (const id of vendorIds) {
      const r = byId.get(id);
      if (!r) {
        skipped.push({ vendorId: id, reason: 'removed' });
        continue;
      }
      if (r.status === 'removed' || r.mergedIntoId) skipped.push({ vendorId: id, reason: 'removed' });
      else if (!r.leadName || r.leadDeletedAt) skipped.push({ vendorId: id, reason: 'deleted_lead' });
      else if (!String(r.phone || r.leadPhone || '').replace(/\D/g, '')) skipped.push({ vendorId: id, reason: 'no_phone' });
      else if (withOpenTask.has(id)) skipped.push({ vendorId: id, reason: 'open_outreach_task' });
      else
        eligible.push({
          vendorId: id,
          leadId: r.leadId,
          conversationId: r.conversationId ?? null,
          name: r.company || r.contactName || r.leadName || 'Vendor',
          company: r.company ?? null,
          city: r.city ?? null,
        });
    }
    // City, then name: each agent gets vendors spread the same way (round-robin below).
    eligible.sort(
      (a, b) =>
        (a.city || '~').localeCompare(b.city || '~', 'en', { sensitivity: 'base' }) ||
        a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
    );
    return { eligible, skipped };
  }

  private split(eligible: Eligible[], assigneeIds: string[]): Array<{ vendor: Eligible; userId: string }> {
    return eligible.map((vendor, i) => ({ vendor, userId: assigneeIds[i % assigneeIds.length] }));
  }

  // ── Preview / create ──────────────────────────────────────────────────────────────────────────

  async preview(
    organizationId: string,
    dto: PreviewVendorOutreachDto,
  ): Promise<{
    vendorCount: number;
    perAgent: Array<{ userId: string; count: number }>;
    skipped: Array<{ vendorId: string; reason: string }>;
    skippedAssignees: SkippedAssignee[];
  }> {
    const { assignees, skippedAssignees } = await this.assertAssignees(organizationId, dto.assigneeIds);
    const ids = await this.resolveVendorIds(organizationId, dto);
    const { eligible, skipped } = await this.eligibility(organizationId, ids);
    const counts = new Map(assignees.map((id) => [id, 0]));
    for (const a of this.split(eligible, assignees)) counts.set(a.userId, (counts.get(a.userId) || 0) + 1);
    return {
      vendorCount: eligible.length,
      perAgent: [...counts].map(([userId, count]) => ({ userId, count })),
      skipped,
      skippedAssignees,
    };
  }

  async create(
    organizationId: string,
    actor: { userId: string; role: string },
    dto: CreateVendorOutreachDto,
    via?: 'ui' | 'mcp',
  ): Promise<{
    campaign: VendorOutreachCampaignRow;
    tasksCreated: number;
    skipped: Array<{ vendorId: string; reason: string }>;
    skippedAssignees: SkippedAssignee[];
  }> {
    this.assertManager(actor.role);
    const name = String(dto.name || '').trim().slice(0, 200);
    if (!name) throw new BadRequestException('Give the campaign a name.');
    const dueAt = new Date(dto.dueAt);
    if (Number.isNaN(dueAt.getTime())) throw new BadRequestException('Invalid due date.');
    const goal: VendorOutreachGoal = dto.goal ?? 'catalogue';
    const { assignees, skippedAssignees } = await this.assertAssignees(organizationId, dto.assigneeIds);
    const ids = await this.resolveVendorIds(organizationId, dto);
    const { eligible, skipped } = await this.eligibility(organizationId, ids);
    if (!eligible.length) throw new BadRequestException('None of these vendors can get a task (see the preview for why).');

    const template = dto.messageTemplate?.trim() || null;
    const [campaign] = await this.db
      .insert(vendorOutreachCampaigns)
      .values({
        organizationId,
        name,
        goal,
        messageTemplate: template,
        assigneeIds: assignees,
        vendorIds: eligible.map((e) => e.vendorId),
        dueAt,
        status: 'active',
        repeatDays: dto.repeatDays ?? null,
        createdBy: actor.userId,
      })
      .returning();

    const created = await this.insertTasks(organizationId, campaign, this.split(eligible, assignees), {
      dueAt,
      priority: dto.priority ?? 'medium',
      via: via ?? 'ui',
      createdById: actor.userId,
    });

    if (goal === 'catalogue') {
      await this.db
        .update(vendorProfiles)
        .set({ catalogueStatus: 'requested', updatedAt: new Date() })
        .where(
          and(
            eq(vendorProfiles.organizationId, organizationId),
            inArray(vendorProfiles.id, eligible.map((e) => e.vendorId)),
            ne(vendorProfiles.catalogueStatus, 'received'),
          ),
        );
    }
    return { campaign, tasksCreated: created, skipped, skippedAssignees };
  }

  /** One vendor_outreach task per vendor; the lead owner is never touched. */
  private async insertTasks(
    organizationId: string,
    campaign: VendorOutreachCampaignRow,
    plan: Array<{ vendor: Eligible; userId: string }>,
    opts: { dueAt: Date; priority: 'low' | 'medium' | 'high' | 'urgent'; via: 'ui' | 'mcp'; createdById: string | null },
  ): Promise<number> {
    if (!plan.length) return 0;
    const template = campaign.messageTemplate || VENDOR_OUTREACH_DEFAULT_TEMPLATES[campaign.goal];
    const values = plan.map(({ vendor, userId }) => {
      const metadata: VendorOutreachTaskMetadata = {
        campaignId: campaign.id,
        vendorId: vendor.vendorId,
        goal: campaign.goal,
        createdVia: opts.via,
        createdById: opts.createdById,
      };
      return {
        organizationId,
        title: taskTitle(campaign.goal, vendor.name, campaign.name),
        description: `Campaign: ${campaign.name}\nMessage: ${fillOutreachTemplate(template, vendor)}`.slice(0, 2000),
        status: 'todo' as const,
        priority: opts.priority,
        assignedToId: userId,
        leadId: vendor.leadId,
        conversationId: vendor.conversationId,
        taskType: VENDOR_OUTREACH_TASK_TYPE,
        source: VENDOR_OUTREACH_TASK_SOURCE,
        dueAt: opts.dueAt,
        metadata: metadata as unknown as Record<string, unknown>,
      };
    });
    let inserted = 0;
    for (let i = 0; i < values.length; i += 100) {
      const rows = await this.db.insert(tasks).values(values.slice(i, i + 100)).returning({ id: tasks.id });
      inserted += rows.length;
    }
    const perUser = new Map<string, number>();
    for (const p of plan) perUser.set(p.userId, (perUser.get(p.userId) || 0) + 1);
    this.escalationTasks.emitTasksChanged(organizationId);
    await this.escalationTasks
      .notifyVendorOutreachAssigned(
        organizationId,
        [...perUser]
          .filter(([userId]) => userId !== opts.createdById)
          .map(([userId, count]) => ({ userId, count, campaignName: campaign.name, campaignId: campaign.id })),
      )
      .catch(() => undefined);
    return inserted;
  }

  // ── Read ──────────────────────────────────────────────────────────────────────────────────────

  private async campaignOrThrow(organizationId: string, campaignId: string): Promise<VendorOutreachCampaignRow> {
    const [c] = await this.db
      .select()
      .from(vendorOutreachCampaigns)
      .where(and(eq(vendorOutreachCampaigns.organizationId, organizationId), eq(vendorOutreachCampaigns.id, campaignId)))
      .limit(1);
    if (!c) throw new NotFoundException('Campaign not found');
    return c;
  }

  private campaignTasksWhere(organizationId: string, campaignIds: string[]) {
    return and(
      eq(tasks.organizationId, organizationId),
      eq(tasks.taskType, VENDOR_OUTREACH_TASK_TYPE),
      isNull(tasks.deletedAt),
      sql`${tasks.metadata}->>'campaignId' IN (${sql.join(campaignIds.map((id) => sql`${id}`), sql`, `)})`,
    );
  }

  /** Progress of several campaigns in one query. */
  private async progressMany(organizationId: string, campaignIds: string[]): Promise<Map<string, VendorOutreachProgress>> {
    const out = new Map<string, VendorOutreachProgress>();
    const blank = (campaignId: string): VendorOutreachProgress => ({
      campaignId,
      total: 0,
      done: 0,
      open: 0,
      outcomes: Object.fromEntries(VENDOR_OUTREACH_OUTCOMES.map((o) => [o, 0])) as Record<VendorOutreachOutcome, number>,
      perAgent: [],
    });
    for (const id of campaignIds) out.set(id, blank(id));
    if (!campaignIds.length) return out;
    const rows = await this.db
      .select({
        campaignId: sql<string>`${tasks.metadata}->>'campaignId'`,
        userId: tasks.assignedToId,
        name: users.name,
        status: tasks.status,
        outcome: sql<string | null>`${tasks.metadata}->>'outcome'`,
        n: sql<number>`count(*)::int`,
      })
      .from(tasks)
      .leftJoin(users, eq(users.id, tasks.assignedToId))
      .where(this.campaignTasksWhere(organizationId, campaignIds))
      .groupBy(sql`1`, tasks.assignedToId, users.name, tasks.status, sql`5`);
    for (const r of rows) {
      const p = out.get(r.campaignId);
      if (!p) continue;
      const n = Number(r.n) || 0;
      const isOpen = (OPEN_STATUSES as readonly string[]).includes(String(r.status));
      const isDone = r.status === 'done';
      p.total += n;
      if (isOpen) p.open += n;
      if (isDone) p.done += n;
      if (isDone && r.outcome && r.outcome in p.outcomes) p.outcomes[r.outcome as VendorOutreachOutcome] += n;
      const key = r.userId || 'unassigned';
      let agent = p.perAgent.find((a) => a.userId === key);
      if (!agent) {
        agent = { userId: key, name: r.name ?? null, total: 0, done: 0, catalogueReceived: 0, pending: 0 };
        p.perAgent.push(agent);
      }
      agent.total += n;
      if (isDone) agent.done += n;
      if (isOpen) agent.pending += n;
      if (isDone && r.outcome === 'catalogue_received') agent.catalogueReceived += n;
    }
    for (const p of out.values()) p.perAgent.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    return out;
  }

  async list(
    organizationId: string,
    q: VendorOutreachListQueryDto,
  ): Promise<{ items: Array<VendorOutreachCampaignRow & { progress: VendorOutreachProgress }> }> {
    const status = q?.status ?? 'active';
    const rows = await this.db
      .select()
      .from(vendorOutreachCampaigns)
      .where(
        and(
          eq(vendorOutreachCampaigns.organizationId, organizationId),
          status === 'all' ? undefined : eq(vendorOutreachCampaigns.status, status),
        ),
      )
      .orderBy(desc(vendorOutreachCampaigns.createdAt))
      .limit(200);
    const progress = await this.progressMany(organizationId, rows.map((r) => r.id));
    return { items: rows.map((r) => ({ ...r, progress: progress.get(r.id)! })) };
  }

  async progress(organizationId: string, campaignId: string): Promise<VendorOutreachProgress> {
    await this.campaignOrThrow(organizationId, campaignId);
    return (await this.progressMany(organizationId, [campaignId])).get(campaignId)!;
  }

  async get(
    organizationId: string,
    campaignId: string,
  ): Promise<{ campaign: VendorOutreachCampaignRow; progress: VendorOutreachProgress; tasks: VendorOutreachTaskView[] }> {
    const campaign = await this.campaignOrThrow(organizationId, campaignId);
    const [progress, rows] = await Promise.all([
      this.progressMany(organizationId, [campaignId]).then((m) => m.get(campaignId)!),
      this.db
        .select({
          taskId: tasks.id,
          metadata: tasks.metadata,
          leadId: tasks.leadId,
          conversationId: sql<string | null>`coalesce(${tasks.conversationId}, ${leads.conversationId})`,
          assigneeId: tasks.assignedToId,
          assigneeName: users.name,
          status: tasks.status,
          dueAt: tasks.dueAt,
          completedAt: tasks.completedAt,
          company: vendorProfiles.company,
          contactName: vendorProfiles.contactName,
          leadName: leads.name,
        })
        .from(tasks)
        .leftJoin(leads, eq(leads.id, tasks.leadId))
        .leftJoin(users, eq(users.id, tasks.assignedToId))
        .leftJoin(vendorProfiles, sql`${vendorProfiles.id}::text = ${tasks.metadata}->>'vendorId'`)
        .where(this.campaignTasksWhere(organizationId, [campaignId]))
        .orderBy(asc(users.name), asc(tasks.createdAt))
        .limit(2000),
    ]);
    return {
      campaign,
      progress,
      tasks: rows.map((r) => {
        const meta = (r.metadata || {}) as Partial<VendorOutreachTaskMetadata>;
        return {
          taskId: r.taskId,
          vendorId: String(meta.vendorId || ''),
          vendorName: r.company || r.contactName || r.leadName || null,
          leadId: String(r.leadId || ''),
          conversationId: r.conversationId ?? null,
          assigneeId: r.assigneeId ?? null,
          assigneeName: r.assigneeName ?? null,
          status: String(r.status),
          outcome: (meta.outcome as VendorOutreachOutcome | undefined) ?? null,
          dueAt: r.dueAt ? r.dueAt.toISOString() : null,
          completedAt: r.completedAt ? r.completedAt.toISOString() : null,
        };
      }),
    };
  }

  // ── Update / cancel ───────────────────────────────────────────────────────────────────────────

  /** userId null = system (no role check); otherwise owner / admin / manager only. */
  async update(
    organizationId: string,
    campaignId: string,
    dto: UpdateVendorOutreachDto,
    userId: string | null,
  ): Promise<VendorOutreachCampaignRow> {
    if (userId) this.assertManager(await this.roleOf(organizationId, userId));
    const campaign = await this.campaignOrThrow(organizationId, campaignId);
    const given = definedOnly(dto);
    const patch: Partial<typeof vendorOutreachCampaigns.$inferInsert> = { updatedAt: new Date() };
    if (given.name !== undefined) {
      const name = String(given.name || '').trim().slice(0, 200);
      if (!name) throw new BadRequestException('Give the campaign a name.');
      patch.name = name;
    }
    if (given.messageTemplate !== undefined) patch.messageTemplate = given.messageTemplate?.trim() || null;
    let dueAt: Date | null = null;
    if (given.dueAt !== undefined) {
      dueAt = new Date(given.dueAt);
      if (Number.isNaN(dueAt.getTime())) throw new BadRequestException('Invalid due date.');
      patch.dueAt = dueAt;
    }
    if (given.repeatDays !== undefined) patch.repeatDays = given.repeatDays ?? null;
    if (given.status !== undefined) patch.status = given.status;

    const [updated] = await this.db
      .update(vendorOutreachCampaigns)
      .set(patch)
      .where(and(eq(vendorOutreachCampaigns.organizationId, organizationId), eq(vendorOutreachCampaigns.id, campaign.id)))
      .returning();

    const openWhere = and(
      this.campaignTasksWhere(organizationId, [campaign.id]),
      inArray(tasks.status, [...OPEN_STATUSES]),
    );
    let touched = false;
    if (given.status === 'cancelled' && campaign.status !== 'cancelled') {
      const now = new Date();
      await this.db
        .update(tasks)
        .set({ status: 'skipped', completedAt: now, completedReason: 'campaign_cancelled', updatedAt: now })
        .where(openWhere);
      touched = true;
    } else if (dueAt) {
      await this.db.update(tasks).set({ dueAt, updatedAt: new Date() }).where(openWhere);
      touched = true;
    }
    if (touched) this.escalationTasks.emitTasksChanged(organizationId);
    return updated;
  }

  // ── Task actions ──────────────────────────────────────────────────────────────────────────────

  private async taskForActor(
    organizationId: string,
    taskId: string,
    actor: { userId: string; role: string },
  ) {
    const [task] = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.id, taskId),
          eq(tasks.taskType, VENDOR_OUTREACH_TASK_TYPE),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (!task) throw new NotFoundException('Vendor task not found');
    if (task.assignedToId !== actor.userId && !MANAGER_ROLES.includes(actor.role)) {
      throw new ForbiddenException('Only the assigned person or an owner, admin or manager can do this.');
    }
    return task;
  }

  async setOutcome(
    organizationId: string,
    taskId: string,
    outcome: VendorOutreachOutcome,
    actor: { userId: string; role: string },
    note?: string,
  ): Promise<{ taskId: string; outcome: VendorOutreachOutcome; status: string }> {
    if (!(VENDOR_OUTREACH_OUTCOMES as readonly string[]).includes(outcome)) {
      throw new BadRequestException('Unknown outcome.');
    }
    const task = await this.taskForActor(organizationId, taskId, actor);
    const meta = (task.metadata || {}) as Record<string, unknown>;
    const now = new Date();
    const nextMeta: Record<string, unknown> = {
      ...meta,
      outcome,
      outcomeAt: now.toISOString(),
      outcomeById: actor.userId,
      autoDone: false,
      ...(note?.trim() ? { outcomeNote: note.trim().slice(0, 1000) } : {}),
    };
    await this.db
      .update(tasks)
      .set({ status: 'done', completedAt: task.completedAt ?? now, completedReason: outcome, metadata: nextMeta, updatedAt: now })
      .where(eq(tasks.id, task.id));
    const vendorId = typeof meta.vendorId === 'string' ? meta.vendorId : null;
    if (outcome === 'catalogue_received' && vendorId) {
      await this.db
        .update(vendorProfiles)
        .set({ catalogueStatus: 'received', catalogueReceivedAt: now, updatedAt: now })
        .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.id, vendorId)));
    }
    if (task.leadId) {
      await this.db
        .insert(leadActivities)
        .values({
          organizationId,
          leadId: task.leadId,
          type: 'task_completed',
          description: `Vendor task done — ${OUTCOME_LABELS[outcome]}${note?.trim() ? `: ${note.trim().slice(0, 300)}` : ''}`,
          performedById: actor.userId,
          metadata: { taskId: task.id, campaignId: meta.campaignId ?? null, outcome },
        })
        .catch((err: unknown) => this.logger.warn(`outreach activity log failed: ${String(err)}`));
    }
    this.escalationTasks.emitTasksChanged(organizationId);
    return { taskId: task.id, outcome, status: 'done' };
  }

  async sendRequest(
    organizationId: string,
    taskId: string,
    actor: { userId: string; role: string },
    text?: string,
  ): Promise<{ messageId: string | null; conversationId: string; text: string }> {
    const task = await this.taskForActor(organizationId, taskId, actor);
    const meta = (task.metadata || {}) as Partial<VendorOutreachTaskMetadata>;
    const campaign = meta.campaignId ? await this.campaignOrThrow(organizationId, meta.campaignId).catch(() => null) : null;
    const [v] = await this.db
      .select({
        company: vendorProfiles.company,
        contactName: vendorProfiles.contactName,
        leadName: leads.name,
        conversationId: leads.conversationId,
      })
      .from(vendorProfiles)
      .innerJoin(leads, and(eq(leads.id, vendorProfiles.leadId), isNull(leads.deletedAt)))
      .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.id, String(meta.vendorId || ''))))
      .limit(1);
    const conversationId = task.conversationId || v?.conversationId || null;
    if (!conversationId) throw new BadRequestException('This vendor has no chat yet. Call them instead.');
    const goal: VendorOutreachGoal = campaign?.goal ?? meta.goal ?? 'catalogue';
    const name = v?.contactName || v?.company || v?.leadName || 'there';
    const body = (text?.trim() ||
      fillOutreachTemplate(campaign?.messageTemplate || VENDOR_OUTREACH_DEFAULT_TEMPLATES[goal], {
        name,
        company: v?.company ?? null,
      })).slice(0, 2000);

    const inbox = this.moduleRef.get(InboxService, { strict: false });
    const sent = (await inbox.sendMessage(
      organizationId,
      actor.userId,
      conversationId,
      body,
      { vendorOutreachTaskId: task.id },
      undefined,
      { userId: actor.userId, role: actor.role },
    )) as unknown as { id?: string; message?: { id?: string } } | null;
    const messageId = sent?.id ?? sent?.message?.id ?? null;

    const now = new Date();
    await this.db
      .update(tasks)
      .set({
        status: task.status === 'todo' ? 'in_progress' : task.status,
        metadata: { ...((task.metadata || {}) as Record<string, unknown>), requestSentAt: now.toISOString(), requestSentById: actor.userId },
        updatedAt: now,
      })
      .where(eq(tasks.id, task.id));
    this.escalationTasks.emitTasksChanged(organizationId);
    return { messageId, conversationId, text: body };
  }

  // ── Auto done ─────────────────────────────────────────────────────────────────────────────────

  /** The vendor sent a photo / PDF / link (or a catalogue finished): open catalogue tasks close themselves. */
  @OnEvent(VENDOR_CATALOGUE_RECEIVED_EVENT, { async: true })
  async onCatalogueReceived(e: VendorCatalogueReceivedEvent): Promise<void> {
    if (!e?.organizationId || !e.vendorId) return;
    try {
      const open = await this.db
        .select({ id: tasks.id, metadata: tasks.metadata, leadId: tasks.leadId })
        .from(tasks)
        .where(
          and(
            eq(tasks.organizationId, e.organizationId),
            eq(tasks.taskType, VENDOR_OUTREACH_TASK_TYPE),
            isNull(tasks.deletedAt),
            inArray(tasks.status, [...OPEN_STATUSES]),
            sql`${tasks.metadata}->>'vendorId' = ${e.vendorId}`,
            or(sql`${tasks.metadata}->>'goal' = 'catalogue'`, sql`${tasks.metadata}->>'goal' IS NULL`),
          ),
        );
      if (!open.length) return;
      const now = new Date();
      for (const t of open) {
        await this.db
          .update(tasks)
          .set({
            status: 'done',
            completedAt: now,
            completedReason: 'catalogue_received',
            metadata: {
              ...((t.metadata || {}) as Record<string, unknown>),
              outcome: 'catalogue_received',
              outcomeAt: now.toISOString(),
              autoDone: true,
              autoDoneKind: e.kind,
            },
            updatedAt: now,
          })
          .where(and(eq(tasks.id, t.id), inArray(tasks.status, [...OPEN_STATUSES])));
        if (t.leadId) {
          await this.db
            .insert(leadActivities)
            .values({
              organizationId: e.organizationId,
              leadId: t.leadId,
              type: 'task_completed',
              description: 'Vendor task done — catalogue received',
              metadata: { taskId: t.id, outcome: 'catalogue_received', autoDone: true },
            })
            .catch(() => undefined);
        }
      }
      await this.db
        .update(vendorProfiles)
        .set({ catalogueStatus: 'received', catalogueReceivedAt: now, updatedAt: now })
        .where(and(eq(vendorProfiles.organizationId, e.organizationId), eq(vendorProfiles.id, e.vendorId)));
      this.escalationTasks.emitTasksChanged(e.organizationId);
    } catch (err) {
      this.logger.warn(`outreach auto-done failed for vendor ${e.vendorId}: ${String(err)}`);
    }
  }

  // ── Repeat ────────────────────────────────────────────────────────────────────────────────────

  /**
   * Campaigns with repeat_days: a vendor whose last task in the campaign closed ≥ repeat_days ago gets a
   * new task (same assignee, same time to do it as the first round). Workers only.
   */
  async repeatTick(): Promise<number> {
    if (vendorWorkersDisabled()) return 0;
    let created = 0;
    try {
      const campaigns = await this.db
        .select()
        .from(vendorOutreachCampaigns)
        .where(and(eq(vendorOutreachCampaigns.status, 'active'), sql`${vendorOutreachCampaigns.repeatDays} IS NOT NULL`))
        .limit(200);
      for (const c of campaigns) {
        try {
          created += await this.repeatCampaign(c);
        } catch (err) {
          this.logger.warn(`outreach repeat failed for campaign ${c.id}: ${String(err)}`);
        }
      }
    } catch (err) {
      this.logger.warn(`outreach repeat tick failed: ${String(err)}`);
    }
    return created;
  }

  private async repeatCampaign(c: VendorOutreachCampaignRow): Promise<number> {
    if (!c.repeatDays) return 0;
    const cutoff = new Date(Date.now() - c.repeatDays * DAY_MS);
    // Latest task per vendor in this campaign.
    const latest = (await this.db.execute(sql`
      SELECT DISTINCT ON (t.metadata->>'vendorId')
        t.metadata->>'vendorId' AS vendor_id, t.assigned_to_id, t.status::text AS status, t.completed_at
      FROM tasks t
      WHERE t.organization_id = ${c.organizationId} AND t.task_type = ${VENDOR_OUTREACH_TASK_TYPE}
        AND t.deleted_at IS NULL AND t.metadata->>'campaignId' = ${c.id}
      ORDER BY t.metadata->>'vendorId', t.created_at DESC
    `)) as unknown as Array<{ vendor_id: string; assigned_to_id: string | null; status: string; completed_at: string | Date | null }>;
    const due = latest.filter(
      (r) =>
        r.vendor_id &&
        (r.status === 'done' || r.status === 'skipped') &&
        r.completed_at &&
        new Date(r.completed_at).getTime() <= cutoff.getTime(),
    );
    if (!due.length) return 0;
    const { eligible } = await this.eligibility(c.organizationId, due.map((r) => r.vendor_id));
    if (!eligible.length) return 0;
    // Only people who can still open the Vendors page get a repeat task (pages can change later).
    const previous = due.map((r) => r.assigned_to_id).filter((id): id is string => !!id);
    const campaignAssignees = Array.isArray(c.assigneeIds) ? c.assigneeIds : [];
    const { allowed } = await this.vendorAssignees(c.organizationId, [...campaignAssignees, ...previous]);
    const canGet = new Set(allowed);
    const assignees = campaignAssignees.filter((id) => canGet.has(id));
    const assigneeOf = new Map(due.map((r) => [r.vendor_id, r.assigned_to_id]));
    const plan = eligible
      .map((vendor, i) => {
        const prev = assigneeOf.get(vendor.vendorId);
        return { vendor, userId: prev && canGet.has(prev) ? prev : assignees[i % Math.max(1, assignees.length)] };
      })
      .filter((p): p is { vendor: Eligible; userId: string } => !!p.userId);
    if (plan.length < eligible.length) {
      this.logger.warn(`Outreach campaign ${c.id}: ${eligible.length - plan.length} repeat task(s) skipped (no assignee with the Vendors page)`);
    }
    const span = c.dueAt ? Math.max(DAY_MS, c.dueAt.getTime() - c.createdAt.getTime()) : 3 * DAY_MS;
    const n = await this.insertTasks(c.organizationId, c, plan, {
      dueAt: new Date(Date.now() + span),
      priority: 'medium',
      via: 'ui',
      createdById: c.createdBy ?? null,
    });
    if (n && c.goal === 'catalogue') {
      await this.db
        .update(vendorProfiles)
        .set({ catalogueStatus: 'requested', updatedAt: new Date() })
        .where(and(eq(vendorProfiles.organizationId, c.organizationId), inArray(vendorProfiles.id, plan.map((p) => p.vendor.vendorId))));
    }
    if (n) this.logger.log(`Outreach campaign ${c.id}: ${n} repeat task(s) created`);
    return n;
  }
}
