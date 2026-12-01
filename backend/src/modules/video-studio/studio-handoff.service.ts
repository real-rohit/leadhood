import {
  StudioGuidanceService,
  type StudioBriefPicks,
} from './studio-guidance.service.js';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import { marketingVideos } from '../../core/database/schema/marketing_videos.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { studioProjects } from '../../core/database/schema/video_studio.js';
import { whatsappStatusPosts } from '../../core/database/schema/whatsapp_status.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import {
  REWRITE_SCHEMA,
  writerSystemPrompt,
} from '../social/content/content-prompt.util.js';
import { SocialContentService } from '../social/content/social-content.service.js';
import { SocialPostsService } from '../social/social-posts.service.js';
import { isEditableStatus } from '../social/social.util.js';
import { WhatsappStatusService } from '../whatsapp-status/whatsapp-status.service.js';
import {
  STUDIO_OPS,
  studioAiDryRun,
  type StudioScript,
} from './studio.types.js';
import {
  autoPlacement,
  captionFacts,
  cleanCaption,
  fallbackCaption,
  handoffCaptionPrompt,
  normalizeHandoffInput,
  reelProblem,
  statusCaption,
  statusTime,
  storyProblem,
  type StudioHandoffChannel,
  type StudioHandoffInput,
  type StudioHandoffPlacement,
} from './studio-handoff.util.js';
import { assertVideoStudioEnabled } from './video-studio-flags.js';

export type {
  StudioHandoffChannel,
  StudioHandoffInput,
  StudioHandoffPlacement,
} from './studio-handoff.util.js';

export interface StudioHandoffResult {
  /** The social post draft (never published here); null when no Facebook / Instagram was asked. */
  socialPostId: string | null;
  /** WhatsApp Status entries, one per connected number; all are scheduled, none sent here. */
  statusPostIds: string[];
  caption: string;
  placement: StudioHandoffPlacement;
  /** When the Status entries go out (ISO); null when no Status was made. */
  statusScheduledAt: string | null;
  /** Things that were skipped, in words a person can read (e.g. "No Instagram account is connected"). */
  notes: string[];
  /**
   * With publishNow: the post's state after it was sent on ("scheduled" = goes out within a
   * minute, "pending_approval" = waits for an owner/admin). Unset for a plain hand-off.
   */
  socialPostStatus?: string | null;
  /** With publishNow: how many Status entries were sent at once. */
  statusPostedNow?: number;
}

type ProjectRow = typeof studioProjects.$inferSelect;
type SocialChannelId = Exclude<StudioHandoffChannel, 'whatsapp_status'>;

/** The socket event the studio pages listen to (VideoStudioService sends the same one). */
const STUDIO_SOCKET_EVENT = 'studio:project:updated';
const CHANNEL_NAME: Record<SocialChannelId, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
};

/**
 * Sends a finished studio video on: a social post **draft** (Facebook / Instagram, as a feed post,
 * Reel or Story) and / or WhatsApp Status entries. Nothing is published from here: the draft is
 * submitted (and, where needed, approved) in Social → Posts, and a Status is always queued for a
 * time, so it can still be changed or skipped in the Status planner.
 *
 * The project stays `rendered` after a hand-off. It becomes `posted` only when the post or a
 * Status with its video really went out (the two event handlers at the bottom).
 */
@Injectable()
export class StudioHandoffService {
  private readonly logger = new Logger(StudioHandoffService.name);

