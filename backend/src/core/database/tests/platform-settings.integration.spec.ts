import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Reflector } from '@nestjs/core';
import { PlatformSettingsService } from '../platform-settings.service.js';
import { AdminController } from '../../../modules/admin/admin.controller.js';
import { OrgModulesService } from '../../../modules/admin/org-modules.service.js';
import { AdminService } from '../../../modules/admin/admin.service.js';
import { MobileAppReleaseService } from '../../../modules/admin/mobile-app-release.service.js';
import { MemberMergeService } from '../../../modules/admin/member-merge.service.js';
import { AdminConsoleService } from '../../../modules/admin/admin-console.service.js';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../../shared/auth/guards/super-admin.guard.js';
import { OrganizationsService } from '../../../modules/organizations/organizations.service.js';

const bin = process.env.PG_TEST_BIN || '/opt/homebrew/bin';
const pgDescribe = existsSync(join(bin, 'initdb')) ? describe : describe.skip;
// macOS: without a valid locale the postmaster exits at startup ("became multithreaded").
const pgEnv = { ...process.env, LC_ALL: 'C' };
pgDescribe('platform mobile policy (PostgreSQL + HTTP guards)', () => {
  jest.setTimeout(30_000);
  let dir: string;
  let client: ReturnType<typeof postgres>;
  let policy: PlatformSettingsService;
  let app: any;
  const admin = '00000000-0000-4000-8000-000000000001';
  const owner = '00000000-0000-4000-8000-000000000002';
  const org1 = '00000000-0000-4000-8000-000000000003';
  const org2 = '00000000-0000-4000-8000-000000000004';
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'policy-pg-'));
    execFileSync(join(bin, 'initdb'), ['-D', join(dir, 'data'), '-A', 'trust', '-U', 'policy_test', '--no-locale'], { stdio: 'ignore', env: pgEnv });
    execFileSync(join(bin, 'pg_ctl'), ['-D', join(dir, 'data'), '-l', join(dir, 'postgres.log'), '-o', `-k ${dir} -p 55744 -h ''`, '-w', 'start'], { stdio: 'ignore', env: pgEnv });
    client = postgres({ host: dir, port: 55744, username: 'policy_test', database: 'postgres' });
    await client.unsafe(`CREATE TABLE organizations(id uuid PRIMARY KEY, settings jsonb, updated_at timestamptz);
      CREATE TABLE users(id uuid PRIMARY KEY, is_super_admin boolean NOT NULL DEFAULT false, deleted_at timestamptz);
      CREATE TABLE agent_phone_call_events(id integer PRIMARY KEY, has_recording boolean NOT NULL DEFAULT false);
      INSERT INTO agent_phone_call_events VALUES (1, false), (2, true);`);
    await client`INSERT INTO users VALUES (${admin}, true, null), (${owner}, false, null)`;
    await client`INSERT INTO organizations VALUES
      (${org1}, ${client.json({ mobileAppPolicy: { allowedVersionCodes: [23], minBuildNumber: 12 } })}, '2026-10-01'),
      (${org2}, ${client.json({ mobileAppPolicy: { allowedVersionCodes: [24], minBuildNumber: 12 } })}, '2026-10-02')`;
    for (const tag of ['0139_add_call_recording_status', '0140_add_mobile_diagnostics']) {
      const sql = readFileSync(join(process.cwd(), `src/core/database/migrations/${tag}.sql`), 'utf8');
      await client.unsafe(sql);
      await client.unsafe(sql);
    }
    const migration = readFileSync(join(process.cwd(), 'src/core/database/migrations/0142_add_platform_settings.sql'), 'utf8');
    await client.unsafe(migration);
    await client.unsafe(migration);
    policy = new PlatformSettingsService({ db: drizzle(client) } as any);
    const module = await Test.createTestingModule({ controllers: [AdminController], providers: [
      { provide: AdminService, useValue: {} }, { provide: PlatformSettingsService, useValue: policy },
      { provide: MobileAppReleaseService, useValue: {} }, { provide: MemberMergeService, useValue: {} }, { provide: AdminConsoleService, useValue: {} },
      { provide: OrgModulesService, useValue: {} },
      SuperAdminGuard, Reflector,
    ] }).overrideGuard(JwtAuthGuard).useValue({ canActivate(context: any) {
      const req = context.switchToHttp().getRequest();
      req.user = { id: req.headers['x-test-user'] || owner, isSuperAdmin: req.headers['x-test-user'] === admin };
      return true;
    } }).compile();
    app = module.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    if (app) await app.close();
    if (client) await client.end();
    if (dir) {
      try { execFileSync(join(bin, 'pg_ctl'), ['-D', join(dir, 'data'), '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', env: pgEnv }); }
      finally { rmSync(dir, { recursive: true, force: true }); }
    }
  });
  it('adds recording/diagnostics schema without changing existing call rows', async () => {
    expect(Array.from(await client`SELECT id, has_recording, recording_status FROM agent_phone_call_events ORDER BY id`)).toEqual([
      { id: 1, has_recording: false, recording_status: null },
      { id: 2, has_recording: true, recording_status: 'found' },
    ]);
    expect((await client`SELECT to_regclass('public.mobile_diagnostics') AS table_name`)[0].table_name).toBe('mobile_diagnostics');
  });
  it('preserves both legacy working lists in one shared policy and ignores tenant copies', async () => {
    expect((await policy.getMobileAppPolicy()).allowedVersionCodes).toEqual([23, 24]);
    const read = jest.fn().mockImplementation(({ where }: any) => Promise.resolve({
      settings: { mobileAppPolicy: { allowedVersionCodes: [99] } },
    }));
    const orgs = new OrganizationsService({ db: { query: {
      organizations: { findFirst: read },
      businessProfiles: { findFirst: jest.fn().mockResolvedValue(null) },
    } } } as any, policy);
    expect((await orgs.getSettings(org1)).mobileAppPolicy).toEqual((await orgs.getSettings(org2)).mobileAppPolicy);
    expect((await orgs.getSettings(org1)).mobileAppPolicy.allowedVersionCodes).toEqual([23, 24]);
  });
  it('blocks an ordinary tenant owner from both admin endpoints', async () => {
    await request(app.getHttpServer()).get('/admin/mobile-app-policy').set('x-test-user', owner).expect(403);
    await request(app.getHttpServer()).put('/admin/mobile-app-policy').set('x-test-user', owner)
      .send({ allowedVersionCodes: [99] }).expect(403);
    expect((await policy.getMobileAppPolicy()).allowedVersionCodes).toEqual([23, 24]);
  });
  it('allows a verified superadmin to change the platform policy and records the actor', async () => {
    const response = await request(app.getHttpServer()).put('/admin/mobile-app-policy').set('x-test-user', admin)
      .send({ allowedVersionCodes: [24, 25], minBuildNumber: 23, playStoreUrl: 'https://play.google.com/store/apps/details?id=com.aicrm.aicrm_mobile' }).expect(200);
    expect(response.body.allowedVersionCodes).toEqual([24, 25]);
    const row = (await client`SELECT * FROM platform_settings`)[0];
    expect(row.updated_by).toBe(admin);
    expect((await request(app.getHttpServer()).get('/admin/mobile-app-policy').set('x-test-user', admin).expect(200)).body.minBuildNumber).toBe(23);
  });
  it('validates MCP/service writes and verifies platform privileges rather than org role', async () => {
    await expect(policy.setMobileAppPolicyForSuperAdmin({ minBuildNumber: 100 }, owner)).rejects.toThrow('Super Admin');
    await expect(policy.setMobileAppPolicyForSuperAdmin({ minBuildNumber: -1 }, admin)).rejects.toThrow('Invalid platform');
    expect((await policy.getMobileAppPolicy()).minBuildNumber).toBe(23);
  });
  it('does not overwrite an existing global policy when the migration reruns', async () => {
    await client`UPDATE organizations SET settings = ${JSON.stringify({ mobileAppPolicy: { minBuildNumber: 99 } })}::jsonb, updated_at = now()`;
    await client.unsafe(readFileSync(join(process.cwd(), 'src/core/database/migrations/0142_add_platform_settings.sql'), 'utf8'));
    expect((await client`SELECT value FROM platform_settings`)[0].value.minBuildNumber).toBe(23);
  });
  it('registers migrations once in increasing timestamp order', () => {
    const journal = JSON.parse(readFileSync(join(process.cwd(), 'src/core/database/migrations/meta/_journal.json'), 'utf8'));
    const entries = journal.entries as { tag: string; idx: number; when: number }[];
    expect(new Set(entries.map(e => e.tag)).size).toBe(entries.length);
    expect(entries.at(-1)!.idx).toBeGreaterThan(Math.max(...entries.slice(0, -1).map(e => e.idx)));
    expect(entries.filter(e => e.tag === '0142_add_platform_settings')).toHaveLength(1);
    expect(entries.findIndex(e => e.tag === '0142_add_platform_settings')).toBeGreaterThan(entries.findIndex(e => e.tag === '0140_add_mobile_diagnostics'));
    expect(entries.at(-1)!.when).toBeGreaterThan(Math.max(...entries.slice(0, -1).map(e => e.when)));
  });
});
