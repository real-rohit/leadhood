import { ForbiddenException } from '@nestjs/common';
import {
  CustomWidgetsService,
  canViewWidget,
  toolCatalogFor,
} from './custom-widgets.service.js';
import { parseDesk } from '../custom-dashboards/dashboard-desks.service.js';
import { CustomWidgetsBackfillService } from './custom-widgets-backfill.service.js';

const owner = { organizationId: 'org-1', userId: 'u-owner', role: 'owner' };
const agent = { organizationId: 'org-1', userId: 'u-agent', role: 'agent' };

const widgetJson = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    name: 'Dispatch today',
    description: 'Trucks out',
    icon: 'truck',
    color: 'jade',
    sizes: ['small', 'medium'],
    defaultSize: 'small',
    tools: ['list_tasks'],
    html: '<div id="n"></div><script>vq.subscribe("tasks", async () => {})</script>',
    ...over,
  });

/** A drizzle-ish select chain that resolves to `rows` wherever it is awaited. */
function selectChain(rows: unknown[]) {
  const chain: any = {};
  for (const m of ['from', 'where', 'leftJoin', 'orderBy', 'limit']) chain[m] = () => chain;
  chain.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(rows).then(res, rej);
  return chain;
}

function setup(opts: { existing?: unknown[]; reply?: string } = {}) {
  const db = { select: jest.fn(() => selectChain(opts.existing ?? [])) };
  const dashboards = {
    get: jest.fn().mockResolvedValue({
      id: 'd1',
      name: 'Block Arrival',
      displayName: 'Block Arrival',
      description: 'Blocks in today',
      html: '<script>vq.call("list_ops_form_submissions", {})</script>',
      visibleToRoles: ['manager'],
      visibleToUserIds: ['u-agent'],
    }),
    update: jest.fn().mockResolvedValue({}),
  };
  const desks = {
    listAll: jest.fn().mockResolvedValue({
      saved: true,
      desks: [{ id: 'desk-1', name: 'Factory desk', widgets: [{ kind: 'tasks', size: 'medium' }], givenTo: ['x'] }],
    }),
    save: jest.fn().mockImplementation(async (_v, d) => d),
  };
  const aiCore = { generateForService: jest.fn().mockResolvedValue({ text: opts.reply ?? widgetJson() }) };
  const svc = new CustomWidgetsService({ db } as any, dashboards as any, desks as any, aiCore as any);
  const create = jest
    .spyOn(svc, 'create')
    .mockImplementation(async (_v, input: any) => ({ id: `w-${input.name}`, ...input }) as any);
  return { svc, db, dashboards, desks, aiCore, create };
}

describe('Widget Studio service', () => {
  it('lets managers see drafts, others only published widgets for them', () => {
    const draft = { status: 'draft', visibleToRoles: [], visibleToUserIds: [] };
    const pub = { ...draft, status: 'published' };
    expect(canViewWidget(owner, draft)).toBe(true);
    expect(canViewWidget(agent, draft)).toBe(false);
    expect(canViewWidget(agent, pub)).toBe(true);
    expect(canViewWidget(agent, { ...pub, visibleToRoles: ['manager'] })).toBe(false);
    expect(canViewWidget(agent, { ...pub, visibleToRoles: ['manager'], visibleToUserIds: ['u-agent'] })).toBe(true);
  });

  it('offers an agent only the tools an agent may use from a widget', () => {
    const ownerTools = new Set(toolCatalogFor('owner').map((t) => t.name));
    const agentTools = new Set(toolCatalogFor('agent').map((t) => t.name));
    expect(ownerTools.has('list_custom_widgets')).toBe(true);
    expect(agentTools.size).toBeLessThan(ownerTools.size);
    expect([...agentTools].every((t) => ownerTools.has(t))).toBe(true);
  });

  it('generates a draft from plain words with the AI, as the viewer', async () => {
    const { svc, aiCore, create } = setup();
    const res = await svc.generate(owner, { prompt: "today's dispatch" });
    expect(res.saved).toBe(true);
    const [org, op, prompt, system, o] = aiCore.generateForService.mock.calls[0];
    expect(org).toBe('org-1');
    expect(op).toBe('widget_studio');
    expect(prompt).toContain("today's dispatch");
    expect(system).toContain('vq.call');
    expect(o).toMatchObject({ forceJson: true, userId: 'u-owner' });
    expect(create.mock.calls[0][1]).toMatchObject({ name: 'Dispatch today', status: 'draft', tools: ['list_tasks'] });
  });

  it('dry run writes nothing', async () => {
    const { svc, create } = setup();
    const res = await svc.generate(owner, { prompt: 'x', dryRun: true });
    expect(res.saved).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses generation for a role that cannot manage widgets', async () => {
    const { svc, aiCore } = setup();
    await expect(svc.draftFromPrompt(agent, 'anything')).rejects.toBeInstanceOf(ForbiddenException);
    expect(aiCore.generateForService).not.toHaveBeenCalled();
  });

  it('splits a dashboard, skips pieces already made, copies its audience', async () => {
    const reply = JSON.stringify({
      widgets: [
        JSON.parse(widgetJson({ key: 'blocks-today', name: 'Blocks today' })),
        JSON.parse(widgetJson({ key: 'pending-cutting', name: 'Pending cutting' })),
      ],
    });
    const { svc, create, aiCore } = setup({ existing: [{ id: 'old', sourceKey: 'blocks-today', name: 'Blocks today' }], reply });
    const res = await svc.fromDashboard(owner, 'd1', { publish: true });
    expect(res.skipped).toBe(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][1]).toMatchObject({
      name: 'Pending cutting',
      status: 'published',
      sourceDashboardId: 'd1',
      sourceKey: 'pending-cutting',
      visibleToRoles: ['manager'],
      visibleToUserIds: ['u-agent'],
    });
    // The model is told what the dashboard calls and what already exists.
    const user = aiCore.generateForService.mock.calls[0][2] as string;
    expect(user).toContain('list_ops_form_submissions');
    expect(user).toContain('Already made (skip these): blocks-today');
  });

  it('places a widget on a desk once (re-placing changes its size)', async () => {
    const { svc, desks, db } = setup();
    db.select.mockImplementation(() =>
      selectChain([{ id: 'w1', status: 'published', sizes: ['small', 'medium'], defaultSize: 'small', visibleToRoles: [], visibleToUserIds: [] }]),
    );
    await svc.placeOnDesk(owner, '11111111-2222-3333-4444-555555555555', 'desk-1', 'medium');
    const saved = desks.save.mock.calls[0][1];
    expect(saved.givenTo).toBeUndefined();
    expect(saved.widgets).toEqual([
      { kind: 'tasks', size: 'medium' },
      { kind: 'custom', size: 'medium', widgetId: '11111111-2222-3333-4444-555555555555' },
    ]);
  });
});

