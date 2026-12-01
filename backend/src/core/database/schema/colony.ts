import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { customers } from './customers.js';

/**
 * Colony (housing society) workspaces — workspaceType "colony", module "colony".
 * Flats, the people linked to them (residents, committee, staff, vendors), bill heads and
 * who handles each complaint category. People are contacts with roles, never app users:
 * their phone number is their identity on the colony WhatsApp number.
 */

/** One flat / unit. `code` is the normalized label ("A-204", or "204" without a tower), unique per org. */
export const colonyUnits = pgTable(
  'colony_units',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 60 }).notNull(),
    tower: varchar('tower', { length: 60 }),
    flatNo: varchar('flat_no', { length: 30 }).notNull(),
    unitType: varchar('unit_type', { length: 40 }),
    areaSqft: numeric('area_sqft', { precision: 10, scale: 2 }),
    /** Dues brought in at onboarding (what the flat owed before Leadhood). */
    openingDue: numeric('opening_due', { precision: 12, scale: 2 })
      .notNull()
      .default('0'),
    notes: text('notes'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('colony_units_org_code_uidx').on(t.organizationId, t.code),
  ],
);

export const COLONY_ROLES = [
  'resident_owner',
  'resident_tenant',
  'secretary',
  'president',
  'treasurer',
  'collector',
  'staff',
  'vendor',
] as const;
export type ColonyRole = (typeof COLONY_ROLES)[number];

/**
 * A person in the colony. One row per phone + flat (a person with two flats has two rows;
 * committee, staff and vendors usually have no flat). `phone` is normalized digits
 * (normalizePhoneNumber: Indian numbers without 91 / 0).
 */
export const colonyContacts = pgTable(
  'colony_contacts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),
    unitId: uuid('unit_id').references(() => colonyUnits.id, {
      onDelete: 'set null',
    }),
    name: varchar('name', { length: 255 }).notNull(),
    phone: varchar('phone', { length: 30 }).notNull(),
    roles: jsonb('roles')
      .$type<ColonyRole[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Vendor / staff trade: plumber, electrician, lift, carpenter, housekeeping… */
    trade: varchar('trade', { length: 60 }),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('colony_contacts_org_phone_unit_uidx').on(
      t.organizationId,
      t.phone,
      sql`COALESCE(${t.unitId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
    ),
    index('colony_contacts_org_unit_idx').on(t.organizationId, t.unitId),
  ],
);

/** What a flat is billed every cycle. rule: fixed (amount), per_sqft (amount × area), per_type (typeAmounts[unitType]). */
export const colonyBillHeads = pgTable(
  'colony_bill_heads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    rule: varchar('rule', { length: 20 }).notNull().default('fixed'),
    amount: numeric('amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0'),
    typeAmounts: jsonb('type_amounts')
      .$type<Record<string, number>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    sortOrder: integer('sort_order').notNull().default(0),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index('colony_bill_heads_org_idx').on(t.organizationId)],
);

/** Who gets each complaint category: primary, backup, and how long they have to reply. */
export const colonyComplaintHandlers = pgTable(
  'colony_complaint_handlers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    category: varchar('category', { length: 60 }).notNull(),
    primaryContactId: uuid('primary_contact_id').references(
      () => colonyContacts.id,
      { onDelete: 'set null' },
    ),
    backupContactId: uuid('backup_contact_id').references(
      () => colonyContacts.id,
      { onDelete: 'set null' },
    ),
    responseMinutes: integer('response_minutes').notNull().default(120),
    urgentResponseMinutes: integer('urgent_response_minutes')
      .notNull()
      .default(30),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('colony_complaint_handlers_org_cat_uidx').on(
      t.organizationId,
      t.category,
    ),
  ],
);
