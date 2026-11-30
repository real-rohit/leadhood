/**
 * Local-only end-to-end check of the Group Overview (groups plan G2,
 * docs/task-engine-groups-management-plan.md): sub-groups roll into their
 * parent, a task in two sub-groups counts once, work in no group has its own
 * card, and a group's page lists its chains, work and people. Makes a
 * throwaway org and deletes it at the end.
 * Run: npx tsx scripts/smoke-task-engine-groups-g2.ts
 */
import { OpsFormsService } from '../src/modules/operations/forms/forms.service.js';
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
      name: 'TE Groups G2 Test Org',
      slug: `te-g2-${Date.now()}`,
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
        email: `${name.toLowerCase()}-${Date.now()}@te-g2.test`,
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

  const ov = await overviewSvc.overview(ORG, people.Owner, 'owner');
  const card = (id: string) => ov.groups.find((g) => g.id === id)!;
  check(
    'Cutting: its chain + the shared one, 3 open',
    card(cutting.id).chains === 2 && card(cutting.id).open === 3,
    card(cutting.id),
  );
  // The checklist made its own tasks (today and the next day) — they are Polish work too.
  const checklistOpen = (
    await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(eq(tasks.organizationId, ORG), eq(tasks.title, 'Clean polisher')),
      )
  ).length;
  check(
    "Polish: its line + shared + the checklist's tasks; 1 checklist",
    card(polish.id).open === 2 + checklistOpen &&
      card(polish.id).checklists === 1,
    [card(polish.id), checklistOpen],
  );
  check(
    'Factory = Cutting + Polish, the shared task counted once',
    card(factory.id).open ===
      card(cutting.id).open + card(polish.id).open - 1 &&
      card(factory.id).chains === 3,
    card(factory.id),
  );
  check(
    'Factory has the late work of both sub-groups',
    card(factory.id).late === card(cutting.id).late + card(polish.id).late &&
      card(cutting.id).late === 1,
    [card(factory.id).late, card(cutting.id).late, card(polish.id).late],
  );
  check(
    'Export: shared chain + the delegation tagged Export',
    card(exportG.id).open === 2 && card(exportG.id).chains === 1,
    card(exportG.id),
  );
  check(
    'items running roll up (Factory: 4)',
    card(factory.id).running === 4,
    card(factory.id).running,
  );
  check(
    '"Not in any group": the loose line\'s item',
    ov.noGroup.open === 1 && ov.noGroup.chains === 1,
    ov.noGroup,
  );
  check(
    'Health blocker shows only where the chain is (no group)',
    ov.noGroup.blockers >= 1 && card(factory.id).blockers === 0,
    [ov.noGroup.blockers, card(factory.id).blockers],
  );
  check(
    'week score is a number once work was due',
    card(cutting.id).notDonePct !== undefined,
    card(cutting.id),
  );

  const d = await overviewSvc.detail(ORG, people.Owner, 'owner', factory.id);
  check(
    'Factory page lists its sub-groups',
    d.subGroups
      .map((g) => g.name)
      .sort()
      .join(',') === 'Cutting,Polish',
    d.subGroups,
  );
  check(
    'Factory page lists 3 chains with their open work',
    d.chains.length === 3 &&
      d.chains.find((c) => c.name === 'Cut line')?.open === 2,
    d.chains,
  );
  check(
    'Factory page lists every open task, oldest due first',
    d.tasks.length === card(factory.id).open &&
      d.tasks[0].isLate === true &&
      d.tasks.some((x) => x.title === 'Work · S-1'),
    d.tasks.map((x) => [x.title, x.isLate]),
  );
  check(
    'Factory page names who holds the work (Ravi has C-2 late)',
    d.people.find((p) => p.name === 'Ravi')?.late === 1 &&
      d.people.some((p) => p.name === 'Meena'),
    d.people,
  );
  const none = await overviewSvc.detail(ORG, people.Owner, 'owner', 'none');
  check(
    '"none" page lists the loose line',
    none.chains.length === 1 && none.chains[0].name === 'Loose line',
    none.chains,
  );
  await refused('a worker cannot open the overview', () =>
    overviewSvc.overview(ORG, people.Ravi, 'agent'),
  );
  const viaMcp = (await mcp.dispatch(owner, 'get_group_overview', {
    groupId: exportG.id,
  })) as any;
  check(
    'MCP get_group_overview with groupId',
    viaMcp.group?.name === 'Export' && viaMcp.tasks.length === 2,
    viaMcp.group,
  );
  const allMcp = (await mcp.dispatch(owner, 'get_group_overview', {})) as any;
  check('MCP get_group_overview without groupId', allMcp.groups.length === 4);

  // A deleted group no longer counts; its chain falls to its other groups / none.
  await groupsSvc.remove(ORG, exportG.id);
  const after = await overviewSvc.overview(ORG, people.Owner, 'owner');
  check(
    'deleted group is gone; its delegation is now in no group',
    !after.groups.some((g) => g.id === exportG.id) && after.noGroup.open === 2,
    after.noGroup,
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
