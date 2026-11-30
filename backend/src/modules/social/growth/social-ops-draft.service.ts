import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { OnEvent } from '@nestjs/event-emitter';
import { Queue } from 'bullmq';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  opsFormSubmissions,
  opsForms,
} from '../../../core/database/schema/operations.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { MarketingMaterialsService } from '../../marketing-materials/marketing-materials.service.js';
import {
  OPS_SUBMISSION_CREATED_EVENT,
  type OpsSubmissionEvent,
} from '../../operations/forms/forms.service.js';
import { SocialPostsService } from '../social-posts.service.js';
import { SocialContentService } from '../content/social-content.service.js';
import { photosToMaterials } from './photo-materials.util.js';
import {
  OPS_DRAFTS_PER_DAY,
  OPS_PHOTOS_PER_POST,
  opsUpdate,
} from './ops-update.util.js';

export type OpsDraftOutcome =
  { status: 'drafted'; postId: string } | { status: 'skipped'; reason: string };

/**
 * G2.3: when the team submits an operations form the owner picked (e.g. "Block arrival"),
 * write a draft post from it with its photos. It waits in "Needs approval" like any AI draft.
 */
@Injectable()
export class SocialOpsDraftService {
  readonly logger = new Logger(SocialOpsDraftService.name);

  constructor(
    private readonly database: DatabaseService,
    @InjectQueue('social-content') private readonly queue: Queue,
    readonly storage: StorageService,
    readonly materials: MarketingMaterialsService,
    private readonly posts: SocialPostsService,
    private readonly content: SocialContentService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Queue a draft for a form the owner switched on. Never affects the form submission. */
  @OnEvent(OPS_SUBMISSION_CREATED_EVENT, { async: true })
  async onSubmitted(event: OpsSubmissionEvent): Promise<void> {
    try {
      const settings = await this.posts.getSettings(event.organizationId);
      if (!settings.opsDraftForms.includes(event.formId)) return;
      await this.queue.add(
        'ops-draft',
        {
          organizationId: event.organizationId,
          submissionId: event.submissionId,
        },
        {
          // Same submission once; a short delay lets a group bot finish attaching photos.
          jobId: `social-ops-${event.submissionId}`,
          delay: 30_000,
          attempts: 1,
          removeOnComplete: true,
          removeOnFail: 50,
        },
      );
    } catch (err) {
      this.logger.warn(
        `Ops draft not queued for ${event.submissionId}: ${(err as Error).message}`,
      );
    }
  }

  async draftFromSubmission(
    organizationId: string,
    submissionId: string,
  ): Promise<OpsDraftOutcome> {
    const [{ today, already }] = (await this.db.execute(sql`
      SELECT
        count(*) FILTER (WHERE created_at >= now() - interval '1 day')::int AS today,
        count(*) FILTER (WHERE metadata->>'submissionId' = ${submissionId})::int AS already
      FROM social_posts
      WHERE organization_id = ${organizationId} AND metadata->>'origin' = 'operations'
    `)) as unknown as { today: number; already: number }[];
    if (already > 0) return { status: 'skipped', reason: 'Already drafted' };
    if (today >= OPS_DRAFTS_PER_DAY) {
      return {
        status: 'skipped',
        reason: `Daily limit of ${OPS_DRAFTS_PER_DAY} operations drafts reached`,
      };
    }

    const [row] = await this.db
      .select({
        formId: opsFormSubmissions.formId,
        snapshot: opsFormSubmissions.formSnapshot,
        payload: opsFormSubmissions.payload,
        createdAt: opsFormSubmissions.createdAt,
        formName: opsForms.name,
      })
      .from(opsFormSubmissions)
      .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissions.formId))
      .where(
        and(
          eq(opsFormSubmissions.id, submissionId),
          eq(opsFormSubmissions.organizationId, organizationId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      );
    if (!row) return { status: 'skipped', reason: 'Submission not found' };

    const update = opsUpdate(row.snapshot ?? [], row.payload ?? {});
    if (!update.photos.length) {
      return { status: 'skipped', reason: 'No photo in this update' };
    }

    const materialIds = await photosToMaterials(
      this,
      organizationId,
      update.photos.slice(0, OPS_PHOTOS_PER_POST),
      {
        name: `${row.formName} ${row.createdAt.toISOString().slice(0, 10)}`,
        description: update.lines.join('; '),
        tag: 'from-operations',
      },
    );
    if (!materialIds.length) {
      return { status: 'skipped', reason: 'Photos could not be read' };
    }

    const out = await this.content.draftFromOperations(organizationId, {
      formName: row.formName,
      lines: update.lines,
      materialIds,
      submissionId,
      formId: row.formId,
    });
    return out.postId
      ? { status: 'drafted', postId: out.postId }
      : {
          status: 'skipped',
          reason: out.reason ?? 'The draft did not pass the checks',
        };
  }
}
