import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import * as schema from '../../core/database/schema/index.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { organizationNameSql, saveBusinessProfile } from '../../shared/utils/business-profile.util.js';

// Explicit test DB only. All fixtures live in a disposable schema.
const url = process.env.BUSINESS_NAME_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('single Company Name storage and migration', () => {
  const schemaName = `business_name_test_${randomUUID().replaceAll('-', '')}`;
  const client = postgres(url || '', { max: 1, connection: { search_path: schemaName } });
  const db = drizzle(client, { schema });
  const canonicalId = randomUUID();
  const legacyId = randomUUID();
  const settingsId = randomUUID();
  const emptyId = randomUUID();

  beforeAll(async () => {
    await client.unsafe(`CREATE SCHEMA "${schemaName}"`);
    await client.unsafe(`
      CREATE TABLE organizations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name varchar(255) NOT NULL,
        slug varchar(255) UNIQUE NOT NULL, settings jsonb NOT NULL DEFAULT '{}',
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
        deleted_at timestamptz
      );
      CREATE TABLE business_profiles (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid UNIQUE NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        company_name varchar(255) NOT NULL, industry varchar(255), description text,
        target_audience text, tone_of_voice varchar(100), agent_identity_name varchar(100),
        agent_persona text, advanced_prompt text,
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    await client`INSERT INTO organizations (id, name, slug, settings) VALUES
      (${canonicalId}, 'Shreeram Stone', 'stone-expert', '{"businessProfile":{"companyName":"Stale name","logoUrl":"logo.png"},"timezone":"Asia/Kolkata"}'::jsonb),
      (${legacyId}, 'Legacy company', 'legacy-company', '{}'::jsonb),
      (${settingsId}, 'Old setup name', 'settings-company', '{"businessProfile":{"companyName":"Current settings name","address":"Kishangarh"}}'::jsonb),
      (${emptyId}, '', 'unnamed-company', '{}'::jsonb)`;
    await client`INSERT INTO business_profiles (organization_id, company_name, description) VALUES
      (${canonicalId}, 'Stone eXpert', 'Stone supplier'), (${settingsId}, '   ', 'Keep this description')`;
    const migration = readFileSync(resolve(__dirname, '../../core/database/migrations/0152_canonical_business_name.sql'), 'utf8');
    await client.begin(tx => tx.unsafe(migration));
  });

  afterAll(async () => {
    await client.unsafe(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
    await client.end();
  });

  it('keeps Stone eXpert over stale organization and settings names', async () => {
    const profile = await db.query.businessProfiles.findFirst({ where: eq(businessProfiles.organizationId, canonicalId) });
    expect(profile?.companyName).toBe('Stone eXpert');
    expect(profile?.description).toBe('Stone supplier');
  });

  it('backfills absent or blank profiles before removing legacy storage', async () => {
    const profiles = await db.select().from(businessProfiles);
    expect(profiles.find(p => p.organizationId === legacyId)?.companyName).toBe('Legacy company');
    expect(profiles.find(p => p.organizationId === settingsId)?.companyName).toBe('Current settings name');
    expect(profiles.find(p => p.organizationId === settingsId)?.description).toBe('Keep this description');
    expect(profiles.find(p => p.organizationId === emptyId)?.companyName).toBe('unnamed-company');
  });

  it('drops duplicate names while preserving unrelated branding and settings', async () => {
    const columns = await client`SELECT column_name FROM information_schema.columns
      WHERE table_schema = ${schemaName} AND table_name = 'organizations'`;
    expect(columns.some(c => c.column_name === 'name')).toBe(false);
    const org = await db.query.organizations.findFirst({ where: eq(organizations.id, canonicalId) });
    expect(org?.settings.businessProfile).toEqual({ logoUrl: 'logo.png' });
    expect(org?.settings.timezone).toBe('Asia/Kolkata');
  });

  it('creates and renames a company through the same profile read by the console', async () => {
    const org = await db.transaction(async tx => {
      const [created] = await tx.insert(organizations).values({ slug: 'new-company' }).returning();
      await saveBusinessProfile(tx, created.id, { companyName: 'Initial Company', description: 'Keep identity' });
      return created;
    });
    await saveBusinessProfile(db, org.id, { companyName: ' Shared Company Name ' });
    const [consoleRow] = await db.select({ name: organizationNameSql }).from(organizations)
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, organizations.id))
      .where(eq(organizations.id, org.id));
    expect(consoleRow.name).toBe('Shared Company Name');
    const profile = await db.query.businessProfiles.findFirst({ where: eq(businessProfiles.organizationId, org.id) });
    expect(profile?.companyName).toBe(consoleRow.name);
    expect(profile?.description).toBe('Keep identity');
    const storedOrg = await db.query.organizations.findFirst({ where: eq(organizations.id, org.id) });
    expect(storedOrg?.settings.businessProfile?.companyName).toBeUndefined();
  });

  it('rolls back organization creation if its profile cannot be created', async () => {
    await expect(db.transaction(async tx => {
      const [org] = await tx.insert(organizations).values({ slug: 'invalid-company' }).returning();
      await saveBusinessProfile(tx, org.id, { companyName: ' ' });
    })).rejects.toThrow('Company name');
    const org = await db.query.organizations.findFirst({ where: eq(organizations.slug, 'invalid-company') });
    expect(org).toBeUndefined();
  });
});
