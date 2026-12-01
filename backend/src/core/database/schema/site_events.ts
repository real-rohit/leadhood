import { index, integer, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

/**
 * First-party analytics of the public website (ventaiq.ai): anonymous visitor / visit ids from the
 * browser (no cookies, no personal data), page views, sections seen and for how long, key clicks,
 * scroll depth, demo form sends and sign-ups. Read only by the Leadhood workspace (Website analytics page).
 */
export const siteEvents = pgTable(
  'site_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** Random id kept in the browser's localStorage. */
    visitorId: varchar('visitor_id', { length: 40 }).notNull(),
    /** Random id per visit (sessionStorage; a new one after 30 minutes idle). */
    sessionId: varchar('session_id', { length: 40 }).notNull(),
    /** pageview | section | click | scroll | demo_submit | register */
    type: varchar('type', { length: 20 }).notNull(),
    /** Section id, click name (signup, book_demo, whatsapp, skills_job, …) */
    name: varchar('name', { length: 60 }),
    /** Extra detail: plan id, job id, role key, FAQ key. */
    detail: varchar('detail', { length: 80 }),
    /** The section a click happened in. */
    section: varchar('section', { length: 40 }),
    /** Milliseconds (section) or percent (scroll). */
    value: integer('value'),
    path: varchar('path', { length: 200 }),
    referrerDomain: varchar('referrer_domain', { length: 120 }),
    utmSource: varchar('utm_source', { length: 100 }),
    utmMedium: varchar('utm_medium', { length: 100 }),
    utmCampaign: varchar('utm_campaign', { length: 100 }),
    /** phone | tablet | desktop */
    device: varchar('device', { length: 10 }),
    lang: varchar('lang', { length: 10 }),
    /** demo_submit: the lead made in the Leadhood workspace. */
    leadId: uuid('lead_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('site_events_created_idx').on(t.createdAt),
    index('site_events_visitor_idx').on(t.visitorId, t.createdAt),
    index('site_events_type_created_idx').on(t.type, t.createdAt),
  ],
);

export type SiteEvent = typeof siteEvents.$inferSelect;
