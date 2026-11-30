/**
 * Local testing only: (re)creates the test org that CLAUDE.md → "Local testing" and
 * scripts/dev/local-login.mjs expect — owner "Local Admin", agents "Test Factory One" and
 * "Test Sales One" — when a local DB has lost it. Additive and idempotent: an existing
 * Local Admin org is left alone, and it refuses any non-local DATABASE_URL.
 *
 * Usage (from backend/):
 *   npm run seed:local-test-org
 * Then sign tokens: node --env-file=backend/.env scripts/dev/local-login.mjs (from the repo root).
 * The accounts get random passwords; use local-login.mjs, not a password, to sign in.
 */
import dotenv from 'dotenv';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq } from 'drizzle-orm';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import * as schema from '../core/database/schema/index.js';
import { organizations } from '../core/database/schema/organizations.js';
import { users } from '../core/database/schema/users.js';
import { organizationMemberships } from '../core/database/schema/organization_memberships.js';
import { seedNewOrganization } from '../shared/utils/organization-provisioning.util.js';
import { buildTrialSettings } from '../modules/onboarding/subscription.util.js';
import { buildOrganizationSlug } from '../shared/utils/organization-slug.util.js';

dotenv.config();

const url = process.env.DATABASE_URL || '';
if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
  console.error('DATABASE_URL is not a local database — refusing to seed');
  process.exit(1);
}

const ORG_NAME = 'Local Test Factory';
const ACCOUNTS = [
  {
    name: 'Local Admin',
    email: 'local-admin@aicrm.local',
    role: 'owner' as const,
  },
  {
    name: 'Test Factory One',
    email: 'test-factory-one@aicrm.local',
    role: 'agent' as const,
  },
  {
    name: 'Test Sales One',
    email: 'test-sales-one@aicrm.local',
    role: 'agent' as const,
  },
];

async function main() {
  const client = postgres(url, { max: 1 });
  const db = drizzle(client, { schema });

  try {
    const [existing] = await db
      .select({ orgId: organizationMemberships.organizationId })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(users.name, 'Local Admin'),
          eq(organizationMemberships.role, 'owner'),
        ),
      )
      .limit(1);
    if (existing) {
      console.log(
        `Local Admin already owns org ${existing.orgId} — nothing to do.`,
      );
    } else {
      const orgId = await db.transaction(async (tx) => {
        const [org] = await tx
          .insert(organizations)
          .values({
            slug: buildOrganizationSlug(ORG_NAME),
            settings: {
              ...buildTrialSettings({
                plan: 'business',
                notes: 'Local test org',
              }),
              onboarding: {
                onboardedAt: new Date().toISOString(),
                source: 'super_admin',
              },
            },
          })
          .returning();
        const passwordHash = await bcrypt.hash(
          randomBytes(24).toString('hex'),
          10,
        );
        for (const a of ACCOUNTS) {
          let [user] = await tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.email, a.email))
            .limit(1);
          if (!user) {
            [user] = await tx
              .insert(users)
              .values({
                email: a.email,
                name: a.name,
                passwordHash,
                status: 'active',
              })
              .returning({ id: users.id });
          }
          await tx
            .insert(organizationMemberships)
            .values({ userId: user.id, organizationId: org.id, role: a.role });
        }
        await seedNewOrganization(tx, org.id, ORG_NAME);
        return org.id;
      });
      console.log(
        `Created org ${orgId} (${ORG_NAME}) with ${ACCOUNTS.map((a) => a.name).join(', ')}.`,
      );
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
