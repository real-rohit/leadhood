import { eq, sql } from 'drizzle-orm';
import type { DatabaseService } from '../../core/database/database.service.js';
import { metaAdsConnections } from '../../core/database/schema/meta_ads.js';

/**
 * Sets one key of meta_ads_connections.metadata in SQL, leaving every other key as it is in the
 * row at write time. Audiences, catalog, cost alerts, lead forms and CAPI each own one key and
 * run on their own timers, so a read-modify-write of the whole object would undo each other.
 */
export async function setConnectionMetaKey(db: DatabaseService['db'], organizationId: string, key: string, value: unknown) {
  await db
    .update(metaAdsConnections)
    .set({
      metadata: sql`coalesce(${metaAdsConnections.metadata}, '{}'::jsonb) || jsonb_build_object(${key}::text, ${JSON.stringify(value ?? null)}::jsonb)`,
      updatedAt: new Date(),
    })
    .where(eq(metaAdsConnections.organizationId, organizationId));
}

/** Sets metadata[key][subKey] the same way (e.g. one form's mapping inside formMapping). */
export async function setConnectionMetaSubKey(
  db: DatabaseService['db'],
  organizationId: string,
  key: string,
  subKey: string,
  value: unknown,
) {
  await db
    .update(metaAdsConnections)
    .set({
      metadata: sql`jsonb_set(
        coalesce(${metaAdsConnections.metadata}, '{}'::jsonb),
        ARRAY[${key}::text],
        coalesce(${metaAdsConnections.metadata}->${key}, '{}'::jsonb) || jsonb_build_object(${subKey}::text, ${JSON.stringify(value ?? null)}::jsonb)
      )`,
      updatedAt: new Date(),
    })
    .where(eq(metaAdsConnections.organizationId, organizationId));
}
