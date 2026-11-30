import {
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * A reusable member setup (visible sections, upload access, what the mobile
 * app does). Members follow it through organization_memberships.settings
 * .configTemplate; editing the template updates them, except keys changed by
 * hand on one member. See organizations/member-config.service.ts.
 */
export const memberConfigTemplates = pgTable(
  'member_config_templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description'),
    config: jsonb('config').$type<Record<string, unknown>>().default({}).notNull(),
    createdById: uuid('created_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [index('member_config_templates_org_idx').on(table.organizationId)],
);