describe('Widget Studio backfill', () => {
  it('dry run lists dashboards per org without calling the AI', async () => {
    const db = {
      selectDistinct: jest.fn(() => selectChain([{ organizationId: 'org-1' }])),
      select: jest.fn(() => selectChain([{ userId: 'u-owner' }])),
    };
    const widgets = {
      dashboardsWithoutWidgets: jest.fn().mockResolvedValue([{ id: 'd1', name: 'Block Arrival' }]),
      fromDashboard: jest.fn(),
    };
    const svc = new CustomWidgetsBackfillService({ db } as any, widgets as any);
    const report = await svc.run({ log: () => undefined });
    expect(report.dryRun).toBe(true);
    expect(report.totals).toMatchObject({ orgs: 1, dashboards: 1, widgetsMade: 0 });
    expect(widgets.fromDashboard).not.toHaveBeenCalled();
  });

  it('runs as the owner, publishes, and stops an org at its spend cap', async () => {
    const db = {
      selectDistinct: jest.fn(() => selectChain([{ organizationId: 'org-1' }])),
      select: jest.fn(() => selectChain([{ userId: 'u-owner' }])),
    };
    const widgets = {
      dashboardsWithoutWidgets: jest.fn().mockResolvedValue([
        { id: 'd1', name: 'A' },
        { id: 'd2', name: 'B' },
        { id: 'd3', name: 'C' },
      ]),
      fromDashboard: jest
        .fn()
        .mockResolvedValueOnce({ widgets: [{}, {}], skipped: 0 })
        .mockRejectedValueOnce(new Error('AI spend cap reached'))
        .mockResolvedValue({ widgets: [{}], skipped: 0 }),
    };
    const svc = new CustomWidgetsBackfillService({ db } as any, widgets as any);
    const report = await svc.run({ dryRun: false, log: () => undefined });
    expect(widgets.fromDashboard).toHaveBeenCalledTimes(2);
    expect(widgets.fromDashboard.mock.calls[0]).toEqual([{ organizationId: 'org-1', userId: 'u-owner', role: 'owner' }, 'd1', { publish: true }]);
    expect(report.totals.widgetsMade).toBe(2);
    expect(report.orgs[0].stoppedAt).toBe('d2');
  });
});

describe('Desks hold custom widgets', () => {
  it('keeps a custom widget with an id and drops one without', () => {

    const desk = parseDesk({
      name: 'Factory desk',
      widgets: [
        { kind: 'custom', size: 'medium', widgetId: '11111111-2222-3333-4444-555555555555' },
        { kind: 'custom', size: 'small' },
        { kind: 'custom', size: 'small', widgetId: 'not-a-uuid' },
        { kind: 'clock', size: 'small', widgetId: '11111111-2222-3333-4444-555555555555' },
      ],
    });
    expect(desk.widgets).toEqual([
      { kind: 'custom', size: 'medium', widgetId: '11111111-2222-3333-4444-555555555555' },
      { kind: 'clock', size: 'small' },
    ]);
  });
});
