import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import {
  ActionRegistryService,
  ActionRegistryStatus,
} from '../ai/services/lead-runtime/action-registry.service.js';
import { ActionExecutionMode } from '../ai/schemas/business-actions.schema.js';
import { FollowupsService } from './followups.service.js';
import { z } from 'zod';

@Injectable()
export class FollowupsActionRegistrar implements OnModuleInit {
  private readonly logger = new Logger(FollowupsActionRegistrar.name);

  constructor(
    private readonly actionRegistry: ActionRegistryService,
    private readonly followupsService: FollowupsService,
  ) {}

  onModuleInit() {
    this.logger.log('Registering Business Actions for FollowupsModule...');

    // SCHEDULE_FOLLOWUP
    this.actionRegistry.registerAction({
      actionType: 'SCHEDULE_FOLLOWUP',
      version: 1,
      executionMode: ActionExecutionMode.SYNC,
      status: ActionRegistryStatus.ACTIVE,
      moduleName: 'FollowupsModule',
      category: 'FOLLOWUP',
      examples: [
        'Schedule a followup call next week',
        'Remind me to check in tomorrow',
      ],
      description:
        'Schedules a followup for the lead at a specific date and time.',
      payloadSchema: z.object({
        scheduledAt: z.string().datetime(),
        notes: z.string().optional(),
        type: z
          .enum(['CALL', 'EMAIL', 'WHATSAPP', 'MEETING', 'OTHER'])
          .default('OTHER'),
      }),
      isAuthorizedForOrganization: async (orgId: string) => true,
      executor: async (payload, context) => {
        // An AI follow-up (createFollowup accepts only ai_initiated / human_initiated; the old
        // 'rule_triggered' was refused, so this action never scheduled anything). The goal engine is gone.
        await this.followupsService.createFollowup(context.organizationId, {
          leadId: context.leadId,
          dueAt: payload.scheduledAt,
          plannedMessage: payload.notes,
          type: 'ai_initiated',
          subject: payload.notes?.trim() ? payload.notes.trim().slice(0, 120) : 'Follow-up scheduled by the AI',
        });
      },
    });
  }
}
