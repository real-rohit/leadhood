import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { lastValueFrom } from 'rxjs';
import type { SocialPostMedia } from '../../../core/database/schema/social.js';
import {
  SocialPublishError,
  type PublishResult,
} from '../social-publisher.service.js';
import { linkedInCommentary, youtubeMetadata } from '../social.util.js';

export const LINKEDIN_API = 'https://api.linkedin.com/rest';
export const YOUTUBE_UPLOAD_API =
  'https://www.googleapis.com/upload/youtube/v3/videos';

/** Media is buffered in memory, so keep a ceiling (template videos are ~5–30 MB). */
const MAX_MEDIA_BYTES =
  Math.max(10, Number(process.env.SOCIAL_MAX_VIDEO_MB) || 200) * 1024 * 1024;

const LINKEDIN_VIDEO_POLL_MS = 5000;
const LINKEDIN_VIDEO_POLL_MAX = 24;

export interface LinkedInAccount {
  /** urn:li:person:… or urn:li:organization:… */
  authorUrn: string;
  accessToken: string;
  apiVersion: string;
}

export interface YouTubeAccount {
  accessToken: string;
  privacyStatus: 'public' | 'unlisted' | 'private';
  categoryId: string;
}

/**
 * Kept on the target row between attempts (merged into its metadata), so a retry reuses
 * uploads and never creates a second post or video.
 */
export interface OAuthPublishProgress {
  linkedinMedia?: string[];
  linkedinPostUrn?: string;
  youtubeVideoId?: string;
}

type Provider = 'LinkedIn' | 'YouTube';

interface HttpErrorLike {
  message?: string;
  response?: {
    status?: number;
    data?: {
      message?: string;
      error?: string | { message?: string; errors?: { reason?: string }[] };
      error_description?: string;
    };
  };
}

/**
 * LinkedIn / Google API failure → SocialPublishError. Auth and quota problems are permanent
 * (a retry can't fix them); rate limits, timeouts and 5xx are retried.
 */
export function oauthApiError(
  provider: Provider,
  error: unknown,
): SocialPublishError {
  if (error instanceof SocialPublishError) return error;
  const err = error as HttpErrorLike;
  const status = err.response?.status;
  const data = err.response?.data;
  const nested = typeof data?.error === 'object' ? data.error : undefined;
  const reason = nested?.errors?.[0]?.reason || '';
  const message =
    nested?.message ||
    data?.message ||
    data?.error_description ||
    (typeof data?.error === 'string' ? data.error : '') ||
    err.message ||
    `${provider} API error`;

  if (status === 401) {
    return new SocialPublishError(
      `${provider} access token is invalid or expired — reconnect the account`,
      false,
    );
  }
  if (/quota|uploadLimitExceeded|rateLimitExceeded/i.test(reason)) {
    return new SocialPublishError(
      `${provider} daily quota reached (${reason}) — try again tomorrow`,
      false,
    );
  }
  const retryable =
    !status || status >= 500 || status === 429 || status === 408;
  return new SocialPublishError(`${provider}: ${message}`, retryable);
}

/** Publishes to LinkedIn (Posts API) and YouTube (Data API v3 resumable upload). */
@Injectable()
export class SocialOAuthPublisherService {
  private readonly logger = new Logger(SocialOAuthPublisherService.name);

  constructor(private readonly http: HttpService) {}

  /** Exposed for tests; production waits between video status polls. */
  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async download(
    provider: Provider,
    item: SocialPostMedia,
  ): Promise<{ bytes: Buffer; mimeType: string }> {
    try {
      const res = await lastValueFrom(
        this.http.get<ArrayBuffer>(item.url, {
          responseType: 'arraybuffer',
          maxContentLength: MAX_MEDIA_BYTES,
          timeout: 120_000,
        }),
      );
      const bytes = Buffer.from(res.data);
      const header = String(res.headers?.['content-type'] || '').split(';')[0];
      const mimeType =
        item.mimeType ||
        header ||
        (item.mediaType === 'video' ? 'video/mp4' : 'image/jpeg');
      return { bytes, mimeType };
    } catch (error) {
      const err = error as HttpErrorLike;
      if (/maxContentLength/i.test(err.message || '')) {
        throw new SocialPublishError(
          `${provider}: the file is larger than ${Math.round(MAX_MEDIA_BYTES / 1024 / 1024)} MB`,
          false,
        );
      }
      throw new SocialPublishError(
        `${provider}: could not read the media file (${err.message || 'download failed'})`,
        true,
      );
    }
  }

  // ---------------------------------------------------------------- LinkedIn

  private linkedInHeaders(account: LinkedInAccount) {
    return {
      Authorization: `Bearer ${account.accessToken}`,
      'LinkedIn-Version': account.apiVersion,
      'X-Restli-Protocol-Version': '2.0.0',
      'Content-Type': 'application/json',
    };
  }

