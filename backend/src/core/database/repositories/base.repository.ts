import { DatabaseService } from '../database.service.js';
import { eq, and, isNull, SQL } from 'drizzle-orm';
import { PgTable, PgColumn } from 'drizzle-orm/pg-core';

export abstract class BaseRepository<
  TTable extends PgTable<any> & {
    id: PgColumn<any>;
    deletedAt?: PgColumn<any>;
    organizationId?: PgColumn<any>;
  },
  TInsert = TTable['$inferInsert'],
  TSelect = TTable['$inferSelect'],
> {
  constructor(
    protected readonly dbService: DatabaseService,
    protected readonly table: TTable,
  ) {}

  protected get db() {
    return this.dbService.db;
  }

  /**
   * Helper to build default query filters for organization scope and soft delete.
   */
  protected getBaseFilters(orgId?: string, includeDeleted = false): SQL[] {
    const filters: SQL[] = [];

    // Filter by organization if organizationId exists on the table and orgId is provided
    const orgIdCol = this.table.organizationId;
    if (orgIdCol && orgId) {
      filters.push(eq(orgIdCol, orgId));
    }

    // Filter out soft-deleted records by default
    const deletedAtCol = this.table.deletedAt;
    if (deletedAtCol && !includeDeleted) {
      filters.push(isNull(deletedAtCol));
    }

    return filters;
  }

  /**
   * Find a record by its unique ID, optionally matching the tenant organization.
   */
  async findById(
    id: string,
    orgId?: string,
    options?: { includeDeleted?: boolean },
  ): Promise<TSelect | null> {
    const filters = this.getBaseFilters(orgId, options?.includeDeleted);
    filters.push(eq(this.table.id, id));

    const results = await this.db
      .select()
      .from(this.table as any)
      .where(and(...filters))
      .limit(1);

    return results[0] || null;
  }

  /**
   * Find multiple records with custom where filters, limit, offset, and ordering,
   * scoped to the tenant organization.
   */
  async findMany(
    orgId?: string,
    options?: {
      where?: SQL;
      limit?: number;
      offset?: number;
      orderBy?: SQL | SQL[];
      includeDeleted?: boolean;
    },
  ): Promise<TSelect[]> {
    const filters = this.getBaseFilters(orgId, options?.includeDeleted);
    if (options?.where) {
      filters.push(options.where);
    }

    let query = this.db
      .select()
      .from(this.table as any)
      .where(and(...filters))
      .$dynamic();

    if (options?.limit !== undefined) {
      query = query.limit(options.limit);
    }
    if (options?.offset !== undefined) {
      query = query.offset(options.offset);
    }
    if (options?.orderBy !== undefined) {
      const order = Array.isArray(options.orderBy)
        ? options.orderBy
        : [options.orderBy];
      query = query.orderBy(...order);
    }

    const results = await query;
    return results;
  }

  /**
   * Insert a new record into the database.
   */
  async insert(data: TInsert): Promise<TSelect> {
    const results = await this.db
      .insert(this.table as any)
      .values(data as Record<string, unknown>)
      .returning();

    return results[0] as TSelect;
  }

  /**
   * Update an existing record, optionally verifying it belongs to the tenant.
   */
  async update(
    id: string,
    data: Partial<TInsert>,
    orgId?: string,
  ): Promise<TSelect | null> {
    const filters = this.getBaseFilters(orgId, true);
    filters.push(eq(this.table.id, id));

    const updateData: Record<string, unknown> = {
      ...data,
      updatedAt: new Date(),
    };

    const results = await this.db
      .update(this.table as any)
      .set(updateData)
      .where(and(...filters))
      .returning();

    return results[0] || null;
  }

  /**
   * Soft delete a record by setting its `deleted_at` timestamp.
   */
  async softDelete(id: string, orgId?: string): Promise<boolean> {
    if (!this.table.deletedAt) {
      throw new Error(
        `Table ${this.table.constructor.name} does not support soft delete`,
      );
    }

    const filters = this.getBaseFilters(orgId, false);
    filters.push(eq(this.table.id, id));

    const updateData: Record<string, unknown> = {
      deletedAt: new Date(),
      updatedAt: new Date(),
    };

    const results = await this.db
      .update(this.table as any)
      .set(updateData)
      .where(and(...filters))
      .returning();

    return results.length > 0;
  }

  /**
   * Permanently delete a record from the database.
   */
  async hardDelete(id: string, orgId?: string): Promise<boolean> {
    const filters = this.getBaseFilters(orgId, true);
    filters.push(eq(this.table.id, id));

    const results = await this.db
      .delete(this.table as any)
      .where(and(...filters))
      .returning();

    return results.length > 0;
  }
}
