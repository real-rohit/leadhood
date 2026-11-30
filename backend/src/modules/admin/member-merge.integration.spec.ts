import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { MemberMergeService } from './member-merge.service.js';

// Same database as the multi-org suite: every migration applied.
const url = process.env.MULTI_ORG_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('merge a duplicate login inside one org (PostgreSQL)', () => {
  jest.setTimeout(60_000);
  const client = postgres(url || '', { max: 2, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const service = new MemberMergeService({ db } as unknown as DatabaseService);

  const run = randomUUID().slice(0, 8);
  const stone = randomUUID();
  const ventaiq = randomUUID();
  const keep = randomUUID(); // Ankit's Stone Expert login
  const old = randomUUID(); // Ankit's separate Leadhood login
  const boss = randomUUID();
  const keepEmail = `ankit-stone-${run}@t.io`;
  const oldEmail = `ankit-ventaiq-${run}@t.io`;
  const leadId = randomUUID();

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${stone}, ${'stone-' + run}, '{}'::jsonb),
      (${ventaiq}, ${'ventaiq-' + run}, ${JSON.stringify({ escalationAgentIds: [old] })}::jsonb)`;
    await client`INSERT INTO users (id, email, password_hash, name) VALUES
      (${keep}, ${keepEmail}, 'x', 'Ankit'), (${old}, ${oldEmail}, 'x', 'Ankit (Leadhood)'),
      (${boss}, ${'boss-' + run + '@t.io'}, 'x', 'Boss')`;
    await client`INSERT INTO organization_memberships (user_id, organization_id, role, reports_to_user_id) VALUES
      (${keep}, ${stone}, 'owner', NULL),
      (${old}, ${ventaiq}, 'owner', NULL),
      (${boss}, ${ventaiq}, 'manager', ${old})`;
    await client`INSERT INTO leads (id, organization_id, name, phone, assigned_user_id)
      VALUES (${leadId}, ${ventaiq}, 'Big buyer', ${'+9199' + run}, ${old})`;
    await client`INSERT INTO lead_notes (organization_id, lead_id, created_by_id, content)
      VALUES (${ventaiq}, ${leadId}, ${old}, 'called')`;
    await client`INSERT INTO agent_work_targets (organization_id, user_id, metric, period_type, period_start, target_value) VALUES
      (${ventaiq}, ${old}, 'calls', 'day', '2026-10-19', 30)`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN ${client([stone, ventaiq])}`;
    await client`DELETE FROM users WHERE id IN ${client([keep, old, boss])}`;
    await client.end();
  });

  it('lists org members and finds logins in other orgs for the dialog', async () => {
    const members = await service.listMembers(ventaiq);
    expect(members.map((m) => m.email).sort()).toEqual(
      [oldEmail, `boss-${run}@t.io`].sort(),
    );
    const found = await service.searchUsers(`ankit-stone-${run}`);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      id: keep,
      organizations: [`stone-${run}`],
    });
    expect(await service.searchUsers('a')).toEqual([]);
  });

  it('previews without changing anything', async () => {
    const preview = await service.merge(
      {
        organizationId: ventaiq,
        fromEmail: oldEmail,
        intoEmail: keepEmail,
        dryRun: true,
      },
      boss,
    );
    expect(preview.dryRun).toBe(true);
    expect(preview.moved['leads.assigned_user_id']).toBe(1);
    expect(preview.moved['organization_memberships']).toBe(1);
    const [lead] =
      await client`SELECT assigned_user_id FROM leads WHERE id = ${leadId}`;
    expect(lead.assigned_user_id).toBe(old);
  });

  it('moves the old login data, membership and JSON references to the kept login', async () => {
    const res = await service.merge(
      { organizationId: ventaiq, fromEmail: oldEmail, intoEmail: keepEmail },
      boss,
    );
    expect(res.moved['old account deactivated']).toBe(1);

    const [lead] =
      await client`SELECT assigned_user_id FROM leads WHERE id = ${leadId}`;
    expect(lead.assigned_user_id).toBe(keep);
    const [note] =
      await client`SELECT created_by_id FROM lead_notes WHERE lead_id = ${leadId}`;
    expect(note.created_by_id).toBe(keep);
    const [target] =
      await client`SELECT user_id FROM agent_work_targets WHERE organization_id = ${ventaiq}`;
    expect(target.user_id).toBe(keep);

    const memberships =
      await client`SELECT organization_id, role FROM organization_memberships
      WHERE user_id = ${keep} ORDER BY role`;
    expect(memberships.map((m) => m.organization_id).sort()).toEqual(
      [stone, ventaiq].sort(),
    );
    expect(memberships.every((m) => m.role === 'owner')).toBe(true);
    const [bossRow] =
      await client`SELECT reports_to_user_id FROM organization_memberships
      WHERE user_id = ${boss}`;
    expect(bossRow.reports_to_user_id).toBe(keep);

    const [org] =
      await client`SELECT settings FROM organizations WHERE id = ${ventaiq}`;
    expect(org.settings.escalationAgentIds).toEqual([keep]);

    const [oldUser] =
      await client`SELECT status, deleted_at, email FROM users WHERE id = ${old}`;
    expect(oldUser.status).toBe('suspended');
    expect(oldUser.deleted_at).not.toBeNull();
    expect(oldUser.email).toContain('deleted+');

    // Stone Expert is untouched.
    const [stoneMember] = await client`SELECT role FROM organization_memberships
      WHERE user_id = ${keep} AND organization_id = ${stone}`;
    expect(stoneMember.role).toBe('owner');
  });

  it('refuses an account that is not in the org', async () => {
    await expect(
      service.merge(
        {
          organizationId: stone,
          fromEmail: `boss-${run}@t.io`,
          intoEmail: keepEmail,
        },
        boss,
      ),
    ).rejects.toThrow('not in this organization');
  });
});
