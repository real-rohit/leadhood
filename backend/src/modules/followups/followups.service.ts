import { isVendorOrStopLabelled } from '../vendors/vendor-guard.js';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Logger,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import {
  leadFollowups,
  followupRules,
  leads,
  leadStages,
} from '../../core/database/schema/leads.js';
import { conversations } from '../../core/database/schema/conversations.js';
import {
  eq,
  and,
  lt,
  gt,
  gte,
  desc,
  asc,
  isNull,
  sql,
  or,
  inArray,
  ilike,
} from 'drizzle-orm';
import { Queue } from 'bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import {
  assignedUserCondition,
  canAccessAssignedUser,
  RequestScope,
  resolveTeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import { jitteredRequeueDueAt } from './utils/followup-dispatch.util.js';
import { InboxService } from '../inbox/inbox.service.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { OnEvent } from '@nestjs/event-emitter';
import { resolveFollowupGateForConversation } from '../../shared/utils/instance-ai-mode.util.js';
import { parseClientDateTime } from '../../shared/utils/client-datetime.util.js';
import { FollowupCampaignsService } from './followup-campaigns.service.js';
import {
  OPEN_LEAD_WITH_CHAT,
  OTHER_FOLLOWUP_PLANNED,
  RULE_TRIGGERS,
  ruleTriggerParts,
} from './utils/followup-rule-trigger.util.js';
import { isSellMode } from '../ai/services/orchestration-v2/customer-type-mode.util.js';
import { customerTypeModeForLead } from '../ai/services/segment-playbooks/customer-type-mode.query.js';
import {
  loadOrgTimezone,
  zonedDayStart,
} from '../../shared/utils/org-timezone.util.js';

@Injectable()
export class FollowupsService {
  constructor(
    private readonly db: DatabaseService,
    @InjectQueue('followups') private readonly followupsQueue: Queue,
    @Inject(forwardRef(() => InboxService))
    private readonly inboxService: InboxService,
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly escalationTasks: EscalationTaskService,
    @Inject(forwardRef(() => FollowupCampaignsService))
    private readonly campaignsService: FollowupCampaignsService,
  ) {}

