import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, desc, eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { socialComments } from '../../../core/database/schema/social.js';
import { conversations, messages } from '../../../core/database/schema/conversations.js';
import {
  META_DM_BLOCKED_EXPIRED,
  META_DM_HUMAN_AGENT_WINDOW_MS,
  META_DM_STANDARD_WINDOW_MS,
  metaDmWindow,
} from '../../../shared/utils/meta-dm-window.util.js';
import { instagramMePath } from '../../instagram/utils/instagram-token.util.js';
import { classifyComment } from '../comments/comment-intent.util.js';
import {
  SOCIAL_MENTION_RECEIVED,
  type SocialMentionReceivedEvent,
} from '../comments/social-comment.events.js';
import { MetaGraphClient, MetaGraphError, facebookGraphBase, graphBaseForToken } from './meta-graph.client.js';
import { MetaPageTokenService, type MetaPageToken } from './meta-page-token.service.js';

type CommentRow = typeof socialComments.$inferSelect;

const MENTION_FIELDS = 'id,caption,permalink,media_type,media_url,timestamp,username';

export interface MentionSyncResult {
  accounts: number;
  found: number;
  added: number;
  errors: string[];
}

/** Plain words for the refusals people actually hit when moderating comments. */
export function moderationErrorHint(err: unknown, channel: 'facebook' | 'instagram'): string {
  const e = err as MetaGraphError;
  const msg = e?.message || 'Meta refused the request';
  if (e instanceof MetaGraphError && e.code === 190) {
    return 'The connection to Meta has expired. Reconnect the account in Social Media → Settings.';
  }
  if (e instanceof MetaGraphError && e.isPermission) {
    return channel === 'facebook'
      ? 'This Facebook Page connection may not hide or delete comments yet (permission pages_manage_engagement). Reconnect the Page with "Continue with Facebook" and allow comment moderation.'
      : 'This Instagram connection may not hide or delete comments yet (permission instagram_manage_comments). Reconnect Instagram and allow comment moderation.';
  }
  if (/does not exist|unsupported (get|post|delete) request|cannot be loaded/i.test(msg)) {
    return 'This comment no longer exists on Meta (it may already be deleted).';
  }
  return msg;
}

/**
 * Comments inbox actions beyond replying: hide / unhide and delete a comment on Meta, and
 * Instagram mentions (webhook `mentions` + the photos the business is tagged in), which are kept
 * as rows of the same inbox (kind = mention | tag).
 */
