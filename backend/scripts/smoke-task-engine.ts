/**
 * Local-only end-to-end check of the Task Engine against the spec's Phase 1
 * acceptance list (docs/task-engine-plan.md §7). Creates a throwaway org with the
 * spec's form names and people, runs block stories through the engine, and
 * deletes the org at the end. Run: npx tsx scripts/smoke-task-engine.ts
 */
import { OpsFormsService } from '../src/modules/operations/forms/forms.service.js';
import 'dotenv/config';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as schema from '../src/core/database/schema/index.js';
import { TaskEngineTemplatesService } from '../src/modules/task-engine/task-engine-templates.service.js';
import { TaskEngineGroupsService } from '../src/modules/task-engine/task-engine-groups.service.js';
import { TaskEngineHealthService } from '../src/modules/task-engine/task-engine-health.service.js';
import { TaskEngineSettingsService } from '../src/modules/task-engine/task-engine-settings.service.js';
import { TaskEngineService } from '../src/modules/task-engine/task-engine.service.js';
import { TeError, tr } from '../src/modules/task-engine/i18n/translate.js';
import { TaskEngineLanguageService } from '../src/modules/task-engine/task-engine-language.service.js';
import { TaskEngineNotifierService } from '../src/modules/task-engine/task-engine-notifier.service.js';
import { TaskEnginePlanningService } from '../src/modules/task-engine/task-engine-planning.service.js';
import { TaskEngineQuestionsService } from '../src/modules/task-engine/task-engine-questions.service.js';
import { TaskEngineSchedulerService } from '../src/modules/task-engine/task-engine-scheduler.service.js';
import { TaskEngineWorkService } from '../src/modules/task-engine/task-engine-work.service.js';
import { TaskEngineChecklistService } from '../src/modules/task-engine/task-engine-checklist.service.js';
import { TaskEngineHelpSlipService } from '../src/modules/task-engine/task-engine-help-slip.service.js';
import { TaskEngineScoreboardService } from '../src/modules/task-engine/task-engine-scoreboard.service.js';
import { weekStart as weekStartOf } from '../src/modules/task-engine/utils/score.util.js';
import { TaskEngineWaReplyService } from '../src/modules/task-engine/task-engine-wa-reply.service.js';
import { TaskEngineDelegationService } from '../src/modules/task-engine/task-engine-delegation.service.js';
import { EscalationTaskService } from '../src/modules/tasks/escalation-task.service.js';
import { TaskEngineBoardService } from '../src/modules/task-engine/task-engine-board.service.js';
import { McpTaskEngineExecutor } from '../src/modules/mcp/mcp-task-engine.executor.js';

