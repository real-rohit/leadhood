import { pgTable, uuid, varchar, text, timestamp, integer, numeric, index } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

/** AI credit top-up packs bought through Razorpay (migration 0316). Used after the plan's monthly credits. */
export const aiCreditTopups = pgTable(
  'ai_credit_topups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    packId: varchar('pack_id', { length: 32 }).notNull(),
    credits: numeric('credits', { precision: 14, scale: 4 }).notNull(),
    creditsLeft: numeric('credits_left', { precision: 14, scale: 4 }).notNull(),
    /** Pack price in the main unit of `currency`: rupees before GST, or US dollars. */
    priceInr: integer('price_inr').notNull(),
    /** Amount charged in the smallest unit of `currency` (paise with GST, or US cents). */
    amountPaise: integer('amount_paise').notNull(),
    /** INR | USD (migration 0448). */
    currency: varchar('currency', { length: 3 }).notNull().default('INR'),
    /** pending | paid | cancelled */
    status: varchar('status', { length: 12 }).notNull().default('pending'),
    razorpayLinkId: varchar('razorpay_link_id', { length: 64 }),
    razorpayPaymentId: varchar('razorpay_payment_id', { length: 64 }),
    shortUrl: text('short_url'),
    createdBy: uuid('created_by'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('ai_credit_topups_org_idx').on(t.organizationId, t.status, t.expiresAt)],
);

/** Credits a super admin added (+) or removed (−) for one org and period, with the reason. */
export const aiCreditAdjustments = pgTable(
  'ai_credit_adjustments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    period: varchar('period', { length: 10 }).notNull(),
    credits: numeric('credits', { precision: 14, scale: 4 }).notNull(),
    reason: text('reason').notNull(),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('ai_credit_adjustments_org_period_idx').on(t.organizationId, t.period)],
);
