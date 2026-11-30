/**
 * Local-only end-to-end check of owner-granted permissions (groups plan G1,
 * docs/task-engine-groups-management-plan.md): defaults keep who could act
 * before; the owner narrows or widens each area; only the owner changes who
 * may do what. Makes a throwaway org and deletes it at the end.
 * Run: npx tsx scripts/smoke-task-engine-access.ts
 */
import 'dotenv/config';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, inArray } from 'drizzle-orm';
import * as schema from '../src/core/database/schema/index.js';
import { TaskEngineGroupsService } from '../src/modules/task-engine/task-engine-groups.service.js';
import { TaskEngineTemplatesService } from '../src/modules/task-engine/task-engine-templates.service.js';
import { TaskEngineHealthService } from '../src/modules/task-engine/task-engine-health.service.js';
import { TaskEngineSettingsService } from '../src/modules/task-engine/task-engine-settings.service.js';
import { TaskEngineService } from '../src/modules/task-engine/task-engine.service.js';
import { TaskEngineLanguageService } from '../src/modules/task-engine/task-engine-language.service.js';
import { TaskEngineNotifierService } from '../src/modules/task-engine/task-engine-notifier.service.js';
import { TaskEngineWorkService } from '../src/modules/task-engine/task-engine-work.service.js';
import { TaskEngineBoardService } from '../src/modules/task-engine/task-engine-board.service.js';
import { TaskEngineChecklistService } from '../src/modules/task-engine/task-engine-checklist.service.js';
import { TaskEngineAccessGuard } from '../src/modules/task-engine/task-engine-access.guard.js';
import { OpsFormsService } from '../src/modules/operations/forms/forms.service.js';
import { McpTaskEngineExecutor } from '../src/modules/mcp/mcp-task-engine.executor.js';

const {
  organizations,
  users,
  organizationMemberships,
  opsForms,
  opsFormSubmissions,
  tasks,
  processTemplates,
  processInstances,
  taskEvents,
  checklistTemplates,
} = schema as any;
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '')) {
  console.error('Refusing to run: DATABASE_URL is not a local database.');
  process.exit(1);
}
const client = postgres(process.env.DATABASE_URL!, { max: 4 });
const db = drizzle(client, { schema });
const dbs = { db } as any;
const groupsSvc = new TaskEngineGroupsService(dbs);
const settingsSvc = new TaskEngineSettingsService(dbs);
const engineProxy = new Proxy(
  {},
  {
    get:
      (_t, k) =>
      (...a: unknown[]) =>
        (engine as any)[k](...a),
  },
) as any;
const templatesSvc = new TaskEngineTemplatesService(
  dbs,
  groupsSvc,
  engineProxy,
  settingsSvc,
);
const languageSvc = new TaskEngineLanguageService(dbs, settingsSvc);
const notifier = new TaskEngineNotifierService(
  dbs,
  { createNotification: async () => {} } as any,
  languageSvc,
  { add: async () => {} } as any,
);
const engine = new TaskEngineService(
  dbs,
  settingsSvc,
  { emitToOrganization() {} } as any,
  notifier,
);
const work = new TaskEngineWorkService(dbs, settingsSvc, languageSvc, new OpsFormsService(dbs, {} as any, {} as any));
const checklists = new TaskEngineChecklistService(dbs, settingsSvc, groupsSvc, notifier);
const mcp = new McpTaskEngineExecutor(
  dbs,
  engine,
  settingsSvc,
  templatesSvc,
  new TaskEngineBoardService(dbs, settingsSvc),
  {} as any,
  work,
  checklists,
  {} as any,
  {} as any,
  {} as any,
  {} as any,
  languageSvc,
  groupsSvc,
  new TaskEngineHealthService(dbs, templatesSvc, engine, settingsSvc),
  {} as any,
  {} as any,
  {} as any,
  {} as any,
  {} as any,
  {} as any,
  {} as any,
  null as any,
  null as any,
  {} as any, // delegation flow: not used by this smoke
  {} as any, // doer rules: not used by this smoke
  {} as any,
  {} as any,
  {} as any, // fms search: not used by this smoke
  {} as any, // task overview: not used by this smoke
);
const forms = new OpsFormsService(dbs, {} as any, {} as any);
const guard = new TaskEngineAccessGuard(
  { get: () => ['chains'] } as any,
  settingsSvc,
);