  private async linkedIn<T>(
    account: LinkedInAccount,
    method: 'get' | 'post',
    path: string,
    body?: unknown,
  ): Promise<{ data: T; headers: Record<string, unknown> }> {
    const url = `${LINKEDIN_API}${path}`;
    const config = { headers: this.linkedInHeaders(account) };
    try {
      const res =
        method === 'get'
          ? await lastValueFrom(this.http.get<T>(url, config))
          : await lastValueFrom(this.http.post<T>(url, body, config));
      return {
        data: res.data,
        headers: res.headers || {},
      };
    } catch (error) {
      throw oauthApiError('LinkedIn', error);
    }
  }

  private async put(
    provider: Provider,
    url: string,
    bytes: Buffer,
    headers: Record<string, string>,
  ): Promise<{ data: unknown; headers: Record<string, unknown> }> {
    try {
      const res = await lastValueFrom(
        this.http.put(url, bytes, {
          headers,
          maxBodyLength: Infinity,
          maxContentLength: Infinity,
          timeout: 10 * 60_000,
        }),
      );
      return {
        data: res.data,
        headers: res.headers || {},
      };
    } catch (error) {
      throw oauthApiError(provider, error);
    }
  }

  async publishLinkedIn(
    account: LinkedInAccount,
    caption: string,
    media: SocialPostMedia[],
    progress: OAuthPublishProgress,
    saveProgress: (progress: OAuthPublishProgress) => Promise<void>,
  ): Promise<PublishResult> {
    if (progress.linkedinPostUrn) {
      // A previous attempt created the post but crashed before saving the result.
      return linkedInResult(progress.linkedinPostUrn);
    }

    let mediaUrns =
      progress.linkedinMedia?.length === media.length
        ? progress.linkedinMedia
        : undefined;
    if (!mediaUrns) {
      mediaUrns = [];
      for (const item of media) {
        mediaUrns.push(
          item.mediaType === 'video'
            ? await this.uploadLinkedInVideo(account, item)
            : await this.uploadLinkedInImage(account, item),
        );
      }
      if (mediaUrns.length) await saveProgress({ linkedinMedia: mediaUrns });
    }

    const video = media.findIndex((m) => m.mediaType === 'video');
    if (video >= 0) {
      await this.waitForLinkedInVideo(account, mediaUrns[video], saveProgress);
    }

    const content =
      mediaUrns.length === 1
        ? { media: { id: mediaUrns[0] } }
        : mediaUrns.length > 1
          ? { multiImage: { images: mediaUrns.map((id) => ({ id })) } }
          : undefined;

    const res = await this.linkedIn<unknown>(account, 'post', '/posts', {
      author: account.authorUrn,
      commentary: linkedInCommentary(caption),
      visibility: 'PUBLIC',
      distribution: {
        feedDistribution: 'MAIN_FEED',
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      ...(content ? { content } : {}),
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    });
    const urn =
      headerValue(res.headers, 'x-restli-id') ||
      headerValue(res.headers, 'x-linkedin-id');
    if (!urn) {
      // Created (201) but no id header: the post is live, only the link is missing.
      this.logger.warn('LinkedIn post created without an x-restli-id header');
      return { externalId: null, permalink: null };
    }
    await saveProgress({ linkedinPostUrn: urn });
    return linkedInResult(urn);
  }

  private async uploadLinkedInImage(
    account: LinkedInAccount,
    item: SocialPostMedia,
  ): Promise<string> {
    const { bytes, mimeType } = await this.download('LinkedIn', item);
    const init = await this.linkedIn<{
      value?: { uploadUrl?: string; image?: string };
    }>(account, 'post', '/images?action=initializeUpload', {
      initializeUploadRequest: { owner: account.authorUrn },
    });
    const { uploadUrl, image } = init.data.value ?? {};
    if (!uploadUrl || !image) {
      throw new SocialPublishError(
        'LinkedIn did not return an image upload',
        true,
      );
    }
    await this.put('LinkedIn', uploadUrl, bytes, {
      Authorization: `Bearer ${account.accessToken}`,
      'Content-Type': mimeType,
    });
    return image;
  }

  private async uploadLinkedInVideo(
    account: LinkedInAccount,
    item: SocialPostMedia,
  ): Promise<string> {
    const { bytes } = await this.download('LinkedIn', item);
    const init = await this.linkedIn<{
      value?: {
        video?: string;
        uploadToken?: string;
        uploadInstructions?: {
          uploadUrl: string;
          firstByte: number;
          lastByte: number;
        }[];
      };
    }>(account, 'post', '/videos?action=initializeUpload', {
      initializeUploadRequest: {
        owner: account.authorUrn,
        fileSizeBytes: bytes.length,
        uploadCaptions: false,
        uploadThumbnail: false,
      },
    });
    const {
      video,
      uploadToken = '',
      uploadInstructions = [],
    } = init.data.value ?? {};
    if (!video || !uploadInstructions.length) {
      throw new SocialPublishError(
        'LinkedIn did not return a video upload',
        true,
      );
    }
    // Large files come back split into ~4 MB parts; each part's ETag proves it arrived.
    const partIds: string[] = [];
    for (const part of uploadInstructions) {
      const res = await this.put(
        'LinkedIn',
        part.uploadUrl,
        bytes.subarray(part.firstByte, part.lastByte + 1),
        { 'Content-Type': 'application/octet-stream' },
      );
      const etag = headerValue(res.headers, 'etag');
      if (!etag) {
        throw new SocialPublishError(
          'LinkedIn video upload was not confirmed',
          true,
        );
      }
      partIds.push(etag);
    }
    await this.linkedIn(account, 'post', '/videos?action=finalizeUpload', {
      finalizeUploadRequest: { video, uploadToken, uploadedPartIds: partIds },
    });
    return video;
  }

  private async waitForLinkedInVideo(
    account: LinkedInAccount,
    videoUrn: string,
    saveProgress: (progress: OAuthPublishProgress) => Promise<void>,
  ): Promise<void> {
    for (let i = 0; i < LINKEDIN_VIDEO_POLL_MAX; i++) {
      const res = await this.linkedIn<{ status?: string }>(
        account,
        'get',
        `/videos/${encodeURIComponent(videoUrn)}`,
      );
      const status = res.data.status;
      if (status === 'AVAILABLE') return;
      if (status === 'PROCESSING_FAILED') {
        // Upload again on the next attempt.
        await saveProgress({ linkedinMedia: [] });
        throw new SocialPublishError(
          'LinkedIn could not process the video',
          true,
        );
      }
      await this.sleep(LINKEDIN_VIDEO_POLL_MS);
    }
    throw new SocialPublishError(
      'LinkedIn is still processing the video; it will be posted on the next try',
      true,
    );
  }

  // ---------------------------------------------------------------- YouTube

  async publishYouTube(
    account: YouTubeAccount,
    caption: string,
    media: SocialPostMedia[],
    progress: OAuthPublishProgress,
    saveProgress: (progress: OAuthPublishProgress) => Promise<void>,
  ): Promise<PublishResult> {
    if (progress.youtubeVideoId) return youtubeResult(progress.youtubeVideoId);

    const video = media.find((m) => m.mediaType === 'video');
    if (!video || media.length !== 1) {
      throw new SocialPublishError(
        'YouTube needs exactly one video and no photos.',
        false,
      );
    }
    const meta = youtubeMetadata(caption);
    if (!meta.title) {
      throw new SocialPublishError(
        'YouTube needs a title (the first line of the text).',
        false,
      );
    }
    const { bytes, mimeType } = await this.download('YouTube', video);

    let sessionUrl: string;
    try {
      const res = await lastValueFrom(
        this.http.post(
          `${YOUTUBE_UPLOAD_API}?uploadType=resumable&part=snippet,status`,
          {
            snippet: {
              title: meta.title,
              description: meta.description,
              ...(meta.tags.length ? { tags: meta.tags } : {}),
              categoryId: account.categoryId,
            },
            status: {
              privacyStatus: account.privacyStatus,
              selfDeclaredMadeForKids: false,
              embeddable: true,
            },
          },
          {
            headers: {
              Authorization: `Bearer ${account.accessToken}`,
              'Content-Type': 'application/json; charset=UTF-8',
              'X-Upload-Content-Type': mimeType,
              'X-Upload-Content-Length': String(bytes.length),
            },
          },
        ),
      );
      sessionUrl = String(res.headers?.['location'] || '');
    } catch (error) {
      throw oauthApiError('YouTube', error);
    }
    if (!sessionUrl) {
      throw new SocialPublishError('YouTube did not start the upload', true);
    }

    const res = await this.put('YouTube', sessionUrl, bytes, {
      Authorization: `Bearer ${account.accessToken}`,
      'Content-Type': mimeType,
    });
    const id = (res.data as { id?: string } | null)?.id;
    if (!id)
      throw new SocialPublishError('YouTube did not return a video id', true);
    await saveProgress({ youtubeVideoId: id });
    return youtubeResult(id);
  }
}

function headerValue(headers: Record<string, unknown>, name: string): string {
  const value = headers[name];
  return typeof value === 'string' ? value : '';
}

function linkedInResult(urn: string): PublishResult {
  return {
    externalId: urn,
    permalink: `https://www.linkedin.com/feed/update/${urn}/`,
  };
}

/** youtu.be links open Shorts in the Shorts player and normal videos as usual. */
function youtubeResult(id: string): PublishResult {
  return { externalId: id, permalink: `https://youtu.be/${id}` };
}
