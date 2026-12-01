import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { businessProfiles } from '../../../core/database/schema/business_rules.js';
import {
  marketingCampaigns,
  marketingLinks,
} from '../../../core/database/schema/marketing_growth.js';
import { MarketingLinksService } from './marketing-links.service.js';
import {
  CAMPAIGN_KINDS,
  campaignMessage,
  campaignResult,
  campaignTotals,
  type CampaignKind,
  type CampaignNumbers,
} from './marketing-campaigns.util.js';

export interface CampaignInput {
  name?: string;
  kind?: string;
  costInr?: number;
  startsOn?: string | null;
  endsOn?: string | null;
  notes?: string | null;
  archived?: boolean;
}

/**
 * G8.1: offline campaigns with tracked QR codes. Each one is a G1 link (channel 'offline'), so a
 * scan opens WhatsApp with a ref code, the chat is attributed to the campaign, and its sales and
 * revenue count against what it cost.
 */
@Injectable()
export class MarketingCampaignsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly links: MarketingLinksService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private clean(input: CampaignInput, partial: boolean) {
    const out: Partial<typeof marketingCampaigns.$inferInsert> = {};
    if (input.name !== undefined || !partial) {
      const name = (input.name ?? '').trim().slice(0, 120);
      if (!name) throw new BadRequestException('Give the campaign a name');
      out.name = name;
    }
    if (input.kind !== undefined || !partial) {
      if (!CAMPAIGN_KINDS.includes(input.kind as CampaignKind)) {
        throw new BadRequestException('Choose what kind of campaign it is');
      }
      out.kind = input.kind;
    }
    if (input.costInr !== undefined) {
      const cost = Math.round(Number(input.costInr));
      if (!Number.isFinite(cost) || cost < 0 || cost > 1_00_00_00_000) {
        throw new BadRequestException('Enter what it cost in rupees');
      }
      out.costInr = cost;
    }
    const day = (v: string | null | undefined) =>
      v ? new Date(v).toISOString().slice(0, 10) : null;
    if (input.startsOn !== undefined) out.startsOn = day(input.startsOn);
    if (input.endsOn !== undefined) out.endsOn = day(input.endsOn);
    if (out.startsOn && out.endsOn && out.endsOn < out.startsOn) {
      throw new BadRequestException('The end date is before the start date');
    }
    if (input.notes !== undefined)
      out.notes = input.notes?.trim().slice(0, 1000) || null;
    if (input.archived !== undefined) out.archived = Boolean(input.archived);
    return out;
  }

  private async businessName(organizationId: string) {
    const [p] = await this.db
      .select({ name: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    return p?.name ?? null;
  }

  async create(
    organizationId: string,
    userId: string | null,
    input: CampaignInput,
  ) {
    const values = this.clean(input, false);
    const link = await this.links.campaignLink(
      organizationId,
      values.name!,
      campaignMessage(
        values.kind as CampaignKind,
        await this.businessName(organizationId),
      ),
    );
    if (!link) {
      throw new BadRequestException(
        'Connect your business WhatsApp number first: the QR code opens a chat with it.',
      );
    }
    const [row] = await this.db
      .insert(marketingCampaigns)
      .values({
        organizationId,
        name: values.name!,
        kind: values.kind!,
        costInr: values.costInr ?? 0,
        startsOn: values.startsOn ?? null,
        endsOn: values.endsOn ?? null,
        notes: values.notes ?? null,
        linkId: link.id,
        createdBy: userId,
      })
      .returning();
    return (await this.list(organizationId, true)).campaigns.find(
      (c) => c.id === row.id,
    )!;
  }

  async update(organizationId: string, id: string, input: CampaignInput) {
    const values = this.clean(input, true);
    const [row] = await this.db
      .update(marketingCampaigns)
      .set({ ...values, updatedAt: new Date() })
      .where(
        and(
          eq(marketingCampaigns.id, id),
          eq(marketingCampaigns.organizationId, organizationId),
        ),
      )
      .returning({ id: marketingCampaigns.id });
    if (!row) throw new NotFoundException('Campaign not found');
    return (await this.list(organizationId, true)).campaigns.find(
      (c) => c.id === id,
    )!;
  }

  /** Each campaign with its numbers, and the totals (archived ones only when asked). */
  async list(organizationId: string, includeArchived = false) {
    const rows = await this.db
      .select({
        campaign: marketingCampaigns,
        code: marketingLinks.code,
        scans: marketingLinks.clicks,
      })
      .from(marketingCampaigns)
      .leftJoin(
        marketingLinks,
        eq(marketingLinks.id, marketingCampaigns.linkId),
      )
      .where(
        and(
          eq(marketingCampaigns.organizationId, organizationId),
          includeArchived ? undefined : eq(marketingCampaigns.archived, false),
        ),
      )
      .orderBy(desc(marketingCampaigns.createdAt));

    // Enquiries, won deals and revenue per campaign link (first-touch attribution, G1).
    const stats = (await this.db.execute(sql`
      SELECT c.id,
             count(DISTINCT ld.id)::int AS enquiries,
             count(DISTINCT ld.id) FILTER (WHERE s.kind = 'won' OR cp.id IS NOT NULL)::int AS won,
             coalesce(sum(CASE WHEN s.kind = 'won' OR cp.id IS NOT NULL
                               THEN coalesce(cp.value, ld.value) END), 0)::float AS revenue
      FROM marketing_campaigns c
      JOIN marketing_attributions a ON a.link_id = c.link_id
      JOIN leads ld ON ld.id = a.lead_id AND ld.deleted_at IS NULL
      LEFT JOIN lead_stages s ON s.id = ld.stage_id
      LEFT JOIN customer_purchases cp ON cp.lead_id = ld.id
      WHERE c.organization_id = ${organizationId}
      GROUP BY c.id
    `)) as unknown as {
      id: string;
      enquiries: number;
      won: number;
      revenue: number;
    }[];
    const byId = new Map(stats.map((s) => [s.id, s]));

    const campaigns = rows.map(({ campaign: c, code, scans }) => {
      const s = byId.get(c.id);
      const numbers: CampaignNumbers = {
        scans: scans ?? 0,
        enquiries: Number(s?.enquiries ?? 0),
        won: Number(s?.won ?? 0),
        revenue: Number(s?.revenue ?? 0),
      };
      return {
        id: c.id,
        name: c.name,
        kind: c.kind as CampaignKind,
        costInr: c.costInr,
        startsOn: c.startsOn,
        endsOn: c.endsOn,
        notes: c.notes,
        archived: c.archived,
        createdAt: c.createdAt,
        code,
        url: code ? this.links.linkUrl(code) : null,
        ...campaignResult(c.costInr, numbers),
      };
    });
    return {
      /** For the printed poster. */
      businessName: await this.businessName(organizationId),
      campaigns,
      totals: campaignTotals(
        campaigns
          .filter((c) => !c.archived)
          .map((c) => ({ costInr: c.costInr, numbers: c })),
      ),
    };
  }
}
