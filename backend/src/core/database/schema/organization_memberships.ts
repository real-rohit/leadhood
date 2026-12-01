import {
  pgTable,
  uuid,
  timestamp,
  pgEnum,
  jsonb,
  uniqueIndex,
  index,
  boolean,
  text,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

export const membershipRoleEnum = pgEnum('membership_role', [
  'owner',
  'admin',
  'manager',
  'agent',
]);

export const organizationMemberships = pgTable(
  'organization_memberships',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    role: membershipRoleEnum('role').notNull().default('agent'),
    permissions: jsonb('permissions').$type<string[]>().default([]).notNull(),
    isDefaultEscalationAgent: boolean('is_default_escalation_agent')
      .notNull()
      .default(false),
    /** Market-sourcing pool — receives human-requested sourcing tasks only. */
    isSourcingAgent: boolean('is_sourcing_agent').notNull().default(false),
    /**
     * Owner override: this agent's phone is never held at the device-health
     * gate (e.g. an older phone that cannot meet every check).
     */
    skipDeviceHealthGate: boolean('skip_device_health_gate').notNull().default(false),
    /**
     * Optional sidebar whitelist. null = unrestricted (role-based nav).
     * A non-empty list hides every other section; role still controls data.
     */
    allowedNavSections: jsonb('allowed_nav_sections').$type<string[] | null>(),
    /**
     * Hierarchy parent in this org:
     * - agent reports to one manager
     * - manager reports to one admin
     * - admin/owner have no parent
     */
    reportsToUserId: uuid('reports_to_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /**
     * Owner-controlled: when true, this admin also sees unassigned leads.
     * Ignored for every other role.
     */
    canSeeUnassigned: boolean('can_see_unassigned').notNull().default(false),
    /**
     * Blocked by the owner/admin: no login, API or live updates in this org and
     * no new leads, while their data stays put until someone decides who gets
     * it. null = active. See organizations.service blockMember.
     */
    blockedAt: timestamp('blocked_at', { withTimezone: true }),
    blockedById: uuid('blocked_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    blockReason: text('block_reason'),
    /** Last time the user switched into this org; a fresh login lands on the latest. */
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }),
    /**
     * Per-org preferences of this person (shared/utils/membership-settings.util.ts):
     * callSyncEnabled, onboarding, taskEngineLanguage, quickReplies, preferredLabels.
     */
    settings: jsonb('settings')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('org_membership_user_org_idx').on(
      table.userId,
      table.organizationId,
    ),
    index('org_membership_reports_to_idx').on(table.reportsToUserId),
    index('org_membership_user_last_active_idx').on(
      table.userId,
      table.lastActiveAt,
    ),
  ],
);
