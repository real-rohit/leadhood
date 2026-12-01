/**
 * Local-only end-to-end check of safe chain changes and decisions
 * (docs/task-engine-chain-safety-plan.md S1–S6): Chain Health, the impact check
 * before a step save, the change log + undo, a decision at a step, and sending
 * a block to any step by hand. Makes a throwaway org, runs blocks through a
 * small chain, and deletes the org at the end.
 * Run: npx tsx scripts/smoke-task-engine-safety.ts
 */
import { OpsFormsService } from '../src/modules/operations/forms/forms.service.js';
import 'dotenv/config';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as schema from '../src/core/database/schema/index.js';
import { TaskEngineGroupsService } from '../src/modules/task-engine/task-engine-groups.service.js';
import { TaskEngineTemplatesService } from '../src/modules/task-engine/task-engine-templates.service.js';
import { TaskEngineGroupOverviewService } from '../src/modules/task-engine/task-engine-group-overview.service.js';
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
  processSteps,
  processInstances,
  taskEvents,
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
const health = new TaskEngineHealthService(
  dbs,
  templatesSvc,
  engine,
  settingsSvc,
);
const mcp = new McpTaskEngineExecutor(
  dbs,
  engine,
  settingsSvc,
  templatesSvc,
  boardSvc,
  {} as any,
  work,
  new TaskEngineChecklistService(dbs, settingsSvc, groupsSvc, notifier),
  {} as any,
  {} as any,
  {} as any,
  {} as any,
  languageSvc,
  groupsSvc,
  health,
  new TaskEngineGroupOverviewService(dbs, groupsSvc, health, settingsSvc),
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
      name: 'TE Safety Test Org',
      slug: `te-safety-${Date.now()}`,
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
        email: `${name.toLowerCase()}-${Date.now()}@te-safety.test`,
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
  const web = (userId: string) => ({ userId, via: 'web' as const });

  const form = async (name: string, fields: any[]) => {
    const [f] = await db
      .insert(opsForms)
      .values({ organizationId: ORG, name, fields, status: 'published' })
      .returning();
    return f.id as string;
  };
  const JOB = await form('Job card', [
    { key: 'job_no', type: 'text', label: 'Job no' },
  ]);
  const lookup = {
    key: 'job',
    type: 'lookup',
    label: 'Job',
    referenceFormId: JOB,
  };
  const INSPECT = await form('Inspection', [
    lookup,
    {
      key: 'next',
      type: 'select',
      label: 'Next',
      options: ['Cut', 'Polish'],
    },
    { key: 'remark', type: 'text', label: 'Remark' },
  ]);
  const CUT = await form('Cutting done', [lookup]);
  const CUT2 = await form('Cutting v2', [lookup]);
  const POL = await form('Polish done', [lookup]);
  const EXTRA = await form('Extra done', [lookup]);

  // ── Chain: inspect → (decision) → cutting / polish; extra off to the side ──
  const t = await templatesSvc.createTemplate(
    ORG,
    {
      name: 'Shop',
      startFormId: JOB,
      subjectKeyField: 'job_no',
      subjectLabel: 'Job',
    },
    web(people.Owner),
  );
  const T = t.id;
  for (const [key, name, formId, who, go] of [
    ['extra', 'Extra', EXTRA, people.Ravi, '@end'],
    ['polish', 'Polish', POL, people.Meena, '@end'],
    ['cutting', 'Cutting', CUT, people.Ravi, 'polish'],
  ] as const)
    await templatesSvc.createStep(
      ORG,
      T,
      {
        key,
        name,
        formIds: [formId],
        assigneeUserIds: [who],
        slaHours: 48,
        nextRules: [{ when: null, go }],
      },
      web(people.Owner),
    );
  await templatesSvc.createStep(
    ORG,
    T,
    {
      key: 'inspect',
      name: 'Inspect',
      formIds: [INSPECT],
      assigneeUserIds: [people.Ravi],
      slaHours: 24,
      nextRules: [
        { when: { field: 'next', op: 'eq', value: 'Cut' }, go: 'cutting' },
        { when: null, go: 'polish' },
      ],
      decision: { on: true, deciderUserIds: [people.Meena] },
    },
    web(people.Owner),
  );
  let tpl = await templatesSvc.getTemplate(ORG, T);
  const id = (key: string) => tpl.steps.find((s) => s.key === key)!.id;
  await templatesSvc.reorderSteps(
    ORG,
    T,
    [id('inspect'), id('cutting'), id('polish'), id('extra')],
    web(people.Owner),
  );
  await templatesSvc.updateTemplate(ORG, T, { active: true });
  tpl = await templatesSvc.getTemplate(ORG, T);
  check(
    'decision is saved with defaults',
    tpl.steps.find((s) => s.key === 'inspect')!.decision?.slaHours === 4 &&
      tpl.steps.find((s) => s.key === 'inspect')!.decision?.mode ===
        'after_form',
    tpl.steps.find((s) => s.key === 'inspect')!.decision,
  );

  // ── Health on a fresh chain ─────────────────────────────────────────────
  let checks = await health.check(ORG, T);
  check(
    'Health: a step nothing leads to is listed (info)',
    checks.some(
      (c) =>
        c.kind === 'unreachable' &&
        c.stepKey === 'extra' &&
        c.severity === 'info',
    ),
    checks,
  );

  const submit = async (formId: string, payload: Record<string, unknown>) => {
    const [row] = await db
      .insert(opsFormSubmissions)
      .values({
        organizationId: ORG,
        formId,
        payload,
        submittedBy: people.Ravi,
      })
      .returning();
    await engine.handleSubmission({
      organizationId: ORG,
      formId,
      submissionId: row.id,
      actorId: people.Ravi,
      at: new Date(),
    } as any);
    return row;
  };
  const jobs: Record<string, { sub: any; inst: string }> = {};
  const startJob = async (no: string) => {
    const sub = await submit(JOB, { job_no: no });
    const [inst] = await db
      .select()
      .from(processInstances)
      .where(eq(processInstances.subjectSubmissionId, sub.id));
    jobs[no] = { sub, inst: inst.id };
    return jobs[no];
  };
  const ref = (no: string) => ({
    job: { value: no, submissionId: jobs[no].sub.id },
  });
  const openOf = async (no: string) => {
    const rows = await db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.processInstanceId, jobs[no].inst),
          inArray(tasks.status, ['todo', 'in_progress', 'blocked', 'on_hold']),
          isNull(tasks.deletedAt),
        ),
      );
    return rows[0] as any;
  };
  const stepKeyOf = (task: any) => task?.metadata?.stepKey ?? null;

  // ── S5: decision after the form ─────────────────────────────────────────
  await startJob('J-1');
  check('J-1 starts at Inspect', stepKeyOf(await openOf('J-1')) === 'inspect');
  await submit(INSPECT, { ...ref('J-1'), next: 'Cut', remark: 'crack' });
  let d1 = await openOf('J-1');
  check(
    'Inspect form opens a decision task (not the next step)',
    stepKeyOf(d1) === 'inspect' && !!d1?.metadata?.decision,
    d1?.metadata,
  );
  check(
    'the rules only suggest: Cutting is Suggested',
    d1?.metadata?.decision?.suggested === 'cutting',
  );
  check(
    'the decision goes to the decider, not the step people',
    d1?.assignedToId === people.Meena,
    d1?.assignedToId,
  );
  check(
    'decision deadline is ~4 hours',
    !!d1?.dueAt &&
      Math.abs(new Date(d1.dueAt).getTime() - Date.now() - 4 * 3600_000) <
        26 * 3600_000,
  );
  const detail = (await work.taskDetail(
    ORG,
    people.Meena,
    'agent',
    d1.id,
  )) as any;
  check(
    'detail lists the choices with the suggested one marked',
    detail.decision?.options?.some(
      (o: any) => o.key === 'cutting' && o.suggested,
    ) && detail.decision.options.some((o: any) => o.key === '@end'),
    detail.decision,
  );
  check(
    'detail shows the form answers it was based on',
    detail.decision?.answers?.some((a: any) => a.value === 'crack'),
    detail.decision?.answers,
  );
  check('a decision has no form to fill', detail.forms.length === 0);
  await refused('someone else cannot decide', () =>
    engine.decideNextStep(ORG, people.Ravi, 'agent', d1.id, {
      toStepKey: 'cutting',
    }),
  );
  await refused('"Not required" is not offered on a decision', () =>
    engine.skipTask(ORG, people.Meena, 'agent', d1.id, {
      reason: 'Already done',
    }),
  );
  await engine.decideNextStep(ORG, people.Meena, 'agent', d1.id, {
    toStepKey: 'polish',
    note: 'customer wants polish first',
  });
  const p1 = await openOf('J-1');
  check(
    'the decider overrides the suggestion: J-1 goes to Polish',
    stepKeyOf(p1) === 'polish',
    stepKeyOf(p1),
  );
  const journey = (await boardSvc.journey(ORG, jobs['J-1'].inst)) as any;
  check(
    'journey shows "Decided → Polish"',
    JSON.stringify(journey).includes('Decided → Polish'),
  );
  const s1 = await db.select().from(tasks).where(eq(tasks.id, d1.id));
  check(
    'decision task is done with reason decided',
    s1[0].status === 'done' && s1[0].completedReason === 'decided',
  );

  // Only the owner's options.
  await templatesSvc.updateStep(
    ORG,
    T,
    id('inspect'),
    {
      decision: {
        on: true,
        deciderUserIds: [people.Meena],
        options: ['cutting', '@end'],
      },
    },
    { actor: web(people.Owner) },
  );
  await startJob('J-2');
  await submit(INSPECT, { ...ref('J-2'), next: 'Polish' });
  const d2 = await openOf('J-2');
  check(
    'suggestion outside the options is dropped',
    d2?.metadata?.decision?.suggested === null,
    d2?.metadata?.decision,
  );
  await refused('a step outside the options is refused', () =>
    engine.decideNextStep(ORG, people.Meena, 'agent', d2.id, {
      toStepKey: 'polish',
    }),
  );
  await mcp.dispatch(
    { ...owner, userId: people.Meena, role: 'agent' },
    'decide_next_step',
    { taskId: d2.id, toStepKey: 'cutting' },
  );
  check(
    'MCP decide_next_step sends J-2 to Cutting',
    stepKeyOf(await openOf('J-2')) === 'cutting',
  );

  // instead_of_form + auto after the waiting time.
  await templatesSvc.updateStep(
    ORG,
    T,
    id('inspect'),
    {
      decision: {
        on: true,
        mode: 'instead_of_form',
        deciderUserIds: [people.Meena],
        options: [],
        autoAfterHours: 0,
      },
    },
    { actor: web(people.Owner) },
  );
  await startJob('J-3');
  const d3 = await openOf('J-3');
  check(
    'instead_of_form: the item starts with the decision itself',
    stepKeyOf(d3) === 'inspect' && !!d3?.metadata?.decision,
  );
  await engine.autoDecide(ORG, new Date(Date.now() + 60_000));
  check(
    'auto after 0 h takes the suggested step (default rule → Polish)',
    stepKeyOf(await openOf('J-3')) === 'polish',
    stepKeyOf(await openOf('J-3')),
  );
  const [auto] = await db
    .select()
    .from(taskEvents)
    .where(
      and(eq(taskEvents.taskId, d3.id), eq(taskEvents.event, 'auto_decided')),
    );
  check('auto decision is logged', !!auto);
  // Switch the decision off again: rules route as before.
  await templatesSvc.updateStep(
    ORG,
    T,
    id('inspect'),
    { decision: null },
    { actor: web(people.Owner) },
  );
  await startJob('J-4');
  await submit(INSPECT, { ...ref('J-4'), next: 'Cut' });
  check(
    'decision off: answers route straight to Cutting',
    stepKeyOf(await openOf('J-4')) === 'cutting',
  );

  // ── S6: send a block to any step by hand ────────────────────────────────
  await refused('a worker may not move blocks (default: owner/admin/PC)', () =>
    engine.moveBlock(ORG, people.Ravi, 'agent', {
      instanceId: jobs['J-1'].inst,
      toStepKey: 'cutting',
      reason: 'Wrong step earlier',
    }),
  );
  await refused('a reason is required', () =>
    engine.moveBlock(ORG, people.Owner, 'owner', {
      instanceId: jobs['J-1'].inst,
      toStepKey: 'cutting',
    }),
  );
  const polishTask = await openOf('J-1');
  await engine.moveBlock(ORG, people.Owner, 'owner', {
    instanceId: jobs['J-1'].inst,
    toStepKey: 'cutting',
    reason: 'Quality — needs rework',
  });
  check(
    'owner sends J-1 back from Polish to Cutting',
    stepKeyOf(await openOf('J-1')) === 'cutting',
  );
  const [oldPolish] = await db
    .select()
    .from(tasks)
    .where(eq(tasks.id, polishTask.id));
  check(
    'the left task is skipped as moved_by',
    oldPolish.status === 'skipped' && oldPolish.completedReason === 'moved_by',
    oldPolish.status,
  );
  await mcp.dispatch(owner, 'move_block_to_step', {
    blockNumber: 'J-3',
    toStepKey: 'cutting',
    reason: 'Customer order changed',
  });
  check(
    'MCP move_block_to_step moves J-3 to Cutting',
    stepKeyOf(await openOf('J-3')) === 'cutting',
  );

  // ── S2: impact check — deadline ─────────────────────────────────────────
  // Cutting now holds J-1, J-2, J-3, J-4.
  const before = await openOf('J-2');
  const imp = await templatesSvc.stepImpact(ORG, T, id('cutting'), {
    slaHours: 96,
  });
  const dl = imp.effects.find((e) => e.kind === 'deadline');
  check(
    'impact: deadline change lists the open tasks',
    dl?.count === 4 && dl.choices.find((c) => c.default)?.value === 'new_only',
    imp,
  );
  await templatesSvc.updateStep(
    ORG,
    T,
    id('cutting'),
    { slaHours: 96 },
    { apply: { deadline: 'open_too' }, actor: web(people.Owner) },
  );
  const after = await openOf('J-2');
  check(
    '"also the open tasks" moves their deadline by +48 h',
    Math.round(
      (new Date(after.dueAt).getTime() - new Date(before.dueAt).getTime()) /
        3600_000,
    ) === 48,
    [before.dueAt, after.dueAt],
  );

  // ── S2: impact — a form taken off the step ──────────────────────────────
  await templatesSvc.updateStep(
    ORG,
    T,
    id('cutting'),
    { formIds: [CUT, CUT2] },
    { actor: web(people.Owner) },
  );
  const imp2 = await templatesSvc.stepImpact(ORG, T, id('cutting'), {
    formIds: [CUT2],
  });
  check(
    'impact: removing a form counts the tasks that may wait for it',
    imp2.effects.some((e) => e.kind === 'form_removed' && e.count === 4),
    imp2,
  );
  await templatesSvc.updateStep(
    ORG,
    T,
    id('cutting'),
    { formIds: [CUT2] },
    { actor: web(people.Owner) },
  );
  tpl = await templatesSvc.getTemplate(ORG, T);
  check(
    'default keeps the old form for tasks opened before',
    tpl.steps
      .find((s) => s.key === 'cutting')!
      .retiredForms.some((r) => r.formId === CUT),
  );
  await submit(CUT, ref('J-4'));
  check(
    'old form still closes J-4 (opened before the change)',
    stepKeyOf(await openOf('J-4')) === 'polish',
    stepKeyOf(await openOf('J-4')),
  );
  // A task opened after the change needs the new form.
  await engine.moveBlock(ORG, people.Owner, 'owner', {
    instanceId: jobs['J-4'].inst,
    toStepKey: 'cutting',
    reason: 'Wrong step earlier',
  });
  await submit(CUT, ref('J-4'));
  check(
    'old form does not close a task opened after the change',
    stepKeyOf(await openOf('J-4')) === 'cutting',
  );
  await submit(CUT2, ref('J-4'));
  check('the new form closes it', stepKeyOf(await openOf('J-4')) === 'polish');

  // ── S2: impact — people removed, "leave" then Health resync ─────────────
  await templatesSvc.updateStep(
    ORG,
    T,
    id('cutting'),
    { assigneeUserIds: [people.Meena] },
    { apply: { people_removed: 'leave' }, actor: web(people.Owner) },
  );
  const left = await openOf('J-2');
  check(
    '"leave them" keeps Ravi on the waiting task',
    left.assignedToId === people.Ravi ||
      (left.candidateUserIds ?? []).includes(people.Ravi),
    left,
  );
  checks = await health.check(ORG, T);
  const stale = checks.find((c) => c.kind === 'stale_people');
  check(
    'Health: tasks with people no longer on the step',
    stale?.stepKey === 'cutting' && stale.count >= 1,
    checks,
  );
  await health.fix(ORG, T, stale!.id, null, web(people.Owner));
  const fixed = await openOf('J-2');
  check(
    'Health fix gives them to the step people',
    fixed.assignedToId === people.Meena,
    fixed.assignedToId,
  );

  // ── S2: step switched off with open tasks ───────────────────────────────
  // Polish holds J-4 now; switch it off and let it finish there (default).
  await templatesSvc.updateStep(
    ORG,
    T,
    id('polish'),
    { active: false },
    { actor: web(people.Owner) },
  );
  checks = await health.check(ORG, T);
  const off = checks.find((c) => c.kind === 'off_step_tasks');
  check(
    'Health: open tasks on a step that is off',
    off?.stepKey === 'polish' && off.count === 1,
    checks.map((c) => c.id),
  );
  check(
    "Health: Cutting's rule now leads to an off step (info)",
    checks.some((c) => c.kind === 'rule_to_off' && c.stepKey === 'cutting'),
  );
  const healthMcp = (await mcp.dispatch(owner, 'get_chain_health', {
    templateId: T,
  })) as any;
  check(
    'MCP get_chain_health returns the same checks',
    healthMcp.checks.some((c: any) => c.checkId === off!.id),
  );
  await mcp.dispatch(owner, 'fix_chain_health', {
    templateId: T,
    checkId: off!.id,
    option: 'extra',
  });
  check(
    'fix moves J-4 to Extra (MCP, by step key)',
    stepKeyOf(await openOf('J-4')) === 'extra',
    stepKeyOf(await openOf('J-4')),
  );
  const polishAfterMove = await openOf('J-4');
  check(
    "moved task takes the new step's title and people",
    polishAfterMove.title.startsWith('Extra') &&
      polishAfterMove.assignedToId === people.Ravi,
    polishAfterMove,
  );
  // Undo: Polish on again.
  let changes = await templatesSvc.listChanges(ORG, T, { stepKey: 'polish' });
  const offChange = changes.find(
    (c) => c.action === 'step_updated' && (c.after as any)?.active === false,
  );
  check('the switch-off is in the history', !!offChange?.canUndo, changes);
  await templatesSvc.undoChange(ORG, T, offChange!.id, web(people.Owner));
  tpl = await templatesSvc.getTemplate(ORG, T);
  check(
    'undo switches Polish back on',
    tpl.steps.find((s) => s.key === 'polish')!.active === true,
  );
  changes = await templatesSvc.listChanges(ORG, T, { stepKey: 'polish' });
  check(
    'the undone change is marked, and cannot be undone twice',
    !!changes.find((c) => c.id === offChange!.id)?.undoneAt &&
      !changes.find((c) => c.id === offChange!.id)?.canUndo,
  );

  // ── S0/S3/S4: delete a step with open tasks, then undo ──────────────────
  // Extra holds J-4. Nothing points at Extra.
  const delImpact = await templatesSvc.stepImpact(ORG, T, id('extra'), null);
  check(
    'impact of a delete asks where the tasks go',
    delImpact.effects[0]?.kind === 'step_delete' &&
      delImpact.effects[0].count === 1,
    delImpact,
  );
  await refused('delete without a target is refused', () =>
    templatesSvc.deleteStep(ORG, T, id('extra'), { actor: web(people.Owner) }),
  );
  const extraTask = await openOf('J-4');
  await templatesSvc.deleteStep(ORG, T, id('extra'), {
    moveTasksToStepId: id('polish'),
    actor: web(people.Owner),
  });
  check(
    'delete moves J-4 to Polish',
    stepKeyOf(await openOf('J-4')) === 'polish',
  );
  changes = await templatesSvc.listChanges(ORG, T, { stepKey: 'extra' });
  const del = changes.find((c) => c.action === 'step_deleted');
  check(
    'history keeps the deleted step and the moved task ids',
    !!del &&
      (del.before as any)?.name === 'Extra' &&
      ((del.effects as any)?.movedTaskIds ?? []).includes(extraTask.id),
    del,
  );
  await templatesSvc.undoChange(ORG, T, del!.id, web(people.Owner));
  tpl = await templatesSvc.getTemplate(ORG, T);
  check(
    'undo brings Extra back',
    tpl.steps.some((s) => s.key === 'extra'),
  );
  check(
    'and its still-open task returns to it',
    stepKeyOf(await openOf('J-4')) === 'extra',
    stepKeyOf(await openOf('J-4')),
  );

  // ── S1: orphans left by an old delete (the 19 Oct case) ─────────────────
  await db.delete(processSteps).where(eq(processSteps.id, id('extra')));
  tpl = await templatesSvc.getTemplate(ORG, T);
  checks = await health.check(ORG, T);
  const orphan = checks.find((c) => c.kind === 'orphan_tasks');
  check(
    'Health: tasks on a deleted step are a blocker',
    orphan?.severity === 'blocker' && orphan.stepKey === 'extra',
    checks.map((c) => c.id),
  );
  const summary = await health.summary(ORG);
  check(
    'summary counts the blocker for the menu badge',
    summary[0]?.blockers >= 1,
    summary,
  );
  const setup = (await mcp.dispatch(owner, 'get_task_engine_setup', {})) as any;
  check(
    'get_task_engine_setup points at get_chain_health',
    setup.warnings.some((w: string) => w.includes('get_chain_health')),
    setup.warnings,
  );
  await health.fix(ORG, T, orphan!.id, id('polish'), web(people.Owner));
  check(
    'fix moves the orphan to Polish',
    stepKeyOf(await openOf('J-4')) === 'polish',
  );
  const opened = (await work.taskDetail(
    ORG,
    people.Owner,
    'owner',
    (await openOf('J-4')).id,
  )) as any;
  check(
    'the worker can open it again; owner sees "send to step"',
    opened.step?.key === 'polish' && !!opened.moveBlock?.reasons?.length,
  );

  // ── History over MCP ────────────────────────────────────────────────────
  const hist = (await mcp.dispatch(owner, 'list_chain_changes', {
    templateId: T,
    limit: 100,
  })) as any[];
  check(
    'MCP list_chain_changes has the web changes with who did them',
    hist.length >= 8 &&
      hist.some((h) => h.action === 'step_created' && h.by === 'Owner'),
    hist.map((h) => h.action),
  );
  check(
    'moves made by Health fixes are logged',
    hist.some((h) => h.action === 'tasks_moved'),
  );
  const dryRun = (await mcp.dispatch(owner, 'update_process_step', {
    templateId: T,
    stepKey: 'polish',
    slaDays: 5,
    dryRun: true,
  })) as any;
  check(
    'MCP dryRun returns the impact and saves nothing',
    dryRun.dryRun === true &&
      dryRun.impact.effects.some((e: any) => e.kind === 'deadline'),
    dryRun,
  );
  const [stillPolish] = await db
    .select()
    .from(processSteps)
    .where(eq(processSteps.id, id('polish')));
  check('…and the step is unchanged', stillPolish.slaHours === 48);

  // ── Score counts decisions as their own kind ────────────────────────────
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(tasks)
    .where(
      and(
        eq(tasks.organizationId, ORG),
        sql`${tasks.metadata}->'decision' IS NOT NULL`,
      ),
    );
  check('three decision tasks were made', n === 3, n);
}

async function cleanup(id: string) {
  await db.delete(taskEvents).where(eq(taskEvents.organizationId, id));
  await db.delete(tasks).where(eq(tasks.organizationId, id));
  await db
    .delete(processInstances)
    .where(eq(processInstances.organizationId, id));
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
  // process_template_changes go with the org (ON DELETE CASCADE).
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
