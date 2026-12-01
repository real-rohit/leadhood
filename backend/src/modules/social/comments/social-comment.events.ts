import type { SocialCommentChannel } from '../../../core/database/schema/social.js';

/** Emitted by the Facebook / Instagram webhook handlers for every new comment on a connected account. */
export const SOCIAL_COMMENT_RECEIVED = 'social.comment.received';

export interface RawSocialComment {
  externalId: string;
  postExternalId: string | null;
  parentExternalId: string | null;
  authorExternalId: string | null;
  authorName: string | null;
  authorUsername: string | null;
  text: string;
  commentedAt: Date;
}

export interface SocialCommentReceivedEvent {
  organizationId: string;
  channel: SocialCommentChannel;
  instanceId: string;
  /** The Page / Instagram account id that owns the post (to ignore our own comments). */
  ownerExternalIds: string[];
  comment: RawSocialComment;
}

const str = (v: unknown): string | null => {
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (typeof v === 'number') return String(v);
  return null;
};

function toDate(v: unknown): Date {
  const n = typeof v === 'number' ? v : Number(v);
  if (Number.isFinite(n) && n > 0) return new Date(n < 1e12 ? n * 1000 : n);
  if (typeof v === 'string') {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

/** Page webhook `changes[]` item for `feed`: a new comment on a Page post. */
export function parseFacebookCommentChange(
  change: any,
): RawSocialComment | null {
  if (change?.field !== 'feed') return null;
  const v = change.value;
  if (!v || v.item !== 'comment' || v.verb !== 'add') return null;
  const externalId = str(v.comment_id);
  const text = str(v.message);
  if (!externalId || !text) return null;
  const postId = str(v.post_id);
  const parentId = str(v.parent_id);
  return {
    externalId,
    postExternalId: postId,
    // A comment whose parent is the post itself is top-level.
    parentExternalId: parentId && parentId !== postId ? parentId : null,
    authorExternalId: str(v.from?.id),
    authorName: str(v.from?.name),
    authorUsername: null,
    text,
    commentedAt: toDate(v.created_time),
  };
}

/** Instagram webhook `changes[]` item for `comments`. */
export function parseInstagramCommentChange(
  change: any,
): RawSocialComment | null {
  if (change?.field !== 'comments') return null;
  const v = change.value;
  const externalId = str(v?.id);
  const text = str(v?.text);
  if (!externalId || !text) return null;
  return {
    externalId,
    postExternalId: str(v.media?.id),
    parentExternalId: str(v.parent_id),
    authorExternalId: str(v.from?.id),
    authorName: null,
    authorUsername: str(v.from?.username),
    text,
    commentedAt: toDate(v.timestamp),
  };
}

/** Emitted by the Instagram webhook when someone @mentions the business (webhook field `mentions`). */
export const SOCIAL_MENTION_RECEIVED = 'social.mention.received';

export interface SocialMentionReceivedEvent {
  organizationId: string;
  /** instagram_instances.id */
  instanceId: string;
  /** The post the mention is on (someone else's media). */
  mediaId: string;
  /** Set when the mention is inside a comment; empty = mentioned in the caption. */
  commentId: string | null;
}

/** Instagram webhook `changes[]` item for `mentions`. */
export function parseInstagramMentionChange(
  change: any,
): { mediaId: string; commentId: string | null } | null {
  if (change?.field !== 'mentions') return null;
  const mediaId = str(change.value?.media_id);
  if (!mediaId) return null;
  return { mediaId, commentId: str(change.value?.comment_id) };
}

/** BullMQ queue for comment backfills and the delayed WhatsApp first message. */
export const SOCIAL_COMMENTS_QUEUE = 'social-comments';

/**
 * Emitted by the chat AI when an Instagram / Messenger customer's phone number is saved on the
 * lead: the chat may move to WhatsApp.
 */
export const SOCIAL_PHONE_CAPTURED = 'social.phone.captured';

export interface SocialPhoneCapturedEvent {
  organizationId: string;
  leadId: string;
  conversationId: string;
}
