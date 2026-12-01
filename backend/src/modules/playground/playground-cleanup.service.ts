import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  conversations,
  messages,
} from '../../core/database/schema/conversations.js';
import { leads } from '../../core/database/schema/leads.js';
import { resolvePlaygroundInactivityMinutes } from './playground.util.js';

@Injectable()
export class PlaygroundCleanupService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(PlaygroundCleanupService.name);
  private intervalHandle: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly db: DatabaseService) {}

  onApplicationBootstrap(): void {
    if (process.env.DISABLE_PLAYGROUND_CLEANUP === 'true') {
      this.logger.log('Playground auto-cleanup disabled via env');
      return;
    }

    setImmediate(() => {
      void this.runCleanup('startup');
    });

    this.intervalHandle = setInterval(
      () => {
        void this.runCleanup('interval');
      },
      6 * 60 * 60 * 1000,
    );
  }

  onModuleDestroy(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  async runCleanup(
    source: 'startup' | 'interval' | 'session' = 'interval',
  ): Promise<{
    deleted: number;
    skipped: number;
  }> {
    const inactivityMs = resolvePlaygroundInactivityMinutes() * 60 * 1000;
    const cutoff = new Date(Date.now() - inactivityMs);

    const candidates = await this.db.db
      .select({
        conversationId: conversations.id,
        organizationId: conversations.organizationId,
        aiStatus: conversations.aiStatus,
        lastMessageAt: conversations.lastMessageAt,
        updatedAt: conversations.updatedAt,
      })
      .from(conversations)
      .where(
        and(
          isNull(conversations.deletedAt),
          sql`EXISTS (
            SELECT 1 FROM messages m
            WHERE m.conversation_id = ${conversations.id}
              AND m.metadata->>'providerInstanceId' LIKE 'playground_instance_%'
            LIMIT 1
          )`,
        ),
      );

    let deleted = 0;
    let skipped = 0;

    for (const row of candidates) {
      const lastActivity = row.lastMessageAt || row.updatedAt || new Date(0);

      const isPaused =
        row.aiStatus === 'paused_by_system' ||
        row.aiStatus === 'paused_by_human';

      const inactiveLongEnough = lastActivity <= cutoff;
      const shouldDelete =
        inactiveLongEnough ||
        (isPaused && lastActivity <= new Date(Date.now() - 15 * 60 * 1000));

      if (!shouldDelete) {
        skipped += 1;
        continue;
      }

      try {
        await this.hardDeletePlaygroundConversation(
          row.organizationId,
          row.conversationId,
        );
        deleted += 1;
      } catch (err) {
        this.logger.warn(
          `Failed to delete playground conversation ${row.conversationId}: ${err}`,
        );
        skipped += 1;
      }
    }

    if (deleted > 0) {
      this.logger.log(
        `Playground cleanup (${source}): deleted ${deleted}, skipped ${skipped}`,
      );
    }

    return { deleted, skipped };
  }

  async cleanupOrganizationExcept(
    organizationId: string,
    keepConversationId?: string,
  ): Promise<number> {
    const inactivityMs = resolvePlaygroundInactivityMinutes() * 60 * 1000;
    const cutoff = new Date(Date.now() - inactivityMs);

    const candidates = await this.db.db
      .select({
        conversationId: conversations.id,
        lastMessageAt: conversations.lastMessageAt,
        updatedAt: conversations.updatedAt,
        aiStatus: conversations.aiStatus,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          isNull(conversations.deletedAt),
          sql`EXISTS (
            SELECT 1 FROM messages m
            WHERE m.conversation_id = ${conversations.id}
              AND m.metadata->>'providerInstanceId' LIKE 'playground_instance_%'
            LIMIT 1
          )`,
        ),
      );

    let deleted = 0;

    for (const row of candidates) {
      if (keepConversationId && row.conversationId === keepConversationId) {
        continue;
      }

      const lastActivity = row.lastMessageAt || row.updatedAt || new Date(0);
      const isPaused =
        row.aiStatus === 'paused_by_system' ||
        row.aiStatus === 'paused_by_human';

      if (
        lastActivity > cutoff &&
        !(isPaused && lastActivity <= new Date(Date.now() - 15 * 60 * 1000))
      ) {
        continue;
      }

      await this.hardDeletePlaygroundConversation(
        organizationId,
        row.conversationId,
      );
      deleted += 1;
    }

    return deleted;
  }

  async hardDeletePlaygroundConversation(
    organizationId: string,
    conversationId: string,
  ): Promise<void> {
    const [conv] = await this.db.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, organizationId),
        ),
      )
      .limit(1);

    if (!conv) return;

    const [latestMsg] = await this.db.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(desc(messages.createdAt))
      .limit(1);

    const providerInstanceId = (latestMsg?.metadata as Record<string, unknown>)
      ?.providerInstanceId;
    if (
      typeof providerInstanceId !== 'string' ||
      !providerInstanceId.startsWith('playground_instance_')
    ) {
      return;
    }

    await this.db.db
      .delete(leads)
      .where(
        and(
          eq(leads.conversationId, conversationId),
          eq(leads.organizationId, organizationId),
        ),
      );

    await this.db.db
      .delete(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, organizationId),
        ),
      );
  }

  async isPlaygroundConversation(conversationId: string): Promise<boolean> {
    const [latestMsg] = await this.db.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(desc(messages.createdAt))
      .limit(1);

    const providerInstanceId = (latestMsg?.metadata as Record<string, unknown>)
      ?.providerInstanceId;
    return (
      typeof providerInstanceId === 'string' &&
      providerInstanceId.startsWith('playground_instance_')
    );
  }
}
