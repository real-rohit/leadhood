import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { messages } from '../../core/database/schema/conversations.js';
import { StorageService } from './storage.service.js';
import type { StoredObjectInfo } from './storage.types.js';
import {
  CHAT_MEDIA_PREFIXES,
  retentionCutoff,
  selectExpiredChatObjects,
} from './storage-retention.util.js';

const GB = 1024 ** 3;
/** Messages are marked expired in batches to keep each UPDATE's IN list small. */
const EXPIRE_BATCH = 200;

@Injectable()
export class StorageRetentionService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(StorageRetentionService.name);
  private intervalHandle: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly storage: StorageService,
    private readonly db: DatabaseService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.configService.get<string>('DISABLE_S3_RETENTION') === 'true') {
      this.logger.log('Storage retention disabled via DISABLE_S3_RETENTION');
      return;
    }

    if (!this.storage.isRemoteStorageEnabled()) {
      this.logger.log(
        'Storage retention active for local uploads (S3 not configured)',
      );
    }

    const intervalMinutes = this.configService.get<number>(
      'S3_RETENTION_CHECK_INTERVAL_MINUTES',
    )!;

    setImmediate(() => {
      void this.runRetention('startup');
    });

    this.intervalHandle = setInterval(
      () => {
        void this.runRetention('interval');
      },
      intervalMinutes * 60 * 1000,
    );

    this.logger.log(
      `Storage retention scheduled every ${intervalMinutes}m (chat media kept ${this.chatDays()}d)`,
    );
  }

  onModuleDestroy(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  /** Delete chat media older than MEDIA_RETENTION_CHAT_DAYS and mark those messages expired. */
  async runRetention(
    source: 'startup' | 'interval' | 'manual' = 'interval',
  ): Promise<{ deleted: number; freedBytes: number }> {
    if (this.running) return { deleted: 0, freedBytes: 0 };

    this.running = true;
    try {
      const cutoff = retentionCutoff(new Date(), this.chatDays());
      const objects: StoredObjectInfo[] = [];
      for (const prefix of CHAT_MEDIA_PREFIXES) {
        objects.push(...(await this.storage.listStoredObjects(prefix)));
      }
      const expired = selectExpiredChatObjects(objects, cutoff);

      let deleted = 0;
      let freedBytes = 0;
      let deletedKeys: string[] = [];
      for (const object of expired) {
        try {
          await this.storage.delete(object.key);
          deletedKeys.push(object.key);
          freedBytes += object.sizeBytes;
          deleted += 1;
        } catch (error: any) {
          this.logger.warn(
            `Failed to delete storage object ${object.key}: ${error?.message || error}`,
          );
        }
        if (deletedKeys.length >= EXPIRE_BATCH) {
          await this.markMessageMediaExpired(deletedKeys);
          deletedKeys = [];
        }
      }
      if (deletedKeys.length) await this.markMessageMediaExpired(deletedKeys);

      if (deleted > 0) {
        this.logger.log(
          `Storage retention (${source}): deleted ${deleted} chat objects older than ${this.chatDays()}d, freed ${this.formatGb(freedBytes)}`,
        );
      }
      return { deleted, freedBytes };
    } finally {
      this.running = false;
    }
  }

  private async markMessageMediaExpired(storageKeys: string[]): Promise<void> {
    await this.db.db
      .update(messages)
      .set({
        metadata: sql`(COALESCE(${messages.metadata}, '{}'::jsonb) - 'storageKey' - 'mediaUrl') || '{"mediaExpired": true}'::jsonb`,
      })
      .where(
        sql`${messages.metadata}->>'storageKey' IN (${sql.join(
          storageKeys.map((key) => sql`${key}`),
          sql`, `,
        )})`,
      );
  }

  private chatDays(): number {
    return this.configService.get<number>('MEDIA_RETENTION_CHAT_DAYS') ?? 90;
  }

  private formatGb(bytes: number): string {
    return `${(bytes / GB).toFixed(2)}GB`;
  }
}
