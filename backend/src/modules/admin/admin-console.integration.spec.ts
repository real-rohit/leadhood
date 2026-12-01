import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { AdminConsoleService } from './admin-console.service.js';

// Same database as the multi-org suite: every migration applied.
const url = process.env.MULTI_ORG_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('Super Admin Console read models and controls (PostgreSQL)', () => {
  jest.setTimeout(60_000);
  const client = postgres(url || '', { max: 2, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const service = new AdminConsoleService({ db } as unknown as DatabaseService);

  const run = randomUUID().slice(0, 8);
  const org = randomUUID();
  const other = randomUUID();
  const owner1 = randomUUID();
  const owner2 = randomUUID();
  const agent = randomUUID();
  const outsider = randomUUID();
  const admin = randomUUID();

  beforeAll(async () => {
    const trialEnds = new Date(Date.now() + 36 * 3600_000).toISOString();
    await client`INSERT INTO organizations (id, slug, settings, created_at) VALUES
      (${org}, ${'acme-' + run}, ${JSON.stringify({ subscription: { status: 'trial', plan: 'trial', trialEndsAt: trialEnds } })}::jsonb, now() - interval '10 days'),
      (${other}, ${'other-' + run}, '{}'::jsonb, now())`;
    await client`INSERT INTO business_profiles (organization_id, company_name) VALUES
      (${org}, ${'Acme ' + run}), (${other}, ${'Other ' + run})`;
    await client`INSERT INTO users (id, email, password_hash, name, is_super_admin) VALUES
      (${owner1}, ${'o1-' + run + '@t.io'}, 'x', 'Owner One', false),
      (${owner2}, ${'o2-' + run + '@t.io'}, 'x', 'Owner Two', false),
      (${agent}, ${'ag-' + run + '@t.io'}, 'x', 'Agent', false),
      (${outsider}, ${'out-' + run + '@t.io'}, 'x', 'Outsider', false),
      (${admin}, ${'sa-' + run + '@t.io'}, 'x', 'Platform', true)`;
    await client`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES
      (${owner1}, ${org}, 'owner'), (${owner2}, ${org}, 'owner'), (${agent}, ${org}, 'agent'),
      (${agent}, ${other}, 'owner')`;
    await client`INSERT INTO leads (organization_id, name, phone) VALUES (${org}, 'L', ${'+9188' + run})`;
    await client`INSERT INTO whatsapp_instances (organization_id, name, provider_instance_id, status) VALUES
      (${org}, 'Sales', ${'pi-' + run}, 'DISCONNECTED')`;
    await client`INSERT INTO refresh_tokens (user_id, token, expires_at) VALUES
      (${agent}, ${'tok-' + run}, now() + interval '7 days')`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN ${client([org, other])}`;
    await client`DELETE FROM users WHERE id IN ${client([owner1, owner2, agent, outsider, admin])}`;
    await client.end();
  });

  it('builds the overview with a full 30-day chart and attention items', async () => {
    const res = await service.overview();
    expect(res.signups).toHaveLength(30);
    expect(res.organizations.total).toBeGreaterThanOrEqual(2);
    const mine = res.attention.filter((a) => a.organizationId === org);
    expect(mine.map((a) => a.kind).sort()).toEqual(
      ['inactive', 'trial_expiring', 'whatsapp_disconnected'].sort(),
    );
  });

  it('lists one row per org with every owner and its metrics', async () => {
    const { organizations } = await service.listOrganizations();
    const rows = organizations.filter((o) => o.id === org);
    expect(rows).toHaveLength(1);
    expect(rows[0].owners.map((o) => o.name).sort()).toEqual([
      'Owner One',
      'Owner Two',
    ]);
    expect(rows[0]).toMatchObject({
      membersCount: 3,
      leadsTotal: 1,
      leads7d: 1,
      whatsapp: { total: 1, connected: 0 },
    });
  });

  it('shows org detail with members, roles and other orgs', async () => {
    const detail = await service.organizationDetail(org);
    expect(detail.name).toBe(`Acme ${run}`);
    expect(detail.members[0].role).toBe('owner');
    const ag = detail.members.find((m) => m.id === agent)!;
    expect(ag.otherOrganizations).toBe(1);
    expect(ag.lastLoginAt).not.toBeNull();
    expect(detail.whatsappInstances[0].status).toBe('DISCONNECTED');
  });

  it('searches people with their orgs and roles', async () => {
    const res = await service.listUsers({ q: `ag-${run}` });
    expect(res.total).toBe(1);
    expect(res.users[0].organizations.map((o) => o.role).sort()).toEqual([
      'agent',
      'owner',
    ]);
  });

  it('suspends a login (sessions revoked) but never a superadmin', async () => {
    await service.setUserStatus(agent, 'suspended');
    const [tok] =
      await client`SELECT revoked_at FROM refresh_tokens WHERE user_id = ${agent}`;
    expect(tok.revoked_at).not.toBeNull();
    await service.setUserStatus(agent, 'active');
    await expect(service.setUserStatus(admin, 'suspended')).rejects.toThrow(
      'superadmin',
    );
  });

  it('adds an existing login with a role, changes it and removes it', async () => {
    await service.addMember(org, `out-${run}@t.io`, 'admin');
    await service.changeRole(org, outsider, 'manager');
    let detail = await service.organizationDetail(org);
    expect(detail.members.find((m) => m.id === outsider)?.role).toBe('manager');
    await service.removeMember(org, outsider);
    detail = await service.organizationDetail(org);
    expect(detail.members.some((m) => m.id === outsider)).toBe(false);
    await expect(
      service.addMember(org, `nobody-${run}@t.io`, 'agent'),
    ).rejects.toThrow('No login');
  });

  it('keeps the last owner', async () => {
    await expect(service.removeMember(other, agent)).rejects.toThrow(
      'only owner',
    );
    await expect(service.changeRole(other, agent, 'admin')).rejects.toThrow(
      'only owner',
    );
    // With two owners one may step down.
    await expect(
      service.changeRole(org, owner2, 'admin'),
    ).resolves.toMatchObject({
      role: 'admin',
    });
  });
});