  constructor(
    private readonly database: DatabaseService,
    @Inject(forwardRef(() => SocialPostsService))
    private readonly posts: SocialPostsService,
    @Optional()
    @Inject(forwardRef(() => WhatsappStatusService))
    private readonly status?: WhatsappStatusService,
    @Optional()
    @Inject(forwardRef(() => SocialContentService))
    private readonly content?: SocialContentService,
    @Optional()
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai?: AiCoreService,
    @Optional() private readonly realtime?: RealtimeGateway,
    @Optional() private readonly guidance?: StudioGuidanceService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- hand-off (a person asked)

  async handoff(
    orgId: string,
    userId: string | null,
    projectId: string,
    input: StudioHandoffInput,
    role: string | null = null,
  ): Promise<StudioHandoffResult> {
    const { project, material, seconds } = await this.loadRendered(
      orgId,
      projectId,
    );
    const parsed = normalizeHandoffInput(input);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    const { channels, publishNow } = parsed.value;
    // "Publish now" ignores any time picked on the form.
    const scheduleAt = publishNow ? null : parsed.value.scheduleAt;
    const actorId = userId || null;

    const socialChannels = channels.filter(
      (c): c is SocialChannelId => c !== 'whatsapp_status',
    );
    const placement =
      parsed.value.placement ?? autoPlacement(project.aspect, seconds);
    if (socialChannels.length) {
      // Only an asked-for Reel / Story can be refused; the automatic pick always fits.
      const problem =
        placement === 'reel'
          ? reelProblem(project.aspect, seconds)
          : placement === 'story'
            ? storyProblem(seconds)
            : null;
      if (problem) throw new BadRequestException(problem);
    }

    const caption =
      parsed.value.caption ||
      (await this.writeCaption(orgId, project, placement));
    const notes: string[] = [];

    let socialPostId: string | null = null;
    if (socialChannels.length) {
      const targets = await this.socialTargets(orgId, socialChannels, notes);
      socialPostId = await this.saveDraft(orgId, actorId, project, {
        caption,
        media: [{ marketingMaterialId: material.id }],
        targets,
        placement,
        scheduledAt: scheduleAt ? scheduleAt.toISOString() : null,
      });
      await this.db
        .update(studioProjects)
        .set({ socialPostId, updatedAt: new Date() })
        .where(
          and(
            eq(studioProjects.id, project.id),
            eq(studioProjects.organizationId, orgId),
          ),
        );
    }

    // Publish now: send the draft on the way a Social page "Submit" does: an owner/admin's post
    // goes out at once, anyone else's waits for approval when the org asks for it.
    let socialPostStatus: string | null = null;
    if (publishNow && socialPostId) {
      try {
        const sent = await this.posts.submit(
          orgId,
          { userId: actorId, role: role ?? '' },
          socialPostId,
          null,
        );
        socialPostStatus = (sent as { status?: string } | null)?.status ?? null;
      } catch (err) {
        if (!(err instanceof BadRequestException)) throw err;
        notes.push(
          'The post was saved as a draft but could not be sent. Open it in Social to send it.',
        );
      }
    }

    let statusPostIds: string[] = [];
    let statusScheduledAt: string | null = null;
    let statusPostedNow = 0;
    if (channels.includes('whatsapp_status')) {
      const when = statusTime(scheduleAt);
      statusPostIds = await this.queueStatus(
        orgId,
        actorId,
        material.id,
        caption,
        when,
        notes,
      );
      if (statusPostIds.length) statusScheduledAt = when.toISOString();
      if (publishNow && this.status) {
        for (const id of statusPostIds) {
          try {
            await this.status.postNow(orgId, id);
            statusPostedNow++;
          } catch {
            notes.push(
              'A WhatsApp Status could not be posted now. It stays in the Status planner and goes out a little later.',
            );
          }
        }
        if (statusPostedNow === statusPostIds.length && statusPostedNow) {
          statusScheduledAt = new Date().toISOString();
        }
      }
    }

    if (!socialPostId && !statusPostIds.length) {
      throw new BadRequestException(
        notes.join(' ') || 'Nothing could be made from this video.',
      );
    }
    return {
      socialPostId,
      statusPostIds,
      caption,
      placement,
      statusScheduledAt,
      notes,
      ...(publishNow ? { socialPostStatus, statusPostedNow } : {}),
    };
  }

  // ---------------------------------------------------------------- after a render (automatic)

  /**
   * The post draft made right after a final render (the "make a post draft" setting; the render
   * service checks it). Facebook / Instagram only: a Status is never queued without a person
   * asking. Returns null when there is nothing to do (no connected account).
   *
   * A draft from an earlier render of the same project gets the new video and keeps its text.
   */
  async autoDraftAfterRender(
    orgId: string,
    projectId: string,
  ): Promise<StudioHandoffResult | null> {
    const { project, material, seconds } = await this.loadRendered(
      orgId,
      projectId,
    );
    let placement = autoPlacement(project.aspect, seconds);
    const media = [{ marketingMaterialId: material.id }];

    const earlier = await this.editablePost(orgId, project.socialPostId);
    if (earlier) {
      try {
        await this.posts.update(orgId, earlier.id, { media, placement });
      } catch (err) {
        if (!(err instanceof BadRequestException) || placement === 'feed') {
          throw err;
        }
        // The draft cannot be a Reel as it stands (e.g. it also goes to LinkedIn): keep it a
        // feed post with the new video.
        placement = 'feed';
        await this.posts.update(orgId, earlier.id, { media, placement });
      }
      return {
        socialPostId: earlier.id,
        statusPostIds: [],
        caption: earlier.caption,
        placement,
        statusScheduledAt: null,
        notes: [],
      };
    }

    const notes: string[] = [];
    const targets = await this.socialTargets(
      orgId,
      ['facebook', 'instagram'],
      notes,
    );
    // Nobody to post to: the video is in the library, a draft would only be noise.
    if (!targets.length) return null;

    const caption = await this.writeCaption(orgId, project, placement);
    const created = await this.posts.create(
      orgId,
      { userId: project.createdBy, role: 'member' },
      { caption, media, targets, placement },
    );
    await this.db
      .update(studioProjects)
      .set({ socialPostId: created.id, updatedAt: new Date() })
      .where(
        and(
          eq(studioProjects.id, project.id),
          eq(studioProjects.organizationId, orgId),
        ),
      );
    return {
      socialPostId: created.id,
      statusPostIds: [],
      caption,
      placement,
      statusScheduledAt: null,
      notes: [],
    };
  }

  // ---------------------------------------------------------------- pieces

  /** The project with its rendered library video; refuses when there is none. */
  private async loadRendered(orgId: string, projectId: string) {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    assertVideoStudioEnabled((org?.settings ?? {}) as Record<string, unknown>);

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
    if (!project) throw new NotFoundException('This video was not found.');
    if (!project.materialId) {
      throw new BadRequestException('Render the video before posting it.');
    }
    const [material] = await this.db
      .select({
        id: marketingMaterials.id,
        name: marketingMaterials.name,
        mediaType: marketingMaterials.mediaType,
      })
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.id, project.materialId),
          eq(marketingMaterials.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!material) {
      throw new BadRequestException(
        'The rendered video is no longer in Marketing Materials. Render it again.',
      );
    }
    const [video] = await this.db
      .select({ seconds: marketingVideos.durationSeconds })
      .from(marketingVideos)
      .where(
        and(
          eq(marketingVideos.organizationId, orgId),
          eq(marketingVideos.materialId, material.id),
        ),
      )
      .limit(1);
    const raw = video?.seconds == null ? NaN : Number(video.seconds);
    const seconds = Number.isFinite(raw) && raw > 0 ? raw : null;
    return { project, material, seconds };
  }

