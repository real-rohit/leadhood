import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { PlatformTemplatesService, type TemplateToolRunner } from './platform-templates.service.js';
import { PlatformAccessLogService } from './platform-access-log.service.js';

// Same database as the multi-org suite: every migration applied.
const url = process.env.MULTI_ORG_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

type Rec = Record<string, unknown> & { id: string };

/** A fake org store behind the AI employee tools (what McpExecutorService does for real). */
class FakeRunner implements TemplateToolRunner {
  employees = new Map<string, Rec[]>();
  settings = new Map<string, Record<string, unknown>>();
  failOrg: string | null = null;
  calls: Array<{ org: string; tool: string; args: Record<string, unknown> }> = [];

  async run(org: string, _user: string, tool: string, args: Record<string, unknown>) {
    this.calls.push({ org, tool, args });
    if (org === this.failOrg) throw new Error('AI Employees is turned off for this organization');
    const list = this.employees.get(org) ?? [];
    this.employees.set(org, list);
    switch (tool) {
      case 'create_ai_employee': {
        const { confirm: _c, ...rest } = args;
        const e = { id: randomUUID(), ...rest } as Rec;
        list.push(e);
        return { employee: e };
      }
      case 'update_ai_employee': {
        const e = list.find((x) => x.id === args.employeeId);
        if (!e) throw new Error('AI employee not found');
        const { employeeId: _id, confirm: _c, ...rest } = args;
        Object.assign(e, rest);
        return { employee: e };
      }
      case 'get_ai_employee': {
        const e = list.find((x) => x.id === args.employeeId);
        if (!e) throw new Error('AI employee not found');
        return { employee: { ...e, reportsTo: ['someone'] } };
      }
      case 'get_document_settings':
        return { settings: this.settings.get(org) ?? {} };
      case 'update_document_settings': {
        const { confirm: _c, ...rest } = args;
        this.settings.set(org, { ...(this.settings.get(org) ?? {}), ...rest });
        return { settings: this.settings.get(org) };
      }
    }
    throw new Error(`unexpected tool ${tool}`);
  }
}

