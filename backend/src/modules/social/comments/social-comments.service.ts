import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { InjectQueue } from '@nestjs/bullmq';
import { OnEvent } from '@nestjs/event-emitter';
import { Queue } from 'bullmq';
import { lastValueFrom } from 'rxjs';
import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { instagramInstances } from '../../../core/database/schema/instagram.js';
import { leads } from '../../../core/database/schema/leads.js';
import { messengerInstances } from '../../../core/database/schema/messenger.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { socialComments } from '../../../core/database/schema/social.js';
import { conversations } from '../../../core/database/schema/conversations.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { LeadsService } from '../../leads/leads.service.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { ContextBuilderService } from '../../ai/services/context-builder.service.js';
import { findLiveConversationForSocialPsid } from '../../leads/utils/social-psid-resolve.util.js';
import { isPlatformSenderId } from '../../leads/utils/phone.util.js';
import { withHumanInboxActivity } from '../../inbox/utils/human-inbox-activity.util.js';
import { stripChatEmojis } from '../../inbox/utils/chat-emoji.util.js';
import { WhatsappTemplatesService } from '../../evolution/services/whatsapp-templates.service.js';
import {
  graphApiErrorMessage,
  instagramGraphBase,
} from '../../instagram/utils/instagram-token.util.js';
import { isSocialApprover } from '../social.util.js';
import { orgModuleOn } from '../../../shared/utils/org-modules-gate.util.js';
import { AI_FOOTER_PLAIN, withAiFooter } from '../../evolution/utils/ai-footer.util.js';
import {
  classifyComment,
  describeFacts,
  isNoise,
} from './comment-intent.util.js';
import {
  SOCIAL_COMMENT_RECEIVED,
  SOCIAL_COMMENTS_QUEUE,
  type RawSocialComment,
  type SocialCommentReceivedEvent,
} from './social-comment.events.js';
import {
  COMMENT_REPLY_SCHEMA,
  type CommentReplyBusiness,
  type CommentReplyDraft,
  cleanCommentReplyDraft,
  commentReplySystemPrompt,
  commentReplyUserPrompt,
} from './comment-ai-reply.util.js';
import { metaGraphBaseUrl, metaGraphVersion } from '../../evolution/providers/meta-cloud-env.js';

/** Meta only allows a private reply to a comment for 7 days. */
const PRIVATE_REPLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_REPLY_LENGTH = 1000;
const COMMENT_REPLY_OP = 'social_comment_reply';
/** Comments older than this are not answered at all, even in a backfill. */
const MAX_REPLY_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const BACKFILL_MAX_POSTS = 25;
const BACKFILL_MAX_COMMENTS_PER_POST = 50;
/** Made on a DoubleTick number for the first WhatsApp message (Meta needs a template there). */
export const HANDOFF_TEMPLATE = {
  name: 'social_chat_handoff',
  language: 'en',
  category: 'UTILITY' as const,
  bodyText:
    'Hi {{first_name}}, this is {{business_name}}. Thanks for sharing your number with us on Instagram / Facebook. We will continue our chat here on WhatsApp. Reply to this message and we will send you photos and prices.',
  bodyExamples: { first_name: 'Asha', business_name: 'Stone Expert' },
};

export interface CommentCaptureSettings {
  /** Turn comments that look like an enquiry into leads. */
  createLeads: boolean;
  /** 'intent': only comments that look like an enquiry. 'all': every comment with real words. */
  mode: 'intent' | 'all';
  autoReply: {
    enabled: boolean;
    /** 'ai': the AI decides and writes both replies. 'template': the fixed texts below. */
    mode: 'ai' | 'template';
    /** Public reply under the comment. {name} = commenter's first name. */
    publicText: string;
    /** Private message to the commenter. */
    privateText: string;
  };
  /**
   * When an Instagram / Facebook customer shares a phone number, send the first WhatsApp message
   * from this number; the AI on that number continues the chat.
   */
  whatsappHandoff: {
    enabled: boolean;
    /** whatsapp_instances.id: a WhatsApp Web (Evolution) or DoubleTick number. */
    instanceId: string | null;
    /** DoubleTick only: whatsapp_templates.id of the approved first message (made automatically). */
    templateId: string | null;
  };
}

export const DEFAULT_COMMENT_SETTINGS: CommentCaptureSettings = {
  createLeads: true,
  mode: 'intent',
  autoReply: { enabled: false, mode: 'ai', publicText: '', privateText: '' },
  whatsappHandoff: { enabled: false, instanceId: null, templateId: null },
};

export function commentCaptureSettings(raw: unknown): CommentCaptureSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<
    Record<keyof CommentCaptureSettings, unknown>
  >;
  const auto = (
    r.autoReply && typeof r.autoReply === 'object' ? r.autoReply : {}
  ) as Record<string, unknown>;
  const handoff = (
    r.whatsappHandoff && typeof r.whatsappHandoff === 'object'
      ? r.whatsappHandoff
      : {}
  ) as Record<string, unknown>;
  const text = (v: unknown) =>
    typeof v === 'string' ? v.trim().slice(0, MAX_REPLY_LENGTH) : '';
  return {
    createLeads: r.createLeads !== false,
    mode: r.mode === 'all' ? 'all' : 'intent',
    autoReply: {
      enabled: auto.enabled === true,
      mode: auto.mode === 'template' ? 'template' : 'ai',
      publicText: text(auto.publicText),
      privateText: text(auto.privateText),
    },
    whatsappHandoff: {
      enabled: handoff.enabled === true,
      instanceId:
        typeof handoff.instanceId === 'string' && handoff.instanceId.trim()
          ? handoff.instanceId.trim()
          : null,
      templateId:
        typeof handoff.templateId === 'string' && handoff.templateId.trim()
          ? handoff.templateId.trim()
          : null,
    },
  };
}