  /**
   * Ensures the caller may only touch a follow-up whose lead is in their tree.
   */
  private async assertFollowupAccess(
    organizationId: string,
    followupId: string,
    scope?: RequestScope,
  ): Promise<void> {
    if (!scope) return;

    const [row] = await this.db.db
      .select({
        assignedUserId: leads.assignedUserId,
        conversationId: leadFollowups.conversationId,
        leadConversationId: leads.conversationId,
      })
      .from(leadFollowups)
      .innerJoin(leads, eq(leads.id, leadFollowups.leadId))
      .where(
        and(
          eq(leadFollowups.id, followupId),
          eq(leadFollowups.organizationId, organizationId),
        ),
      )
      .limit(1);

    if (!row) {
      throw new NotFoundException('Follow-up not found');
    }

    const teamScope = await resolveTeamDataScope(
      this.db.db,
      organizationId,
      scope,
    );
    if (canAccessAssignedUser(teamScope, row.assignedUserId)) {
      return;
    }

    const convId = (row.conversationId || row.leadConversationId || '').trim();
    if (convId) {
      const [conv] = await this.db.db
        .select({ assignedUserId: conversations.assignedUserId })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, convId),
            eq(conversations.organizationId, organizationId),
            isNull(conversations.deletedAt),
          ),
        )
        .limit(1);
      if (conv && canAccessAssignedUser(teamScope, conv.assignedUserId)) {
        return;
      }
    }

    throw new ForbiddenException('You do not have access to this follow-up');
  }

  /** Verifies the caller can see the lead (or its conversation) before creating a follow-up. */
  private async assertLeadOwnership(
    organizationId: string,
    leadId: string,
    scope?: RequestScope,
    conversationId?: string | null,
  ): Promise<void> {
    if (!scope) return;

    const [lead] = await this.db.db
      .select({
        assignedUserId: leads.assignedUserId,
        conversationId: leads.conversationId,
      })
      .from(leads)
      .where(
        and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)),
      )
      .limit(1);

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    const teamScope = await resolveTeamDataScope(
      this.db.db,
      organizationId,
      scope,
    );
    if (canAccessAssignedUser(teamScope, lead.assignedUserId)) {
      return;
    }

    // Inbox often assigns the conversation while the lead stays unassigned (or
    // on another user). Allow FU if the caller can access the linked thread.
    const convId = (conversationId || lead.conversationId || '').trim();
    if (convId) {
      const [conv] = await this.db.db
        .select({ assignedUserId: conversations.assignedUserId })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, convId),
            eq(conversations.organizationId, organizationId),
            isNull(conversations.deletedAt),
          ),
        )
        .limit(1);
      if (conv && canAccessAssignedUser(teamScope, conv.assignedUserId)) {
        return;
      }
    }

    throw new ForbiddenException('You do not have access to this lead');
  }

  async getFollowups(
    organizationId: string,
    view: 'today' | 'upcoming' | 'past' | 'all',
    scope?: RequestScope,
    search?: string,
  ) {
    // Follow-ups of deleted leads are not shown (the lead page is gone too).
    const conditions = [eq(leadFollowups.organizationId, organizationId), isNull(leads.deletedAt)];

    const teamScope = await resolveTeamDataScope(
      this.db.db,
      organizationId,
      scope,
    );
    const teamCond = assignedUserCondition(leads.assignedUserId, teamScope);
    if (teamCond) {
      const scopedLeadIds = this.db.db
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.organizationId, organizationId), teamCond));
      conditions.push(sql`${leadFollowups.leadId} in ${scopedLeadIds}`);
    }

    const searchTerm = (search || '').trim();
    if (searchTerm) {
      const pattern = `%${searchTerm.replace(/[%_]/g, '')}%`;
      conditions.push(
        or(
          ilike(leads.name, pattern),
          ilike(leads.phone, pattern),
          ilike(leadFollowups.subject, pattern),
          ilike(leadFollowups.plannedMessage, pattern),
        )!,
      );
    }

    if (view === 'today' || view === 'upcoming') {
      // End of today in the org's timezone (the server runs in UTC).
      const tomorrowStart = zonedDayStart(
        new Date(),
        await loadOrgTimezone(this.db.db, organizationId),
        1,
      );
      conditions.push(
        view === 'today'
          ? lt(leadFollowups.dueAt, tomorrowStart)
          : gte(leadFollowups.dueAt, tomorrowStart),
      );
      conditions.push(eq(leadFollowups.status, 'scheduled'));
    }

    let query: any = this.db.db
      .select({
        id: leadFollowups.id,
        organizationId: leadFollowups.organizationId,
        leadId: leadFollowups.leadId,
        conversationId: leadFollowups.conversationId,
        assignedToId: leadFollowups.assignedToId,
        type: leadFollowups.type,
        status: leadFollowups.status,
        subject: leadFollowups.subject,
        plannedMessage: leadFollowups.plannedMessage,
        aiRationale: leadFollowups.aiRationale,
        dueAt: leadFollowups.dueAt,
        completedAt: leadFollowups.completedAt,
        snoozedUntil: leadFollowups.snoozedUntil,
        outcome: leadFollowups.outcome,
        createdAt: leadFollowups.createdAt,
        updatedAt: leadFollowups.updatedAt,
        lead: {
          id: leads.id,
          name: leads.name,
          phone: leads.phone,
          value: leads.value,
          conversationId: leads.conversationId,
          stageName: leadStages.name,
          customerType: sql<string | null>`(
            SELECT seg.label FROM nurture_segments seg WHERE seg.id = ${leads.segmentId} LIMIT 1
          )`,
          channel: sql<string>`COALESCE(
            (
              SELECT m.metadata->>'channel'
              FROM messages m
              WHERE m.conversation_id = ${leads.conversationId}
                AND m.metadata->>'channel' IN ('whatsapp', 'instagram', 'messenger')
              ORDER BY m.created_at DESC
              LIMIT 1
            ),
            'whatsapp'
          )`,
        },
      })
      .from(leadFollowups)
      .innerJoin(leads, eq(leadFollowups.leadId, leads.id))
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(and(...conditions));

    if (view === 'today' || view === 'upcoming') {
      query = query.orderBy(asc(leadFollowups.dueAt));
    } else if (view === 'past') {
      query = query.orderBy(desc(leadFollowups.updatedAt));
    }

    const results = await query;

    // Filter past in JS to avoid complex Drizzle `notInArray` for now, or use SQL operator
    if (view === 'past') {
      return (results as any[]).filter((f: any) =>
        ['completed', 'cancelled', 'sent', 'responded'].includes(f.status),
      );
    }

    return results;
  }

  async getFollowup(organizationId: string, id: string, scope?: RequestScope) {
    await this.assertFollowupAccess(organizationId, id, scope);
    const result = await this.db.db
      .select()
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.id, id),
          eq(leadFollowups.organizationId, organizationId),
        ),
      )
      .limit(1);

    if (result.length === 0) throw new NotFoundException('Follow-up not found');
    return result[0];
  }

  async hasPendingFollowup(organizationId: string, leadId: string) {
    const result = await this.db.db
      .select()
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.organizationId, organizationId),
          eq(leadFollowups.leadId, leadId),
          eq(leadFollowups.status, 'scheduled'),
        ),
      )
      .limit(1);

    return result.length > 0;
  }

  private readonly logger = new Logger(FollowupsService.name);

  async scheduleFollowupWithQueue(
    organizationId: string,
    data: {
      leadId: string;
      conversationId?: string | null;
      type: 'ai_initiated' | 'human_initiated' | 'rule_triggered';
      subject: string;
      plannedMessage: string | null;
      aiRationale: string;
      dueAt: Date;
      campaignId?: string | null;
      marketingMaterialId?: string | null;
      /** Follow-up rule that made it (followup-rules-engine.service.ts). */
      triggeredByRuleId?: string | null;
    },
  ) {
    // Check if the lead is in a won or lost stage
    const [lead] = await this.db.db
      .select({ stageName: leadStages.name })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(eq(leads.id, data.leadId))
      .limit(1);

    if (
      lead?.stageName?.toLowerCase().includes('won') ||
      lead?.stageName?.toLowerCase().includes('lost')
    ) {
      this.logger.warn(
        `Skipping scheduling followup for lead ${data.leadId} because it is in a won/lost stage.`,
      );
      return null;
    }

    // Vendors / suppliers (customer type in collect or ignore mode) get no automatic sales
    // follow-ups; an agent's own next-follow-up date is still honoured.
    if (data.type !== 'human_initiated') {
      const mode = await customerTypeModeForLead(this.db, organizationId, data.leadId);
      if (!isSellMode(mode)) {
        this.logger.log(
          `Skipping auto followup for lead ${data.leadId}: customer type mode is "${mode}".`,
        );
        return null;
      }
      // Vendor label / tag / vendor customer type, or an AI stop label on the chat: no nudges.
      const guard = await isVendorOrStopLabelled(this.db, organizationId, {
        leadId: data.leadId,
        conversationId: data.conversationId ?? null,
      });
      if (guard.blocked) {
        this.logger.log(`Skipping auto followup for lead ${data.leadId}: ${guard.reason}.`);
        return null;
      }
    }

    if (data.type !== 'human_initiated' && data.conversationId) {
      const gate = await resolveFollowupGateForConversation(
        this.db,
        data.conversationId,
      );
      if (!gate.followupsEnabled) {
        this.logger.log(
          `Skipping auto followup for lead ${data.leadId}: follow-ups are off on the WhatsApp instance.`,
        );
        return null;
      }
    }

    // At-most-one scheduled FU: cancel any existing scheduled rows + BullMQ jobs
    const existingScheduled = await this.db.db
      .select({ id: leadFollowups.id })
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.leadId, data.leadId),
          eq(leadFollowups.organizationId, organizationId),
          eq(leadFollowups.status, 'scheduled'),
        ),
      );
    for (const row of existingScheduled) {
      await this.db.db
        .update(leadFollowups)
        .set({
          status: 'cancelled',
          outcome: 'Superseded by newer scheduled follow-up',
          updatedAt: new Date(),
        })
        .where(eq(leadFollowups.id, row.id));
      try {
        const job = await this.followupsQueue.getJob(`followup-${row.id}`);
        if (job) await job.remove();
      } catch {
        // queue may be unavailable
      }
    }

    const [followup] = await this.db.db
      .insert(leadFollowups)
      .values({
        organizationId,
        leadId: data.leadId,
        conversationId: data.conversationId || null,
        type: data.type,
        status: 'scheduled',
        subject: data.subject,
        plannedMessage: data.plannedMessage,
        aiRationale: data.aiRationale,
        dueAt: data.dueAt,
        campaignId: data.campaignId || null,
        marketingMaterialId: data.marketingMaterialId || null,
        triggeredByRuleId: data.triggeredByRuleId || null,
      })
      .returning();

    const delayMs = Math.max(0, new Date(data.dueAt).getTime() - Date.now());
    await this.followupsQueue.add(
      'process-delayed-followup',
      {
        followupId: followup.id,
        organizationId,
        leadId: data.leadId,
        conversationId: data.conversationId || '',
      },
      { delay: delayMs, jobId: `followup-${followup.id}` },
    );

    await this.refreshNfdCache(data.leadId);

    if (data.type === 'human_initiated') {
      try {
        await this.syncHumanInitiatedFollowupTask({
          organizationId,
          leadId: data.leadId,
          conversationId: data.conversationId || null,
          followupId: followup.id,
          subject: data.subject,
          dueAt: data.dueAt,
        });
      } catch (err: any) {
        this.logger.warn(
          `Failed to sync follow-up task for lead ${data.leadId}: ${err?.message}`,
        );
      }
      try {
        await this.inboxService.syncStaleReminderToDueAt(
          organizationId,
          data.conversationId,
          data.leadId,
          data.dueAt,
        );
      } catch (err: any) {
        this.logger.warn(
          `Failed to sync stale reminder to NFD for lead ${data.leadId}: ${err?.message}`,
        );
      }
    }

    return followup;
  }

  /**
   * Future NFDs stay off the task list until due. Due/overdue dates open now.
   */
  private async syncHumanInitiatedFollowupTask(params: {
    organizationId: string;
    leadId: string;
    conversationId: string | null;
    followupId?: string;
    subject?: string | null;
    dueAt: Date;
  }) {
    const [leadRow] = await this.db.db
      .select({
        name: leads.name,
        assignedUserId: leads.assignedUserId,
      })
      .from(leads)
      .where(eq(leads.id, params.leadId))
      .limit(1);

    let assignedUserId = leadRow?.assignedUserId || null;
    if (params.conversationId) {
      const [convRow] = await this.db.db
        .select({ assignedUserId: conversations.assignedUserId })
        .from(conversations)
        .where(eq(conversations.id, params.conversationId))
        .limit(1);
      assignedUserId = convRow?.assignedUserId || assignedUserId;
    }

    await this.escalationTasks.ensureScheduledFollowupTask({
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      assignedUserId,
      leadName: leadRow?.name || 'Lead',
      followupId: params.followupId,
      subject: params.subject,
      dueAt: params.dueAt,
    });
  }

  /**
   * Phase 3N P0.4 — keep leads.nfd_due_at aligned with earliest actionable FU
   * (scheduled, or snoozed with future due).
   */
  async refreshNfdCache(leadId: string): Promise<void> {
    const [nextFollowup] = await this.db.db
      .select({ dueAt: leadFollowups.dueAt })
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.leadId, leadId),
          or(
            eq(leadFollowups.status, 'scheduled'),
            and(
              eq(leadFollowups.status, 'snoozed'),
              gt(leadFollowups.dueAt, new Date()),
            ),
          ),
        ),
      )
      .orderBy(asc(leadFollowups.dueAt))
      .limit(1);

    await this.db.db
      .update(leads)
      .set({
        nfdDueAt: nextFollowup ? nextFollowup.dueAt : null,
        updatedAt: new Date(),
      })
      .where(eq(leads.id, leadId));
  }

  /**
   * Phase 3N P0.1 — replace cancel-only auto-heal.
   * Overdue scheduled FUs get a fresh due_at + BullMQ job; only ineligible leads are cancelled.
   */
  async requeueOverdueScheduledFollowups(options?: {
    overdueMinutes?: number;
    perRunCap?: number;
  }): Promise<{ scanned: number; requeued: number; cancelled: number }> {
    const overdueMinutes = options?.overdueMinutes ?? 60;
    const perRunCap = options?.perRunCap ?? 200;

    const overdueRows = await this.db.db.execute(sql`
      SELECT
        f.id AS "followupId",
        f.organization_id AS "organizationId",
        f.lead_id AS "leadId",
        COALESCE(f.conversation_id, l.conversation_id) AS "conversationId",
        f.due_at AS "dueAt",
        l.deleted_at AS "leadDeletedAt",
        c.blocked_at AS "blockedAt",
        c.deleted_at AS "conversationDeletedAt",
        LOWER(COALESCE(s.name, '')) AS "stageName"
      FROM lead_followups f
      JOIN leads l ON l.id = f.lead_id
      LEFT JOIN conversations c
        ON c.id = COALESCE(f.conversation_id, l.conversation_id)
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      WHERE f.status = 'scheduled'
        AND f.due_at < NOW() - (${overdueMinutes} || ' minutes')::interval
      ORDER BY f.due_at ASC
      LIMIT ${perRunCap}
    `);

    const rows = overdueRows as unknown as Array<{
      followupId: string;
      organizationId: string;
      leadId: string;
      conversationId: string | null;
      dueAt: Date;
      leadDeletedAt: Date | null;
      blockedAt: Date | null;
      conversationDeletedAt: Date | null;
      stageName: string;
    }>;

    let requeued = 0;
    let cancelled = 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const stage = String(row.stageName || '');
      const ineligible =
        row.leadDeletedAt != null ||
        row.blockedAt != null ||
        row.conversationDeletedAt != null ||
        stage === 'won' ||
        stage === 'lost';

      const jobId = `followup-${row.followupId}`;

      if (ineligible) {
        await this.db.db
          .update(leadFollowups)
          .set({
            status: 'cancelled',
            outcome: 'Auto-cancelled: lead no longer eligible for chase',
            updatedAt: new Date(),
          })
          .where(eq(leadFollowups.id, row.followupId));

        try {
          const existingJob = await this.followupsQueue.getJob(jobId);
          if (existingJob) await existingJob.remove();
        } catch {
          // queue may be unavailable — DB cancel still stands
        }

        await this.refreshNfdCache(row.leadId);
        cancelled++;
        continue;
      }

      const newDueAt = jitteredRequeueDueAt(i);
      await this.db.db
        .update(leadFollowups)
        .set({
          dueAt: newDueAt,
          updatedAt: new Date(),
        })
        .where(eq(leadFollowups.id, row.followupId));

      try {
        const existingJob = await this.followupsQueue.getJob(jobId);
        if (existingJob) await existingJob.remove();
      } catch {
        // proceed to add fresh job
      }

      const delayMs = Math.max(0, newDueAt.getTime() - Date.now());
      await this.followupsQueue.add(
        'process-delayed-followup',
        {
          followupId: row.followupId,
          organizationId: row.organizationId,
          leadId: row.leadId,
          conversationId: row.conversationId || '',
        },
        { delay: delayMs, jobId },
      );

      await this.refreshNfdCache(row.leadId);
      requeued++;
    }

    return { scanned: rows.length, requeued, cancelled };
  }

  async createAiInitiatedFollowup(data: {
    organizationId: string;
    leadId: string;
    conversationId?: string;
    subject: string;
    aiRationale: string;
    dueAt: Date;
    plannedMessage: string | null;
    campaignId?: string | null;
  }) {
    return this.scheduleFollowupWithQueue(data.organizationId, {
      leadId: data.leadId,
      conversationId: data.conversationId,
      type: 'ai_initiated',
      subject: data.subject,
      aiRationale: data.aiRationale,
      dueAt: data.dueAt,
      plannedMessage: data.plannedMessage,
      campaignId: data.campaignId,
    });
  }

  async createFollowup(
    organizationId: string,
    data: any,
    scope?: RequestScope,
  ) {
    await this.assertLeadOwnership(
      organizationId,
      data.leadId,
      scope,
      data.conversationId,
    );
    const [lead] = await this.db.db
      .select({ conversationId: leads.conversationId })
      .from(leads)
      .where(eq(leads.id, data.leadId))
      .limit(1);

    const dueAt = parseClientDateTime(data.dueAt);
    if (!dueAt) {
      throw new BadRequestException('Invalid follow-up date');
    }

    if (
      data.type !== undefined &&
      data.type !== 'ai_initiated' &&
      data.type !== 'human_initiated'
    ) {
      throw new BadRequestException('type must be ai_initiated or human_initiated');
    }
    // A chosen marketing material means the AI sends it, so default to an AI follow-up.
    let material: { id: string; name: string } | null = null;
    if (data.marketingMaterialId) {
      [material] = await this.db.db
        .select({ id: marketingMaterials.id, name: marketingMaterials.name })
        .from(marketingMaterials)
        .where(
          and(
            eq(marketingMaterials.id, String(data.marketingMaterialId)),
            eq(marketingMaterials.organizationId, organizationId),
          ),
        )
        .limit(1);
      if (!material) throw new BadRequestException('Marketing material not found');
    }

    const followup = await this.scheduleFollowupWithQueue(organizationId, {
      leadId: data.leadId,
      conversationId: data.conversationId || lead?.conversationId || null,
      type: data.type || (material ? 'ai_initiated' : 'human_initiated'),
      marketingMaterialId: material?.id ?? null,
      subject: data.subject || (material ? `Share: ${material.name}` : data.subject),
      plannedMessage: data.plannedMessage,
      aiRationale: data.aiRationale,
      dueAt,
    });

    if (!followup) {
      throw new BadRequestException(
        'Cannot schedule follow-up for a lead in won/lost stage (or follow-ups are disabled on this WhatsApp number)',
      );
    }

    return followup;
  }

  /**
   * Push a due automated follow-up to a later time (follow-up-fix 2026-10-05: agent is talking to the
   * customer / daily limit). Called from inside the worker while this follow-up's job is active, so the
   * new run gets its own job id instead of replacing the active one.
   */
  async deferFollowup(
    organizationId: string,
    followupId: string,
    dueAt: Date,
    note: string,
  ): Promise<void> {
    const [updated] = await this.db.db
      .update(leadFollowups)
      .set({ dueAt, outcome: note.slice(0, 100), updatedAt: new Date() })
      .where(and(eq(leadFollowups.id, followupId), eq(leadFollowups.organizationId, organizationId)))
      .returning();
    if (!updated) return;
    await this.followupsQueue.add(
      'process-delayed-followup',
      {
        followupId: updated.id,
        organizationId,
        leadId: updated.leadId,
        conversationId: updated.conversationId || '',
      },
      { delay: Math.max(0, dueAt.getTime() - Date.now()), jobId: `followup-${updated.id}-d${Date.now()}` },
    );
    await this.refreshNfdCache(updated.leadId);
  }

  async updateFollowup(
    organizationId: string,
    id: string,
    data: any,
    scope?: RequestScope,
  ) {
    await this.assertFollowupAccess(organizationId, id, scope);
    const parsedDueAt = data.dueAt
      ? parseClientDateTime(data.dueAt)
      : undefined;
    const result = await this.db.db
      .update(leadFollowups)
      .set({
        ...data,
        ...(parsedDueAt ? { dueAt: parsedDueAt } : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(leadFollowups.id, id),
          eq(leadFollowups.organizationId, organizationId),
        ),
      )
      .returning();

    if (result.length === 0) throw new NotFoundException('Follow-up not found');

    const updated = result[0];

    // If dueAt is updated and followup status is still scheduled, reschedule the BullMQ job
    if (data.dueAt && updated.status === 'scheduled') {
      const dueAt = parsedDueAt || updated.dueAt;
      try {
        const jobId = `followup-${updated.id}`;
        const existingJob = await this.followupsQueue.getJob(jobId);
        if (existingJob) {
          await existingJob.remove();
        }
        const delayMs = Math.max(0, dueAt.getTime() - Date.now());
        await this.followupsQueue.add(
          'process-delayed-followup',
          {
            followupId: updated.id,
            organizationId,
            leadId: updated.leadId,
            conversationId: updated.conversationId || '',
          },
          { delay: delayMs, jobId },
        );
      } catch (err) {
        // Safe skip if redis/queue fails
      }

      if (updated.type === 'human_initiated') {
        try {
          await this.syncHumanInitiatedFollowupTask({
            organizationId,
            leadId: updated.leadId,
            conversationId: updated.conversationId || null,
            followupId: updated.id,
            subject: updated.subject,
            dueAt,
          });
        } catch {
          // Safe skip if task sync fails
        }
        try {
          await this.inboxService.syncStaleReminderToDueAt(
            organizationId,
            updated.conversationId,
            updated.leadId,
            dueAt,
          );
        } catch {
          // Safe skip if reminder sync fails
        }
      }
    }

    // Phase 3N P0.4 — status / due changes must refresh NFD
    if (data.status !== undefined || data.dueAt !== undefined) {
      await this.refreshNfdCache(updated.leadId);
    }

    return updated;
  }

  async completeFollowup(
    organizationId: string,
    id: string,
    outcome?: string,
    scope?: RequestScope,
  ) {
    return this.updateFollowup(
      organizationId,
      id,
      {
        status: 'completed',
        outcome,
        completedAt: new Date(),
      },
      scope,
    );
  }

  async snoozeFollowup(
    organizationId: string,
    id: string,
    snoozeHours: number,
    scope?: RequestScope,
  ) {
    await this.getFollowup(organizationId, id, scope);
    const newDue = new Date();
    newDue.setHours(newDue.getHours() + snoozeHours);

    return this.updateFollowup(
      organizationId,
      id,
      {
        status: 'snoozed',
        snoozedUntil: newDue,
        dueAt: newDue,
      },
      scope,
    );
  }

  async deleteFollowup(
    organizationId: string,
    id: string,
    scope?: RequestScope,
  ) {
    await this.updateFollowup(
      organizationId,
      id,
      { status: 'cancelled' },
      scope,
    );
    return { success: true };
  }

  // --- RULES ---

  async getRules(organizationId: string) {
    return this.db.db
      .select()
      .from(followupRules)
      .where(eq(followupRules.organizationId, organizationId))
      .orderBy(asc(followupRules.priority));
  }

  /**
   * The fields a rule may set (the web form and MCP send the same). Switching a rule on stamps
   * live_since = now (the engine acts only on events after it); switching it off clears it.
   */
  private ruleInput(data: any, isNew: boolean): Partial<typeof followupRules.$inferInsert> {
    const d = data && typeof data === 'object' ? data : {};
    const out: Partial<typeof followupRules.$inferInsert> = {};
    if (d.ruleName !== undefined) {
      const name = String(d.ruleName ?? '').trim().slice(0, 255);
      if (!name) throw new BadRequestException('ruleName is required');
      out.ruleName = name;
    } else if (isNew) throw new BadRequestException('ruleName is required');
    if (d.triggerCondition !== undefined) {
      const c = String(d.triggerCondition ?? '').trim();
      if (!(RULE_TRIGGERS as readonly string[]).includes(c))
        throw new BadRequestException(`triggerCondition must be one of ${RULE_TRIGGERS.join(', ')}`);
      out.triggerCondition = c;
    } else if (isNew) throw new BadRequestException('triggerCondition is required');
    if (d.triggerValue !== undefined)
      out.triggerValue =
        d.triggerValue && typeof d.triggerValue === 'object' && !Array.isArray(d.triggerValue)
          ? d.triggerValue
          : {};
    if (d.delayHours !== undefined) {
      const h = Number(d.delayHours);
      if (!Number.isFinite(h) || h < 0 || h > 24 * 90)
        throw new BadRequestException('delayHours must be between 0 and 2160');
      out.delayHours = Math.round(h);
    }
    if (d.messageTemplate !== undefined)
      out.messageTemplate = d.messageTemplate === null ? null : String(d.messageTemplate).slice(0, 2000);
    if (typeof d.aiAssisted === 'boolean') out.aiAssisted = d.aiAssisted;
    if (typeof d.isActive === 'boolean') out.isActive = d.isActive;
    if (d.priority !== undefined && Number.isFinite(Number(d.priority)))
      out.priority = Math.round(Number(d.priority));
    return out;
  }

  async createRule(organizationId: string, data: any) {
    const input = this.ruleInput(data, true);
    const active = input.isActive !== false;
    const result = await this.db.db
      .insert(followupRules)
      .values({
        ...(input as typeof followupRules.$inferInsert),
        isActive: active,
        liveSince: active ? new Date() : null,
        organizationId,
      })
      .returning();
    return result[0];
  }

  async updateRule(organizationId: string, id: string, data: any) {
    const input = this.ruleInput(data, false);
    const [current] = await this.db.db
      .select({ isActive: followupRules.isActive, liveSince: followupRules.liveSince })
      .from(followupRules)
      .where(and(eq(followupRules.id, id), eq(followupRules.organizationId, organizationId)))
      .limit(1);
    if (!current) throw new NotFoundException('Rule not found');
    const active = input.isActive ?? current.isActive;
    // Saving an active rule that never ran (made before the engine) switches it on from now.
    const liveSince = active ? (current.liveSince ?? new Date()) : null;
    const result = await this.db.db
      .update(followupRules)
      .set({
        ...input,
        liveSince,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(followupRules.id, id),
          eq(followupRules.organizationId, organizationId),
        ),
      )
      .returning();

    if (result.length === 0) throw new NotFoundException('Rule not found');
    return result[0];
  }

  async deleteRule(organizationId: string, id: string) {
    const result = await this.db.db
      .delete(followupRules)
      .where(
        and(
          eq(followupRules.id, id),
          eq(followupRules.organizationId, organizationId),
        ),
      )
      .returning();

    if (result.length === 0) throw new NotFoundException('Rule not found');
    return { success: true };
  }

  /**
   * Rule preview ("Test rule"): open leads with a chat whose trigger matches right now, at least
   * delayHours ago (the same trigger SQL the engine runs, utils/followup-rule-trigger.util.ts), with
   * up to 5 of them; leads whose next touch an agent, a campaign or another rule already owns are
   * left out, as the engine does. Once switched on, the engine follows up only on events after that moment, so
   * this is "who it would reach if it had been on". custom_ai is left to the AI agent: count 0.
   */
  async testRule(
    organizationId: string,
    condition: string,
    value: unknown,
    delayHours?: number,
  ): Promise<{
    count: number;
    condition: string;
    sample: Array<{ id: string; name: string }>;
    note?: string;
  }> {
    if (condition === 'custom_ai')
      return {
        count: 0,
        condition,
        sample: [],
        note: 'custom_ai rules are followed by the AI agent itself; the rules engine schedules nothing for them.',
      };
    const t = ruleTriggerParts(condition, value);
    const hours =
      Number.isFinite(Number(delayHours)) && Number(delayHours) >= 0 ? Number(delayHours) : 24;
    const inner = sql`SELECT l.id, l.name, l.updated_at, ${t.eventAt} AS event_at
      FROM leads l LEFT JOIN lead_stages s ON s.id = l.stage_id
      WHERE l.organization_id = ${organizationId} AND ${OPEN_LEAD_WITH_CHAT} AND ${t.extra}
        AND NOT ${OTHER_FOLLOWUP_PLANNED}`;
    const where = sql`x.event_at IS NOT NULL AND x.event_at <= now() - make_interval(hours => ${hours})`;
    const [countRows, sampleRows] = await Promise.all([
      this.db.db.execute(sql`SELECT count(*)::int AS n FROM (${inner}) x WHERE ${where}`),
      this.db.db.execute(sql`SELECT x.id, x.name FROM (${inner}) x WHERE ${where}
        ORDER BY x.event_at DESC LIMIT 5`),
    ]);
    const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
    return {
      count: Number(rowsOf(countRows)[0]?.n) || 0,
      condition,
      sample: rowsOf(sampleRows).map((r) => ({ id: String(r.id), name: String(r.name ?? '') })),
    };
  }

  // --- AI INSIGHTS ---

  async getAIInsights(organizationId: string) {
    // Get top leads that have a next_action in aiMemory, but no pending scheduled followup
    const result = await this.db.db.execute(sql`
      SELECT l.id, l.name, l.company, l.value, l.ai_memory->>'next_action' as next_action
      FROM leads l
      LEFT JOIN lead_followups f ON f.lead_id = l.id AND f.status = 'scheduled'
      LEFT JOIN lead_stages s ON l.stage_id = s.id
      WHERE l.organization_id = ${organizationId}
        AND l.ai_memory->>'next_action' IS NOT NULL
        AND l.ai_memory->>'next_action' != ''
        AND f.id IS NULL
        AND (s.name IS NULL OR LOWER(s.name) NOT IN ('won', 'lost'))
      ORDER BY l.value DESC
      LIMIT 5
    `);
    return result;
  }

  @OnEvent('whatsapp.followups.enabled')
  async onWhatsappFollowupsEnabled(payload: {
    organizationId: string;
    providerInstanceId: string;
    minGapSeconds?: number | null;
  }): Promise<void> {
    if (!payload?.organizationId || !payload?.providerInstanceId) return;
    try {
      const queued = await this.resumeScheduledFollowupsForInstance(
        payload.organizationId,
        payload.providerInstanceId,
        payload.minGapSeconds,
      );
      if (queued > 0) {
        this.logger.log(
          `Resumed ${queued} parked follow-up(s) for instance ${payload.providerInstanceId}`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `Failed to resume follow-ups for ${payload.providerInstanceId}: ${err}`,
      );
    }
  }

  @OnEvent('whatsapp.followups.limits.changed')
  async onWhatsappFollowupLimitsChanged(payload: {
    organizationId: string;
    providerInstanceId: string;
    followupsEnabled: boolean;
  }): Promise<void> {
    if (!payload?.organizationId || !payload?.providerInstanceId) return;
    try {
      await this.campaignsService.trimAndRefillInstanceQuota(payload);
    } catch (err) {
      this.logger.warn(
        `Failed to rescale follow-up queue for ${payload.providerInstanceId}: ${err}`,
      );
    }
  }

  /**
   * Cancel scheduled follow-ups, drop their BullMQ jobs, and refresh NFD.
   */
  async cancelScheduledFollowups(
    organizationId: string,
    ids: string[],
    outcome: string,
  ): Promise<number> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (unique.length === 0) return 0;

    const rows = await this.db.db
      .select({ id: leadFollowups.id, leadId: leadFollowups.leadId })
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.organizationId, organizationId),
          eq(leadFollowups.status, 'scheduled'),
          inArray(leadFollowups.id, unique),
        ),
      );
    if (rows.length === 0) return 0;

    await this.db.db
      .update(leadFollowups)
      .set({
        status: 'cancelled',
        outcome,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(leadFollowups.organizationId, organizationId),
          inArray(
            leadFollowups.id,
            rows.map((row) => row.id),
          ),
        ),
      );

    for (const row of rows) {
      try {
        const job = await this.followupsQueue.getJob(`followup-${row.id}`);
        if (job) await job.remove();
      } catch (err: any) {
        this.logger.warn(
          `Failed to remove BullMQ job followup-${row.id}: ${err.message}`,
        );
      }
    }

    const leadIds = [...new Set(rows.map((row) => row.leadId))];
    if (leadIds.length > 0) {
      await this.db.db.execute(sql`
        UPDATE leads
        SET nfd_due_at = (
          SELECT lf.due_at
          FROM lead_followups lf
          WHERE lf.lead_id = leads.id
            AND (
              lf.status = 'scheduled'
              OR (lf.status = 'snoozed' AND lf.due_at > now())
            )
          ORDER BY lf.due_at ASC
          LIMIT 1
        ),
        updated_at = now()
        WHERE id IN (${sql.join(
          leadIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})
      `);
    }
    return rows.length;
  }

  /**
   * Re-queue scheduled follow-ups for a WhatsApp instance after the toggle is
   * turned back on. Overdue jobs are staggered so we do not dump them at once.
   */
  async resumeScheduledFollowupsForInstance(
    organizationId: string,
    providerInstanceId: string,
    minGapSeconds?: number | null,
  ): Promise<number> {
    const rows = await this.db.db.execute(sql`
      SELECT lf.id, lf.lead_id AS "leadId", lf.due_at AS "dueAt",
             COALESCE(lf.conversation_id, l.conversation_id) AS "conversationId"
      FROM lead_followups lf
      JOIN leads l ON l.id = lf.lead_id
      JOIN LATERAL (
        SELECT m.metadata->>'providerInstanceId' AS iid
        FROM messages m
        WHERE m.conversation_id = COALESCE(lf.conversation_id, l.conversation_id)
          AND m.deleted_at IS NULL
        ORDER BY m.created_at DESC
        LIMIT 1
      ) last_msg ON true
      WHERE lf.organization_id = ${organizationId}::uuid
        AND lf.status = 'scheduled'
        AND last_msg.iid = ${providerInstanceId}
      ORDER BY lf.due_at ASC
    `);

    const list = Array.from(
      rows as unknown as Array<{
        id: string;
        leadId: string;
        dueAt: Date | string;
        conversationId: string | null;
      }>,
    );

    const gapMs = Math.max(5, minGapSeconds ?? 20) * 1000;
    let queued = 0;
    let dueIndex = 0;

    for (const row of list) {
      const dueAt = new Date(row.dueAt);
      const overdue = dueAt.getTime() <= Date.now();
      const delayMs = overdue
        ? dueIndex * gapMs
        : Math.max(0, dueAt.getTime() - Date.now());
      if (overdue) dueIndex += 1;

      try {
        const existing = await this.followupsQueue.getJob(`followup-${row.id}`);
        if (existing) await existing.remove();
      } catch {
        // job may not exist
      }

      await this.followupsQueue.add(
        'process-delayed-followup',
        {
          followupId: row.id,
          organizationId,
          leadId: row.leadId,
          conversationId: row.conversationId || '',
        },
        { delay: delayMs, jobId: `followup-${row.id}` },
      );
      queued += 1;
    }

    return queued;
  }
}
