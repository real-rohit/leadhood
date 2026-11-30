import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { and, asc, eq, gt, isNotNull, like, lt, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import {
  studioAssets,
  studioAvatars,
  studioProjects,
  studioTakes,
  studioVoices,
} from '../../core/database/schema/video_studio.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { StudioUploadService } from './studio-upload.service.js';
import {
  STUDIO_DELETED_PROJECT_GRACE_MS,
  clampKeepRawTakesDays,
  isStudioKeyOfOrg,
  studioRawFilesExpired,
} from './studio-upload.util.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** First run a little after boot, so a deploy does not start with a storage sweep. */
const FIRST_RUN_DELAY_MS = 10 * 60 * 1000;
const PAGE = 200;

export interface StudioCleanupResult {
  expiredUploads: number;
  takeFiles: number;
  assetFiles: number;
  /** Samples of deleted voices that were still stored. */
  voiceSamples: number;
  /** Files of deleted avatars that were still stored. */
  avatarFiles: number;
}

/**
 * Daily clean-up of private Video Studio footage (plan §4): raw takes, their editor proxies and
 * generated temp clips are deleted `keepRawTakesDays` after the project last changed, and uploads
 * that never finished are cancelled. The final render (a marketing material) is never touched.
 * Does not run where background workers are off (DISABLE_BACKGROUND_WORKERS=true).
 */
@Injectable()
export class StudioCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StudioCleanupService.name);
  private firstRun: ReturnType<typeof setTimeout> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly uploads: StudioUploadService,
  ) {}

  onModuleInit(): void {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    ) {
      return;
    }
    this.firstRun = setTimeout(
      () => void this.run('startup'),
      FIRST_RUN_DELAY_MS,
    );
    this.firstRun.unref();
    this.timer = setInterval(() => void this.run('daily'), DAY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.timer) clearInterval(this.timer);
    this.firstRun = null;
    this.timer = null;
  }

  /** One clean-up pass over every org. Safe to call by hand; a second call while one runs is a no-op. */
  async run(
    source: 'startup' | 'daily' | 'manual' = 'manual',
    now: Date = new Date(),
  ): Promise<StudioCleanupResult> {
    const result: StudioCleanupResult = {
      expiredUploads: 0,
      takeFiles: 0,
      assetFiles: 0,
      voiceSamples: 0,
      avatarFiles: 0,
    };
    if (this.running) return result;
    this.running = true;
    try {
      result.expiredUploads = await this.step('expired uploads', () =>
        this.uploads.expireStaleUploads(now),
      );
      result.takeFiles = await this.step('raw takes', () =>
        this.cleanTakes(now),
      );
      result.assetFiles = await this.step('temp clips', () =>
        this.cleanAssets(now),
      );
      result.voiceSamples = await this.step('deleted voice samples', () =>
        this.cleanVoiceSamples(),
      );
      result.avatarFiles = await this.step('deleted avatar files', () =>
        this.cleanAvatarFiles(),
      );
      if (
        result.expiredUploads ||
        result.takeFiles ||
        result.assetFiles ||
        result.voiceSamples ||
        result.avatarFiles
      ) {
        this.logger.log(
          `Studio cleanup (${source}): cancelled ${result.expiredUploads} expired uploads, deleted ${result.takeFiles} take files, ${result.assetFiles} temp clips, ${result.voiceSamples} voice samples and ${result.avatarFiles} avatar files`,
        );
      }
      return result;
    } finally {
      this.running = false;
    }
  }

  private async step(
    name: string,
    work: () => Promise<number>,
  ): Promise<number> {
    try {
      return await work();
    } catch (error) {
      this.logger.warn(
        `Studio cleanup: ${name} failed: ${(error as Error)?.message || error}`,
      );
      return 0;
    }
  }

  /** Raw take + proxy files past their keep-days. The take row stays, without its file keys. */
  private async cleanTakes(now: Date): Promise<number> {
    // Nothing younger than the shortest rule (one day) can be due.
    const newestPossible = new Date(
      now.getTime() - STUDIO_DELETED_PROJECT_GRACE_MS,
    );
    let deleted = 0;
    let afterId: string | null = null;
    for (;;) {
      const rows = await this.db.db
        .select({
          id: studioTakes.id,
          orgId: studioTakes.organizationId,
          storageKey: studioTakes.storageKey,
          proxyKey: studioTakes.proxyKey,
          createdAt: studioTakes.createdAt,
          projectUpdatedAt: studioProjects.updatedAt,
          projectDeletedAt: studioProjects.deletedAt,
          projectStatus: studioProjects.status,
          keepDays: sql<
            string | null
          >`${organizations.settings}->'videoStudio'->>'keepRawTakesDays'`,
        })
        .from(studioTakes)
        .innerJoin(studioProjects, eq(studioProjects.id, studioTakes.projectId))
        .innerJoin(
          organizations,
          eq(organizations.id, studioTakes.organizationId),
        )
        .where(
          and(
            or(
              isNotNull(studioTakes.storageKey),
              isNotNull(studioTakes.proxyKey),
            ),
            lt(studioTakes.createdAt, newestPossible),
            afterId ? gt(studioTakes.id, afterId) : undefined,
          ),
        )
        .orderBy(asc(studioTakes.id))
        .limit(PAGE);
      if (!rows.length) break;
      afterId = rows[rows.length - 1].id;

      for (const row of rows) {
        if (
          !studioRawFilesExpired({
            fileCreatedAt: row.createdAt,
            projectUpdatedAt: row.projectUpdatedAt,
            projectDeletedAt: row.projectDeletedAt,
            projectStatus: row.projectStatus,
            keepDays: clampKeepRawTakesDays(row.keepDays),
            now,
          })
        ) {
          continue;
        }
        const raw = await this.deleteKey(row.storageKey, row.orgId);
        const proxy = await this.deleteKey(row.proxyKey, row.orgId);
        if (!raw.cleared && !proxy.cleared) continue;
        await this.db.db
          .update(studioTakes)
          .set({
            ...(raw.cleared ? { storageKey: null } : {}),
            ...(proxy.cleared ? { proxyKey: null } : {}),
            updatedAt: new Date(),
          })
          .where(eq(studioTakes.id, row.id));
        deleted += raw.deleted + proxy.deleted;
      }
      if (rows.length < PAGE) break;
    }
    return deleted;
  }

  /**
   * Generated / copied B-roll files under `studio/` past their keep-days. Product media and the
   * final render live under `products/` and are never deleted here.
   */
  private async cleanAssets(now: Date): Promise<number> {
    const newestPossible = new Date(
      now.getTime() - STUDIO_DELETED_PROJECT_GRACE_MS,
    );
    let deleted = 0;
    let afterId: string | null = null;
    for (;;) {
      const rows = await this.db.db
        .select({
          id: studioAssets.id,
          orgId: studioAssets.organizationId,
          storageKey: studioAssets.storageKey,
          createdAt: studioAssets.createdAt,
          projectUpdatedAt: studioProjects.updatedAt,
          projectDeletedAt: studioProjects.deletedAt,
          projectStatus: studioProjects.status,
          keepDays: sql<
            string | null
          >`${organizations.settings}->'videoStudio'->>'keepRawTakesDays'`,
        })
        .from(studioAssets)
        .innerJoin(
          studioProjects,
          eq(studioProjects.id, studioAssets.projectId),
        )
        .innerJoin(
          organizations,
          eq(organizations.id, studioAssets.organizationId),
        )
        .where(
          and(
            like(studioAssets.storageKey, 'studio/%'),
            lt(studioAssets.createdAt, newestPossible),
            afterId ? gt(studioAssets.id, afterId) : undefined,
          ),
        )
        .orderBy(asc(studioAssets.id))
        .limit(PAGE);
      if (!rows.length) break;
      afterId = rows[rows.length - 1].id;

      for (const row of rows) {
        if (
          !studioRawFilesExpired({
            fileCreatedAt: row.createdAt,
            projectUpdatedAt: row.projectUpdatedAt,
            projectDeletedAt: row.projectDeletedAt,
            projectStatus: row.projectStatus,
            keepDays: clampKeepRawTakesDays(row.keepDays),
            now,
          })
        ) {
          continue;
        }
        const file = await this.deleteKey(row.storageKey, row.orgId);
        if (!file.cleared) continue;
        await this.db.db
          .update(studioAssets)
          .set({ storageKey: null, updatedAt: new Date() })
          .where(eq(studioAssets.id, row.id));
        deleted += file.deleted;
      }
      if (rows.length < PAGE) break;
    }
    return deleted;
  }

  /**
   * Voice samples (`studio/{org}/voices/…`) are not raw footage: a live voice keeps its sample.
   * Only the sample of a deleted voice whose file could not be removed at delete time goes here.
   */
  private async cleanVoiceSamples(): Promise<number> {
    const rows = await this.db.db
      .select({
        id: studioVoices.id,
        orgId: studioVoices.organizationId,
        sampleKey: studioVoices.sampleKey,
      })
      .from(studioVoices)
      .where(
        and(
          isNotNull(studioVoices.deletedAt),
          isNotNull(studioVoices.sampleKey),
        ),
      )
      .limit(PAGE);
    let deleted = 0;
    for (const row of rows) {
      const file = await this.deleteKey(row.sampleKey, row.orgId);
      if (!file.cleared) continue;
      await this.db.db
        .update(studioVoices)
        .set({ sampleKey: null, updatedAt: new Date() })
        .where(eq(studioVoices.id, row.id));
      deleted += file.deleted;
    }
    return deleted;
  }

  /** The photo / VRM file of a deleted avatar that could not be removed at delete time. */
  private async cleanAvatarFiles(): Promise<number> {
    const rows = await this.db.db
      .select({
        id: studioAvatars.id,
        orgId: studioAvatars.organizationId,
        fileKey: studioAvatars.fileKey,
      })
      .from(studioAvatars)
      .where(
        and(
          isNotNull(studioAvatars.deletedAt),
          isNotNull(studioAvatars.fileKey),
        ),
      )
      .limit(PAGE);
    let deleted = 0;
    for (const row of rows) {
      const file = await this.deleteKey(row.fileKey, row.orgId);
      if (!file.cleared) continue;
      await this.db.db
        .update(studioAvatars)
        .set({ fileKey: null, updatedAt: new Date() })
        .where(eq(studioAvatars.id, row.id));
      deleted += file.deleted;
    }
    return deleted;
  }

  /**
   * Deletes one stored file. `cleared` says the row may drop the key (deleted, or there was none
   * to keep); a key outside this org's `studio/` prefix is left alone and stays on the row.
   */
  private async deleteKey(
    key: string | null,
    orgId: string,
  ): Promise<{ cleared: boolean; deleted: number }> {
    if (!key) return { cleared: false, deleted: 0 };
    if (!isStudioKeyOfOrg(key, orgId)) return { cleared: false, deleted: 0 };
    try {
      await this.storage.delete(key);
      return { cleared: true, deleted: 1 };
    } catch (error) {
      this.logger.warn(
        `Studio cleanup: could not delete ${key}: ${(error as Error)?.message || error}`,
      );
      return { cleared: false, deleted: 0 };
    }
  }
}
