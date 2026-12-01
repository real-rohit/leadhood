import { Injectable, Logger, BadRequestException, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { emitCallTranscribed } from '../../agent-reports/call-transcribed.util.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { messages } from '../../../core/database/schema/conversations.js';
import { leadActivities } from '../../../core/database/schema/leads.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { AiCoreService } from './ai-core.service.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { eq, and, isNull, sql } from 'drizzle-orm';
import axios from 'axios';
import { RedisService } from '../../../core/redis/redis.service.js';
import { swrCache } from '../../../core/redis/swr-cache.util.js';

const PENDING_SWR = { freshSeconds: 30, maxAgeSeconds: 5 * 60 };

export interface BackfillProgress {
  status: 'idle' | 'running' | 'completed' | 'failed' | 'cancelled';
  total: number;
  processed: number;
  remaining: number;
  succeeded: number;
  failed: number;
  percent: number;
  pendingCalls: number;
  pendingChat: number;
  currentTask?: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  error?: string | null;
}

@Injectable()
export class TranscriptionBackfillService {
  private readonly logger = new Logger(TranscriptionBackfillService.name);
  private readonly states = new Map<string, BackfillProgress>();
  private readonly abortControllers = new Map<string, AbortController>();
  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly aiCore: AiCoreService,
    private readonly realtime: RealtimeGateway,
    private readonly redis: RedisService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /**
   * Get current progress or pending counts for an organization.
   */
  async getStatus(organizationId: string): Promise<BackfillProgress> {
    const active = this.states.get(organizationId);

    // Both counts scan the org's messages; the settings page polls every 2-15s, so
    // serve them stale-while-revalidate instead of blocking each poll on the scan.
    const { pendingCalls, pendingChat } = await swrCache(
      this.redis,
      `transcription_backfill:pending:v1:${organizationId}`,
      PENDING_SWR,
      async () => {
        const [calls, chat] = await Promise.all([
          this.getPendingCallsCount(organizationId),
          this.getPendingChatCount(organizationId),
        ]);
        return { pendingCalls: calls, pendingChat: chat };
      },
    );

    if (active && active.status === 'running') {
      return {
        ...active,
        pendingCalls,
        pendingChat,
      };
    }

    if (active) {
      return {
        ...active,
        pendingCalls,
        pendingChat,
      };
    }

    return {
      status: 'idle',
      total: 0,
      processed: 0,
      remaining: 0,
      succeeded: 0,
      failed: 0,
      percent: 0,
      pendingCalls,
      pendingChat,
      startedAt: null,
      finishedAt: null,
    };
  }

  /**
   * Start a backfill job in the background.
   */
  async startBackfill(
    organizationId: string,
    options: {
      type?: 'all' | 'calls' | 'chat';
      limit?: number;
      delay?: number;
    } = {},
  ): Promise<BackfillProgress> {
    const isEnabled = await this.aiCore.isTranscriptionEnabled(organizationId);
    if (!isEnabled) {
      throw new BadRequestException(
        'Audio transcription is disabled or AI API keys are missing in organization AI settings',
      );
    }

    const current = this.states.get(organizationId);
    if (current && current.status === 'running') {
      return current;
    }

    const abortController = new AbortController();
    this.abortControllers.set(organizationId, abortController);

    const initialProgress: BackfillProgress = {
      status: 'running',
      total: 0,
      processed: 0,
      remaining: 0,
      succeeded: 0,
      failed: 0,
      percent: 0,
      pendingCalls: 0,
      pendingChat: 0,
      currentTask: 'Initializing backfill job...',
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    this.states.set(organizationId, initialProgress);

    // Launch background worker without blocking HTTP response
    setImmediate(() => {
      this.runBackfillWorker(organizationId, options, abortController).catch(
        (err) => {
          this.logger.error(
            `Backfill failed for org ${organizationId}: ${err.message}`,
            err.stack,
          );
          const state = this.states.get(organizationId);
          if (state) {
            state.status = 'failed';
            state.error = err.message || 'Unknown error occurred';
            state.finishedAt = new Date().toISOString();
          }
        },
      );
    });

    return initialProgress;
  }

  /**
   * Cancel an active backfill job.
   */
  async cancelBackfill(organizationId: string): Promise<BackfillProgress> {
    const controller = this.abortControllers.get(organizationId);
    if (controller) {
      controller.abort();
      this.abortControllers.delete(organizationId);
    }

    const state = this.states.get(organizationId);
    if (state && state.status === 'running') {
      state.status = 'cancelled';
      state.currentTask = 'Backfill cancelled by user';
      state.finishedAt = new Date().toISOString();
    }

    return this.getStatus(organizationId);
  }

  // ---------------------------------------------------------------------------
  // Worker Implementation
  // ---------------------------------------------------------------------------

  private async runBackfillWorker(
    organizationId: string,
    options: {
      type?: 'all' | 'calls' | 'chat';
      limit?: number;
      delay?: number;
    },
    abortController: AbortController,
  ) {
    const filterType = options.type || 'all';
    const limit = Math.min(Math.max(Number(options.limit) || 200, 1), 1000);
    const delayMs = Math.max(Number(options.delay) || 500, 100);

    const state = this.states.get(organizationId)!;

    // 1. Fetch eligible items
    const eligibleItems: Array<{
      id: string;
      conversationId: string;
      kind: 'call' | 'chat';
      content: string | null;
      metadata: Record<string, any>;
      createdAt: Date;
    }> = [];

    if (filterType === 'all' || filterType === 'calls') {
      const callRows = await this.db.db
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          content: messages.content,
          metadata: messages.metadata,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .where(
          and(
            eq(messages.organizationId, organizationId),
            // Literal (not a bind param) so the partial index predicate is provable.
            sql`${messages.isInternal} = true`,
            isNull(messages.deletedAt),
            sql`(${messages.metadata}->>'isCallRecording')::boolean = true`,
            // Unmatched recordings (numbers not in the CRM) are never transcribed on purpose.
            sql`COALESCE(${messages.metadata}->>'transcriptionSource', '') <> 'skipped'`,
            sql`(${messages.content} IS NULL OR ${messages.content} NOT LIKE '📞 Unmatched call recording%')`,
            sql`(${messages.metadata}->>'transcript') IS NULL`,
            sql`(${messages.content} IS NULL OR ${messages.content} NOT ILIKE '%Transcript:%')`,
          ),
        )
        .orderBy(sql`${messages.createdAt} DESC`)
        .limit(limit);

      for (const r of callRows) {
        eligibleItems.push({
          id: r.id,
          conversationId: r.conversationId,
          kind: 'call',
          content: r.content,
          metadata: (r.metadata as Record<string, any>) || {},
          createdAt: r.createdAt,
        });
      }
    }

    if (filterType === 'all' || filterType === 'chat') {
      const remainingLimit = limit - eligibleItems.length;
      if (remainingLimit > 0) {
        const chatRows = await this.db.db
          .select({
            id: messages.id,
            conversationId: messages.conversationId,
            content: messages.content,
            metadata: messages.metadata,
            createdAt: messages.createdAt,
          })
          .from(messages)
          .where(
            and(
              eq(messages.organizationId, organizationId),
              eq(messages.isInternal, false),
              isNull(messages.deletedAt),
              sql`COALESCE((${messages.metadata}->>'isCallRecording')::boolean, false) = false`,
              sql`(${messages.metadata}->>'mediaType' = 'audio' OR ${messages.metadata}->>'type' = 'audio' OR ${messages.metadata}->>'mimeType' ILIKE 'audio/%')`,
              sql`(${messages.metadata}->>'transcript') IS NULL`,
            ),
          )
          .orderBy(sql`${messages.createdAt} DESC`)
          .limit(remainingLimit);

        for (const r of chatRows) {
          eligibleItems.push({
            id: r.id,
            conversationId: r.conversationId,
            kind: 'chat',
            content: r.content,
            metadata: (r.metadata as Record<string, any>) || {},
            createdAt: r.createdAt,
          });
        }
      }
    }

    state.total = eligibleItems.length;
    state.remaining = eligibleItems.length;

    if (eligibleItems.length === 0) {
      state.status = 'completed';
      state.percent = 100;
      state.currentTask = 'No untranscribed recordings found.';
      state.finishedAt = new Date().toISOString();
      return;
    }

    this.logger.log(
      `Starting backfill for org ${organizationId}: ${eligibleItems.length} recordings found`,
    );

    // 2. Process each item
    for (let i = 0; i < eligibleItems.length; i++) {
      if (abortController.signal.aborted) {
        state.status = 'cancelled';
        state.currentTask = 'Backfill cancelled by user.';
        state.finishedAt = new Date().toISOString();
        return;
      }

      const item = eligibleItems[i];
      state.currentTask = `Transcribing ${item.kind === 'call' ? 'call recording' : 'voice note'} (${i + 1}/${eligibleItems.length})...`;

      try {
        const audioData = await this.loadAudioBytes(item.metadata);
        if (!audioData) {
          this.logger.warn(`Could not load audio for message ${item.id}`);
          state.failed++;
        } else {
          const fileName =
            item.kind === 'call' ? `call-${item.id}.m4a` : `voice-${item.id}.m4a`;
          const result = await this.aiCore.transcribeAudio(
            organizationId,
            audioData.buffer,
            fileName,
            audioData.mimeType,
          );

          await this.saveTranscript(organizationId, item, result.text, result.provider);
          state.succeeded++;
        }
      } catch (err: any) {
        this.logger.warn(
          `Failed to transcribe message ${item.id}: ${err.message}`,
        );
        state.failed++;
      }

      state.processed = i + 1;
      state.remaining = state.total - state.processed;
      state.percent = Math.round((state.processed / state.total) * 100);

      // Throttling delay between API calls
      if (i < eligibleItems.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    state.status = 'completed';
    state.currentTask = `Completed! ${state.succeeded} transcribed, ${state.failed} skipped/failed.`;
    state.finishedAt = new Date().toISOString();
    this.abortControllers.delete(organizationId);
  }

  /**
   * Save transcript back to message metadata and call notes.
   */
  private async saveTranscript(
    organizationId: string,
    item: {
      id: string;
      conversationId: string;
      kind: 'call' | 'chat';
      content: string | null;
      metadata: Record<string, any>;
      createdAt?: Date;
    },
    transcript: string,
    provider: string,
  ) {
    const updatedMeta = {
      ...item.metadata,
      transcript,
      transcriptionSource: provider || 'gemini',
      transcribedAt: new Date().toISOString(),
    };

    let updatedContent = item.content || '';
    if (item.kind === 'call') {
      if (/Transcript:\s*\n/i.test(updatedContent)) {
        updatedContent = updatedContent.replace(
          /Transcript:\s*\n[\s\S]*$/i,
          `Transcript:\n${transcript}`,
        );
      } else {
        updatedContent = `${updatedContent.trim()}\n\nTranscript:\n${transcript}`.trim();
      }
    }

    // 1. Update message in DB
    await this.db.db
      .update(messages)
      .set({
        metadata: updatedMeta,
        content: updatedContent,
        updatedAt: new Date(),
      })
      .where(eq(messages.id, item.id));

    // 2. If call note, update leadActivities metadata
    if (item.kind === 'call') {
      try {
        await this.db.db
          .update(leadActivities)
          .set({
            metadata: sql`jsonb_set(COALESCE(${leadActivities.metadata}, '{}'::jsonb), '{transcript}', ${JSON.stringify(transcript)}::jsonb)`,
          })
          .where(
            sql`(${leadActivities.metadata}->>'messageId') = ${item.id} OR (${leadActivities.metadata}->>'noteId') = ${item.id}`,
          );
      } catch (err) {
        this.logger.warn(`Failed to update lead activity transcript: ${err}`);
      }
      // AI Agent call summary: only for recordings of the last day (a backfill never floods old leads).
      void emitCallTranscribed(this.db.db, this.events, {
        organizationId,
        noteId: item.id,
        conversationId: item.conversationId,
        meta: updatedMeta,
        createdAt: item.createdAt ?? null,
        recentOnly: true,
      }).catch(() => undefined);
    }

    // 3. Emit realtime event so open chat windows update immediately
    this.realtime.emitConversationEvent(
      organizationId,
      item.conversationId,
      'message_updated',
      {
        conversationId: item.conversationId,
        messageId: item.id,
        content: updatedContent,
        metadata: updatedMeta,
        transcript,
      },
    );
  }

  /**
   * Load audio buffer from S3/Garage storage or public HTTP URL.
   */
  private async loadAudioBytes(
    metadata: Record<string, any>,
  ): Promise<{ buffer: Buffer; mimeType: string } | null> {
    const storageKey =
      typeof metadata?.storageKey === 'string' ? metadata.storageKey : null;
    const mediaUrl =
      typeof metadata?.mediaUrl === 'string' ? metadata.mediaUrl : null;
    const mimeType =
      typeof metadata?.mimeType === 'string' ? metadata.mimeType : 'audio/mpeg';

    // 1. Try StorageService
    if (storageKey) {
      try {
        const obj = await this.storage.readObject(storageKey);
        if (obj?.buffer?.length) {
          return {
            buffer: obj.buffer,
            mimeType: obj.mimeType || mimeType,
          };
        }
      } catch {
        // fallback
      }
    }

    // 2. Try HTTP URL
    if (mediaUrl && /^https?:\/\//i.test(mediaUrl)) {
      try {
        const res = await axios.get(mediaUrl, {
          responseType: 'arraybuffer',
          timeout: 20000,
        });
        if (res.data) {
          return {
            buffer: Buffer.from(res.data),
            mimeType: String(res.headers['content-type'] || mimeType),
          };
        }
      } catch {
        // fallback
      }
    }

    return null;
  }

  private async getPendingCallsCount(organizationId: string): Promise<number> {
    try {
      const rows = await this.db.db
        .select({ count: sql<number>`count(*)::int` })
        .from(messages)
        .where(
          and(
            eq(messages.organizationId, organizationId),
            // Literal (not a bind param) so the partial index predicate is provable.
            sql`${messages.isInternal} = true`,
            isNull(messages.deletedAt),
            sql`(${messages.metadata}->>'isCallRecording')::boolean = true`,
            // Unmatched recordings (numbers not in the CRM) are never transcribed on purpose.
            sql`COALESCE(${messages.metadata}->>'transcriptionSource', '') <> 'skipped'`,
            sql`(${messages.content} IS NULL OR ${messages.content} NOT LIKE '📞 Unmatched call recording%')`,
            sql`(${messages.metadata}->>'transcript') IS NULL`,
            sql`(${messages.content} IS NULL OR ${messages.content} NOT ILIKE '%Transcript:%')`,
          ),
        );
      return rows[0]?.count || 0;
    } catch {
      return 0;
    }
  }

  private async getPendingChatCount(organizationId: string): Promise<number> {
    try {
      const rows = await this.db.db
        .select({ count: sql<number>`count(*)::int` })
        .from(messages)
        .where(
          and(
            eq(messages.organizationId, organizationId),
            sql`${messages.isInternal} = false`,
            isNull(messages.deletedAt),
            sql`COALESCE((${messages.metadata}->>'isCallRecording')::boolean, false) = false`,
            sql`(${messages.metadata}->>'mediaType' = 'audio' OR ${messages.metadata}->>'type' = 'audio' OR ${messages.metadata}->>'mimeType' ILIKE 'audio/%')`,
            sql`(${messages.metadata}->>'transcript') IS NULL`,
          ),
        );
      return rows[0]?.count || 0;
    } catch {
      return 0;
    }
  }
}
