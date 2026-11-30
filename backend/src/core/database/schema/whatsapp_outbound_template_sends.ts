import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  jsonb,
  index,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { whatsappInstances } from './whatsapp.js';

export const whatsappOutboundTemplateSends = pgTable(
  'whatsapp_outbound_template_sends',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    whatsappInstanceId: uuid('whatsapp_instance_id')
      .notNull()
      .references(() => whatsappInstances.id, { onDelete: 'cascade' }),
    customerPhone: varchar('customer_phone', { length: 50 }).notNull(),
    providerMessageId: varchar('provider_message_id', { length: 255 }).notNull().unique(),
    templateName: varchar('template_name', { length: 255 }).notNull(),
    templateLanguage: varchar('template_language', { length: 16 }),
    sentAt: timestamp('sent_at', { withTimezone: true }).defaultNow().notNull(),
    raw: jsonb('raw').default({}),
  },
  (table) => [
    index('whatsapp_outbound_template_sends_phone_instance_idx').on(
      table.customerPhone,
      table.whatsappInstanceId
    ),
    index('whatsapp_outbound_template_sends_msg_id_idx').on(table.providerMessageId),
  ]
);
