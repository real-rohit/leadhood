import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * Platform templates (Super Admin → Platform Control): one generic mechanism for every configurable
 * area. A template belongs to an area (`ai_employee`, `followup_rule`, `document_settings`, …, see
 * modules/platform-control/template-areas.ts); its content lives in versions; pushes to tenants are
 * assignments. Applying goes through the area's own MCP tools, so every rule of that area holds.
 */
export const platformTemplates = pgTable(
  'platform_templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    area: varchar('area', { length: 64 }).notNull(),
    name: varchar('name', { length: 160 }).notNull(),
    description: text('description'),
    /** The version new pushes and linked updates use. Roll back = point it at an older version. */
    currentVersion: integer('current_version').notNull().default(1),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('platform_templates_area_idx').on(t.area)],
);

export const platformTemplateVersions = pgTable(
  'platform_template_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    templateId: uuid('template_id')
      .notNull()
      .references(() => platformTemplates.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    /** The area's fields (the arguments its create / update MCP tool takes). */
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('platform_template_versions_tpl_ver_uq').on(t.templateId, t.version)],
);

/**
 * One template given to one tenant. `copy` = applied once, the tenant owns it; `linked` = follows
 * template updates, while fields the tenant changed (`overrides`) are kept.
 */
export const platformTemplateAssignments = pgTable(
  'platform_template_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    templateId: uuid('template_id')
      .notNull()
      .references(() => platformTemplates.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    mode: varchar('mode', { length: 12 }).notNull().default('copy'),
    /** Version last applied in this org. */
    version: integer('version').notNull(),
    /** The record it made in the org (e.g. the AI employee id); null for settings areas. */
    targetId: varchar('target_id', { length: 120 }),
    /** What was written last time (compared with the org's current values to find overrides). */
    appliedPayload: jsonb('applied_payload').$type<Record<string, unknown>>().notNull().default({}),
    /** Field names the tenant changed after the last apply (kept on linked updates). */
    overrides: jsonb('overrides').$type<string[]>().notNull().default([]),
    /** active | detached | failed */
    status: varchar('status', { length: 16 }).notNull().default('active'),
    error: text('error'),
    appliedBy: uuid('applied_by').references(() => users.id, { onDelete: 'set null' }),
    lastAppliedAt: timestamp('last_applied_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('platform_template_assignments_tpl_org_uq').on(t.templateId, t.organizationId),
    index('platform_template_assignments_org_idx').on(t.organizationId),
  ],
);

/**
 * What Leadhood (Super Admin) did inside an organization: web changes made through "Open as this
 * org", MCP calls made through Super Admin reach, template pushes. The org's owner and admins see it.
 */
export const platformAccessLog = pgTable(
  'platform_access_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** web | mcp | template */
    channel: varchar('channel', { length: 16 }).notNull(),
    /** HTTP method + route, the MCP tool name, or template.push / template.update. */
    action: varchar('action', { length: 200 }).notNull(),
    summary: text('summary'),
    success: integer('success').notNull().default(1),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('platform_access_log_org_created_idx').on(t.organizationId, t.createdAt)],
);
