import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, ilike, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { metaAdsConnections } from '../../core/database/schema/meta_ads.js';
import {
  metaAdChanges,
  metaAdRecommendations,
  metaCampaignDrafts,
  type MetaAdChangeRow,
  type MetaAdRecommendationRow,
  type MetaCampaignDraftRow,
} from '../../core/database/schema/meta_ads_manager.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { products } from '../../core/database/schema/products.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { setConnectionMetaKey } from '../meta-ads/meta-ads-metadata.util.js';
import { resolveOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { OPTIMIZER_KINDS, type RecommendationDraft } from './meta-optimizer.util.js';
import { readGoalSignals } from './meta-goal-signals.js';
import type { GoalSignals } from './meta-goals.util.js';

export interface CreativeSource {
  type: 'product' | 'material' | 'video';
  id: string;
  name: string;
  description: string;
  mediaType: 'image' | 'video';
  mediaUrl: string;
  /** More photos of the same product. */
  moreMedia?: string[];
  price?: string | null;
}

/** Every database read and write of the ads manager (so the services' specs run on a fake). */
@Injectable()
export class MetaAdsManagerStore {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  async connectionRow(organizationId: string) {
    const [c] = await this.db
      .select({ adAccountId: metaAdsConnections.adAccountId, pageId: metaAdsConnections.pageId, metadata: metaAdsConnections.metadata })
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    return c ? { adAccountId: c.adAccountId, pageId: c.pageId, metadata: (c.metadata ?? {}) as Record<string, any> } : null;
  }

  /** One key of meta_ads_connections.metadata (optimizer, optimizerState, adAccountCurrency). */
  async saveMetaKey(organizationId: string, key: string, value: unknown) {
    await setConnectionMetaKey(this.db, organizationId, key, value);
  }

  async orgInfo(organizationId: string): Promise<{ name: string; timezone: string }> {
    const [org] = await this.db
      .select({ slug: organizations.slug, settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const [profile] = await this.db
      .select({ companyName: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1);
    return { name: profile?.companyName || org?.slug || 'the business', timezone: resolveOrgTimezone(org?.settings as Record<string, any> | null) };
  }

  async ownerAdminIds(organizationId: string): Promise<string[]> {
    const rows = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
          isNull(organizationMemberships.blockedAt),
        ),
      );
    return rows.map((r) => r.userId);
  }

  /** Orgs whose daily optimiser check is on (orgs whose M4 Meta engine runs are left to the engine). */
  async optimizerOrgIds(): Promise<string[]> {
    const rows = (await this.db.execute(sql`
      select organization_id::text as id from meta_ads_connections
      where coalesce(metadata->'optimizer'->>'enabled', 'false') = 'true'
        and coalesce(metadata->'metaEngine'->>'mode', 'off') not in ('propose', 'apply')
    `)) as unknown as { id: string }[];
    return Array.from(rows).map((r) => r.id);
  }

  /** The org's own WhatsApp numbers a click-to-WhatsApp ad can open. */
  async whatsappNumbers(organizationId: string) {
    const rows = await this.db
      .select({ id: whatsappInstances.id, name: whatsappInstances.name, phoneNumber: whatsappInstances.phoneNumber, provider: whatsappInstances.provider, purpose: whatsappInstances.purpose })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.organizationId, organizationId));
    return rows
      .filter((r) => r.phoneNumber && r.purpose !== 'status_only')
      .map((r) => ({ id: r.id, name: r.name, phoneNumber: String(r.phoneNumber), provider: String(r.provider) }));
  }

  // --- Creative sources -----------------------------------------------------------------------

  async creativeSources(
    organizationId: string,
    opts: { type: 'product' | 'material' | 'video'; search?: string; limit?: number },
  ): Promise<CreativeSource[]> {
    const limit = Math.min(60, Math.max(1, opts.limit ?? 24));
    const q = (opts.search || '').trim().slice(0, 80);
    if (opts.type === 'product') {
      const rows = await this.db
        .select({
          id: products.id,
          name: products.name,
          description: products.description,
          images: products.images,
          basePrice: products.basePrice,
          currency: products.currency,
          unit: products.unit,
        })
        .from(products)
        .where(
          and(
            eq(products.organizationId, organizationId),
            eq(products.isActive, true),
            isNull(products.deletedAt),
            sql`jsonb_array_length(coalesce(${products.images}, '[]'::jsonb)) > 0`,
            q ? ilike(products.name, `%${q}%`) : undefined,
          ),
        )
        .orderBy(desc(products.updatedAt))
        .limit(limit);
      return rows
        .filter((r) => Array.isArray(r.images) && r.images[0])
        .map((r) => ({
          type: 'product' as const,
          id: r.id,
          name: r.name,
          description: (r.description || '').slice(0, 600),
          mediaType: 'image' as const,
          mediaUrl: r.images[0],
          moreMedia: r.images.slice(1, 6),
          price: Number(r.basePrice) > 0 ? `${r.currency} ${Number(r.basePrice)}${r.unit ? ` per ${r.unit}` : ''}` : null,
        }));
    }
    const mediaType = opts.type === 'video' ? 'video' : 'image';
    const rows = await this.db
      .select({ id: marketingMaterials.id, name: marketingMaterials.name, description: marketingMaterials.description, url: marketingMaterials.url })
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          eq(marketingMaterials.isActive, true),
          eq(marketingMaterials.mediaType, mediaType),
          q ? or(ilike(marketingMaterials.name, `%${q}%`), ilike(marketingMaterials.description, `%${q}%`)) : undefined,
        ),
      )
      .orderBy(desc(marketingMaterials.createdAt))
      .limit(limit);
    return rows.map((r) => ({
      type: opts.type,
      id: r.id,
      name: r.name,
      description: (r.description || '').slice(0, 600),
      mediaType,
      mediaUrl: r.url,
    }));
  }

  /** Name, description and price of one product or library item (facts for the AI copy). */
  async creativeSubject(
    organizationId: string,
    type: string | null | undefined,
    id: string | null | undefined,
  ): Promise<{ name: string; description: string | null; price: string | null } | null> {
    if (!id || !type) return null;
    if (type === 'product') {
      const [p] = await this.db
        .select({ name: products.name, description: products.description, basePrice: products.basePrice, currency: products.currency, unit: products.unit })
        .from(products)
        .where(and(eq(products.organizationId, organizationId), eq(products.id, id)))
        .limit(1);
      if (!p) return null;
      return {
        name: p.name,
        description: p.description,
        price: Number(p.basePrice) > 0 ? `${p.currency} ${Number(p.basePrice)}${p.unit ? ` per ${p.unit}` : ''}` : null,
      };
    }
    const [m] = await this.db
      .select({ name: marketingMaterials.name, description: marketingMaterials.description })
      .from(marketingMaterials)
      .where(and(eq(marketingMaterials.organizationId, organizationId), eq(marketingMaterials.id, id)))
      .limit(1);
    return m ? { name: m.name, description: m.description, price: null } : null;
  }

  // --- Campaign drafts ------------------------------------------------------------------------

  async insertDraft(values: typeof metaCampaignDrafts.$inferInsert): Promise<MetaCampaignDraftRow> {
    const [row] = await this.db.insert(metaCampaignDrafts).values(values).returning();
    return row;
  }

  async getDraft(organizationId: string, id: string): Promise<MetaCampaignDraftRow | null> {
    const [row] = await this.db
      .select()
      .from(metaCampaignDrafts)
      .where(and(eq(metaCampaignDrafts.organizationId, organizationId), eq(metaCampaignDrafts.id, id)))
      .limit(1);
    return row ?? null;
  }

  async listDrafts(organizationId: string, includeArchived = false): Promise<MetaCampaignDraftRow[]> {
    return this.db
      .select()
      .from(metaCampaignDrafts)
      .where(
        and(
          eq(metaCampaignDrafts.organizationId, organizationId),
          includeArchived ? undefined : ne(metaCampaignDrafts.status, 'archived'),
        ),
      )
      .orderBy(desc(metaCampaignDrafts.updatedAt))
      .limit(100);
  }

  async updateDraft(
    organizationId: string,
    id: string,
    patch: Partial<typeof metaCampaignDrafts.$inferInsert>,
  ): Promise<MetaCampaignDraftRow | null> {
    const [row] = await this.db
      .update(metaCampaignDrafts)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(metaCampaignDrafts.organizationId, organizationId), eq(metaCampaignDrafts.id, id)))
      .returning();
    return row ?? null;
  }

  // --- Recommendations ------------------------------------------------------------------------

  /**
   * Saves today's recommendations: a new one is inserted, one still open is refreshed, one already
   * applied or dismissed today stays as it is. Open ones from before that no longer hold expire.
   * Only rows of `kinds` expire (the optimiser's own; M1 goal proposals save with their own kind),
   * so one run never closes the other's open proposals.
   */
  async saveRecommendations(
    organizationId: string,
    day: string,
    drafts: RecommendationDraft[],
    kinds: string[] = OPTIMIZER_KINDS,
  ): Promise<void> {
    for (const d of drafts) {
      await this.db
        .insert(metaAdRecommendations)
        .values({
          organizationId,
          day,
          level: d.level,
          objectId: d.objectId,
          objectName: d.objectName.slice(0, 512),
          kind: d.kind,
          reason: d.reason,
          detail: d.detail,
          metrics: d.metrics,
          proposed: d.proposed,
        })
        .onConflictDoUpdate({
          target: [metaAdRecommendations.organizationId, metaAdRecommendations.objectId, metaAdRecommendations.kind, metaAdRecommendations.day],
          set: { reason: d.reason, detail: d.detail, metrics: d.metrics, proposed: d.proposed, objectName: d.objectName.slice(0, 512), updatedAt: new Date() },
          setWhere: eq(metaAdRecommendations.status, 'open'),
        });
    }
    const keep = drafts.map((d) => `${d.objectId}:${d.kind}`);
    await this.db
      .update(metaAdRecommendations)
      .set({ status: 'expired', updatedAt: new Date() })
      .where(
        and(
          eq(metaAdRecommendations.organizationId, organizationId),
          eq(metaAdRecommendations.status, 'open'),
          inArray(metaAdRecommendations.kind, kinds),
          keep.length
            ? or(
                ne(metaAdRecommendations.day, day),
                notInArray(sql`${metaAdRecommendations.objectId} || ':' || ${metaAdRecommendations.kind}`, keep),
              )
            : undefined,
        ),
      );
  }

  /** Open ones first, then what was applied / dismissed in the last 14 days. */
  async listRecommendations(organizationId: string, status?: string, kinds: string[] = OPTIMIZER_KINDS): Promise<MetaAdRecommendationRow[]> {
    const since = new Date(Date.now() - 14 * 86400_000);
    return this.db
      .select()
      .from(metaAdRecommendations)
      .where(
        and(
          eq(metaAdRecommendations.organizationId, organizationId),
          inArray(metaAdRecommendations.kind, kinds),
          status
            ? eq(metaAdRecommendations.status, status)
            : or(
                eq(metaAdRecommendations.status, 'open'),
                and(inArray(metaAdRecommendations.status, ['applied', 'dismissed']), gte(metaAdRecommendations.updatedAt, since)),
              ),
        ),
      )
      .orderBy(sql`case when ${metaAdRecommendations.status} = 'open' then 0 else 1 end`, desc(metaAdRecommendations.updatedAt))
      .limit(200);
  }

  async getRecommendation(organizationId: string, id: string): Promise<MetaAdRecommendationRow | null> {
    const [row] = await this.db
      .select()
      .from(metaAdRecommendations)
      .where(and(eq(metaAdRecommendations.organizationId, organizationId), eq(metaAdRecommendations.id, id)))
      .limit(1);
    return row ?? null;
  }

  async updateRecommendation(organizationId: string, id: string, patch: Partial<typeof metaAdRecommendations.$inferInsert>) {
    await this.db
      .update(metaAdRecommendations)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(metaAdRecommendations.organizationId, organizationId), eq(metaAdRecommendations.id, id)));
  }

  // --- Change log -----------------------------------------------------------------------------

  async insertChange(values: typeof metaAdChanges.$inferInsert): Promise<MetaAdChangeRow> {
    const [row] = await this.db.insert(metaAdChanges).values(values).returning();
    return row;
  }

  async getChange(organizationId: string, id: string): Promise<MetaAdChangeRow | null> {
    const [row] = await this.db
      .select()
      .from(metaAdChanges)
      .where(and(eq(metaAdChanges.organizationId, organizationId), eq(metaAdChanges.id, id)))
      .limit(1);
    return row ?? null;
  }

  async listChanges(organizationId: string, limit = 50): Promise<MetaAdChangeRow[]> {
    return this.db
      .select()
      .from(metaAdChanges)
      .where(eq(metaAdChanges.organizationId, organizationId))
      .orderBy(desc(metaAdChanges.createdAt))
      .limit(Math.min(200, Math.max(1, limit)));
  }

  /** Budget changes of one object since `since` that were not undone (M1 one-change-a-day cap). */
  async budgetChangesSince(organizationId: string, objectId: string, since: Date): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(metaAdChanges)
      .where(
        and(
          eq(metaAdChanges.organizationId, organizationId),
          eq(metaAdChanges.objectId, objectId),
          eq(metaAdChanges.action, 'set_budget'),
          isNull(metaAdChanges.undoneAt),
          gte(metaAdChanges.createdAt, since),
        ),
      );
    return Number(row?.n ?? 0);
  }

  /** M1: what the conversion-leads readiness check reads (meta-goal-signals.ts). */
  async goalSignals(organizationId: string, connectionMetadata: Record<string, any> | null | undefined): Promise<GoalSignals> {
    return readGoalSignals(this.db, organizationId, connectionMetadata);
  }

  async markChangeUndone(organizationId: string, id: string, userId: string | null) {
    await this.db
      .update(metaAdChanges)
      .set({ undoneAt: new Date(), undoneBy: userId })
      .where(and(eq(metaAdChanges.organizationId, organizationId), eq(metaAdChanges.id, id)));
  }
}
