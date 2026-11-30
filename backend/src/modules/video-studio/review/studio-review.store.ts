import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { products } from '../../../core/database/schema/products.js';
import { users } from '../../../core/database/schema/users.js';
import {
  studioComments,
  studioProjects,
  studioVersions,
} from '../../../core/database/schema/video_studio.js';

export type StudioCommentRow = typeof studioComments.$inferSelect;
export type StudioVersionRow = typeof studioVersions.$inferSelect;
export type StudioCommentInsert = typeof studioComments.$inferInsert;
export type StudioVersionInsert = Omit<typeof studioVersions.$inferInsert, 'number'>;

/**
 * Database reads and writes of the review loop (comments, versions, the project's review meta).
 * Kept apart from StudioReviewService so the service is spec'd with an in-memory store.
 */
@Injectable()
export class StudioReviewStore {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- comments

  /** Names of the people who wrote comments (shown next to each comment). */
  async userNames(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await this.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  listComments(orgId: string, projectId: string): Promise<StudioCommentRow[]> {
    return this.db
      .select()
      .from(studioComments)
      .where(
        and(
          eq(studioComments.organizationId, orgId),
          eq(studioComments.projectId, projectId),
          isNull(studioComments.deletedAt),
        ),
      )
      .orderBy(asc(studioComments.startMs), asc(studioComments.createdAt))
      .limit(1000);
  }

  async getComment(orgId: string, commentId: string): Promise<StudioCommentRow | null> {
    const [row] = await this.db
      .select()
      .from(studioComments)
      .where(
        and(
          eq(studioComments.organizationId, orgId),
          eq(studioComments.id, commentId),
          isNull(studioComments.deletedAt),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async insertComment(values: StudioCommentInsert): Promise<StudioCommentRow> {
    const [row] = await this.db.insert(studioComments).values(values).returning();
    return row;
  }

  async updateComment(
    orgId: string,
    commentId: string,
    set: Partial<StudioCommentInsert>,
  ): Promise<StudioCommentRow | null> {
    const [row] = await this.db
      .update(studioComments)
      .set({ ...set, updatedAt: new Date() })
      .where(and(eq(studioComments.organizationId, orgId), eq(studioComments.id, commentId)))
      .returning();
    return row ?? null;
  }

  /** Soft-deletes a comment and its replies. */
  async deleteComment(orgId: string, commentId: string): Promise<void> {
    const now = new Date();
    await this.db
      .update(studioComments)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          eq(studioComments.organizationId, orgId),
          sql`(${studioComments.id} = ${commentId} OR ${studioComments.parentId} = ${commentId})`,
        ),
      );
  }

  /** Resolves the comments a version answered. Returns how many changed. */
  async resolveComments(
    orgId: string,
    projectId: string,
    ids: string[],
    versionNumber: number,
    userId: string | null,
  ): Promise<number> {
    if (!ids.length) return 0;
    const now = new Date();
    const rows = await this.db
      .update(studioComments)
      .set({
        status: 'resolved',
        resolvedBy: userId,
        resolvedAt: now,
        appliedInVersion: versionNumber,
        updatedAt: now,
      })
      .where(
        and(
          eq(studioComments.organizationId, orgId),
          eq(studioComments.projectId, projectId),
          inArray(studioComments.id, ids),
          isNull(studioComments.deletedAt),
        ),
      )
      .returning({ id: studioComments.id });
    return rows.length;
  }

  // ---------------------------------------------------------------- versions

  listVersions(orgId: string, projectId: string): Promise<StudioVersionRow[]> {
    return this.db
      .select()
      .from(studioVersions)
      .where(and(eq(studioVersions.organizationId, orgId), eq(studioVersions.projectId, projectId)))
      .orderBy(desc(studioVersions.number))
      .limit(200);
  }

  async getVersion(orgId: string, versionId: string): Promise<StudioVersionRow | null> {
    const [row] = await this.db
      .select()
      .from(studioVersions)
      .where(and(eq(studioVersions.organizationId, orgId), eq(studioVersions.id, versionId)))
      .limit(1);
    return row ?? null;
  }

  async versionByNumber(orgId: string, projectId: string, number: number): Promise<StudioVersionRow | null> {
    const [row] = await this.db
      .select()
      .from(studioVersions)
      .where(
        and(
          eq(studioVersions.organizationId, orgId),
          eq(studioVersions.projectId, projectId),
          eq(studioVersions.number, number),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /** The next number (v1, v2, …), taken under a lock on the project row so two saves never clash. */
  async insertVersion(values: StudioVersionInsert): Promise<StudioVersionRow> {
    return this.db.transaction(async (tx) => {
      await tx
        .select({ id: studioProjects.id })
        .from(studioProjects)
        .where(eq(studioProjects.id, values.projectId))
        .for('update')
        .limit(1);
      const [last] = await tx
        .select({ n: sql<number>`coalesce(max(${studioVersions.number}), 0)` })
        .from(studioVersions)
        .where(eq(studioVersions.projectId, values.projectId));
      const [row] = await tx
        .insert(studioVersions)
        .values({ ...values, number: Number(last?.n ?? 0) + 1 })
        .returning();
      return row;
    });
  }

  async updateVersion(
    orgId: string,
    versionId: string,
    set: Partial<typeof studioVersions.$inferInsert>,
  ): Promise<StudioVersionRow | null> {
    const [row] = await this.db
      .update(studioVersions)
      .set(set)
      .where(and(eq(studioVersions.organizationId, orgId), eq(studioVersions.id, versionId)))
      .returning();
    return row ?? null;
  }

  /** Puts every other approved version of the project back to draft (one approved at a time). */
  async unapproveOthers(orgId: string, projectId: string, keepId: string): Promise<void> {
    await this.db
      .update(studioVersions)
      .set({ status: 'draft', approvedBy: null, approvedAt: null })
      .where(
        and(
          eq(studioVersions.organizationId, orgId),
          eq(studioVersions.projectId, projectId),
          eq(studioVersions.status, 'approved'),
          ne(studioVersions.id, keepId),
        ),
      );
  }

  /** Whether any version of the project still plays this preview file. */
  async previewInUse(projectId: string, key: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: studioVersions.id })
      .from(studioVersions)
      .where(and(eq(studioVersions.projectId, projectId), eq(studioVersions.previewKey, key)))
      .limit(1);
    return !!row;
  }

  // ---------------------------------------------------------------- project meta

  /** Read-modify-write of studio_projects.timelineMeta under the row lock. Returns the new meta. */
  async patchProjectMeta(
    orgId: string,
    projectId: string,
    patch: (meta: Record<string, unknown>) => Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ timelineMeta: studioProjects.timelineMeta })
        .from(studioProjects)
        .where(and(eq(studioProjects.organizationId, orgId), eq(studioProjects.id, projectId)))
        .for('update')
        .limit(1);
      if (!row) return null;
      const next = patch({ ...((row.timelineMeta ?? {}) as Record<string, unknown>) });
      await tx
        .update(studioProjects)
        .set({ timelineMeta: next, updatedAt: new Date() })
        .where(and(eq(studioProjects.organizationId, orgId), eq(studioProjects.id, projectId)));
      return next;
    });
  }

  // ---------------------------------------------------------------- products

  async productsByIds(orgId: string, ids: string[]): Promise<Array<{ id: string; name: string; images: string[] }>> {
    if (!ids.length) return [];
    const rows = await this.db
      .select({ id: products.id, name: products.name, images: products.images })
      .from(products)
      .where(and(eq(products.organizationId, orgId), inArray(products.id, ids), isNull(products.deletedAt)));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      images: (Array.isArray(r.images) ? r.images : []).filter((x): x is string => typeof x === 'string'),
    }));
  }
}
