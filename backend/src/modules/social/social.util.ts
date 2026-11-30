import type {
  SocialChannel,
  SocialPlacement,
  SocialPostMedia,
  SocialPostStatus,
  SocialPostTargetStatus,
} from '../../core/database/schema/social.js';

/** Publish attempts per target before the post is marked failed for good. */
export const SOCIAL_MAX_ATTEMPTS = 3;

/** Minutes to wait before attempt N+1 (index = attempts already made - 1). */
export const SOCIAL_RETRY_DELAY_MINUTES = [2, 10];

/**
 * Our own per-account safety cap on API-published posts per rolling 24h. Kept well under
 * Meta's content publishing limits so a misconfigured schedule can't burn the account's quota.
 */
export const SOCIAL_DAILY_CAP_PER_ACCOUNT = 25;

/** A post stuck in 'publishing' this long means the worker died mid-publish. */
export const SOCIAL_STALE_PUBLISHING_MS = 30 * 60 * 1000;

export const IG_CAPTION_MAX = 2200;
export const IG_HASHTAG_MAX = 30;
export const SOCIAL_MEDIA_MAX = 10;
export const FB_CAPTION_MAX = 63206;
export const LINKEDIN_TEXT_MAX = 3000;
export const LINKEDIN_IMAGES_MAX = 9;
export const YOUTUBE_TITLE_MAX = 100;
export const YOUTUBE_DESCRIPTION_MAX = 5000;
const YOUTUBE_TAGS_MAX_CHARS = 400;

/** Roles that may approve posts and change social settings. Others with manage_marketing draft. */
const APPROVER_ROLES = new Set(['owner', 'admin', 'super_admin']);

export function isSocialApprover(role: string | null | undefined): boolean {
  return APPROVER_ROLES.has(String(role || ''));
}

/** Statuses a post can still be edited or deleted in (nothing is in flight or live). */
export const EDITABLE_STATUSES: readonly SocialPostStatus[] = [
  'draft',
  'pending_approval',
  'scheduled',
  'failed',
  'cancelled',
];

export function isEditableStatus(status: SocialPostStatus): boolean {
  return EDITABLE_STATUSES.includes(status);
}

export function isJpegMedia(media: SocialPostMedia): boolean {
  const mime = (media.mimeType || '').toLowerCase();
  if (mime) return mime === 'image/jpeg' || mime === 'image/jpg';
  const path = media.url.split('?')[0].toLowerCase();
  return path.endsWith('.jpg') || path.endsWith('.jpeg');
}

