import { sql } from 'drizzle-orm';
import { BadRequestException } from '@nestjs/common';
import type { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';

type DbExecutor = Pick<DatabaseService['db'], 'insert'>;
type BusinessProfileInput = Omit<typeof businessProfiles.$inferInsert,
  'id' | 'organizationId' | 'createdAt' | 'updatedAt'>;

export function normalizeBusinessName(name: string): string {
  if (typeof name !== 'string' || name.trim().length < 2) {
    throw new BadRequestException('Company name must contain at least 2 characters');
  }
  if (name.trim().length > 255) {
    throw new BadRequestException('Company name must contain at most 255 characters');
  }
  return name.trim();
}

/** Join businessProfiles when selecting this; slug identifies legacy/incomplete tenants. */
export const organizationNameSql = sql<string>`coalesce(nullif(trim(${businessProfiles.companyName}), ''), ${organizations.slug})`;

/** All identity writers save Company Name in the business profile only. */
export async function saveBusinessProfile(db: DbExecutor, organizationId: string, data: BusinessProfileInput) {
  const companyName = normalizeBusinessName(data.companyName);
  const [profile] = await db.insert(businessProfiles).values({
    ...data, organizationId, companyName,
  }).onConflictDoUpdate({
    target: businessProfiles.organizationId,
    set: { ...data, companyName, updatedAt: new Date() },
  }).returning();
  return profile;
}
