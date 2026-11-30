import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { marketingOffers } from '../../../core/database/schema/marketing_growth.js';
import { socialContentProfiles } from '../../../core/database/schema/social.js';
import { isSocialApprover } from '../social.util.js';

export type OfferRow = typeof marketingOffers.$inferSelect;
export type OfferState = 'live' | 'upcoming' | 'ended' | 'archived';

export interface OfferInput {
  title?: string;
  details?: string;
  occasion?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  productIds?: string[];
}

export function offerState(
  offer: Pick<OfferRow, 'status' | 'startsAt' | 'endsAt'>,
  now = new Date(),
): OfferState {
  if (offer.status === 'archived') return 'archived';
  if (offer.startsAt > now) return 'upcoming';
  if (offer.endsAt && offer.endsAt <= now) return 'ended';
  return 'live';
}

/** Live at `at`: started and not yet ended (an offer must still be on when a post goes out). */
export function isLiveAt(
  offer: Pick<OfferRow, 'status' | 'startsAt' | 'endsAt'>,
  at: Date,
): boolean {
  return (
    offer.status === 'active' &&
    offer.startsAt <= at &&
    (!offer.endsAt || offer.endsAt > at)
  );
}

/**
 * What the AI is told about an offer. The end date is spelled out so posts say "till 31 Oct",
 * and the last 3 days are flagged so the planner can write a "last days" post.
 */
export function offerFactText(
  offer: Pick<OfferRow, 'title' | 'details' | 'occasion' | 'endsAt'>,
  now: Date,
  timeZone: string,
): string {
  const parts = [offer.title.trim()];
  if (offer.details.trim()) parts.push(offer.details.trim());
  if (offer.occasion?.trim()) parts.push(`Occasion: ${offer.occasion.trim()}`);
  if (offer.endsAt) {
    const date = new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      timeZone,
    }).format(offer.endsAt);
    const daysLeft = Math.ceil(
      (offer.endsAt.getTime() - now.getTime()) / 86_400_000,
    );
    parts.push(
      daysLeft <= 3
        ? `Valid till ${date} — last ${Math.max(daysLeft, 1)} day(s)`
        : `Valid till ${date}`,
    );
  }
  return parts.join('. ');
}

const MAX_LIVE_OFFERS = 10;

/** G2.1: dated offers the AI may announce, exactly as written, only while they're on. */
@Injectable()
export class MarketingOffersService {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  /**
   * Turn an old free-text "Current offers" note into an offer (no end date) the first time
   * the offers list is opened, then clear the note so nothing is announced twice.
   */
  private async migrateLegacyNote(organizationId: string) {
    const [profile] = await this.db
      .select({ strategy: socialContentProfiles.strategy })
      .from(socialContentProfiles)
      .where(eq(socialContentProfiles.organizationId, organizationId));
    const note = profile?.strategy?.currentOffers?.trim();
    if (!note) return;
    await this.db.transaction(async (tx) => {
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(marketingOffers)
        .where(eq(marketingOffers.organizationId, organizationId));
      if (n === 0) {
        await tx.insert(marketingOffers).values({
          organizationId,
          title: note.split('\n')[0].slice(0, 160),
          details: note,
          // A minute back, so it reads as live straight away.
          startsAt: new Date(Date.now() - 60_000),
        });
      }
      await tx
        .update(socialContentProfiles)
        .set({
          strategy: sql`jsonb_set(${socialContentProfiles.strategy}, '{currentOffers}', '""'::jsonb)`,
          updatedAt: new Date(),
        })
        .where(eq(socialContentProfiles.organizationId, organizationId));
    });
  }

  async list(organizationId: string, now = new Date()) {
    await this.migrateLegacyNote(organizationId);
    const rows = await this.db
      .select()
      .from(marketingOffers)
      .where(eq(marketingOffers.organizationId, organizationId))
      .orderBy(desc(marketingOffers.startsAt))
      .limit(100);
    return rows.map((r) => ({ ...r, state: offerState(r, now) }));
  }

