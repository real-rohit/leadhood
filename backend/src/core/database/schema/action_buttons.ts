import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  jsonb,
  integer,
  boolean,
  index,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { processTemplates } from './task_engine.js';

// ---------------------------------------------------------------------------
// Owner buttons (docs: plan "Action buttons"). The owner, or their own AI over
// MCP, makes any button, puts it on any screen and says what it does. Every
// label, place, person and value is owner data; nothing here is hard-coded.
// ---------------------------------------------------------------------------

/** Screens a button can sit on. */
export const ACTION_BUTTON_PLACES = [
  'tasks',
  'home',
  'records',
  'task',
  'lead',
  'chat',
  'menu',
] as const;
export type ActionButtonPlaceId = (typeof ACTION_BUTTON_PLACES)[number];

/** One place, optionally narrowed (records / task: one chain, task: one step). */
export interface ActionButtonPlace {
  place: ActionButtonPlaceId;
  chainId?: string | null;
  stepKey?: string | null;
}

/** Who sees the button. null on the row = everyone. */
export type ActionButtonAudience =
  | { mode: 'all' }
  | { mode: 'roles'; roles: ('owner' | 'admin' | 'manager' | 'agent')[] }
  | { mode: 'users'; userIds: string[] }
  | { mode: 'teams'; teamIds: string[] };

/** A value, or a {{token}} text filled when the button is pressed. */
export type ActionValueMap = Record<string, string | number | boolean>;

export type ActionButtonAction =
  | {
      type: 'open_form';
      formId: string;
      prefill?: ActionValueMap;
      /** Also give an "Entries" view of this form. */
      showEntries?: 'none' | 'today' | 'week' | 'all';
      /** all = these people may open and fix every entry of the form. */
      entriesScope?: 'own' | 'all';
      /** false = only the entries view, no new entry. Default true. */
      canStart?: boolean;
    }
  | { type: 'start_chain'; chainId: string; prefill?: ActionValueMap }
  | {
      type: 'quick_entry';
      formId: string;
      answers: ActionValueMap;
    }
  | { type: 'open_page'; page: string; filters?: ActionValueMap }
  | { type: 'open_link'; url: string }
  | {
      type: 'give_task';
      title: string;
      description?: string | null;
      /** Fixed person; null / missing = the presser picks at tap time. */
      assigneeId?: string | null;
      /** Due in this many hours from the press (default 24). */
      dueInHours?: number | null;
      priority?: 'low' | 'medium' | 'high' | 'urgent';
    }
  | {
      type: 'notify';
      text: string;
      userIds?: string[];
      channels?: ('inapp' | 'whatsapp')[];
      /** WhatsApp group (whatsapp_groups.id) to post the text in. */
      whatsappGroupId?: string | null;
    };

export type ActionButtonActionType = ActionButtonAction['type'];

export const actionButtons = pgTable(
  'action_buttons',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    label: varchar('label', { length: 40 }).notNull(),
    /** Icon name from the shared list (ACTION_BUTTON_ICONS); null = by first action. */
    icon: varchar('icon', { length: 32 }),
    /** Theme colour name (blue, green, orange, red, violet, gray); null = default. */
    color: varchar('color', { length: 16 }),
    sortOrder: integer('sort_order').notNull().default(0),
    places: jsonb('places')
      .$type<ActionButtonPlace[]>()
      .default([])
      .notNull(),
    audience: jsonb('audience').$type<ActionButtonAudience | null>(),
    actions: jsonb('actions')
      .$type<ActionButtonAction[]>()
      .default([])
      .notNull(),
    /** "Are you sure?" text before it runs; null = runs on tap (notify always asks). */
    confirmText: varchar('confirm_text', { length: 200 }),
    /** Shown under this chain in the editor; the button hides while the chain is off. */
    chainId: uuid('chain_id').references(() => processTemplates.id, {
      onDelete: 'set null',
    }),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    updatedBy: uuid('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    pressCount: integer('press_count').notNull().default(0),
    lastPressedAt: timestamp('last_pressed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('action_buttons_org_idx').on(t.organizationId)],
);