let pass = 0;
let fail = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  if (ok) pass++;
  else fail++;
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : '  → ' + JSON.stringify(detail)}`,
  );
};
const allowed = async (label: string, fn: () => Promise<unknown>) => {
  try {
    await fn();
    check(label, true);
  } catch (e: any) {
    check(label, false, e?.message);
  }
};
const refused = async (label: string, fn: () => Promise<unknown>) => {
  try {
    await fn();
    check(label, false, 'was allowed');
  } catch (e: any) {
    check(label, true);
    return String(e?.message ?? '');
  }
  return '';
};

let orgId: string | null = null;

async function main() {
  const [org] = await db
    .insert(organizations)
    .values({
      name: 'TE Access Test Org',
      slug: `te-access-${Date.now()}`,
      settings: { timezone: 'Asia/Kolkata' },
    })
    .returning();
  const ORG = org.id as string;
  orgId = ORG;
  const people: Record<string, string> = {};
  for (const [name, role] of [
    ['Owner', 'owner'],
    ['Admin', 'admin'],
    ['Manager', 'manager'],
    ['Worker', 'agent'],
    ['Pc', 'agent'],
  ] as const) {
    const [u] = await db
      .insert(users)
      .values({
        email: `${name.toLowerCase()}-${Date.now()}@te-access.test`,
        passwordHash: 'x',
        name,
        profile: {},
      })
      .returning();
    await db
      .insert(organizationMemberships)
      .values({ userId: u.id, organizationId: ORG, role });
    people[name] = u.id;
  }
  await settingsSvc.update(ORG, { roles: { pcUserIds: [people.Pc] } } as any);
  const actor = (name: string, role: string) =>
    ({
      organizationId: ORG,
      userId: people[name],
      role,
      grantedPermissions: [],
    }) as any;
  const owner = actor('Owner', 'owner');
  const admin = actor('Admin', 'admin');
  const manager = actor('Manager', 'manager');
  const worker = actor('Worker', 'agent');
  const ctx = (name: string, role: string) =>
    ({
      getHandler: () => null,
      switchToHttp: () => ({
        getRequest: () => ({
          user: { id: people[name], role, organizationId: ORG },
        }),
      }),
    }) as any;

  const [JOB] = await db
    .insert(opsForms)
    .values({
      organizationId: ORG,
      name: 'Job',
      fields: [{ key: 'job_no', type: 'text', label: 'Job' }],
      status: 'published',
    })
    .returning();

  // ── Defaults: exactly who could act before ───────────────────────────────
  await allowed('default: admin makes a chain (MCP)', () =>
    mcp.dispatch(admin, 'create_chain', { name: 'A', startFormId: JOB.id }),
  );
  await refused('default: manager may not make a chain (MCP)', () =>
    mcp.dispatch(manager, 'create_chain', { name: 'B' }),
  );
  check(
    'default: guard lets admin into a chains route',
    (await guard.canActivate(ctx('Admin', 'admin'))) === true,
  );
  await refused('default: guard stops a worker on a chains route', () =>
    guard.canActivate(ctx('Worker', 'agent')),
  );
  await allowed('default: admin may edit forms', () =>
    forms.assertCanEditForms(ORG, people.Admin, 'admin'),
  );
  await refused('default: manager may not edit forms', () =>
    forms.assertCanEditForms(ORG, people.Manager, 'manager'),
  );
  const me = await settingsSvc.accessOf(ORG, people.Pc, 'agent');
  check(
    'default: PC may do checklists, delegate and follow-up, not chains',
    me.areas.checklists &&
      me.areas.delegate &&
      me.areas.followUp &&
      !me.areas.chains &&
      !me.areas.reassign,
    me,
  );
  await allowed('default: PC makes a checklist', () =>
    checklists.create(ORG, people.Pc, 'agent', {
      title: 'Oil the saw',
      doerUserId: people.Worker,
      frequency: { kind: 'daily', time: '10:00' },
    }),
  );

  // ── Only the owner changes who may do what ───────────────────────────────
  const narrow = {
    access: {
      chains: { roles: ['owner'], userIds: [people.Worker] },
      checklists: { roles: ['owner', 'admin'], userIds: [] },
      reassign: { roles: ['owner'], userIds: [] },
      forms: { roles: ['owner'], userIds: [] },
    },
  } as any;
  const why = await refused('an admin cannot change permissions (MCP)', () =>
    mcp.dispatch(admin, 'update_task_engine_settings', narrow),
  );
  check('…and is told only the owner can', /only the owner/i.test(why), why);
  const current = await settingsSvc.get(ORG);
  await allowed(
    'an admin saving other settings with permissions unchanged is fine',
    () =>
      settingsSvc.update(
        ORG,
        { skipReasons: ['x'], access: current.access },
        { byOwner: false },
      ),
  );
  await allowed(
    'the owner narrows chains / checklists / reassign / forms',
    () => mcp.dispatch(owner, 'update_task_engine_settings', narrow),
  );

  // ── After the owner's change ─────────────────────────────────────────────
  await refused('now an admin may not change chains', () =>
    mcp.dispatch(admin, 'create_chain', { name: 'C' }),
  );
  await allowed('a worker the owner named may change chains', () =>
    mcp.dispatch(worker, 'create_chain', { name: 'D', startFormId: JOB.id }),
  );
  check(
    'guard follows it: worker in, admin out',
    (await guard.canActivate(ctx('Worker', 'agent'))) === true,
  );
  await refused('guard stops the admin now', () =>
    guard.canActivate(ctx('Admin', 'admin')),
  );
  await refused('PC no longer makes checklists', () =>
    checklists.create(ORG, people.Pc, 'agent', {
      title: 'Clean floor',
      doerUserId: people.Worker,
      frequency: { kind: 'daily', time: '10:00' },
    }),
  );
  await refused('admin no longer edits forms', () =>
    forms.assertCanEditForms(ORG, people.Admin, 'admin'),
  );
  await allowed('owner always edits forms', () =>
    forms.assertCanEditForms(ORG, people.Owner, 'owner'),
  );
  const why2 = await refused('manager no longer reassigns', () =>
    engine.reassignTask(
      ORG,
      people.Manager,
      'manager',
      '00000000-0000-0000-0000-000000000000',
      { toUserId: people.Worker },
    ),
  );
  check(
    'the refusal is about permission, not a missing task',
    !/not found/i.test(why2),
    why2,
  );
  const setup = (await mcp.dispatch(owner, 'get_task_engine_setup', {})) as any;
  check(
    "get_task_engine_setup shows the owner's permissions",
    setup.settings.access.chains.userIds.includes(people.Worker),
  );
  const untouched = await settingsSvc.get(ORG);
  check(
    'areas the owner did not send keep their defaults',
    untouched.access.delegate.roles.includes('manager') &&
      untouched.access.groups.roles.includes('admin'),
    untouched.access,
  );
}

async function cleanup(id: string) {
  await db.delete(taskEvents).where(eq(taskEvents.organizationId, id));
  await db.delete(tasks).where(eq(tasks.organizationId, id));
  await db
    .delete(processInstances)
    .where(eq(processInstances.organizationId, id));
  await db
    .delete(checklistTemplates)
    .where(eq(checklistTemplates.organizationId, id));
  await db
    .delete(processTemplates)
    .where(eq(processTemplates.organizationId, id));
  await db
    .delete(opsFormSubmissions)
    .where(eq(opsFormSubmissions.organizationId, id));
  await db.delete(opsForms).where(eq(opsForms.organizationId, id));
  const members = await db
    .select({ id: organizationMemberships.userId })
    .from(organizationMemberships)
    .where(eq(organizationMemberships.organizationId, id));
  await db
    .delete(organizationMemberships)
    .where(eq(organizationMemberships.organizationId, id));
  if (members.length)
    await db.delete(users).where(
      inArray(
        users.id,
        members.map((m: any) => m.id),
      ),
    );
  await db.delete(organizations).where(eq(organizations.id, id));
}

main()
  .catch((e) => {
    fail++;
    console.error('CRASH', e);
  })
  .finally(async () => {
    if (orgId) await cleanup(orgId);
    console.log(`\n${pass} passed, ${fail} failed`);
    await client.end();
    process.exit(fail ? 1 : 0);
  });
