/**
 * Local-only end-to-end check of many chains + owner groups
 * (docs/task-engine-chains-groups-plan.md). Makes a throwaway org with two
 * chains that run side by side — a 3-form "Factory" chain and a 2-form
 * "Dispatch" chain — plus owner groups, runs an item through each, and deletes
 * the org at the end. Run: npx tsx scripts/smoke-task-engine-chains.ts
 */
import { OpsFormsService } from '../src/modules/operations/forms/forms.service.js';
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
  workGroups,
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
// engine is built below; step edits (resync, moves, deadlines) go through it.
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
const fakeNotifications = { createNotification: async () => {} } as any;
const fakeQueue = { add: async () => {} } as any;
const languageSvc = new TaskEngineLanguageService(dbs, settingsSvc);
const notifier = new TaskEngineNotifierService(
  dbs,
  fakeNotifications,
  languageSvc,
  fakeQueue,
);
const engine = new TaskEngineService(
  dbs,
  settingsSvc,
  { emitToOrganization() {} } as any,
  notifier,
);
const work = new TaskEngineWorkService(dbs, settingsSvc, languageSvc, new OpsFormsService(dbs, {} as any, {} as any));
const boardSvc = new TaskEngineBoardService(dbs, settingsSvc);
const checklistSvc = new TaskEngineChecklistService(dbs,
  settingsSvc,
  groupsSvc, notifier);