  /** Offers on at `at` (default now), for the AI's facts. */
  async liveOffers(
    organizationId: string,
    at = new Date(),
  ): Promise<OfferRow[]> {
    return this.db
      .select()
      .from(marketingOffers)
      .where(
        and(
          eq(marketingOffers.organizationId, organizationId),
          eq(marketingOffers.status, 'active'),
          lte(marketingOffers.startsAt, at),
          or(isNull(marketingOffers.endsAt), gt(marketingOffers.endsAt, at)),
        ),
      )
      .orderBy(marketingOffers.endsAt)
      .limit(MAX_LIVE_OFFERS);
  }

  async byIds(organizationId: string, ids: string[]): Promise<OfferRow[]> {
    if (!ids.length) return [];
    return this.db
      .select()
      .from(marketingOffers)
      .where(
        and(
          eq(marketingOffers.organizationId, organizationId),
          inArray(marketingOffers.id, ids),
        ),
      );
  }

  private validate(input: OfferInput, existing?: OfferRow) {
    const title = (input.title ?? existing?.title ?? '').trim();
    if (!title) throw new BadRequestException('Give the offer a title');
    const startsAt = input.startsAt
      ? new Date(input.startsAt)
      : (existing?.startsAt ?? new Date());
    const endsAt =
      input.endsAt === undefined
        ? (existing?.endsAt ?? null)
        : input.endsAt
          ? new Date(input.endsAt)
          : null;
    if (
      Number.isNaN(startsAt.getTime()) ||
      (endsAt && Number.isNaN(endsAt.getTime()))
    ) {
      throw new BadRequestException('Invalid date');
    }
    if (endsAt && endsAt <= startsAt) {
      throw new BadRequestException('The offer must end after it starts');
    }
    return {
      title: title.slice(0, 160),
      details: (input.details ?? existing?.details ?? '').trim().slice(0, 1000),
      occasion:
        (input.occasion === undefined
          ? existing?.occasion
          : input.occasion
        )?.trim() || null,
      startsAt,
      endsAt,
      productIds: input.productIds ?? existing?.productIds ?? [],
    };
  }

  private assertApprover(role: string) {
    // Offers are promises to customers: only the owner or an admin sets them.
    if (!isSocialApprover(role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can change offers',
      );
    }
  }

  async create(
    organizationId: string,
    actor: { userId: string | null; role: string },
    input: OfferInput,
  ) {
    this.assertApprover(actor.role);
    const [row] = await this.db
      .insert(marketingOffers)
      .values({
        organizationId,
        createdBy: actor.userId,
        ...this.validate(input),
      })
      .returning();
    return { ...row, state: offerState(row) };
  }

  private async find(organizationId: string, id: string): Promise<OfferRow> {
    const [row] = await this.db
      .select()
      .from(marketingOffers)
      .where(
        and(
          eq(marketingOffers.id, id),
          eq(marketingOffers.organizationId, organizationId),
        ),
      );
    if (!row) throw new NotFoundException('Offer not found');
    return row;
  }

  async update(
    organizationId: string,
    actor: { role: string },
    id: string,
    input: OfferInput,
  ) {
    this.assertApprover(actor.role);
    const existing = await this.find(organizationId, id);
    const [row] = await this.db
      .update(marketingOffers)
      .set({ ...this.validate(input, existing), updatedAt: new Date() })
      .where(eq(marketingOffers.id, id))
      .returning();
    return { ...row, state: offerState(row) };
  }

  /** Stop an offer now. Scheduled posts that announce it won't go out (see publishing). */
  async archive(organizationId: string, actor: { role: string }, id: string) {
    this.assertApprover(actor.role);
    await this.find(organizationId, id);
    const [row] = await this.db
      .update(marketingOffers)
      .set({ status: 'archived', updatedAt: new Date() })
      .where(eq(marketingOffers.id, id))
      .returning();
    return { ...row, state: offerState(row) };
  }
}
