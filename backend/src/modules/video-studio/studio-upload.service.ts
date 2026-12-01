import {
  BadRequestException,
  ConflictException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull, lt } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import {
  studioProjects,
  studioTakes,
  studioUploads,
} from '../../core/database/schema/video_studio.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import {
  STUDIO_UPLOAD_PART_BYTES,
  type StudioRecordingChecks,
} from './studio.types.js';
import { assertVideoStudioEnabled } from './video-studio-flags.js';
import {
  STUDIO_UPLOAD_TTL_MS,
  effectiveMaxTakes,
  expectedPartCount,
  isUuid,
  mergeUploadPart,
  missingUploadParts,
  nextTakeNumber,
  normalizeTakeDevice,
  normalizeTakeMime,
  normalizeUploadParts,
  projectAcceptsTakes,
  projectStatusAfterTake,
  sanitizeTakeChecks,
  studioPartError,
  studioTakeFileName,
  studioTakeStartError,
  uploadExpired,
  uploadReceivedBytes,
} from './studio-upload.util.js';

export type StudioTakeRow = typeof studioTakes.$inferSelect;
type StudioUploadRow = typeof studioUploads.$inferSelect;

export interface StudioStartTakeInput {
  mimeType: string;
  totalBytes: number;
  device?: string;
  checks?: StudioRecordingChecks | Record<string, unknown> | null;
}

export interface StudioStartTakeResult {
  take: StudioTakeRow;
  uploadId: string;
  partBytes: number;
  partCount: number;
  expiresAt: Date;
}

export interface StudioUploadStatus {
  uploadId: string;
  takeId: string;
  status: string;
  totalBytes: number;
  receivedBytes: number;
  partBytes: number;
  partCount: number;
  /** Part numbers the server already holds. */
  receivedParts: number[];
  /** Part numbers still to send. */
  missingParts: number[];
  expiresAt: Date;
}

/**
 * Take uploads for the Video Studio: a take (up to 400 MB) goes up in 8 MB parts through the API
 * into an S3 multipart upload, so the server never holds more than one part in memory.
 * Plan: docs/video-studio/plan.md §5.
 */
@Injectable()
export class StudioUploadService {
  private readonly logger = new Logger(StudioUploadService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
  ) {}

