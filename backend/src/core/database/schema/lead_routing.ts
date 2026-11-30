import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  jsonb,
  boolean,
  integer,
  index,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * When a rule is checked.
 * - lead_created: a new lead from any channel.
 * - escalated: the AI hands the chat to a human.
 * - stage_changed: a person moves the lead to another pipeline stage (manual drag / edit / mobile app).
 * - ad_hot_lead: a Meta ad lead's score became hot for the first time (Meta 360 C7 ad lead score).
 */
export const LEAD_ROUTING_TRIGGERS = ['lead_created', 'escalated', 'stage_changed', 'ad_hot_lead'] as const;
export type LeadRoutingTrigger = (typeof LEAD_ROUTING_TRIGGERS)[number];

/**
 * A lead filter (same params as GET /leads: instanceId, phoneCountryCode, leadType,
 * segmentId, stageId, priority, tag, filters JSON from the AI Smart Filter, …).
 * Empty object = every lead.
 */
export type LeadRoutingFilter = Record<string, string>;

export type LeadRoutingSchedule = {
  /** 0 = Sunday … 6 = Saturday; empty / missing = every day. */
  days?: number[];
  /** 'HH:mm' in the org timezone; both set = only inside this window (may cross midnight). */
  from?: string;
  to?: string;
};

export type LeadRoutingAssign = {
  /** One agent, or a pool split by strategy. */
  userIds: string[];
  strategy: 'round_robin' | 'least_loaded';
};

/**
 * Lead Routing Rules: the first enabled rule (by position) whose trigger, when-filter,
 * unless-filter and schedule match a lead decides its agent.
 */
export const leadRoutingRules = pgTable(
  'lead_routing_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 200 }).notNull(),
    enabled: boolean('enabled').default(true).notNull(),
    /** Lower runs first. */
    position: integer('position').default(0).notNull(),
    triggers: jsonb('triggers').$type<LeadRoutingTrigger[]>().default(['lead_created']).notNull(),
    whenFilter: jsonb('when_filter').$type<LeadRoutingFilter>().default({}).notNull(),
    unlessFilter: jsonb('unless_filter').$type<LeadRoutingFilter>().default({}).notNull(),
    schedule: jsonb('schedule').$type<LeadRoutingSchedule>().default({}).notNull(),
    assign: jsonb('assign').$type<LeadRoutingAssign>().notNull(),
    /** Move the lead even when someone (incl. the WhatsApp number's owner) already owns it. */
    overrideOwner: boolean('override_owner').default(false).notNull(),
    /** Round-robin cursor. */
    lastAssignedUserId: uuid('last_assigned_user_id'),
    hitCount: integer('hit_count').default(0).notNull(),
    lastHitAt: timestamp('last_hit_at', { withTimezone: true }),
    createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('lead_routing_rules_org_idx').on(table.organizationId, table.position)],
);
