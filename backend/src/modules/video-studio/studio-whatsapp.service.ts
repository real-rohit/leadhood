import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import { studioProjects } from '../../core/database/schema/video_studio.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { probeMedia, runFfmpeg } from './render/ffmpeg-runner.js';
import {
  STUDIO_SHARE_METHODS,
  WHATSAPP_MAX_BYTES,
  whatsappArgs,
  whatsappLink,
  whatsappReady,
  type StudioShareMethod,
} from './studio-whatsapp.util.js';
import type { StudioActor } from './video-studio.service.js';

/**
 * Event other services listen to (the credits worker's `studio_events` table, when merged, stores
 * it). Payload: { type, organizationId, projectId, userId, method, at }.
 */
export const STUDIO_EVENT = 'studio.event';

export interface StudioWhatsappFile {
  url: string;
  sizeBytes: number;
  reencoded: boolean;
  /** wa.me fallback with the video link. */
  waLink: string;
  fileName: string;
}

/**
 * FR-33 "Send on WhatsApp / Status": the finished video as a 9:16 MP4 of at most 16 MB (made once
 * per render and kept next to it), for the phone's share sheet (Web Share API) or a wa.me link.
 * Every share is logged as `whatsapp_share`.
 */
@Injectable()
export class StudioWhatsappService {
  private readonly logger = new Logger(StudioWhatsappService.name);
  private readonly running = new Set<string>();

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private get db() {
    return this.database.db;
  }

  async exportFile(
    orgId: string,
    projectId: string,
  ): Promise<StudioWhatsappFile> {
    const [project] = await this.db
      .select()
      .from(studioProjects)
      .where(
        and(
          eq(studioProjects.id, projectId),
          eq(studioProjects.organizationId, orgId),
          isNull(studioProjects.deletedAt),
        ),
      )
      .limit(1);
    if (!project) throw new NotFoundException('Project not found');
    if (!project.materialId)
      throw new BadRequestException('Make the final video first.');
    const [material] = await this.db
      .select()
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.id, project.materialId),
          eq(marketingMaterials.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!material?.storageKey)
      throw new BadRequestException('Make the final video first.');
    const baseName = `${(project.title || 'video').replace(/[^\w-]+/g, '-').slice(0, 40) || 'video'}.mp4`;

    const size =
      material.fileSize ||
      (await this.storage.statObject(material.storageKey))?.sizeBytes ||
      0;
    if (whatsappReady({ sizeBytes: size, aspect: project.aspect })) {
      return {
        url: material.url,
        sizeBytes: size,
        reencoded: false,
        waLink: whatsappLink(material.url, project.title),
        fileName: baseName,
      };
    }

    // One small copy per render, kept next to it in the library.
    const key = this.storage.buildObjectKey(
      'products',
      orgId,
      'marketing',
      `whatsapp-${material.id}.mp4`,
    );
    const kept = await this.storage.statObject(key).catch(() => null);
    if (kept?.sizeBytes && kept.sizeBytes <= WHATSAPP_MAX_BYTES) {
      const url = this.storage.getPublicUrl(key);
      return {
        url,
        sizeBytes: kept.sizeBytes,
        reencoded: true,
        waLink: whatsappLink(url, project.title),
        fileName: baseName,
      };
    }

    if (this.running.has(material.id)) {
      throw new ConflictException(
        'The WhatsApp copy is being made. Try again in a minute.',
      );
    }
    this.running.add(material.id);
    const dir = await mkdtemp(join(tmpdir(), 'ventaiq-studio-wa-'));
    try {
      const input = join(dir, 'in.mp4');
      if (!(await this.storage.downloadToFile(material.storageKey, input))) {
        throw new NotFoundException('The video file was not found.');
      }
      const info = await probeMedia(input).catch(() => null);
      const durationMs = info?.durationMs || 60_000;
      const output = join(dir, 'whatsapp.mp4');
      let bytes = 0;
      for (const shrink of [1, 0.7, 0.45]) {
        await runFfmpeg(whatsappArgs(input, output, durationMs, shrink), {
          cwd: dir,
          durationMs,
          timeoutMs: 10 * 60_000,
        });
        bytes = (await stat(output)).size;
        if (bytes <= WHATSAPP_MAX_BYTES) break;
      }
      if (bytes > WHATSAPP_MAX_BYTES) {
        throw new BadRequestException(
          'This video is too long for WhatsApp (16 MB at most). Make a shorter cut and try again.',
        );
      }
      const uploaded = await this.storage.uploadFile(key, output, 'video/mp4');
      const url = uploaded.publicUrl || this.storage.getPublicUrl(key);
      return {
        url,
        sizeBytes: bytes,
        reencoded: true,
        waLink: whatsappLink(url, project.title),
        fileName: baseName,
      };
    } catch (err) {
      if (
        err instanceof BadRequestException ||
        err instanceof NotFoundException
      )
        throw err;
      this.logger.error(
        `WhatsApp copy of project ${projectId} failed: ${(err as Error).message}`,
      );
      throw new BadRequestException(
        'The WhatsApp copy could not be made. Try again.',
      );
    } finally {
      this.running.delete(material.id);
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /**
   * Logs a share as `whatsapp_share`. Stored in `studio_events` by StudioEventsService.onStudioEvent.
   *
   */
  async logShare(
    orgId: string,
    actor: StudioActor,
    projectId: string,
    method: unknown,
  ): Promise<{ logged: true }> {
    const m: StudioShareMethod = (
      STUDIO_SHARE_METHODS as readonly string[]
    ).includes(String(method))
      ? (method as StudioShareMethod)
      : 'wa_link';
    const event = {
      type: 'whatsapp_share',
      organizationId: orgId,
      projectId,
      userId: actor?.userId ?? null,
      method: m,
      at: new Date().toISOString(),
    };
    this.logger.log(`whatsapp_share ${JSON.stringify(event)}`);
    this.events?.emit(STUDIO_EVENT, event);
    return { logged: true };
  }
}