describeDb('Platform templates: push, link, override, roll back (PostgreSQL)', () => {
  jest.setTimeout(60_000);
  const client = postgres(url || '', { max: 2, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as unknown as DatabaseService;
  const runner = new FakeRunner();
  const accessLog = new PlatformAccessLogService(database);
  const service = new PlatformTemplatesService(database, runner, accessLog);

  const run = randomUUID().slice(0, 8);
  const orgA = randomUUID();
  const orgB = randomUUID();
  const orgC = randomUUID();
  const admin = randomUUID();
  let templateId = '';

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${'tpl-a-' + run}, '{}'::jsonb), (${orgB}, ${'tpl-b-' + run}, '{}'::jsonb), (${orgC}, ${'tpl-c-' + run}, '{}'::jsonb)`;
    await client`INSERT INTO users (id, email, password_hash, name, is_super_admin) VALUES
      (${admin}, ${'tpl-sa-' + run + '@t.io'}, 'x', 'Platform', true)`;
  });

  afterAll(async () => {
    if (templateId) await client`DELETE FROM platform_templates WHERE id = ${templateId}`;
    await client`DELETE FROM platform_templates WHERE created_by = ${admin}`;
    await client`DELETE FROM organizations WHERE id IN ${client([orgA, orgB, orgC])}`;
    await client`DELETE FROM users WHERE id = ${admin}`;
    await client.end();
  });

  const employee = (org: string) => runner.employees.get(org)?.[0];

  it('saves a template, dropping fields that are not template content', async () => {
    const res = await service.save(admin, {
      area: 'ai_employee',
      name: 'Follow-up desk ' + run,
      payload: { name: 'Riya', title: 'Follow-up desk', job: 'Chase overdue follow-ups', dailyBudgetUsd: 0.2, reportsTo: ['x'] },
    });
    templateId = res.templateId;
    expect(res.version).toBe(1);
    expect(res.ignoredFields).toEqual(['reportsTo']);
  });

  it('pushes linked to A and copy to B: each org gets its own employee', async () => {
    const linked = await service.push(admin, templateId, { organizationIds: [orgA], mode: 'linked' });
    const copy = await service.push(admin, templateId, { organizationIds: [orgB], mode: 'copy' });
    expect(linked.applied).toBe(1);
    expect(copy.applied).toBe(1);
    expect(employee(orgA)).toMatchObject({ name: 'Riya', job: 'Chase overdue follow-ups' });
    expect(employee(orgB)).toMatchObject({ name: 'Riya' });
    const { assignments } = await service.get(templateId);
    expect(assignments.map((a) => [a.organizationId, a.mode, a.version]).sort()).toEqual(
      [[orgA, 'linked', 1], [orgB, 'copy', 1]].sort(),
    );
    expect(assignments.every((a) => a.targetId)).toBe(true);
  });

  it('preview shows create vs update without writing', async () => {
    const before = runner.calls.length;
    const p = await service.preview(admin, templateId, { organizationIds: [orgA, orgC], mode: 'linked' });
    const byOrg = Object.fromEntries(p.results.map((r) => [r.organizationId, r.op]));
    expect(byOrg).toEqual({ [orgA]: 'update', [orgC]: 'create' });
    expect(runner.calls.slice(before).some((c) => c.tool.startsWith('create_') || c.tool.startsWith('update_'))).toBe(false);
  });

  it('a new version reaches linked tenants only; the tenant override is kept', async () => {
    employee(orgA)!.dailyBudgetUsd = 1; // tenant A raised its budget by hand
    employee(orgB)!.job = 'B changed this';
    await service.save(admin, {
      templateId,
      payload: { name: 'Riya', title: 'Follow-up desk', job: 'Chase follow-ups and missed calls', dailyBudgetUsd: 0.3 },
      note: 'calls too',
    });
    const sync = await service.syncLinked(admin, templateId);
    expect(sync.results.map((r) => r.organizationId)).toEqual([orgA]);
    expect(sync.results[0].kept).toEqual(['dailyBudgetUsd']);
    expect(employee(orgA)).toMatchObject({ job: 'Chase follow-ups and missed calls', dailyBudgetUsd: 1 });
    expect(employee(orgB)!.job).toBe('B changed this'); // copy: untouched
    const { assignments } = await service.get(templateId);
    const a = assignments.find((x) => x.organizationId === orgA)!;
    expect(a.version).toBe(2);
    expect(a.overrides).toEqual(['dailyBudgetUsd']);
  });

  it('dry runs of sync and roll back write nothing and say where each tenant comes from', async () => {
    const before = runner.calls.filter((c) => c.tool.startsWith('update_') || c.tool.startsWith('create_')).length;
    const sync = await service.syncLinked(admin, templateId, { dryRun: true });
    const back = await service.rollback(admin, templateId, 1, { dryRun: true });
    expect(sync.dryRun).toBe(true);
    expect(back.dryRun).toBe(true);
    expect(back.sync.results[0]).toMatchObject({ organizationId: orgA, fromVersion: 2, fromMode: 'linked', op: 'update' });
    expect(runner.calls.filter((c) => c.tool.startsWith('update_') || c.tool.startsWith('create_')).length).toBe(before);
    const { template } = await service.get(templateId);
    expect(template.currentVersion).toBe(2);
  });

  it('roll back to v1 re-syncs linked tenants and keeps the override', async () => {
    const res = await service.rollback(admin, templateId, 1);
    expect(res.currentVersion).toBe(1);
    expect(employee(orgA)).toMatchObject({ job: 'Chase overdue follow-ups', dailyBudgetUsd: 1 });
    const list = await service.list({ area: 'ai_employee' });
    const mine = list.templates.find((t) => t.id === templateId)!;
    expect(mine.currentVersion).toBe(1);
    // A (linked) is back on v1 and B (copy) never left it: nobody is behind.
    expect(mine.behind).toBe(0);
    expect(mine.linked).toBe(1);
  });

  it('a failing org is recorded as failed and does not stop the others', async () => {
    runner.failOrg = orgC;
    const res = await service.push(admin, templateId, { organizationIds: [orgC, orgB], mode: 'copy', force: true });
    runner.failOrg = null;
    expect(res.failed).toBe(1);
    expect(res.applied).toBe(1);
    const { assignments } = await service.get(templateId);
    const c = assignments.find((x) => x.organizationId === orgC)!;
    expect(c.status).toBe('failed');
    expect(c.error).toContain('turned off');
    expect(employee(orgB)!.job).toBe('Chase overdue follow-ups'); // forced copy re-push
  });

  it('detach stops a tenant from following, and every push is in the tenant access log', async () => {
    const { assignments } = await service.get(templateId);
    await service.detach(admin, assignments.find((x) => x.organizationId === orgA)!.id);
    const sync = await service.syncLinked(admin, templateId);
    expect(sync.results).toEqual([]);
    const log = await accessLog.list({ organizationId: orgA });
    const actions = log.items.map((i) => i.action);
    expect(actions).toEqual(expect.arrayContaining(['template.push', 'template.update', 'template.detach']));
    expect(log.items.every((i) => i.organizationId === orgA)).toBe(true);
  });

  it('settings areas push through the settings tools', async () => {
    const t = await service.save(admin, {
      area: 'document_settings',
      name: 'Docs ' + run,
      payload: Object.fromEntries(
        (service.areas().find((a) => a.key === 'document_settings')!.fields.slice(0, 1)).map((f) => [f, 'X']),
      ),
    });
    const res = await service.push(admin, t.templateId, { organizationIds: [orgA], mode: 'linked' });
    expect(res.results[0]).toMatchObject({ ok: true, op: 'update' });
    expect(runner.calls.some((c) => c.tool === 'update_document_settings' && c.org === orgA)).toBe(true);
  });
});
