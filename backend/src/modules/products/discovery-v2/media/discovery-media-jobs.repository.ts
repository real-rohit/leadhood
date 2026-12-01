import { Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../../core/database/database.service.js';
import {
  discoveryMediaJobs,
  type DiscoveryMediaJobRow,
} from '../../../../core/database/schema/discovery_media.js';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string =>
  typeof v === 'string' && UUID_RE.test(v);

/**
 * Reads and writes of `discovery_media_jobs`. Every call runs in a transaction that first sets
 * `app.current_org_id` (row-level security, migration 0463), and every query also filters by
 * organization_id: isolation holds in the query and in the database.
 */
@Injectable()
export class DiscoveryMediaJobsRepository {
  constructor(private readonly database: DatabaseService) {}

  async withOrg<T>(
    organizationId: string,
    fn: (tx: any) => Promise<T>,
  ): Promise<T> {
    if (!isUuid(organizationId))
      throw new Error('organizationId must be a uuid');
    return this.database.db.transaction(async (tx: any) => {
      await tx.execute(
        sql`select set_config('app.current_org_id', ${organizationId}, true)`,
      );
      return fn(tx);
    });
  }

  create(
    organizationId: string,
    values: Partial<DiscoveryMediaJobRow> & { kind: string },
  ) {
    return this.withOrg(organizationId, async (tx) => {
      const [row] = await tx
        .insert(discoveryMediaJobs)
        .values({ ...values, organizationId })
        .returning();
      return row as DiscoveryMediaJobRow;
    });
  }

  get(organizationId: string, id: string) {
    if (!isUuid(id)) return Promise.resolve(null);
    return this.withOrg(organizationId, async (tx) => {
      const [row] = await tx
        .select()
        .from(discoveryMediaJobs)
        .where(
          and(
            eq(discoveryMediaJobs.organizationId, organizationId),
            eq(discoveryMediaJobs.id, id),
          ),
        )
        .limit(1);
      return (row as DiscoveryMediaJobRow) ?? null;
    });
  }

  list(organizationId: string, kind: string, limit = 10) {
    return this.withOrg(
      organizationId,
      async (tx) =>
        (await tx
          .select()
          .from(discoveryMediaJobs)
          .where(
            and(
              eq(discoveryMediaJobs.organizationId, organizationId),
              eq(discoveryMediaJobs.kind, kind),
            ),
          )
          .orderBy(desc(discoveryMediaJobs.createdAt))
          .limit(Math.min(50, Math.max(1, limit)))) as DiscoveryMediaJobRow[],
    );
  }

  /** The job of this kind that is queued, running or paused (one at a time per org). */
  active(organizationId: string, kind: string) {
    return this.withOrg(organizationId, async (tx) => {
      const [row] = await tx
        .select()
        .from(discoveryMediaJobs)
        .where(
          and(
            eq(discoveryMediaJobs.organizationId, organizationId),
            eq(discoveryMediaJobs.kind, kind),
            sql`${discoveryMediaJobs.status} IN ('queued','running','paused')`,
          ),
        )
        .limit(1);
      return (row as DiscoveryMediaJobRow) ?? null;
    });
  }

  update(
    organizationId: string,
    id: string,
    patch: Partial<DiscoveryMediaJobRow>,
  ) {
    return this.withOrg(organizationId, async (tx) => {
      const [row] = await tx
        .update(discoveryMediaJobs)
        .set({ ...patch, updatedAt: new Date() })
        .where(
          and(
            eq(discoveryMediaJobs.organizationId, organizationId),
            eq(discoveryMediaJobs.id, id),
          ),
        )
        .returning();
      return (row as DiscoveryMediaJobRow) ?? null;
    });
  }
}
