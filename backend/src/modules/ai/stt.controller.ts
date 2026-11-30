import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import type { OrgAuthenticatedRequest } from '../../shared/auth/guards/organization-role.guard.js';
import { RequireRole } from '../../shared/auth/decorators/require-role.decorator.js';
import { AiCoreService } from './services/ai-core.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { messages } from '../../core/database/schema/conversations.js';
import { promises as fs } from 'node:fs';
import {
  findSttModel,
  HINGLISH_STT_PROMPT,
  localGgmlStat,
  openLocalGgmlStream,
  resolveDownloadUrl,
  SttProvidersService,
  transcribeWithSttChoice,
} from './services/stt-providers.service.js';

export { HINGLISH_STT_PROMPT };

type TranscribeBody = {
  /** Preferred: call-recording note id — loads storageKey/mediaUrl from metadata */
  noteId?: string;
  storageKey?: string;
  mediaUrl?: string;
  /** Optional base64 / data-URL audio when client already has bytes */
  audioBase64?: string;
  fileName?: string;
  mimeType?: string;
  /**
   * Catalog id from GET /ai/stt-models.
   * Local models must run on-device. Unavailable models (e.g. Deepgram Nova-3)
   * return a clear error. Omit / `server-whisper` uses org OpenAI/Groq fallback.
   */
  modelId?: string;
};

@Controller('ai')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
@RequireRole('owner', 'admin', 'manager', 'agent')
export class SttController {
  constructor(
    private readonly aiCore: AiCoreService,
    private readonly storage: StorageService,
    private readonly db: DatabaseService,
    private readonly sttProviders: SttProvidersService,
  ) {}

  @Get('stt-models')
  listModels() {
    return this.sttProviders.listPublicModels();
  }

  /**
   * Default: JSON `{ url }` so Dio/fetch can download from CDN/HF without
   * forwarding our JWT (and without Express `@Res` on Fastify — that 500'd).
   * Pass `?redirect=1` for a Fastify 302 to the same URL (browser convenience).
   */
  @Get('stt-models/:id/download')
  downloadModel(
    @Param('id') id: string,
    @Query('redirect') redirect?: string,
    @Res({ passthrough: true }) res?: FastifyReply,
  ) {
    const model = findSttModel(id);
    if (!model || model.engine !== 'local') {
      throw new BadRequestException(
        model?.unavailableReason ||
          `Unknown or non-downloadable STT model: ${id}`,
      );
    }

    const url = resolveDownloadUrl(model);
    const local = localGgmlStat(model);

    if (!url && !local) {
      throw new BadRequestException(
        `No download URL or local ggml for ${id}. Convert with scripts/dev/convert_shunya_stt_to_ggml.py and set STT_SHUNYA_GGML_URL or STT_SHUNYA_GGML_PATH.`,
      );
    }

    // Prefer public HF/CDN URL when set (clients fetch without our JWT).
    if (url) {
      const wantRedirect =
        redirect === '1' || redirect === 'true' || redirect === 'yes';
      if (wantRedirect && res) {
        return res.redirect(url);
      }
      return {
        url,
        fileName: `${model.id}.bin`,
        sizeBytes: model.sizeBytes,
        version: model.version,
        id: model.id,
        whisperSlot: model.whisperSlot,
        authRequired: false,
      };
    }

    // Stream from server disk via authenticated /bytes (JWT).
    return {
      url: `/ai/stt-models/${encodeURIComponent(id)}/bytes`,
      fileName: `${model.id}.bin`,
      sizeBytes: local!.sizeBytes,
      version: model.version,
      id: model.id,
      whisperSlot: model.whisperSlot,
      authRequired: true,
    };
  }

  /** Authenticated ggml byte stream (used when model lives on the API host). */
  @Get('stt-models/:id/bytes')
  async downloadModelBytes(
    @Param('id') id: string,
    @Res({ passthrough: false }) res: FastifyReply,
  ) {
    const model = findSttModel(id);
    if (!model || model.engine !== 'local') {
      throw new BadRequestException(
        model?.unavailableReason ||
          `Unknown or non-downloadable STT model: ${id}`,
      );
    }
    const opened = openLocalGgmlStream(model);
    if (!opened) {
      throw new BadRequestException(
        `Local ggml missing for ${id}. Set STT_SHUNYA_GGML_PATH or STT_SHUNYA_GGML_URL.`,
      );
    }

    res.header('Content-Type', 'application/octet-stream');
    res.header(
      'Content-Disposition',
      `attachment; filename="${model.id}.bin"`,
    );
    res.header('Content-Length', String(opened.sizeBytes));
    return res.send(opened.stream);
  }