  /**
   * The caption for the post. Written by the AI in the org's brand voice from the script only
   * (STUDIO_OPS.caption counts toward the marketing AI budget). A dry run, a spent budget or a
   * failed call gives the plain caption made from the script's hook, CTA and hashtags.
   */
  private async writeCaption(
    orgId: string,
    project: ProjectRow,
    placement: StudioHandoffPlacement,
  ): Promise<string> {
    const facts = captionFacts(
      project.title,
      project.script as StudioScript | null,
    );
    const plain = fallbackCaption(facts);
    if (studioAiDryRun() || !this.content || !this.ai) return plain;
    try {
      await this.content.assertBudget(orgId);
      const ctx = await this.content.buildContext(orgId);
      const guide = this.guidance
        ? await this.guidance.forPicks(orgId, (project.source ?? {}) as StudioBriefPicks)
        : null;
      const maxHashtags = Number(ctx.strategy?.maxHashtags);
      const out = await this.ai.generateStructured<{ caption: string }>(
        orgId,
        STUDIO_OPS.caption,
        [
          handoffCaptionPrompt(ctx.businessName, facts, {
            placement,
            maxHashtags: Number.isFinite(maxHashtags) ? maxHashtags : 3,
          }),
          ...(guide?.captionRules.length
            ? ['', 'Rules from the video skills picked for this video:', ...guide.captionRules.map((r) => `- ${r}`)]
            : []),
        ].join('\n'),
        REWRITE_SCHEMA,
        writerSystemPrompt(ctx),
        'low',
      );
      return cleanCaption(out?.caption) || plain;
    } catch (err) {
      this.logger.warn(
        `Studio project ${project.id}: AI caption failed, using the script's own lines: ${(err as Error).message}`,
      );
      return plain;
    }
  }

