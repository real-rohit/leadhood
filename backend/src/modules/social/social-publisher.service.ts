import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';
import type { SocialPlacement, SocialPostMedia } from '../../core/database/schema/social.js';
import {
  graphApiErrorMessage,
  instagramGraphBase,
} from '../instagram/utils/instagram-token.util.js';
import { absoluteFacebookUrl } from './social.util.js';
import { metaGraphBaseUrl, metaGraphVersion } from '../evolution/providers/meta-cloud-env.js';

/** Instagram-login tokens go to graph.instagram.com, Facebook Page tokens to graph.facebook.com. */
const igGraph = (token: string) => instagramGraphBase(token, metaGraphVersion());

/** How long to wait for Instagram to finish processing a video container. */
const IG_CONTAINER_POLL_MS = 5000;
const IG_CONTAINER_POLL_MAX = 60;

export interface PublishResult {
  externalId: string | null;
  permalink: string | null;
}

/**
 * Progress kept on the target row between attempts. Instagram containers stay valid for
 * 24h, so a retry reuses the container instead of uploading (and possibly posting) again.
 */
/** Facebook Story/Reel upload state kept across retries. */
export interface FacebookPublishProgress {
  fbPhotoId?: string;
  fbVideoId?: string;
  fbUploadUrl?: string;
  fbUploaded?: boolean;
  fbDone?: boolean;
  fbPostId?: string;
}

export interface InstagramPublishProgress {
  containerId?: string;
}

export interface FacebookPageAccount {
  pageId: string;
  accessToken: string;
}

/** A shop product tagged on an Instagram post (instagram_shopping_tag_products). */
export interface InstagramProductTag {
  productId: string;
  x?: number;
  y?: number;
}

/** Meta's product_tags value: photos take a position, reels do not. */
export function instagramProductTagsParam(
  tags: InstagramProductTag[] | undefined,
  mediaType: 'image' | 'video',
): Record<string, unknown> {
  const list = (tags ?? []).filter((t) => t.productId).slice(0, 5);
  if (!list.length) return {};
  return {
    product_tags: list.map((t, i) =>
      mediaType === 'video'
        ? { product_id: t.productId }
        : {
            product_id: t.productId,
            // Unplaced tags are spread along the lower third so they never sit on top of each other.
            x: clamp01(t.x ?? (i + 1) / (list.length + 1)),
            y: clamp01(t.y ?? 0.8),
          },
    ),
  };
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0.5));

export interface InstagramAccount {
  igUserId: string;
  accessToken: string;
}

export class SocialPublishError extends Error {
  constructor(
    message: string,
    /** True when retrying later may succeed (e.g. video still processing). */
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'SocialPublishError';
  }
}

/** Publishes organic posts through the Meta Graph API (Facebook Pages + Instagram Login). */
@Injectable()
export class SocialPublisherService {
  private readonly logger = new Logger(SocialPublisherService.name);

  constructor(private readonly http: HttpService) {}

