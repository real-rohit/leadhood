import { index, pgTable, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * HeyGen avatars (digital twins) made from Leadhood, and the organization each belongs to. A HeyGen
 * account can be shared by many orgs (platform-shared connection); this table decides which org
 * sees which avatar. A group id covers every look of a twin; a look id names one look.
 */
export const heygenOrgAvatars = pgTable(
  'heygen_org_avatars',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    groupId: varchar('group_id', { length: 120 }),
    lookId: varchar('look_id', { length: 120 }),
    name: varchar('name', { length: 120 }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('heygen_org_avatars_org_idx').on(t.organizationId),
    uniqueIndex('heygen_org_avatars_group_uniq').on(t.groupId).where(sql`${t.groupId} IS NOT NULL`),
    uniqueIndex('heygen_org_avatars_look_uniq').on(t.lookId).where(sql`${t.lookId} IS NOT NULL`),
  ],
);
