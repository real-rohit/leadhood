import { Injectable, Logger } from '@nestjs/common';
import { businessActionLogs } from '../../../../core/database/schema/business_action_logs.js';
import {
  ActionRegistryService,
  ActionExecutionContext,
} from './action-registry.service.js';
import {
  BusinessActionSnapshot,
  ActionExecutionMode,
} from '../../schemas/business-actions.schema.js';
import { z } from 'zod';
import { DatabaseService } from '../../../../core/database/database.service.js';

@Injectable()
export class BusinessActionDispatcherService {
  private readonly logger = new Logger(BusinessActionDispatcherService.name);

  constructor(
    private readonly registry: ActionRegistryService,
    private readonly db: DatabaseService,
  ) {}

  /**
   * Dispatches an array of action snapshots.
   */
  public async dispatchActions(
    actions: BusinessActionSnapshot[],
    context: ActionExecutionContext,
  ): Promise<void> {
    for (const action of actions) {
      if (action.executionMode === ActionExecutionMode.SYNC) {
        await this.executeSync(action, context);
      } else {
        await this.enqueueAsync(action, context);
      }
    }
  }

  private async executeSync(
    snapshot: BusinessActionSnapshot,
    context: ActionExecutionContext,
  ): Promise<void> {
    const actionDef = this.registry.getAction(snapshot.type, snapshot.version);

    // Log DISPATCHED before execution
    await this.logExecution(snapshot, context, 'ACTION_DISPATCHED');

    if (!actionDef) {
      this.logger.error(
        `Cannot execute action. Registry missing definition for ${snapshot.type} v${snapshot.version}`,
      );
      await this.logExecution(
        snapshot,
        context,
        'ACTION_FAILED',
        'Missing registry definition',
      );
      return;
    }

    try {
      // Validate payload against current schema (not snapshot schema) for runtime safety
      const validatedPayload = actionDef.payloadSchema.parse(snapshot.payload);

      // Execute
      await actionDef.executor(validatedPayload, context);

      // Log Success
      await this.logExecution(snapshot, context, 'ACTION_SUCCESS');
    } catch (e: any) {
      let errorMessage = e.message;
      if (e instanceof z.ZodError) {
        errorMessage = `Payload validation failed: ${e.issues.map((err: any) => err.message).join(', ')}`;
      }
      this.logger.error(
        `Execution failed for ${snapshot.type} v${snapshot.version}`,
        e,
      );
      await this.logExecution(snapshot, context, 'ACTION_FAILED', errorMessage);
    }
  }

  private async enqueueAsync(
    snapshot: BusinessActionSnapshot,
    context: ActionExecutionContext,
  ): Promise<void> {
    // In a real implementation, this would push to a BullMQ queue
    this.logger.log(
      `Enqueuing async action ${snapshot.type} for execution via workers.`,
    );
    await this.logExecution(snapshot, context, 'ACTION_DISPATCHED');
  }

  private async logExecution(
    snapshot: BusinessActionSnapshot,
    context: ActionExecutionContext,
    status: 'ACTION_DISPATCHED' | 'ACTION_SUCCESS' | 'ACTION_FAILED',
    errorMessage?: string,
  ) {
    await this.db.db.insert(businessActionLogs).values({
      organizationId: context.organizationId,
      leadId: context.leadId,
      actionType: snapshot.type,
      version: snapshot.version.toString(),
      status: status,
      payload: snapshot.payload || {},
      errorDetails: errorMessage ? { message: errorMessage } : null,
    });
  }
}
