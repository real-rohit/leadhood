import { index, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

/**
 * "Contact Leadhood" from a workspace whose trial or plan ended: one row per request, handled by
 * the Leadhood team on the Tenants page (extend the trial, make a custom plan, close it).
 */
export const tenantRequests = pgTable(
  'tenant_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id'),
    kind: varchar('kind', { length: 32 }).notNull().default('contact'),
    message: text('message').notNull().default(''),
    /** open | done */
    status: varchar('status', { length: 16 }).notNull().default('open'),
    note: text('note'),
    /** The lead made in the Leadhood workspace for this request, when one was made. */
    leadId: uuid('lead_id'),
    handledBy: uuid('handled_by'),
    handledAt: timestamp('handled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('tenant_requests_status_created_idx').on(t.status, t.createdAt)],
);

export type TenantRequest = typeof tenantRequests.$inferSelect;