  /** Connected accounts of the asked channels; a channel with none is noted, not an error. */
  private async socialTargets(
    orgId: string,
    channels: SocialChannelId[],
    notes: string[],
  ): Promise<{ channel: SocialChannelId; instanceId: string }[]> {
    const accounts = await this.posts.listChannels(orgId);
    const targets: { channel: SocialChannelId; instanceId: string }[] = [];
    for (const channel of channels) {
      const connected = accounts.filter(
        (a) => a.channel === channel && a.connected,
      );
      if (!connected.length) {
        notes.push(
          `No ${CHANNEL_NAME[channel]} account is connected, so the draft has none. Connect one in Social, then pick it on the draft.`,
        );
        continue;
      }
      for (const a of connected) {
        targets.push({ channel, instanceId: a.instanceId });
      }
    }
    return targets;
  }

  /** The project's earlier post when it can still be edited (not published, not in flight). */
  private async editablePost(
    orgId: string,
    postId: string | null,
  ): Promise<{ id: string; caption: string } | null> {
    if (!postId) return null;
    try {
      const post = await this.posts.get(orgId, postId);
      return isEditableStatus(post.status)
        ? { id: post.id, caption: post.caption }
        : null;
    } catch (err) {
      // Deleted in Social → Posts: a new draft is made.
      if (err instanceof NotFoundException) return null;
      throw err;
    }
  }

  /**
   * One draft per project: an earlier draft that can still be edited is updated (it goes back to
   * "draft", so it is submitted again); otherwise a new draft is created. Never submitted here.
   */
  private async saveDraft(
    orgId: string,
    userId: string | null,
    project: ProjectRow,
    dto: {
      caption: string;
      media: { marketingMaterialId: string }[];
      targets: { channel: SocialChannelId; instanceId: string }[];
      placement: StudioHandoffPlacement;
      scheduledAt: string | null;
    },
  ): Promise<string> {
    const earlier = await this.editablePost(orgId, project.socialPostId);
    if (earlier) {
      await this.posts.update(orgId, earlier.id, dto);
      return earlier.id;
    }
    const created = await this.posts.create(
      orgId,
      { userId: userId ?? project.createdBy, role: 'member' },
      dto,
    );
    return created.id;
  }