  /** 403 unless a Super Admin turned the studio on for this org. Returns the org settings. */
  async assertEnabled(orgId: string): Promise<Record<string, unknown>> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const settings = (org?.settings ?? {}) as Record<string, unknown>;
    assertVideoStudioEnabled(settings);
    return settings;
  }

  /** Creates the take row and opens its upload. The client then sends the parts and completes. */
  async startTake(
    orgId: string,
    userId: string | null | undefined,
    projectId: string,
    input: StudioStartTakeInput,
  ): Promise<StudioStartTakeResult> {
    const orgSettings = await this.assertEnabled(orgId);
    if (!isUuid(projectId)) throw new NotFoundException('Video not found');

    const startError = studioTakeStartError(input ?? ({} as never));
    if (startError) throw new BadRequestException(startError);
    const mimeType = normalizeTakeMime(input.mimeType)!;
    const totalBytes = Number(input.totalBytes);

    const [project] = await this.db.db
      .select({
        id: studioProjects.id,
        status: studioProjects.status,
        settings: studioProjects.settings,
      })
      .from(studioProjects)
      .where(
        and(
          eq(studioProjects.id, projectId),
          eq(studioProjects.organizationId, orgId),
          isNull(studioProjects.deletedAt),
        ),
      )
      .limit(1);
    if (!project) throw new NotFoundException('Video not found');
    if (!projectAcceptsTakes(project.status)) {
      throw new ConflictException(
        'This video is being edited by the AI right now. Record again when it has finished.',
      );
    }

    // An upload that was started and never finished must not hold a take slot for ever.
    await this.dropExpiredUploads(orgId, projectId);

    const studioSettings = (orgSettings.videoStudio ?? {}) as Record<
      string,
      unknown
    >;
    const projectSettings = (project.settings ?? {}) as Record<string, unknown>;
    const maxTakes = effectiveMaxTakes(
      projectSettings.maxTakes,
      studioSettings.maxTakes,
    );
    const existing = await this.db.db
      .select({ takeNumber: studioTakes.takeNumber })
      .from(studioTakes)
      .where(
        and(
          eq(studioTakes.projectId, projectId),
          eq(studioTakes.organizationId, orgId),
        ),
      );
    const takeNumber = nextTakeNumber(
      existing.map((take) => take.takeNumber),
      maxTakes,
    );
    if (takeNumber === null) {
      throw new BadRequestException(
        `This video already has ${existing.length} ${existing.length === 1 ? 'take' : 'takes'} (the limit is ${maxTakes}). Delete a take to record again.`,
      );
    }

    const storageKey = this.storage.buildObjectKey(
      'studio',
      orgId,
      projectId,
      'takes',
      studioTakeFileName(
        takeNumber,
        mimeType,
        `${Date.now()}-${randomUUID().slice(0, 8)}`,
      ),
    );
    const s3UploadId = await this.storage.createMultipartUpload(
      storageKey,
      mimeType,
    );
    const expiresAt = new Date(Date.now() + STUDIO_UPLOAD_TTL_MS);

    try {
      return await this.db.db.transaction(async (tx) => {
        const [take] = await tx
          .insert(studioTakes)
          .values({
            organizationId: orgId,
            projectId,
            takeNumber,
            status: 'uploading',
            mimeType,
            sizeBytes: totalBytes,
            device: normalizeTakeDevice(input.device),
            checks: sanitizeTakeChecks(input.checks),
            createdBy: userId ?? null,
          })
          .returning();
        const [upload] = await tx
          .insert(studioUploads)
          .values({
            organizationId: orgId,
            takeId: take.id,
            storageKey,
            s3UploadId,
            parts: [],
            totalBytes,
            receivedBytes: 0,
            status: 'open',
            expiresAt,
          })
          .returning({ id: studioUploads.id });
        return {
          take,
          uploadId: upload.id,
          partBytes: STUDIO_UPLOAD_PART_BYTES,
          partCount: expectedPartCount(totalBytes),
          expiresAt,
        };
      });
    } catch (error) {
      await this.storage
        .abortMultipartUpload(storageKey, s3UploadId)
        .catch(() => undefined);
      // Two starts at the same moment pick the same take number; the unique index stops the second.
      const pg = error as { code?: string; cause?: { code?: string } };
      if (pg?.code === '23505' || pg?.cause?.code === '23505') {
        throw new ConflictException(
          'Another take is starting for this video. Try again.',
        );
      }
      throw error;
    }
  }

  /** Stores one part (1-based). A part sent again replaces the earlier one, so a retry is safe. */
  async uploadPart(
    orgId: string,
    uploadId: string,
    partNumber: number,
    buf: Buffer,
  ): Promise<{
    partNumber: number;
    receivedBytes: number;
    totalBytes: number;
  }> {
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      throw new BadRequestException(
        'Send the part as the request body (Content-Type: application/octet-stream)',
      );
    }
    const upload = await this.openUpload(orgId, uploadId);
    const totalBytes = Number(upload.totalBytes ?? 0);
    const partError = studioPartError(partNumber, buf.length, totalBytes);
    if (partError) throw new BadRequestException(partError);

    let etag: string;
    try {
      etag = await this.storage.uploadPart(
        upload.storageKey,
        upload.s3UploadId,
        partNumber,
        buf,
      );
    } catch (error) {
      this.logger.warn(
        `Studio upload ${uploadId}: part ${partNumber} failed: ${(error as Error)?.message || error}`,
      );
      throw new ServiceUnavailableException(
        'Could not store this part of the video. Send it again.',
      );
    }

    // Parts can arrive in parallel: lock the row so no part is lost from the list.
    const receivedBytes = await this.db.db.transaction(async (tx) => {
      const [locked] = await tx
        .select({ parts: studioUploads.parts, status: studioUploads.status })
        .from(studioUploads)
        .where(
          and(
            eq(studioUploads.id, upload.id),
            eq(studioUploads.organizationId, orgId),
          ),
        )
        .for('update');
      if (!locked || locked.status !== 'open') {
        throw new ConflictException('This upload is already finished.');
      }
      const parts = mergeUploadPart(normalizeUploadParts(locked.parts), {
        n: partNumber,
        etag,
        size: buf.length,
      });
      const received = uploadReceivedBytes(parts);
      await tx
        .update(studioUploads)
        .set({ parts, receivedBytes: received, updatedAt: new Date() })
        .where(eq(studioUploads.id, upload.id));
      return received;
    });

    return { partNumber, receivedBytes, totalBytes };
  }

  /** Where an upload stands, so a client can resume after a lost connection. */
  async status(orgId: string, uploadId: string): Promise<StudioUploadStatus> {
    const upload = await this.findUpload(orgId, uploadId);
    const totalBytes = Number(upload.totalBytes ?? 0);
    const parts = normalizeUploadParts(upload.parts);
    return {
      uploadId: upload.id,
      takeId: upload.takeId,
      status:
        upload.status === 'open' && uploadExpired(upload.expiresAt)
          ? 'expired'
          : upload.status,
      totalBytes,
      receivedBytes: uploadReceivedBytes(parts),
      partBytes: STUDIO_UPLOAD_PART_BYTES,
      partCount: expectedPartCount(totalBytes),
      receivedParts: parts.map((part) => part.n),
      missingParts:
        upload.status === 'completed'
          ? []
          : missingUploadParts(parts, totalBytes),
      expiresAt: upload.expiresAt,
    };
  }

  /** Joins the parts into the take file. Take → 'uploaded', project → 'recorded'. */
  async complete(orgId: string, uploadId: string): Promise<StudioTakeRow> {
    const upload = await this.findUpload(orgId, uploadId);
    if (upload.status === 'completed') return this.takeOf(orgId, upload);
    if (upload.status !== 'open') {
      throw new ConflictException(
        upload.status === 'completing'
          ? 'This upload is being finished. Wait a moment.'
          : 'This upload is no longer open.',
      );
    }
    if (uploadExpired(upload.expiresAt)) {
      throw new GoneException(
        'This upload has expired. Start the take upload again.',
      );
    }

    const totalBytes = Number(upload.totalBytes ?? 0);
    const missing = missingUploadParts(
      normalizeUploadParts(upload.parts),
      totalBytes,
    );
    if (missing.length) {
      throw new BadRequestException(
        `The video is not fully uploaded yet. Missing parts: ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? ', ...' : ''}.`,
      );
    }

    // Claim the upload so two complete calls cannot both join it; parts are re-read under the claim.
    const [claimed] = await this.db.db
      .update(studioUploads)
      .set({ status: 'completing', updatedAt: new Date() })
      .where(
        and(
          eq(studioUploads.id, upload.id),
          eq(studioUploads.organizationId, orgId),
          eq(studioUploads.status, 'open'),
        ),
      )
      .returning();
    if (!claimed) {
      throw new ConflictException(
        'This upload is being finished. Wait a moment.',
      );
    }
    const parts = normalizeUploadParts(claimed.parts);

    try {
      if (missingUploadParts(parts, totalBytes).length) {
        throw new Error('parts changed while completing');
      }
      await this.storage.completeMultipartUpload(
        claimed.storageKey,
        claimed.s3UploadId,
        parts.map((part) => ({ partNumber: part.n, etag: part.etag })),
      );
    } catch (error) {
      await this.db.db
        .update(studioUploads)
        .set({ status: 'open', updatedAt: new Date() })
        .where(eq(studioUploads.id, claimed.id));
      this.logger.warn(
        `Studio upload ${uploadId}: complete failed: ${(error as Error)?.message || error}`,
      );
      throw new ServiceUnavailableException(
        'Could not finish the upload. Try again.',
      );
    }

    return this.db.db.transaction(async (tx) => {
      const now = new Date();
      await tx
        .update(studioUploads)
        .set({ status: 'completed', receivedBytes: totalBytes, updatedAt: now })
        .where(eq(studioUploads.id, claimed.id));
      const [take] = await tx
        .update(studioTakes)
        .set({
          status: 'uploaded',
          storageKey: claimed.storageKey,
          sizeBytes: totalBytes,
          error: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(studioTakes.id, claimed.takeId),
            eq(studioTakes.organizationId, orgId),
          ),
        )
        .returning();
      if (!take) throw new NotFoundException('Take not found');

      const [project] = await tx
        .select({ status: studioProjects.status })
        .from(studioProjects)
        .where(eq(studioProjects.id, take.projectId))
        .for('update');
      const nextStatus = project
        ? projectStatusAfterTake(project.status)
        : null;
      if (nextStatus) {
        await tx
          .update(studioProjects)
          .set({ status: nextStatus, error: null, updatedAt: now })
          .where(eq(studioProjects.id, take.projectId));
      }
      return take;
    });
  }

  /** Cancels an unfinished upload and removes its take, freeing the take slot. */
  async abort(
    orgId: string,
    uploadId: string,
  ): Promise<{ aborted: true; takeId: string }> {
    const upload = await this.findUpload(orgId, uploadId);
    if (upload.status === 'completed') {
      throw new BadRequestException(
        'This upload is already finished. Delete the take instead.',
      );
    }
    if (upload.status === 'completing') {
      throw new ConflictException(
        'This upload is being finished. Wait a moment.',
      );
    }
    await this.discardUpload(upload);
    return { aborted: true, takeId: upload.takeId };
  }

  /**
   * Cancels any unfinished upload of a take without touching the take row. For the caller that
   * deletes a take (its upload rows go with it by cascade, the stored parts would not).
   */
  async abortForTake(orgId: string, takeId: string): Promise<number> {
    if (!isUuid(takeId)) return 0;
    const open = await this.db.db
      .select()
      .from(studioUploads)
      .where(
        and(
          eq(studioUploads.takeId, takeId),
          eq(studioUploads.organizationId, orgId),
          inArray(studioUploads.status, ['open', 'completing']),
        ),
      );
    for (const upload of open) {
      await this.abortStoredParts(upload);
      await this.db.db
        .update(studioUploads)
        .set({ status: 'aborted', updatedAt: new Date() })
        .where(eq(studioUploads.id, upload.id));
    }
    return open.length;
  }

  /**
   * Cancels every upload past its expiry (all orgs; the cleanup run calls this) and removes takes
   * that never finished uploading. Returns how many uploads were cancelled.
   */
  async expireStaleUploads(now: Date = new Date()): Promise<number> {
    const stale = await this.db.db
      .select()
      .from(studioUploads)
      .where(
        and(
          inArray(studioUploads.status, ['open', 'completing']),
          lt(studioUploads.expiresAt, now),
        ),
      )
      .limit(500);
    for (const upload of stale) {
      try {
        await this.discardUpload(upload);
      } catch (error) {
        this.logger.warn(
          `Studio upload ${upload.id}: expiry failed: ${(error as Error)?.message || error}`,
        );
      }
    }
    return stale.length;
  }

  // ---- internals ----

  private async dropExpiredUploads(
    orgId: string,
    projectId: string,
  ): Promise<void> {
    const stale = await this.db.db
      .select({ upload: studioUploads })
      .from(studioUploads)
      .innerJoin(studioTakes, eq(studioTakes.id, studioUploads.takeId))
      .where(
        and(
          eq(studioUploads.organizationId, orgId),
          eq(studioTakes.projectId, projectId),
          eq(studioUploads.status, 'open'),
          lt(studioUploads.expiresAt, new Date()),
        ),
      );
    for (const { upload } of stale) await this.discardUpload(upload);
  }

  /** Drops the stored parts, then the take if it never finished (the upload row cascades). */
  private async discardUpload(upload: StudioUploadRow): Promise<void> {
    await this.abortStoredParts(upload);
    const removed = await this.db.db
      .delete(studioTakes)
      .where(
        and(
          eq(studioTakes.id, upload.takeId),
          eq(studioTakes.organizationId, upload.organizationId),
          eq(studioTakes.status, 'uploading'),
        ),
      )
      .returning({ id: studioTakes.id });
    if (!removed.length) {
      // The take already has a finished file (a second upload for it): keep the take.
      await this.db.db
        .update(studioUploads)
        .set({ status: 'aborted', updatedAt: new Date() })
        .where(eq(studioUploads.id, upload.id));
    }
  }

  private async abortStoredParts(upload: StudioUploadRow): Promise<void> {
    try {
      await this.storage.abortMultipartUpload(
        upload.storageKey,
        upload.s3UploadId,
      );
    } catch (error) {
      // Already gone in the bucket is fine; the row is still closed.
      this.logger.warn(
        `Studio upload ${upload.id}: abort in storage failed: ${(error as Error)?.message || error}`,
      );
    }
  }

  private async findUpload(
    orgId: string,
    uploadId: string,
  ): Promise<StudioUploadRow> {
    if (!isUuid(uploadId)) throw new NotFoundException('Upload not found');
    const [upload] = await this.db.db
      .select()
      .from(studioUploads)
      .where(
        and(
          eq(studioUploads.id, uploadId),
          eq(studioUploads.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!upload) throw new NotFoundException('Upload not found');
    return upload;
  }

  /** The upload, only while parts can still be added to it. */
  private async openUpload(
    orgId: string,
    uploadId: string,
  ): Promise<StudioUploadRow> {
    const upload = await this.findUpload(orgId, uploadId);
    if (upload.status !== 'open') {
      throw new ConflictException(
        upload.status === 'completed' || upload.status === 'completing'
          ? 'This upload is already finished.'
          : 'This upload is no longer open. Start the take upload again.',
      );
    }
    if (uploadExpired(upload.expiresAt)) {
      throw new GoneException(
        'This upload has expired. Start the take upload again.',
      );
    }
    return upload;
  }

  private async takeOf(
    orgId: string,
    upload: StudioUploadRow,
  ): Promise<StudioTakeRow> {
    const [take] = await this.db.db
      .select()
      .from(studioTakes)
      .where(
        and(
          eq(studioTakes.id, upload.takeId),
          eq(studioTakes.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!take) throw new NotFoundException('Take not found');
    return take;
  }
}
