import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { McpAuthService } from './mcp-auth.service.js';
import type { McpKeysService } from './mcp-keys.service.js';
import type { McpActor } from './mcp-tool.util.js';

// Same database as the multi-org suite: every migration applied.
const url = process.env.MULTI_ORG_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('one MCP connection across several orgs (PostgreSQL)', () => {
  const client = postgres(url || '', { max: 2, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const keyRow: Record<string, unknown> = {};
  const auth = new McpAuthService(
    { resolveKey: async () => keyRow } as unknown as McpKeysService,
    { db } as unknown as DatabaseService,
  );

  const run = randomUUID().slice(0, 8);
  const stone = randomUUID();
  const ventaiq = randomUUID();
  const third = randomUUID();
  const user = randomUUID();

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES
      (${stone}, ${'stone-' + run}), (${ventaiq}, ${'ventaiq-' + run}), (${third}, ${'third-' + run})`;
    await client`INSERT INTO business_profiles (organization_id, company_name) VALUES
      (${stone}, ${'Stone Expert ' + run}), (${ventaiq}, ${'Leadhood ' + run}), (${third}, ${'Third ' + run})`;
    await client`INSERT INTO users (id, email, password_hash, name)
      VALUES (${user}, ${'ankit-' + run + '@t.io'}, 'x', 'Ankit')`;
    await client`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES
      (${user}, ${stone}, 'owner'), (${user}, ${ventaiq}, 'admin'), (${user}, ${third}, 'agent')`;
    Object.assign(keyRow, {
      id: randomUUID(),
      organizationId: stone,
      createdByUserId: user,
      scopes: ['*'],
      clientType: 'chatgpt',
      allOrganizations: true,
    });
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN ${client([stone, ventaiq, third])}`;
    await client`DELETE FROM users WHERE id = ${user}`;
    await client.end();
  });

  const connect = async () =>
    (await auth.authenticate({ authorization: 'Bearer t' })) as McpActor;

  it('reaches every org where the user is owner or admin, home first', async () => {
    const actor = await connect();
    const orgs = await auth.accessibleOrganizations(actor);
    expect(orgs.map((o) => o.id)).toEqual([stone, ventaiq]);
    expect(orgs[0].isDefault).toBe(true);
    // Agent-only membership is not reachable.
    expect(orgs.some((o) => o.id === third)).toBe(false);
  });

  it('acts in the org named in the call, with the role held there', async () => {
    const actor = await connect();
    const inVentaiq = await auth.actorForOrganization(actor, `ventaiq ${run}`);
    expect(inVentaiq.organizationId).toBe(ventaiq);
    expect(inVentaiq.role).toBe('admin');
    const byId = await auth.actorForOrganization(actor, ventaiq);
    expect(byId.organizationId).toBe(ventaiq);
    expect(await auth.actorForOrganization(actor, undefined)).toBe(actor);
    await expect(auth.actorForOrganization(actor, third)).rejects.toThrow(
      'Unknown organization',
    );
  });

  it('stays in its own org when the key is limited to it', async () => {
    keyRow.allOrganizations = false;
    const actor = await connect();
    const orgs = await auth.accessibleOrganizations(actor);
    expect(orgs.map((o) => o.id)).toEqual([stone]);
    await expect(auth.actorForOrganization(actor, ventaiq)).rejects.toThrow(
      'Unknown organization',
    );
    keyRow.allOrganizations = true;
  });

  it('includes a new org as soon as the user becomes its admin', async () => {
    await client`UPDATE organization_memberships SET role = 'admin'
      WHERE user_id = ${user} AND organization_id = ${third}`;
    const orgs = await auth.accessibleOrganizations(await connect());
    expect(orgs).toHaveLength(3);
  });
});
