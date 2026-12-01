import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { and, eq, isNull, isNotNull, lte, or } from 'drizzle-orm';
import { isUUID } from 'class-validator';
import { DatabaseService } from '../../core/database/database.service.js';
import { personalTaskReminders as reminders } from '../../core/database/schema/personal_task_reminders.js';
import { notifications } from '../../core/database/schema/notifications.js';
import { conversations } from '../../core/database/schema/conversations.js';
import {
  resolveTeamDataScope,
  canAccessAssignedUser,
} from '../../core/auth/rbac/scope.util.js';
import { FcmPushService } from '../notifications/fcm-push.service.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';

export type PersonalReminderInput = {
  ownerUserId?: string;
  clientId: string;
  title: string;
  description?: string;
  dueAt: string;
  conversationId?: string | null;
};

@Injectable()
export class PersonalTaskRemindersService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PersonalTaskRemindersService.name);
  private timer?: ReturnType<typeof setInterval>;
  private processing = false;
  constructor(
    private readonly database: DatabaseService,
    private readonly fcm: FcmPushService,
    private readonly realtime: RealtimeGateway,
  ) {}
  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true') return;
    this.timer = setInterval(() => void this.processDue(), 30_000);
    this.timer.unref();
    void this.processDue();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private view(row: typeof reminders.$inferSelect) {
    return {
      ...row,
      status: row.deletedAt ? 'done' : 'todo',
      priority: 'medium',
      assignedToId: row.userId,
      isPersonal: true,
    };
  }
  async list(orgId: string, userId: string) {
    const rows = await this.db
      .select()
      .from(reminders)
      .where(
        and(
          eq(reminders.organizationId, orgId),
          eq(reminders.userId, userId),
          isNull(reminders.deletedAt),
        ),
      )
      .orderBy(reminders.dueAt, reminders.id);
    return rows.map((row) => this.view(row));
  }
  async create(
    orgId: string,
    userId: string,
    role: string,
    body: PersonalReminderInput,
  ) {
    if (body?.ownerUserId && body.ownerUserId !== userId)
      throw new ForbiddenException('Account changed');
    if (
      typeof body?.clientId !== 'string' ||
      typeof body?.title !== 'string' ||
      typeof body?.dueAt !== 'string' ||
      (body.description != null && typeof body.description !== 'string') ||
      (body.conversationId != null && typeof body.conversationId !== 'string')
    ) {
      throw new BadRequestException('Invalid reminder fields');
    }
    const dueAt = new Date(body.dueAt);
    if (
      !body?.clientId?.trim() ||
      body.clientId.length > 128 ||
      !body?.title?.trim() ||
      body.title.length > 255 ||
      (body.description?.length ?? 0) > 2000 ||
      !Number.isFinite(dueAt.getTime()) ||
      !/(Z|[+-]\d{2}:\d{2})$/i.test(body.dueAt)
    ) {
      throw new BadRequestException(
        'Valid clientId, title and dueAt are required',
      );
    }
    const conversationId = body.conversationId?.trim() || null;
    if (conversationId) {
      if (!isUUID(conversationId))
        throw new BadRequestException('Invalid conversationId');
      const [chat] = await this.db
        .select({
          id: conversations.id,
          assignedUserId: conversations.assignedUserId,
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.organizationId, orgId),
            isNull(conversations.deletedAt),
          ),
        )
        .limit(1);
      const scope = await resolveTeamDataScope(this.db, orgId, {
        userId,
        role,
      });
      if (!chat || !canAccessAssignedUser(scope, chat.assignedUserId))
        throw new ForbiddenException('Chat is not accessible');
    }
    const [inserted] = await this.db
      .insert(reminders)
      .values({
        organizationId: orgId,
        userId,
        clientId: body.clientId.trim(),
        title: body.title.trim(),
        description: body.description?.trim() || null,
        dueAt,
        conversationId,
      })
      .onConflictDoNothing({
        target: [
          reminders.organizationId,
          reminders.userId,
          reminders.clientId,
        ],
      })
      .returning();
    if (inserted) return this.view(inserted);
    // Includes deleted rows: retrying an old migration must not revive a cancelled reminder.
    const [existing] = await this.db
      .select()
      .from(reminders)
      .where(
        and(
          eq(reminders.organizationId, orgId),
          eq(reminders.userId, userId),
          eq(reminders.clientId, body.clientId.trim()),
        ),
      )
      .limit(1);
    return this.view(existing);
  }
  async remove(orgId: string, userId: string, id: string) {
    if (!isUUID(id)) throw new BadRequestException('Invalid reminder ID');
    await this.db
      .update(reminders)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(reminders.organizationId, orgId),
          eq(reminders.userId, userId),
          eq(reminders.id, id),
        ),
      );
    return { success: true };
  }

  /** DB state survives restarts. Row locks protect due creation across replicas;
   * the persisted push lease retries unavailable FCM/tokens without duplicating inbox rows. */
  async processDue() {
    if (this.processing) return;
    this.processing = true;
    try {
      const now = new Date();
      const created = await this.db.transaction(async (tx) => {
        const due = await tx
          .select()
          .from(reminders)
          .where(
            and(
              isNull(reminders.deletedAt),
              isNull(reminders.notifiedAt),
              lte(reminders.dueAt, now),
            ),
          )
          .orderBy(reminders.dueAt)
          .limit(50)
          .for('update', { skipLocked: true });
        const result: (typeof notifications.$inferSelect)[] = [];
        for (const row of due) {
          const [notification] = await tx
            .insert(notifications)
            .values({
              organizationId: row.organizationId,
              userId: row.userId,
              title: 'Task reminder',
              content: row.title,
              type: 'task_due',
              metadata: {
                taskId: row.id,
                personalReminder: true,
                conversationId: row.conversationId,
              },
            })
            .returning();
          await tx
            .update(reminders)
            .set({
              notificationId: notification.id,
              notifiedAt: now,
              nextPushAt: now,
            })
            .where(eq(reminders.id, row.id));
          result.push(notification);
        }
        return result;
      });
      for (const notification of created) {
        try {
          this.realtime.emitToUser(
            notification.organizationId,
            notification.userId,
            'notification_created',
            {
              userId: notification.userId,
              organizationId: notification.organizationId,
              notification,
            },
          );
        } catch (e) {
          this.logger.warn(String(e));
        }
      }
      const claimed = await this.db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(reminders)
          .where(
            and(
              isNull(reminders.deletedAt),
              isNotNull(reminders.notifiedAt),
              isNull(reminders.pushDeliveredAt),
              or(isNull(reminders.nextPushAt), lte(reminders.nextPushAt, now)),
            ),
          )
          .orderBy(reminders.nextPushAt)
          .limit(20)
          .for('update', { skipLocked: true });
        for (const row of rows) {
          await tx
            .update(reminders)
            .set({
              nextPushAt: new Date(now.getTime() + 120_000),
              pushAttempts: row.pushAttempts + 1,
            })
            .where(eq(reminders.id, row.id));
        }
        return rows;
      });
      for (const row of claimed) {
        try {
          const result = await this.fcm.sendToUser(row.userId, {
            title: 'Task reminder',
            body: row.title,
            organizationId: row.organizationId,
            data: {
              type: 'task_due',
              notificationId: row.notificationId || '',
              taskId: row.id,
              conversationId: row.conversationId || '',
              payload: row.conversationId || `task_reminder|${row.id}`,
            },
          });
          const sent = result.sent > 0;
          await this.db
            .update(reminders)
            .set(
              sent
                ? { pushDeliveredAt: new Date() }
                : {
                    nextPushAt: new Date(
                      Date.now() +
                        Math.min(
                          6 * 60 * 60_000,
                          60_000 * 2 ** Math.min(row.pushAttempts, 9),
                        ),
                    ),
                  },
            )
            .where(eq(reminders.id, row.id));
        } catch (e) {
          this.logger.warn(`Personal reminder push retry: ${String(e)}`);
        }
      }
    } catch (e) {
      this.logger.error(`Personal reminder scheduler: ${String(e)}`);
    } finally {
      this.processing = false;
    }
  }
}