// Only the services the chain / group tools touch are real.
const mcp = new McpTaskEngineExecutor(
  dbs,
  engine,
  settingsSvc,
  templatesSvc,
  boardSvc,
  {} as any,
  work,
  checklistSvc,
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

let pass = 0;
let fail = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  if (ok) pass++;
  else fail++;
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : '  → ' + JSON.stringify(detail)}`,
  );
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
      name: 'TE Chains Test Org',
      slug: `te-chains-${Date.now()}`,
      settings: { timezone: 'Asia/Kolkata' },
    })
    .returning();
  const ORG = org.id as string;
  orgId = ORG;
  const people: Record<string, string> = {};
  for (const [name, role] of [
    ['Owner', 'owner'],
    ['Ravi', 'agent'],
    ['Meena', 'agent'],
  ] as const) {
    const [u] = await db
      .insert(users)
      .values({
        email: `${name.toLowerCase()}-${Date.now()}@te-chains.test`,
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
  const owner = {
    organizationId: ORG,
    userId: people.Owner,
    role: 'owner',
    grantedPermissions: [],
  } as any;

  const form = async (name: string, fields: any[]) => {
    const [f] = await db
      .insert(opsForms)
      .values({ organizationId: ORG, name, fields, status: 'published' })
      .returning();
    return f.id as string;
  };
  // Factory chain: lookups into its start form.
  const JOB = await form('Job card', [
    { key: 'job_no', type: 'text', label: 'Job no' },
  ]);
  const lookup = {
    key: 'job',
    type: 'lookup',
    label: 'Job',
    referenceFormId: JOB,
  };
  const CUT = await form('Cutting done', [lookup]);
  const PACK = await form('Packing done', [lookup]);
  // Dispatch chain: step forms carry the same "order_no" key as its start form.
  const ORDER = await form('Order received', [
    { key: 'order_no', type: 'text', label: 'Order no' },
  ]);
  const LOADED = await form('Truck loaded', [
    { key: 'order_no', type: 'text', label: 'Order no' },
  ]);
  const LOOSE = await form('Random note', [
    { key: 'note', type: 'text', label: 'Note' },
  ]);

  // ── Groups ──────────────────────────────────────────────────────────────
  const factoryG = await groupsSvc.create(ORG, {
    name: 'Factory',
    color: 'blue',
  });
  const cuttingG = await groupsSvc.create(ORG, {
    name: 'Cutting',
    parentId: factoryG.id,
  });
  const logisticsG = await groupsSvc.create(ORG, { name: 'Logistics' });
  check('sub-group path', cuttingG.path === 'Factory › Cutting', cuttingG.path);
  await refused('same name next to each other is refused', () =>
    groupsSvc.create(ORG, { name: 'factory' }),
  );
  check(
    'same name under another parent is fine',
    !!(await groupsSvc.create(ORG, {
      name: 'Cutting',
      parentId: logisticsG.id,
    })),
  );
  await refused('a group cannot move inside its own sub-group', () =>
    groupsSvc.update(ORG, factoryG.id, { parentId: cuttingG.id }),
  );
  await refused('bad colour refused', () =>
    groupsSvc.update(ORG, factoryG.id, { color: '#ff0000' }),
  );

  // ── Two chains ──────────────────────────────────────────────────────────
  const factory = await templatesSvc.createTemplate(ORG, {
    name: 'Factory',
    startFormId: JOB,
    subjectKeyField: 'job_no',
    subjectLabel: 'Job',
    groupIds: [factoryG.id, cuttingG.id],
  });
  check('new chain starts off', factory.active === false);
  check(
    'new chain has groups',
    factory.groupIds.length === 2,
    factory.groupIds,
  );
  await refused('chain name must be unique', () =>
    templatesSvc.createTemplate(ORG, { name: 'factory' }),
  );
  await refused('unknown group id refused', () =>
    templatesSvc.createTemplate(ORG, {
      name: 'X',
      groupIds: ['00000000-0000-0000-0000-000000000000'],
    }),
  );
  // A rule may only point at a step that exists: add Packing first.
  await templatesSvc.createStep(ORG, factory.id, {
    key: 'packing',
    name: 'Packing',
    formIds: [PACK],
    assigneeUserIds: [people.Meena],
    nextRules: [{ when: null, go: '@end' }],
  });
  await templatesSvc.createStep(ORG, factory.id, {
    key: 'cutting',
    name: 'Cutting',
    formIds: [CUT],
    assigneeUserIds: [people.Ravi],
    nextRules: [{ when: null, go: 'packing' }],
  });
  let f = await templatesSvc.getTemplate(ORG, factory.id);
  await templatesSvc.reorderSteps(ORG, factory.id, [
    f.steps.find((s) => s.key === 'cutting')!.id,
    f.steps.find((s) => s.key === 'packing')!.id,
  ]);
  f = await templatesSvc.getTemplate(ORG, factory.id);
  check('factory chain has 2 steps', f.steps.length === 2, f.steps.length);
  check(
    'factory forms are linked',
    f.unlinkedForms.length === 0,
    f.unlinkedForms,
  );

  // Dispatch chain made over MCP.
  const made = (await mcp.dispatch(owner, 'create_chain', {
    name: 'Dispatch',
    startFormId: ORDER,
    itemNumberField: 'order_no',
    subjectLabel: 'Order',
    groupIds: [logisticsG.id],
  })) as any;
  check('MCP create_chain', !!made.templateId && made.active === false, made);
  const DISPATCH = made.templateId as string;
  await mcp.dispatch(owner, 'add_process_step', {
    templateId: DISPATCH,
    name: 'Load truck',
    key: 'load',
    formIds: [LOADED, LOOSE],
    assigneeUserIds: [people.Meena],
  });
  const d = await templatesSvc.getTemplate(ORG, DISPATCH);
  check(
    'a step form with no link to the item is flagged',
    d.unlinkedForms.length === 1 && d.unlinkedForms[0].formId === LOOSE,
    d.unlinkedForms,
  );
  await mcp.dispatch(owner, 'update_process_step', {
    templateId: DISPATCH,
    stepKey: 'load',
    formIds: [LOADED],
  });
  await refused(
    'MCP without templateId is refused once there are 2 chains',
    () => mcp.dispatch(owner, 'update_chain', { name: 'Y' }),
  );
  const setup = (await mcp.dispatch(owner, 'get_task_engine_setup', {})) as any;
  check(
    'setup lists both chains',
    setup.chains.length === 2,
    setup.chains.length,
  );
  check('setup lists groups', setup.groups.length === 4, setup.groups.length);

  await templatesSvc.updateTemplate(ORG, factory.id, { active: true });
  await mcp.dispatch(owner, 'set_chain_active', {
    templateId: DISPATCH,
    active: true,
  });

  // ── Run one item through each chain ─────────────────────────────────────
  const submit = async (formId: string, payload: Record<string, unknown>) => {
    const [row] = await db
      .insert(opsFormSubmissions)
      .values({
        organizationId: ORG,
        formId,
        payload,
        submittedBy: people.Owner,
      })
      .returning();
    await engine.handleSubmission({
      organizationId: ORG,
      formId,
      submissionId: row.id,
      actorId: people.Owner,
      at: new Date(),
    } as any);
    return row;
  };
  const job = await submit(JOB, { job_no: 'J-1' });
  const order = await submit(ORDER, { order_no: 'O-77' });
  const instances = await db
    .select()
    .from(processInstances)
    .where(eq(processInstances.organizationId, ORG));
  check(
    'each start form starts only its own chain',
    instances.length === 2 &&
      instances.some((i: any) => i.templateId === factory.id) &&
      instances.some((i: any) => i.templateId === DISPATCH),
    instances.map((i: any) => i.templateId),
  );

  const raviWork = await work.myWork(ORG, people.Ravi, 'agent');
  const cut = raviWork.tasks.find((t: any) => t.stepName === 'Cutting');
  check('Ravi gets Cutting from the Factory chain', !!cut, raviWork.tasks);
  check('card names its chain', cut?.chainName === 'Factory', cut?.chainName);
  check(
    'card carries the chain groups',
    !!cut && cut.groupIds.includes(factoryG.id),
    cut?.groupIds,
  );
  check(
    'my-work lists the groups in use',
    raviWork.groups.some((g: any) => g.name === 'Factory › Cutting'),
    raviWork.groups,
  );

  // A second doer added to a step later sees its task already waiting.
  const cuttingStep = f.steps.find((s) => s.key === 'cutting')!;
  await templatesSvc.updateStep(ORG, factory.id, cuttingStep.id, {
    assigneeUserIds: [people.Ravi, people.Meena],
  });
  const shared = await work.myWork(ORG, people.Meena, 'agent');
  check(
    'Meena added to Cutting sees the waiting Cutting task',
    shared.tasks.some((t: any) => t.stepName === 'Cutting'),
    shared.tasks.map((t: any) => t.stepName),
  );
  check(
    'Ravi still sees it too',
    (await work.myWork(ORG, people.Ravi, 'agent')).tasks.some(
      (t: any) => t.stepName === 'Cutting',
    ),
  );
  await templatesSvc.updateStep(ORG, factory.id, cuttingStep.id, {
    assigneeUserIds: [people.Ravi],
  });
  check(
    'Meena removed again: the task leaves her list',
    !(await work.myWork(ORG, people.Meena, 'agent')).tasks.some(
      (t: any) => t.stepName === 'Cutting',
    ),
  );

  const meenaWork = await work.myWork(ORG, people.Meena, 'agent');
  const load = meenaWork.tasks.find((t: any) => t.stepName === 'Load truck');
  check(
    'Meena gets Load truck from the Dispatch chain',
    !!load,
    meenaWork.tasks,
  );
  check(
    'dispatch card is in Logistics',
    !!load?.groupIds.includes(logisticsG.id),
  );

  // Step forms move only their own chain.
  await submit(CUT, { job: { value: 'J-1', submissionId: job.id } });
  const meenaAfter = await work.myWork(ORG, people.Meena, 'agent');
  check(
    'Cutting done opens Packing for Meena (Factory chain moved)',
    meenaAfter.tasks.some((t: any) => t.stepName === 'Packing'),
    meenaAfter.tasks.map((t: any) => t.stepName),
  );
  check(
    'Dispatch task untouched',
    meenaAfter.tasks.some((t: any) => t.stepName === 'Load truck'),
  );
  await submit(LOADED, { order_no: 'O-77' });
  const [orderInst] = await db
    .select()
    .from(processInstances)
    .where(eq(processInstances.subjectSubmissionId, order.id));
  check(
    'Truck loaded finishes the Dispatch item',
    orderInst.status === 'done',
    orderInst.status,
  );

  // ── Board per chain ─────────────────────────────────────────────────────
  const b1 = await boardSvc.board(ORG, 'owner', 'english', factory.id);
  const b2 = await boardSvc.board(ORG, 'owner', 'english', DISPATCH);
  check('board lists both chains', b1.chains.length === 2);
  check(
    'board shows the picked chain',
    b1.template?.name === 'Factory' && b2.template?.name === 'Dispatch',
  );
  check(
    'factory board has only its steps',
    b1.steps.map((s: any) => s.name).join(',') === 'Cutting,Packing',
    b1.steps.map((s: any) => s.name),
  );
  await refused('board with a chain from nowhere', () =>
    boardSvc.board(
      ORG,
      'owner',
      'english',
      '00000000-0000-0000-0000-000000000000',
    ),
  );

  // ── Delete rules ────────────────────────────────────────────────────────
  await refused('an ON chain cannot be deleted', () =>
    templatesSvc.deleteTemplate(ORG, factory.id),
  );
  await templatesSvc.updateTemplate(ORG, factory.id, { active: false });
  const why = await refused(
    'a chain with running items cannot be deleted',
    () => templatesSvc.deleteTemplate(ORG, factory.id),
  );
  check('the refusal says how many are running', why.includes('1'), why);
  await mcp.dispatch(owner, 'set_chain_active', {
    templateId: DISPATCH,
    active: false,
  });
  await mcp.dispatch(owner, 'delete_chain', {
    templateId: DISPATCH,
    confirm: true,
  });
  const left = await templatesSvc.listTemplates(ORG);
  check(
    'finished, OFF chain deleted',
    left.length === 1 && left[0].id === factory.id,
  );

  // ── Checklist groups + deleting a group ─────────────────────────────────
  const cl = await checklistSvc.create(ORG, people.Owner, 'owner', {
    title: 'Clean the saw',
    doerUserId: people.Ravi,
    frequency: { kind: 'daily', time: '10:00' },
    groupIds: [cuttingG.id],
  });
  check('checklist keeps its groups', cl.groupIds?.[0] === cuttingG.id, cl);
  const listed = await groupsSvc.list(ORG);
  const cuttingRow = listed.find((g) => g.id === cuttingG.id)!;
  check(
    'group counts its chains and checklists',
    cuttingRow.chains === 1 && cuttingRow.checklists === 1,
    cuttingRow,
  );
  await mcp.dispatch(owner, 'delete_work_group', {
    id: factoryG.id,
    confirm: true,
  });
  const fAfter = await templatesSvc.getTemplate(ORG, factory.id);
  check(
    'deleted group leaves the chain, other groups stay',
    !fAfter.groupIds.includes(factoryG.id) &&
      fAfter.groupIds.includes(cuttingG.id),
    fAfter.groupIds,
  );
  const after = await groupsSvc.list(ORG);
  const cuttingNow = after.find((g) => g.id === cuttingG.id)!;
  check(
    'its sub-group moves up a level',
    cuttingNow.parentId === null && cuttingNow.path === 'Cutting',
    cuttingNow,
  );
  const status = await work.status(ORG);
  check('status counts the org as active (checklist)', status.active === true);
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
  await db.delete(workGroups).where(eq(workGroups.organizationId, id));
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