  /**
   * One scheduled Status per connected WhatsApp Web number. A number that already has this video
   * waiting is not given a second one (asking twice does not post twice).
   */
  private async queueStatus(
    orgId: string,
    userId: string | null,
    materialId: string,
    caption: string,
    when: Date,
    notes: string[],
  ): Promise<string[]> {
    if (!this.status) {
      notes.push('WhatsApp Status is not available on this server.');
      return [];
    }
    const numbers = await this.status.statusNumbers(orgId);
    if (!numbers.length) {
      notes.push(
        'No connected WhatsApp Web number can post a Status. Connect one in Settings, then try again.',
      );
      return [];
    }
    const waiting = await this.db
      .select({
        id: whatsappStatusPosts.id,
        instanceId: whatsappStatusPosts.whatsappInstanceId,
      })
      .from(whatsappStatusPosts)
      .where(
        and(
          eq(whatsappStatusPosts.organizationId, orgId),
          eq(whatsappStatusPosts.materialId, materialId),
          eq(whatsappStatusPosts.status, 'scheduled'),
          inArray(
            whatsappStatusPosts.whatsappInstanceId,
            numbers.map((n) => n.id),
          ),
        ),
      );
    const text = statusCaption(caption) || null;
    const ids: string[] = [];
    for (const number of numbers) {
      const already = waiting.find((w) => w.instanceId === number.id);
      if (already) {
        ids.push(already.id);
        continue;
      }
      try {
        const post = await this.status.addPost(orgId, userId, {
          whatsappInstanceId: number.id,
          materialId,
          scheduledAt: when.toISOString(),
          text,
        });
        ids.push(post.id);
      } catch (err) {
        // e.g. the number's daily Status limit; the other numbers still get theirs.
        notes.push(`${number.name}: ${(err as Error).message}`);
      }
    }
    return ids;
  }

  // ---------------------------------------------------------------- "posted" (really went out)

  /** A social post finished publishing: its studio project is posted. */
  @OnEvent('social.post.updated')
  async onSocialPostUpdated(payload: {
    organizationId?: string;
    postId?: string;
    status?: string;
  }): Promise<void> {
    if (!payload?.organizationId || !payload.postId) return;
    if (
      payload.status !== 'published' &&
      payload.status !== 'partially_published'
    ) {
      return;
    }
    await this.markPosted(
      payload.organizationId,
      eq(studioProjects.socialPostId, payload.postId),
    );
  }

  /** A WhatsApp Status went out (asked for here, or picked by a Status plan): same. */
  @OnEvent('social.status.updated')
  async onStatusUpdated(payload: {
    organizationId?: string;
    postId?: string;
    action?: string;
  }): Promise<void> {
    if (!payload?.organizationId || !payload.postId) return;
    if (payload.action !== 'posted') return;
    try {
      const [post] = await this.db
        .select({ materialId: whatsappStatusPosts.materialId })
        .from(whatsappStatusPosts)
        .where(
          and(
            eq(whatsappStatusPosts.id, payload.postId),
            eq(whatsappStatusPosts.organizationId, payload.organizationId),
          ),
        )
        .limit(1);
      if (!post?.materialId) return;
      await this.markPosted(
        payload.organizationId,
        eq(studioProjects.materialId, post.materialId),
      );
    } catch (err) {
      this.logger.warn(
        `Studio "posted" check after a Status failed: ${(err as Error).message}`,
      );
    }
  }

  /** rendered -> posted for the matching project (an event handler: never throws). */
  private async markPosted(orgId: string, match: SQL): Promise<void> {
    try {
      const rows = await this.db
        .update(studioProjects)
        .set({ status: 'posted', updatedAt: new Date() })
        .where(
          and(
            eq(studioProjects.organizationId, orgId),
            eq(studioProjects.status, 'rendered'),
            isNull(studioProjects.deletedAt),
            match,
          ),
        )
        .returning({
          id: studioProjects.id,
          status: studioProjects.status,
          step: studioProjects.step,
          progress: studioProjects.progress,
          error: studioProjects.error,
        });
      for (const row of rows) {
        this.realtime?.emitToOrganization(orgId, STUDIO_SOCKET_EVENT, {
          projectId: row.id,
          status: row.status,
          step: row.step ?? null,
          progress: row.progress ?? 0,
          error: row.error ?? null,
        });
      }
    } catch (err) {
      this.logger.warn(
        `Studio project not marked as posted: ${(err as Error).message}`,
      );
    }
  }
}