  /**
   * Server-side STT.
   *
   * Nest Fastify has no Express FileInterceptor — clients must send JSON:
   * `{ noteId }` | `{ storageKey }` | `{ mediaUrl }` | `{ audioBase64 }`
   * plus optional `{ modelId }` for Deepgram / Shunya / legacy Whisper.
   */
  @Post('stt/transcribe')
  async transcribe(
    @Req() req: OrgAuthenticatedRequest,
    @Body() body: TranscribeBody = {},
  ): Promise<{
    text: string;
    source: string;
    model?: string;
    provider?: string;
  }> {
    const orgId = req.organizationId;
    const loaded = await this.resolveAudio(orgId, body || {});
    if (!loaded?.buffer?.length) {
      throw new BadRequestException(
        'Provide noteId, storageKey, mediaUrl, or audioBase64',
      );
    }

    try {
      return await transcribeWithSttChoice(
        { stt: this.sttProviders, aiCore: this.aiCore },
        orgId,
        loaded,
        body.modelId,
      );
    } catch (err: any) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(err?.message || 'Transcription failed');
    }
  }

  private async resolveAudio(
    orgId: string,
    body: TranscribeBody,
  ): Promise<{ buffer: Buffer; fileName: string; mimeType: string } | null> {
    let storageKey = (body.storageKey || '').trim() || null;
    let mediaUrl = (body.mediaUrl || '').trim() || null;
    let fileName = (body.fileName || '').trim() || 'recording.m4a';
    let mimeType = (body.mimeType || '').trim() || 'audio/mpeg';

    const noteId = (body.noteId || '').trim();
    if (noteId) {
      const [note] = await this.db.db
        .select({
          metadata: messages.metadata,
        })
        .from(messages)
        .where(
          and(
            eq(messages.id, noteId),
            eq(messages.organizationId, orgId),
            eq(messages.isInternal, true),
            isNull(messages.deletedAt),
          ),
        )
        .limit(1);
      if (!note) {
        throw new BadRequestException('Call recording note not found');
      }
      const meta =
        note.metadata && typeof note.metadata === 'object'
          ? (note.metadata as Record<string, unknown>)
          : {};
      if (!storageKey && typeof meta.storageKey === 'string') {
        storageKey = meta.storageKey.trim() || null;
      }
      if (!mediaUrl && typeof meta.mediaUrl === 'string') {
        mediaUrl = meta.mediaUrl.trim() || null;
      }
      if (typeof meta.fileName === 'string' && meta.fileName.trim()) {
        fileName = meta.fileName.trim();
      }
      if (typeof meta.mediaType === 'string' && meta.mediaType.trim()) {
        mimeType = meta.mediaType.trim();
      }
    }

    if (storageKey) {
      try {
        const obj = await this.storage.readObject(storageKey);
        if (obj) {
          let buffer = obj.buffer;
          if (!buffer && obj.path) {
            buffer = await fs.readFile(obj.path);
          }
          if (buffer?.length) {
            return {
              buffer,
              fileName:
                fileName || storageKey.split('/').pop() || 'recording.m4a',
              mimeType: obj.mimeType || mimeType,
            };
          }
        }
      } catch {
        // Fall through to mediaUrl / base64.
      }
    }

    if (body.audioBase64?.trim()) {
      const raw = body.audioBase64.trim();
      const b64 = raw.includes(',') ? raw.split(',').pop()! : raw;
      const buffer = Buffer.from(b64, 'base64');
      if (!buffer.length) {
        throw new BadRequestException('Invalid audioBase64');
      }
      return { buffer, fileName, mimeType };
    }

    if (mediaUrl) {
      const keyFromProxy = this.extractStorageKeyFromUrl(mediaUrl);
      if (keyFromProxy) {
        try {
          const obj = await this.storage.readObject(keyFromProxy);
          if (obj) {
            let buffer = obj.buffer;
            if (!buffer && obj.path) {
              buffer = await fs.readFile(obj.path);
            }
            if (buffer?.length) {
              return {
                buffer,
                fileName:
                  fileName ||
                  keyFromProxy.split('/').pop() ||
                  'recording.m4a',
                mimeType: obj.mimeType || mimeType,
              };
            }
          }
        } catch {
          // Fall through to HTTP fetch.
        }
      }

      const fetched = await fetch(mediaUrl);
      if (!fetched.ok) {
        throw new BadRequestException(
          `Failed to fetch mediaUrl (${fetched.status})`,
        );
      }
      const ab = await fetched.arrayBuffer();
      const buffer = Buffer.from(ab);
      if (!buffer.length) {
        throw new BadRequestException('Empty audio from mediaUrl');
      }
      const urlName = mediaUrl.split('?')[0].split('/').pop();
      return {
        buffer,
        fileName: fileName || urlName || 'recording.m4a',
        mimeType: fetched.headers.get('content-type') || mimeType,
      };
    }

    return null;
  }

  private extractStorageKeyFromUrl(url: string): string | null {
    try {
      const u = new URL(url, 'http://localhost');
      const qKey = u.searchParams.get('key');
      if (qKey?.trim()) return decodeURIComponent(qKey.trim());
      const marker = '/storage/media/';
      const idx = u.pathname.indexOf(marker);
      if (idx >= 0) {
        const rest = u.pathname.slice(idx + marker.length);
        if (rest) return decodeURIComponent(rest);
      }
    } catch {
      // ignore
    }
    return null;
  }
}
