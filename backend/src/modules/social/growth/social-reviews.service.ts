import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  marketingReviewRequests,
  type ReviewPhoto,
  type ReviewRequestStatus,
} from '../../../core/database/schema/marketing_growth.js';
import { leads } from '../../../core/database/schema/leads.js';
import { businessProfiles } from '../../../core/database/schema/business_rules.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { WhatsappTemplateSendService } from '../../evolution/services/whatsapp-template-send.service.js';
import { usableCustomerName } from '../../evolution/utils/whatsapp-template.util.js';
import { KnowledgeSourcesService } from '../../knowledge-sources/knowledge-sources.service.js';
import { MarketingMaterialsService } from '../../marketing-materials/marketing-materials.service.js';
import {
  SocialPostsService,
  type ReviewRequestSettings,
} from '../social-posts.service.js';
import { isSocialApprover } from '../social.util.js';
import { SocialContentService } from '../content/social-content.service.js';
import { photosToMaterials } from './photo-materials.util.js';
import {
  REVIEW_CATCHUP_DAYS,
  REVIEW_CUSTOMER_GAP_DAYS,
  REVIEW_PHOTOS_PER_POST,
  REVIEW_QUIET_MS,
  REVIEW_REPLY_DAYS,
  REVIEWS_PER_SWEEP,
  fillReviewMessage,
  readReviewReply,
  type ReplyMessage,
} from './review-reply.util.js';

/** Media still downloading is waited for this long before the reply is read without it. */
const MEDIA_WAIT_MS = 2 * 60 * 60_000;
/** Messages this long after the first reply aren't part of it. */
const REPLY_SPAN_MS = 24 * 60 * 60_000;
/** Words needed (without a photo) for a reply to become a post. */
const MIN_STORY_CHARS = 15;

export interface ReviewRequestView {
  id: string;
  leadId: string;
  customerName: string;
  status: ReviewRequestStatus;
  sentVia: 'message' | 'template' | null;
  sentAt: string | null;
  repliedAt: string | null;
  replyText: string | null;
  photoCount: number;
  consent: boolean;
  testimonialId: string | null;
  postId: string | null;
  error: string | null;
}

interface DueDeal {
  lead_id: string;
  customer_id: string;
  conversation_id: string;
  lead_name: string | null;
  product: string | null;
}

/**
 * G2.4: a few days after a deal is won, ask the customer on WhatsApp for a photo and a few
 * words. A reply that says we may share it becomes a testimonial and a draft post (which
 * still waits for approval). Off until the owner switches it on.
 */