export function countHashtags(text: string): number {
  return (text.match(/(^|\s)#[^\s#]+/g) || []).length;
}

export interface SocialTargetDraft {
  channel: SocialChannel;
  captionOverride?: string | null;
}

/** Where a post goes on Facebook / Instagram. A missing or unknown value is the feed. */
export const SOCIAL_PLACEMENTS: readonly SocialPlacement[] = [
  'feed',
  'reel',
  'story',
];
export const REEL_MIN_SECONDS = 3;
export const REEL_MAX_SECONDS = 90;
export const STORY_MAX_VIDEO_SECONDS = 60;
export const STORY_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** Library tag of a vertical video (the video makers add it). */
export const VERTICAL_VIDEO_TAG = '9:16';

export function isSocialPlacement(value: unknown): value is SocialPlacement {
  return SOCIAL_PLACEMENTS.includes(value as SocialPlacement);
}

/** What we know about the one library file of a Reel or Story. */
export interface PlacementMediaFacts {
  tags?: string[] | null;
  /** Length of a video made here (marketing_videos); null = unknown. */
  seconds?: number | null;
  fileSize?: number | null;
}

/**
 * Meta's Reel and Story rules that can be checked before publishing. A feed post has none.
 * `draft` skips "nothing picked yet" so a draft can be saved first and filled in later.
 */
export function validatePlacement(
  placement: SocialPlacement,
  media: SocialPostMedia[],
  targets: { channel: SocialChannel }[],
  facts: PlacementMediaFacts | null | undefined,
  opts: { draft?: boolean } = {},
): string[] {
  if (placement === 'feed') return [];
  const label = placement === 'reel' ? 'Reel' : 'Story';
  const errors: string[] = [];
  if (
    targets.some((t) => t.channel !== 'facebook' && t.channel !== 'instagram')
  ) {
    errors.push(
      `A ${label} can only go to Facebook and Instagram accounts. Remove the other accounts or post to the feed.`,
    );
  }
  if (!media.length) {
    if (!opts.draft) {
      errors.push(
        placement === 'reel'
          ? 'A Reel needs one video.'
          : 'A Story needs one photo or video.',
      );
    }
    return errors;
  }
  if (media.length > 1) {
    errors.push(
      placement === 'reel'
        ? 'A Reel is one video. Remove the other photos/videos.'
        : 'A Story is one photo or video. Remove the others.',
    );
    return errors;
  }
  const item = media[0];
  const seconds = facts?.seconds ?? null;
  if (placement === 'reel') {
    if (item.mediaType !== 'video') {
      errors.push('A Reel needs a video, not a photo.');
      return errors;
    }
    if (!(facts?.tags ?? []).includes(VERTICAL_VIDEO_TAG)) {
      errors.push(
        'A Reel must be a vertical 9:16 video. Post this one to the feed, or make a 9:16 video.',
      );
    }
    if (
      seconds != null &&
      (seconds < REEL_MIN_SECONDS || seconds > REEL_MAX_SECONDS)
    ) {
      errors.push(
        `A Reel must be ${REEL_MIN_SECONDS} to ${REEL_MAX_SECONDS} seconds long; this video is ${Math.round(seconds)} seconds.`,
      );
    }
    return errors;
  }
  if (item.mediaType === 'video') {
    if (seconds != null && seconds > STORY_MAX_VIDEO_SECONDS) {
      errors.push(
        `A Story video can be up to ${STORY_MAX_VIDEO_SECONDS} seconds long; this video is ${Math.round(seconds)} seconds.`,
      );
    }
  } else if ((facts?.fileSize ?? 0) > STORY_MAX_IMAGE_BYTES) {
    errors.push('A Story photo can be up to 8 MB.');
  }
  return errors;
}

/**
 * What each channel's API will refuse, checked before a post can be submitted so the
 * owner hears about it while composing instead of at 9am when the publish fails.
 */
export function validatePostForChannels(
  caption: string,
  media: SocialPostMedia[],
  targets: SocialTargetDraft[],
): string[] {
  const errors: string[] = [];
  if (!targets.length) errors.push('Pick at least one account to post to.');
  if (media.length > SOCIAL_MEDIA_MAX) {
    errors.push(`A post can have at most ${SOCIAL_MEDIA_MAX} photos/videos.`);
  }

  for (const target of targets) {
    const text = (target.captionOverride ?? caption).trim();
    if (target.channel === 'instagram') {
      if (!media.length) {
        errors.push('Instagram posts need at least one photo or video.');
      }
      // PNG / WebP photos are fine: they are converted to JPEG for Instagram on publish.
      if (text.length > IG_CAPTION_MAX) {
        errors.push(
          `Instagram captions are limited to ${IG_CAPTION_MAX} characters.`,
        );
      }
      if (countHashtags(text) > IG_HASHTAG_MAX) {
        errors.push(`Instagram allows at most ${IG_HASHTAG_MAX} hashtags.`);
      }
    } else if (target.channel === 'facebook') {
      if (!text && !media.length) {
        errors.push('Facebook posts need text or at least one photo/video.');
      }
      const videos = media.filter((m) => m.mediaType === 'video').length;
      if (videos > 1 || (videos === 1 && media.length > 1)) {
        errors.push(
          'Facebook posts can have several photos or one video, not a mix.',
        );
      }
      if (text.length > FB_CAPTION_MAX) {
        errors.push('Facebook post text is too long.');
      }
    } else if (target.channel === 'linkedin') {
      if (!text && !media.length) {
        errors.push('LinkedIn posts need text or at least one photo/video.');
      }
      const videos = media.filter((m) => m.mediaType === 'video').length;
      if (videos > 1 || (videos === 1 && media.length > 1)) {
        errors.push(
          'LinkedIn posts can have several photos or one video, not a mix.',
        );
      }
      if (!videos && media.length > LINKEDIN_IMAGES_MAX) {
        errors.push(
          `LinkedIn posts can have at most ${LINKEDIN_IMAGES_MAX} photos.`,
        );
      }
      if (text.length > LINKEDIN_TEXT_MAX) {
        errors.push(
          `LinkedIn posts are limited to ${LINKEDIN_TEXT_MAX} characters.`,
        );
      }
    } else if (target.channel === 'youtube') {
      if (media.length !== 1 || media[0].mediaType !== 'video') {
        errors.push('YouTube needs exactly one video and no photos.');
      }
      if (!youtubeMetadata(text).title) {
        errors.push(
          'YouTube needs a title: the first line of the text is used as the title.',
        );
      }
      if (text.length > YOUTUBE_DESCRIPTION_MAX) {
        errors.push(
          `YouTube descriptions are limited to ${YOUTUBE_DESCRIPTION_MAX} characters.`,
        );
      }
    }
  }
  return [...new Set(errors)];
}

/** The post status once every target has settled (or some are still to retry). */
export function rollupPostStatus(
  targets: { status: SocialPostTargetStatus }[],
): SocialPostStatus {
  const live = targets.filter((t) => t.status !== 'skipped');
  if (!live.length) return 'failed';
  const published = live.filter((t) => t.status === 'published').length;
  if (published === live.length) return 'published';
  if (live.some((t) => t.status === 'pending' || t.status === 'publishing')) {
    return 'publishing';
  }
  return published > 0 ? 'partially_published' : 'failed';
}

/** When the next automatic retry runs, or null when attempts are used up. */
export function nextRetryAt(
  attemptsMade: number,
  now = new Date(),
): Date | null {
  if (attemptsMade >= SOCIAL_MAX_ATTEMPTS) return null;
  const delay =
    SOCIAL_RETRY_DELAY_MINUTES[Math.max(0, attemptsMade - 1)] ??
    SOCIAL_RETRY_DELAY_MINUTES[SOCIAL_RETRY_DELAY_MINUTES.length - 1];
  return new Date(now.getTime() + delay * 60 * 1000);
}

/** Errors a retry cannot fix: the owner has to reconnect or change the post. */
export function isPermanentPublishError(message: string): boolean {
  const msg = (message || '').toLowerCase();
  return (
    msg.includes('permission') ||
    msg.includes('access token') ||
    msg.includes('session has expired') ||
    msg.includes('invalid oauth') ||
    msg.includes('not connected') ||
    msg.includes('reconnect') ||
    msg.includes('quota') ||
    msg.includes('daily limit') ||
    msg.includes('only accepts jpeg') ||
    msg.includes('aspect ratio') ||
    msg.includes('unsupported')
  );
}

/** Plain-language hint appended to Graph permission errors. */
export function publishErrorHint(
  channel: SocialChannel,
  message: string,
): string {
  const msg = (message || '').toLowerCase();
  if (
    !msg.includes('permission') &&
    !msg.includes('(#10)') &&
    !msg.includes('(#200)')
  ) {
    return message;
  }
  if (channel === 'linkedin' || channel === 'youtube') {
    return `${message} — reconnect this account in Social Media → Settings and allow every permission asked for.`;
  }
  if (channel === 'facebook') {
    return `${message} — Facebook did not give Leadhood the right to post on this Page. Reconnect it in Social Media → Settings → Facebook, choose this Page, and keep "Manage posts" (pages_manage_posts) and "Read engagement" switched on.`;
  }
  return `${message} — reconnect this account in Social Media → Settings → Instagram and allow publishing (instagram_business_content_publish).`;
}

/** Graph returns relative permalinks for some objects (e.g. Page videos). */
export function absoluteFacebookUrl(
  link: string | null | undefined,
): string | null {
  if (!link) return null;
  if (/^https?:\/\//i.test(link)) return link;
  return `https://www.facebook.com${link.startsWith('/') ? '' : '/'}${link}`;
}

const HASHTAG_RE = /(^|\s)#([\p{L}\p{N}_]+)/gu;

/**
 * YouTube metadata from the post text: the first line (without hashtags) is the title, the
 * whole text is the description and hashtags become tags. YouTube rejects < and > anywhere.
 */
export function youtubeMetadata(text: string): {
  title: string;
  description: string;
  tags: string[];
} {
  const clean = (text || '').replace(/[<>]/g, '').trim();
  const firstLine =
    clean
      .split('\n')
      .map((l) => l.replace(HASHTAG_RE, '$1').replace(/\s+/g, ' ').trim())
      .find(Boolean) ?? '';
  let title = firstLine;
  if (title.length > YOUTUBE_TITLE_MAX) {
    const cut = title.slice(0, YOUTUBE_TITLE_MAX - 1);
    const space = cut.lastIndexOf(' ');
    title = `${(space > 60 ? cut.slice(0, space) : cut).trimEnd()}…`;
  }
  const tags: string[] = [];
  let tagChars = 0;
  for (const match of clean.matchAll(HASHTAG_RE)) {
    const tag = match[2];
    if (tags.includes(tag) || tagChars + tag.length > YOUTUBE_TAGS_MAX_CHARS)
      continue;
    tags.push(tag);
    tagChars += tag.length + 1;
  }
  return {
    title,
    description: clean.slice(0, YOUTUBE_DESCRIPTION_MAX),
    tags,
  };
}

/**
 * LinkedIn post text uses its "little text" format: reserved characters must be escaped or
 * the post is cut off at the first one. Hashtags are turned into real hashtag links.
 */
export function linkedInCommentary(text: string): string {
  const escape = (part: string) => part.replace(/[\\|{}@[\]()<>#*_~]/g, '\\$&');
  const source = (text || '').trim();
  let out = '';
  let last = 0;
  for (const match of source.matchAll(HASHTAG_RE)) {
    const start = match.index + match[1].length;
    out += escape(source.slice(last, start));
    out += `{hashtag|\\#|${escape(match[2])}}`;
    last = start + 1 + match[2].length;
  }
  return out + escape(source.slice(last));
}
