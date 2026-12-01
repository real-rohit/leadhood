import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  boolean,
  index,
  jsonb,
  vector,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

export const testimonials = pgTable(
  'testimonials',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 255 }).notNull(),
    content: text('content').notNull(),
    approved: boolean('approved').notNull().default(true),
    embedding: vector('embedding', { dimensions: 3072 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('testimonials_org_idx').on(table.organizationId),
    index('testimonials_approved_idx').on(table.approved),
  ],
);

export const caseStudies = pgTable(
  'case_studies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 255 }).notNull(),
    summary: text('summary').notNull(),
    approved: boolean('approved').notNull().default(true),
    embedding: vector('embedding', { dimensions: 3072 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('case_studies_org_idx').on(table.organizationId),
    index('case_studies_approved_idx').on(table.approved),
  ],
);

export const competitorBattlecards = pgTable(
  'competitor_battlecards',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    competitorName: varchar('competitor_name', { length: 255 }).notNull(),
    strengths: jsonb('strengths').$type<string[]>().default([]).notNull(),
    differentiators: jsonb('differentiators')
      .$type<string[]>()
      .default([])
      .notNull(),
    approved: boolean('approved').notNull().default(true),
    embedding: vector('embedding', { dimensions: 3072 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('competitor_battlecards_org_idx').on(table.organizationId),
    index('competitor_battlecards_approved_idx').on(table.approved),
  ],
);
