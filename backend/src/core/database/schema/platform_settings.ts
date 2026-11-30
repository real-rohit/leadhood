import { pgTable, varchar, jsonb, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Settings that apply to every organization (owned by super admins), e.g.
 * which mobile app builds may open. One row per key.
 */
export const platformSettings = pgTable('platform_settings', {
  key: varchar('key', { length: 64 }).primaryKey(),
  value: jsonb('value').$type<Record<string, unknown>>().notNull().default({}),
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export type PlatformSetting = typeof platformSettings.$inferSelect;
