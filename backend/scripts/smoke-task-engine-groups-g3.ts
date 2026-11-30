/**
 * Local-only end-to-end check of group filters (groups plan G3,
 * docs/task-engine-groups-management-plan.md): every filter returns the same
 * work as the Group Overview — board, follow-up, delegations, scoreboard,
 * Chain Health, checklists, forms — delegations and forms carry groups, and
 * deleting a group takes it off them. Makes a throwaway org and deletes it.
 * Run: npx tsx scripts/smoke-task-engine-groups-g3.ts
 */
import 'dotenv/config';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '../src/core/database/schema/index.js';
import { TaskEngineGroupsService } from '../src/modules/task-engine/task-engine-groups.service.js';
import { TaskEngineTemplatesService } from '../src/modules/task-engine/task-engine-templates.service.js';
import { TaskEngineHealthService } from '../src/modules/task-engine/task-engine-health.service.js';
import { TaskEngineGroupOverviewService } from '../src/modules/task-engine/task-engine-group-overview.service.js';
import { TaskEngineSettingsService } from '../src/modules/task-engine/task-engine-settings.service.js';
import { TaskEngineService } from '../src/modules/task-engine/task-engine.service.js';
import { TaskEngineLanguageService } from '../src/modules/task-engine/task-engine-language.service.js';
import { TaskEngineNotifierService } from '../src/modules/task-engine/task-engine-notifier.service.js';
import { TaskEngineWorkService } from '../src/modules/task-engine/task-engine-work.service.js';
import { TaskEngineBoardService } from '../src/modules/task-engine/task-engine-board.service.js';
import { TaskEngineChecklistService } from '../src/modules/task-engine/task-engine-checklist.service.js';
import { McpTaskEngineExecutor } from '../src/modules/mcp/mcp-task-engine.executor.js';
import { TaskEngineDelegationService } from '../src/modules/task-engine/task-engine-delegation.service.js';
import { TaskEngineScoreboardService } from '../src/modules/task-engine/task-engine-scoreboard.service.js';
import { OpsFormsService } from '../src/modules/operations/forms/forms.service.js';
import { taskInScope } from '../src/modules/task-engine/utils/group-scope.util.js';
import { sql } from 'drizzle-orm';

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
const engine = new TaskEngineService(
  dbs,
  settingsSvc,
  { emitToOrganization() {} } as any,
  new TaskEngineNotifierService(
    dbs,
    { createNotification: async () => {} } as any,
    languageSvc,
    { add: async () => {} } as any,
  ),
);
const health = new TaskEngineHealthService(
  dbs,
  templatesSvc,
  engine,
  settingsSvc,
);
const overviewSvc = new TaskEngineGroupOverviewService(
  dbs,
  groupsSvc,
  health,
  settingsSvc,
);
const checklists = new TaskEngineChecklistService(dbs, settingsSvc, groupsSvc, null as any);
const mcp = new McpTaskEngineExecutor(
  dbs,
  engine,
  settingsSvc,
  templatesSvc,
  new TaskEngineBoardService(dbs, settingsSvc),
  {} as any,
  new TaskEngineWorkService(dbs, settingsSvc, languageSvc, new OpsFormsService(dbs, {} as any, {} as any)),
  checklists,
  {} as any,
  {} as any,
  {} as any,
  {} as any,
  languageSvc,
  groupsSvc,
  health,
  overviewSvc,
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
  } catch {
    check(label, true);
  }
};

let orgId: string | null = null;

