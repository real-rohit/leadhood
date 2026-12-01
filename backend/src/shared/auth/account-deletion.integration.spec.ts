import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import * as schema from '../../core/database/schema/index.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { PlatformSettingsService } from '../../core/database/platform-settings.service.js';
import { AuthService } from './auth.service.js';

// Same explicit test DB as the multi-org spec. Fixtures use fresh ids and are
// removed afterwards.
const url = process.env.MULTI_ORG_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('self-service account deletion (PostgreSQL)', () => {
  jest.setTimeout(30_000);
  const client = postgres(url || '', { max: 2, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as unknown as DatabaseService;
  const config = {
    get: (key: string) =>
      ({
        JWT_SECRET: 'test-access-secret',
        JWT_REFRESH_SECRET: 'test-refresh-secret',
        JWT_ACCESS_EXPIRATION: '15m',
        JWT_REFRESH_EXPIRATION: '7d',
      })[key],
  } as unknown as ConfigService;
  const platform = {
    getMobileAppPolicy: async () => null,
  } as unknown as PlatformSettingsService;
  const auth = new AuthService(database, new JwtService({}), config, platform);

  const run = randomUUID().slice(0, 8);
  const orgSolo = randomUUID(); // soloOwner is its only member
  const orgTeam = randomUUID(); // teamOwner (only owner) + teamAgent
  const soloOwner = randomUUID();
  const teamOwner = randomUUID();
  const teamAgent = randomUUID();
  const password = 'secret-pass-1';
  const email = (who: string) => `${who}-${run}@t.io`;

  beforeAll(async () => {
    const hash = await bcrypt.hash(password, 4);
    await client`INSERT INTO organizations (id, slug) VALUES
      (${orgSolo}, ${'solo-' + run}), (${orgTeam}, ${'team-' + run})`;
    await client`INSERT INTO users (id, email, password_hash, name, profile) VALUES
      (${soloOwner}, ${email('solo')}, ${hash}, 'Solo', '{"phone":"+911234"}'::jsonb),
      (${teamOwner}, ${email('owner')}, ${hash}, 'Owner', '{}'::jsonb),
      (${teamAgent}, ${email('agent')}, ${hash}, 'Agent', '{}'::jsonb)`;
    await client`INSERT INTO organization_memberships (user_id, organization_id, role, reports_to_user_id) VALUES
      (${soloOwner}, ${orgSolo}, 'owner', null),
      (${teamOwner}, ${orgTeam}, 'owner', null),
      (${teamAgent}, ${orgTeam}, 'agent', ${teamOwner})`;
  });

  afterAll(async () => {
    await client`DELETE FROM users WHERE id IN ${client([soloOwner, teamOwner, teamAgent])}`;
    await client`DELETE FROM organizations WHERE id IN ${client([orgSolo, orgTeam])}`;
    await client.end();
  });

  it('refuses a wrong password', async () => {
    await expect(auth.deleteMyAccount(soloOwner, 'nope')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('refuses the last owner of an org that still has members', async () => {
    await expect(auth.deleteMyAccount(teamOwner, password)).rejects.toBeInstanceOf(
      ConflictException,
    );
    const [org] = await client`SELECT deleted_at FROM organizations WHERE id = ${orgTeam}`;
    expect(org.deleted_at).toBeNull();
  });

  it('removes an agent from the team and keeps the org', async () => {
    const result = await auth.deleteMyAccount(teamAgent, password);
    expect(result).toEqual({ success: true, closedOrganizations: 0 });
    const members =
      await client`SELECT user_id FROM organization_memberships WHERE organization_id = ${orgTeam}`;
    expect(members.map((m) => m.user_id)).toEqual([teamOwner]);
    const [org] = await client`SELECT deleted_at FROM organizations WHERE id = ${orgTeam}`;
    expect(org.deleted_at).toBeNull();
  });

  it('closes a one-person org, wipes the user and blocks login', async () => {
    const { refreshToken } = await auth.login({ email: email('solo'), password });

    const result = await auth.deleteMyAccount(soloOwner, password);
    expect(result).toEqual({ success: true, closedOrganizations: 1 });

    const [user] =
      await client`SELECT email, name, profile, status, deleted_at FROM users WHERE id = ${soloOwner}`;
    expect(user.email).toBe(`deleted+${soloOwner}@deleted.ventaiq.invalid`);
    expect(user.name).toBe('Deleted user');
    expect(user.profile).toEqual({});
    expect(user.status).toBe('suspended');
    expect(user.deleted_at).not.toBeNull();

    const [org] = await client`SELECT deleted_at FROM organizations WHERE id = ${orgSolo}`;
    expect(org.deleted_at).not.toBeNull();

    await expect(auth.login({ email: email('solo'), password })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(auth.refresh({ refreshToken })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('lets the now-alone owner delete and close their org', async () => {
    const result = await auth.deleteMyAccount(teamOwner, password);
    expect(result).toEqual({ success: true, closedOrganizations: 1 });
  });
});
