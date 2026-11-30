import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  pgEnum,
  jsonb,
  boolean,
} from 'drizzle-orm/pg-core';

export const userStatusEnum = pgEnum('user_status', ['active', 'suspended']);

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  isSuperAdmin: boolean('is_super_admin').default(false).notNull(),
  /** The platform owner (CTO): above super admins; can remove super admins and opens the Bot Command Center. */
  isPlatformOwner: boolean('is_platform_owner').default(false).notNull(),
  status: userStatusEnum('status').notNull().default('active'),
  profile: jsonb('profile').$type<Record<string, any>>().default({}).notNull(),
  /**
   * Upload this user's phone call logs and recordings to the CRM. Null =
   * role default (off for the owner, on otherwise); agents are always on.
   * See shared/policies/call-sync.policy.ts.
   */
  callSyncEnabled: boolean('call_sync_enabled'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});
