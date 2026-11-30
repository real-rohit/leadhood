import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { SuperAdminElevationService } from '../../shared/auth/super-admin-gate/super-admin-elevation.service.js';
import { SuperAdminGateService } from './super-admin-gate.service.js';

// Same database as the multi-org suite: every migration applied. Fixtures use fresh ids and
// are removed afterwards; the gate / sales-funnel platform settings are restored.
const url = process.env.MULTI_ORG_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('Super Admin gate (PostgreSQL)', () => {
  jest.setTimeout(60_000);
  const client = postgres(url || '', { max: 2, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as unknown as DatabaseService;
  const elevations = new SuperAdminElevationService(database);
  const jobs: any[] = [];
  const queue = { add: jest.fn(async (_name: string, data: any) => jobs.push(data)) };
  const gate = new SuperAdminGateService(database, elevations, queue as any);

  const run = randomUUID().slice(0, 8);
  const ventaiq = randomUUID();
  const other = randomUUID();
  const owner = randomUUID();
  const agent = randomUUID();
  const sa = randomUUID();
  const instance = randomUUID();
  const UA = 'Mozilla/5.0 gate-test';
  let savedSettings: Array<{ key: string; value: unknown }> = [];

  const ownerUser = (orgId = ventaiq) => ({ id: owner, isSuperAdmin: false, organizationId: orgId, role: 'owner' });
  const agentUser = { id: agent, isSuperAdmin: false, organizationId: ventaiq, role: 'agent' };
  const ctx = { ip: '127.0.0.1', userAgent: UA };

  beforeAll(async () => {
    savedSettings = (await client`SELECT key, value FROM platform_settings WHERE key IN ('superAdminGate', 'sales_funnel')`) as any;
    await client`DELETE FROM platform_settings WHERE key IN ('superAdminGate', 'sales_funnel')`;
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${ventaiq}, ${'ventaiq-' + run}, '{}'::jsonb), (${other}, ${'stone-' + run}, '{}'::jsonb)`;
    await client`INSERT INTO users (id, email, password_hash, name, is_super_admin, profile) VALUES
      (${owner}, ${'owner-' + run + '@t.io'}, 'x', 'Owner', false, ${JSON.stringify({ whatsappNumber: '9829012345' })}::jsonb),
      (${agent}, ${'agent-' + run + '@t.io'}, 'x', 'Agent', false, '{}'::jsonb),
      (${sa}, ${'sa-' + run + '@t.io'}, 'x', 'Platform', true, '{}'::jsonb)`;
    await client`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES
      (${owner}, ${ventaiq}, 'owner'), (${agent}, ${ventaiq}, 'agent'), (${owner}, ${other}, 'owner')`;
    await client`INSERT INTO platform_settings (key, value) VALUES ('sales_funnel', ${JSON.stringify({ organizationId: ventaiq })}::jsonb)`;
    elevations.invalidateSettings();
  });

  afterAll(async () => {
    await client`DELETE FROM super_admin_gate_audit WHERE user_id IN (${owner}, ${agent}, ${sa})`;
    await client`DELETE FROM whatsapp_instances WHERE organization_id IN (${ventaiq}, ${other})`;
    await client`DELETE FROM organization_memberships WHERE organization_id IN (${ventaiq}, ${other})`;
    await client`DELETE FROM users WHERE id IN (${owner}, ${agent}, ${sa})`;
    await client`DELETE FROM organizations WHERE id IN (${ventaiq}, ${other})`;
    await client`DELETE FROM platform_settings WHERE key IN ('superAdminGate', 'sales_funnel')`;
    for (const s of savedSettings) {
      await client`INSERT INTO platform_settings (key, value) VALUES (${s.key}, ${JSON.stringify(s.value)}::jsonb)`;
    }
    await client.end();
  });

  it('shows no button until a PIN is set, and only in the Leadhood org to owner/admin', async () => {
    expect((await gate.status(ownerUser())).reason).toBe('pin_not_set');
    await expect(gate.setPin(owner, '4827')).rejects.toThrow(/Super Admin account/);
    await expect(gate.setPin(sa, '1234')).rejects.toThrow(/sequence/);
    await gate.setPin(sa, '4827', ctx);
    const [row] = await client`SELECT value FROM platform_settings WHERE key = 'superAdminGate'`;
    expect(JSON.stringify(row.value)).not.toContain('4827');
    expect((await gate.status(ownerUser())).reason).toBe('ready');
    expect((await gate.status(ownerUser(other))).reason).toBe('not_gate_org');
    expect((await gate.status(agentUser)).reason).toBe('role_not_allowed');
    expect((await gate.status({ id: sa, isSuperAdmin: true, organizationId: ventaiq })).reason).toBe('already_super_admin');
  });

  it('locks after 5 wrong PINs, and each lock lasts longer', async () => {
    for (let i = 1; i <= 4; i++) {
      await expect(gate.unlock(ownerUser(), { pin: '0000' }, ctx)).rejects.toMatchObject({
        response: { triesLeft: 5 - i, code: 'wrong_pin', state: String(5 - i) },
      });
    }
    await expect(gate.unlock(ownerUser(), { pin: '0000' }, ctx)).rejects.toMatchObject({ status: 429 });
    // The right PIN does not help while locked.
    await expect(gate.unlock(ownerUser(), { pin: '4827' }, ctx)).rejects.toMatchObject({ status: 429 });
    const [first] = await client`SELECT lock_count, locked_until FROM super_admin_gate_attempts WHERE user_id = ${owner}`;
    expect(first.lock_count).toBe(1);
    const firstMinutes = (new Date(first.locked_until).getTime() - Date.now()) / 60_000;
    expect(firstMinutes).toBeGreaterThan(4);
    expect(firstMinutes).toBeLessThanOrEqual(5);

    // Lock ran out: 5 more wrong tries lock for 10 minutes.
    await client`UPDATE super_admin_gate_attempts SET locked_until = now() - interval '1 second' WHERE user_id = ${owner}`;
    for (let i = 0; i < 4; i++) await expect(gate.unlock(ownerUser(), { pin: '1111' }, ctx)).rejects.toBeTruthy();
    await expect(gate.unlock(ownerUser(), { pin: '1111' }, ctx)).rejects.toMatchObject({ status: 429 });
    const [second] = await client`SELECT lock_count, locked_until FROM super_admin_gate_attempts WHERE user_id = ${owner}`;
    expect(second.lock_count).toBe(2);
    expect((new Date(second.locked_until).getTime() - Date.now()) / 60_000).toBeGreaterThan(9);

    const events = await client`SELECT event FROM super_admin_gate_audit WHERE user_id = ${owner}`;
    expect(events.filter((e: any) => e.event === 'unlock_failed').length).toBe(10);
    expect(events.filter((e: any) => e.event === 'locked_out').length).toBe(2);
    await client`UPDATE super_admin_gate_attempts SET locked_until = now() - interval '1 second' WHERE user_id = ${owner}`;
  });

  let token = '';
  it('opens a session bound to the user and the browser, audits actions, and MCP when asked', async () => {
    const res = await gate.unlock(ownerUser(), { pin: '4827', alsoMcp: true }, ctx);
    token = res.token;
    expect(res.mcp).toBe(true);
    const minutes = (new Date(res.expiresAt).getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(29);
    expect(minutes).toBeLessThanOrEqual(30);
    const [att] = await client`SELECT failed_count, lock_count FROM super_admin_gate_attempts WHERE user_id = ${owner}`;
    expect([att.failed_count, att.lock_count]).toEqual([0, 0]);

    const ok = await elevations.resolve(token, owner, { userAgent: UA, method: 'POST', path: '/api/admin/organizations/onboard' });
    expect(ok?.id).toBe(res.elevationId);
    expect(await elevations.resolve(token, owner, { userAgent: 'Other browser' })).toBeNull();
    expect(await elevations.resolve(token, agent, { userAgent: UA })).toBeNull();
    expect(await elevations.resolve('x'.repeat(43), owner, { userAgent: UA })).toBeNull();
    await new Promise((r) => setTimeout(r, 200));
    const [action] = await client`SELECT path FROM super_admin_gate_audit WHERE user_id = ${owner} AND event = 'action'`;
    expect(action.path).toBe('/api/admin/organizations/onboard');

    // MCP: follows the person (works on a connection shared with the other org).
    expect((await elevations.activeMcpElevation(owner))?.id).toBeTruthy();
    expect(await elevations.activeMcpElevation(agent)).toBeNull();

    // An unlocked session is not a Super Admin account: it cannot change the gate.
    await expect(gate.updateSettings(owner, { enabled: false })).rejects.toThrow(/Super Admin account/);
    // A demoted owner loses the session at once.
    await client`UPDATE organization_memberships SET role = 'agent' WHERE user_id = ${owner} AND organization_id = ${ventaiq}`;
    expect(await elevations.resolve(token, owner, { userAgent: UA })).toBeNull();
    await client`UPDATE organization_memberships SET role = 'owner' WHERE user_id = ${owner} AND organization_id = ${ventaiq}`;
    expect(await elevations.resolve(token, owner, { userAgent: UA })).not.toBeNull();
  });

  it('switching the gate off ends every session (web and MCP)', async () => {
    await gate.updateSettings(sa, { enabled: false }, ctx);
    expect(await elevations.resolve(token, owner, { userAgent: UA })).toBeNull();
    expect(await elevations.activeMcpElevation(owner)).toBeNull();
    expect((await gate.status(ownerUser())).reason).toBe('gate_off');
    await gate.updateSettings(sa, { enabled: true }, ctx);
    // Revoked, not just hidden: turning it back on does not revive the old token.
    expect(await elevations.resolve(token, owner, { userAgent: UA })).toBeNull();
  });

  it('WhatsApp OTP: needs the OTP sender number and a confirmed phone; 6 digits, one use', async () => {
    await gate.updateSettings(sa, { method: 'otp' }, ctx);
    expect((await gate.status(ownerUser())).reason).toBe('otp_no_sender');
    await client`INSERT INTO whatsapp_instances (id, organization_id, name, provider_instance_id, provider, status, is_otp_sender)
      VALUES (${instance}, ${ventaiq}, 'Leadhood official', ${'gate-' + run}, 'evolution', 'CONNECTED', true)`;
    expect((await gate.status(ownerUser())).reason).toBe('otp_phone_not_verified');
    await gate.setVerifiedPhone(sa, owner, '', ctx);
    const st = await gate.status(ownerUser());
    expect(st.reason).toBe('ready');
    expect((st as { otp?: { phoneHint: string | null } | null }).otp?.phoneHint).toBe('••2345');

    const sent = await gate.requestOtp(ownerUser(), ctx);
    expect(sent.to).toBe('••2345');
    const job = jobs[jobs.length - 1];
    expect(job).toMatchObject({ type: 'text', to: '919829012345', isSecurityCode: true });
    const code = /(\d{6})/.exec(job.text)![1];
    // Rate limit: one code a minute.
    await expect(gate.requestOtp(ownerUser(), ctx)).rejects.toMatchObject({ status: 429 });

    await expect(gate.unlock(ownerUser(), { code: '000000' }, ctx)).rejects.toMatchObject({ status: 400 });
    const res = await gate.unlock(ownerUser(), { code }, ctx);
    expect(res.token).toBeTruthy();
    await gate.exit({ ...ownerUser(), superAdminElevation: { id: res.elevationId, expiresAt: res.expiresAt } }, ctx);
    // Used once: the same code does not open a second session.
    await expect(gate.unlock(ownerUser(), { code }, ctx)).rejects.toMatchObject({ status: 400 });

    // The profile number changed: codes stop until a Super Admin confirms again.
    await client`UPDATE users SET profile = ${JSON.stringify({ whatsappNumber: '9000000000' })}::jsonb WHERE id = ${owner}`;
    expect((await gate.status(ownerUser())).reason).toBe('otp_phone_not_verified');
  });

  it('Meta Cloud / DoubleTick numbers send the Authentication template with the code on the button', () => {
    const job = gate.otpJob(
      { id: instance, name: 'Cloud', provider: 'meta_cloud', status: 'CONNECTED', providerInstanceId: 'pnid', metadata: {} },
      '919829012345',
      '482713',
      { ...(require('../../shared/auth/super-admin-gate/gate-settings.util.js').DEFAULT_GATE_SETTINGS) },
      ventaiq,
    );
    expect(job).toMatchObject({
      type: 'template',
      templateName: 'ventaiq_security_code',
      templateBodyVars: ['482713'],
      templateButtonValues: { 0: '482713' },
      isSecurityCode: true,
    });
  });

  it('the audit log lists attempts with names, newest first', async () => {
    const page = await gate.listAudit({ limit: 5, userId: owner });
    expect(page.items.length).toBe(5);
    expect(page.items[0].userName).toBe('Owner');
    const times = page.items.map((r) => new Date(r.createdAt).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });
});
