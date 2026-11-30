import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  jsonb,
  boolean,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { whatsappInstances } from './whatsapp.js';

/** One button as stored locally (mirrors DoubleTick's create/list shape). */
export type WhatsappTemplateButton = {
  type: string;
  text?: string;
  url?: string;
  phoneNumber?: string;
  /** COPY_CODE: the offer code. URL with a {{1}} ending: the sample ending. */
  example?: string;
};

/**
 * Where each body variable gets its value when the CRM sends the template.
 * Key = variable name in the body ({{customer_name}} → "customer_name").
 * Value = a source key from WHATSAPP_TEMPLATE_VARIABLE_SOURCES, or "static:<text>".
 */
export type WhatsappTemplateVariableMap = Record<string, string>;

/**
 * Local copy of an official WhatsApp (DoubleTick) message template, plus CRM-only fields:
 * follow-up purpose, variable mapping and whether follow-ups may send it automatically.
 * Status comes from DoubleTick (sync + TEMPLATE_STATUS_UPDATE webhook).
 */
export const whatsappTemplates = pgTable(
  'whatsapp_templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    whatsappInstanceId: uuid('whatsapp_instance_id')
      .notNull()
      .references(() => whatsappInstances.id, { onDelete: 'cascade' }),
    /** DoubleTick numeric template id (needed for edit). */
    providerTemplateId: varchar('provider_template_id', { length: 64 }),
    name: varchar('name', { length: 512 }).notNull(),
    language: varchar('language', { length: 16 }).notNull(),
    category: varchar('category', { length: 32 }).notNull(),
    status: varchar('status', { length: 32 }).notNull().default('PENDING'),
    rejectedReason: text('rejected_reason'),
    headerFormat: varchar('header_format', { length: 16 }),
    headerText: text('header_text'),
    /** Media header: sample/default media link sent with every template send. */
    headerMediaUrl: text('header_media_url'),
    bodyText: text('body_text').notNull().default(''),
    /** Variable names in body order — the order DoubleTick expects placeholders in. */
    bodyVariables: jsonb('body_variables').$type<string[]>().default([]).notNull(),
    footerText: text('footer_text'),
    buttons: jsonb('buttons').$type<WhatsappTemplateButton[]>().default([]).notNull(),
    /** CRM: which follow-up situation this template is for (see WHATSAPP_TEMPLATE_PURPOSES). */
    purpose: varchar('purpose', { length: 40 }),
    variableMap: jsonb('variable_map').$type<WhatsappTemplateVariableMap>().default({}).notNull(),
    /** CRM: may follow-ups send this automatically once the 24h window is closed. */
    autoFollowup: boolean('auto_followup').default(false).notNull(),
    /** True when created from the CRM (vs. found by sync). */
    createdInCrm: boolean('created_in_crm').default(false).notNull(),
    createdByUserId: uuid('created_by_user_id'),
    /** Meta's quality score for the template: GREEN / YELLOW / RED / UNKNOWN (Cloud API numbers). */
    qualityScore: varchar('quality_score', { length: 16 }),
    /** Cloud API: how body variables are sent, NAMED ({{customer_name}}) or POSITIONAL ({{1}}). */
    parameterFormat: varchar('parameter_format', { length: 16 }),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('whatsapp_templates_instance_name_lang_uq').on(
      table.whatsappInstanceId,
      table.name,
      table.language,
    ),
    index('whatsapp_templates_org_purpose_idx').on(table.organizationId, table.purpose),
  ],
);
