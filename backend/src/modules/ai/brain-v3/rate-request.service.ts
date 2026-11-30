import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, desc, eq, gte, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { tasks } from '../../../core/database/schema/tasks.js';
import {
  RATE_REQUEST_TASK_TYPE,
  rateTaskDescription,
  rateTaskTitle,
  teamRatesBlock,
  type RateRequestDraft,
  type RateRequestSettings,
} from './rate-request.util.js';

/** The task side of a rate request (EscalationTaskService.createRateRequestTask). */
export interface RateTaskPort {
  createRateRequestTask(params: {
    organizationId: string;
    leadId: string;
    conversationId: string;
    assignedUserId?: string | null;
    title: string;
    description: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ id: string; created: boolean; assignedToId: string | null } | null>;
}

const TEAM_RATE_DAYS = 30;

/**
 * F4: raises rate requests after a live v3 reply (a task for the team, a line in the group the
 * business picked) and reads back what the team wrote on them, so that rate is a source for the
 * next turn. Never pauses the AI. Outside modules are found lazily (AiModule imports none).
 */
@Injectable()
export class BrainV3RateRequestService {
  private readonly logger = new Logger(BrainV3RateRequestService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async raise(
    port: RateTaskPort,
    input: {
      organizationId: string;
      leadId: string;
      conversationId: string;
      leadName: string | null;
      assignedUserId: string | null;
      turnId: string | null;
      settings: RateRequestSettings;
      requests: RateRequestDraft[];
    },
  ): Promise<{ taskIds: string[]; groupPinged: boolean }> {
    const taskIds: string[] = [];
    let groupPinged = false;
    for (const r of input.requests.slice(0, 3)) {
      const title = rateTaskTitle(r);
      const task = await port
        .createRateRequestTask({
          organizationId: input.organizationId,
          leadId: input.leadId,
          conversationId: input.conversationId,
          assignedUserId: input.assignedUserId,
          title,
          description: rateTaskDescription(r, input.leadName),
          metadata: {
            brainV3: true,
            turnId: input.turnId,
            productIds: r.productIds,
            quantity: r.quantity || null,
            city: r.city || null,
            use: r.use || null,
          },
        })
        .catch((err: any) => {
          this.logger.warn(`[BrainV3] rate request task failed: ${err?.message || err}`);
          return null;
        });
      if (!task) continue;
      taskIds.push(task.id);
      if (task.created && input.settings.groupId)
        groupPinged = (await this.pingGroup(input.organizationId, input.settings.groupId, {
          title,
          customer: input.leadName,
        })) || groupPinged;
    }
    return { taskIds, groupPinged };
  }

  /** One short line in the group the business picked; false when it could not be queued. */
  private async pingGroup(
    organizationId: string,
    groupId: string,
    p: { title: string; customer: string | null },
  ): Promise<boolean> {
    try {
      const [{ TaskEngineNotifierService }, { GroupBotLanguageService }, { bt }] = await Promise.all([
        import('../../task-engine/task-engine-notifier.service.js'),
        import('../../block-bot/group-bot-language.service.js'),
        import('../../block-bot/group-bot-lang.js'),
      ]);
      const notifier = this.moduleRef.get(TaskEngineNotifierService, { strict: false });
      const language = this.moduleRef.get(GroupBotLanguageService, { strict: false });
      if (!notifier) return false;
      const what = p.title.replace(/^Rate needed:\s*/i, '');
      const text = language
        ? await language.run(organizationId, { groupId }, async () =>
            bt('brainV3.rateRequest.group', { what, customer: p.customer || '-' }),
          )
        : bt('brainV3.rateRequest.group', { what, customer: p.customer || '-' });
      return (await notifier.postToGroup(organizationId, groupId, text)) === 'queued';
    } catch (err: any) {
      this.logger.warn(`[BrainV3] rate request group line failed: ${err?.message || err}`);
      return false;
    }
  }

  /** What the team wrote on this lead's rate requests (last 30 days), as a prompt block; '' when none. */
  async teamRates(organizationId: string, leadId: string): Promise<string> {
    const since = new Date(Date.now() - TEAM_RATE_DAYS * 86400_000);
    const rows = await this.database.db
      .select({
        title: tasks.title,
        metadata: tasks.metadata,
        completedReason: tasks.completedReason,
        updatedAt: tasks.updatedAt,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.leadId, leadId),
          eq(tasks.taskType, RATE_REQUEST_TASK_TYPE),
          isNull(tasks.deletedAt),
          gte(tasks.createdAt, since),
        ),
      )
      .orderBy(desc(tasks.updatedAt))
      .limit(10);
    return teamRatesBlock(
      rows.map((r) => ({
        title: r.title,
        remarks: (r.metadata as Record<string, unknown> | null)?.remarks as string | undefined,
        completedReason: r.completedReason,
        at: r.updatedAt,
      })),
    );
  }
}
