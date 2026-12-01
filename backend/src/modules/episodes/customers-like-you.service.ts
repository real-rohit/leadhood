import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import type {
  CustomersLikeYou,
  CustomersLikeYouProvider,
  LikeYouField,
  LikeYouQuery,
} from './contracts.js';
import {
  aggregateBuyers,
  emptyLikeYou,
  likeYouWording,
  normalizedQuery,
  relaxSteps,
  type WonBuyerRow,
} from './customers-like-you.util.js';
import {
  normalizeValue,
  situationFromLead,
} from './episode-boundaries.util.js';
import { loadSituationLookup } from './episode-situation.lookup.js';
import { EpisodeSettingsService } from './episode-settings.service.js';
import { withOrg } from './episodes-db.util.js';

const rows = <T = any>(r: unknown): T[] =>
  Array.isArray(r) ? (r as T[]) : (((r as any)?.rows ?? []) as T[]);

const LINK_KIND: Record<LikeYouField, string> = {
  city: 'city',
  use: 'use',
  budgetBand: 'budget_band',
  customerType: 'customer_type',
};

/**
 * "Customers like you" (top-seller deep dive §2.4): won buyers whose episodes match city + use +
 * budget band + customer type, with what they chose. Counts distinct leads; below the org's minimum
 * sample it says nothing (enough = false, wording = null). Never calls a model; never throws.
 */
@Injectable()
export class CustomersLikeYouService implements CustomersLikeYouProvider {
  private readonly logger = new Logger(CustomersLikeYouService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: EpisodeSettingsService,
  ) {}

  private async wonBuyers(
    organizationId: string,
    fields: LikeYouField[],
    values: Partial<Record<LikeYouField, string>>,
    excludeLeadId: string | null,
  ): Promise<WonBuyerRow[]> {
    const conds = fields.map(
      (f) =>
        sql`AND EXISTS (SELECT 1 FROM episode_links l WHERE l.organization_id = e.organization_id AND l.episode_id = e.id AND l.kind = ${LINK_KIND[f]} AND l.value = ${values[f]!})`,
    );
    return withOrg(this.database.db, organizationId, async (tx) => {
      const r = await tx.execute(sql`
        SELECT e.lead_id, e.chose FROM episodes e
         WHERE e.organization_id = ${organizationId} AND e.outcome = 'won' AND e.lead_id IS NOT NULL
           ${excludeLeadId ? sql`AND e.lead_id <> ${excludeLeadId}::uuid` : sql``}
           ${sql.join(conds, sql` `)}
         ORDER BY e.ended_at DESC
         LIMIT 2000`);
      return rows(r).map((x: any) => {
        const c = x.chose ?? {};
        const names = Array.isArray(c.productNames)
          ? c.productNames.map(String)
          : [];
        return {
          leadId: x.lead_id,
          chose: names,
          choseFrom: c.from === 'proforma' || c.from === 'chat' ? c.from : null,
        };
      });
    });
  }

  async find(
    organizationId: string,
    q: LikeYouQuery,
  ): Promise<CustomersLikeYou> {
    let minSample = 5;
    try {
      if (!(await this.settings.moduleOn(organizationId)))
        return emptyLikeYou(minSample);
      minSample = (await this.settings.get(organizationId)).minSample;
      const given = normalizedQuery(q);
      const steps = relaxSteps(given);
      const all = Object.keys(given) as LikeYouField[];
      let best: CustomersLikeYou = emptyLikeYou(minSample);
      for (const fields of steps) {
        const agg = aggregateBuyers(
          await this.wonBuyers(
            organizationId,
            fields,
            given,
            q.excludeLeadId ?? null,
          ),
        );
        const matchedValues = Object.fromEntries(
          fields.map((f) => [f, given[f]!]),
        ) as Partial<Record<LikeYouField, string>>;
        const r: CustomersLikeYou = {
          enough: agg.sample >= minSample,
          minSample,
          sample: agg.sample,
          matchedOn: fields,
          matchedValues,
          dropped: all.filter((f) => !fields.includes(f)),
          choices: agg.choices,
          knownChoices: agg.knownChoices,
          wording: null,
        };
        r.wording = likeYouWording(r);
        best = r;
        if (r.enough) break;
      }
      return best;
    } catch (e) {
      this.logger.warn(
        `customers like you failed: ${e instanceof Error ? e.message : e}`,
      );
      return emptyLikeYou(minSample);
    }
  }

  /** The query for one lead: its newest episode's situation, else what the lead record holds. */
  async queryForLead(
    organizationId: string,
    leadId: string,
  ): Promise<LikeYouQuery> {
    const [ep] = await withOrg(this.database.db, organizationId, (tx) =>
      tx.execute(
        sql`SELECT situation FROM episodes WHERE organization_id = ${organizationId} AND lead_id = ${leadId} ORDER BY ended_at DESC LIMIT 1`,
      ),
    ).then(rows);
    const [lead] = rows(
      await this.database.db.execute(
        sql`SELECT customer_data, source FROM leads WHERE organization_id = ${organizationId} AND id = ${leadId} AND deleted_at IS NULL LIMIT 1`,
      ),
    );
    const fromLead = situationFromLead(
      lead?.customer_data ?? null,
      lead?.source ?? null,
      await loadSituationLookup(this.database, organizationId),
    );
    const s = (ep?.situation ?? {}) as Record<string, unknown>;
    const pick = (a: unknown, b: unknown) =>
      normalizeValue(a) || normalizeValue(b) || null;
    return {
      city: pick(fromLead.city, s.city),
      use: pick(fromLead.use, s.use),
      budgetBand: pick(s.budgetBand, null),
      customerType: pick(fromLead.customerType, s.customerType),
      excludeLeadId: leadId,
    };
  }

  async forLead(
    organizationId: string,
    leadId: string,
  ): Promise<CustomersLikeYou> {
    try {
      if (!(await this.settings.moduleOn(organizationId)))
        return emptyLikeYou(5);
      return this.find(
        organizationId,
        await this.queryForLead(organizationId, leadId),
      );
    } catch {
      return emptyLikeYou(5);
    }
  }
}