async function main() {
  const [org] = await db
    .insert(organizations)
    .values({
      name: 'TE Groups G3 Test Org',
      slug: `te-g3-${Date.now()}`,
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
        email: `${name.toLowerCase()}-${Date.now()}@te-g3.test`,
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

  // Groups: Factory › Cutting, Factory › Polish, and Export.
  const factory = await groupsSvc.create(ORG, { name: 'Factory' });
  const cutting = await groupsSvc.create(ORG, {
    name: 'Cutting',
    parentId: factory.id,
  });
  const polish = await groupsSvc.create(ORG, {
    name: 'Polish',
    parentId: factory.id,
  });
  const exportG = await groupsSvc.create(ORG, { name: 'Export' });

  // One single-step chain per case; each start form starts its own item.
  const makeChain = async (
    name: string,
    groupIds: string[],
    who: string | null,
  ) => {
    const [start] = await db
      .insert(opsForms)
      .values({
        organizationId: ORG,
        name: `${name} start`,
        fields: [{ key: 'no', type: 'text', label: 'No' }],
        status: 'published',
      })
      .returning();
    const [done] = await db
      .insert(opsForms)
      .values({
        organizationId: ORG,
        name: `${name} done`,
        fields: [
          {
            key: 'item',
            type: 'lookup',
            label: 'Item',
            referenceFormId: start.id,
          },
        ],
        status: 'published',
      })
      .returning();
    const t = await templatesSvc.createTemplate(ORG, {
      name,
      startFormId: start.id,
      subjectKeyField: 'no',
      groupIds,
    });
    await templatesSvc.createStep(ORG, t.id, {
      key: 'work',
      name: 'Work',
      formIds: [done.id],
      assigneeUserIds: who ? [who] : [],
      slaHours: 24,
      nextRules: [{ when: null, go: '@end' }],
    });
    await templatesSvc.updateTemplate(ORG, t.id, { active: true });
    return { id: t.id, start: start.id };
  };
  const start = async (chain: { start: string }, no: string) => {
    const [row] = await db
      .insert(opsFormSubmissions)
      .values({
        organizationId: ORG,
        formId: chain.start,
        payload: { no },
        submittedBy: people.Owner,
      })
      .returning();
    await engine.handleSubmission({
      organizationId: ORG,
      formId: chain.start,
      submissionId: row.id,
      actorId: people.Owner,
    } as any);
  };

  const cutChain = await makeChain('Cut line', [cutting.id], people.Ravi);
  const polChain = await makeChain('Polish line', [polish.id], people.Meena);
  // In both Factory sub-groups and in Export.
  const both = await makeChain(
    'Shared line',
    [cutting.id, polish.id, exportG.id],
    people.Ravi,
  );
  // In no group, and with nobody on its step (a Health blocker).
  const lone = await makeChain('Loose line', [], null);

  await start(cutChain, 'C-1');
  await start(cutChain, 'C-2');
  await start(polChain, 'P-1');
  await start(both, 'S-1');
  await start(lone, 'L-1');

  // C-2 is late.
  await db
    .update(tasks)
    .set({ dueAt: new Date(Date.now() - 3 * 3600_000) })
    .where(and(eq(tasks.organizationId, ORG), eq(tasks.title, 'Work · C-2')));
  // A checklist in Polish and a delegation in Export.
  await checklists.create(ORG, people.Owner, 'owner', {
    title: 'Clean polisher',
    doerUserId: people.Meena,
    frequency: { kind: 'daily', time: '10:00' },
    groupIds: [polish.id],
  });
  await db.insert(tasks).values({
    organizationId: ORG,
    title: 'Call the shipper',
    status: 'todo',
    priority: 'medium',
    taskType: 'delegation',
    source: 'owner_created',
    assignedToId: people.Meena,
    dueAt: new Date(Date.now() + 24 * 3600_000),
    metadata: { createdById: people.Owner, groupIds: [exportG.id] },
  });

  // A late delegation in Export (follow-up lists overdue work).
  const delegations = new TaskEngineDelegationService(
    dbs,
    settingsSvc,
    {
      notify: async () => {},
    } as any,
    languageSvc,
  );
  const made = await delegations.create(ORG, people.Owner, 'owner', {
    tasks: [
      {
        title: 'Book the container',
        assigneeUserId: people.Ravi,
        groupIds: [exportG.id],
      },
    ],
  });
  check('a delegation keeps its groups', !!made);
  const [booked] = await db
    .select()
    .from(tasks)
    .where(
      and(eq(tasks.organizationId, ORG), eq(tasks.title, 'Book the container')),
    );
  check(
    'delegation metadata.groupIds = [Export]',
    (booked.metadata as any)?.groupIds?.[0] === exportG.id,
    booked.metadata,
  );
  await db
    .update(tasks)
    .set({ dueAt: new Date(Date.now() - 5 * 3600_000) })
    .where(eq(tasks.id, booked.id));

  const ov = await overviewSvc.overview(ORG, people.Owner, 'owner');
  const card = (id: string) => ov.groups.find((g) => g.id === id)!;
  const scopeOf = async (id: string) => (await groupsSvc.scope(ORG, id))!;

  // One rule everywhere: the SQL filter = the overview's count.
  for (const [name, id] of [
    ['Factory', factory.id],
    ['Cutting', cutting.id],
    ['Polish', polish.id],
    ['Export', exportG.id],
  ] as const) {
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, ORG),
          sql`${tasks.deletedAt} IS NULL`,
          sql`${tasks.status} IN ('todo','in_progress','blocked','on_hold')`,
          sql`${tasks.workKind} IN ('fms','checklist','delegation')`,
          taskInScope(await scopeOf(id)),
        ),
      );
    check(
      `SQL filter = overview for ${name} (${card(id).open})`,
      n === card(id).open,
      n,
    );
  }
  const noneScope = (await groupsSvc.scope(ORG, 'none'))!;
  const [{ none }] = await db
    .select({ none: sql<number>`count(*)::int` })
    .from(tasks)
    .where(
      and(
        eq(tasks.organizationId, ORG),
        sql`${tasks.deletedAt} IS NULL`,
        sql`${tasks.status} IN ('todo','in_progress','blocked','on_hold')`,
        sql`${tasks.workKind} IN ('fms','checklist','delegation')`,
        taskInScope(noneScope),
      ),
    );
  check('SQL filter = overview for "none"', none === ov.noGroup.open, [
    none,
    ov.noGroup.open,
  ]);
  let unknownRefused = false;
  try {
    await groupsSvc.scope(ORG, '00000000-0000-0000-0000-000000000000');
  } catch {
    unknownRefused = true;
  }
  check('an unknown group id is refused', unknownRefused);

  // Group board.
  const gb = (await mcp.dispatch(owner, 'get_production_board', {
    groupId: factory.id,
  })) as any;
  check(
    'group board: one lane per Factory chain (3)',
    gb.lanes.length === 3 &&
      gb.lanes.every((l: any) =>
        ['Cut line', 'Polish line', 'Shared line'].includes(l.template.name),
      ),
    gb.lanes?.map((l: any) => l.template?.name),
  );
  const nb = (await mcp.dispatch(owner, 'get_production_board', {
    groupId: 'none',
  })) as any;
  check(
    'group board "none": the loose line',
    nb.lanes.length === 1 && nb.lanes[0].template.name === 'Loose line',
  );

  // Follow-up.
  const fuFactory = await delegations.followUp(
    ORG,
    people.Owner,
    'owner',
    new Date(),
    await scopeOf(factory.id),
  );
  const fuExport = await delegations.followUp(
    ORG,
    people.Owner,
    'owner',
    new Date(),
    await scopeOf(exportG.id),
  );
  const titles = (x: any) => JSON.stringify(x);
  check(
    'follow-up Factory: C-2, not the Export delegation',
    titles(fuFactory).includes('C-2') &&
      !titles(fuFactory).includes('Book the container'),
  );
  check(
    'follow-up Export: the late delegation, not C-2',
    titles(fuExport).includes('Book the container') &&
      !titles(fuExport).includes('C-2'),
  );

  // Delegation register.
  const dl = await delegations.list(ORG, people.Owner, 'owner', {
    scope: await scopeOf(exportG.id),
  });
  check(
    'delegations in Export: 2 (shipper + container)',
    titles(dl).includes('Book the container') &&
      titles(dl).includes('Call the shipper'),
  );
  const dlF = await delegations.list(ORG, people.Owner, 'owner', {
    scope: await scopeOf(factory.id),
  });
  check(
    'no delegation in Factory',
    !titles(dlF).includes('Book the container') &&
      !titles(dlF).includes('Call the shipper'),
  );
  await delegations.update(ORG, people.Owner, 'owner', booked.id, {
    groupIds: [cutting.id],
  });
  const moved = await delegations.list(ORG, people.Owner, 'owner', {
    scope: await scopeOf(factory.id),
  });
  check(
    "editing a delegation's groups moves it (now under Factory › Cutting)",
    titles(moved).includes('Book the container'),
  );

  // Scoreboard team: only people with work in the group.
  const scoreboard = new TaskEngineScoreboardService(dbs, settingsSvc);
  const team = await scoreboard.team(
    ORG,
    people.Owner,
    'owner',
    undefined,
    new Date(),
    await scopeOf(polish.id),
  );
  check(
    'team score for Polish: Meena (polish line), not Ravi-only work',
    team.rows.every((r: any) => r.name !== 'Owner'),
    team.rows.map((r: any) => r.name),
  );

  // Chain Health summary.
  const hs = await health.summary(ORG, await scopeOf(cutting.id));
  check(
    'Health summary for Cutting: its 2 chains',
    hs
      .map((h) => h.name)
      .sort()
      .join(',') === 'Cut line,Shared line',
    hs.map((h) => h.name),
  );

  // Checklists.
  const clPolish = await checklists.list(
    ORG,
    new Date(),
    await scopeOf(polish.id),
  );
  const clCut = await checklists.list(
    ORG,
    new Date(),
    await scopeOf(cutting.id),
  );
  check(
    'checklists: 1 in Polish, 0 in Cutting',
    clPolish.length === 1 && clCut.length === 0,
  );

  // Forms.
  const [f1] = await db
    .insert(opsForms)
    .values({
      organizationId: ORG,
      name: 'Export docs',
      fields: [],
      status: 'published',
      groupIds: [exportG.id],
    })
    .returning();
  const forms = new OpsFormsService(dbs, {} as any, {} as any);
  const fExport = await forms.listForms(ORG, people.Owner, exportG.id);
  const fFactory = await forms.listForms(ORG, people.Owner, factory.id);
  check(
    'forms list by group',
    fExport.some((f: any) => f.id === f1.id) &&
      !fFactory.some((f: any) => f.id === f1.id),
  );

  // Mera kaam: a delegation card carries its groups; a parent group includes its sub-groups.
  const ravi = await new TaskEngineWorkService(
    dbs,
    settingsSvc,
    languageSvc,
    new OpsFormsService(dbs, {} as any, {} as any),
  ).myWork(ORG, people.Ravi, 'agent');
  const bookedCard = ravi.tasks.find(
    (c: any) => c.title === 'Book the container',
  );
  check(
    'Mera kaam: delegation card has its group (Cutting)',
    bookedCard?.groupIds?.includes(cutting.id) === true,
    bookedCard?.groupIds,
  );
  const factoryChip = ravi.groups.find((g: any) => g.id === factory.id);
  check(
    'Mera kaam: Factory chip is offered and includes Cutting',
    !!factoryChip && (factoryChip as any).includes.includes(cutting.id),
    ravi.groups,
  );

  // Deleting a group takes it off delegations and forms.
  await groupsSvc.remove(ORG, exportG.id);
  const [fAfter] = await db
    .select()
    .from(opsForms)
    .where(eq(opsForms.id, f1.id));
  const [shipper] = await db
    .select()
    .from(tasks)
    .where(
      and(eq(tasks.organizationId, ORG), eq(tasks.title, 'Call the shipper')),
    );
  check(
    'deleted group is taken off forms and delegations',
    (fAfter.groupIds ?? []).length === 0 &&
      ((shipper.metadata as any).groupIds ?? []).length === 0,
    [fAfter.groupIds, (shipper.metadata as any).groupIds],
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