  /** Exposed for tests; production waits between container status polls. */
  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async post<T>(
    url: string,
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<T> {
    try {
      const res = await lastValueFrom(
        this.http.post(url, body, { params: { access_token: accessToken } }),
      );
      return res.data as T;
    } catch (error) {
      throw new SocialPublishError(graphApiErrorMessage(error), true);
    }
  }

  private async get<T>(
    url: string,
    accessToken: string,
    params: Record<string, string> = {},
  ): Promise<T> {
    try {
      const res = await lastValueFrom(
        this.http.get(url, {
          params: { ...params, access_token: accessToken },
        }),
      );
      return res.data as T;
    } catch (error) {
      throw new SocialPublishError(graphApiErrorMessage(error), true);
    }
  }

  async publishFacebook(
    account: FacebookPageAccount,
    caption: string,
    media: SocialPostMedia[],
    opts: {
      placement?: SocialPlacement;
      progress?: FacebookPublishProgress;
      saveProgress?: (progress: FacebookPublishProgress) => Promise<void>;
    } = {},
  ): Promise<PublishResult> {
    if (opts.placement === 'story' || opts.placement === 'reel') {
      return this.facebookStoryOrReel(account, caption, media, opts.placement, opts.progress ?? {}, opts.saveProgress);
    }
    const { pageId, accessToken } = account;
    const message = caption.trim();
    let externalId: string | null = null;

    const video = media.find((m) => m.mediaType === 'video');
    if (video) {
      const res = await this.post<{ id?: string }>(
        `${metaGraphBaseUrl()}/${pageId}/videos`,
        accessToken,
        { file_url: video.url, ...(message ? { description: message } : {}) },
      );
      externalId = res.id ?? null;
    } else if (media.length === 1) {
      const res = await this.post<{ id?: string; post_id?: string }>(
        `${metaGraphBaseUrl()}/${pageId}/photos`,
        accessToken,
        { url: media[0].url, ...(message ? { caption: message } : {}) },
      );
      externalId = res.post_id ?? res.id ?? null;
    } else if (media.length > 1) {
      // Unpublished photos are invisible until attached, so re-uploading on retry is harmless.
      const photoIds: string[] = [];
      for (const item of media) {
        const res = await this.post<{ id?: string }>(
          `${metaGraphBaseUrl()}/${pageId}/photos`,
          accessToken,
          { url: item.url, published: false },
        );
        if (!res.id)
          throw new SocialPublishError(
            'Facebook did not return a photo id',
            true,
          );
        photoIds.push(res.id);
      }
      const res = await this.post<{ id?: string }>(
        `${metaGraphBaseUrl()}/${pageId}/feed`,
        accessToken,
        {
          ...(message ? { message } : {}),
          attached_media: photoIds.map((id) => ({ media_fbid: id })),
        },
      );
      externalId = res.id ?? null;
    } else {
      const res = await this.post<{ id?: string }>(
        `${metaGraphBaseUrl()}/${pageId}/feed`,
        accessToken,
        { message },
      );
      externalId = res.id ?? null;
    }

    return {
      externalId,
      permalink: await this.facebookPermalink(externalId, accessToken),
    };
  }

  /**
   * Page Story (photo or video) or Reel (video). Video uploads are resumable: the Meta video id
   * and upload state are saved, so a retry finishes the same upload instead of posting twice.
   */
  private async facebookStoryOrReel(
    account: FacebookPageAccount,
    caption: string,
    media: SocialPostMedia[],
    placement: 'story' | 'reel',
    progress: FacebookPublishProgress,
    saveProgress?: (progress: FacebookPublishProgress) => Promise<void>,
  ): Promise<PublishResult> {
    const { pageId, accessToken } = account;
    const item = media[0];
    if (media.length !== 1 || !item) {
      throw new SocialPublishError(`A Facebook ${placement} takes exactly one photo or video.`, false);
    }
    if (placement === 'reel' && item.mediaType !== 'video') {
      throw new SocialPublishError('A Facebook Reel needs a video.', false);
    }
    if (progress.fbDone) return { externalId: progress.fbPostId ?? null, permalink: null };
    const save = async (p: FacebookPublishProgress) => {
      Object.assign(progress, p);
      if (saveProgress) await saveProgress(progress);
    };

    if (placement === 'story' && item.mediaType !== 'video') {
      let photoId = progress.fbPhotoId;
      if (!photoId) {
        const photo = await this.post<{ id?: string }>(`${metaGraphBaseUrl()}/${pageId}/photos`, accessToken, {
          url: item.url,
          published: false,
        });
        if (!photo.id) throw new SocialPublishError('Facebook did not return a photo id', true);
        photoId = photo.id;
        await save({ fbPhotoId: photoId });
      }
      let res: { post_id?: string; id?: string };
      try {
        res = await this.post<{ post_id?: string; id?: string }>(
          `${metaGraphBaseUrl()}/${pageId}/photo_stories`,
          accessToken,
          { photo_id: photoId },
        );
      } catch (err) {
        // The Story may already be up; retrying with the same photo can't help and might double it.
        throw new SocialPublishError((err as Error).message, false);
      }
      const postId = res.post_id ?? res.id ?? null;
      await save({ fbDone: true, fbPostId: postId ?? undefined });
      return { externalId: postId, permalink: null };
    }

    const edge = placement === 'story' ? 'video_stories' : 'video_reels';
    let videoId = progress.fbVideoId;
    if (!videoId) {
      const start = await this.post<{ video_id?: string; upload_url?: string }>(
        `${metaGraphBaseUrl()}/${pageId}/${edge}`,
        accessToken,
        { upload_phase: 'start' },
      );
      if (!start.video_id) throw new SocialPublishError('Facebook did not start the video upload', true);
      videoId = start.video_id;
      await save({ fbVideoId: videoId, fbUploadUrl: start.upload_url });
    }
    if (!progress.fbUploaded) {
      const uploadUrl =
        progress.fbUploadUrl || `https://rupload.facebook.com/video-upload/${metaGraphVersion()}/${videoId}`;
      try {
        await lastValueFrom(
          this.http.post(uploadUrl, null, {
            headers: { Authorization: `OAuth ${accessToken}`, file_url: item.url },
            timeout: 10 * 60 * 1000,
          }),
        );
      } catch (error) {
        throw new SocialPublishError(graphApiErrorMessage(error), true);
      }
      await save({ fbUploaded: true });
    }
    const description = caption.trim();
    const res = await this.post<{ success?: boolean; post_id?: string; id?: string }>(
      `${metaGraphBaseUrl()}/${pageId}/${edge}`,
      accessToken,
      {
        video_id: videoId,
        upload_phase: 'finish',
        ...(placement === 'reel' ? { video_state: 'PUBLISHED', ...(description ? { description } : {}) } : {}),
      },
    );
    const postId = res.post_id ?? res.id ?? videoId;
    await save({ fbDone: true, fbPostId: postId });
    return {
      externalId: postId,
      permalink: placement === 'reel' ? await this.facebookPermalink(videoId, accessToken) : null,
    };
  }

  private async facebookPermalink(
    objectId: string | null,
    accessToken: string,
  ): Promise<string | null> {
    if (!objectId) return null;
    try {
      const res = await this.get<{ permalink_url?: string }>(
        `${metaGraphBaseUrl()}/${objectId}`,
        accessToken,
        { fields: 'permalink_url' },
      );
      return absoluteFacebookUrl(res.permalink_url);
    } catch (err) {
      // The post is live; a missing link is cosmetic.
      this.logger.warn(
        `Facebook permalink lookup failed for ${objectId}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  /**
   * Instagram content publishing: create a container (single image, reel, or carousel of
   * child containers), wait until it is FINISHED, then media_publish it.
   */
  async publishInstagram(
    account: InstagramAccount,
    caption: string,
    media: SocialPostMedia[],
    progress: InstagramPublishProgress,
    saveProgress: (progress: InstagramPublishProgress) => Promise<void>,
    placement: SocialPlacement = 'feed',
    extras: { productTags?: InstagramProductTag[] } = {},
  ): Promise<PublishResult> {
    if ((placement === 'story' || placement === 'reel') && media.length !== 1) {
      throw new SocialPublishError(`An Instagram ${placement} takes exactly one photo or video.`, false);
    }
    if (placement === 'reel' && media[0]?.mediaType !== 'video') {
      throw new SocialPublishError('An Instagram Reel needs a video.', false);
    }
    if (!media.length) {
      throw new SocialPublishError(
        'Instagram posts need at least one photo or video.',
        false,
      );
    }
    const { igUserId, accessToken } = account;
    const text = caption.trim();

    let containerId = progress.containerId;
    if (containerId) {
      const status = await this.containerStatus(containerId, accessToken);
      if (status === 'PUBLISHED') {
        // A previous attempt published but crashed before saving the result.
        return { externalId: null, permalink: null };
      }
      if (status === 'ERROR' || status === 'EXPIRED') containerId = undefined;
    }

    if (!containerId && placement === 'story') {
      // Stories take no caption.
      const item = media[0];
      containerId = await this.createContainer(igUserId, accessToken, {
        media_type: 'STORIES',
        ...(item.mediaType === 'video' ? { video_url: item.url } : { image_url: item.url }),
      });
      await saveProgress({ containerId });
    }

    if (!containerId) {
      if (media.length === 1) {
        const item = media[0];
        containerId = await this.createTaggedContainer(igUserId, accessToken, {
          ...(item.mediaType === 'video'
            ? { media_type: 'REELS', video_url: item.url }
            : { image_url: item.url }),
          ...(text ? { caption: text } : {}),
          ...instagramProductTagsParam(extras.productTags, item.mediaType),
        });
      } else {
        const children: string[] = [];
        // In a carousel the products are tagged on the first photo.
        const taggedIndex = media.findIndex((m) => m.mediaType === 'image');
        for (const [index, item] of media.entries()) {
          children.push(
            await this.createTaggedContainer(igUserId, accessToken, {
              is_carousel_item: true,
              ...(item.mediaType === 'video'
                ? { media_type: 'VIDEO', video_url: item.url }
                : { image_url: item.url }),
              ...(index === taggedIndex
                ? instagramProductTagsParam(extras.productTags, 'image')
                : {}),
            }),
          );
        }
        for (const child of children)
          await this.waitForContainer(child, accessToken);
        containerId = await this.createContainer(igUserId, accessToken, {
          media_type: 'CAROUSEL',
          children: children.join(','),
          ...(text ? { caption: text } : {}),
        });
      }
      await saveProgress({ containerId });
    }

    await this.waitForContainer(containerId, accessToken);

    const published = await this.post<{ id?: string }>(
      `${igGraph(accessToken)}/${igUserId}/media_publish`,
      accessToken,
      { creation_id: containerId },
    );
    const externalId = published.id ?? null;
    return {
      externalId,
      permalink: await this.instagramPermalink(externalId, accessToken),
    };
  }

  private async createContainer(
    igUserId: string,
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<string> {
    const res = await this.post<{ id?: string }>(
      `${igGraph(accessToken)}/${igUserId}/media`,
      accessToken,
      body,
    );
    if (!res.id)
      throw new SocialPublishError(
        'Instagram did not return a media container id',
        true,
      );
    return res.id;
  }

  /** Same as createContainer, but a refusal caused by product tags says so (and is not retried). */
  private async createTaggedContainer(
    igUserId: string,
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<string> {
    if (!body.product_tags) return this.createContainer(igUserId, accessToken, body);
    try {
      return await this.createContainer(igUserId, accessToken, body);
    } catch (err) {
      const msg = (err as Error).message;
      if (/product|shop|catalog|tag/i.test(msg)) {
        throw new SocialPublishError(
          `Instagram refused the product tags: ${msg} Remove the tags from the post, or check that the Instagram shop is approved and the products are in its catalog.`,
          false,
        );
      }
      throw err;
    }
  }

  /**
   * First comment under a post that just went live (hashtags or a link kept out of the caption).
   * Returns Meta's comment id.
   */
  async postFirstComment(
    channel: 'facebook' | 'instagram',
    accessToken: string,
    postExternalId: string,
    text: string,
  ): Promise<string | null> {
    const base = channel === 'facebook' ? metaGraphBaseUrl() : igGraph(accessToken);
    const res = await this.post<{ id?: string }>(
      `${base}/${postExternalId}/comments`,
      accessToken,
      { message: text.trim() },
    );
    return res.id ?? null;
  }

  private async containerStatus(
    containerId: string,
    accessToken: string,
  ): Promise<string> {
    const res = await this.get<{ status_code?: string }>(
      `${igGraph(accessToken)}/${containerId}`,
      accessToken,
      { fields: 'status_code' },
    );
    return String(res.status_code || 'IN_PROGRESS').toUpperCase();
  }

  private async waitForContainer(
    containerId: string,
    accessToken: string,
  ): Promise<void> {
    for (let i = 0; i < IG_CONTAINER_POLL_MAX; i += 1) {
      const status = await this.containerStatus(containerId, accessToken);
      if (status === 'FINISHED' || status === 'PUBLISHED') return;
      if (status === 'ERROR' || status === 'EXPIRED') {
        throw new SocialPublishError(
          `Instagram could not process the media (${status}). Check the format, size and aspect ratio.`,
          false,
        );
      }
      await this.sleep(IG_CONTAINER_POLL_MS);
    }
    throw new SocialPublishError(
      'Instagram is still processing the video; will retry.',
      true,
    );
  }

  private async instagramPermalink(
    mediaId: string | null,
    accessToken: string,
  ): Promise<string | null> {
    if (!mediaId) return null;
    try {
      const res = await this.get<{ permalink?: string }>(
        `${igGraph(accessToken)}/${mediaId}`,
        accessToken,
        {
          fields: 'permalink',
        },
      );
      return res.permalink ?? null;
    } catch (err) {
      this.logger.warn(
        `Instagram permalink lookup failed for ${mediaId}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  /** Captions of the account's recent Instagram posts (brand-voice import). */
  async recentInstagramCaptions(
    account: InstagramAccount,
    limit = 25,
  ): Promise<string[]> {
    const res = await this.get<{ data?: { caption?: string }[] }>(
      `${igGraph(account.accessToken)}/${account.igUserId}/media`,
      account.accessToken,
      { fields: 'caption', limit: String(limit) },
    );
    return (res.data || [])
      .map((m) => (m.caption || '').trim())
      .filter(Boolean);
  }

  /** Text of the Page's recent posts (brand-voice import). */
  async recentFacebookPosts(
    account: FacebookPageAccount,
    limit = 25,
  ): Promise<string[]> {
    const res = await this.get<{ data?: { message?: string }[] }>(
      `${metaGraphBaseUrl()}/${account.pageId}/posts`,
      account.accessToken,
      { fields: 'message', limit: String(limit) },
    );
    return (res.data || [])
      .map((p) => (p.message || '').trim())
      .filter(Boolean);
  }
}