function firstName(name: string | null | undefined): string {
  return (name || '').trim().split(/\s+/)[0] || '';
}

function fillName(template: string, name: string | null): string {
  return template
    .replace(/\{name\}/gi, firstName(name))
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.!?])/g, '$1')
    .trim();
}

type CommentRow = typeof socialComments.$inferSelect;

export interface ListCommentsQuery {
  status?: 'new' | 'handled' | 'ignored' | 'all';
  intent?: 'lead' | 'question' | 'other';
  channel?: 'facebook' | 'instagram';
  /** comment = on our posts; mention = @mentions and photos we are tagged in. */
  kind?: 'comment' | 'mention';
  limit?: number;
  offset?: number;
}

/**
 * Comments on connected Facebook Pages and Instagram accounts: stored from the webhooks, turned
 * into leads when they look like an enquiry, and answered from the CRM (public reply or a
 * private message to the commenter).
 */
@Injectable()
export class SocialCommentsService {
  private readonly logger = new Logger(SocialCommentsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly http: HttpService,
    @Inject(forwardRef(() => LeadsService))
    private readonly leadsService: LeadsService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => ContextBuilderService))
    private readonly contextBuilder: ContextBuilderService,
    @InjectQueue(SOCIAL_COMMENTS_QUEUE) private readonly queue: Queue,
    @Inject(forwardRef(() => WhatsappTemplatesService))
    private readonly templates: WhatsappTemplatesService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- settings

  async getSettings(organizationId: string): Promise<CommentCaptureSettings> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const social = (org?.settings as Record<string, unknown> | null)?.social as
      Record<string, unknown> | undefined;
    return commentCaptureSettings(social?.commentCapture);
  }

  async saveSettings(
    organizationId: string,
    actor: { role: string },
    input: {
      createLeads?: boolean;
      mode?: 'intent' | 'all';
      autoReply?: Partial<CommentCaptureSettings['autoReply']>;
      whatsappHandoff?: Partial<CommentCaptureSettings['whatsappHandoff']>;
    },
  ): Promise<CommentCaptureSettings> {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can change comment settings',
      );
    }
    const current = await this.getSettings(organizationId);
    const defined = <T extends object>(o: T | undefined): Partial<T> =>
      Object.fromEntries(
        Object.entries(o ?? {}).filter(([, v]) => v !== undefined),
      ) as Partial<T>;
    const next = commentCaptureSettings({
      ...current,
      ...defined({ createLeads: input.createLeads, mode: input.mode }),
      autoReply: { ...current.autoReply, ...defined(input.autoReply) },
      whatsappHandoff: {
        ...current.whatsappHandoff,
        ...defined(input.whatsappHandoff),
      },
    });
    if (
      next.autoReply.enabled &&
      next.autoReply.mode === 'template' &&
      !next.autoReply.publicText &&
      !next.autoReply.privateText
    ) {
      throw new BadRequestException(
        'Write the reply text before turning on automatic replies',
      );
    }
    if (next.whatsappHandoff.instanceId !== current.whatsappHandoff.instanceId) {
      next.whatsappHandoff.templateId = null;
    }
    if (next.whatsappHandoff.enabled) {
      if (!next.whatsappHandoff.instanceId) {
        throw new BadRequestException(
          'Pick the WhatsApp number that sends the first message',
        );
      }
      const instance = await this.assertHandoffInstance(
        organizationId,
        next.whatsappHandoff.instanceId,
      );
      if (instance.provider === 'doubletick' || instance.provider === 'meta_cloud') {
        // Made once here, at setup, so it is approved before the first customer needs it.
        const saved = next.whatsappHandoff.templateId
          ? await this.templates
              .get(organizationId, next.whatsappHandoff.templateId)
              .catch(() => null)
          : null;
        if (!saved || saved.status === 'REJECTED') {
          next.whatsappHandoff.templateId = await this.ensureHandoffTemplate(
            organizationId,
            instance.id,
          );
        }
      }
    }
    await this.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{social}', coalesce(${organizations.settings}->'social', '{}'::jsonb)), '{social,commentCapture}', ${JSON.stringify(next)}::jsonb)`,
      })
      .where(eq(organizations.id, organizationId));
    return next;
  }

  // ---------------------------------------------------------------- intake

  @OnEvent(SOCIAL_COMMENT_RECEIVED, { async: true })
  async onComment(event: SocialCommentReceivedEvent): Promise<void> {
    try {
      await this.ingest(event);
    } catch (err) {
      this.logger.error(
        `Could not process ${event.channel} comment ${event.comment.externalId}: ${(err as Error).message}`,
        (err as Error).stack,
      );
    }
  }

  async ingest(event: SocialCommentReceivedEvent): Promise<CommentRow | null> {
    const row = await this.store(event);
    if (!row) return null;
    return this.handleNew(row, await this.getSettings(event.organizationId));
  }

  /** Saves a new comment; null for our own comments and ones already stored. */
  private async store(
    event: SocialCommentReceivedEvent,
  ): Promise<CommentRow | null> {
    const { organizationId, channel, instanceId, comment } = event;
    // Our own replies come back through the same webhook.
    if (
      comment.authorExternalId &&
      event.ownerExternalIds.includes(comment.authorExternalId)
    ) {
      return null;
    }

    const { intent, facts } = classifyComment(comment.text);
    const [row] = await this.db
      .insert(socialComments)
      .values({
        organizationId,
        channel,
        instanceId,
        externalId: comment.externalId,
        postExternalId: comment.postExternalId,
        parentExternalId: comment.parentExternalId,
        authorExternalId: comment.authorExternalId,
        authorName: comment.authorName,
        authorUsername: comment.authorUsername,
        text: comment.text,
        commentedAt: comment.commentedAt,
        intent,
        facts,
      })
      .onConflictDoNothing()
      .returning();
    // Meta retries webhooks; the same comment is only handled once.
    return row ?? null;
  }

  /** Lead + automatic replies for a comment just stored (webhook or backfill). */
  private async handleNew(
    row: CommentRow,
    settings: CommentCaptureSettings,
  ): Promise<CommentRow> {
    const { intent } = row;
    const wantsLead =
      settings.createLeads &&
      (intent === 'lead' || (settings.mode === 'all' && !isNoise(row.text)));

    const auto = settings.autoReply;
    // "Every comment" mode: emoji-only comments are answered too (a public thank-you, no DM).
    const replyToEveryone = settings.mode === 'all';
    const replyCandidate =
      auto.enabled &&
      !row.parentExternalId &&
      Date.now() - row.commentedAt.getTime() < MAX_REPLY_AGE_MS &&
      (auto.mode === 'ai'
        ? intent !== 'other' || !isNoise(row.text) || (replyToEveryone && !!row.text?.trim())
        : intent === 'lead');

    // AI mode: the AI says whether the comment is worth answering before anything is sent.
    let replies: { publicText: string; privateText: string } | null = null;
    if (replyCandidate) {
      if (auto.mode === 'ai') {
        const draft = await this.draftAiReply(row, { replyToEveryone });
        if (draft) {
          replies = {
            publicText: draft.publicReply,
            privateText: draft.privateMessage,
          };
        }
      } else {
        replies = {
          publicText: fillName(auto.publicText, row.authorName),
          privateText: fillName(auto.privateText, row.authorName),
        };
      }
    }

    // A public thank-you only (praise, emojis): no lead, no DM, just the reply under the comment.
    if (!wantsLead && replies && !replies.privateText) {
      if (!replies.publicText) return row;
      try {
        await this.sendReplies(row, { ...replies, userId: null });
      } catch (err) {
        this.logger.warn(
          `Automatic reply to comment ${row.externalId} failed: ${(err as Error).message}`,
        );
      }
      return row;
    }

    // A comment the AI answers is someone we are talking to: it gets a lead too.
    if (!wantsLead && !(replies && settings.createLeads)) return row;
    const leadId = await this.attachLead(row);
    const current = { ...row, leadId };
    if (!leadId || !replies) return current;

    // Past 7 days Meta refuses the private reply: only the public one goes.
    if (Date.now() - row.commentedAt.getTime() >= PRIVATE_REPLY_WINDOW_MS) {
      replies.privateText = '';
    }
    try {
      await this.sendReplies(current, { ...replies, userId: null });
    } catch (err) {
      // The lead is saved; the failed reply stays visible on the comment for a person to retry.
      this.logger.warn(
        `Automatic reply to comment ${row.externalId} failed: ${(err as Error).message}`,
      );
    }
    return current;
  }

  private async businessFor(
    organizationId: string,
  ): Promise<CommentReplyBusiness> {
    const ctx = await this.contextBuilder.buildContext(organizationId);
    const companyName = ctx.businessProfile?.companyName || 'our company';
    return {
      agentName: ctx.agentIdentity?.name || companyName,
      persona: ctx.agentIdentity?.persona,
      toneOfVoice: ctx.agentIdentity?.toneOfVoice,
      companyName,
      industry: ctx.businessProfile?.industry,
      description: ctx.businessProfile?.description,
    };
  }

  /** The AI's public + private answer, or null when it should not be answered (or the AI failed). */
  async draftAiReply(
    row: CommentRow,
    opts: { replyToEveryone?: boolean } = {},
  ): Promise<{ publicReply: string; privateMessage: string } | null> {
    try {
      const business = await this.businessFor(row.organizationId);
      const raw = await this.aiCore.generateStructured<CommentReplyDraft>(
        row.organizationId,
        COMMENT_REPLY_OP,
        commentReplyUserPrompt({
          channel: row.channel,
          authorName: row.authorName || row.authorUsername,
          commentText: row.text,
          hasPhone: Boolean(row.facts?.phone),
        }),
        COMMENT_REPLY_SCHEMA,
        commentReplySystemPrompt(business, opts),
        'low',
      );
      const draft = cleanCommentReplyDraft(raw);
      if (!draft) {
        this.logger.log(
          `AI skipped comment ${row.externalId}: ${raw?.reason || 'not a buyer'}`,
        );
        return null;
      }
      return {
        publicReply: stripChatEmojis(draft.publicReply).trim(),
        privateMessage: stripChatEmojis(draft.privateMessage).trim(),
      };
    } catch (err) {
      this.logger.warn(
        `AI reply for comment ${row.externalId} failed: ${(err as Error).message}`,
      );
      await this.db
        .update(socialComments)
        .set({
          lastError: `AI reply: ${(err as Error).message}`.slice(0, 500),
          updatedAt: new Date(),
        })
        .where(eq(socialComments.id, row.id));
      return null;
    }
  }

  /**
   * "Write with AI" on one comment: a draft the person reads, edits and sends (nothing is posted
   * here). Draft is null when the AI finds nothing to answer (spam, a tag of a friend, thanks).
   */
  async draftReply(organizationId: string, id: string) {
    const row = await this.load(organizationId, id);
    const draft = await this.draftAiReply(row);
    if (!draft) {
      return {
        draft: null,
        reason:
          'The AI found nothing to answer in this comment (it does not look like a question or an enquiry). Write the reply yourself if you want to answer it.',
      };
    }
    const canPrivate =
      row.kind === 'comment' &&
      !row.privateRepliedAt &&
      Date.now() - row.commentedAt.getTime() < PRIVATE_REPLY_WINDOW_MS;
    return {
      draft: {
        publicText: draft.publicReply,
        privateText: canPrivate ? draft.privateMessage : '',
      },
      reason: null,
    };
  }

  private displayName(row: CommentRow): string {
    if (row.authorName?.trim()) return row.authorName.trim();
    if (row.authorUsername?.trim()) return `@${row.authorUsername.trim()}`;
    return row.channel === 'instagram' ? 'Instagram user' : 'Facebook user';
  }

  /** Link the comment to the commenter's lead, creating it when this is their first comment. */
  private async attachLead(row: CommentRow): Promise<string | null> {
    const label = row.channel === 'instagram' ? 'Instagram' : 'Facebook';
    const facts = describeFacts(row.facts);
    const noteText = [
      `Commented on ${label}: "${row.text.slice(0, 500)}"`,
      facts ? `Looking for: ${facts}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    let leadId = await this.existingLeadFor(row);
    if (!leadId) {
      try {
        const lead = await this.leadsService.create(
          row.organizationId,
          null,
          {
            name: this.displayName(row),
            source:
              row.channel === 'instagram'
                ? 'instagram_comment'
                : 'facebook_comment',
            phone: row.facts.phone,
            email: row.facts.email,
            customerData: {
              socialComment: {
                channel: row.channel,
                commentId: row.externalId,
                postId: row.postExternalId,
                authorId: row.authorExternalId,
                username: row.authorUsername,
                areaSqft: row.facts.areaSqft ?? null,
                budgetInr: row.facts.budgetInr ?? null,
              },
            },
          },
          undefined,
        );
        leadId = lead.id;
      } catch (err) {
        // The phone in the comment already belongs to a lead: add to that one.
        if (err instanceof ConflictException) {
          const existing = (err.getResponse() as { existingLeadId?: string })
            ?.existingLeadId;
          if (existing) leadId = existing;
        }
        if (!leadId) {
          const message = (err as Error).message;
          this.logger.warn(
            `Could not create a lead from comment ${row.externalId}: ${message}`,
          );
          await this.db
            .update(socialComments)
            .set({ lastError: message.slice(0, 500), updatedAt: new Date() })
            .where(eq(socialComments.id, row.id));
          return null;
        }
      }
    }

    try {
      await this.leadsService.addNote(row.organizationId, null, leadId, {
        content: noteText,
      });
    } catch (err) {
      this.logger.warn(
        `Lead ${leadId} was linked but the comment note failed: ${(err as Error).message}`,
      );
    }
    await this.db
      .update(socialComments)
      .set({ leadId, updatedAt: new Date() })
      .where(eq(socialComments.id, row.id));
    return leadId;
  }

  /** The lead made from this person's earlier comment, while it still exists. */
  private async existingLeadFor(row: CommentRow): Promise<string | null> {
    if (!row.authorExternalId) return null;
    const [prior] = await this.db
      .select({ leadId: socialComments.leadId })
      .from(socialComments)
      .innerJoin(leads, eq(leads.id, socialComments.leadId))
      .where(
        and(
          eq(socialComments.organizationId, row.organizationId),
          eq(socialComments.channel, row.channel),
          eq(socialComments.authorExternalId, row.authorExternalId),
          isNotNull(socialComments.leadId),
          isNull(leads.deletedAt),
        ),
      )
      .orderBy(desc(socialComments.createdAt))
      .limit(1);
    return prior?.leadId ?? null;
  }

  // ---------------------------------------------------------------- list / actions

  async list(organizationId: string, query: ListCommentsQuery) {
    const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 100);
    const offset = Math.max(Number(query.offset) || 0, 0);
    const conditions = [eq(socialComments.organizationId, organizationId)];
    if (query.status && query.status !== 'all') {
      conditions.push(eq(socialComments.status, query.status));
    }
    if (query.intent) conditions.push(eq(socialComments.intent, query.intent));
    if (query.channel) conditions.push(eq(socialComments.channel, query.channel));
    if (query.kind === 'comment') conditions.push(eq(socialComments.kind, 'comment'));
    if (query.kind === 'mention') conditions.push(sql`${socialComments.kind} <> 'comment'`);
    // Comments deleted on Meta from here stay in the table for the lead history only.
    conditions.push(isNull(socialComments.deletedAt));

    const rows = await this.db
      .select({
        comment: socialComments,
        leadName: leads.name,
        leadDeleted: leads.deletedAt,
      })
      .from(socialComments)
      .leftJoin(leads, eq(leads.id, socialComments.leadId))
      .where(and(...conditions))
      .orderBy(desc(socialComments.commentedAt))
      .limit(limit)
      .offset(offset);

    const [counts] = await this.db
      .select({
        newCount: sql<number>`count(*) FILTER (WHERE ${socialComments.status} = 'new')::int`,
        newLeads: sql<number>`count(*) FILTER (WHERE ${socialComments.status} = 'new' AND ${socialComments.intent} = 'lead')::int`,
        newMentions: sql<number>`count(*) FILTER (WHERE ${socialComments.status} = 'new' AND ${socialComments.kind} <> 'comment')::int`,
      })
      .from(socialComments)
      .where(
        and(
          eq(socialComments.organizationId, organizationId),
          isNull(socialComments.deletedAt),
        ),
      );

    return {
      counts: {
        new: counts?.newCount ?? 0,
        newLeads: counts?.newLeads ?? 0,
        newMentions: counts?.newMentions ?? 0,
      },
      comments: rows.map(({ comment: c, leadName, leadDeleted }) => ({
        id: c.id,
        channel: c.channel,
        kind: c.kind,
        hidden: Boolean(c.hiddenAt),
        permalink: c.permalink,
        mediaUrl: c.mediaUrl,
        // Mentions and tags sit on other people's posts: reply only, no hide / delete / private message.
        canModerate: c.kind === 'comment',
        authorName: c.authorName,
        authorUsername: c.authorUsername,
        text: c.text,
        commentedAt: c.commentedAt.toISOString(),
        isReply: Boolean(c.parentExternalId),
        intent: c.intent,
        facts: c.facts,
        status: c.status,
        leadId: leadDeleted ? null : c.leadId,
        leadName: leadDeleted ? null : leadName,
        publicReplyText: c.publicReplyText,
        publicRepliedAt: c.publicRepliedAt?.toISOString() ?? null,
        privateReplyText: c.privateReplyText,
        privateRepliedAt: c.privateRepliedAt?.toISOString() ?? null,
        canPrivateReply:
          c.kind === 'comment' &&
          !c.privateRepliedAt &&
          Date.now() - c.commentedAt.getTime() < PRIVATE_REPLY_WINDOW_MS,
        lastError: c.lastError,
      })),
    };
  }

  private async load(organizationId: string, id: string): Promise<CommentRow> {
    const [row] = await this.db
      .select()
      .from(socialComments)
      .where(
        and(
          eq(socialComments.id, id),
          eq(socialComments.organizationId, organizationId),
        ),
      );
    if (!row) throw new NotFoundException('Comment not found');
    return row;
  }

  async setStatus(
    organizationId: string,
    id: string,
    status: 'new' | 'handled' | 'ignored',
  ) {
    await this.load(organizationId, id);
    await this.db
      .update(socialComments)
      .set({ status, updatedAt: new Date() })
      .where(eq(socialComments.id, id));
    return { ok: true as const };
  }

  /** Turn a comment the rules skipped into a lead by hand. */
  async createLead(organizationId: string, id: string) {
    const row = await this.load(organizationId, id);
    if (row.leadId) return { leadId: row.leadId };
    const leadId = await this.attachLead(row);
    if (!leadId) {
      throw new BadRequestException(
        'Could not create a lead from this comment. Try again.',
      );
    }
    return { leadId };
  }

  async reply(
    organizationId: string,
    userId: string | null,
    id: string,
    input: { publicText?: string; privateText?: string },
  ) {
    const row = await this.load(organizationId, id);
    const publicText = (input.publicText || '').trim();
    const privateText = (input.privateText || '').trim();
    if (!publicText && !privateText) {
      throw new BadRequestException('Write a reply first');
    }
    if (
      publicText.length > MAX_REPLY_LENGTH ||
      privateText.length > MAX_REPLY_LENGTH
    ) {
      throw new BadRequestException(
        `Replies can be up to ${MAX_REPLY_LENGTH} characters`,
      );
    }
    await this.sendReplies(row, { publicText, privateText, userId });
    return { ok: true as const };
  }

  private async account(row: CommentRow): Promise<{
    token: string;
    ownerId: string;
  }> {
    if (row.channel === 'facebook') {
      const [page] = await this.db
        .select({
          token: messengerInstances.pageAccessToken,
          pageId: messengerInstances.pageId,
        })
        .from(messengerInstances)
        .where(
          and(
            eq(messengerInstances.id, row.instanceId),
            eq(messengerInstances.organizationId, row.organizationId),
          ),
        );
      if (!page?.token) {
        throw new BadRequestException(
          'This Facebook Page is not connected any more',
        );
      }
      return { token: page.token, ownerId: page.pageId };
    }
    const [ig] = await this.db
      .select({
        token: instagramInstances.pageAccessToken,
        accountId: instagramInstances.instagramAccountId,
      })
      .from(instagramInstances)
      .where(
        and(
          eq(instagramInstances.id, row.instanceId),
          eq(instagramInstances.organizationId, row.organizationId),
        ),
      );
    if (!ig?.token) {
      throw new BadRequestException(
        'This Instagram account is not connected any more',
      );
    }
    return { token: ig.token, ownerId: ig.accountId || 'me' };
  }

  private async graphPost(
    url: string,
    token: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    try {
      const res = await lastValueFrom(
        this.http.post(url, body, {
          params: { access_token: token },
          timeout: 20000,
        }),
      );
      return (res.data ?? {}) as Record<string, unknown>;
    } catch (err) {
      throw new BadRequestException(graphApiErrorMessage(err));
    }
  }

  private async graphGet<T>(
    url: string,
    token: string,
    params: Record<string, string | number> = {},
  ): Promise<T> {
    try {
      const res = await lastValueFrom(
        this.http.get(url, {
          params: { ...params, access_token: token },
          timeout: 20000,
        }),
      );
      return res.data as T;
    } catch (err) {
      throw new BadRequestException(graphApiErrorMessage(err));
    }
  }

  private async sendReplies(
    row: CommentRow,
    input: { publicText: string; privateText: string; userId: string | null },
  ): Promise<void> {
    const { token, ownerId } = await this.account(row);
    if (row.kind !== 'comment' && input.privateText) {
      throw new BadRequestException(
        'A private message is only possible for comments on your own posts. Reply to this mention publicly.',
      );
    }
    const patch: Partial<typeof socialComments.$inferInsert> = {
      updatedAt: new Date(),
      repliedBy: input.userId,
    };
    let failure: string | null = null;

    if (input.publicText) {
      try {
        if (row.kind !== 'comment') {
          // An @mention or a photo we are tagged in: Instagram's mentions edge answers under that post.
          const mentionedInComment = !row.externalId.startsWith('media:');
          await this.graphPost(
            `${instagramGraphBase(token, metaGraphVersion())}/${ownerId}/mentions`,
            token,
            {
              media_id: row.postExternalId,
              ...(mentionedInComment ? { comment_id: row.externalId } : {}),
              message: input.publicText,
            },
          );
        } else {
          const url =
            row.channel === 'facebook'
              ? `${metaGraphBaseUrl()}/${row.externalId}/comments`
              : `${instagramGraphBase(token, metaGraphVersion())}/${row.externalId}/replies`;
          await this.graphPost(url, token, { message: input.publicText });
        }
        patch.publicReplyText = input.publicText;
        patch.publicRepliedAt = new Date();
      } catch (err) {
        failure = `Public reply: ${(err as Error).message}`;
      }
    }

    if (input.privateText) {
      if (row.privateRepliedAt) {
        failure ??= 'A private message was already sent for this comment';
      } else if (
        Date.now() - row.commentedAt.getTime() >
        PRIVATE_REPLY_WINDOW_MS
      ) {
        failure ??=
          'Private messages to a commenter are only possible for 7 days after the comment';
      } else {
        try {
          const base =
            row.channel === 'facebook'
              ? metaGraphBaseUrl()
              : instagramGraphBase(token, metaGraphVersion());
          // The AI's automatic DM gets the "powered by ventaiq.ai" line (Super Admin switch).
          const dmText =
            input.userId === null &&
            (await orgModuleOn(this.db, row.organizationId, 'aiFooter'))
              ? withAiFooter(input.privateText, AI_FOOTER_PLAIN)
              : input.privateText;
          const sent = await this.graphPost(`${base}/me/messages`, token, {
            recipient: { comment_id: row.externalId },
            message: { text: dmText },
          });
          patch.privateReplyText = input.privateText;
          patch.privateRepliedAt = new Date();
          if (typeof sent.recipient_id === 'string' && sent.recipient_id) {
            patch.dmRecipientId = sent.recipient_id;
          }
        } catch (err) {
          failure ??= `Private message: ${(err as Error).message}`;
        }
      }
    }

    const replied = Boolean(patch.publicRepliedAt || patch.privateRepliedAt);
    if (replied) patch.status = 'handled';
    patch.lastError = failure ? failure.slice(0, 500) : null;
    await this.db
      .update(socialComments)
      .set(patch)
      .where(eq(socialComments.id, row.id));

    if (patch.dmRecipientId && row.leadId) {
      try {
        await this.linkDmConversation(row, row.leadId, patch.dmRecipientId);
      } catch (err) {
        this.logger.warn(
          `Comment ${row.externalId}: DM chat not linked to lead ${row.leadId}: ${(err as Error).message}`,
        );
      }
    }

    // Something may have gone out; the error (if any) says what did not.
    if (failure) throw new BadRequestException(failure);
  }

  // ---------------------------------------------------------------- DM chat + WhatsApp

  /**
   * The private reply opened a DM chat with the commenter. Make that chat belong to the comment's
   * lead now, so the DM (and the AI there) continue the same lead instead of making a second one.
   * When the comment already had a phone number, the WhatsApp first message is queued too.
   */
  private async linkDmConversation(
    row: CommentRow,
    leadId: string,
    recipientId: string,
  ): Promise<void> {
    if (!isPlatformSenderId(recipientId)) return;
    const [lead] = await this.db
      .select({
        id: leads.id,
        phone: leads.phone,
        conversationId: leads.conversationId,
      })
      .from(leads)
      .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)));
    if (!lead) return;

    let conversation = await findLiveConversationForSocialPsid(
      this.db,
      row.organizationId,
      recipientId,
    );
    if (conversation) {
      const [owner] = await this.db
        .select({ id: leads.id })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, row.organizationId),
            eq(leads.conversationId, conversation.id),
            isNull(leads.deletedAt),
          ),
        )
        .limit(1);
      // The person already chats with us under another lead: that one stays as it is.
      if (owner && owner.id !== leadId) return;
    } else {
      [conversation] = await this.db
        .insert(conversations)
        .values({
          organizationId: row.organizationId,
          customerPhone: recipientId,
          status: 'open',
          unreadCount: 0,
          activeLeadId: leadId,
          ...withHumanInboxActivity(new Date()),
        })
        .returning();
    }
    if (!lead.conversationId) {
      await this.db
        .update(leads)
        .set({ conversationId: conversation.id, updatedAt: new Date() })
        .where(eq(leads.id, leadId));
    }

    if (lead.phone && !isPlatformSenderId(lead.phone)) {
      await this.queueWhatsappHandoff({
        organizationId: row.organizationId,
        leadId,
        conversationId: conversation.id,
      });
    }
  }

  /** Waits a little so the DM reply goes out before the chat moves to WhatsApp. */
  async queueWhatsappHandoff(
    params: {
      organizationId: string;
      leadId: string;
      conversationId: string;
      tries?: number;
    },
    delayMs = 45_000,
  ): Promise<void> {
    const settings = await this.getSettings(params.organizationId);
    if (!settings.whatsappHandoff.enabled) return;
    await this.queue.add('whatsapp-handoff', params, {
      delay: delayMs,
      jobId: `wa-handoff-${params.leadId}-${params.tries ?? 0}`,
      removeOnComplete: 1000,
      removeOnFail: 1000,
    });
  }

  async assertHandoffInstance(
    organizationId: string,
    instanceId: string,
  ): Promise<typeof whatsappInstances.$inferSelect> {
    const [instance] = await this.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, instanceId),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      );
    if (!instance) {
      throw new BadRequestException('That WhatsApp number is not in this workspace');
    }
    if (!['evolution', 'doubletick', 'meta_cloud'].includes(instance.provider)) {
      throw new BadRequestException(
        'Pick a WhatsApp Web, DoubleTick or WhatsApp Cloud API number',
      );
    }
    return instance;
  }

  /**
   * The DoubleTick template for the first message: the one already made on this number, else a
   * new one sent to Meta for approval. Hand-offs wait until it is approved.
   */
  private async ensureHandoffTemplate(
    organizationId: string,
    instanceId: string,
  ): Promise<string> {
    const existing = await this.templates.list(organizationId, { instanceId });
    const found = existing.find(
      (t) =>
        t.name === HANDOFF_TEMPLATE.name &&
        t.language === HANDOFF_TEMPLATE.language &&
        t.status !== 'REJECTED',
    );
    if (found) return found.id;
    const created = await this.templates.create(organizationId, null, instanceId, {
      ...HANDOFF_TEMPLATE,
      allowCategoryUpdate: true,
      purpose: 'social_handoff',
      variableMap: { first_name: 'first_name', business_name: 'business_name' },
    });
    return created.id;
  }

  /** The DoubleTick template's name and Meta status, for the settings page. */
  async handoffTemplateStatus(organizationId: string) {
    const settings = await this.getSettings(organizationId);
    const id = settings.whatsappHandoff.templateId;
    if (!id) return null;
    try {
      const t = await this.templates.get(organizationId, id);
      return {
        id: t.id,
        name: t.name,
        status: t.status,
        rejectedReason: t.rejectedReason ?? null,
        bodyText: t.bodyText ?? null,
      };
    } catch {
      return null;
    }
  }

  /** Evolution numbers that can send the first WhatsApp message (for the settings picker). */
  async handoffNumbers(organizationId: string) {
    const rows = await this.db
      .select({
        id: whatsappInstances.id,
        name: whatsappInstances.name,
        phoneNumber: whatsappInstances.phoneNumber,
        status: whatsappInstances.status,
        aiMode: whatsappInstances.aiMode,
        provider: whatsappInstances.provider,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          sql`${whatsappInstances.provider} in ('evolution','doubletick','meta_cloud')`,
        ),
      )
      .orderBy(whatsappInstances.name);
    return rows.filter((r) => !/^\+?1?0{9,}$/.test(r.phoneNumber || ''));
  }

  // ---------------------------------------------------------------- backfill

  async queueBackfill(
    organizationId: string,
    actor: { role: string },
    days = 7,
  ): Promise<{ queued: true; days: number }> {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can fetch older comments',
      );
    }
    const d = Math.min(Math.max(Math.round(Number(days) || 7), 1), 30);
    await this.queue.add(
      'backfill',
      { organizationId, days: d },
      {
        jobId: `comments-backfill-${organizationId}-${Math.floor(Date.now() / 60_000)}`,
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );
    return { queued: true, days: d };
  }

  /**
   * Reads recent posts' comments from Meta and handles the ones not seen yet, as if the webhook
   * had sent them. Comments the account already answered are skipped.
   */
  async runBackfill(organizationId: string, days: number) {
    const since = Date.now() - days * 24 * 60 * 60 * 1000;
    const result = {
      at: new Date().toISOString(),
      days,
      found: 0,
      added: 0,
      errors: [] as string[],
    };
    const settings = await this.getSettings(organizationId);
    const take = async (
      event: Omit<SocialCommentReceivedEvent, 'comment'>,
      comment: RawSocialComment,
    ) => {
      result.found++;
      const row = await this.store({ ...event, comment });
      if (!row) return;
      result.added++;
      try {
        await this.handleNew(row, settings);
      } catch (err) {
        result.errors.push(`${comment.externalId}: ${(err as Error).message}`);
      }
    };

    const igRows = await this.db
      .select()
      .from(instagramInstances)
      .where(eq(instagramInstances.organizationId, organizationId));
    for (const ig of igRows) {
      if (!ig.pageAccessToken) continue;
      const token = ig.pageAccessToken;
      const base = instagramGraphBase(token, metaGraphVersion());
      const owner = ig.instagramAccountId || 'me';
      try {
        const media = await this.graphGet<{
          data?: Array<{ id: string; timestamp?: string; comments_count?: number }>;
        }>(`${base}/${owner}/media`, token, {
          fields: 'id,timestamp,comments_count',
          limit: BACKFILL_MAX_POSTS,
        });
        const ownIds = new Set([ig.instagramAccountId, ig.pageId].filter(Boolean) as string[]);
        for (const m of media.data ?? []) {
          if (!m.comments_count) continue;
          const list = await this.graphGet<{
            data?: Array<{
              id: string;
              text?: string;
              timestamp?: string;
              from?: { id?: string; username?: string };
              username?: string;
              replies?: { data?: Array<{ from?: { id?: string }; username?: string }> };
            }>;
          }>(`${base}/${m.id}/comments`, token, {
            fields: 'id,text,timestamp,from,username,replies{from,username}',
            limit: BACKFILL_MAX_COMMENTS_PER_POST,
          });
          for (const c of list.data ?? []) {
            const at = c.timestamp ? new Date(c.timestamp) : null;
            if (!c.text || !at || at.getTime() < since) continue;
            if (c.from?.id && ownIds.has(c.from.id)) continue;
            const answered = (c.replies?.data ?? []).some(
              (r) => Boolean(r.from?.id && ownIds.has(r.from.id)),
            );
            if (answered) continue;
            await take(
              {
                organizationId,
                channel: 'instagram',
                instanceId: ig.id,
                ownerExternalIds: [...ownIds],
              },
              {
                externalId: c.id,
                postExternalId: m.id,
                parentExternalId: null,
                authorExternalId: c.from?.id ?? null,
                authorName: null,
                authorUsername: c.from?.username ?? c.username ?? null,
                text: c.text,
                commentedAt: at,
              },
            );
          }
        }
      } catch (err) {
        result.errors.push(`Instagram ${ig.name || ig.id}: ${(err as Error).message}`);
      }
    }

    const pages = await this.db
      .select()
      .from(messengerInstances)
      .where(eq(messengerInstances.organizationId, organizationId));
    for (const page of pages) {
      if (!page.pageAccessToken || !page.pageId) continue;
      const token = page.pageAccessToken;
      try {
        const posts = await this.graphGet<{
          data?: Array<{ id: string; created_time?: string }>;
        }>(`${metaGraphBaseUrl()}/${page.pageId}/posts`, token, {
          fields: 'id,created_time',
          limit: BACKFILL_MAX_POSTS,
        });
        for (const post of posts.data ?? []) {
          const list = await this.graphGet<{
            data?: Array<{
              id: string;
              message?: string;
              created_time?: string;
              from?: { id?: string; name?: string };
              comments?: { data?: Array<{ from?: { id?: string } }> };
            }>;
          }>(`${metaGraphBaseUrl()}/${post.id}/comments`, token, {
            fields: 'id,message,created_time,from,comments{from}',
            filter: 'toplevel',
            limit: BACKFILL_MAX_COMMENTS_PER_POST,
          });
          for (const c of list.data ?? []) {
            const at = c.created_time ? new Date(c.created_time) : null;
            if (!c.message || !at || at.getTime() < since) continue;
            if (c.from?.id === page.pageId) continue;
            if ((c.comments?.data ?? []).some((r) => r.from?.id === page.pageId)) continue;
            await take(
              {
                organizationId,
                channel: 'facebook',
                instanceId: page.id,
                ownerExternalIds: [page.pageId],
              },
              {
                externalId: c.id,
                postExternalId: post.id,
                parentExternalId: null,
                authorExternalId: c.from?.id ?? null,
                authorName: c.from?.name ?? null,
                authorUsername: null,
                text: c.message,
                commentedAt: at,
              },
            );
          }
        }
      } catch (err) {
        result.errors.push(`Facebook ${page.name || page.pageId}: ${(err as Error).message}`);
      }
    }

    await this.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{social}', coalesce(${organizations.settings}->'social', '{}'::jsonb)), '{social,commentBackfill}', ${JSON.stringify(result)}::jsonb)`,
      })
      .where(eq(organizations.id, organizationId));
    this.logger.log(
      `Comment backfill ${organizationId}: found ${result.found}, new ${result.added}, errors ${result.errors.length}`,
    );
    return result;
  }

  async lastBackfill(organizationId: string) {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const social = (org?.settings as Record<string, unknown> | null)?.social as
      Record<string, unknown> | undefined;
    return (social?.commentBackfill as Record<string, unknown> | undefined) ?? null;
  }
}
