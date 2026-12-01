import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { INBOUND_MEDIA_SETTLED_EVENT } from '../../tasks/utils/paused-reply-gate.util.js';
import {
  LEAD_CONTEXT_CHANGED,
  type LeadContextChangedEvent,
} from '../../ai/constants/lead-context-events.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import {
  isInboundMediaType,
  type MessageMediaMetadata,
} from '../../../infrastructure/storage/media-metadata.types.js';
import { EvolutionApiClient } from '../providers/evolution-api.client.js';
import { MetaCloudApiClient } from '../providers/meta-cloud-api.client.js';
import { metaCloudMediaId } from '../normalization/meta-cloud-message.normalizer.js';
import type { NormalizedMessage } from '../normalization/message.normalizer.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { messages } from '../../../core/database/schema/conversations.js';
import { instagramInstances } from '../../../core/database/schema/instagram.js';
import { messengerInstances } from '../../../core/database/schema/messenger.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { eq } from 'drizzle-orm';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { extractInboundMediaUrl } from '../utils/doubletick-payload.util.js';
import { isTransientInboundMediaUrl } from '../../../infrastructure/storage/media-url.util.js';
import { extractWhatsappJpegThumbnailDataUrl } from '../utils/whatsapp-jpeg-thumbnail.util.js';
import { isWhatsappAlbumHeaderPayload } from '../utils/whatsapp-album-payload.util.js';
import { InstagramGraphService } from '../../instagram/services/instagram-graph.service.js';
import {
  extractMetaReelVideoId,
  isMetaSharePermalink,
  pickMetaAttachmentMediaUrl,
} from '../../../shared/utils/meta-attachment-media.util.js';
import { Inject, Optional, forwardRef } from '@nestjs/common';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { MetaTokenService } from '../../meta-connection/meta-token.service.js';

/** A shared reel/post from another account: Meta gives only a permalink, never the media bytes. */
export class MetaShareNotDownloadableError extends Error {
  constructor(readonly url: string) {
    super(`Shared Meta post/reel is not downloadable via the API (url=${url})`);
  }
}

@Injectable()
export class MediaIngestService {
  private readonly logger = new Logger(MediaIngestService.name);
  /** Per-attempt hang cap (queue worker overrides for video-friendly budget). */
  static readonly INGEST_TIMEOUT_MS = 30_000;

  constructor(
    private readonly storage: StorageService,
    private readonly evolutionApi: EvolutionApiClient,
    private readonly db: DatabaseService,
    private readonly realtimeGateway: RealtimeGateway,
    private readonly instagramGraph: InstagramGraphService,
    private readonly metaCloudApi: MetaCloudApiClient,
    @Optional() @Inject(forwardRef(() => AiCoreService)) private readonly aiCore?: AiCoreService,
    @Optional() private readonly events?: EventEmitter2,
    @Optional() private readonly metaTokens?: MetaTokenService,
  ) {}

