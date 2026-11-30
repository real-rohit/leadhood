import { jsonb, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import type { SiteDomainState } from './sites.js';

/**
 * White-label Leadhood: the business opens Leadhood on its own domain (app.company.com), Slack-style.
 * One app domain per organization. The owner adds a CNAME (or an A record) to Leadhood plus a TXT
 * record with the org's token; Leadhood checks it, lists it for Traefik (Let's Encrypt
 * certificate), checks that HTTPS serves the app, then marks it live. On that host the login
 * page and app shell show the org's branding and only that org's members can log in.
 */
export interface AppDomainBrand {
  /** Name shown on the login page and in the browser tab (default: the company name). */
  name?: string;
  /** Main colour, #rrggbb (buttons, links). */
  primaryColor?: string;
  /** https:// logo (default: the organization's logo). */
  logoUrl?: string;
  /** https:// favicon (default: the logo). */
  faviconUrl?: string;
}

/** Same steps as a website's own domain (waiting_dns → certificate → live); `mode` is unused. */
export type AppDomainState = Omit<SiteDomainState, 'mode'>;

export const orgAppDomains = pgTable('org_app_domains', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .unique()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  domain: varchar('domain', { length: 253 }).notNull().unique(),
  state: jsonb('state').$type<AppDomainState>().notNull().default({}),
  brand: jsonb('brand').$type<AppDomainBrand>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});
