import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import * as schema from '../../core/database/schema/index.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { PlatformSettingsService } from '../../core/database/platform-settings.service.js';
import { AuthService } from './auth.service.js';
import { OrganizationsService } from '../../modules/organizations/organizations.service.js';
import { TeamService } from '../../modules/team/team.service.js';
import { PortfolioService } from '../../modules/portfolio/portfolio.service.js';
import type { EscalationsService } from '../../modules/escalations/escalations.service.js';

// Explicit test DB only: a database with every migration applied. Fixtures use
// fresh ids and are removed afterwards.
const url = process.env.MULTI_ORG_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('multi-organization switcher (PostgreSQL)', () => {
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
        FRONTEND_URL: 'http://localhost:3000',
      })[key],
  } as unknown as ConfigService;
  const jwt = new JwtService({});
  const platform = {
    getMobileAppPolicy: async () => null,
  } as unknown as PlatformSettingsService;
  const auth = new AuthService(database, jwt, config, platform);
  const orgsService = new OrganizationsService(database, platform);
  const team = new TeamService(database, config);
  const portfolio = new PortfolioService(database, {
    getCounts: async () => ({
      needs_agent: 3,
      agent_engaged: 0,
      all_paused: 3,
    }),
  } as unknown as EscalationsService);

  const run = randomUUID().slice(0, 8);
  const orgA = randomUUID();
  const orgB = randomUUID();
  const orgC = randomUUID(); // only the single-org agent belongs here
  const owner = randomUUID(); // owner of A, admin of B
  const agent = randomUUID(); // agent in A only
  const shared = randomUUID(); // agent in A, manager in B
  const ownerB = randomUUID(); // owner of B
  const password = 'secret-pass-1';

  beforeAll(async () => {
    const hash = await bcrypt.hash(password, 4);
    await client`INSERT INTO organizations (id, slug) VALUES
      (${orgA}, ${'a-' + run}), (${orgB}, ${'b-' + run}), (${orgC}, ${'c-' + run})`;
    await client`INSERT INTO business_profiles (organization_id, company_name) VALUES
      (${orgA}, 'Alpha Stones'), (${orgB}, 'Beta Tiles'), (${orgC}, 'Gamma')`;
    await client`INSERT INTO users (id, email, password_hash, name, call_sync_enabled, profile) VALUES
      (${owner}, ${'owner-' + run + '@t.io'}, ${hash}, 'Owner', true,
        '{"taskEngineLanguage":"hindi","onboarding":{"completedSteps":["welcome"]}}'::jsonb),
      (${agent}, ${'agent-' + run + '@t.io'}, ${hash}, 'Agent', null, '{}'::jsonb),
      (${shared}, ${'shared-' + run + '@t.io'}, ${hash}, 'Shared', null, '{}'::jsonb),
      (${ownerB}, ${'ownerb-' + run + '@t.io'}, ${hash}, 'Owner B', null, '{}'::jsonb)`;
    // Created in this order: without last_active_at, A is the oldest membership.
    await client`INSERT INTO organization_memberships (user_id, organization_id, role, created_at) VALUES
      (${owner}, ${orgA}, 'owner', now() - interval '2 days'),
      (${owner}, ${orgB}, 'admin', now() - interval '1 day'),
      (${agent}, ${orgA}, 'agent', now()),
      (${agent}, ${orgC}, 'owner', now()),
      (${shared}, ${orgB}, 'manager', now() - interval '1 day'),
      (${shared}, ${orgA}, 'agent', now()),
      (${ownerB}, ${orgB}, 'owner', now())`;
    await client`INSERT INTO notifications (organization_id, user_id, title, content, type) VALUES
      (${orgB}, ${owner}, 'x', 'y', 'workflow_alert'),
      (${orgB}, ${owner}, 'x', 'y', 'workflow_alert'),
      (${orgA}, ${owner}, 'x', 'y', 'workflow_alert')`;
    // Re-run the migration's backfill over these fixtures (it is idempotent).
    const migration = readFileSync(
      resolve(
        __dirname,
        '../../core/database/migrations/0179_multi_org_switcher.sql',
      ),
      'utf8',
    );
    await client.unsafe(migration);
  });

  afterAll(async () => {
    await client`DELETE FROM users WHERE id IN ${client([owner, agent, shared, ownerB])}`;
    await client`DELETE FROM organizations WHERE id IN ${client([orgA, orgB, orgC])}`;
    await client.end();
  });

  it('backfills per-user preferences into every membership', async () => {
    const rows =
      await client`SELECT organization_id, settings FROM organization_memberships
      WHERE user_id = ${owner}`;
    for (const row of rows) {
      expect(row.settings.callSyncEnabled).toBe(true);
      expect(row.settings.taskEngineLanguage).toBe('hindi');
      expect(row.settings.onboarding.completedSteps).toEqual(['welcome']);
    }
  });

  it('lands a fresh login on the oldest membership, then on the last switched org', async () => {
    const first = await auth.login({ email: `owner-${run}@t.io`, password });
    expect(first.organizationId).toBe(orgA);
    expect(first.organizationsCount).toBe(2);

    const profile = await auth.switchOrganization(owner, false, orgB);
    expect(profile.organizationId).toBe(orgB);
    expect(profile.role).toBe('admin');
    expect(profile.organizationName).toBe('Beta Tiles');

    const again = await auth.login({ email: `owner-${run}@t.io`, password });
    expect(again.organizationId).toBe(orgB);
    // No org asked for: the default org, never an arbitrary membership.
    const me = await auth.getUserProfile(owner);
    expect(me.organizationId).toBe(orgB);
    expect(me.organizationsCount).toBe(2);
  });

  it('keeps the org of the rotated token on refresh', async () => {
    await auth.switchOrganization(owner, false, orgB);
    const tokens = await auth.login({ email: `owner-${run}@t.io`, password });
    await auth.switchOrganization(owner, false, orgA); // default moves to A
    const refreshed = await auth.refresh({ refreshToken: tokens.refreshToken });
    expect(refreshed.organizationId).toBe(orgB);
  });

  it('lists the orgs with role, default flag and unread counts', async () => {
    await auth.switchOrganization(owner, false, orgB);
    const { organizations } = await auth.listMyOrganizations(owner);
    expect(organizations.map((o) => o.id)).toEqual([orgB, orgA]);
    expect(organizations[0]).toMatchObject({
      name: 'Beta Tiles',
      role: 'admin',
      isDefault: true,
      unreadNotifications: 2,
    });
    expect(organizations[1]).toMatchObject({
      role: 'owner',
      unreadNotifications: 1,
    });
  });

  it('refuses to switch into an org the user is not in', async () => {
    await expect(auth.switchOrganization(agent, false, orgB)).rejects.toThrow(
      'not a member',
    );
  });

  it('opens a magic link in the org it was issued for', async () => {
    await auth.switchOrganization(owner, false, orgB);
    const token = await auth.issueMagicLoginToken(owner, orgA);
    const res = await auth.exchangeMagicLogin(token);
    expect(res.organizationId).toBe(orgA);
  });

  it('pins call sync to the agent org, and to the org the user picks', async () => {
    await auth.switchOrganization(shared, false, orgB);
    const me = await auth.getUserProfile(shared, orgB);
    expect(me.callSync).toMatchObject({
      organizationId: orgA,
      organizationName: 'Alpha Stones',
      enabled: true, // agents always sync
    });
    const pinned = await auth.setCallSyncOrganization(shared, orgB);
    expect(pinned.callSync.organizationId).toBe(orgB);
    await expect(auth.setCallSyncOrganization(shared, orgC)).rejects.toThrow(
      'not a member',
    );
  });

  it('saves call sync and quick replies per org', async () => {
    await auth.updateMe(
      owner,
      {
        callSyncEnabled: false,
        mobileAppSettings: { quickReplies: ['Hi from B'] },
      },
      'admin',
      orgB,
    );
    type MemberProfile = {
      callSyncEnabled?: boolean;
      mobileAppSettings?: { quickReplies?: string[] } | null;
    };
    const inB: MemberProfile = await auth.getUserProfile(owner, orgB);
    const inA: MemberProfile = await auth.getUserProfile(owner, orgA);
    expect(inB.callSyncEnabled).toBe(false);
    expect(inA.callSyncEnabled).toBe(true);
    expect(inB.mobileAppSettings?.quickReplies).toEqual(['Hi from B']);
    expect(inA.mobileAppSettings?.quickReplies).toBeUndefined();
  });

  it('shows the portfolio of orgs where the user is owner or admin', async () => {
    await client`INSERT INTO leads (organization_id, name, phone)
      VALUES (${orgB}, 'Lead today', ${'+9100' + run})`;
    const res = (await portfolio.overview(owner)) as any;
    const ids = res.organizations.map((o: any) => o.id).sort();
    expect(ids).toEqual([orgA, orgB].sort());
    const beta = res.organizations.find((o: any) => o.id === orgB);
    expect(beta).toMatchObject({ name: 'Beta Tiles', role: 'admin' });
    expect(beta.metrics).toMatchObject({
      leadsToday: 1,
      leadsLast7Days: 1,
      needsAgentEscalations: 3,
      unreadNotifications: 2,
      whatsapp: { total: 0, connected: 0 },
    });
    // An agent-only membership is not part of anyone's portfolio.
    const agentView = (await portfolio.overview(shared)) as any;
    expect(agentView.organizations).toEqual([]);
  });

  describe('account boundary', () => {
    it('blocks password reset and suspension of a person who is in another org', async () => {
      await expect(
        orgsService.resetMemberPassword(orgB, 'owner', shared, 'new-pass-123'),
      ).rejects.toThrow('another organization');
      await expect(team.suspendUser(orgB, ownerB, shared)).rejects.toThrow(
        'another organization',
      );
      // Leadhood support may still help.
      await expect(
        orgsService.resetMemberPassword(orgB, 'owner', shared, password, true),
      ).resolves.toMatchObject({ success: true });
    });

    it('blocks identity changes but allows membership-only edits', async () => {
      await expect(
        orgsService.updateMember(orgB, 'owner', ownerB, shared, {
          email: `hijack-${run}@t.io`,
        }),
      ).rejects.toThrow('another organization');
      await expect(
        orgsService.updateMember(orgB, 'owner', ownerB, shared, {
          name: 'Shared',
          isSourcingAgent: true,
        }),
      ).resolves.toBeTruthy();
    });

    it('lets an owner add an existing login directly, keeping its password', async () => {
      await orgsService.addMember(
        orgC,
        {
          name: 'Renamed',
          email: `shared-${run}@t.io`,
          password: 'ignored-pass',
          role: 'manager',
        },
        { userId: agent, role: 'owner' },
      );
      const { organizations } = await auth.listMyOrganizations(shared);
      expect(organizations.map((o) => o.id)).toContain(orgC);
      const relogin = await auth.login({
        email: `shared-${run}@t.io`,
        password,
      });
      expect(relogin.user.name).toBe('Shared');
    });

    it('requires the existing password to accept an invite', async () => {
      const invite = await team.inviteUser(orgB, ownerB, {
        email: `agent-${run}@t.io`,
        role: 'agent',
      } as any);
      await expect(
        team.acceptInvite({
          token: invite.token,
          name: 'Evil',
          password: 'wrong-pass-1',
        }),
      ).rejects.toThrow('current password');
      const accepted = await team.acceptInvite({
        token: invite.token,
        name: 'Ignored',
        password,
      });
      expect(accepted.organizationId).toBe(orgB);
      expect(accepted.user.name).toBe('Agent');
    });

    it('removes only the membership of a person who is in another org', async () => {
      const res = await orgsService.deleteMember(
        orgB,
        'owner',
        ownerB,
        agent,
        'soft',
      );
      expect(res.mode).toBe('membership');
      const [user] =
        await client`SELECT status, deleted_at FROM users WHERE id = ${agent}`;
      expect(user.status).toBe('active');
      expect(user.deleted_at).toBeNull();
      const { organizations } = await auth.listMyOrganizations(agent);
      expect(organizations.map((o) => o.id).sort()).toEqual(
        [orgA, orgC].sort(),
      );
    });
  });
});
