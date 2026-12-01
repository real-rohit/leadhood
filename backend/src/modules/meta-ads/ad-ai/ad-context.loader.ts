/**
 * Loads what the reply prompt needs about a lead's ad: the newest attribution, the org's Ad AI
 * settings and the matching playbook. A plain function over the drizzle handle (like
 * loadOrgTimezone) so the AI reply engine needs no extra injected service. Never throws.
 */
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import {
  metaAdAttributions,
  metaAdPlaybooks,
  metaAdsConnections,
} from '../../../core/database/schema/meta_ads.js';
import { readAdAiSettings, type AdAiSettings } from './ad-ai-settings.util.js';
import {
  extractAdFacts,
  pickAdPlaybook,
  type AdFacts,
  type AdPlaybook,
} from './ad-context.util.js';

export type LeadAdContext = {
  facts: AdFacts;
  playbook: AdPlaybook | null;
  settings: AdAiSettings;
};

type Db = { select: (...args: any[]) => any };

/**
 * Null when the lead did not come from an ad. `settings.adContextInReplies` / `usePlaybooks` are
 * returned as saved: the caller decides what reaches the prompt.
 */
export async function loadLeadAdContext(
  db: Db,
  organizationId: string,
  leadId: string,
): Promise<LeadAdContext | null> {
  try {
    // Newest row that names an ad or carries form answers; a bare website click comes last.
    const rows = (await db
      .select({
        source: metaAdAttributions.source,
        adId: metaAdAttributions.adId,
        adName: metaAdAttributions.adName,
        adsetId: metaAdAttributions.adsetId,
        adsetName: metaAdAttributions.adsetName,
        campaignId: metaAdAttributions.campaignId,
        campaignName: metaAdAttributions.campaignName,
        formId: metaAdAttributions.formId,
        createdTime: metaAdAttributions.createdTime,
        rawPayload: metaAdAttributions.rawPayload,
        metadata: metaAdAttributions.metadata,
      })
      .from(metaAdAttributions)
      .where(and(eq(metaAdAttributions.organizationId, organizationId), eq(metaAdAttributions.leadId, leadId)))
      .orderBy(sql`(${metaAdAttributions.source} = 'website') asc`, desc(metaAdAttributions.createdTime))
      .limit(1)) as Array<Record<string, any>>;
    const row = rows[0];
    if (!row) return null;
    const facts = extractAdFacts(row);

    const [conn] = (await db
      .select({ metadata: metaAdsConnections.metadata })
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1)) as Array<{ metadata: Record<string, any> | null }>;
    const settings = readAdAiSettings(conn?.metadata);

    let playbook: AdPlaybook | null = null;
    const ids = [
      facts.adId ? and(eq(metaAdPlaybooks.level, 'ad'), eq(metaAdPlaybooks.objectId, facts.adId)) : null,
      facts.adsetId ? and(eq(metaAdPlaybooks.level, 'adset'), eq(metaAdPlaybooks.objectId, facts.adsetId)) : null,
      facts.campaignId
        ? and(eq(metaAdPlaybooks.level, 'campaign'), eq(metaAdPlaybooks.objectId, facts.campaignId))
        : null,
    ].filter(Boolean) as any[];
    if (settings.usePlaybooks && ids.length) {
      const found = (await db
        .select()
        .from(metaAdPlaybooks)
        .where(
          and(
            eq(metaAdPlaybooks.organizationId, organizationId),
            eq(metaAdPlaybooks.enabled, true),
            inArray(metaAdPlaybooks.level, ['ad', 'adset', 'campaign']),
            or(...ids),
          ),
        )) as AdPlaybook[];
      playbook = pickAdPlaybook(found, facts);
    }
    return { facts, playbook, settings };
  } catch {
    // A missing table on an old local DB, a bad row: the reply goes out without the ad block.
    return null;
  }
}
