import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { and, eq, gte, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { messages } from '../../../core/database/schema/conversations.js';
import { isInboundMediaType } from '../../../infrastructure/storage/media-metadata.types.js';
import type { NormalizedMessage } from '../normalization/message.normalizer.js';
import {
  MEDIA_INGEST_BACKOFF_MS,
  MEDIA_INGEST_MAX_ATTEMPTS,
  MEDIA_INGEST_QUEUE,
} from '../queues/media-ingest.constants.js';
import { extractInboundMediaUrl } from '../utils/doubletick-payload.util.js';
import { isWhatsappAlbumHeaderPayload } from '../utils/whatsapp-album-payload.util.js';

/**
 * Safety net: re-queues inbound media that never got a storageKey
 * (worker crash, exhausted Bull job removed, etc). Keeps trying while
 * mediaRetryPayload / provider refs still exist on the message.
 */
@Injectable()
export class MediaIngestRecoveryService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(MediaIngestRecoveryService.name);
  private intervalHandle: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly db: DatabaseService,
    @InjectQueue(MEDIA_INGEST_QUEUE) private readonly mediaIngestQueue: Queue,
  ) {}

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true') {
      this.logger.log('Media ingest recovery disabled via env');
      return;
    }
    // Every 5 minutes — does not block the inbound message path
    this.intervalHandle = setInterval(
      () => {
        void this.scanAndRequeue();
      },
      5 * 60 * 1000,
    );
  }

  onModuleDestroy() {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  async scanAndRequeue() {
    if (this.running) return;
    this.running = true;
    try {
      // Look back 48h — WhatsApp/Evolution media refs usually expire after that
      const since = new Date(Date.now() - 48 * 60 * 60 * 1000);
      const rows = await this.db.db
        .select({
          id: messages.id,
          organizationId: messages.organizationId,
          conversationId: messages.conversationId,
          content: messages.content,
          metadata: messages.metadata,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .where(
          and(
            isNull(messages.deletedAt),
            gte(messages.createdAt, since),
            sql`${messages.metadata}->>'mediaType' IS NOT NULL`,
            sql`COALESCE(${messages.metadata}->>'storageKey', '') = ''`,
            sql`(
              COALESCE(${messages.metadata}->>'mediaIngestPending', 'false') = 'true'
              OR COALESCE(${messages.metadata}->>'mediaIngestFailed', 'false') = 'true'
            )`,
          ),
        )
        .limit(40);

      let enqueued = 0;
      let skippedAlbums = 0;
      for (const row of rows) {
        const meta = (row.metadata || {}) as Record<string, unknown>;
        const mediaType = meta.mediaType;
        if (typeof mediaType !== 'string' || !isInboundMediaType(mediaType)) {
          continue;
        }
        if (meta.mediaIngestSkipped) {
          continue;
        }
        // WhatsApp album headers are not downloadable — clear stuck flags so we
        // stop hammering Evolution every 5 minutes.
        if (isWhatsappAlbumHeaderPayload(meta.mediaRetryPayload)) {
          const cleared = { ...meta };
          delete cleared.mediaRetryPayload;
          delete cleared.mediaType;
          delete cleared.mediaUrl;
          delete cleared.mediaIngestLastError;
          delete cleared.mediaIngestAttempts;
          await this.db.db
            .update(messages)
            .set({
              metadata: {
                ...cleared,
                mediaIngestPending: false,
                mediaIngestFailed: false,
                mediaIngestSkipped: 'album_header',
              },
            })
            .where(eq(messages.id, row.id));
          skippedAlbums++;
          continue;
        }
        if (!meta.mediaRetryPayload && !meta.mediaUrl) {
          continue;
        }
        if (!meta.providerInstanceId) {
          continue;
        }

        const providerMessageId =
          typeof meta.messageId === 'string' ? meta.messageId : row.id;

        // DoubleTick (and other transient CDNs) strip mediaUrl from metadata on
        // pending/failed marks — pull it back from mediaRetryPayload.message.url.
        const mediaUrl = extractInboundMediaUrl(
          typeof meta.mediaUrl === 'string' ? meta.mediaUrl : undefined,
          meta.mediaRetryPayload,
        );

        const normalizedMessage: NormalizedMessage = {
          id: providerMessageId,
          providerInstanceId: String(meta.providerInstanceId),
          customerPhone: '',
          type: mediaType,
          content: row.content || '',
          timestamp: row.createdAt,
          fromMe: false,
          mediaUrl,
          fileName:
            typeof meta.fileName === 'string' ? meta.fileName : undefined,
          mimeType:
            typeof meta.mimeType === 'string' ? meta.mimeType : undefined,
          mediaSource: meta.mediaSource as NormalizedMessage['mediaSource'],
          channel: (meta.channel as NormalizedMessage['channel']) || 'whatsapp',
          rawPayload: meta.mediaRetryPayload,
        };

        const jobId = `media-recover-${row.id}-${Date.now()}`;
        try {
          await this.mediaIngestQueue.add(
            'ingest',
            {
              organizationId: row.organizationId,
              conversationId: row.conversationId,
              messageId: row.id,
              normalizedMessage: {
                ...normalizedMessage,
                timestamp: row.createdAt.toISOString(),
              },
            },
            {
              jobId,
              attempts: MEDIA_INGEST_MAX_ATTEMPTS,
              backoff: {
                type: 'exponential',
                delay: MEDIA_INGEST_BACKOFF_MS,
              },
              removeOnComplete: { age: 3600 },
              removeOnFail: { age: 7 * 86400 },
            },
          );
          // Clear failed flag so we don't hammer forever without progress
          await this.db.db
            .update(messages)
            .set({
              metadata: {
                ...meta,
                mediaIngestPending: true,
                mediaIngestFailed: false,
              },
            })
            .where(eq(messages.id, row.id));
          enqueued++;
        } catch (err: any) {
          this.logger.warn(
            `Recovery enqueue failed for ${row.id}: ${err?.message || err}`,
          );
        }
      }

      if (enqueued > 0 || skippedAlbums > 0) {
        this.logger.log(
          `Media ingest recovery re-queued ${enqueued}/${rows.length} messages` +
            (skippedAlbums > 0 ? ` (cleared ${skippedAlbums} album headers)` : ''),
        );
      }
    } catch (err: any) {
      this.logger.error(
        `Media ingest recovery scan failed: ${err?.message || err}`,
      );
    } finally {
      this.running = false;
    }
  }
}
