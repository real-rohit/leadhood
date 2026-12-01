import { Injectable, OnModuleInit, Logger, Optional } from '@nestjs/common';
import { LeadFieldsService } from './lead-fields/lead-fields.service.js';
import { buildLeadProfile, profileValueForRole } from './utils/lead-profile.util.js';
import {
  ActionRegistryService,
  ActionRegistryStatus,
} from '../ai/services/lead-runtime/action-registry.service.js';
import { ActionExecutionMode } from '../ai/schemas/business-actions.schema.js';
import { LeadsService } from './leads.service.js';
import { LeadStagesService } from './lead-stages.service.js';
import { FollowupsService } from '../followups/followups.service.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { z } from 'zod';
import { eq, and, desc } from 'drizzle-orm';
import { leadStates, leads, leadStages, leadFollowups } from '../../core/database/schema/leads.js';
import { applyHardHumanOwned } from '../ai/utils/closing-runtime.util.js';
import { setSalesMode } from '../ai/utils/sales-mode.util.js';
import { resolveFutureFollowupDueAt } from '../followups/utils/resolve-followup-due-at.util.js';

/** Re-exported for backward compatibility — moved to followups/utils, see that file's header. */
export { resolveFutureFollowupDueAt };

@Injectable()
export class LeadsActionRegistrar implements OnModuleInit {
  private readonly logger = new Logger(LeadsActionRegistrar.name);

  constructor(
    private readonly actionRegistry: ActionRegistryService,
    private readonly leadsService: LeadsService,
    private readonly leadStagesService: LeadStagesService,
    private readonly followupsService: FollowupsService,
    private readonly db: DatabaseService,
    @Optional() private readonly leadFields?: LeadFieldsService,
  ) {}