  /**
   * Download + attach media to a message.
   * - throwOnFailure=true (queue): timeout/error rethrows so BullMQ can retry.
   *   Does not mark permanent failure.
   * - throwOnFailure=false (legacy): attaches fallback metadata and returns.
   */
  async ingestAndAttachToMessage(params: {
    organizationId: string;
    conversationId: string;
    messageId: string;
    normalizedMsg: NormalizedMessage;
    emitRealtime?: boolean;
    timeoutMs?: number;
    throwOnFailure?: boolean;
  }): Promise<typeof messages.$inferSelect | null> {
    const timeoutMs =
      params.timeoutMs ?? MediaIngestService.INGEST_TIMEOUT_MS;
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        this.ingestAndAttachToMessageInner(params),
        new Promise<null>((_, reject) => {
          timeoutHandle = setTimeout(
            () =>
              reject(
                new Error(
                  `Media ingest timed out after ${timeoutMs}ms for message ${params.messageId}`,
                ),
              ),
            timeoutMs,
          );
        }),
      ]);
      return result;
    } catch (error: any) {
      this.logger.error(
        `Media ingest failed/timed out for message ${params.messageId}: ${error?.message || error}`,
      );
      if (params.throwOnFailure) {
        throw error;
      }
      const fallback = this.fallbackMetadata(params.normalizedMsg, {
        failed: true,
        error: error?.message,
      });
      if (!fallback) return null;
      return this.attachMetadataToMessage({
        organizationId: params.organizationId,
        messageId: params.messageId,
        conversationId: params.conversationId,
        mediaMetadata: fallback,
        emitRealtime: params.emitRealtime !== false,
      });
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }

  async markPending(params: {
    organizationId: string;
    conversationId: string;
    messageId: string;
    normalizedMsg: NormalizedMessage;
    attempt: number;
  }): Promise<void> {
    const pending = this.fallbackMetadata(params.normalizedMsg, {
      pending: true,
      attempt: params.attempt,
    });
    if (!pending) return;
    await this.attachMetadataToMessage({
      organizationId: params.organizationId,
      messageId: params.messageId,
      conversationId: params.conversationId,
      mediaMetadata: pending,
      emitRealtime: false,
    });
  }

  async markFailed(params: {
    organizationId: string;
    conversationId: string;
    messageId: string;
    normalizedMsg: NormalizedMessage;
    error: string;
    attempts: number;
  }): Promise<void> {
    const failed = this.fallbackMetadata(params.normalizedMsg, {
      failed: true,
      error: params.error,
      attempt: params.attempts,
    });
    if (!failed) return;
    await this.attachMetadataToMessage({
      organizationId: params.organizationId,
      messageId: params.messageId,
      conversationId: params.conversationId,
      mediaMetadata: failed,
      emitRealtime: true,
    });
  }

  /** True when message still needs a durable storageKey. */
  messageNeedsMediaRetry(metadata: Record<string, unknown> | null): boolean {
    if (!metadata) return false;
    if (metadata.mediaIngestSkipped) return false;
    if (isWhatsappAlbumHeaderPayload(metadata.mediaRetryPayload)) return false;
    const mediaType = metadata.mediaType;
    if (
      typeof mediaType !== 'string' ||
      !isInboundMediaType(mediaType)
    ) {
      return false;
    }
    if (typeof metadata.storageKey === 'string' && metadata.storageKey) {
      return false;
    }
    return (
      metadata.mediaIngestPending === true ||
      metadata.mediaIngestFailed === true ||
      !metadata.storageKey
    );
  }


  private async ingestAndAttachToMessageInner(params: {
    organizationId: string;
    conversationId: string;
    messageId: string;
    normalizedMsg: NormalizedMessage;
    emitRealtime?: boolean;
  }): Promise<typeof messages.$inferSelect | null> {
    const mediaMetadata = await this.ingestInboundMedia({
      organizationId: params.organizationId,
      conversationId: params.conversationId,
      normalizedMsg: params.normalizedMsg,
    });
    if (!mediaMetadata) return null;

    return this.attachMetadataToMessage({
      organizationId: params.organizationId,
      messageId: params.messageId,
      conversationId: params.conversationId,
      mediaMetadata,
      emitRealtime: params.emitRealtime !== false,
    });
  }

  private async attachMetadataToMessage(params: {
    organizationId: string;
    messageId: string;
    conversationId: string;
    mediaMetadata: MessageMediaMetadata;
    emitRealtime: boolean;
  }): Promise<typeof messages.$inferSelect | null> {
    const [existing] = await this.db.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(eq(messages.id, params.messageId))
      .limit(1);

    const nextMeta: Record<string, unknown> = {
      ...((existing?.metadata as Record<string, unknown>) || {}),
      ...params.mediaMetadata,
    };
    // Album / non-downloadable skips must not keep a retry payload around —
    // recovery would otherwise re-queue forever.
    if (params.mediaMetadata.mediaIngestSkipped) {
      delete nextMeta.mediaRetryPayload;
      delete nextMeta.mediaType;
      delete nextMeta.mediaUrl;
      delete nextMeta.mediaIngestLastError;
      delete nextMeta.mediaIngestAttempts;
    }

    // A transcript (or its failure) written later than the row: bump updated_at so the memory
    // worker's "changed since last summary" branch sees it (messages.updated_at has no $onUpdate).
    const transcriptWritten =
      (typeof params.mediaMetadata.transcript === 'string' && params.mediaMetadata.transcript.trim() !== '') ||
      (typeof params.mediaMetadata.transcriptionError === 'string' &&
        params.mediaMetadata.transcriptionError.trim() !== '');
    const [updated] = await this.db.db
      .update(messages)
      .set({
        metadata: nextMeta,
        ...(transcriptWritten ? { updatedAt: new Date() } : {}),
      })
      .where(eq(messages.id, params.messageId))
      .returning();

    if (!updated) return null;

    if (
      transcriptWritten &&
      typeof params.mediaMetadata.transcript === 'string' &&
      updated.senderType === 'customer'
    ) {
      this.events?.emit(LEAD_CONTEXT_CHANGED, {
        organizationId: params.organizationId,
        conversationId: params.conversationId,
        reason: 'voice_transcript',
      } satisfies LeadContextChangedEvent);
    }

    // Download finished one way or another: a task decision may be waiting on this picture.
    if (params.mediaMetadata.mediaIngestPending === false && updated.senderType === 'customer') {
      this.events?.emit(INBOUND_MEDIA_SETTLED_EVENT, {
        organizationId: params.organizationId,
        conversationId: params.conversationId,
        messageId: params.messageId,
      });
    }

    const clientMessage = this.storage.hydrateMessageForClient(updated);

    if (params.emitRealtime) {
      this.realtimeGateway.emitConversationEvent(
        params.organizationId,
        params.conversationId,
        'message_updated',
        {
          conversationId: params.conversationId,
          message: clientMessage,
        },
      );
    }

    return clientMessage as typeof messages.$inferSelect;
  }

  async ingestInboundMedia(params: {
    organizationId: string;
    conversationId: string;
    normalizedMsg: NormalizedMessage;
  }): Promise<MessageMediaMetadata | null> {
    const { organizationId, conversationId, normalizedMsg } = params;
    if (!isInboundMediaType(normalizedMsg.type)) {
      return null;
    }

    // Album headers are not downloadable — skip permanently (no Bull retries).
    if (isWhatsappAlbumHeaderPayload(normalizedMsg.rawPayload)) {
      this.logger.log(
        `Skipping album header media ingest for ${normalizedMsg.id} (no downloadable bytes)`,
      );
      return {
        channel: normalizedMsg.channel || 'whatsapp',
        providerInstanceId: normalizedMsg.providerInstanceId,
        messageId: normalizedMsg.id,
        mediaIngestPending: false,
        mediaIngestFailed: false,
        mediaIngestLastError: undefined,
        mediaIngestSkipped: 'album_header',
      };
    }

    const fileName =
      normalizedMsg.fileName ||
      this.inferFileName(normalizedMsg.content, normalizedMsg.type);
    const ext = this.inferExtension(
      fileName,
      normalizedMsg.mimeType,
      normalizedMsg.type,
    );
    const storageKey = this.storage.buildObjectKey(
      'inbound',
      organizationId,
      conversationId,
      `${normalizedMsg.id}.${ext}`,
    );

    try {
      const uploadResult = await this.downloadAndStoreMedia(
        normalizedMsg,
        storageKey,
      );

      if (!uploadResult) {
        throw new Error(
          `Media download returned empty result for ${normalizedMsg.id}`,
        );
      }

      // Persist path only — UI/API derive URLs from env at read/send time.
      let transcript: string | undefined;
      let transcriptionError: string | undefined;

      if (normalizedMsg.type === 'audio' && this.aiCore) {
        try {
          const isEnabled = await this.aiCore.isTranscriptionEnabled(organizationId);
          if (isEnabled) {
            const stored = await this.storage.readObject(uploadResult.key);
            if (stored?.buffer?.length) {
              const res = await this.aiCore.transcribeAudio(
                organizationId,
                stored.buffer,
                fileName || 'audio.m4a',
                uploadResult.mimeType || normalizedMsg.mimeType || 'audio/mpeg',
              );
              if (res?.text) {
                const text = res.text;
                transcript = text;
                this.logger.log(
                  `Successfully transcribed audio message ${normalizedMsg.id} (${text.length} chars)`,
                );
              }
            }
          }
        } catch (transcribeErr: any) {
          transcriptionError = transcribeErr?.message || String(transcribeErr);
          this.logger.warn(
            `Failed to transcribe audio message ${normalizedMsg.id}: ${transcriptionError}`,
          );
        }
      }

      return {
        mediaType: normalizedMsg.type,
        fileName: fileName || undefined,
        mimeType: uploadResult.mimeType || normalizedMsg.mimeType,
        storageKey: uploadResult.key,
        storageProvider: uploadResult.provider,
        channel: normalizedMsg.channel || 'whatsapp',
        providerInstanceId: normalizedMsg.providerInstanceId,
        messageId: normalizedMsg.id,
        mediaIngestPending: false,
        mediaIngestFailed: false,
        mediaIngestLastError: undefined,
        ...(transcript ? { transcript } : {}),
        ...(transcriptionError ? { transcriptionError } : {}),
      };
    } catch (error: any) {
      if (error instanceof MetaShareNotDownloadableError) {
        // Skip for good (no retries); the chat keeps the link to open it in the app.
        this.logger.log(
          `Shared ${normalizedMsg.channel || 'meta'} post/reel is not downloadable via the API (${error.url}) — kept as a link for message ${normalizedMsg.id}`,
        );
        return {
          mediaType: normalizedMsg.type,
          channel: normalizedMsg.channel || 'instagram',
          providerInstanceId: normalizedMsg.providerInstanceId,
          messageId: normalizedMsg.id,
          mediaIngestPending: false,
          mediaIngestFailed: false,
          mediaIngestLastError: undefined,
          mediaIngestSkipped: 'meta_share',
          shareUrl: error.url,
        };
      }
      const status = error?.response?.status;
      const host = (() => {
        try {
          return new URL(normalizedMsg.mediaUrl || '').host;
        } catch {
          return 'unknown';
        }
      })();
      this.logger.error(
        `Failed to ingest media for message ${normalizedMsg.id} (host=${host}, status=${status ?? 'n/a'}): ${error?.message || error}`,
      );
      throw error;
    }
  }

  /**
   * Fetch an inbound message's media into our storage at a key the caller picks
   * (Task Engine WhatsApp proof photos). Null when it can't be downloaded.
   */
  async storeInboundMediaAt(
    normalizedMsg: NormalizedMessage,
    storageKey: string,
  ): Promise<{ storageKey: string; mimeType: string } | null> {
    if (!isInboundMediaType(normalizedMsg.type)) return null;
    try {
      const saved = await this.downloadAndStoreMedia(normalizedMsg, storageKey);
      if (!saved) return null;
      return {
        storageKey: saved.key ?? storageKey,
        mimeType: saved.mimeType || normalizedMsg.mimeType || 'image/jpeg',
      };
    } catch (err: any) {
      this.logger.warn(
        `Proof photo download failed for ${normalizedMsg.id}: ${err?.message || err}`,
      );
      return null;
    }
  }

  private async downloadAndStoreMedia(
    normalizedMsg: NormalizedMessage,
    storageKey: string,
  ) {
    const channel = normalizedMsg.channel || 'whatsapp';
    const mediaSource = this.resolveMediaSource(normalizedMsg);
    // Recovery jobs may omit mediaUrl after transient CDN URLs were stripped
    // from metadata — fall back to raw webhook payload (incl. Meta attachments).
    const mediaUrl =
      extractInboundMediaUrl(normalizedMsg.mediaUrl, normalizedMsg.rawPayload) ||
      this.extractMetaAttachmentUrl(normalizedMsg.rawPayload);

    if (mediaSource === 'evolution') {
      if (!this.hasEvolutionApiConfig()) {
        throw new Error('EVOLUTION_API_URL not configured for WhatsApp media');
      }
      return this.ingestEvolutionMedia(normalizedMsg, storageKey);
    }

    if (mediaSource === 'graph') {
      if (!mediaUrl) {
        throw new Error('Graph media message missing attachment URL');
      }
      return this.ingestGraphMedia(
        channel as 'instagram' | 'messenger',
        normalizedMsg.providerInstanceId,
        mediaUrl,
        storageKey,
        normalizedMsg.mimeType,
        normalizedMsg,
      );
    }

    if (mediaSource === 'meta_cloud') {
      return this.ingestMetaCloudMedia(normalizedMsg, storageKey);
    }

    if (mediaSource === 'doubletick') {
      if (!mediaUrl) {
        throw new Error(`DoubleTick media URL missing for ${normalizedMsg.id}`);
      }
      return this.ingestDoubletickMedia(
        normalizedMsg.providerInstanceId,
        mediaUrl,
        storageKey,
        normalizedMsg.mimeType,
      );
    }

    if (mediaSource === 'url') {
      if (!mediaUrl) {
        throw new Error(`Media URL missing for ${normalizedMsg.id}`);
      }
      return this.storage.uploadFromUrl(
        mediaUrl,
        storageKey,
        normalizedMsg.mimeType,
      );
    }

    throw new Error(`Unsupported media source for ${normalizedMsg.id}`);
  }

  private resolveMediaSource(
    normalizedMsg: NormalizedMessage,
  ): 'evolution' | 'doubletick' | 'graph' | 'meta_cloud' | 'url' {
    if (normalizedMsg.mediaSource === 'meta_cloud') return 'meta_cloud';
    if (normalizedMsg.mediaSource === 'graph') return 'graph';
    if (normalizedMsg.mediaSource === 'doubletick') return 'doubletick';

    const channel = normalizedMsg.channel || 'whatsapp';
    if (channel === 'instagram' || channel === 'messenger') return 'graph';

    if (
      channel === 'whatsapp' &&
      normalizedMsg.rawPayload &&
      this.isEvolutionWhatsappPayload(normalizedMsg.rawPayload)
    ) {
      return 'evolution';
    }

    return 'url';
  }

  private isEvolutionWhatsappPayload(raw: unknown): boolean {
    if (!raw || typeof raw !== 'object') return false;
    const payload = raw as Record<string, unknown>;
    if (payload.dtMessageId) return false;
    return !!(payload.key || payload.messageTimestamp);
  }

  /** Cloud API media: id from the webhook → download with the number's token → our storage. */
  private async ingestMetaCloudMedia(
    normalizedMsg: NormalizedMessage,
    storageKey: string,
  ) {
    const mediaId = metaCloudMediaId(normalizedMsg.rawPayload);
    if (!mediaId) {
      throw new Error(`Meta Cloud media id missing for ${normalizedMsg.id}`);
    }
    const [row] = await this.db.db
      .select({
        organizationId: whatsappInstances.organizationId,
        metadata: whatsappInstances.metadata,
      })
      .from(whatsappInstances)
      .where(
        eq(whatsappInstances.providerInstanceId, normalizedMsg.providerInstanceId),
      )
      .limit(1);
    const meta = (row?.metadata ?? {}) as Record<string, unknown>;
    const savedToken =
      typeof meta.accessToken === 'string' && meta.accessToken ? meta.accessToken : null;
    const wabaId = meta.wabaId ? String(meta.wabaId) : null;
    // "Connect Meta" token first (fresh after a reconnect); the number's saved token as fallback.
    const unified =
      row && wabaId
        ? await this.metaTokens
            ?.get(row.organizationId, { waba: wabaId })
            .then((r) => r?.token ?? null)
            .catch(() => null)
        : null;
    const candidates = [...new Set([unified, savedToken].filter((t): t is string => !!t))];
    if (!candidates.length) {
      throw new Error(
        `Missing Meta Cloud token for number ${normalizedMsg.providerInstanceId}`,
      );
    }
    let file: Awaited<ReturnType<MetaCloudApiClient['downloadMedia']>> | null = null;
    let lastError: unknown = null;
    for (const token of candidates) {
      try {
        file = await this.metaCloudApi.downloadMedia(token, mediaId);
        break;
      } catch (error) {
        // The other token may still be good (old number token after a reconnect, or the reverse).
        lastError = error;
      }
    }
    if (!file) throw lastError;
    return this.storage.uploadBuffer(
      storageKey,
      file.buffer,
      file.mimeType || normalizedMsg.mimeType,
    );
  }

  private async ingestDoubletickMedia(
    providerInstanceId: string,
    sourceUrl: string,
    storageKey: string,
    mimeType?: string,
  ) {
    const apiKey = await this.getDoubletickApiKey(providerInstanceId);
    if (!apiKey) {
      throw new Error(
        `Missing DoubleTick API key for instance ${providerInstanceId}`,
      );
    }

    // DoubleTick often fires the webhook before the file lands on data-storage
    // (S3 last-modified can be several seconds after webhook). Immediate GET → 403.
    const maxAttempts = 6;
    const delayMs = 3000;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (attempt > 1) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }

      try {
        return await this.storage.uploadFromUrl(
          sourceUrl,
          storageKey,
          mimeType,
          {
            headers: { Authorization: apiKey },
            stripAuthOnRedirect: true,
          },
        );
      } catch (error: any) {
        lastError = error;
        const status = error?.response?.status;
        const retryable = status === 403 || status === 404;
        if (!retryable || attempt === maxAttempts) {
          throw error;
        }
        this.logger.warn(
          `DoubleTick media not ready yet for ${providerInstanceId} (attempt ${attempt}/${maxAttempts}, HTTP ${status}); retrying in ${delayMs}ms`,
        );
      }
    }

    throw lastError;
  }

  private async getDoubletickApiKey(
    providerInstanceId: string,
  ): Promise<string | null> {
    const [row] = await this.db.db
      .select({
        provider: whatsappInstances.provider,
        metadata: whatsappInstances.metadata,
      })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.providerInstanceId, providerInstanceId))
      .limit(1);

    if (!row || row.provider !== 'doubletick') {
      return null;
    }

    const apiKey = (row.metadata as Record<string, unknown> | null)?.apiKey;
    return typeof apiKey === 'string' && apiKey.trim() ? apiKey.trim() : null;
  }

  private async ingestGraphMedia(
    channel: 'instagram' | 'messenger',
    providerInstanceId: string,
    sourceUrl: string,
    storageKey: string,
    mimeType?: string,
    normalizedMsg?: NormalizedMessage,
  ) {
    const accessToken = await this.getGraphAccessToken(
      channel,
      providerInstanceId,
    );
    if (!accessToken) {
      throw new Error(`Missing page access token for ${channel} instance`);
    }

    let downloadUrl = sourceUrl;
    if (isMetaSharePermalink(sourceUrl)) {
      const reelVideoId = extractMetaReelVideoId(normalizedMsg?.rawPayload);
      const resolved = await this.instagramGraph.resolvePlayableMediaUrl({
        accessToken,
        mediaUrl: sourceUrl,
        reelVideoId,
        messageId: normalizedMsg?.id,
      });
      if (!resolved) {
        // Meta never exposes another account's reel/post bytes via the API — not a token problem.
        throw new MetaShareNotDownloadableError(sourceUrl);
      }
      this.logger.log(
        `Resolved Meta share permalink to playable media for ${normalizedMsg?.id || storageKey}`,
      );
      downloadUrl = resolved;
    }

    return this.storage.uploadFromUrl(downloadUrl, storageKey, mimeType, {
      params: { access_token: accessToken },
    });
  }

  private extractMetaAttachmentUrl(raw: unknown): string | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const message = (raw as Record<string, unknown>).message;
    if (!message || typeof message !== 'object') return undefined;
    const attachments = (message as Record<string, unknown>).attachments;
    if (!Array.isArray(attachments) || attachments.length === 0) return undefined;
    return pickMetaAttachmentMediaUrl(attachments[0] as any);
  }

  private async getGraphAccessToken(
    channel: 'instagram' | 'messenger',
    instanceId: string,
  ): Promise<string | null> {
    if (channel === 'instagram') {
      const [row] = await this.db.db
        .select({ token: instagramInstances.pageAccessToken })
        .from(instagramInstances)
        .where(eq(instagramInstances.id, instanceId))
        .limit(1);
      return row?.token ?? null;
    }

    const [row] = await this.db.db
      .select({ token: messengerInstances.pageAccessToken })
      .from(messengerInstances)
      .where(eq(messengerInstances.id, instanceId))
      .limit(1);
    return row?.token ?? null;
  }

  private async ingestEvolutionMedia(
    normalizedMsg: NormalizedMessage,
    storageKey: string,
  ) {
    const base64Payload = await this.evolutionApi.getBase64FromMediaMessage(
      normalizedMsg.providerInstanceId,
      normalizedMsg.rawPayload,
      normalizedMsg.type === 'video',
    );

    const rawBase64 = base64Payload?.base64;
    if (!rawBase64 || typeof rawBase64 !== 'string') {
      throw new Error('Evolution API returned no base64 media payload');
    }

    const cleanBase64 = rawBase64.includes(';base64,')
      ? rawBase64.split(';base64,')[1]
      : rawBase64;

    const buffer = Buffer.from(cleanBase64, 'base64');
    return this.storage.uploadBuffer(
      storageKey,
      buffer,
      base64Payload.mimetype || normalizedMsg.mimeType,
    );
  }

  private fallbackMetadata(
    normalizedMsg: NormalizedMessage,
    opts?: {
      pending?: boolean;
      failed?: boolean;
      error?: string;
      attempt?: number;
    },
  ): MessageMediaMetadata | null {
    if (!isInboundMediaType(normalizedMsg.type)) {
      return null;
    }

    const mediaUrl =
      normalizedMsg.mediaSource === 'doubletick' ||
      isTransientInboundMediaUrl(normalizedMsg.mediaUrl)
        ? undefined
        : normalizedMsg.mediaUrl;

    const mediaSource = this.resolveMediaSource(normalizedMsg);
    const thumbnailDataUrl = extractWhatsappJpegThumbnailDataUrl(
      normalizedMsg.rawPayload,
    );

    return {
      mediaUrl,
      mediaType: normalizedMsg.type,
      fileName: normalizedMsg.fileName,
      mimeType: normalizedMsg.mimeType,
      channel: normalizedMsg.channel || 'whatsapp',
      providerInstanceId: normalizedMsg.providerInstanceId,
      messageId: normalizedMsg.id,
      mediaSource:
        mediaSource === 'url'
          ? undefined
          : (mediaSource as MessageMediaMetadata['mediaSource']),
      mediaRetryPayload: normalizedMsg.rawPayload,
      mediaIngestPending: opts?.pending === true,
      mediaIngestFailed: opts?.failed === true,
      mediaIngestAttempts: opts?.attempt,
      mediaIngestLastError: opts?.error?.slice(0, 500),
      ...(thumbnailDataUrl ? { thumbnailDataUrl } : {}),
    };
  }

  private inferFileName(content: string, type: string): string | undefined {
    const trimmed = content?.trim();
    if (!trimmed) return undefined;
    if (type === 'document' && /\.[a-z0-9]{2,5}$/i.test(trimmed)) {
      return trimmed;
    }
    return undefined;
  }

  private inferExtension(
    fileName: string | undefined,
    mimeType: string | undefined,
    type: string,
  ): string {
    if (fileName?.includes('.')) {
      return fileName.split('.').pop()!.toLowerCase();
    }
    if (mimeType?.includes('/')) {
      const part = mimeType.split('/')[1].split(';')[0].trim();
      if (part) return part.replace('jpeg', 'jpg');
    }
    const defaults: Record<string, string> = {
      image: 'jpg',
      video: 'mp4',
      audio: 'ogg',
      document: 'pdf',
    };
    return defaults[type] || 'bin';
  }

  private hasEvolutionApiConfig(): boolean {
    return !!process.env.EVOLUTION_API_URL && !!process.env.EVOLUTION_API_KEY;
  }
}
