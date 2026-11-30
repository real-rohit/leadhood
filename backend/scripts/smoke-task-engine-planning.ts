/**
 * Local-only check of planning (plan the next step before it starts), the
 * planned day opening, "I'm doing it" and one entry per item per step.
 * Creates a throwaway org, runs blocks through, deletes it at the end.
 * Run: npx tsx scripts/smoke-task-engine-planning.ts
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

import { assertStepSlipAllowed } from '../src/modules/task-engine/utils/slip-guard.js';
import { zonedDateKey, addDaysToKey } from '../src/shared/utils/org-timezone.util.js';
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


  const TZ = 'Asia/Kolkata';
  const today = zonedDateKey(new Date(), TZ);
  const tomorrow = addDaysToKey(today, 1);
  const tplId = report.templateId!;
  const errKey = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      return null;
    } catch (e: any) {
      return e instanceof TeError ? e.key : String(e?.message ?? e);
    }
  };

  // Planning on Gantry: Ganesh plans Cutting / Dressing / Vacuum; Cutting takes 2 a day.
  await templatesSvc.updateStep(ORG, tplId, stepId('gantry'), {
    decision: null,
    planning: {
      on: true,
      plannerUserIds: [people.Ganesh],
      options: ['cutting', 'dressing', 'vacuum'],
      shifts: ['Day', 'Night'],
      remindAfterDays: 2,
    },
  });
  await templatesSvc.updateStep(ORG, tplId, stepId('cutting'), {
    dailyLimit: 2,
    claimHours: 2,
    assigneeUserIds: [people.Ajay, people.Mohsin],
    assigneeMode: 'anyone',
  });
  const t2 = await templatesSvc.getTemplate(ORG, tplId);
  check(
    'setting saved: planning on gantry, cutting limit 2, claim 2h',
    !!t2.steps.find((s) => s.key === 'gantry')?.planning?.on &&
      t2.steps.find((s) => s.key === 'cutting')?.dailyLimit === 2 &&
      t2.steps.find((s) => s.key === 'cutting')?.claimHours === 2,
  );

  const blocks: any[] = [];
  for (const n of ['P/1', 'P/2', 'P/3', 'P/4']) {
    const b = await submit(BLOCK, { block_number: n }, { by: people.Vikram });
    blocks.push(b);
    await submit(F.gantry, { block_number: ref(b), next_action: 'Cutting' });
  }
  const inst = await Promise.all(blocks.map((b) => instanceOf(b.id)));
  const waitOf = async (i: number): Promise<any> =>
    (await allTasks(inst[i].id)).find(
      (t: any) => t.status === 'on_hold' && t.metadata?.plan,
    );
  const bellBefore = bell.length;
  check(
    'gantry form → block waits (held, no deadline), no open task',
    (await Promise.all(inst.map((i) => openTasks(i.id)))).every((o) => o.length === 0) &&
      !!(await waitOf(0)) &&
      (await waitOf(0)).dueAt === null &&
      (await waitOf(0)).metadata.plan.suggested === 'cutting',
  );
  const holds = await engine.listHolds(ORG, people.Ankit, 'owner');
  check('waiting items are not in the hold list', holds.length === 0, holds);

  const listsGanesh = await planningSvc.lists(ORG, people.Ganesh, 'agent');
  const listsAjay = await planningSvc.lists(ORG, people.Ajay, 'agent');
  const listsOwner = await planningSvc.lists(ORG, people.Ankit, 'owner');
  check(
    'lists: planner sees Gantry with 4, non-planner sees none, owner sees it',
    listsGanesh.lists.length === 1 &&
      listsGanesh.lists[0].count === 4 &&
      listsAjay.lists.length === 0 &&
      listsOwner.lists[0]?.count === 4,
    { listsGanesh, listsAjay },
  );
  const items = await planningSvc.items(ORG, people.Ganesh, 'agent', stepId('gantry'));
  check(
    'items: 4 waiting, oldest first, options with cutting people + limit',
    items.allowed === true &&
      items.items.length === 4 &&
      items.items[0].number === 'P/1' &&
      items.options.some(
        (o: any) => o.key === 'cutting' && o.dailyLimit === 2 && o.people.length === 2,
      ),
    items,
  );

  // One entry per step: Gantry again for P/1 is refused (it waits after Gantry).
  const gantryFields = (await db.select().from(opsForms).where(eq(opsForms.id, F.gantry)))[0].fields;
  check(
    'second Gantry entry for a waiting block is refused',
    (await errKey(() =>
      assertStepSlipAllowed(db, ORG, F.gantry, gantryFields, { block_number: ref(blocks[0]) }, people.Ajay, TZ),
    )) === 'slip.alreadyFilled',
  );

  const waitIds = await Promise.all([0, 1, 2, 3].map(async (i) => (await waitOf(i)).id));
  check(
    'a non-planner cannot plan',
    (await errKey(() =>
      engine.planItems(ORG, people.Ajay, 'agent', {
        taskIds: [waitIds[0]],
        toStepKey: 'cutting',
        date: today,
      }),
    )) === 'planning.notPlanner',
  );
  check(
    'a past day is refused',
    (await errKey(() =>
      engine.planItems(ORG, people.Ganesh, 'agent', {
        taskIds: [waitIds[0]],
        toStepKey: 'cutting',
        date: addDaysToKey(today, -1),
      }),
    )) === 'planning.pastDate',
  );
  const r1 = await engine.planItems(ORG, people.Ganesh, 'agent', {
    taskIds: [waitIds[0], waitIds[1]],
    toStepKey: 'cutting',
    date: today,
    assigneeUserIds: [people.Ajay],
    batch: 'Lot A',
    shift: 'Day',
  });
  const openA = (await openTasks(inst[0].id))[0];
  check(
    'plan 2 for today with Ajay → open Cutting tasks, deadline, lot, order',
    r1.ok === true &&
      r1.planned === 2 &&
      openA?.processStepId === stepId('cutting') &&
      openA.assignedToId === people.Ajay &&
      !!openA.dueAt &&
      openA.plannedFor === today &&
      openA.metadata.planned.batch === 'Lot A' &&
      openA.metadata.planned.shift === 'Day' &&
      openA.metadata.planned.order === 1,
    { r1, openA },
  );
  check(
    'Ajay was told about today\'s work',
    bell.slice(bellBefore).some((b) => b.userId === people.Ajay),
  );
  const r2 = await engine.planItems(ORG, people.Ganesh, 'agent', {
    taskIds: [waitIds[2]],
    toStepKey: 'cutting',
    date: today,
  });
  check(
    'over the daily limit → asks first',
    r2.ok === false && (r2 as any).needsConfirm && (r2 as any).limit === 2 && (r2 as any).already === 2,
    r2,
  );
  const bellMid = bell.length;
  const r3 = await engine.planItems(ORG, people.Ganesh, 'agent', {
    taskIds: [waitIds[2], waitIds[3]],
    toStepKey: 'cutting',
    date: tomorrow,
  });
  const planned3 = (await allTasks(inst[2].id)).find(
    (t: any) => t.processStepId === stepId('cutting'),
  );
  check(
    'plan for tomorrow → kept back: held, no deadline, nobody told',
    r3.ok === true &&
      planned3?.status === 'on_hold' &&
      planned3.dueAt === null &&
      planned3.metadata.planned.waiting === true &&
      bell.length === bellMid &&
      (await openTasks(inst[2].id)).length === 0,
    { r3, planned3 },
  );
  const cal = await planningSvc.calendar(ORG, people.Ganesh, 'agent', { from: today, to: tomorrow });
  check(
    'calendar shows 4 planned (2 today, 2 tomorrow) that the planner may change',
    cal.items.length === 4 &&
      cal.items.filter((i: any) => i.date === tomorrow).length === 2 &&
      cal.items.every((i: any) => i.canChange),
    cal.items,
  );

  // Tomorrow's message (evening) then the day comes.
  await planningSvc.tellTomorrow(ORG, await settingsSvc.get(ORG), new Date(`${today}T15:00:00Z`));
  check(
    'evening: Ajay and Mohsin hear about tomorrow',
    bell.some((b) => b.userId === people.Mohsin && /P\/3/.test(b.content)),
    bell.slice(-3),
  );
  await engine.openPlannedTasks(ORG, new Date(Date.now() + 30 * H));
  const opened3 = (await openTasks(inst[2].id))[0];
  check(
    'next morning: planned work opens with a deadline',
    opened3?.status === 'todo' && !!opened3.dueAt && opened3.metadata.planned.waiting === false,
    opened3,
  );

  // Replan P/4 (still waiting) to today, then send it back to planning.
  const p4 = (await allTasks(inst[3].id)).find((t: any) => t.processStepId === stepId('cutting'))!;
  const re = await engine.replanTask(ORG, people.Ganesh, 'agent', p4.id, { date: today, force: true });
  const p4b = (await allTasks(inst[3].id)).find((t: any) => t.id === p4.id)!;
  check('replan to today opens it now', re.ok === true && p4b.status === 'todo' && !!p4b.dueAt, { re, p4b });
  await engine.unplanTask(ORG, people.Ganesh, 'agent', p4.id, {});
  check(
    'unplan → back in the waiting list, suggested = cutting',
    (await openTasks(inst[3].id)).length === 0 &&
      (await waitOf(3))?.metadata.plan.suggested === 'cutting',
  );

  // "I'm doing it" on P/3 (shared by Ajay + Mohsin).
  await engine.claimTask(ORG, people.Mohsin, 'agent', opened3.id);
  check(
    'Ajay cannot take what Mohsin took',
    (await errKey(() => engine.claimTask(ORG, people.Ajay, 'agent', opened3.id))) === 'claim.taken',
  );
  const cuttingFields = (await db.select().from(opsForms).where(eq(opsForms.id, F.blade)))[0].fields;
  check(
    'Ajay filling Cutting for P/3 while Mohsin has it → refused',
    (await errKey(() =>
      assertStepSlipAllowed(db, ORG, F.blade, cuttingFields, { new_field: ref(blocks[2]) }, people.Ajay, TZ),
    )) === 'slip.claimedByOther',
  );
  check(
    'Mohsin himself may fill it',
    (await errKey(() =>
      assertStepSlipAllowed(db, ORG, F.blade, cuttingFields, { new_field: ref(blocks[2]) }, people.Mohsin, TZ),
    )) === null,
  );
  await engine.releaseExpiredClaims(ORG, new Date(Date.now() + 3 * H));
  const freed: any = (await openTasks(inst[2].id))[0];
  check('claim runs out after 2h → shared again', !freed.metadata.claim && freed.assignedToId === null, freed);

  // Ajay fills Cutting for P/1; Mohsin then cannot fill it again.
  await submit(F.blade, { new_field: ref(blocks[0]) }, { by: people.Ajay });
  check(
    'second Cutting entry for a done block is refused',
    (await errKey(() =>
      assertStepSlipAllowed(db, ORG, F.blade, cuttingFields, { new_field: ref(blocks[0]) }, people.Mohsin, TZ),
    )) === 'slip.alreadyFilled',
  );

  // Planner reminder: P/4 (back in the list) has waited 5 days.
  const w4: any = await waitOf(3);
  await db
    .update(tasks)
    .set({
      metadata: {
        ...w4.metadata,
        plan: { ...w4.metadata.plan, since: new Date(Date.now() - 5 * 24 * H).toISOString() },
      },
    })
    .where(eq(tasks.id, w4.id));
  const bellR = bell.length;
  await planningSvc.remindWaiting(ORG, await settingsSvc.get(ORG), new Date(`${today}T06:00:00Z`));
  check(
    'reminder goes to Ganesh about items waiting 2+ days',
    bell.slice(bellR).some((b) => b.userId === people.Ganesh),
    bell.slice(bellR),
  );
  await planningSvc.remindWaiting(ORG, await settingsSvc.get(ORG), new Date(`${today}T07:00:00Z`));
  check(
    'only once a day',
    bell.slice(bellR).filter((b) => b.userId === people.Ganesh).length === 1,
  );

  // MCP: list + plan the last one through the tool.
  const viaMcp: any = await mcp.dispatch(
    { organizationId: ORG, userId: people.Ganesh, role: 'agent', scopes: ['*'], apiKeyId: 'smoke' } as any,
    'plan_items',
    { taskIds: [(await waitOf(3)).id], toStepKey: 'dressing', date: today },
  ).catch((e: any) => ({ err: e?.message }));
  check('MCP plan_items works', viaMcp?.ok === true || viaMcp?.planned === 1, viaMcp);

  // Switching planning on later: open Cutting work that came from Gantry goes back to the list.
  const gantryPlanning = (await templatesSvc.getTemplate(ORG, tplId)).steps.find(
    (s) => s.key === 'gantry',
  )!.planning;
  await templatesSvc.updateStep(ORG, tplId, stepId('gantry'), { planning: null });
  const late = await submit(BLOCK, { block_number: 'P/9' }, { by: people.Vikram });
  await submit(F.gantry, { block_number: ref(late), next_action: 'Cutting' });
  const instLate = await instanceOf(late.id);
  const before = await openTasks(instLate.id);
  await templatesSvc.updateStep(ORG, tplId, stepId('gantry'), { planning: gantryPlanning });
  const dry = await engine.takeOpenIntoPlanning(ORG, people.Ankit, 'owner', stepId('gantry'), { dryRun: true });
  check(
    'take-open dry run counts the open Cutting task from Gantry only',
    before.length === 1 && before[0].processStepId === stepId('cutting') && dry.count === 1,
    { before: before.map((t: any) => t.title), dry },
  );
  check(
    'take-open is owner / admin only',
    (await errKey(() => engine.takeOpenIntoPlanning(ORG, people.Ganesh, 'agent', stepId('gantry'), {}))) ===
      'planning.notPlanner',
  );
  const moved = await engine.takeOpenIntoPlanning(ORG, people.Ankit, 'owner', stepId('gantry'), {});
  const lateWait: any = (await allTasks(instLate.id)).find((t: any) => t.metadata?.plan && t.status === 'on_hold');
  check(
    'take-open moves it back to the waiting list (suggested cutting), no open task',
    moved.moved === 1 &&
      (await openTasks(instLate.id)).length === 0 &&
      lateWait?.metadata.plan.suggested === 'cutting',
    { moved, lateWait },
  );

  // Planned instead of the form (gantry stock): blocks wait as soon as they reach Gantry.
  const p21 = await submit(BLOCK, { block_number: 'P/21' }, { by: people.Vikram });
  const inst21 = await instanceOf(p21.id);
  check(
    'before switching: P/21 gets a Gantry task',
    (await openTasks(inst21.id))[0]?.processStepId === stepId('gantry'),
  );
  await templatesSvc.updateStep(ORG, tplId, stepId('gantry'), {
    planning: { ...gantryPlanning, mode: 'instead_of_form' },
  });
  const p22 = await submit(BLOCK, { block_number: 'P/22' }, { by: people.Vikram });
  const inst22 = await instanceOf(p22.id);
  const w22: any = (await allTasks(inst22.id)).find((t: any) => t.metadata?.plan);
  check(
    'instead of form: new block waits at Gantry, no Gantry task',
    (await openTasks(inst22.id)).length === 0 &&
      w22?.processStepId === stepId('gantry') &&
      w22.metadata.plan.beforeForm === true,
    w22,
  );
  check(
    'its Gantry form is still allowed (not filled yet)',
    (await errKey(() =>
      assertStepSlipAllowed(db, ORG, F.gantry, gantryFields, { block_number: ref(p22) }, people.Ganesh, TZ),
    )) === null,
  );
  const dry2 = await engine.takeOpenIntoPlanning(ORG, people.Ankit, 'owner', stepId('gantry'), { dryRun: true });
  check('take-open counts the not-started Gantry task', (dry2.byStep as any).Gantry === 1, dry2);
  await engine.takeOpenIntoPlanning(ORG, people.Ankit, 'owner', stepId('gantry'), {});
  check(
    'P/21 Gantry task → waiting at Gantry',
    (await openTasks(inst21.id)).length === 0 &&
      (await allTasks(inst21.id)).some((t: any) => t.metadata?.plan?.beforeForm),
  );
  const r22 = await engine.planItems(ORG, people.Ganesh, 'agent', {
    taskIds: [w22.id],
    toStepKey: 'cutting',
    date: today,
    force: true,
  });
  check(
    'planning it opens Cutting today',
    r22.ok === true && (await openTasks(inst22.id))[0]?.processStepId === stepId('cutting'),
    r22,
  );
  // Filling the Gantry form for a waiting block moves it on by the rules.
  const w21: any = (await allTasks(inst21.id)).find((t: any) => t.metadata?.plan && t.status === 'on_hold');
  await submit(F.gantry, { block_number: ref(p21), next_action: 'Dressing' });
  check(
    'Gantry form on a waiting block → goes to Dressing, wait closed',
    (await openTasks(inst21.id))[0]?.processStepId === stepId('dressing') &&
      (await allTasks(inst21.id)).find((t: any) => t.id === w21.id)?.status === 'done',
  );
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