  onModuleInit() {
    this.logger.log('Registering Business Actions for LeadsModule...');

    // UPDATE_STAGE
    this.actionRegistry.registerAction({
      actionType: 'UPDATE_STAGE',
      version: 1,
      executionMode: ActionExecutionMode.SYNC,
      status: ActionRegistryStatus.ACTIVE,
      moduleName: 'LeadsModule',
      category: 'CRM',
      examples: ['Move lead to Qualified', 'Mark lead as Proposal Sent'],
      description: 'Moves a lead to a new pipeline stage.',
      payloadSchema: z.object({
        stageId: z.string().uuid(),
      }),
      isAuthorizedForOrganization: async (orgId: string) => true, // Available to all
      validateAssets: async (payload, orgId: string) => {
        // Find if the stage still exists for this organization
        return await this.leadStagesService.stageExists(orgId, payload.stageId);
      },
      executor: async (payload, context) => {
        await this.leadsService.update(
          context.organizationId,
          null,
          context.leadId,
          { stageId: payload.stageId },
        );
      },
    });

    // CAPTURE_OUTCOME
    this.actionRegistry.registerAction({
      actionType: 'CAPTURE_OUTCOME',
      version: 1,
      executionMode: ActionExecutionMode.SYNC,
      status: ActionRegistryStatus.ACTIVE,
      moduleName: 'LeadsModule',
      category: 'CRM',
      examples: ['Capture closing outcome'],
      description: 'Records the lead outcome (won / lost / future) and moves the lead to that stage.',
      payloadSchema: z.object({
        outcome: z.enum(['won', 'lost', 'future']).optional(),
        /** Customer-stated resume timing (ISO date or free text like "2 months"). */
        resumeAt: z.string().optional(),
        reason: z.string().optional(),
      }),
      isAuthorizedForOrganization: async (orgId: string) => true,
      executor: async (payload, context) => {
        let targetStageId: string | undefined;
        let actualOutcome = payload.outcome as
          | 'won'
          | 'lost'
          | 'future'
          | undefined;

        const [state] = await this.db.db
          .select({
            runtimeContext: leadStates.runtimeContext,
            extractedData: leadStates.extractedData,
            facts: leadStates.facts,
          })
          .from(leadStates)
          .where(eq(leadStates.leadId, context.leadId))
          .limit(1);

        if (!actualOutcome && state?.extractedData) {
          const data = state.extractedData as any;
          actualOutcome = data.closing_outcome || data.outcome;
          // Mid/closing defer → Future (park + nurture), not Lost
          if (
            !actualOutcome &&
            (data.commercial_decision === 'deferred' ||
              data.commercialDecision === 'deferred')
          ) {
            actualOutcome = 'future';
          }
        }

        // Won/Lost/Future land on the org's stage of that kind. With two stages of one kind
        // (Stone Expert has "Not Interested" and "Lost"), the later one is the outcome stage;
        // the earlier one is set by hand.
        if (actualOutcome) {
          const [stage] = await this.db.db
            .select({ id: leadStages.id })
            .from(leadStages)
            .where(
              and(
                eq(leadStages.organizationId, context.organizationId),
                eq(leadStages.kind, actualOutcome),
              ),
            )
            .orderBy(desc(leadStages.order))
            .limit(1);
          if (stage) targetStageId = stage.id;
        }

        if (!actualOutcome) {
          this.logger.warn(
            `CAPTURE_OUTCOME skipped for lead ${context.leadId}: no outcome in payload or extractedData`,
          );
          return;
        }

        if (actualOutcome === 'future') {
          if (targetStageId) {
            await this.leadsService.update(
              context.organizationId,
              null,
              context.leadId,
              { stageId: targetStageId },
            );
          }

          const ctx = { ...((state?.runtimeContext as any) || {}) };
          setSalesMode(ctx, 'nurturing');
          ctx.parkedForLater = true;
          ctx.parkedAt = new Date().toISOString();
          if (payload.reason) {
            ctx.nurtureParkReason = String(payload.reason).slice(0, 500);
          }
          // The customer's timeline as the AI / agent saved it (Lead Fields timeline role).
          const timeline = profileValueForRole(
            buildLeadProfile({
              facts: state?.facts as Record<string, unknown>,
              extractedData: state?.extractedData as Record<string, unknown>,
              index: await this.leadFields?.index(context.organizationId),
            }),
            'timeline',
          );
          const resumeHint =
            payload.resumeAt ||
            (typeof timeline === 'string' ? timeline : undefined) ||
            (state?.extractedData as any)?.next_step_when;
          if (typeof resumeHint === 'string' && resumeHint.trim()) {
            ctx.parkedUntilHint = resumeHint.trim().slice(0, 200);
          }
          await this.db.db
            .update(leadStates)
            .set({
              runtimeContext: ctx,
              updatedAt: new Date(),
            })
            .where(eq(leadStates.leadId, context.leadId));

          // Ensure NFD / follow-up
          const [leadInfo] = await this.db.db
            .select({ nfdDueAt: leads.nfdDueAt })
            .from(leads)
            .where(eq(leads.id, context.leadId))
            .limit(1);

          const hasScheduledNFD =
            leadInfo?.nfdDueAt &&
            new Date(leadInfo.nfdDueAt).getTime() > Date.now();

          if (!hasScheduledNFD) {
            const [pendingFu] = await this.db.db
              .select({ id: leadFollowups.id })
              .from(leadFollowups)
              .where(
                and(
                  eq(leadFollowups.leadId, context.leadId),
                  eq(leadFollowups.status, 'scheduled'),
                ),
              )
              .limit(1);

            if (!pendingFu) {
              const dueAt = resolveFutureFollowupDueAt(
                typeof resumeHint === 'string' ? resumeHint : undefined,
              );
              ctx.parkedUntil = dueAt.toISOString();
              await this.db.db
                .update(leadStates)
                .set({ runtimeContext: ctx, updatedAt: new Date() })
                .where(eq(leadStates.leadId, context.leadId));
              await this.followupsService.createFollowup(
                context.organizationId,
                {
                  leadId: context.leadId,
                  dueAt: dueAt.toISOString(),
                  type: 'rule_triggered',
                  subject: 'Future Nurture Followup',
                },
              );
            }
          }
        } else {
          // won/lost: move stage + human_owned. Follow-ups cancel via
          // leadsService.update → onLeadClosed. AI stays active unless escalated.
          if (targetStageId) {
            await this.leadsService.update(
              context.organizationId,
              null,
              context.leadId,
              { stageId: targetStageId },
            );
          }

          const ctx = (state?.runtimeContext as any) || {};
          applyHardHumanOwned(ctx);
          await this.db.db
            .update(leadStates)
            .set({ runtimeContext: { ...ctx } })
            .where(eq(leadStates.leadId, context.leadId));
        }
      },
    });

    // ADD_TAG
    this.actionRegistry.registerAction({
      actionType: 'ADD_TAG',
      version: 1,
      executionMode: ActionExecutionMode.SYNC,
      status: ActionRegistryStatus.ACTIVE,
      moduleName: 'LeadsModule',
      category: 'CRM',
      examples: ['Tag lead as VIP', 'Add the High Value tag'],
      description: 'Adds a tag to the lead.',
      payloadSchema: z.object({
        tag: z.string(),
      }),
      isAuthorizedForOrganization: async (orgId: string) => true,
      executor: async (payload, context) => {
        const lead = await this.leadsService.findOne(
          context.organizationId,
          context.leadId,
        );
        const tags = lead.tags || [];
        if (!tags.includes(payload.tag)) {
          await this.leadsService.update(
            context.organizationId,
            null,
            context.leadId,
            {
              tags: [...tags, payload.tag],
            },
          );
        }
      },
    });

    // REMOVE_TAG
    this.actionRegistry.registerAction({
      actionType: 'REMOVE_TAG',
      version: 1,
      executionMode: ActionExecutionMode.SYNC,
      status: ActionRegistryStatus.ACTIVE,
      moduleName: 'LeadsModule',
      category: 'CRM',
      examples: ['Remove the New Lead tag'],
      description: 'Removes a tag from the lead.',
      payloadSchema: z.object({
        tag: z.string(),
      }),
      isAuthorizedForOrganization: async (orgId: string) => true,
      executor: async (payload, context) => {
        const lead = await this.leadsService.findOne(
          context.organizationId,
          context.leadId,
        );
        const tags = lead.tags || [];
        if (tags.includes(payload.tag)) {
          await this.leadsService.update(
            context.organizationId,
            null,
            context.leadId,
            {
              tags: tags.filter((t) => t !== payload.tag),
            },
          );
        }
      },
    });

    // ASSIGN_AGENT
    this.actionRegistry.registerAction({
      actionType: 'ASSIGN_AGENT',
      version: 1,
      executionMode: ActionExecutionMode.SYNC,
      status: ActionRegistryStatus.ACTIVE,
      moduleName: 'LeadsModule',
      category: 'CRM',
      examples: ['Assign lead to human agent', 'Assign to sales rep'],
      description: 'Assigns the lead to a specific user/agent.',
      payloadSchema: z.object({
        userId: z.string().uuid(),
        reason: z.string().optional(),
      }),
      isAuthorizedForOrganization: async (orgId: string) => true,
      executor: async (payload, context) => {
        await this.leadsService.assign(
          context.organizationId,
          null,
          context.leadId,
          { userId: payload.userId },
        );
        if (payload.reason) {
          await this.leadsService.addNote(
            context.organizationId,
            null,
            context.leadId,
            {
              content: `Assigned to Agent. Reason: ${payload.reason}`,
            },
          );
        }
      },
    });

    // ADD_NOTE
    this.actionRegistry.registerAction({
      actionType: 'ADD_NOTE',
      version: 1,
      executionMode: ActionExecutionMode.SYNC,
      status: ActionRegistryStatus.ACTIVE,
      moduleName: 'LeadsModule',
      category: 'CRM',
      examples: ['Add a note about budget constraints'],
      description: 'Adds an internal note to the lead.',
      payloadSchema: z.object({
        content: z.string(),
      }),
      isAuthorizedForOrganization: async (orgId: string) => true,
      executor: async (payload, context) => {
        await this.leadsService.addNote(
          context.organizationId,
          null,
          context.leadId,
          {
            content: payload.content,
          },
        );
      },
    });
    // STOP_AI
    this.actionRegistry.registerAction({
      actionType: 'STOP_AI',
      version: 1,
      executionMode: ActionExecutionMode.SYNC,
      status: ActionRegistryStatus.ACTIVE,
      moduleName: 'LeadsModule',
      category: 'CRM',
      examples: ['Pause AI for this lead'],
      description:
        'Stops the AI from replying to further messages on this lead. The chat will remain unassigned unless specifically assigned to an agent.',
      payloadSchema: z.object({}), // No configuration needed
      isAuthorizedForOrganization: async (orgId: string) => true,
      executor: async (payload, context) => {
        await this.leadsService.updateAiStatus(
          context.organizationId,
          null,
          context.leadId,
          {
            aiStatus: 'paused_by_system',
          },
        );
      },
    });
  }
}