@Injectable()
export class SocialEngagementService {
  private readonly logger = new Logger(SocialEngagementService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly tokens: MetaPageTokenService,
    private readonly graph: MetaGraphClient,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async load(organizationId: string, id: string): Promise<CommentRow> {
    const [row] = await this.db
      .select()
      .from(socialComments)
      .where(and(eq(socialComments.id, id), eq(socialComments.organizationId, organizationId)));
    if (!row) throw new NotFoundException('Comment not found');
    return row;
  }

  private async accountFor(row: CommentRow): Promise<MetaPageToken> {
    const account = await this.tokens.getPageToken(row.organizationId, row.instanceId);
    if (!account) {
      throw new BadRequestException(
        row.channel === 'facebook'
          ? 'This Facebook Page is not connected any more'
          : 'This Instagram account is not connected any more',
      );
    }
    return account;
  }

  private assertOwnComment(row: CommentRow, action: string) {
    if (row.kind !== 'comment') {
      throw new BadRequestException(
        `Mentions are on other people's posts, so they can't be ${action}. You can reply to them.`,
      );
    }
    if (row.deletedAt) throw new BadRequestException('This comment was already deleted.');
  }

  /** Hide a comment from the public (the author still sees it), or show it again. */
  async setHidden(organizationId: string, id: string, hidden: boolean) {
    const row = await this.load(organizationId, id);
    this.assertOwnComment(row, 'hidden');
    const account = await this.accountFor(row);
    try {
      if (row.channel === 'facebook') {
        await this.graph.post(`${facebookGraphBase()}/${row.externalId}`, account.token, {
          is_hidden: hidden,
        });
      } else {
        await this.graph.post(`${graphBaseForToken(account.token)}/${row.externalId}`, account.token, {
          hide: hidden,
        });
      }
    } catch (err) {
      throw new BadRequestException(moderationErrorHint(err, row.channel));
    }
    await this.db
      .update(socialComments)
      .set({
        hiddenAt: hidden ? new Date() : null,
        // A hidden comment is dealt with; showing it again does not reopen it.
        ...(hidden && row.status === 'new' ? { status: 'handled' as const } : {}),
        updatedAt: new Date(),
      })
      .where(eq(socialComments.id, row.id));
    return { ok: true as const, hidden };
  }

  /** Delete the comment on Meta. Cannot be undone; the row stays (marked deleted) for the lead history. */
  async remove(organizationId: string, id: string) {
    const row = await this.load(organizationId, id);
    this.assertOwnComment(row, 'deleted');
    const account = await this.accountFor(row);
    const base = row.channel === 'facebook' ? facebookGraphBase() : graphBaseForToken(account.token);
    try {
      await this.graph.delete(`${base}/${row.externalId}`, account.token);
    } catch (err) {
      const hint = moderationErrorHint(err, row.channel);
      // Already gone on Meta: treat as deleted here too.
      if (!hint.startsWith('This comment no longer exists')) throw new BadRequestException(hint);
    }
    await this.db
      .update(socialComments)
      .set({ deletedAt: new Date(), status: 'handled', updatedAt: new Date() })
      .where(eq(socialComments.id, row.id));
    return { ok: true as const, deleted: true };
  }

  // ---------------------------------------------------------------- DM reply window

  /**
   * Where a Messenger / Instagram chat stands in Meta's reply window: the AI may reply for 24 hours
   * after the customer's last message, a team member for 7 days (Human Agent tag), nobody after.
   */
  async dmWindow(organizationId: string, conversationId: string) {
    const [chat] = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId)));
    if (!chat) throw new NotFoundException('Chat not found');
    const [last] = await this.db
      .select({ at: messages.createdAt })
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), eq(messages.senderType, 'customer')))
      .orderBy(desc(messages.createdAt))
      .limit(1);
    const lastAt = last?.at ?? null;
    const ai = metaDmWindow({ lastInboundAt: lastAt, isHuman: false });
    const human = metaDmWindow({ lastInboundAt: lastAt, isHuman: true });
    const state = !lastAt
      ? 'unknown'
      : ai.mode === 'standard'
        ? 'open'
        : human.mode === 'human_agent'
          ? 'team_only'
          : 'closed';
    return {
      appliesTo: 'Facebook Messenger and Instagram chats',
      state,
      lastCustomerMessageAt: lastAt?.toISOString() ?? null,
      aiCanReplyUntil: lastAt ? new Date(lastAt.getTime() + META_DM_STANDARD_WINDOW_MS).toISOString() : null,
      teamCanReplyUntil: lastAt
        ? new Date(lastAt.getTime() + META_DM_HUMAN_AGENT_WINDOW_MS).toISOString()
        : null,
      message:
        state === 'open'
          ? 'Open: the AI and the team can reply.'
          : state === 'team_only'
            ? 'More than 24 hours since the customer wrote: only a team member can reply now (sent with Meta\'s Human Agent tag), the AI cannot.'
            : state === 'closed'
              ? META_DM_BLOCKED_EXPIRED.replace(/^Not sent: /, '')
              : 'The customer has not written in this chat yet.',
    };
  }

  // ---------------------------------------------------------------- mentions

  @OnEvent(SOCIAL_MENTION_RECEIVED, { async: true })
  async onMention(event: SocialMentionReceivedEvent): Promise<void> {
    try {
      await this.ingestMention(event);
    } catch (err) {
      this.logger.warn(
        `Instagram mention on media ${event.mediaId} not saved: ${(err as Error).message}`,
      );
    }
  }

  /** Reads the mentioning caption / comment from Meta and files it in the comments inbox. */
  async ingestMention(event: SocialMentionReceivedEvent): Promise<boolean> {
    const account = await this.tokens.getPageToken(event.organizationId, event.instanceId);
    if (!account || account.channel !== 'instagram') return false;
    const base = `${graphBaseForToken(account.token)}${instagramMePath(account.token, account.igUserId)}`;
    if (event.commentId) {
      const res = await this.graph.get<any>(base, account.token, {
        fields: `mentioned_comment.comment_id(${event.commentId}){id,text,timestamp,username,media{id,permalink,media_url}}`,
      });
      const c = res?.mentioned_comment;
      if (!c?.id) return false;
      return this.storeMention(event.organizationId, account, {
        externalId: String(c.id),
        mediaId: String(c.media?.id || event.mediaId),
        text: String(c.text || ''),
        username: c.username ?? null,
        permalink: c.media?.permalink ?? null,
        mediaUrl: c.media?.media_url ?? null,
        at: c.timestamp,
        kind: 'mention',
      });
    }
    const res = await this.graph.get<any>(base, account.token, {
      fields: `mentioned_media.media_id(${event.mediaId}){${MENTION_FIELDS}}`,
    });
    const m = res?.mentioned_media;
    if (!m?.id) return false;
    return this.storeMention(event.organizationId, account, {
      externalId: `media:${m.id}`,
      mediaId: String(m.id),
      text: String(m.caption || ''),
      username: m.username ?? null,
      permalink: m.permalink ?? null,
      mediaUrl: m.media_url ?? null,
      at: m.timestamp,
      kind: 'mention',
    });
  }

  private async storeMention(
    orgId: string,
    account: MetaPageToken,
    m: {
      externalId: string;
      mediaId: string;
      text: string;
      username: string | null;
      permalink: string | null;
      mediaUrl: string | null;
      at?: string;
      kind: 'mention' | 'tag';
    },
  ): Promise<boolean> {
    const text = m.text.trim() || (m.kind === 'tag' ? 'Tagged you in a post' : 'Mentioned you');
    const when = m.at ? new Date(m.at) : new Date();
    const { intent, facts } = classifyComment(text);
    const rows = await this.db
      .insert(socialComments)
      .values({
        organizationId: orgId,
        channel: 'instagram',
        instanceId: account.instanceId,
        externalId: m.externalId,
        postExternalId: m.mediaId,
        authorUsername: m.username,
        text: text.slice(0, 4000),
        commentedAt: Number.isNaN(when.getTime()) ? new Date() : when,
        intent,
        facts,
        kind: m.kind,
        permalink: m.permalink,
        mediaUrl: m.mediaUrl,
      })
      .onConflictDoNothing()
      .returning({ id: socialComments.id });
    return rows.length > 0;
  }

  /**
   * Pull the photos / reels the business is tagged in (Instagram has no webhook for tags) for
   * every connected Instagram account. Safe to run again: known posts are skipped.
   */
  async syncMentions(organizationId: string): Promise<MentionSyncResult> {
    const accounts = (await this.tokens.accounts(organizationId)).filter(
      (a) => a.channel === 'instagram',
    );
    const result: MentionSyncResult = { accounts: accounts.length, found: 0, added: 0, errors: [] };
    for (const account of accounts) {
      try {
        const res = await this.graph.get<{ data?: any[] }>(
          `${graphBaseForToken(account.token)}${instagramMePath(account.token, account.igUserId)}/tags`,
          account.token,
          { fields: MENTION_FIELDS, limit: 25 },
        );
        for (const m of res.data ?? []) {
          if (!m?.id) continue;
          result.found += 1;
          const added = await this.storeMention(
            organizationId,
            account,
            {
              externalId: `media:${m.id}`,
              mediaId: String(m.id),
              text: String(m.caption || ''),
              username: m.username ?? null,
              permalink: m.permalink ?? null,
              mediaUrl: m.media_url ?? null,
              at: m.timestamp,
              kind: 'tag',
            },
          );
          if (added) result.added += 1;
        }
      } catch (err) {
        const e = err as MetaGraphError;
        result.errors.push(
          `${account.name}: ${
            e instanceof MetaGraphError && e.isPermission
              ? 'this Instagram connection may not read tagged posts yet (permission instagram_manage_comments). Reconnect Instagram.'
              : e.message
          }`,
        );
      }
    }
    return result;
  }
}