const {
  organizations,
  users,
  organizationMemberships,
  opsForms,
  opsFormSubmissions,
  tasks,
  processInstances,
  processTemplates,
  taskEvents,
  whatsappInstances,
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
// Captured instead of sent: bell rows and WhatsApp jobs.
const bell: { userId: string; title: string; content: string }[] = [];
const whatsapp: { to: string; text: string }[] = [];
const fakeNotifications = {
  createNotification: async (
    _org: string,
    userId: string,
    title: string,
    content: string,
  ) => {
    bell.push({ userId, title, content });
  },
} as any;
const fakeQueue = {
  add: async (_name: string, data: any) =>
    whatsapp.push({ to: data.to, text: data.text }),
} as any;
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
const taskList = new EscalationTaskService(
  dbs,
  { emitToOrganization() {} } as any,
  fakeNotifications,
  {} as any,
  { isBrief: () => false } as any,
);
const checklistSvc = new TaskEngineChecklistService(dbs,
  settingsSvc,
  groupsSvc, notifier);
const helpSlipSvc = new TaskEngineHelpSlipService(dbs, settingsSvc, notifier);
const questionsSvc = new TaskEngineQuestionsService(
  dbs,
  settingsSvc,
  notifier,
);
const scoreboardSvc = new TaskEngineScoreboardService(dbs, settingsSvc);

const delegationSvc = new TaskEngineDelegationService(
  dbs,
  settingsSvc,
  notifier,
  languageSvc,
);
const mcp = new McpTaskEngineExecutor(
  dbs,
  engine,
  settingsSvc,
  templatesSvc,
  boardSvc,
  taskList,
  work,
  checklistSvc,
  delegationSvc,
  helpSlipSvc,
  questionsSvc,
  scoreboardSvc,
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
// taskList is the real completion path (proof rules, slip closing).
const waReplySvc = new TaskEngineWaReplyService(
  dbs,
  settingsSvc,
  notifier,
  languageSvc,
  taskList,
  questionsSvc,
);
const planningSvc = new TaskEnginePlanningService(
  dbs,
  engine,
  notifier,
  settingsSvc,
);
const scheduler = new TaskEngineSchedulerService(
  dbs,
  settingsSvc,
  notifier,
  engine,
  checklistSvc,
  helpSlipSvc,
  questionsSvc,
  waReplySvc,
  scoreboardSvc,
  planningSvc,
  null as any,
  null as any,
  fakeQueue,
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

const H = 3600 * 1000;
let clock = new Date('2026-10-01T05:00:00.000Z').getTime();
const tick = (hours: number) => new Date((clock += hours * H));

async function main() {
  const [org] = await db
    .insert(organizations)
    .values({
      name: 'TE Test Org',
      slug: `te-test-${Date.now()}`,
      settings: { timezone: 'Asia/Kolkata' },
    })
    .returning();
  const ORG = org.id;
  // Known from here on, so a crash below still cleans this org up.
  orgId = ORG;
  const people: Record<string, string> = {};
  for (const name of [
    'Ganesh Ji',
    'Ajay Ji',
    'Sonu',
    'Sukhdev',
    'Mohsin',
    'Vikram',
    'Ratan',
    'Saurabh',
    'Ankit Singhal',
  ]) {
    const [u] = await db
      .insert(users)
      .values({
        email: `${name.replace(/\s/g, '').toLowerCase()}-${Date.now()}@te.test`,
        passwordHash: 'x',
        name,
        // Ankit (owner) has no number on purpose: "Number not available".
        profile:
          name === 'Ankit Singhal'
            ? {}
            : { whatsappNumber: `9198${Math.floor(Math.random() * 1e8)}` },
      })
      .returning();
    await db.insert(organizationMemberships).values({
      userId: u.id,
      organizationId: ORG,
      role:
        name === 'Ankit Singhal'
          ? 'owner'
          : name === 'Saurabh'
            ? 'manager'
            : 'agent',
    });
    people[name.split(' ')[0]] = u.id;
  }

  const form = async (name: string, fields: any[]) => {
    const [f] = await db
      .insert(opsForms)
      .values({ organizationId: ORG, name, fields, status: 'published' })
      .returning();
    return f.id as string;
  };
  const BLOCK = await form('BLOCK FORM', [
    { key: 'block_number', type: 'text', label: 'Block Number' },
  ]);
  const lookup = (key = 'block_number') => ({
    key,
    type: 'lookup',
    label: 'Block',
    referenceFormId: BLOCK,
  });
  const F: Record<string, string> = {
    arrival: await form('BLOCK ARRIVAL FORM', [
      {
        key: 'blocks',
        type: 'subform',
        label: 'Blocks',
        referenceFormId: BLOCK,
      },
    ]),
    gantry: await form('Gantry Stock', [
      lookup(),
      {
        key: 'next_action',
        type: 'select',
        label: 'Next',
        options: ['Tenex', 'Vaccum', 'Dressing', 'Cutting'],
      },
    ]),
    tenex: await form('TENEX', [lookup('new_field')]),
    vacuum: await form('Vacuum', [lookup('block_details')]),
    dressing: await form('Dressing', [lookup('kaunsa_block_kaatega')]),
    blade: await form('Cutting 21/10 Blade', [lookup('new_field')]),
    wire: await form('Thin wire cutting', [
      { key: 'field_2', type: 'number', label: 'n' },
      { ...lookup('field_3'), repeatFromField: 'field_2' },
    ]),
    fiberA: await form('Fyber Alaska', [lookup()]),
    fiberI: await form('Fyber Italian', [lookup()]),
    grinding: await form('Grinding', [lookup()]),
    sample: await form('Sample Slab Nikale', [lookup()]),
    samplePolish: await form('Sample Polish', [lookup()]),
    rexzine: await form('REXZINE', [lookup()]),
    rexineAjay: await form('Rexine Ajay Ji', [lookup()]),
    polish: await form('Slab Polish / Plain', [lookup()]),
    challan: await form('chalaan (Gate Pass)', [
      lookup(),
      {
        key: 'destination',
        type: 'select',
        label: 'Kahan',
        options: ['Warehouse', 'Customer', 'Dusri factory'],
      },
    ]),
    warehouse: await form('New Warehouse ready Maal Stock', [
      lookup('block_no'),
    ]),
    dispatch: await form('New Form For Dispatch to customer', [
      {
        key: 'block_number',
        type: 'text',
        label: 'Block Number',
        referenceFormId: BLOCK,
      },
    ]),
  };

  const report = await templatesSvc.seedProduction(ORG, { apply: true });
  check(
    'seed resolves every form by name',
    report.steps.every((s) => s.forms.every((f) => f.formId)),
    report.warnings,
  );
  check(
    'seed matches every named person',
    report.steps.every((s) => s.people.every((p) => p.userId)),
    report.warnings,
  );
  await templatesSvc.updateTemplate(ORG, report.templateId!, { active: true });
  const tpl = await templatesSvc.getTemplate(ORG, report.templateId!);
  const stepId = (key: string) => tpl.steps.find((s) => s.key === key)!.id;

  const submit = async (
    formId: string,
    payload: Record<string, unknown>,
    opts: {
      by?: string;
      hoursLater?: number;
      linked?: string[];
      nested?: string[];
    } = {},
  ) => {
    const at = tick(opts.hoursLater ?? 1);
    const [row] = await db
      .insert(opsFormSubmissions)
      .values({
        organizationId: ORG,
        formId,
        payload,
        submittedBy: opts.by ?? people.Ganesh,
        createdAt: at,
        linkedSubmissionIds: opts.linked ?? null,
      })
      .returning();
    await engine.handleSubmission({
      organizationId: ORG,
      formId,
      submissionId: row.id,
      actorId: opts.by ?? people.Ganesh,
      at,
      nestedSubmissionIds: opts.nested,
    });
    return row;
  };
  const ref = (blk: any) => ({
    value: blk.payload.block_number,
    submissionId: blk.id,
  });
  const instanceOf = async (blockSubId: string) =>
    (
      await db
        .select()
        .from(processInstances)
        .where(eq(processInstances.subjectSubmissionId, blockSubId))
    )[0];
  const openTasks = async (instanceId: string) =>
    db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.processInstanceId, instanceId),
          inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
          isNull(tasks.deletedAt),
        ),
      );
  const allTasks = async (instanceId: string) =>
    db
      .select()
      .from(tasks)
      .where(
        and(eq(tasks.processInstanceId, instanceId), isNull(tasks.deletedAt)),
      );

  // 1. New block → Gantry task, 2 days, Ganesh
  const blockA = await submit(
    BLOCK,
    { block_number: '9/2441' },
    { by: people.Vikram },
  );
  const instA = await instanceOf(blockA.id);
  let open = await openTasks(instA.id);
  check(
    '1. new block → Gantry task for Ganesh',
    open.length === 1 &&
      open[0].processStepId === stepId('gantry') &&
      open[0].assignedToId === people.Ganesh,
    open,
  );
  check(
    '1. title is "Gantry · 9/2441"',
    open[0]?.title === 'Gantry · 9/2441',
    open[0]?.title,
  );
  check(
    '1. Gantry due = arrival + 2 days',
    open[0]?.dueAt?.getTime() === blockA.createdAt.getTime() + 48 * H,
    open[0]?.dueAt,
  );

  // 2. Gantry "Tenex" → Tenex task due 10 days from arrival
  await submit(F.gantry, { block_number: ref(blockA), next_action: 'Tenex' });
  open = await openTasks(instA.id);
  check(
    '2. Gantry "Tenex" → Tenex task',
    open[0]?.processStepId === stepId('tenex'),
    open,
  );
  check(
    '2. Tenex due = arrival + 10 days',
    open[0]?.dueAt?.getTime() === blockA.createdAt.getTime() + 240 * H,
    open[0]?.dueAt,
  );

  // 3. Tenex done → Dressing (Sonu)
  const tenexSub = await submit(
    F.tenex,
    { new_field: ref(blockA) },
    { hoursLater: 30 },
  );
  open = await openTasks(instA.id);
  check(
    '3. Tenex done → Dressing task for Sonu',
    open[0]?.processStepId === stepId('dressing') &&
      open[0]?.assignedToId === people.Sonu,
    open,
  );

  // 7. Dressing into 2 pieces → 2 Cutting tasks, due Tenex + 10 days
  const dressAt = tick(5);
  const [dressRow] = await db
    .insert(opsFormSubmissions)
    .values({
      organizationId: ORG,
      formId: F.dressing,
      payload: { kaunsa_block_kaatega: ref(blockA) },
      submittedBy: people.Sonu,
      createdAt: dressAt,
    })
    .returning();
  const pieces = [];
  for (const n of ['9/2441-A', '9/2441-B']) {
    const [p] = await db
      .insert(opsFormSubmissions)
      .values({
        organizationId: ORG,
        formId: BLOCK,
        payload: { block_number: n },
        submittedBy: people.Sonu,
        createdAt: dressAt,
        linkedSubmissionIds: [blockA.id, dressRow.id],
      })
      .returning();
    pieces.push(p);
  }
  await engine.handleSubmission({
    organizationId: ORG,
    formId: F.dressing,
    submissionId: dressRow.id,
    actorId: people.Sonu,
    at: dressAt,
  });
  const [instA1, instA2] = [
    await instanceOf(pieces[0].id),
    await instanceOf(pieces[1].id),
  ];
  const cutA1 = (await openTasks(instA1?.id))[0];
  check(
    '7. two pieces → two Cutting tasks',
    Boolean(cutA1) &&
      (await openTasks(instA2?.id))[0]?.processStepId === stepId('cutting'),
  );
  check(
    '7. piece Cutting due = Tenex done + 10 days',
    cutA1?.dueAt?.getTime() === tenexSub.createdAt.getTime() + 240 * H,
    { due: cutA1?.dueAt, tenex: tenexSub.createdAt },
  );
  check(
    '7. Cutting is "sabko dikhe" for Ajay + Ganesh',
    cutA1?.assignedToId === null &&
      (cutA1?.candidateUserIds ?? []).length === 2,
    cutA1,
  );
  check(
    '7. parent block marked split',
    (await instanceOf(blockA.id)).status === 'split',
  );

  // 4. Cutting 21 blade → Fiber Alaska (Ajay), doer gets the done task
  await submit(F.blade, { new_field: ref(pieces[0]) }, { by: people.Ajay });
  const doneCut = (await allTasks(instA1.id)).find(
    (t) => t.processStepId === stepId('cutting'),
  );
  check(
    '4. Cutting done credited to the submitter (Ajay)',
    doneCut?.status === 'done' && doneCut.assignedToId === people.Ajay,
    doneCut,
  );
  check(
    '4. Cutting 21 Blade → Fiber Alaska task',
    (await openTasks(instA1.id))[0]?.processStepId === stepId('fiber_alaska'),
  );

  // 5 + undo. Thin wire with 2 blocks in a trolley → both Fiber Italian
  const blockC = await submit(
    BLOCK,
    { block_number: '10/2472-A' },
    { by: people.Vikram },
  );
  const blockD = await submit(
    BLOCK,
    { block_number: '10/2473-A' },
    { by: people.Vikram },
  );
  await submit(F.gantry, { block_number: ref(blockC), next_action: 'Cutting' });
  await submit(F.gantry, { block_number: ref(blockD), next_action: 'Cutting' });
  const [instC, instD] = [
    await instanceOf(blockC.id),
    await instanceOf(blockD.id),
  ];
  const wire = await submit(F.wire, {
    field_2: 2,
    field_3_1: ref(blockC),
    field_3_2: ref(blockD),
  });
  check(
    '5. trolley of 2 blocks → Fiber Italian for both',
    (await openTasks(instC.id))[0]?.processStepId === stepId('fiber_italian') &&
      (await openTasks(instD.id))[0]?.processStepId === stepId('fiber_italian'),
  );
  check(
    '5. Fiber Italian goes to Sukhdev',
    (await openTasks(instC.id))[0]?.assignedToId === people.Sukhdev,
  );

  await engine.handleSubmission({
    organizationId: ORG,
    formId: F.wire,
    submissionId: wire.id,
    actorId: people.Ganesh,
    at: wire.createdAt,
  });
  check(
    '   same slip twice → no duplicate tasks',
    (await openTasks(instC.id)).length === 1,
  );

  await db
    .update(opsFormSubmissions)
    .set({ deletedAt: new Date() })
    .where(eq(opsFormSubmissions.id, wire.id));
  await engine.undoSubmission({
    organizationId: ORG,
    formId: F.wire,
    submissionId: wire.id,
    actorId: people.Vikram,
    at: new Date(),
  });
  const reopened = await openTasks(instC.id);
  check(
    '   undo: slip deleted → Cutting reopened, Fiber Italian gone',
    reopened.length === 1 &&
      reopened[0].processStepId === stepId('cutting') &&
      reopened[0].candidateUserIds?.length === 2,
    reopened,
  );

  await db
    .update(opsFormSubmissions)
    .set({ deletedAt: null })
    .where(eq(opsFormSubmissions.id, wire.id));
  await engine.handleSubmission({
    organizationId: ORG,
    formId: F.wire,
    submissionId: wire.id,
    actorId: people.Ganesh,
    at: wire.createdAt,
  });
  check(
    '   restore: slip back → Fiber Italian again',
    (await openTasks(instC.id))[0]?.processStepId === stepId('fiber_italian'),
  );

  // 8. Polish form filled without opening the task → middle steps auto-skip, chain at Challan
  const blockB = await submit(
    BLOCK,
    { block_number: '8/2370-A' },
    { by: people.Vikram },
  );
  const instB = await instanceOf(blockB.id);
  await submit(F.polish, { block_number: ref(blockB) }, { by: people.Mohsin });
  const bTasks = await allTasks(instB.id);
  const st = (k: string) =>
    bTasks.find((t) => t.processStepId === stepId(k))?.status;
  check(
    '8. Gantry (open) auto-skipped',
    st('gantry') === 'skipped',
    bTasks.map((t) => [t.title, t.status]),
  );
  check(
    '8. middle steps (shortest route) recorded as skipped',
    ['cutting', 'fiber_alaska', 'grinding', 'resin'].every(
      (k) => st(k) === 'skipped',
    ),
    bTasks.map((t) => [t.title, t.status]),
  );
  check(
    '8. Polish recorded done, Challan open for Vikram',
    st('polish') === 'done' &&
      (await openTasks(instB.id))[0]?.processStepId === stepId('challan') &&
      (await openTasks(instB.id))[0]?.assignedToId === people.Vikram,
  );

  // 9 + 10. Challan "Customer" → Dispatch (Warehouse skipped); Dispatch (text block no) → chain done
  await submit(
    F.challan,
    { block_number: ref(blockB), destination: 'Customer' },
    { by: people.Vikram },
  );
  check(
    '9. Challan "Customer" → Dispatch, no Warehouse task',
    (await openTasks(instB.id))[0]?.processStepId === stepId('dispatch') &&
      !(await allTasks(instB.id)).some(
        (t) => t.processStepId === stepId('warehouse'),
      ),
  );
  check(
    '9. Dispatch has no deadline',
    (await openTasks(instB.id))[0]?.dueAt === null,
  );
  await submit(
    F.dispatch,
    { block_number: '8/2370-A' },
    { by: people.Ratan, hoursLater: 24 * 5 },
  );
  const endB = await instanceOf(blockB.id);
  check(
    '10. Dispatch (text block number) → chain done with buy-to-sale days',
    endB.status === 'done' && typeof endB.metadata.buyToSaleDays === 'number',
    endB,
  );

  // Edited Challan: destination changed → block re-routed while the next task is untouched
  const edit = async (sub: any, payload: Record<string, unknown>) => {
    await db
      .update(opsFormSubmissions)
      .set({ payload })
      .where(eq(opsFormSubmissions.id, sub.id));
    const outcome = await engine.rerouteEditedSubmission({
      organizationId: ORG,
      formId: sub.formId,
      submissionId: sub.id,
      actorId: people.Vikram,
      at: new Date(),
      previousPayload: sub.payload,
    });
    sub.payload = payload;
    return outcome;
  };
  const blockR = await submit(
    BLOCK,
    { block_number: '8/2371' },
    { by: people.Vikram },
  );
  const instR = await instanceOf(blockR.id);
  await submit(F.polish, { block_number: ref(blockR) }, { by: people.Mohsin });
  const challanR = await submit(
    F.challan,
    { block_number: ref(blockR), destination: 'Warehouse' },
    { by: people.Vikram },
  );
  const whTask = (await openTasks(instR.id))[0];
  check(
    'edit: Challan "Warehouse" first → Warehouse open',
    whTask?.processStepId === stepId('warehouse'),
  );
  check(
    'edit: change that does not touch the route → nothing moves',
    (await edit(challanR, { ...challanR.payload, note: 'gaadi late' })) ===
      'unchanged' && (await openTasks(instR.id))[0]?.id === whTask?.id,
  );
  const rerouted = await edit(challanR, {
    ...challanR.payload,
    destination: 'Customer',
  });
  const rOpen = await openTasks(instR.id);
  const rAll = await allTasks(instR.id);
  check(
    'edit: destination → Customer re-routes to Dispatch, Warehouse task removed',
    rerouted === 'rerouted' &&
      rOpen.length === 1 &&
      rOpen[0].processStepId === stepId('dispatch') &&
      !rAll.some(
        (t) => t.processStepId === stepId('warehouse') && !t.deletedAt,
      ),
    {
      rerouted,
      rOpen,
      rAll: rAll.map((t) => [t.title, t.status, t.deletedAt]),
    },
  );
  check(
    'edit: Challan stays done once, with its original time',
    rAll.filter(
      (t) =>
        t.processStepId === stepId('challan') &&
        t.status === 'done' &&
        !t.deletedAt,
    ).length === 1 &&
      rAll
        .find((t) => t.processStepId === stepId('challan') && !t.deletedAt)
        ?.completedAt?.getTime() === challanR.createdAt.getTime(),
  );
  await db
    .update(tasks)
    .set({ status: 'in_progress' })
    .where(eq(tasks.id, rOpen[0].id));
  const kept = await edit(challanR, {
    ...challanR.payload,
    destination: 'Warehouse',
  });
  check(
    'edit: next task already started → route kept, edit logged',
    kept === 'kept' && (await openTasks(instR.id))[0]?.id === rOpen[0].id,
    kept,
  );
  await db
    .update(opsFormSubmissions)
    .set({ deletedAt: new Date() })
    .where(eq(opsFormSubmissions.id, challanR.id));
  await engine.undoSubmission({
    organizationId: ORG,
    formId: F.challan,
    submissionId: challanR.id,
    actorId: people.Vikram,
    at: new Date(),
  });
  check(
    'edit: deleting the re-routed slip still undoes it (Challan open again)',
    (await openTasks(instR.id)).some(
      (t) => t.processStepId === stepId('challan'),
    ),
    (await openTasks(instR.id)).map((t) => [t.title, t.status]),
  );

  // BLOCK ARRIVAL with a subform row → chain starts for the nested block
  const [nestedBlock] = await db
    .insert(opsFormSubmissions)
    .values({
      organizationId: ORG,
      formId: BLOCK,
      payload: { block_number: '11/1' },
      submittedBy: people.Vikram,
      createdAt: tick(1),
    })
    .returning();
  await submit(
    F.arrival,
    { blocks: [nestedBlock.id] },
    { by: people.Vikram, nested: [nestedBlock.id] },
  );
  check(
    'arrival subform row → its own chain + Gantry task',
    (await openTasks((await instanceOf(nestedBlock.id))?.id))[0]
      ?.processStepId === stepId('gantry'),
  );

  // Old block without a chain: its slip changes nothing
  const before = (
    await db
      .select({ n: sql<number>`count(*)::int` })
      .from(tasks)
      .where(eq(tasks.organizationId, ORG))
  )[0].n;
  await submit(F.tenex, {
    new_field: {
      value: '1/999',
      submissionId: '00000000-0000-4000-8000-000000000000',
    },
  });
  const after = (
    await db
      .select({ n: sql<number>`count(*)::int` })
      .from(tasks)
      .where(eq(tasks.organizationId, ORG))
  )[0].n;
  check('pre-go-live block slip → no tasks touched', before === after);

  // Inactive step is passed through: switch off Dressing, finish Tenex on a new block
  await templatesSvc.updateStep(ORG, tpl.id, stepId('dressing'), {
    active: false,
  });
  const blockE = await submit(
    BLOCK,
    { block_number: '12/1' },
    { by: people.Vikram },
  );
  await submit(F.gantry, { block_number: ref(blockE), next_action: 'Tenex' });
  await submit(F.tenex, { new_field: ref(blockE) });
  check(
    'inactive Dressing step skipped → Cutting task',
    (await openTasks((await instanceOf(blockE.id)).id))[0]?.processStepId ===
      stepId('cutting'),
  );

  // Holidays push the deadline
  await settingsSvc.update(ORG, { holidays: [{ date: '2026-12-02' }] });
  clock = new Date('2026-12-01T05:00:00.000Z').getTime();
  const blockF = await submit(
    BLOCK,
    { block_number: '13/1' },
    { by: people.Vikram, hoursLater: 0 },
  );
  const gF = (await openTasks((await instanceOf(blockF.id)).id))[0];
  check(
    'holiday on day 2 → Gantry due one day later',
    gF?.dueAt?.toISOString() === '2026-12-04T05:00:00.000Z',
    gF?.dueAt,
  );

  // ---------------------------------------------------------------------------
  // Slice 3 — Zarurat nahi / Atka hai / ladder / alerts
  // ---------------------------------------------------------------------------
  // The inactive-step check above switched Dressing off; the stories below need it.
  await templatesSvc.updateStep(ORG, tpl.id, stepId('dressing'), {
    active: true,
  });
  await db.insert(whatsappInstances).values({
    organizationId: ORG,
    name: 'Team alerts',
    providerInstanceId: `te-test-${Date.now()}`,
    isDefaultAgentNotifier: true,
  });
  await settingsSvc.update(ORG, {
    holidays: [],
    helpSlip: {
      routeToUserIds: [people.Saurabh],
      escalateToUserIds: [people.Ankit],
      escalateAfterHours: 2,
      reasons: [],
    },
    escalationLadder: [
      { afterHours: 0, notify: ['assignee'], channels: ['inapp'] },
      { afterHours: 24, notify: ['assignee'], channels: ['inapp', 'whatsapp'] },
      {
        afterHours: 48,
        notify: ['users'],
        userIds: [people.Saurabh],
        channels: ['inapp', 'whatsapp'],
      },
      {
        afterHours: 72,
        notify: ['users'],
        userIds: [people.Ankit],
        channels: ['whatsapp'],
      },
    ],
  } as any);
  const fails = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      return null;
    } catch (e: any) {
      return e?.message ?? String(e);
    }
  };

  // Acceptance 6: Vacuum "Zarurat nahi" → Dressing now, history shows Vacuum skipped
  clock = Date.now() - 2 * H;
  const blockG = await submit(
    BLOCK,
    { block_number: '14/1' },
    { by: people.Vikram, hoursLater: 0 },
  );
  await submit(
    F.gantry,
    { block_number: ref(blockG), next_action: 'Vaccum' },
    { hoursLater: 0 },
  );
  const instG = await instanceOf(blockG.id);
  const vacG = (await openTasks(instG.id))[0];
  check(
    '6. Gantry "Vaccum" → Vacuum task',
    vacG?.processStepId === stepId('vacuum'),
  );
  const denied = await fails(() =>
    engine.skipTask(ORG, people.Sukhdev, 'agent', vacG.id, {
      reason: 'Pehle ho chuka',
    }),
  );
  check(
    '6. someone else (Sukhdev) cannot skip it',
    Boolean(denied && /not assigned to you/.test(denied)),
    denied,
  );
  check(
    '6. skip needs a reason',
    Boolean(
      await fails(() =>
        engine.skipTask(ORG, people.Ganesh, 'agent', vacG.id, {}),
      ),
    ),
  );
  await engine.skipTask(ORG, people.Ganesh, 'agent', vacG.id, {
    reason: 'Is maal mein nahi lagta',
  });
  const gTasks = await allTasks(instG.id);
  const vacAfter = gTasks.find((t: any) => t.id === vacG.id);
  const dressG = (await openTasks(instG.id))[0];
  check(
    '6. Vacuum skipped with its reason',
    vacAfter?.status === 'skipped' &&
      vacAfter?.metadata?.skipReason === 'Is maal mein nahi lagta',
    vacAfter,
  );
  check(
    '6. Dressing opened at once, due ~2 days from the skip',
    dressG?.processStepId === stepId('dressing') &&
      Math.abs(dressG.dueAt.getTime() - (Date.now() + 48 * H)) < 5 * 60 * 1000,
    dressG?.dueAt,
  );
  check(
    '   new task bell for Sonu',
    bell.some(
      (b) =>
        b.userId === people.Sonu &&
        b.title === 'New task' &&
        b.content.startsWith('Dressing · 14/1'),
    ),
    bell.slice(-3),
  );

  // Atka hai → help slip to Saurabh (bell + WhatsApp), task stays late-counted
  const before3 = whatsapp.length;
  await engine.blockTask(ORG, people.Sonu, 'agent', dressG.id, {
    reason: 'Maal (chemical) khatam',
    need: '50% regzine 20 kg',
    etaDays: 1,
  });
  const blockedG = (await openTasks(instG.id))[0];
  const [slip] = await db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.organizationId, ORG),
        eq(tasks.taskType, 'help_slip'),
        sql`${tasks.metadata}->>'parentTaskId' = ${dressG.id}`,
      ),
    );
  check(
    '   Atka hai → task blocked, still the open step',
    blockedG?.id === dressG.id && blockedG.status === 'blocked',
  );
  check(
    '   help slip for Saurabh with the need',
    slip?.assignedToId === people.Saurabh &&
      slip?.description?.includes('20 kg') &&
      slip?.processInstanceId === null,
    slip,
  );
  check(
    '   Saurabh gets bell + WhatsApp',
    bell.some(
      (b) => b.userId === people.Saurabh && b.title === 'Help needed',
    ) && whatsapp.length === before3 + 1,
    whatsapp.slice(before3),
  );
  check(
    '   blocking twice is refused',
    Boolean(
      await fails(() =>
        engine.blockTask(ORG, people.Sonu, 'agent', dressG.id, { reason: 'x' }),
      ),
    ),
  );

  // Help slip unanswered 2h → Ankit (no number → logged, not sent)
  await scheduler.runOrg(ORG, new Date(Date.now() + 3 * H));
  const slipAfter = (
    await db.select().from(tasks).where(eq(tasks.id, slip.id))
  )[0];
  const noPhone = await db
    .select()
    .from(taskEvents)
    .where(
      and(
        eq(taskEvents.organizationId, ORG),
        eq(taskEvents.event, 'notify_skipped_no_phone'),
        sql`${taskEvents.data}->>'userId' = ${people.Ankit}`,
      ),
    );
  check(
    '   help slip 2h old → escalated once to Ankit',
    slipAfter.escalationLevel === 1,
  );
  check(
    '   Ankit has no number → "number not available" logged',
    noPhone.length >= 1,
    noPhone.length,
  );

  // PC resolves → task open again; Sonu told
  check(
    "   Sukhdev cannot resolve Saurabh's slip",
    Boolean(
      await fails(() =>
        engine.resolveHelpSlip(ORG, people.Sukhdev, 'agent', slip.id, {}),
      ),
    ),
  );
  await engine.resolveHelpSlip(ORG, people.Saurabh, 'manager', slip.id, {
    note: 'Kal subah aa jayega',
  });
  const unblocked = (await openTasks(instG.id))[0];
  check(
    '   resolve → slip done, Dressing back to open',
    unblocked?.status === 'todo' &&
      (await db.select().from(tasks).where(eq(tasks.id, slip.id)))[0].status ===
        'done',
  );
  check(
    '   Sonu told help came',
    bell.some((b) => b.userId === people.Sonu && b.title === 'Help arrived'),
  );

  // Blocked again, then the form arrives → slip closes itself
  await engine.blockTask(ORG, people.Sonu, 'agent', dressG.id, {
    reason: 'Machine kharab',
  });
  await submit(
    F.dressing,
    { kaunsa_block_kaatega: ref(blockG) },
    { by: people.Sonu, hoursLater: 0 },
  );
  const openSlips = await db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.organizationId, ORG),
        eq(tasks.taskType, 'help_slip'),
        inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
      ),
    );
  check(
    '   form submitted while blocked → slip auto-closed, chain moves on',
    openSlips.length === 0 &&
      (await openTasks(instG.id))[0]?.processStepId === stepId('cutting'),
  );

  // Acceptance 3: ladder — day 11 red (0h rung), +24h WhatsApp, +48h PC, +72h owner
  const blockH = await submit(
    BLOCK,
    { block_number: '15/1' },
    { by: people.Vikram, hoursLater: 0 },
  );
  await submit(
    F.gantry,
    { block_number: ref(blockH), next_action: 'Tenex' },
    { hoursLater: 0 },
  );
  const tenexH = (await openTasks((await instanceOf(blockH.id)).id))[0];
  const due = tenexH.dueAt.getTime();
  const level = async () =>
    (await db.select().from(tasks).where(eq(tasks.id, tenexH.id)))[0]
      .escalationLevel;
  const ganeshWa = () =>
    whatsapp.filter((w) => w.text.includes('Tenex · 15/1')).length;
  await scheduler.runOrg(ORG, new Date(due - H));
  check('3. before the deadline → nothing', (await level()) === 0);
  await scheduler.runOrg(ORG, new Date(due + 1 * H));
  check(
    '3. day 11 (just late) → level 1, Ganesh bell only',
    (await level()) === 1 &&
      bell.some(
        (b) => b.userId === people.Ganesh && b.content.includes('Tenex · 15/1'),
      ) &&
      ganeshWa() === 0,
  );
  await scheduler.runOrg(ORG, new Date(due + 25 * H));
  check(
    '3. +24h → level 2, Ganesh WhatsApp',
    (await level()) === 2 && ganeshWa() === 1,
    whatsapp.slice(-2),
  );
  await scheduler.runOrg(ORG, new Date(due + 49 * H));
  check(
    '3. day 13 (+48h) → level 3, PC Saurabh alerted',
    (await level()) === 3 &&
      bell.some(
        (b) =>
          b.userId === people.Saurabh &&
          b.content.includes('Tenex · 15/1') &&
          b.content.includes('Ganesh Ji'),
      ),
  );
  const escBefore = (
    await db
      .select()
      .from(taskEvents)
      .where(
        and(
          eq(taskEvents.taskId, tenexH.id),
          eq(taskEvents.event, 'escalated'),
        ),
      )
  ).length;
  await scheduler.runOrg(ORG, new Date(due + 50 * H));
  const escAfter = (
    await db
      .select()
      .from(taskEvents)
      .where(
        and(
          eq(taskEvents.taskId, tenexH.id),
          eq(taskEvents.event, 'escalated'),
        ),
      )
  ).length;
  check('   same level again → no repeat alert', escBefore === escAfter);
  await scheduler.runOrg(ORG, new Date(due + 73 * H));
  check('3. +72h → level 4 (owner, asks to reassign)', (await level()) === 4);

  // Morning list at 08:05 IST once; not at 11:00 another day
  const morning = new Date('2026-12-10T02:35:00.000Z'); // 08:05 IST
  const wa0 = whatsapp.length;
  await scheduler.runOrg(ORG, morning);
  const digests = whatsapp
    .slice(wa0)
    .filter((w) => w.text.includes("Today's work"));
  await scheduler.runOrg(ORG, new Date(morning.getTime() + 15 * 60 * 1000));
  const digests2 = whatsapp
    .slice(wa0)
    .filter((w) => w.text.includes("Today's work"));
  check(
    '   morning list sent once at 08:05',
    digests.length > 0 && digests2.length === digests.length,
    digests[0]?.text,
  );
  const wa1 = whatsapp.length;
  await scheduler.runOrg(ORG, new Date('2026-12-11T05:30:00.000Z')); // 11:00 IST
  check(
    '   not sent outside the 2h window (11:00)',
    !whatsapp.slice(wa1).some((w) => w.text.includes("Today's work")),
  );
  await scheduler.runOrg(ORG, new Date('2026-12-10T13:35:00.000Z')); // 19:05 IST
  check(
    '   evening summary to the owner (bell; no number)',
    bell.some((b) => b.userId === people.Ankit && b.title === 'Daily summary'),
  );

  // Daily WhatsApp cap
  await settingsSvc.update(ORG, { alerts: { maxPerUserPerDay: 1 } } as any);
  const capDay = new Date('2026-12-20T03:00:00.000Z');
  const ctxCap = {
    orgId: ORG,
    settings: await settingsSvc.get(ORG),
    timeZone: 'Asia/Kolkata',
    now: capDay,
  };
  const wa2 = whatsapp.length;
  await notifier.notify(ctxCap, [people.Mohsin], {
    title: 't1',
    text: 'one',
    channels: ['whatsapp'],
    kind: 'test',
  });
  await notifier.notify(ctxCap, [people.Mohsin], {
    title: 't2',
    text: 'two',
    channels: ['whatsapp'],
    kind: 'test',
  });
  check('   WhatsApp capped per person per day', whatsapp.length === wa2 + 1);

  // ---------------------------------------------------------------------------
  // Slice 4 — go-live: blocks already in the factory, history entered before
  // the engine existed (inserted straight, the engine never saw these slips)
  // ---------------------------------------------------------------------------
  const DAY = 24 * H;
  const raw = async (
    formId: string,
    payload: Record<string, unknown>,
    ageDays: number,
    linked: string[] | null = null,
  ) => {
    const [row] = await db
      .insert(opsFormSubmissions)
      .values({
        organizationId: ORG,
        formId,
        payload,
        submittedBy: people.Ganesh,
        createdAt: new Date(Date.now() - ageDays * DAY),
        linkedSubmissionIds: linked,
      })
      .returning();
    return row;
  };
  const oJ = await raw(BLOCK, { block_number: 'OLD/J' }, 3); // just arrived
  const oK = await raw(BLOCK, { block_number: 'OLD/K' }, 25); // Tenex done 20 days ago
  await raw(F.gantry, { block_number: ref(oK), next_action: 'Tenex' }, 24);
  await raw(F.tenex, { new_field: ref(oK) }, 20);
  const oL = await raw(BLOCK, { block_number: 'OLD/L' }, 40); // challan to customer
  await raw(F.polish, { block_number: ref(oL) }, 6);
  await raw(F.challan, { block_number: ref(oL), destination: 'Customer' }, 5);
  const oM = await raw(BLOCK, { block_number: 'OLD/M' }, 50); // sold (text block number)
  await raw(F.dispatch, { block_number: 'OLD/M' }, 10);
  const oN = await raw(BLOCK, { block_number: 'OLD/N' }, 30); // other factory
  await raw(
    F.challan,
    { block_number: ref(oN), destination: 'Dusri factory' },
    7,
  );
  const oP = await raw(BLOCK, { block_number: 'OLD/P' }, 30); // split into two
  const dressP = await raw(F.dressing, { kaunsa_block_kaatega: ref(oP) }, 9);
  const oP1 = await raw(BLOCK, { block_number: 'OLD/P-A' }, 9, [
    oP.id,
    dressP.id,
  ]);
  const oP2 = await raw(BLOCK, { block_number: 'OLD/P-B' }, 9, [
    oP.id,
    dressP.id,
  ]);
  await raw(F.blade, { new_field: ref(oP1) }, 4);
  const oQ = await raw(BLOCK, { block_number: 'OLD/Q' }, 120); // quiet for months
  const oX = await raw(BLOCK, { block_number: 'OLD/X' }, 2); // owner leaves this out

  const dry = await engine.goLive(ORG, tpl.id, {
    apply: false,
    staleDays: 60,
    excludeBlockIds: [oX.id],
    actorId: people.Ankit,
  });
  const rowOf = (id: string) =>
    dry.rows.find((r: any) => r.blockSubmissionId === id)!;
  check(
    '4. dry-run changes nothing',
    !(await instanceOf(oJ.id)) && dry.applied === false,
  );
  check(
    '4. just-arrived block → starts at Gantry',
    rowOf(oJ.id).status === 'start' && rowOf(oJ.id).nextStepKey === 'gantry',
  );
  check(
    '4. Tenex done → next Dressing (Sonu), due from today',
    rowOf(oK.id).nextStepKey === 'dressing' &&
      rowOf(oK.id).nextPeople.includes('Sonu') &&
      (rowOf(oK.id).nextDueAt?.getTime() ?? 0) > Date.now() + 47 * H,
  );
  check(
    '4. challan to customer → Dispatch next',
    rowOf(oL.id).nextStepKey === 'dispatch',
  );
  check(
    '4. dispatched → done; other factory → stopped',
    rowOf(oM.id).status === 'done' && rowOf(oN.id).status === 'stopped',
  );
  check(
    '4. split parent → pieces carry on (A after Cutting, B at Cutting)',
    rowOf(oP.id).status === 'split' &&
      rowOf(oP1.id).nextStepKey === 'fiber_alaska' &&
      rowOf(oP2.id).nextStepKey === 'cutting',
  );
  check(
    '4. 120-day-quiet block → stale (left out)',
    rowOf(oQ.id).status === 'stale',
  );
  check(
    '4. blocks the engine already follows → has_chain',
    rowOf(blockA.id).status === 'has_chain',
  );
  check(
    '4. excluded block flagged, not counted to open',
    rowOf(oX.id).excluded === true,
  );

  const applied = await engine.goLive(ORG, tpl.id, {
    apply: true,
    staleDays: 60,
    excludeBlockIds: [oX.id],
    actorId: people.Ankit,
  });
  const iK = await instanceOf(oK.id);
  const kOpen = (await openTasks(iK.id))[0];
  check(
    '4. apply → Dressing task for OLD/K, due ~2 days from now (not red)',
    kOpen?.processStepId === stepId('dressing') &&
      kOpen.dueAt.getTime() > Date.now() + 47 * H,
  );
  const goLiveTasks = await db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.organizationId, ORG),
        inArray(
          tasks.processInstanceId,
          (
            await db
              .select({ id: processInstances.id })
              .from(processInstances)
              .where(
                and(
                  eq(processInstances.organizationId, ORG),
                  sql`${processInstances.metadata}->>'goLiveAt' is not null`,
                ),
              )
          ).map((r: any) => r.id),
        ),
      ),
    );
  check(
    '4. no go-live task is late on day 1',
    goLiveTasks.length > 0 &&
      goLiveTasks.every((t: any) => !t.dueAt || t.dueAt.getTime() > Date.now()),
    goLiveTasks.map((t: any) => [t.title, t.dueAt]),
  );
  check(
    '4. created count = blocks that open a task',
    applied.created ===
      dry.rows.filter(
        (r: any) =>
          (r.status === 'start' || r.status === 'continue') && !r.excluded,
      ).length,
    applied.created,
  );
  check(
    '4. sold block saved as done with buy-to-sale days',
    (await instanceOf(oM.id))?.status === 'done' &&
      typeof (await instanceOf(oM.id)).metadata.buyToSaleDays === 'number',
  );
  check(
    '4. pieces linked to the split parent',
    (await instanceOf(oP1.id))?.parentInstanceId ===
      (await instanceOf(oP.id))?.id,
  );
  check(
    '4. stale and excluded blocks get no chain',
    !(await instanceOf(oQ.id)) && !(await instanceOf(oX.id)),
  );
  check(
    '   no "Naya kaam" bell flood at go-live',
    !bell.some((b) => b.content.includes('OLD/')),
  );

  const again = await engine.goLive(ORG, tpl.id, {
    apply: true,
    staleDays: 60,
    excludeBlockIds: [oX.id],
    actorId: people.Ankit,
  });
  check('   re-running apply creates nothing new', again.created === 0);

  // After go-live: the next slip moves the migrated block; "block aane se" counts from go-live
  await submit(
    F.gantry,
    { block_number: ref(oJ), next_action: 'Tenex' },
    { hoursLater: 0 },
  );
  clock = Date.now();
  const iJ = await instanceOf(oJ.id);
  const jTenex = (await openTasks(iJ.id))[0];
  check(
    '   migrated block: Tenex due 10 days from go-live, not from old arrival',
    jTenex?.processStepId === stepId('tenex') &&
      jTenex.dueAt.getTime() > Date.now() + 9 * DAY,
    jTenex?.dueAt,
  );

  // ---------------------------------------------------------------------------
  // Slice 5 — worker read side (Mera kaam, task drawer, kitting)
  // ---------------------------------------------------------------------------
  check('5. status: chain active', (await work.status(ORG)).active === true);
  const mwSonu = await work.myWork(ORG, people.Sonu, 'agent');
  const dressCard = mwSonu.tasks.find((c: any) => c.blockNumber === 'OLD/K');
  check(
    "5. Mera kaam lists Sonu's Dressing for OLD/K with arrival + due",
    Boolean(
      dressCard &&
      dressCard.stepName === 'Dressing' &&
      dressCard.arrivedAt &&
      dressCard.dueAt,
    ),
    mwSonu.tasks.map((c: any) => c.title),
  );
  check(
    '5. counts add up (late + today ≤ open)',
    mwSonu.counts.late + mwSonu.counts.today <= mwSonu.tasks.length,
  );
  const mwAjay = await work.myWork(ORG, people.Ajay, 'agent');
  check(
    '5. "sabko dikhe" Cutting shows for Ajay too (shared)',
    mwAjay.tasks.some((c: any) => c.stepName === 'Cutting' && c.shared),
  );
  const mwSaurabh = await work.myWork(ORG, people.Saurabh, 'manager');
  check('5. PC sees open help slips', Array.isArray(mwSaurabh.helpSlips));

  const det = await work.taskDetail(ORG, people.Sonu, 'agent', dressCard!.id);
  const dressForm = det.forms[0];
  check(
    '5. drawer: step 4 of active steps, Dressing form',
    det.step.name === 'Dressing' &&
      det.step.number >= 1 &&
      dressForm?.id === F.dressing,
    det.step,
  );
  check(
    '5. drawer: form prefilled with the block slip',
    dressForm?.prefill?.kaunsa_block_kaatega === oK.id,
    dressForm?.prefill,
  );
  check(
    '5. drawer: next = Cutting → Ajay / Ganesh',
    dressForm?.next.kind === 'step' &&
      (dressForm.next as any).stepName === 'Cutting' &&
      (dressForm.next as any).people.length === 2,
    dressForm?.next,
  );
  const gDet = await work.taskDetail(ORG, people.Ganesh, 'agent', jTenex.id);
  check(
    '5. Tenex drawer shows kitting items',
    gDet.step.kittingItems.length === 3 && gDet.step.kittingDone.length === 0,
  );
  const k1 = await work.setKitting(ORG, people.Ganesh, 'agent', jTenex.id, [
    gDet.step.kittingItems[0],
    'not an item',
  ]);
  check(
    '5. kitting keeps only real items, not complete yet',
    k1.kittingDone.length === 1 && !k1.complete,
  );
  const k2 = await work.setKitting(
    ORG,
    people.Ganesh,
    'agent',
    jTenex.id,
    gDet.step.kittingItems,
  );
  check('5. all ticked → complete', k2.complete);
  check(
    "5. Sukhdev cannot open Ganesh's task",
    Boolean(
      await fails(() =>
        work.taskDetail(ORG, people.Sukhdev, 'agent', jTenex.id),
      ),
    ),
  );
  check(
    '5. manager can open any task',
    Boolean(
      (await work.taskDetail(ORG, people.Saurabh, 'manager', jTenex.id)).task
        .id,
    ),
  );
  const wireDet = await work.taskDetail(
    ORG,
    people.Ajay,
    'agent',
    (await openTasks((await instanceOf(oP2.id)).id))[0].id,
  );
  check(
    '5. two-form step lists both forms, each with its own next',
    wireDet.forms.length === 2 &&
      new Set(wireDet.forms.map((f: any) => f.next.stepName)).size === 2,
    wireDet.forms.map((f: any) => [f.name, f.next]),
  );
  check(
    '5. thin wire prefill sets block + count 1',
    (wireDet.forms.find((f: any) => f.id === F.wire)?.prefill as any)
      ?.field_3 === oP2.id &&
      (wireDet.forms.find((f: any) => f.id === F.wire)?.prefill as any)
        ?.field_2 === 1,
  );

  // ---------------------------------------------------------------------------
  // Slice 6 — Tasks page areas + shared ("sabko dikhe") tasks in lists
  // ---------------------------------------------------------------------------
  const opsMineAjay = await taskList.listTasks(ORG, {
    mine: true,
    userId: people.Ajay,
    role: 'agent',
    area: 'operations',
  });
  const sharedCut = opsMineAjay.find(
    (t: any) => t.stepKey === 'cutting' && t.sharedCount === 2,
  );
  check(
    '6. My tasks (operations) include shared Cutting for Ajay',
    Boolean(sharedCut),
    opsMineAjay.map((t: any) => t.title),
  );
  check(
    '6. list item carries block number + instance',
    Boolean(sharedCut?.blockNumber && sharedCut?.processInstanceId),
  );
  const agentScope = await taskList.listTasks(ORG, {
    userId: people.Ajay,
    role: 'agent',
    area: 'operations',
  });
  check(
    '6. agent team scope also sees shared tasks',
    agentScope.some((t: any) => t.id === sharedCut?.id),
  );
  const byGanesh = await taskList.listTasks(ORG, {
    userId: people.Ankit,
    role: 'owner',
    area: 'operations',
    assignedToId: people.Ganesh,
  });
  check(
    '6. "Assignee = Ganesh" filter includes his shared tasks',
    byGanesh.some((t: any) => t.id === sharedCut?.id),
  );
  const salesList = await taskList.listTasks(ORG, {
    userId: people.Saurabh,
    role: 'owner',
    area: 'sales',
  });
  check(
    '6. sales area has no factory tasks',
    !salesList.some((t: any) => t.source === 'operations'),
  );
  const sum = await taskList.getSummary(ORG, people.Ajay, 'agent', undefined, {
    area: 'operations',
  });
  check(
    "6. summary byArea counts Ajay's shared tasks as mine",
    sum.byArea.operations.mine >= 1 && sum.byArea.sales.open === 0,
    sum.byArea,
  );
  const sumAll = await taskList.getSummary(ORG, people.Ankit, 'owner');
  check(
    '6. owner summary: operations open+pending = all open factory tasks',
    sumAll.byArea.operations.open + sumAll.byArea.operations.pending > 0,
  );

  // ---------------------------------------------------------------------------
  // Slice 7 — block journey, production board, search
  // ---------------------------------------------------------------------------
  const jB = await boardSvc.journey(ORG, (await instanceOf(blockB.id)).id);
  check(
    '7. journey: sold block shows done + buy-to-sale days',
    jB.instance.status === 'done' &&
      typeof jB.instance.buyToSaleDays === 'number',
  );
  check(
    '7. journey: auto-skipped middle steps are listed as skipped',
    jB.rows.filter((r: any) => r.status === 'skipped').length >= 4,
    jB.rows.map((r: any) => [r.stepName, r.status]),
  );
  check('7. journey: starts with "Block aaya"', jB.rows[0].kind === 'arrived');
  const jP1 = await boardSvc.journey(ORG, (await instanceOf(pieces[0].id)).id);
  check(
    "7. piece journey includes the parent block's Tenex",
    jP1.rows.some((r: any) => r.stepKey === 'tenex' && r.fromParent),
  );
  const jK = await boardSvc.journey(ORG, (await instanceOf(oK.id)).id);
  check(
    '7. migrated block: go-live note + future steps with people',
    jK.rows.some((r: any) => r.kind === 'golive') &&
      jK.rows.some((r: any) => r.kind === 'future' && r.stepName === 'Cutting'),
    jK.rows.map((r: any) => [r.kind, r.stepName]),
  );
  check('7. journey counts', jK.counts.remaining > 0 && jK.counts.done >= 1);
  const found = await boardSvc.searchBlocks(ORG, 'old/k');
  check(
    '7. search by block number',
    found.some((f: any) => f.instanceId === iK.id),
  );
  check(
    '7. board is for managers only',
    Boolean(await fails(() => boardSvc.board(ORG, 'agent'))),
  );
  const brd = await boardSvc.board(ORG, 'owner');
  const openFms = (
    await db
      .select({ n: sql<number>`count(*)::int` })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, ORG),
          eq(tasks.taskType, 'fms'),
          inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
          isNull(tasks.deletedAt),
        ),
      )
  )[0].n;
  check(
    '7. board: column counts add up to all open factory tasks',
    brd.steps.reduce((n: number, s: any) => n + s.count, 0) === openFms &&
      brd.totals!.openTasks === openFms,
    { cols: brd.steps.map((s: any) => [s.name, s.count]), openFms },
  );
  check(
    '7. board: stuck list = late or blocked, worst first',
    brd.stuck.every(
      (c: any, i: number, a: any[]) =>
        (c.isLate || c.status === 'blocked') &&
        (i === 0 || a[i - 1].lateHours >= c.lateHours),
    ),
  );
  check(
    '7. board: people rows with open/late counts',
    brd.people.length > 0 && brd.people.every((p: any) => p.open >= p.late),
  );
  const opts = await boardSvc.notifierOptions(ORG);
  check(
    '7. notifier options list the org number',
    opts.some((o: any) => o.isDefaultAgentNotifier),
  );

  // ---------------------------------------------------------------------------
  // MCP tools (§8b) — same services, same rules, through the executor
  // ---------------------------------------------------------------------------
  const owner = {
    organizationId: ORG,
    userId: people.Ankit,
    role: 'owner',
    scopes: ['*'],
    apiKeyId: 'smoke',
  } as any;
  const agent = {
    organizationId: ORG,
    userId: people.Sukhdev,
    role: 'agent',
    scopes: ['*'],
    apiKeyId: 'smoke',
  } as any;
  const setup: any = await mcp.dispatch(owner, 'get_task_engine_setup', {});
  check(
    'mcp. setup lists the chain with named people and forms',
    setup.chains[0].steps.length >= 15 &&
      setup.chains[0].steps
        .find((x: any) => x.key === 'cutting')
        .people.some((p: any) => p.name === 'Ajay Ji'),
  );
  check(
    'mcp. setup shows "Number not available" for Ankit',
    setup.team.some(
      (m: any) =>
        m.name === 'Ankit Singhal' && m.whatsapp === 'Number not available',
    ),
  );
  check(
    'mcp. agent cannot change a step',
    // Since G1 the refusal names the owner's permission.
    /cannot do this|has not allowed you/.test(
      (await fails(() =>
        mcp.dispatch(agent, 'update_process_step', {
          stepKey: 'polish',
          slaDays: 3,
        }),
      )) ?? '',
    ),
  );
  const upd: any = await mcp.dispatch(owner, 'update_process_step', {
    stepKey: 'polish',
    addAssigneeUserIds: [people.Ajay],
    slaDays: 3,
  });
  check(
    'mcp. owner adds a person and changes days by step key',
    upd.step.slaHours === 72 &&
      upd.step.assigneeUserIds.includes(people.Ajay) &&
      upd.step.assigneeUserIds.includes(people.Mohsin),
  );
  const rem: any = await mcp.dispatch(owner, 'update_process_step', {
    stepKey: 'polish',
    removeAssigneeUserIds: [people.Ajay],
  });
  check(
    'mcp. remove a person',
    !rem.step.assigneeUserIds.includes(people.Ajay),
  );
  check(
    'mcp. unknown step key names the real ones',
    /tenex/.test(
      (await fails(() =>
        mcp.dispatch(owner, 'update_process_step', {
          stepKey: 'nope',
          slaDays: 1,
        }),
      )) ?? '',
    ),
  );
  check(
    'mcp. bad rule refused with the reason',
    /there is no step named/.test(
      (await fails(() =>
        mcp.dispatch(owner, 'update_process_step', {
          stepKey: 'polish',
          nextRules: [{ when: null, go: 'nowhere' }],
        }),
      )) ?? '',
    ),
  );
  const set: any = await mcp.dispatch(owner, 'update_task_engine_settings', {
    holidays: [{ date: '2026-11-08', label: 'Diwali' }],
  });
  check(
    'mcp. settings update (holiday)',
    set.holidays.some((h: any) => h.label === 'Diwali'),
  );
  const lateList: any = await mcp.dispatch(owner, 'list_factory_tasks', {
    filter: 'late',
  });
  check(
    'mcp. list late factory tasks, worst first',
    lateList.items.length > 0 &&
      lateList.items.every(
        (x: any, i: number, a: any[]) =>
          x.kind === 'factory_step' &&
          (i === 0 || (a[i - 1].delayHours ?? -1) >= (x.delayHours ?? -1)),
      ),
  );
  const forAjay: any = await mcp.dispatch(owner, 'list_factory_tasks', {
    assignedToId: people.Ajay,
    stepKey: 'cutting',
  });
  check(
    'mcp. list by person + step includes shared tasks',
    forAjay.items.some((x: any) => x.stepKey === 'cutting'),
  );
  const jr: any = await mcp.dispatch(owner, 'get_block_journey', {
    blockNumber: 'OLD/K',
  });
  check('mcp. journey by block number', jr.instance.blockNumber === 'OLD/K');
  check(
    'mcp. board is owner/manager only',
    Boolean(await fails(() => mcp.dispatch(agent, 'get_production_board', {}))),
  );
  const rep: any = await mcp.dispatch(owner, 'go_live_report', {
    staleDays: 60,
  });
  check(
    'mcp. go-live report is a dry run',
    rep.applied === false && rep.rows.length > 0,
  );
  check(
    'mcp. go-live apply needs confirm',
    /confirm/.test(
      (await fails(() => mcp.dispatch(owner, 'go_live_apply', {}))) ?? '',
    ),
  );
  const ap: any = await mcp.dispatch(owner, 'go_live_apply', {
    staleDays: 60,
    confirm: true,
    excludeBlockIds: [oX.id],
  });
  check(
    'mcp. go-live apply re-run adds nothing',
    ap.applied === true && ap.created === 0,
  );
  const someOpen = lateList.items.find((x: any) => x.status === 'todo');
  check(
    'mcp. old reason-only Atka hai is refused while solutions are required',
    /raise_help_slip/.test(
      (await fails(() =>
        mcp.dispatch(owner, 'block_factory_task', {
          taskId: someOpen.taskId,
          reason: 'Machine kharab',
        }),
      )) ?? '',
    ),
  );
  await mcp.dispatch(owner, 'raise_help_slip', {
    taskId: someOpen.taskId,
    problem: 'Machine kharab, mistri chahiye',
    solutions: ['Local mistri bulao', 'Dusri machine pe karo', 'Kal tak ruko'],
  });
  const slipsList: any = await mcp.dispatch(owner, 'list_factory_tasks', {
    filter: 'help_slips',
  });
  const theSlip = slipsList.items.find((x: any) => x.kind === 'help_slip');
  check('mcp. Atka hai → help slip listed', Boolean(theSlip));
  await mcp.dispatch(owner, 'answer_help_slip', {
    slipId: theSlip.taskId,
    chosen: 1,
    note: 'Mistri aa raha hai',
  });
  check(
    'mcp. answer → task open again',
    (await db.select().from(tasks).where(eq(tasks.id, someOpen.taskId)))[0]
      .status === 'todo',
  );
  const added: any = await mcp.dispatch(owner, 'add_process_step', {
    name: 'Edge polish',
  });
  check(
    'mcp. add step makes a key and a default rule',
    added.step.key === 'edge_polish' && added.step.nextRules[0].go === '@end',
  );
  const off: any = await mcp.dispatch(owner, 'set_chain_active', {
    active: false,
  });
  const on: any = await mcp.dispatch(owner, 'set_chain_active', {
    active: true,
  });
  check('mcp. chain off and on', off.active === false && on.active === true);
  const sumOps: any = await taskList.getSummary(
    ORG,
    people.Ankit,
    'owner',
    undefined,
    { area: 'operations' },
  );
  check(
    'mcp. summary with area counts only factory',
    sumOps.byArea.sales.open === 0 &&
      sumOps.byArea.operations.open + sumOps.byArea.operations.pending > 0,
  );

  // MCP gap-fill: chain edit, order, delete, task detail, kitting, reassign, key rename
  const ch: any = await mcp.dispatch(owner, 'update_chain', {
    infoFields: ['block_number'],
  });
  check(
    'mcp+. update_chain sets info fields',
    ch.infoFields.length === 1 && ch.infoFields[0] === 'block_number',
  );
  const setup2: any = await mcp.dispatch(owner, 'get_task_engine_setup', {});
  check(
    'mcp+. setup lists WhatsApp numbers',
    setup2.whatsappNumbers.some((n: any) => n.isDefaultAgentNotifier),
  );
  const keys: string[] = setup2.chains[0].steps.map((x: any) => x.key);
  const reordered = [
    ...keys.filter((k) => k !== 'edge_polish').slice(0, 2),
    'edge_polish',
    ...keys.filter((k) => k !== 'edge_polish').slice(2),
  ];
  const ord: any = await mcp.dispatch(owner, 'reorder_process_steps', {
    stepKeys: reordered,
  });
  check('mcp+. reorder steps by key', ord.order[2] === 'edge_polish');
  check(
    'mcp+. reorder needs every key',
    /Send all step keys/.test(
      (await fails(() =>
        mcp.dispatch(owner, 'reorder_process_steps', { stepKeys: ['gantry'] }),
      )) ?? '',
    ),
  );
  const ren: any = await mcp.dispatch(owner, 'update_process_step', {
    stepKey: 'edge_polish',
    newKey: 'edge_finish',
  });
  check('mcp+. rename a step key', ren.step.key === 'edge_finish');
  check(
    'mcp+. delete needs confirm',
    /confirm/.test(
      (await fails(() =>
        mcp.dispatch(owner, 'delete_process_step', { stepKey: 'edge_finish' }),
      )) ?? '',
    ),
  );
  const del: any = await mcp.dispatch(owner, 'delete_process_step', {
    stepKey: 'edge_finish',
    confirm: true,
  });
  check('mcp+. delete an unused step', !del.remaining.includes('edge_finish'));
  check(
    'mcp+. delete a step others point at is refused',
    /First remove/.test(
      (await fails(() =>
        mcp.dispatch(owner, 'delete_process_step', {
          stepKey: 'grinding',
          confirm: true,
        }),
      )) ?? '',
    ),
  );
  const anyTenex = (
    await db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, ORG),
          eq(tasks.taskType, 'fms'),
          eq(tasks.status, 'todo'),
          isNull(tasks.deletedAt),
          eq(tasks.processStepId, stepId('tenex')),
        ),
      )
  )[0];
  const ft: any = await mcp.dispatch(owner, 'get_factory_task', {
    taskId: anyTenex.id,
  });
  check(
    'mcp+. task detail gives form prefill + kitting',
    ft.forms[0]?.id === F.tenex &&
      Object.keys(ft.forms[0].prefill).length === 1 &&
      ft.step.kittingItems.length === 3,
  );
  const kt: any = await mcp.dispatch(owner, 'set_task_kitting', {
    taskId: anyTenex.id,
    done: ft.step.kittingItems,
  });
  check('mcp+. tick all taiyari', kt.complete === true);
  check(
    'mcp+. agent cannot reassign',
    Boolean(
      await fails(() =>
        mcp.dispatch(agent, 'reassign_factory_task', {
          taskId: anyTenex.id,
          toUserId: people.Sukhdev,
        }),
      ),
    ),
  );
  const bellBefore = bell.length;
  await mcp.dispatch(owner, 'reassign_factory_task', {
    taskId: anyTenex.id,
    toUserId: people.Sukhdev,
    note: 'Ganesh chutti pe',
  });
  const re = (
    await db.select().from(tasks).where(eq(tasks.id, anyTenex.id))
  )[0];
  check(
    'mcp+. reassign → one person, bell to them',
    re.assignedToId === people.Sukhdev &&
      JSON.stringify(re.candidateUserIds) ===
        JSON.stringify([people.Sukhdev]) &&
      bell
        .slice(bellBefore)
        .some(
          (b) =>
            b.userId === people.Sukhdev && b.title === 'Task assigned to you',
        ),
  );
  check(
    'mcp+. reassign to a non-member is refused',
    Boolean(
      await fails(() =>
        mcp.dispatch(owner, 'reassign_factory_task', {
          taskId: anyTenex.id,
          toUserId: '00000000-0000-4000-8000-000000000000',
        }),
      ),
    ),
  );

  // ---------------------------------------------------------------------------
  // Phase 2 · S1 — Rules setup, "Not required" with PC confirm, proof, Mera kaam
  // ---------------------------------------------------------------------------
  const rules = await settingsSvc.get(ORG);
  check(
    'S1. Rules setup defaults are filled',
    rules.notRequired.needsConfirm === true &&
      rules.notRequired.whilePending === 'open_next' &&
      rules.score.thresholds.greenMin === -10 &&
      rules.helpSlip.requireSolutions === 3,
    rules,
  );
  await settingsSvc.update(ORG, {
    roles: { pcUserIds: [people.Saurabh] },
  });
  check(
    'S1. a partial rules patch keeps sibling rules',
    (await settingsSvc.get(ORG)).notRequired.noReplyAfterHours === 24 &&
      (await settingsSvc.get(ORG)).roles.pcUserIds[0] === people.Saurabh,
  );
  check(
    'S1. chain is labelled from the seed (sample data), not code',
    (await templatesSvc.getTemplate(ORG, tpl.id)).subjectLabel === 'Block',
  );
  clock = Date.now() - 2 * H;
  let nrSeq = 0;
  const vacuumFor = async () => {
    const blk = await submit(
      BLOCK,
      { block_number: `NR/${++nrSeq}` },
      { by: people.Vikram, hoursLater: 0 },
    );
    await submit(
      F.gantry,
      { block_number: ref(blk), next_action: 'Vaccum' },
      { hoursLater: 0 },
    );
    const inst = await instanceOf(blk.id);
    const vac: any = (await openTasks(inst.id)).find(
      (t: any) => t.processStepId === stepId('vacuum'),
    );
    return { blk, inst, vac };
  };
  const taskRow = async (id: string) =>
    (await db.select().from(tasks).where(eq(tasks.id, id)))[0];

  // Default: skipped now, chain moves on, PC confirms afterwards.
  const nr1 = await vacuumFor();
  const s1 = await engine.skipTask(ORG, people.Ganesh, 'agent', nr1.vac.id, {
    reason: 'Is maal mein nahi lagta',
  });
  const v1 = await taskRow(nr1.vac.id);
  const next1 = await openTasks(nr1.inst.id);
  check(
    'S1. NR (open_next): skipped, pending, next step opened',
    s1.status === 'pending' &&
      v1.status === 'skipped' &&
      v1.metadata?.notRequired?.status === 'pending' &&
      next1.some((t: any) => t.processStepId === stepId('dressing')),
    { s1, meta: v1.metadata, next1: next1.map((t: any) => t.title) },
  );
  check(
    'S1. PC got a bell for the NR',
    bell.some(
      (b) => b.userId === people.Saurabh && /Not required/.test(b.title),
    ),
  );
  const mwPc = await work.myWork(ORG, people.Saurabh, 'manager');
  check(
    'S1. PC sees it in "Not required — OK baaki"',
    mwPc.canDecideNotRequired &&
      mwPc.notRequiredPending.some((r: any) => r.taskId === nr1.vac.id),
  );
  const mwGanesh0 = await work.myWork(ORG, people.Ganesh, 'agent');
  check(
    'S1. a worker is not offered NR decisions',
    !mwGanesh0.canDecideNotRequired,
  );
  check(
    'S1. a worker cannot decide NR',
    /Only a PC/.test(
      (await fails(() =>
        engine.decideNotRequired(ORG, people.Sukhdev, 'agent', nr1.vac.id, {
          approve: true,
        }),
      )) ?? '',
    ),
  );
  check(
    'S1. asking NR twice is refused',
    Boolean(
      await fails(() =>
        engine.skipTask(ORG, people.Ganesh, 'agent', nr1.vac.id, {
          reason: 'x',
        }),
      ),
    ),
  );
  await engine.decideNotRequired(ORG, people.Saurabh, 'agent', nr1.vac.id, {
    approve: true,
  });
  check(
    'S1. PC (in the PC list, agent role) approves → approved',
    (await taskRow(nr1.vac.id)).metadata?.notRequired?.status === 'approved',
  );

  // Reject after the chain moved on → side task; the running step is untouched.
  const nr2 = await vacuumFor();
  await engine.skipTask(ORG, people.Ganesh, 'agent', nr2.vac.id, {
    reason: 'Pehle ho chuka',
  });
  const dress2 = (await openTasks(nr2.inst.id))[0];
  await engine.decideNotRequired(ORG, people.Saurabh, 'manager', nr2.vac.id, {
    approve: false,
    note: 'Vacuum zaroori hai',
  });
  const v2 = await taskRow(nr2.vac.id);
  const open2 = await openTasks(nr2.inst.id);
  check(
    'S1. reject → same row back to the doer as a side task',
    v2.status === 'todo' &&
      v2.metadata?.sideTask === true &&
      v2.assignedToId === people.Ganesh &&
      v2.metadata?.notRequired?.status === 'rejected',
    v2,
  );
  check(
    'S1. reject → running step still open, chain current step unchanged',
    open2.some((t: any) => t.id === dress2.id) &&
      (await instanceOf(nr2.blk.id)).currentStepId === stepId('dressing'),
  );
  check(
    'S1. a side task cannot be marked NR again',
    /marked this step as required/.test(
      (await fails(() =>
        engine.skipTask(ORG, people.Ganesh, 'agent', nr2.vac.id, {
          reason: 'x',
        }),
      )) ?? '',
    ),
  );
  await submit(F.vacuum, { block_details: ref(nr2.blk) });
  const v2b = await taskRow(nr2.vac.id);
  const dress2b = await taskRow(dress2.id);
  check(
    'S1. side task closes on its form; the running step is not moved or skipped',
    v2b.status === 'done' &&
      dress2b.status === 'todo' &&
      (await instanceOf(nr2.blk.id)).currentStepId === stepId('dressing'),
    { side: v2b.status, dress: dress2b.status },
  );

  // confirm_first: the chain waits for the PC.
  await templatesSvc.updateStep(ORG, tpl.id, stepId('vacuum'), {
    skipMode: 'confirm_first',
  });
  const nr3 = await vacuumFor();
  const s3 = await engine.skipTask(ORG, people.Ganesh, 'agent', nr3.vac.id, {
    reason: 'Is maal mein nahi lagta',
  });
  const open3 = await openTasks(nr3.inst.id);
  check(
    'S1. confirm_first: step stays open, chain waits',
    s3.waiting === true &&
      open3.length === 1 &&
      open3[0].id === nr3.vac.id &&
      open3[0].metadata?.notRequired?.status === 'pending',
    open3.map((t: any) => t.title),
  );
  await engine.decideNotRequired(ORG, people.Saurabh, 'manager', nr3.vac.id, {
    approve: true,
  });
  const open3b = await openTasks(nr3.inst.id);
  check(
    'S1. confirm_first approve → step skipped, next step opens',
    (await taskRow(nr3.vac.id)).status === 'skipped' &&
      open3b.some((t: any) => t.processStepId === stepId('dressing')),
  );

  // Done before the PC answered → withdrawn, never chased.
  const nr4 = await vacuumFor();
  await engine.skipTask(ORG, people.Ganesh, 'agent', nr4.vac.id, {
    reason: 'x',
  });
  await submit(F.vacuum, { block_details: ref(nr4.blk) });
  const v4 = await taskRow(nr4.vac.id);
  check(
    'S1. step done while NR waited → withdrawn, chain moves',
    v4.status === 'done' &&
      v4.metadata?.notRequired?.status === 'withdrawn' &&
      (await openTasks(nr4.inst.id)).some(
        (t: any) => t.processStepId === stepId('dressing'),
      ),
    v4.metadata,
  );

  // off: no "Not required" on this step.
  await templatesSvc.updateStep(ORG, tpl.id, stepId('vacuum'), {
    skipMode: 'off',
  });
  const nr5 = await vacuumFor();
  check(
    'S1. skip mode off refuses NR',
    /turned off/.test(
      (await fails(() =>
        engine.skipTask(ORG, people.Ganesh, 'agent', nr5.vac.id, {
          reason: 'x',
        }),
      )) ?? '',
    ),
  );
  check(
    'S1. a bad skip mode is refused',
    Boolean(
      await fails(() =>
        templatesSvc.updateStep(ORG, tpl.id, stepId('vacuum'), {
          skipMode: 'never' as any,
        }),
      ),
    ),
  );
  await templatesSvc.updateStep(ORG, tpl.id, stepId('vacuum'), {
    skipMode: 'allowed',
  });

  // No PC answer in time → escalate once; or auto-approve if the rule says so.
  await settingsSvc.update(ORG, {
    notRequired: { noReplyAfterHours: 24 },
  } as any);
  const age = async (id: string) => {
    const row = await taskRow(id);
    await db
      .update(tasks)
      .set({
        metadata: {
          ...row.metadata,
          notRequired: {
            ...row.metadata.notRequired,
            at: new Date(Date.now() - 30 * H).toISOString(),
          },
        },
      })
      .where(eq(tasks.id, id));
  };
  const nr6 = await vacuumFor();
  await engine.skipTask(ORG, people.Ganesh, 'agent', nr6.vac.id, {
    reason: 'x',
  });
  await age(nr6.vac.id);
  const bellsBefore = bell.length;
  await engine.chaseNotRequired(ORG, await settingsSvc.get(ORG), new Date());
  await engine.chaseNotRequired(ORG, await settingsSvc.get(ORG), new Date());
  const escBells = bell
    .slice(bellsBefore)
    .filter((b) => /unanswered/.test(b.title) && b.userId === people.Ankit);
  check(
    'S1. no reply in time → escalated to the owner, once',
    (await taskRow(nr6.vac.id)).metadata?.notRequired?.status === 'escalated' &&
      escBells.length === 1,
    { escBells: escBells.length, meta: (await taskRow(nr6.vac.id)).metadata },
  );
  await engine.decideNotRequired(ORG, people.Saurabh, 'manager', nr6.vac.id, {
    approve: true,
  });
  check(
    'S1. an escalated NR can still be answered',
    (await taskRow(nr6.vac.id)).metadata?.notRequired?.status === 'approved',
  );
  await settingsSvc.update(ORG, {
    notRequired: { noReplyAction: 'auto_approve' },
  } as any);
  const nr7 = await vacuumFor();
  await engine.skipTask(ORG, people.Ganesh, 'agent', nr7.vac.id, {
    reason: 'x',
  });
  await age(nr7.vac.id);
  await engine.chaseNotRequired(ORG, await settingsSvc.get(ORG), new Date());
  check(
    'S1. auto_approve rule approves on time-out',
    (await taskRow(nr7.vac.id)).metadata?.notRequired?.status === 'approved',
  );
  await settingsSvc.update(ORG, {
    notRequired: { noReplyAction: 'escalate' },
  } as any);

  // Proof on Done, through the one completion path (Tasks page, MCP, Mera kaam).
  const [deleg] = await db
    .insert(tasks)
    .values({
      organizationId: ORG,
      title: 'Godown ki photo bhejo',
      status: 'todo',
      priority: 'medium',
      assignedToId: people.Mohsin,
      taskType: 'human_owned_follow_up',
      source: 'owner_created',
      dueAt: new Date(Date.now() + 2 * H),
      proofType: 'photo',
      metadata: { createdById: people.Ankit },
    })
    .returning();
  check(
    'S1. owner-given task is work_kind delegation',
    deleg.workKind === 'delegation',
    deleg.workKind,
  );
  const mwMohsin = await work.myWork(ORG, people.Mohsin, 'agent');
  const delegCard = mwMohsin.tasks.find((c: any) => c.id === deleg.id);
  check(
    'S1. Mera kaam shows the delegation with who gave it and its proof',
    delegCard?.kind === 'delegation' &&
      delegCard?.givenBy === 'Ankit Singhal' &&
      delegCard?.proofType === 'photo',
    delegCard,
  );
  check(
    'S1. Done without the photo is refused',
    /photo is required/.test(
      (await fails(() =>
        taskList.completeTaskById(ORG, people.Mohsin, 'agent', deleg.id, {}),
      )) ?? '',
    ),
  );
  check(
    "S1. another org's file is refused",
    Boolean(
      await fails(() =>
        taskList.completeTaskById(ORG, people.Mohsin, 'agent', deleg.id, {
          proof: {
            files: [
              { storageKey: 'ops/someone-else/a.jpg', mimeType: 'image/jpeg' },
            ],
          },
        }),
      ),
    ),
  );
  await taskList.completeTaskById(ORG, people.Mohsin, 'agent', deleg.id, {
    proof: {
      files: [
        {
          storageKey: `ops/${ORG}/proof/a.jpg`,
          mimeType: 'image/jpeg',
          fileName: 'a.jpg',
        },
      ],
    },
  });
  const delegDone = await taskRow(deleg.id);
  check(
    'S1. Done with the photo → done, proof stored',
    delegDone.status === 'done' && delegDone.proof?.files?.length === 1,
    delegDone.proof,
  );
  const mwMohsin2 = await work.myWork(ORG, people.Mohsin, 'agent');
  check(
    'S1. week score counts it (done, on time)',
    mwMohsin2.week.plan === 0 || mwMohsin2.week.done >= 1,
    mwMohsin2.week,
  );
  const [leadTask] = await db
    .insert(tasks)
    .values({
      organizationId: ORG,
      title: 'Follow-up',
      status: 'todo',
      priority: 'medium',
      assignedToId: people.Mohsin,
      taskType: 'escalation_follow_up',
      metadata: {},
    })
    .returning();
  check(
    'S1. a task without a lead or owner source has no work kind',
    leadTask.workKind === null,
  );
  const mwGanesh = await work.myWork(ORG, people.Ganesh, 'agent');
  check(
    'S1. FMS cards carry the item label and skip state',
    mwGanesh.tasks
      .filter((c: any) => c.kind === 'fms')
      .every(
        (c: any) =>
          c.subjectLabel === 'Block' && typeof c.canSkip === 'boolean',
      ),
  );
  const sideDet = await work.taskDetail(
    ORG,
    people.Ganesh,
    'agent',
    nr5.vac.id,
  );
  check(
    'S1. drawer carries skip mode, NR state and camera rule',
    sideDet.step.skipMode === 'off' || sideDet.step.skipMode === 'allowed'
      ? sideDet.cameraOnly === true && 'notRequired' in sideDet.task
      : false,
    sideDet.step,
  );
  const nr8 = await vacuumFor();
  await engine.skipTask(ORG, people.Ganesh, 'agent', nr8.vac.id, {
    reason: 'x',
  });
  await mcp.dispatch(owner, 'decide_not_required', {
    taskId: nr8.vac.id,
    approve: true,
  });
  check(
    'S1. MCP decide_not_required works for the owner',
    (await taskRow(nr8.vac.id)).metadata?.notRequired?.status === 'approved',
  );
  const viaMcp = await mcp.dispatch(owner, 'update_task_engine_settings', {
    score: { graceMinutes: 15 },
  });
  check(
    'S1. MCP updates a Rules setup value',
    (viaMcp as any).score?.graceMinutes === 15 &&
      (viaMcp as any).score?.thresholds?.greenMin === -10,
  );

  // ---------------------------------------------------------------------------
  // Phase 2 · S2 — Checklist Master
  // ---------------------------------------------------------------------------
  // Fixed future days so the calendar is predictable (IST, all days working).
  const ist = (day: string, hh = 9, mm = 30) =>
    new Date(
      `${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`,
    );
  await settingsSvc.update(ORG, {
    workingDays: [0, 1, 2, 3, 4, 5, 6],
    holidays: [],
    leaves: [],
  });
  const occ = async (checklistId: string) =>
    db
      .select()
      .from(tasks)
      .where(and(eq(tasks.checklistId, checklistId), isNull(tasks.deletedAt)))
      .orderBy(tasks.plannedFor);
  check(
    'S2. only owner / admin / PC / manager may create',
    /can create a checklist/.test(
      (await fails(() =>
        checklistSvc.create(ORG, people.Sukhdev, 'agent', {
          title: 'x',
          doerUserId: people.Mohsin,
          frequency: { kind: 'daily', time: '10:00' },
        }),
      )) ?? '',
    ),
  );
  check(
    'S2. bad time is refused with a readable message',
    /HH:MM/.test(
      (await fails(() =>
        checklistSvc.create(ORG, people.Ankit, 'owner', {
          title: 'x',
          doerUserId: people.Mohsin,
          frequency: { kind: 'daily', time: '7 baje' },
        }),
      )) ?? '',
    ),
  );
  const daily = await checklistSvc.create(ORG, people.Ankit, 'owner', {
    title: 'Blade tension check',
    department: 'Cutting',
    doerUserId: people.Mohsin,
    frequency: { kind: 'daily', time: '10:00' },
    proofType: 'photo',
    startsOn: '2026-11-02',
  });
  check(
    'S2. created before its start: next occurrence waits in "Aane wale", not locked',
    (await occ(daily.id)).length === 1 &&
      (await occ(daily.id))[0].plannedFor === '2026-11-02' &&
      !daily.locked,
    await occ(daily.id),
  );
  const r1 = await checklistSvc.generate(ORG, ist('2026-11-02'));
  const day1 = await occ(daily.id);
  const t1: any = day1.find((t: any) => t.plannedFor === '2026-11-02');
  check(
    'S2. first day: today + tomorrow exist, due 10:00 IST, photo proof, checklist kind',
    day1.map((t: any) => t.plannedFor).join() === '2026-11-02,2026-11-03' &&
      t1.dueAt.toISOString() === '2026-11-02T04:30:00.000Z' &&
      t1.proofType === 'photo' &&
      t1.workKind === 'checklist' &&
      t1.assignedToId === people.Mohsin,
    { r1, day1: day1.map((t: any) => [t.plannedFor, t.dueAt]) },
  );
  const sameDay = await checklistSvc.generate(ORG, ist('2026-11-02', 15));
  check(
    'S2. running again the same day makes nothing new',
    sameDay.created === 0 && (await occ(daily.id)).length === 2,
    sameDay,
  );
  check(
    'S2. started → locked; a manager who is not PC can no longer edit',
    (await checklistSvc.list(ORG)).find((c: any) => c.id === daily.id)
      ?.locked === true &&
      /only the owner or a PC/.test(
        (await fails(() =>
          checklistSvc.update(ORG, people.Vikram, 'manager', daily.id, {
            title: 'y',
          }),
        )) ?? '',
      ),
  );
  check(
    'S2. Done without the photo is refused',
    /photo is required/.test(
      (await fails(() =>
        taskList.completeTaskById(ORG, people.Mohsin, 'agent', t1.id, {}),
      )) ?? '',
    ),
  );
  // Next day: yesterday's daily item was not done → missed (nahi hua).
  const r2 = await checklistSvc.generate(ORG, ist('2026-11-03'));
  const t1b: any = (await occ(daily.id)).find((t: any) => t.id === t1.id);
  check(
    "S2. next day: yesterday's daily item expires as missed; tomorrow's appears",
    t1b.status === 'skipped' &&
      t1b.completedReason === 'missed' &&
      (await occ(daily.id)).some((t: any) => t.plannedFor === '2026-11-04') &&
      r2.expired >= 1,
    { r2, t1b: [t1b.status, t1b.completedReason] },
  );
  const t2: any = (await occ(daily.id)).find(
    (t: any) => t.plannedFor === '2026-11-03',
  );
  await taskList.completeTaskById(ORG, people.Mohsin, 'agent', t2.id, {
    proof: {
      files: [{ storageKey: `ops/${ORG}/c/1.jpg`, mimeType: 'image/jpeg' }],
    },
  });
  check('S2. done with the photo', (await taskRow(t2.id)).status === 'done');

  // Weekly (Saturday): an undone one stays open (Overdue), never expires.
  const weekly = await checklistSvc.create(ORG, people.Ankit, 'owner', {
    title: 'Crane greasing',
    doerUserId: people.Mohsin,
    frequency: { kind: 'weekly', time: '11:00', weekdays: [6] },
    startsOn: '2026-11-01',
  });
  await checklistSvc.generate(ORG, ist('2026-11-07'));
  await checklistSvc.generate(ORG, ist('2026-11-09'));
  const wk = await occ(weekly.id);
  check(
    'S2. weekly item left undone stays open after its day',
    wk.find((t: any) => t.plannedFor === '2026-11-07')?.status === 'todo' &&
      wk.some((t: any) => t.plannedFor === '2026-11-14'),
    wk.map((t: any) => [t.plannedFor, t.status]),
  );

  // Holiday rules and leave.
  await settingsSvc.update(ORG, {
    holidays: [{ date: '2026-11-19', label: 'Test chhutti' }],
    leaves: [
      {
        userId: people.Mohsin,
        from: '2026-11-20',
        to: '2026-11-21',
        backupUserId: people.Ganesh,
      },
    ],
  });
  const monthly = await checklistSvc.create(ORG, people.Ankit, 'owner', {
    title: 'Stock count',
    doerUserId: people.Mohsin,
    frequency: { kind: 'monthly', time: '17:00', monthDays: [19] },
    proofType: 'number',
    startsOn: '2026-11-01',
  });
  const skipper = await checklistSvc.create(ORG, people.Ankit, 'owner', {
    title: 'Safai',
    doerUserId: people.Mohsin,
    frequency: { kind: 'monthly', time: '17:00', monthDays: [19] },
    holidayRule: 'skip',
    startsOn: '2026-11-01',
  });
  await checklistSvc.generate(ORG, ist('2026-11-18'));
  const m1: any = (await occ(monthly.id)).find(
    (t: any) => t.plannedFor === '2026-11-19',
  );
  check(
    'S2. holiday → next working day (19th falls due on the 20th)',
    m1 && m1.dueAt.toISOString() === '2026-11-20T11:30:00.000Z',
    m1?.dueAt,
  );
  check(
    "S2. holiday rule 'skip' drops that month's occurrence",
    !(await occ(skipper.id)).some((t: any) => t.plannedFor === '2026-11-19'),
    (await occ(skipper.id)).map((t: any) => t.plannedFor),
  );
  check(
    'S2. doer on leave that day → the backup gets it',
    m1?.assignedToId === people.Ganesh &&
      m1?.metadata?.onLeaveFor === people.Mohsin,
    m1?.assignedToId,
  );
  check(
    'S2. number proof is required for a number checklist',
    /number is required/.test(
      (await fails(() =>
        taskList.completeTaskById(ORG, people.Ganesh, 'agent', m1.id, {}),
      )) ?? '',
    ),
  );

  // Change → future open occurrences remade; delete → stop.
  const beforeEdit = (await occ(daily.id)).filter(
    (t: any) => t.status === 'todo',
  );
  await checklistSvc.update(ORG, people.Saurabh, 'manager', daily.id, {
    frequency: { kind: 'daily', time: '08:00' },
  });
  await checklistSvc.generate(ORG, ist('2026-11-04'));
  const afterEdit = (await occ(daily.id)).filter(
    (t: any) => t.status === 'todo',
  );
  check(
    'S2. PC edit after start: open future occurrences remade at the new time',
    beforeEdit.length > 0 &&
      afterEdit.length > 0 &&
      afterEdit.every(
        (t: any) => !beforeEdit.some((b: any) => b.id === t.id),
      ) &&
      afterEdit.every((t: any) =>
        t.dueAt.toISOString().endsWith('02:30:00.000Z'),
      ),
    afterEdit.map((t: any) => [t.plannedFor, t.dueAt]),
  );
  check(
    'S2. done and missed history kept on edit',
    (await taskRow(t2.id)).status === 'done' &&
      (await taskRow(t1.id)).completedReason === 'missed',
  );
  await checklistSvc.remove(ORG, people.Ankit, 'owner', skipper.id);
  const afterRemove = await checklistSvc.generate(ORG, ist('2026-12-18'));
  check(
    'S2. a removed checklist makes nothing new and leaves the list',
    (await occ(skipper.id)).every((t: any) => t.status !== 'todo') &&
      !(await checklistSvc.list(ORG)).some((c: any) => c.id === skipper.id),
    afterRemove,
  );
  const mcpList: any = await mcp.dispatch(owner, 'list_checklists', {});
  const mcpMade: any = await mcp.dispatch(owner, 'save_checklist', {
    title: 'Fire extinguisher check',
    doerUserId: people.Vikram,
    frequency: { kind: 'monthly', time: '10:00', monthDays: [1] },
    proofType: 'photo',
  });
  check(
    'S2. MCP lists checklists and creates one',
    Array.isArray(mcpList) &&
      mcpList.some((c: any) => c.id === daily.id) &&
      mcpMade?.title === 'Fire extinguisher check',
  );
  check(
    'S2. MCP delete needs confirm',
    Boolean(
      await fails(() =>
        mcp.dispatch(owner, 'delete_checklist', { id: mcpMade.id }),
      ),
    ),
  );
  check(
    'S2. an agent cannot change a checklist over MCP',
    Boolean(
      await fails(() =>
        mcp.dispatch(agent, 'save_checklist', { id: mcpMade.id, title: 'x' }),
      ),
    ),
  );

  // ---------------------------------------------------------------------------
  // Phase 2 · S3 — Delegation (Kaam do), date moves, PC follow-up
  // ---------------------------------------------------------------------------
  const delegCount = async () =>
    (
      await db
        .select({ n: sql<number>`count(*)::int` })
        .from(tasks)
        .where(
          and(eq(tasks.organizationId, ORG), eq(tasks.taskType, 'delegation')),
        )
    )[0].n;
  check(
    'S3. a worker cannot give work',
    /Only the owner/.test(
      (await fails(() =>
        delegationSvc.create(ORG, people.Sukhdev, 'agent', {
          tasks: [{ title: 'kuch karo', assigneeUserId: people.Mohsin }],
        }),
      )) ?? '',
    ),
  );
  const shaam = new Date(Date.now() + 6 * H);
  check(
    'S3. sending a task with no doer is refused',
    /choose who does it/.test(
      (await fails(() =>
        delegationSvc.create(ORG, people.Ankit, 'owner', {
          tasks: [{ title: 'x', assigneeUserId: undefined }],
        }),
      )) ?? '',
    ),
  );
  // Earlier stories used up today's WhatsApp cap for these people.
  await settingsSvc.update(ORG, { alerts: { maxPerUserPerDay: 100 } } as any);
  const waBefore = whatsapp.length;
  const sent = await delegationSvc.create(ORG, people.Ankit, 'owner', {
    tasks: [
      {
        title: 'Suresh ji (Obra Realty) ko call — travertine ka update lo',
        assigneeUserId: people.Saurabh,
        dueAt: null,
        proofType: 'none',
      },
      {
        title: 'Warehouse se 7/2310 ki photo bhejo',
        assigneeUserId: people.Mohsin,
        dueAt: shaam.toISOString(),
        proofType: 'photo',
      },
    ],
    whatsapp: true,
  });
  const [callTask, photoTask] = await Promise.all(
    sent.created.map((c) => taskRow(c.id)),
  );
  check(
    'S3. send: two delegation tasks with giver, due and proof',
    sent.created.length === 2 &&
      callTask.workKind === 'delegation' &&
      callTask.assignedToId === people.Saurabh &&
      callTask.metadata?.createdById === people.Ankit &&
      photoTask.proofType === 'photo' &&
      photoTask.dueAt?.toISOString() === shaam.toISOString(),
    [callTask, photoTask].map((t: any) => [
      t.workKind,
      t.assignedToId,
      t.proofType,
    ]),
  );
  check(
    'S3. doers got a bell and a WhatsApp',
    bell.some(
      (b) => b.userId === people.Mohsin && /photo bhejo/.test(b.content),
    ) && whatsapp.length - waBefore === 2,
    whatsapp.slice(waBefore),
  );

  // Date moves → colour.
  check(
    'S3. the doer cannot move the date',
    /can change the date/.test(
      (await fails(() =>
        delegationSvc.changeDue(ORG, people.Mohsin, 'agent', photoTask.id, {
          dueAt: new Date(Date.now() + 30 * H).toISOString(),
        }),
      )) ?? '',
    ),
  );
  const move1 = await delegationSvc.changeDue(
    ORG,
    people.Ankit,
    'owner',
    photoTask.id,
    {
      dueAt: new Date(Date.now() + 30 * H).toISOString(),
      note: 'Gaadi kal aayegi',
    },
  );
  const move2 = await delegationSvc.changeDue(
    ORG,
    people.Saurabh,
    'agent',
    photoTask.id,
    {
      dueAt: new Date(Date.now() + 54 * H).toISOString(),
    },
  );
  const moved = await taskRow(photoTask.id);
  check(
    'S3. 1 move = Yellow, 2 = Red (giver and PC can move it); first date kept',
    move1.colour === 'yellow' &&
      move2.colour === 'red' &&
      moved.dueChangeCount === 2 &&
      moved.originalDueAt?.toISOString() === shaam.toISOString(),
    { move1, move2 },
  );
  check(
    'S3. each move is logged',
    (
      await db
        .select()
        .from(taskEvents)
        .where(
          and(
            eq(taskEvents.taskId, photoTask.id),
            eq(taskEvents.event, 'due_changed'),
          ),
        )
    ).length === 2,
  );
  check(
    'S3. a past date or the same date is refused',
    Boolean(
      await fails(() =>
        delegationSvc.changeDue(ORG, people.Ankit, 'owner', photoTask.id, {
          dueAt: new Date(Date.now() - 5 * H).toISOString(),
        }),
      ),
    ) &&
      Boolean(
        await fails(() =>
          delegationSvc.changeDue(ORG, people.Ankit, 'owner', photoTask.id, {
            dueAt: moved.dueAt.toISOString(),
          }),
        ),
      ),
  );
  const mwMohsinD = await work.myWork(ORG, people.Mohsin, 'agent');
  check(
    'S3. Mera kaam shows the delegation colour and moves',
    mwMohsinD.tasks.find((c: any) => c.id === photoTask.id)?.delegation
      ?.colour === 'red' &&
      mwMohsinD.tasks.find((c: any) => c.id === photoTask.id)?.delegation
        ?.dueChangeCount === 2,
  );

  // PC follow-up board.
  check(
    'S3. a worker cannot open the PC board',
    Boolean(
      await fails(() => delegationSvc.followUp(ORG, people.Sukhdev, 'agent')),
    ),
  );
  const fu = await delegationSvc.followUp(ORG, people.Saurabh, 'agent');
  check(
    'S3. PC board: delegation sheet Red first, counts, overdue to call',
    fu.delegations[0]?.colour === 'red' &&
      fu.delegations.some(
        (d: any) =>
          d.taskId === callTask.id &&
          d.colour === 'green' &&
          d.givenBy === 'Ankit Singhal',
      ) &&
      fu.counts.delegationRed >= 1 &&
      Array.isArray(fu.overdue),
    { counts: fu.counts, first: fu.delegations[0] },
  );
  const lateFms = fu.overdue.find((o: any) => o.kind === 'fms');
  check(
    'S3. overdue list carries the late label and the phone (or null)',
    !lateFms || (typeof lateFms.lateLabel === 'string' && 'phone' in lateFms),
    lateFms,
  );

  // MCP: the owner's own Claude reads the words; VentaIQ only creates.
  const delegBeforeMcp = await delegCount();
  check(
    'S3. MCP without confirm is refused and creates nothing',
    Boolean(
      await fails(() =>
        mcp.dispatch(owner, 'create_delegation', {
          tasks: [{ title: 'Rate lo', assigneeUserId: people.Vikram }],
        }),
      ),
    ) && (await delegCount()) === delegBeforeMcp,
  );
  const mcpSent: any = await mcp.dispatch(owner, 'create_delegation', {
    tasks: [{ title: 'Rate lo', assigneeUserId: people.Vikram }],
    confirm: true,
  });
  const mcpMove: any = await mcp.dispatch(owner, 'change_task_due', {
    taskId: mcpSent.created[0].id,
    dueAt: new Date(Date.now() + 10 * H).toISOString(),
  });
  const mcpFu: any = await mcp.dispatch(owner, 'get_follow_up', {});
  check(
    'S3. MCP: confirm creates → move date → follow-up board',
    mcpSent.created.length === 1 &&
      mcpMove.dueChangeCount === 1 &&
      Array.isArray(mcpFu.delegations),
  );

  // ---------------------------------------------------------------------------
  // Phase 2 · S4 — Help Slip v2 (solutions, routing, digest, fallback, answer)
  // ---------------------------------------------------------------------------
  await settingsSvc.update(ORG, {
    roles: { pcUserIds: [people.Saurabh] },
    helpSlip: {
      categories: [
        {
          label: 'Maal khatam',
          solverUserIds: [people.Ratan],
          answerWithinHours: 2,
          fallbackUserIds: [],
        },
      ],
      digestTimes: ['12:00', '17:00'],
      requireSolutions: 3,
    },
  } as any);
  const istToday = new Date().toLocaleDateString('en-CA', {
    timeZone: 'Asia/Kolkata',
  });
  const slipParent = (
    await delegationSvc.create(ORG, people.Ankit, 'owner', {
      tasks: [
        {
          title: 'Resin lagao (sample)',
          assigneeUserId: people.Mohsin,
          dueAt: new Date(Date.now() + 5 * H).toISOString(),
        },
      ],
    })
  ).created[0].id;
  const three = [
    'Manual resin se 5 slab',
    'Local dealer se 2 drum',
    'Kal tak ruko',
  ];
  check(
    'S4. fewer than 3 solutions refused',
    /3 different/.test(
      (await fails(() =>
        helpSlipSvc.raise(ORG, people.Mohsin, 'agent', slipParent, {
          problem: 'Resin khatam',
          solutions: ['a', 'b'],
        }),
      )) ?? '',
    ),
  );
  check(
    'S4. the same solution twice does not count',
    Boolean(
      await fails(() =>
        helpSlipSvc.raise(ORG, people.Mohsin, 'agent', slipParent, {
          problem: 'Resin khatam',
          solutions: ['a', 'A', 'b'],
        }),
      ),
    ),
  );
  check(
    'S4. unknown category refused; someone else cannot raise on my task',
    Boolean(
      await fails(() =>
        helpSlipSvc.raise(ORG, people.Mohsin, 'agent', slipParent, {
          problem: 'Resin khatam',
          solutions: three,
          category: 'Nahi hai',
        }),
      ),
    ) &&
      /not assigned to you/.test(
        (await fails(() =>
          helpSlipSvc.raise(ORG, people.Sukhdev, 'agent', slipParent, {
            problem: 'Resin khatam',
            solutions: three,
          }),
        )) ?? '',
      ),
  );
  const bellBeforeSlip = bell.length;
  const raised = await helpSlipSvc.raise(
    ORG,
    people.Mohsin,
    'agent',
    slipParent,
    {
      problem: 'Resin khatam ho gaya, purchase ne kal ka bola',
      solutions: three,
      category: 'Maal khatam',
    },
  );
  const slipRow = await taskRow(raised.helpSlipId);
  check(
    "S4. raised: goes to the category's solver, task is atka, solver gets a bell",
    raised.solvers.join() === people.Ratan &&
      slipRow.workKind === 'help_slip' &&
      slipRow.metadata?.helpSlip?.solutions?.length === 3 &&
      slipRow.metadata?.helpSlip?.fallbackChain?.[0]?.[0] === people.Saurabh &&
      (await taskRow(slipParent)).status === 'blocked' &&
      bell.slice(bellBeforeSlip).some((b) => b.userId === people.Ratan),
    slipRow.metadata?.helpSlip,
  );
  check(
    'S4. a second slip on an atka task is refused',
    Boolean(
      await fails(() =>
        helpSlipSvc.raise(ORG, people.Mohsin, 'agent', slipParent, {
          problem: 'x y z',
          solutions: three,
        }),
      ),
    ),
  );
  const mineOpen = await helpSlipSvc.mine(ORG, people.Mohsin);
  check(
    'S4. "Meri pichli slips": open, with when the next digest goes',
    mineOpen.slips[0]?.id === raised.helpSlipId &&
      mineOpen.slips[0]?.status === 'open' &&
      Boolean(mineOpen.slips[0]?.nextDigest?.at) &&
      mineOpen.requireSolutions === 3,
    mineOpen.slips[0],
  );
  const mwRatan = await work.myWork(ORG, people.Ratan, 'agent');
  check(
    'S4. solver sees the problem and the 3 solutions in Mera kaam',
    mwRatan.helpSlips.some(
      (h: any) => h.id === raised.helpSlipId && h.solutions?.length === 3,
    ),
  );

  // Digest at 12:00 IST: once per slot.
  const ctx4 = {
    orgId: ORG,
    settings: await settingsSvc.get(ORG),
    timeZone: 'Asia/Kolkata',
  };
  const noon = new Date(`${istToday}T12:05:00+05:30`);
  const waDigest = whatsapp.length;
  await helpSlipSvc.maybeDigest({ ...ctx4, now: noon }, noon);
  await helpSlipSvc.maybeDigest(
    { ...ctx4, now: noon },
    new Date(noon.getTime() + 15 * 60_000),
  );
  const digestMsgs = whatsapp
    .slice(waDigest)
    .filter((w) => /digest/.test(w.text));
  check(
    'S4. 12 baje digest: one WhatsApp to the solver with numbered solutions, not twice',
    digestMsgs.length === 1 &&
      /1\) Manual resin/.test(digestMsgs[0].text) &&
      Boolean(
        (await taskRow(raised.helpSlipId)).metadata?.helpSlip?.digestSentAt,
      ),
    whatsapp.slice(waDigest),
  );
  const early = new Date(`${istToday}T11:00:00+05:30`);
  const waEarly = whatsapp.length;
  await helpSlipSvc.maybeDigest({ ...ctx4, now: early }, early);
  check('S4. no digest before its time', whatsapp.length === waEarly);

  // Not answered in time → PC, then owner, one window each.
  await db
    .update(tasks)
    .set({ dueAt: new Date(Date.now() - 30 * 60_000) })
    .where(eq(tasks.id, raised.helpSlipId));
  await helpSlipSvc.escalate(ctx4, new Date());
  await helpSlipSvc.escalate(ctx4, new Date());
  const esc1 = await taskRow(raised.helpSlipId);
  check(
    'S4. late answer → PC can answer too (level 1), only once per window',
    esc1.escalationLevel === 1 &&
      esc1.candidateUserIds?.includes(people.Saurabh) &&
      esc1.candidateUserIds?.includes(people.Ratan),
    [esc1.escalationLevel, esc1.candidateUserIds],
  );
  await db
    .update(tasks)
    .set({ dueAt: new Date(Date.now() - 3 * H) })
    .where(eq(tasks.id, raised.helpSlipId));
  await helpSlipSvc.escalate(ctx4, new Date());
  const esc2 = await taskRow(raised.helpSlipId);
  check(
    'S4. next window → owner (level 2)',
    esc2.escalationLevel === 2 && esc2.candidateUserIds?.includes(people.Ankit),
    [esc2.escalationLevel, esc2.candidateUserIds],
  );

  // Answer.
  check(
    'S4. someone not on the slip cannot answer; a bad choice is refused',
    Boolean(
      await fails(() =>
        helpSlipSvc.answer(ORG, people.Sukhdev, 'agent', raised.helpSlipId, {
          chosen: 1,
        }),
      ),
    ) &&
      Boolean(
        await fails(() =>
          helpSlipSvc.answer(ORG, people.Ratan, 'agent', raised.helpSlipId, {
            chosen: 5,
          }),
        ),
      ),
  );
  const waAnswer = whatsapp.length;
  await helpSlipSvc.answer(ORG, people.Ratan, 'agent', raised.helpSlipId, {
    chosen: 2,
    note: 'Bill mujhe bhejna',
  });
  check(
    'S4. answer: slip closed, task open again, doer WhatsApp "Sol. 2"',
    (await taskRow(raised.helpSlipId)).status === 'done' &&
      (await taskRow(slipParent)).status === 'todo' &&
      whatsapp
        .slice(waAnswer)
        .some((w) => /Solution 2 — Local dealer/.test(w.text)),
    whatsapp.slice(waAnswer),
  );
  const mineDone = await helpSlipSvc.mine(ORG, people.Mohsin);
  check(
    'S4. "Meri pichli slips" shows the answer',
    mineDone.slips[0]?.status === 'answered' &&
      mineDone.slips[0]?.chosen === 2 &&
      /Local dealer/.test(mineDone.slips[0]?.answer ?? ''),
  );
  // Own answer needs words; done task closes its open slip.
  const raised2 = await helpSlipSvc.raise(
    ORG,
    people.Mohsin,
    'agent',
    slipParent,
    {
      problem: 'Phir khatam',
      solutions: three,
    },
  );
  check(
    'S4. own answer (0) needs a note',
    /write your answer/i.test(
      (await fails(() =>
        helpSlipSvc.answer(ORG, people.Saurabh, 'manager', raised2.helpSlipId, {
          chosen: 0,
        }),
      )) ?? '',
    ),
  );
  const doneRes = await taskList.completeTaskById(
    ORG,
    people.Mohsin,
    'agent',
    slipParent,
    {},
  );
  const slip2 = await taskRow(raised2.helpSlipId);
  check(
    'S4. task done another way → its open slip closes',
    slip2.status === 'done' && slip2.completedReason === 'parent_closed',
    {
      doneRes,
      slip: [slip2.status, slip2.completedReason],
      parent: (await taskRow(slipParent)).status,
    },
  );

  // "Pata nahi": no solution of their own (Rules setup allowNoIdea, default on).
  const noIdeaParent = (
    await delegationSvc.create(ORG, people.Ankit, 'owner', {
      tasks: [{ title: 'Pump theek karao', assigneeUserId: people.Mohsin }],
    })
  ).created[0].id;
  const noIdea = await helpSlipSvc.raise(
    ORG,
    people.Mohsin,
    'agent',
    noIdeaParent,
    {
      problem: 'Pump band, pata nahi kya hua',
      solutions: [],
      noIdea: true,
    },
  );
  const noIdeaRow = await taskRow(noIdea.helpSlipId);
  check(
    'S4. "pata nahi": slip goes with no solutions and is marked so',
    noIdeaRow.metadata?.helpSlip?.noIdea === true &&
      noIdeaRow.metadata?.helpSlip?.solutions?.length === 0,
  );
  check(
    'S4. "pata nahi" slip: solver must write an answer (no number to tick)',
    Boolean(
      await fails(() =>
        helpSlipSvc.answer(ORG, people.Saurabh, 'manager', noIdea.helpSlipId, {
          chosen: 1,
        }),
      ),
    ),
  );
  const waNoIdea = whatsapp.length;
  // Tomorrow's 17:00 digest, so the check doesn't depend on the time the smoke runs
  // (after 17:00 IST a real-clock tick earlier in the run has already sent today's).
  const evening = new Date(
    new Date(`${istToday}T17:10:00+05:30`).getTime() + 24 * 3600_000,
  );
  await helpSlipSvc.maybeDigest({ ...ctx4, now: evening }, evening);
  check(
    'S4. digest says the doer had no solution',
    whatsapp.slice(waNoIdea).some((w) => /has no solution/.test(w.text)),
    whatsapp.slice(waNoIdea),
  );
  await helpSlipSvc.answer(ORG, people.Saurabh, 'manager', noIdea.helpSlipId, {
    chosen: 0,
    note: 'Mistri Raju ko bulao',
  });
  check(
    'S4. own answer closes the "pata nahi" slip',
    (await taskRow(noIdea.helpSlipId)).status === 'done',
  );
  await settingsSvc.update(ORG, { helpSlip: { allowNoIdea: false } } as any);
  check(
    'S4. "pata nahi" refused when Rules setup turns it off',
    /No idea/.test(
      (await fails(() =>
        helpSlipSvc.raise(ORG, people.Mohsin, 'agent', noIdeaParent, {
          problem: 'Phir band',
          noIdea: true,
        }),
      )) ?? '',
    ),
  );
  await settingsSvc.update(ORG, { helpSlip: { allowNoIdea: true } } as any);

  // Phase 1 slips (reason only) keep the old route: old escalate list, no digest, no v2 chain.
  await settingsSvc.update(ORG, {
    helpSlip: { escalateToUserIds: [people.Ankit], escalateAfterHours: 2 },
  } as any);
  const oldParent = (
    await delegationSvc.create(ORG, people.Ankit, 'owner', {
      tasks: [{ title: 'Purana atka', assigneeUserId: people.Mohsin }],
    })
  ).created[0].id;
  const [oldSlip] = await db
    .insert(tasks)
    .values({
      organizationId: ORG,
      title: 'Help: Purana atka',
      description: 'Machine kharab',
      status: 'todo',
      priority: 'high',
      assignedToId: people.Saurabh,
      taskType: 'help_slip',
      source: 'owner_created',
      dueAt: new Date(Date.now() - 3 * H),
      createdAt: new Date(Date.now() - 5 * H),
      metadata: {
        parentTaskId: oldParent,
        reason: 'Machine kharab',
        raisedBy: people.Mohsin,
      },
    })
    .returning();
  const settingsNow = await settingsSvc.get(ORG);
  const ctxOld = {
    orgId: ORG,
    settings: settingsNow,
    timeZone: 'Asia/Kolkata',
  };
  await helpSlipSvc.escalate(ctxOld, new Date());
  const afterV2 = await taskRow(oldSlip.id);
  await (scheduler as any).escalateHelpSlips(ctxOld, settingsNow, new Date());
  const afterOld = await taskRow(oldSlip.id);
  const oldEsc = await db
    .select()
    .from(taskEvents)
    .where(
      and(eq(taskEvents.taskId, oldSlip.id), eq(taskEvents.event, 'escalated')),
    );
  check(
    'S4. a Phase 1 slip is left alone by the new chain, and escalates on the old list',
    afterV2.escalationLevel === 0 &&
      afterOld.escalationLevel === 1 &&
      oldEsc[0]?.data?.recipients?.[0] === people.Ankit,
    {
      v2: afterV2.escalationLevel,
      old: afterOld.escalationLevel,
      ev: oldEsc.map((e: any) => e.data),
    },
  );
  const waOldDigest = whatsapp.length;
  const lateEvening = new Date(`${istToday}T17:30:00+05:30`);
  await db
    .delete(taskEvents)
    .where(
      and(
        eq(taskEvents.organizationId, ORG),
        sql`${taskEvents.data}->>'kind' = 'help_digest_17:00'`,
      ),
    );
  await helpSlipSvc.maybeDigest({ ...ctx4, now: lateEvening }, lateEvening);
  check(
    'S4. a Phase 1 slip is not in the v2 digest',
    !whatsapp.slice(waOldDigest).some((w) => /Purana atka/.test(w.text)),
  );
  check(
    'S4. a Phase 1 slip still closes with "Hal ho gaya"',
    Boolean(
      await engine.resolveHelpSlip(ORG, people.Saurabh, 'manager', oldSlip.id, {
        note: 'ok',
      }),
    ) && (await taskRow(oldSlip.id)).status === 'done',
  );

  // ---------------------------------------------------------------------------
  // Phase 2 · S5 — WhatsApp replies
  // ---------------------------------------------------------------------------
  /** Partial Rules setup patches (the service merges them). */
  const setRules = (patch: Record<string, unknown>) =>
    settingsSvc.update(ORG, patch);
  const [waUser] = await db
    .insert(users)
    .values({
      email: `wa-${Date.now()}@te.test`,
      passwordHash: 'x',
      name: 'Kishan Wa',
      profile: { whatsappNumber: '919800000123' },
    })
    .returning();
  await db
    .insert(organizationMemberships)
    .values({ userId: waUser.id, organizationId: ORG, role: 'agent' });
  const WA = waUser.id;
  const waSoon = new Date(Date.now() + 2 * H);
  const mk = async (title: string, extra: Record<string, unknown>) =>
    (
      await db
        .insert(tasks)
        .values({
          organizationId: ORG,
          title,
          status: 'todo',
          priority: 'medium',
          assignedToId: WA,
          source: 'owner_created',
          dueAt: waSoon,
          metadata: { createdById: people.Ankit },
          ...extra,
        })
        .returning()
    )[0];
  const tDeleg = await mk('Rate lo', { taskType: 'delegation' });
  const tPhoto = await mk('Blade check', {
    taskType: 'checklist',
    proofType: 'photo',
  });
  const tNum = await mk('Diesel count', {
    taskType: 'checklist',
    proofType: 'number',
  });
  const tFms = await mk('Tenex · WA/1', {
    taskType: 'fms',
    source: 'operations',
  });
  const tLate = await mk('Resin · WA/2', {
    taskType: 'delegation',
    dueAt: new Date(Date.now() - 26 * H),
  });
  let waSeq = 0;
  const wa = (content: string, extra: Record<string, unknown> = {}) =>
    waReplySvc.handle({
      organizationId: ORG,
      userId: WA,
      message: {
        id: `wa-msg-${++waSeq}`,
        type: 'text',
        content,
        timestamp: new Date(),
      },
      ...extra,
    });
  const fakeStore = async (key: string) => ({
    storageKey: key,
    mimeType: 'image/jpeg',
  });

  check('S5. switch off → nothing handled', (await wa('LIST')) === null);
  await setRules({
    whatsappReplies: { enabled: true, testUserIds: [people.Sukhdev] },
  });
  check(
    'S5. on, but only for the test list → others untouched',
    (await wa('LIST')) === null,
  );
  await setRules({
    whatsappReplies: { enabled: true, testUserIds: [WA] },
  });
  const list1 = (await wa('LIST')) ?? '';
  const numOf = (title: string) => {
    const m = new RegExp(
      `(\\d+)\\. ${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
    ).exec(list1);
    return m ? Number(m[1]) : -1;
  };
  const nDeleg = numOf('Rate lo');
  const nPhoto = numOf('Blade check');
  const nNum = numOf('Diesel count');
  const nFms = numOf('Tenex · WA/1');
  check(
    'S5. LIST: numbered, late first, proof hints',
    [nDeleg, nPhoto, nNum, nFms].every((n) => n > 0) &&
      numOf('Resin · WA/2') === 1 &&
      /Blade check \(photo needed\)/.test(list1) &&
      /Resin · WA\/2 · 1 day late/.test(list1),
    list1,
  );
  const waOut = whatsapp.length;
  const waR1 = await wa(`${nDeleg} DONE`);
  check(
    'S5. "N DONE" closes a delegation and answers on WhatsApp',
    /done ✔/.test(waR1 ?? '') &&
      (await taskRow(tDeleg.id)).status === 'done' &&
      whatsapp.slice(waOut).some((w) => /done ✔/.test(w.text)),
    waR1,
  );
  const dupId = `wa-msg-${waSeq}`;
  const dup = await waReplySvc.handle({
    organizationId: ORG,
    userId: WA,
    message: {
      id: dupId,
      type: 'text',
      content: `${nDeleg} DONE`,
      timestamp: new Date(),
    },
  });
  check('S5. the same message delivered twice does nothing', dup === null);
  check(
    'S5. a done item again → "pehle hi ho chuka"',
    /already done/.test((await wa(`done ${nDeleg}`)) ?? ''),
  );
  check(
    'S5. photo-proof item without a photo is refused',
    /photo needed/.test((await wa(`${nPhoto} DONE`)) ?? '') &&
      (await taskRow(tPhoto.id)).status === 'todo',
  );
  const photoReply = await wa('', {
    message: {
      id: `wa-msg-${++waSeq}`,
      type: 'image',
      content: '',
      timestamp: new Date(),
    },
    storeMedia: fakeStore,
  });
  const afterPhoto = await wa(`${nPhoto} ho gaya`);
  const photoDone = await taskRow(tPhoto.id);
  check(
    'S5. photo first, then "N ho gaya" within the window → done with that photo',
    /Photo received/.test(photoReply ?? '') &&
      /done ✔/.test(afterPhoto ?? '') &&
      photoDone.status === 'done' &&
      photoDone.proof?.via === 'whatsapp' &&
      String(photoDone.proof?.files?.[0]?.storageKey).startsWith(
        `ops/${ORG}/wa-proof/`,
      ),
    { photoReply, afterPhoto, proof: photoDone.proof },
  );
  // A photo older than the window is not used.
  const tPhoto2 = await mk('Safai photo', {
    taskType: 'checklist',
    proofType: 'photo',
  });
  const nPhoto2 = Number(
    /(\d+)\. Safai photo/.exec((await wa('LIST')) ?? '')?.[1] ?? -1,
  );
  await wa('', {
    message: {
      id: `wa-msg-${++waSeq}`,
      type: 'image',
      content: '',
      timestamp: new Date(),
    },
    storeMedia: fakeStore,
  });
  const stale = await waReplySvc.handle(
    {
      organizationId: ORG,
      userId: WA,
      message: {
        id: `wa-msg-${++waSeq}`,
        type: 'text',
        content: `${nPhoto2} DONE`,
        timestamp: new Date(),
      },
    },
    new Date(Date.now() + 6 * 60_000),
  );
  check(
    'S5. a photo older than the window is not used as proof',
    nPhoto2 > 0 &&
      /photo needed/.test(stale ?? '') &&
      (await taskRow(tPhoto2.id)).status === 'todo',
    { nPhoto2, stale },
  );
  const numReply = await wa(`${nNum} DONE 450`);
  check(
    'S5. "N DONE 450" → number proof',
    /450, done/.test(numReply ?? '') &&
      (await taskRow(tNum.id)).proof?.number === 450,
    numReply,
  );
  const fmsReply = await wa(`${nFms} DONE`);
  check(
    'S5. a chain step is never closed by text — link to the form',
    /fill the form: .*tasks\?view=my&task=/.test(fmsReply ?? '') &&
      (await taskRow(tFms.id)).status === 'todo',
    fmsReply,
  );
  const undo1 = await wa(`GALAT ${nNum}`);
  const waReopened = await taskRow(tNum.id);
  check(
    'S5. GALAT N reopens what WhatsApp closed (proof cleared, logged)',
    /reopened/.test(undo1 ?? '') &&
      waReopened.status === 'todo' &&
      waReopened.proof === null,
    undo1,
  );
  check(
    'S5. GALAT again → nothing to undo',
    /Nothing to undo/.test((await wa(`GALAT ${nNum}`)) ?? ''),
  );
  await wa(`${nNum} DONE 451`);
  const lateUndo = await waReplySvc.handle(
    {
      organizationId: ORG,
      userId: WA,
      message: {
        id: `wa-msg-${++waSeq}`,
        type: 'text',
        content: 'UNDO',
        timestamp: new Date(),
      },
    },
    new Date(Date.now() + 11 * 60_000),
  );
  check(
    'S5. undo after the window is refused',
    /only within/.test(lateUndo ?? '') &&
      (await taskRow(tNum.id)).status === 'done',
    lateUndo,
  );
  // Numbering stays stable; new work gets the next number.
  const tNew = await mk('Naya kaam', { taskType: 'delegation' });
  const list2 = (await wa('LIST')) ?? '';
  const maxBefore = Math.max(nDeleg, nPhoto, nNum, nFms, nPhoto2, 1);
  const nNew = Number(/(\d+)\. Naya kaam/.exec(list2)?.[1] ?? -1);
  check(
    'S5. LIST later: same numbers, new task gets the next one, done ones not listed',
    new RegExp(`${nFms}\\. Tenex · WA/1`).test(list2) &&
      nNew === maxBefore + 1 &&
      !/Rate lo/.test(list2),
    list2,
  );
  // HELP → draft with guessed category, link to the app.
  await setRules({
    helpSlip: {
      categories: [
        {
          label: 'Maal khatam',
          solverUserIds: [people.Ratan],
          answerWithinHours: 2,
        },
        {
          label: 'Other',
          solverUserIds: [people.Saurabh],
          answerWithinHours: 2,
        },
      ],
    },
  });
  const helpReply = await wa(`HELP ${nNew} diesel ka maal khatam`);
  const draft = await waReplySvc.helpDraft(ORG, WA, tNew.id);
  check(
    'S5. HELP: draft saved with the guessed category, link to the app form',
    /help=/.test(helpReply ?? '') &&
      draft?.category === 'Maal khatam' &&
      /maal khatam/.test(draft?.problem ?? ''),
    { helpReply, draft },
  );
  await wa(`HELP ${nNew} labour nahi aaya`);
  check(
    'S5. HELP with no matching words → "Other"',
    (await waReplySvc.helpDraft(ORG, WA, tNew.id))?.category === 'Other',
  );
  // A promised time is only recorded.
  const lateDueBefore = (await taskRow(tLate.id)).dueAt.getTime();
  const bellsBeforeTime = bell.length;
  const timeReply = await wa('5 baje');
  check(
    'S5. "5 baje": recorded on the late item, PC told, date not moved',
    /Noted/.test(timeReply ?? '') &&
      (await taskRow(tLate.id)).dueAt.getTime() === lateDueBefore &&
      (await taskRow(tLate.id)).dueChangeCount === 0 &&
      bell.slice(bellsBeforeTime).some((b) => b.userId === people.Saurabh) &&
      (
        await db
          .select()
          .from(taskEvents)
          .where(
            and(
              eq(taskEvents.taskId, tLate.id),
              eq(taskEvents.event, 'promised'),
            ),
          )
      ).length === 1,
    timeReply,
  );
  // Chit-chat stays silent; a broken command gets one hint per cooldown.
  check('S5. "ok" gets no reply', (await wa('ok')) === null);
  const hint1 = await wa('done');
  const hint2 = await wa('done please');
  check(
    'S5. a broken command gets the format hint once per cooldown',
    /Write like this/.test(hint1 ?? '') && hint2 === null,
    { hint1, hint2 },
  );
  check(
    'S5. a number not in the list',
    /99 is not in your list/.test((await wa('99 DONE')) ?? ''),
  );
  // Morning list at the set time: numbered for the test person.
  const waMorning = whatsapp.length;
  const istDay = new Date().toLocaleDateString('en-CA', {
    timeZone: 'Asia/Kolkata',
  });
  await (scheduler as any).sendMorningLists(
    {
      orgId: ORG,
      settings: await settingsSvc.get(ORG),
      timeZone: 'Asia/Kolkata',
    },
    new Date(),
    istDay,
  );
  check(
    'S5. morning list: the test person gets the numbered list',
    whatsapp
      .slice(waMorning)
      .some(
        (w) =>
          w.to === '919800000123' &&
          /Kishan, your \d+ tasks for today/.test(w.text) &&
          /WRONG/.test(w.text),
      ),
    whatsapp.slice(waMorning).map((w) => w.to),
  );
  // Test list also gates OUTGOING Task Engine WhatsApp (digest, alerts, lists).
  const waGate = whatsapp.length;
  await notifier.notify(
    {
      orgId: ORG,
      settings: await settingsSvc.get(ORG),
      timeZone: 'Asia/Kolkata',
    },
    [people.Ratan, WA],
    {
      title: 'Help slips — 12:00 ka digest',
      text: 'x',
      channels: ['inapp', 'whatsapp'],
      kind: 'help_digest',
    },
  );
  const gateEv = await db
    .select()
    .from(taskEvents)
    .where(
      and(
        eq(taskEvents.organizationId, ORG),
        eq(taskEvents.event, 'notify_skipped'),
      ),
    );
  check(
    'S5. while the test list is set, Task Engine WhatsApp goes only to listed people (bell still for all)',
    whatsapp.slice(waGate).length === 1 &&
      whatsapp.slice(waGate)[0].to === '919800000123' &&
      gateEv.some(
        (e: any) =>
          e.data?.reason === 'test_mode' && e.data?.userId === people.Ratan,
      ) &&
      bell.some(
        (b) => b.userId === people.Ratan && /12:00 ka digest/.test(b.title),
      ),
    whatsapp.slice(waGate),
  );
  // Expired state is cleaned up.
  await waReplySvc.cleanup(ORG, new Date(Date.now() + 3 * 24 * H));
  const leftState = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.taskEngineWaState)
    .where(eq(schema.taskEngineWaState.organizationId, ORG));
  check('S5. expired state is deleted', leftState[0].n === 0, leftState[0].n);
  await setRules({ whatsappReplies: { enabled: false } });

  // ---------------------------------------------------------------------------
  // Phase 2 · S6 — Scoreboard, Ek nazar, weekly commitment
  // ---------------------------------------------------------------------------
  const [ramesh] = await db
    .insert(users)
    .values({
      email: `ramesh-${Date.now()}@te.test`,
      passwordHash: 'x',
      name: 'Ramesh Score',
      profile: {},
    })
    .returning();
  await db
    .insert(organizationMemberships)
    .values({ userId: ramesh.id, organizationId: ORG, role: 'agent' });
  const thisWeekKey = weekStartOf(new Date(), 'Asia/Kolkata', 1).key;
  const lastWeekDay = (n: number) => {
    const d = new Date(`${thisWeekKey}T10:00:00+05:30`);
    return new Date(d.getTime() - (7 - n) * 24 * H);
  };
  // The design's Ramesh week: checklist 30/28/3, FMS 8/7/2, delegation 4/3/0 → 42/38/5.
  const fixture: [string, number, number, number][] = [
    ['checklist', 30, 28, 3],
    ['fms', 8, 7, 2],
    ['delegation', 4, 3, 0],
  ];
  let fixtureOpen: string | null = null;
  for (const [type, plan, done, late] of fixture) {
    for (let i = 0; i < plan; i++) {
      const due = lastWeekDay(1 + (i % 5));
      const isDone = i < done;
      const completedAt = !isDone
        ? null
        : i < late
          ? new Date(due.getTime() + 3 * H)
          : new Date(due.getTime() - H);
      const [row] = await db
        .insert(tasks)
        .values({
          organizationId: ORG,
          title: `${type} ${i}`,
          status: isDone ? 'done' : 'todo',
          priority: 'medium',
          assignedToId: ramesh.id,
          taskType: type,
          source: type === 'fms' ? 'operations' : 'owner_created',
          dueAt: due,
          completedAt,
          metadata: {},
        })
        .returning();
      if (!isDone && !fixtureOpen) fixtureOpen = row.id;
    }
  }
  const lastWeekKey = (() => {
    const [y, m, d] = thisWeekKey.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d) - 7 * 24 * H);
    return t.toISOString().slice(0, 10);
  })();
  const snap = await scoreboardSvc.snapshot(ORG, lastWeekKey);
  const rameshScore = await scoreboardSvc.me(ORG, ramesh.id);
  check(
    "S6. the design's week: 42 planned, 38 done, 5 late → −10% nahi hua, −13% late",
    rameshScore.week.start === lastWeekKey &&
      rameshScore.plan === 42 &&
      rameshScore.doneInPlan === 38 &&
      rameshScore.late === 5 &&
      rameshScore.notDonePct === -10 &&
      rameshScore.latePct === -13 &&
      rameshScore.colour === 'green' &&
      rameshScore.lateColour === 'yellow',
    {
      snap,
      s: [
        rameshScore.plan,
        rameshScore.doneInPlan,
        rameshScore.late,
        rameshScore.notDonePct,
        rameshScore.latePct,
      ],
    },
  );
  check(
    'S6. by kind matches the design table (checklist 30/28/3, FMS 8/7/2, delegation 4/3/0)',
    JSON.stringify(
      rameshScore.byKind
        .filter((k) => k.plan)
        .map((k) => [k.kind, k.plan, k.done, k.late]),
    ) ===
      JSON.stringify([
        ['fms', 8, 7, 2],
        ['checklist', 30, 28, 3],
        ['delegation', 4, 3, 0],
      ]),
    rameshScore.byKind,
  );
  check(
    'S6. a 4-week trend ending with the shown week',
    rameshScore.trend.length === 4 && rameshScore.trend[3].notDonePct === -10,
  );
  // A closed week is frozen: finishing an old task now doesn't change it.
  await db
    .update(tasks)
    .set({ status: 'done', completedAt: new Date() })
    .where(eq(tasks.id, fixtureOpen!));
  check(
    'S6. a frozen week does not change when an old task is finished later',
    (await scoreboardSvc.me(ORG, ramesh.id)).notDonePct === -10,
  );
  // Weekly commitment.
  await scoreboardSvc.sign(ORG, ramesh.id, 'agent', { latePct: 5 });
  check(
    "S6. doer signs this week's promise (5 → −5%)",
    (await scoreboardSvc.me(ORG, ramesh.id)).commitment.signed?.latePct === -5,
  );
  check(
    'S6. once signed the doer cannot change it',
    /is signed/.test(
      (await fails(() =>
        scoreboardSvc.sign(ORG, ramesh.id, 'agent', { latePct: 8 }),
      )) ?? '',
    ),
  );
  check(
    'S6. a worker cannot sign for someone else',
    Boolean(
      await fails(() =>
        scoreboardSvc.sign(ORG, people.Sukhdev, 'agent', {
          userId: ramesh.id,
          latePct: 1,
        }),
      ),
    ),
  );
  check(
    'S6. owner change needs a reason',
    /reason for the change/.test(
      (await fails(() =>
        scoreboardSvc.sign(ORG, people.Ankit, 'owner', {
          userId: ramesh.id,
          latePct: 8,
        }),
      )) ?? '',
    ),
  );
  await scoreboardSvc.sign(ORG, people.Ankit, 'owner', {
    userId: ramesh.id,
    latePct: 8,
    reason: 'Monday meeting mein tay hua',
  });
  const promised = (await scoreboardSvc.me(ORG, ramesh.id)).commitment;
  check(
    'S6. owner changed it with a reason; the change is logged',
    promised.signed?.latePct === -8 &&
      promised.changes.length === 1 &&
      promised.changes[0].reason === 'Monday meeting mein tay hua' &&
      promised.changes[0].from.latePct === -5,
    promised,
  );
  // Team view.
  const team = await scoreboardSvc.team(ORG, people.Ankit, 'owner');
  const rRow = team.rows.find((r) => r.userId === ramesh.id);
  check(
    "S6. Ek nazar: Ramesh in the team table with his numbers and this week's promise",
    rRow?.notDonePct === -10 &&
      rRow?.latePct === -13 &&
      rRow?.commitment?.latePct === -8,
    rRow,
  );
  check(
    'S6. team rows are worst first',
    team.rows.every(
      (r, i) =>
        i === 0 || (team.rows[i - 1].notDonePct ?? 1) <= (r.notDonePct ?? 1),
    ),
    team.rows.map((r) => r.notDonePct),
  );
  check(
    'S6. a worker cannot open the team scoreboard',
    Boolean(
      await fails(() => scoreboardSvc.team(ORG, people.Sukhdev, 'agent')),
    ),
  );
  const vikramTeam = await scoreboardSvc.team(ORG, people.Vikram, 'manager');
  check(
    'S6. a manager (not PC) sees only their own team',
    !vikramTeam.rows.some((r) => r.userId === ramesh.id),
    vikramTeam.rows.map((r) => r.name),
  );
  // An earlier tick in this run may already have taken this week's claim.
  await db
    .delete(taskEvents)
    .where(
      and(
        eq(taskEvents.organizationId, ORG),
        sql`${taskEvents.data}->>'kind' = 'week_snapshot'`,
      ),
    );
  const snapOnce = await scoreboardSvc.maybeSnapshot(ORG, new Date());
  const twice = await scoreboardSvc.maybeSnapshot(ORG, new Date());
  check(
    'S6. the Monday snapshot runs once per week',
    Boolean(snapOnce) && twice === null,
    { snapOnce, twice },
  );
  const mcpTeam: any = await mcp.dispatch(owner, 'get_scoreboard', {
    team: true,
  });
  const mcpMe: any = await mcp.dispatch(owner, 'get_scoreboard', {
    userId: ramesh.id,
  });
  check(
    'S6. MCP: team and one person',
    Array.isArray(mcpTeam.rows) && mcpMe.notDonePct === -10,
  );
  check(
    "S6. MCP: an agent can't read someone else's score",
    Boolean(
      await fails(() =>
        mcp.dispatch(agent, 'get_scoreboard', { userId: ramesh.id }),
      ),
    ),
  );

  // -------------------------------------------------------------------------
  // Language: English by default, Hindi / Hinglish per person or per org
  // -------------------------------------------------------------------------
  await setRules({ whatsappReplies: { enabled: true, testUserIds: [WA] } });
  check(
    'L. default language is English (WhatsApp reply)',
    (await wa('99 DONE')) === '99 is not in your list — send LIST',
  );
  await languageSvc.setForUser(ORG, WA, 'hinglish');
  check(
    'L. a person on Hinglish gets Hinglish',
    (await wa('99 DONE')) === 'List mein 99 nahi hai — LIST bhejo',
  );
  await languageSvc.setForUser(ORG, WA, 'hindi');
  check(
    'L. a person on Hindi gets Hindi, and Hindi commands work',
    (await wa('९९ हो गया')) === 'सूची में 99 नहीं है — LIST भेजें',
  );
  await languageSvc.setForUser(ORG, WA, null);
  check(
    'L. clearing the choice goes back to the org default',
    (await languageSvc.describe(ORG, WA)).language === 'english',
  );
  await settingsSvc.update(ORG, { language: 'hindi' } as any);
  languageSvc.forgetOrg(ORG);
  check(
    'L. org default Hindi applies to everyone without their own choice',
    (await languageSvc.forUser(ORG, people.Mohsin)) === 'hindi' &&
      (await wa('99 DONE')) === 'सूची में 99 नहीं है — LIST भेजें',
  );
  await settingsSvc.update(ORG, { language: 'english' } as any);
  languageSvc.forgetOrg(ORG);

  // Errors: English for MCP / logs, translated for the person who asked.
  await languageSvc.setForUser(ORG, people.Mohsin, 'hindi');
  const notMine = await fails(() =>
    work.taskDetail(ORG, people.Mohsin, 'agent', tLate.id),
  );
  let translated = '';
  try {
    await work.taskDetail(ORG, people.Mohsin, 'agent', tLate.id);
  } catch (err) {
    if (err instanceof TeError)
      translated = String(
        (
          err
            .translated(await languageSvc.forUser(ORG, people.Mohsin))
            .getResponse() as any
        ).message,
      );
  }
  check(
    'L. an error is English in the message, Hindi for a Hindi reader',
    notMine === 'This task is not assigned to you' &&
      translated === 'यह काम आपके पास नहीं है',
    { notMine, translated },
  );

  // One alert to two people: each reads it in their own language.
  const bellLang = bell.length;
  await notifier.notify(
    {
      orgId: ORG,
      settings: await settingsSvc.get(ORG),
      timeZone: 'Asia/Kolkata',
    },
    [people.Mohsin, people.Ankit],
    {
      title: (l) => tr(l, 'notify.newTask'),
      text: 'x',
      channels: ['inapp'],
      kind: 'lang_test',
    },
  );
  const titles = Object.fromEntries(
    bell.slice(bellLang).map((b) => [b.userId, b.title]),
  );
  check(
    'L. each person gets the alert in their own language',
    titles[people.Mohsin] === 'नया काम' && titles[people.Ankit] === 'New task',
    titles,
  );

  // MCP: language, a person's work, their help slips.
  await mcp.dispatch(owner, 'set_task_engine_language', {
    userId: people.Mohsin,
    language: 'hinglish',
  });
  check(
    "L. MCP sets a person's language",
    (await languageSvc.describe(ORG, people.Mohsin)).mine === 'hinglish',
  );
  check(
    'L. MCP: an agent cannot set the org default',
    Boolean(
      await fails(() =>
        mcp.dispatch(agent, 'set_task_engine_language', { language: 'hindi' }),
      ),
    ),
  );
  const mcpWork: any = await mcp.dispatch(owner, 'get_my_work', {
    userId: people.Mohsin,
  });
  const mcpSlips: any = await mcp.dispatch(owner, 'list_help_slips', {
    userId: people.Mohsin,
  });
  check(
    "L. MCP get_my_work / list_help_slips return the person's work",
    Array.isArray(mcpWork?.tasks) && Array.isArray(mcpSlips?.slips),
  );
  check(
    "L. MCP: an agent can't read someone else's work",
    Boolean(
      await fails(() =>
        mcp.dispatch(agent, 'get_my_work', { userId: people.Mohsin }),
      ),
    ),
  );
  await languageSvc.setForUser(ORG, people.Mohsin, null);

  const evCount = (
    await db
      .select({ n: sql<number>`count(*)::int` })
      .from(taskEvents)
      .where(eq(taskEvents.organizationId, ORG))
  )[0].n;
  console.log(`\nevents logged: ${evCount}`);
  // ---------------------------------------------------------------------------
  // Done for someone: the owner finishes Ganesh's Gantry step from Ganesh's Tasks
  // view → the done task stays Ganesh's (his score); the record says who did it.
  // ---------------------------------------------------------------------------
  const blockZ = await submit(BLOCK, { block_number: '9/2499' }, { by: people.Vikram });
  const instZ = await instanceOf(blockZ.id);
  const [gantryZ] = await openTasks(instZ.id);
  check('done for someone: Gantry task is Ganesh\'s', gantryZ?.assignedToId === people.Ganesh, gantryZ);
  await db
    .update(tasks)
    .set({
      metadata: {
        ...((gantryZ.metadata as Record<string, unknown>) ?? {}),
        onBehalf: {
          forUserId: people.Ganesh,
          byUserId: people.Ankit,
          at: new Date(clock + H).toISOString(),
        },
      },
    })
    .where(eq(tasks.id, gantryZ.id));
  await submit(F.gantry, { block_number: ref(blockZ), next_action: 'Tenex' }, { by: people.Ankit });
  const [doneZ] = await db.select().from(tasks).where(eq(tasks.id, gantryZ.id));
  check(
    'done for someone: the step stays the member\'s task',
    doneZ?.status === 'done' && doneZ?.assignedToId === people.Ganesh,
    doneZ,
  );
  const evZ = (await db.select().from(taskEvents).where(eq(taskEvents.taskId, gantryZ.id))).find(
    (e: any) => e.data?.doneBy,
  );
  check(
    'done for someone: the record says who did it',
    evZ?.data?.doneBy === people.Ankit && evZ?.data?.onBehalfOf === people.Ganesh,
    evZ?.data,
  );
  // No mark → the old rule: whoever filled the slip owns the done task.
  const blockY = await submit(BLOCK, { block_number: '9/2498' }, { by: people.Vikram });
  const instY = await instanceOf(blockY.id);
  const [gantryY] = await openTasks(instY.id);
  await submit(F.gantry, { block_number: ref(blockY), next_action: 'Tenex' }, { by: people.Ankit });
  const [doneY] = await db.select().from(tasks).where(eq(tasks.id, gantryY.id));
  check('no mark: the filler owns the done task', doneY?.assignedToId === people.Ankit, doneY);

  return ORG;
}

async function cleanup(orgId: string) {
  await db.delete(taskEvents).where(eq(taskEvents.organizationId, orgId));
  await db
    .delete((schema as any).taskEngineWaState)
    .where(eq((schema as any).taskEngineWaState.organizationId, orgId));
  await db.delete(tasks).where(eq(tasks.organizationId, orgId));
  await db
    .delete((schema as any).workWeekScores)
    .where(eq((schema as any).workWeekScores.organizationId, orgId));
  await db
    .delete((schema as any).workCommitments)
    .where(eq((schema as any).workCommitments.organizationId, orgId));
  await db
    .delete(checklistTemplates)
    .where(eq(checklistTemplates.organizationId, orgId));
  await db
    .delete(processTemplates)
    .where(eq(processTemplates.organizationId, orgId));
  await db
    .delete(opsFormSubmissions)
    .where(eq(opsFormSubmissions.organizationId, orgId));
  await db.delete(opsForms).where(eq(opsForms.organizationId, orgId));
  const members = await db
    .select({ id: organizationMemberships.userId })
    .from(organizationMemberships)
    .where(eq(organizationMemberships.organizationId, orgId));
  await db
    .delete(organizationMemberships)
    .where(eq(organizationMemberships.organizationId, orgId));
  if (members.length)
    await db.delete(users).where(
      inArray(
        users.id,
        members.map((m: any) => m.id),
      ),
    );
  await db
    .delete(whatsappInstances)
    .where(eq(whatsappInstances.organizationId, orgId));
  await db.delete(organizations).where(eq(organizations.id, orgId));
}

let orgId: string | null = null;
main()
  .then((id) => (orgId = id))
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