@Injectable()
export class SocialReviewsService {
  readonly logger = new Logger(SocialReviewsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly posts: SocialPostsService,
    private readonly content: SocialContentService,
    @Inject(forwardRef(() => InboxService))
    private readonly inbox: InboxService,
    @Inject(forwardRef(() => WhatsappTemplateSendService))
    private readonly templateSend: WhatsappTemplateSendService,
    private readonly knowledge: KnowledgeSourcesService,
    readonly storage: StorageService,
    readonly materials: MarketingMaterialsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Hourly: send what's due and read replies, for every org that switched it on. */
  async sweep(): Promise<{ sent: number; replies: number }> {
    const orgs = (await this.db.execute(sql`
      SELECT id FROM organizations
      WHERE settings->'social'->'reviewRequests'->>'enabled' = 'true'
    `)) as unknown as { id: string }[];
    let sent = 0;
    let replies = 0;
    for (const { id } of orgs) {
      try {
        const settings = (await this.posts.getSettings(id)).reviewRequests;
        if (!settings.enabled) continue;
        sent += await this.sendDue(id, settings);
        replies += await this.collectReplies(id);
      } catch (err) {
        this.logger.warn(
          `Review requests failed for ${id}: ${(err as Error).message}`,
        );
      }
    }
    return { sent, replies };
  }

  /** Won deals whose delay has passed: one request each, never twice to the same customer in 90 days. */
  async sendDue(
    organizationId: string,
    settings: ReviewRequestSettings,
  ): Promise<number> {
    const due = (await this.db.execute(sql`
      SELECT cp.lead_id, cp.customer_id, l.conversation_id, l.name AS lead_name,
             coalesce(cp.products->0->>'name', cp.summary) AS product
      FROM customer_purchases cp
      JOIN leads l ON l.id = cp.lead_id AND l.deleted_at IS NULL
      JOIN conversations c ON c.id = l.conversation_id AND c.deleted_at IS NULL
      WHERE cp.organization_id = ${organizationId}
        AND cp.closed_at <= now() - make_interval(days => ${settings.delayDays})
        AND cp.closed_at > now() - make_interval(days => ${settings.delayDays + REVIEW_CATCHUP_DAYS})
        AND NOT EXISTS (SELECT 1 FROM marketing_review_requests r WHERE r.lead_id = cp.lead_id)
        AND NOT EXISTS (
          SELECT 1 FROM marketing_review_requests r
          WHERE r.organization_id = ${organizationId} AND r.customer_id = cp.customer_id
            AND r.created_at > now() - make_interval(days => ${REVIEW_CUSTOMER_GAP_DAYS})
        )
      ORDER BY cp.closed_at
      LIMIT ${REVIEWS_PER_SWEEP}
    `)) as unknown as DueDeal[];
    if (!due.length) return 0;

    const [profile] = await this.db
      .select({ name: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    const seenCustomers = new Set<string>();
    let sent = 0;
    for (const deal of due) {
      // Two deals for one customer in the same sweep: ask once.
      if (seenCustomers.has(deal.customer_id)) continue;
      seenCustomers.add(deal.customer_id);
      const [claimed] = await this.db
        .insert(marketingReviewRequests)
        .values({
          organizationId,
          leadId: deal.lead_id,
          customerId: deal.customer_id,
          conversationId: deal.conversation_id,
        })
        .onConflictDoNothing()
        .returning({ id: marketingReviewRequests.id });
      if (!claimed) continue;
      if (
        await this.send(
          organizationId,
          claimed.id,
          deal,
          settings,
          profile?.name ?? null,
        )
      ) {
        sent += 1;
      }
    }
    return sent;
  }

  private async send(
    organizationId: string,
    requestId: string,
    deal: DueDeal,
    settings: ReviewRequestSettings,
    business: string | null,
  ): Promise<boolean> {
    const metadata = { origin: 'review_request', reviewRequestId: requestId };
    try {
      const window = await this.templateSend.windowStatus(
        organizationId,
        deal.conversation_id,
      );
      let via: 'message' | 'template';
      if (window.open) {
        const name = usableCustomerName(deal.lead_name);
        const text = fillReviewMessage(settings.message, {
          firstName: name ? name.split(/\s+/)[0] : null,
          business,
          product: deal.product,
        });
        await this.inbox.sendMessage(
          organizationId,
          'system',
          deal.conversation_id,
          text,
          metadata,
        );
        via = 'message';
      } else if (settings.templateId) {
        await this.templateSend.send({
          organizationId,
          userId: 'system',
          conversationId: deal.conversation_id,
          templateId: settings.templateId,
          extraMetadata: metadata,
        });
        via = 'template';
      } else {
        await this.setStatus(requestId, {
          status: 'skipped',
          error:
            'The WhatsApp chat window had closed and no template is chosen for this',
        });
        return false;
      }
      await this.setStatus(requestId, {
        status: 'sent',
        sentVia: via,
        sentAt: new Date(),
      });
      return true;
    } catch (err) {
      await this.setStatus(requestId, {
        status: 'failed',
        error: (err as Error).message.slice(0, 500),
      });
      return false;
    }
  }

  /** Read what customers sent back once they've gone quiet; consented replies become posts. */
  async collectReplies(organizationId: string): Promise<number> {
    const open = await this.db
      .select()
      .from(marketingReviewRequests)
      .where(
        and(
          eq(marketingReviewRequests.organizationId, organizationId),
          eq(marketingReviewRequests.status, 'sent'),
          sql`${marketingReviewRequests.sentAt} > now() - make_interval(days => ${REVIEW_REPLY_DAYS})`,
        ),
      );
    let read = 0;
    for (const request of open) {
      if (!request.conversationId || !request.sentAt) continue;
      let rows = (await this.db.execute(sql`
        SELECT content, metadata, created_at FROM messages
        WHERE organization_id = ${organizationId}
          AND conversation_id = ${request.conversationId}
          AND sender_type = 'customer' AND deleted_at IS NULL AND is_internal = false
          AND created_at > ${request.sentAt.toISOString()}::timestamptz
        ORDER BY created_at
        LIMIT 30
      `)) as unknown as (ReplyMessage & { created_at: Date | string })[];
      if (!rows.length) continue;
      // The reply is what they sent in the first day; later messages are a new conversation.
      const firstAt = new Date(rows[0].created_at).getTime();
      rows = rows.filter(
        (r) => new Date(r.created_at).getTime() - firstAt <= REPLY_SPAN_MS,
      );
      const lastAt = new Date(rows[rows.length - 1].created_at);
      if (Date.now() - lastAt.getTime() < REVIEW_QUIET_MS) continue;
      const downloading = rows.some(
        (r) =>
          r.metadata?.mediaIngestPending === true &&
          !r.metadata?.storageKey &&
          Date.now() - new Date(r.created_at).getTime() < MEDIA_WAIT_MS,
      );
      if (downloading) continue;

      const reply = readReviewReply(rows);
      await this.setStatus(request.id, {
        status: 'replied',
        repliedAt: lastAt,
        replyText: reply.text || null,
        photos: reply.photos,
        consent: reply.consent,
      });
      read += 1;
      if (
        reply.consent &&
        (reply.photos.length || reply.text.length >= MIN_STORY_CHARS)
      ) {
        await this.use(organizationId, request.id).catch((err: Error) =>
          this.logger.warn(`Review ${request.id} not used: ${err.message}`),
        );
      }
    }
    return read;
  }

  /** Testimonial + draft post from a reply. The owner can do this when the customer agreed in other words. */
  async use(
    organizationId: string,
    requestId: string,
    actor?: { role: string },
  ): Promise<ReviewRequestView> {
    if (actor && !isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can use a customer review',
      );
    }
    const [request] = await this.db
      .select({
        row: marketingReviewRequests,
        leadName: leads.name,
        product: sql<
          string | null
        >`(SELECT coalesce(cp.products->0->>'name', cp.summary) FROM customer_purchases cp WHERE cp.lead_id = ${marketingReviewRequests.leadId})`,
      })
      .from(marketingReviewRequests)
      .innerJoin(leads, eq(leads.id, marketingReviewRequests.leadId))
      .where(
        and(
          eq(marketingReviewRequests.organizationId, organizationId),
          eq(marketingReviewRequests.id, requestId),
        ),
      );
    if (!request) throw new NotFoundException('Review not found');
    const row = request.row;
    if (row.status !== 'replied') {
      throw new BadRequestException(
        'Only a reply that is not used yet can be used',
      );
    }
    const text = row.replyText?.trim() || '';
    if (!text && !row.photos.length) {
      throw new BadRequestException(
        'The customer sent no words or photos to use',
      );
    }
    const name = usableCustomerName(request.leadName);
    const firstName = name ? name.split(/\s+/)[0] : null;

    // Claim it first so the sweep and an owner click can't both use it.
    const [claimed] = await this.db
      .update(marketingReviewRequests)
      .set({ status: 'used', consent: true, updatedAt: new Date() })
      .where(
        and(
          eq(marketingReviewRequests.id, row.id),
          eq(marketingReviewRequests.status, 'replied'),
        ),
      )
      .returning({ id: marketingReviewRequests.id });
    if (!claimed) throw new BadRequestException('This review is already used');

    let testimonialId: string | null = null;
    let postId: string | null = null;
    let error: string | null = null;
    try {
      if (text) {
        const testimonial = await this.knowledge.createTestimonial(
          organizationId,
          {
            title:
              `${firstName || 'Customer'}${request.product ? ` — ${request.product}` : ''}`.slice(
                0,
                255,
              ),
            content: text,
            approved: true,
          },
        );
        testimonialId = testimonial.id;
      }
      const materialIds = await photosToMaterials(
        this,
        organizationId,
        row.photos.slice(0, REVIEW_PHOTOS_PER_POST),
        {
          name: `${firstName || 'Customer'}'s ${request.product || 'order'}`,
          description: text || 'Photo sent by the customer',
          tag: 'customer-photo',
        },
      );
      if (materialIds.length || text.length >= MIN_STORY_CHARS) {
        const out = await this.content.draftFromReview(organizationId, {
          firstName,
          product: request.product,
          text,
          materialIds,
          requestId: row.id,
        });
        postId = out.postId;
        if (!postId) error = out.reason ?? 'The draft did not pass the checks';
      }
    } catch (err) {
      error = (err as Error).message.slice(0, 500);
    }
    await this.setStatus(row.id, { testimonialId, postId, error });
    return (await this.list(organizationId)).requests.find(
      (r) => r.id === row.id,
    )!;
  }

  /** Owner: don't use this reply. */
  async dismiss(
    organizationId: string,
    requestId: string,
    actor: { role: string },
  ) {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException('Only the owner or an admin can do this');
    }
    const [row] = await this.db
      .update(marketingReviewRequests)
      .set({ status: 'skipped', error: 'Dismissed', updatedAt: new Date() })
      .where(
        and(
          eq(marketingReviewRequests.organizationId, organizationId),
          eq(marketingReviewRequests.id, requestId),
          eq(marketingReviewRequests.status, 'replied'),
        ),
      )
      .returning({ id: marketingReviewRequests.id });
    if (!row) throw new NotFoundException('Review not found');
    return { ok: true };
  }

  async list(organizationId: string): Promise<{
    requests: ReviewRequestView[];
    counts: Record<ReviewRequestStatus, number>;
  }> {
    const rows = await this.db
      .select({ row: marketingReviewRequests, leadName: leads.name })
      .from(marketingReviewRequests)
      .innerJoin(leads, eq(leads.id, marketingReviewRequests.leadId))
      .where(eq(marketingReviewRequests.organizationId, organizationId))
      .orderBy(desc(marketingReviewRequests.createdAt))
      .limit(50);
    const counts = {
      sending: 0,
      sent: 0,
      replied: 0,
      used: 0,
      skipped: 0,
      failed: 0,
    } as Record<ReviewRequestStatus, number>;
    const tally = (await this.db.execute(sql`
      SELECT status, count(*)::int AS n FROM marketing_review_requests
      WHERE organization_id = ${organizationId} AND created_at > now() - interval '90 days'
      GROUP BY status
    `)) as unknown as { status: ReviewRequestStatus; n: number }[];
    for (const t of tally) counts[t.status] = t.n;
    return {
      counts,
      requests: rows.map(({ row, leadName }) => ({
        id: row.id,
        leadId: row.leadId,
        customerName: usableCustomerName(leadName) || 'Customer',
        status: row.status,
        sentVia: row.sentVia ?? null,
        sentAt: row.sentAt?.toISOString() ?? null,
        repliedAt: row.repliedAt?.toISOString() ?? null,
        replyText: row.replyText,
        photoCount: row.photos.length,
        consent: row.consent,
        testimonialId: row.testimonialId,
        postId: row.postId,
        error: row.error,
      })),
    };
  }

  private async setStatus(
    id: string,
    values: Partial<{
      status: ReviewRequestStatus;
      sentVia: 'message' | 'template';
      sentAt: Date;
      repliedAt: Date;
      replyText: string | null;
      photos: ReviewPhoto[];
      consent: boolean;
      testimonialId: string | null;
      postId: string | null;
      error: string | null;
    }>,
  ) {
    await this.db
      .update(marketingReviewRequests)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(marketingReviewRequests.id, id));
  }
}
