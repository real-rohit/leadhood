import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { OnboardingFlowService, type FlowRun } from './onboarding-flow.service';
import { DEFAULT_ONBOARDING_FLOW } from './onboarding-flow.default';
import {
  OnboardingFlowAdminController,
  OnboardingFlowController,
} from './onboarding-flow.controller';
import { MCP_ONBOARDING_FLOW_TOOLS } from '../mcp/mcp-onboarding-flow.tools';
import { McpOnboardingFlowExecutor } from '../mcp/mcp-onboarding-flow.executor';
import { TIER_OVERRIDES } from '../ai-employees/policy/tier-overrides';
import { ONBOARDING_AUTO_TOOLS } from '../assistant/assistant-onboarding';

const ORG = '11111111-1111-4111-8111-111111111111';
const OWNER = {
  organizationId: ORG,
  userId: 'u1',
  role: 'owner',
  scopes: [],
  apiKeyId: 'k',
};

/** platform_settings row + business_profiles + organizations, enough for the service's queries. */
function fakeDb(opts: {
  industry?: string | null;
  settings?: Record<string, unknown>;
}) {
  const state: {
    value: unknown;
    writes: number;
    settings: Record<string, unknown>;
  } = { value: null, writes: 0, settings: opts.settings ?? {} };
  let table = '';
  const chain = {
    select: (cols: Record<string, unknown>) => {
      table =
        'industry' in cols
          ? 'profile'
          : 'createdAt' in cols
            ? 'org'
            : 'settings';
      return chain;
    },
    from: () => chain,
    where: () => chain,
    limit: async () =>
      table === 'profile'
        ? [{ industry: opts.industry ?? null, name: 'Shree Stones' }]
        : table === 'org'
          ? [
              {
                settings: state.settings,
                createdAt: new Date(Date.now() - 2 * 86_400_000),
              },
            ]
          : state.value == null
            ? []
            : [{ value: state.value }],
    insert: () => ({
      values: (v: { value: unknown }) => ({
        onConflictDoUpdate: async () => {
          state.value = JSON.parse(JSON.stringify(v.value));
          state.writes++;
        },
      }),
    }),
    execute: jest.fn(async () => []),
  };
  return { db: { db: chain }, state, chain };
}

function make(
  opts: {
    superAdmin?: boolean;
    industry?: string | null;
    aiText?: string;
    settings?: Record<string, unknown>;
    doneSteps?: string[];
  } = {},
) {
  const { db, state, chain } = fakeDb(opts);
  const platform = {
    requireSuperAdmin: jest.fn(async () => {
      if (opts.superAdmin === false)
        throw new ForbiddenException('Super Admin privileges required');
    }),
  };
  const ai = {
    generateForService: jest.fn(async () => ({
      text: opts.aiText ?? 'Hi! Official or QR?',
    })),
  };
  const moduleRef = { get: jest.fn(() => ai) };
  const identity = {
    get: jest.fn(async () => ({
      name: 'Veda',
      persona: 'Warm',
      hue: 'primary',
      glow: 'soft',
      eyes: 'round',
      greeting: 'warm',
    })),
  };
  const onboarding = {
    getStatus: jest.fn(async () => ({
      steps: (opts.doneSteps ?? []).map((id) => ({
        id,
        title: id,
        done: true,
      })),
    })),
  };
  const svc = new OnboardingFlowService(
    db as never,
    platform as never,
    moduleRef as never,
    identity as never,
    onboarding as never,
  );
  // Run state is written with jsonb_set (raw SQL); the spec keeps it in the fake org settings.
  const saveRun = jest
    .spyOn(
      svc as unknown as { saveRun: (o: string, r: FlowRun) => Promise<void> },
      'saveRun',
    )
    .mockImplementation(async (_o, run) => {
      state.settings = {
        ...state.settings,
        onboardingFlowRun: JSON.parse(JSON.stringify(run)),
      };
    });
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  svc.setToolCaller(async (_a, name, args) => {
    calls.push({ name, args });
    if (name === 'list_categories')
      return { structuredContent: { items: [{ id: 'p1' }] } };
    if (
      name === 'update_business_identity' &&
      args.description === 'We sell fail'
    )
      return { isError: true, structuredContent: { error: 'Nope' } };
    return { structuredContent: { ok: true } };
  });
  return { svc, state, platform, ai, calls, saveRun, chain };
}

const statusSteps = [
  { id: 'whatsapp_connected', title: 'Connect WhatsApp', done: false },
];

const v2 = {
  intro: 'Guide',
  steps: [
    {
      id: 'basics',
      title: 'Basics',
      required: true,
      questions: [
        {
          id: 'sells',
          text: 'Products or services?',
          type: 'choice',
          options: ['Products', 'Services'],
          required: true,
          writes: {
            tool: 'update_business_identity',
            args: { description: 'We sell {{answer}}' },
          },
        },
        {
          id: 'team',
          text: 'Team size',
          type: 'number',
          validation: { min: 1 },
        },
      ],
      actions: [
        {
          id: 'seed',
          label: 'Sample product',
          tool: 'create_product',
          args: { name: '{{org.name}} sample', note: '{{answers.sells}}' },
          on: 'step_complete',
        },
      ],
      completion: { answers: ['sells'] },
    },
    {
      id: 'catalog',
      title: 'Catalog',
      when: { fact: 'answer.sells', op: 'eq', value: 'Products' },
      completion: {
        check: {
          tool: 'list_categories',
          path: 'items.length',
          op: 'gt',
          value: 0,
        },
      },
      skip: { whenOwnerSays: false },
    },
  ],
  ui: {
    welcome: [
      {
        title: { english: 'Welcome', hindi: 'स्वागत है' },
        body: 'Hello',
        roles: ['owner'],
      },
    ],
    tour: [{ target: '.vq-dock', title: 'Dock', body: 'Apps' }],
  },
};

describe('OnboardingFlowService (Super Admin)', () => {
  it('is Super Admin only', async () => {
    const { svc } = make({ superAdmin: false });
    await expect(svc.get('u')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      svc.saveDraft('u', DEFAULT_ONBOARDING_FLOW),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.preview('u', ORG, {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(svc.analytics('u', {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(svc.importJson('u', { json: {} })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('starts on the built-in flow; workspaces keep the built-in prompt and UI', async () => {
    const { svc } = make();
    const view = await svc.get('u');
    expect(view.usesBuiltin).toBe(true);
    expect(view.working).toEqual(DEFAULT_ONBOARDING_FLOW);
    expect(
      view.meta.tools.find((t) => t.name === 'update_business_identity')?.auto,
    ).toBe(true);
    expect(
      view.meta.allTools.find((t) => t.name === 'list_categories')?.readOnly,
    ).toBe(true);
    const r = await svc.resolveFor(ORG, { steps: statusSteps });
    expect(r.source).toEqual({ kind: 'builtin' });
    expect(r.prompt).toBeNull();
    expect(
      (
        await svc.uiForMember(
          { organizationId: ORG, userId: 'u1', role: 'owner' },
          'english',
        )
      ).live,
    ).toBe(false);
  });

  it('draft → publish changes what Veda is told; restore rolls back', async () => {
    const { svc, state } = make();
    await svc.saveDraft('u', {
      ...DEFAULT_ONBOARDING_FLOW,
      greeting: 'Namaste! Let us set you up.',
    });
    expect(
      (await svc.resolveFor(ORG, { steps: statusSteps })).prompt,
    ).toBeNull();
    const pub = await svc.publish('u', { note: 'Greeting' });
    expect(pub.version).toBe(1);
    const live = await svc.resolveFor(ORG, { steps: statusSteps });
    expect(live.source).toEqual({ kind: 'default', version: 1 });
    expect(live.prompt).toContain('Namaste! Let us set you up.');
    expect(live.tools).toContain('create_whatsapp_instance');
    await svc.publish('u', { flow: DEFAULT_ONBOARDING_FLOW, note: 'Back' });
    const restored = await svc.restore('u', 1, true);
    expect(restored.version).toBe(3);
    expect(restored.published?.greeting).toBe('Namaste! Let us set you up.');
    expect(state.writes).toBe(4);
  });

  it('refuses a bad flow with a 400', async () => {
    const { svc } = make();
    await expect(
      svc.saveDraft('u', { ...DEFAULT_ONBOARDING_FLOW, steps: [] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.saveDraft('u', {
        ...DEFAULT_ONBOARDING_FLOW,
        steps: [
          { ...DEFAULT_ONBOARDING_FLOW.steps[0], tools: ['not_a_real_tool'] },
        ],
      }),
    ).rejects.toThrow('Unknown tool');
    await expect(
      svc.saveDraft('u', {
        ...v2,
        steps: [
          {
            ...v2.steps[0],
            actions: [{ tool: 'delete_lead', on: 'step_complete' }],
          },
        ],
      }),
    ).rejects.toThrow('cannot run on its own');
    await expect(svc.publish('u', {})).rejects.toThrow('no draft');
  });

  it('variants, A/B tests, export / import', async () => {
    const { svc } = make({ industry: 'Marble & granite' });
    const created = await svc.saveVariant('u', {
      name: 'Stone',
      industries: ['marble'],
    });
    const id = created.variantId!;
    await svc.publish('u', { note: 'Stone flow' }, false, id);
    expect(
      (await svc.resolveFor(ORG, { steps: statusSteps })).source,
    ).toMatchObject({ kind: 'variant', variantId: id, match: 'industry' });
    const exp = await svc.saveExperiment('u', {
      name: 'Test',
      slot: id,
      arms: [
        { key: 'A', weight: 1 },
        { key: 'B', weight: 1 },
      ],
    });
    expect(exp.experiments).toHaveLength(1);
    expect(
      (await svc.resolveFor(ORG, { steps: statusSteps })).source,
    ).toMatchObject({ experimentId: exp.id });
    await expect(svc.deleteVariant('u', id)).rejects.toThrow('A/B test');
    await svc.deleteExperiment('u', exp.id);
    const out = await svc.exportJson('u', { variantId: id });
    expect(out).toMatchObject({
      format: 'ventaiq.onboarding-flow',
      schemaVersion: 2,
    });
    const imported = await svc.importJson('u', {
      json: JSON.stringify({ ...out, flow: v2 }),
      publish: true,
      note: 'From JSON',
    });
    expect(imported.version).toBe(1);
    expect(imported.published?.steps[0].id).toBe('basics');
    expect(
      (
        (await svc.exportJson('u', { all: true })) as {
          store: { variants: unknown[] };
        }
      ).store.variants,
    ).toHaveLength(1);
    expect((await svc.deleteVariant('u', id)).variants).toEqual([]);
  });

  it('preview: sample business, as a real workspace, and one test reply', async () => {
    const { svc, ai } = make({
      industry: 'Salon',
      doneSteps: ['whatsapp_connected'],
      settings: {
        onboardingFlowRun: {
          answers: { sells: { value: 'Services', at: 'x' } },
        },
      },
    });
    const dry = await svc.preview('u', ORG, {
      doneSteps: ['whatsapp_connected', 'nope'],
    });
    expect(dry.reply).toBeNull();
    expect(dry.plan[0]).toMatchObject({ id: 'whatsapp', state: 'done' });
    expect(ai.generateForService).not.toHaveBeenCalled();
    const as = await svc.preview('u', ORG, { flow: v2, asOrganizationId: ORG });
    expect(as.as?.organizationId).toBe(ORG);
    expect(as.plan.map((p) => p.state)).toEqual(['done', 'skipped']);
    expect(as.ui.welcome[0].title).toBe('Welcome');
    expect(as.tools).toEqual(
      expect.arrayContaining([
        'answer_onboarding_question',
        'complete_onboarding_step',
      ]),
    );
    const run = await svc.preview('u', ORG, {
      messages: [{ role: 'owner', text: 'hi' }],
    });
    expect(run.reply).toBe('Hi! Official or QR?');
    const [, , turns, system] = ai.generateForService.mock
      .calls[0] as unknown as [string, string, { role: string }[], string];
    expect(turns).toEqual([{ role: 'user', content: 'hi' }]);
    expect(system).toContain('TEST RUN');
    await expect(
      svc.preview('u', ORG, { messages: [{ role: 'agent', text: 'x' }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('analytics: funnel from workspace runs of this flow', async () => {
    const { svc, chain } = make();
    await svc.importJson('u', { json: v2, publish: true });
    const t = '2026-11-17T10:00:00Z';
    chain.execute.mockResolvedValueOnce([
      {
        id: 'o1',
        run: {
          source: { kind: 'default', version: 1 },
          startedAt: t,
          completedAt: t,
          steps: { basics: { doneAt: t }, catalog: { doneAt: t } },
        },
      },
      {
        id: 'o2',
        run: {
          source: { kind: 'default', version: 1 },
          startedAt: t,
          steps: { basics: { seenAt: t } },
        },
      },
      {
        id: 'o3',
        run: {
          source: { kind: 'variant', variantId: 'v_other1', version: 1 },
          startedAt: t,
          steps: {},
        },
      },
    ] as never);
    const a = await svc.analytics('u', {});
    expect(a.workspaces).toBe(2);
    expect(a.overall).toMatchObject({
      started: 2,
      completed: 1,
      completionRate: 50,
    });
    expect(a.overall.steps[0]).toMatchObject({
      id: 'basics',
      reached: 2,
      done: 1,
      dropped: 1,
      dropRate: 50,
    });
  });
});

describe('OnboardingFlowService (workspace run: what Veda calls)', () => {
  const published = async (opts: Parameters<typeof make>[0] = {}) => {
    const m = make(opts);
    await m.svc.importJson('u', { json: v2, publish: true });
    return m;
  };

  it('records the run: arm/source, first step reached, completion', async () => {
    const { svc, state } = await published();
    const r = await svc.resolveFor(ORG, { steps: statusSteps }, OWNER);
    expect(r.prompt).toContain('answer_onboarding_question');
    const run = state.settings.onboardingFlowRun as FlowRun;
    expect(run.source).toEqual({ kind: 'default', version: 1 });
    expect(run.steps?.basics?.seenAt).toBeTruthy();
    expect(run.completedAt).toBeUndefined();
  });

  it('answers: validates, writes with the templated tool, refuses non-owners', async () => {
    const { svc, calls, state } = await published();
    const bad = await svc.answer(OWNER, { questionId: 'sells', value: 'Cars' });
    expect(bad).toMatchObject({
      saved: false,
      error: 'Pick one of the options',
    });
    const ok = await svc.answer(OWNER, {
      questionId: 'sells',
      value: 'products',
    });
    expect(ok).toMatchObject({
      saved: true,
      value: 'Products',
      write: { tool: 'update_business_identity', ok: true },
    });
    expect(
      calls.find((c) => c.name === 'update_business_identity')?.args,
    ).toEqual({ description: 'We sell Products' });
    expect(
      (state.settings.onboardingFlowRun as FlowRun).answers?.sells?.value,
    ).toBe('Products');
    // Catalog shows up now (its condition holds) and is done by its read-only check.
    const view = (ok as { run: { steps: { id: string; state: string }[] } })
      .run;
    expect(view.steps.map((s) => [s.id, s.state])).toEqual([
      ['basics', 'done'],
      ['catalog', 'done'],
    ]);
    await expect(
      svc.answer(
        { ...OWNER, role: 'agent' },
        { questionId: 'sells', value: 'x' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      svc.answer(OWNER, { questionId: 'nope', value: 'x' }),
    ).rejects.toThrow('Unknown question');
  });

  it('a failed write keeps the answer unsaved', async () => {
    const { svc, state } = await published();
    const res = await svc.answer(OWNER, {
      questionId: 'sells',
      value: 'Services',
    });
    expect(res.saved).toBe(true);
    const flow = {
      ...v2,
      steps: [
        {
          ...v2.steps[0],
          questions: [
            {
              ...v2.steps[0].questions![1],
              id: 'xq',
              type: 'text',
              writes: {
                tool: 'update_business_identity',
                args: { description: 'We sell {{answer}}' },
              },
            },
          ],
        },
      ],
    };
    await svc.importJson('u', { json: flow, publish: true });
    const fail = await svc.answer(OWNER, { questionId: 'xq', value: 'fail' });
    expect(fail).toMatchObject({ saved: false, error: 'Nope' });
    expect(
      (state.settings.onboardingFlowRun as FlowRun).answers?.xq,
    ).toBeUndefined();
  });

  it('completes a step (required answers first), runs actions once, skips only when allowed', async () => {
    const { svc, calls } = await published();
    expect(await svc.completeStep(OWNER, { stepId: 'basics' })).toMatchObject({
      done: false,
      missing: [{ id: 'sells' }],
    });
    await svc.answer(OWNER, { questionId: 'sells', value: 'Products' });
    const done = await svc.completeStep(OWNER, { stepId: 'basics' });
    expect(done).toMatchObject({
      done: true,
      actions: [{ id: 'seed', ok: true }],
    });
    expect(calls.find((c) => c.name === 'create_product')?.args).toEqual({
      name: 'Shree Stones sample',
      note: 'Products',
    });
    await svc.completeStep(OWNER, { stepId: 'basics' });
    expect(calls.filter((c) => c.name === 'create_product')).toHaveLength(1);
    await expect(
      svc.completeStep(OWNER, { stepId: 'catalog', skip: true }),
    ).rejects.toThrow('cannot be skipped');
  });

  it('member UI: welcome by role and language, seen once', async () => {
    const { svc } = await published();
    const ui = await svc.uiForMember(
      { organizationId: ORG, userId: 'u1', role: 'owner' },
      'hindi',
    );
    expect(ui).toMatchObject({
      live: true,
      welcomeSeen: false,
      welcome: [{ title: 'स्वागत है' }],
      tour: [{ target: '.vq-dock' }],
    });
    expect(
      (
        await svc.uiForMember(
          { organizationId: ORG, userId: 'u2', role: 'agent' },
          'english',
        )
      ).welcome,
    ).toEqual([]);
    await svc.markWelcomeSeen({ organizationId: ORG, userId: 'u1' });
    expect(
      (
        await svc.uiForMember(
          { organizationId: ORG, userId: 'u1', role: 'owner' },
          'hindi',
        )
      ).welcomeSeen,
    ).toBe(true);
  });

  it('run tools error when nothing is published', async () => {
    const { svc } = make();
    await expect(svc.getRun(OWNER)).rejects.toThrow(
      'No onboarding flow is published',
    );
  });
});

describe('Onboarding flow API surfaces', () => {
  it('controllers pass the verified Super Admin flag, variant and the member', async () => {
    const flows = {
      get: jest.fn(async () => ({})),
      saveDraft: jest.fn(async () => ({})),
      preview: jest.fn(async () => ({})),
      analytics: jest.fn(async () => ({})),
      uiForMember: jest.fn(async () => ({})),
    };
    const c = new OnboardingFlowAdminController(flows as never);
    const req = { user: { id: 'u', isSuperAdmin: true } };
    await c.get(req, ' v_abc123 ');
    expect(flows.get).toHaveBeenCalledWith('u', true, 'v_abc123');
    await c.saveDraft(req, { flow: { a: 1 } });
    expect(flows.saveDraft).toHaveBeenCalledWith('u', { a: 1 }, true, null);
    await c.preview({ user: { id: 'u' } }, undefined, {
      organizationId: ORG,
      industry: 'x',
    });
    expect(flows.preview).toHaveBeenCalledWith(
      'u',
      ORG,
      { organizationId: ORG, industry: 'x' },
      false,
    );
    await c.analytics(req, undefined, '2', '2026-11-01');
    expect(flows.analytics).toHaveBeenCalledWith(
      'u',
      { variantId: null, version: 2, since: '2026-11-01' },
      true,
    );
    const m = new OnboardingFlowController(flows as never);
    await m.ui(
      {
        organizationId: ORG,
        user: { id: 'u1' },
        membership: { role: 'owner' },
      },
      'hindi',
    );
    expect(flows.uiForMember).toHaveBeenCalledWith(
      { organizationId: ORG, userId: 'u1', role: 'owner' },
      'hindi',
    );
  });

  it('MCP: every tool dispatches and is tier 8; Veda runs the answer tools without a Confirm', async () => {
    const names = [
      'get',
      'getVersion',
      'forOrganization',
      'saveDraft',
      'discardDraft',
      'preview',
      'publish',
      'restore',
      'saveVariant',
      'deleteVariant',
      'saveExperiment',
      'deleteExperiment',
      'analytics',
      'exportJson',
      'importJson',
      'getRun',
      'answer',
      'completeStep',
    ];
    const flows = Object.fromEntries(
      names.map((n) => [n, jest.fn(async () => n)]),
    ) as Record<string, jest.Mock>;
    const exec = new McpOnboardingFlowExecutor({ get: () => flows } as never);
    const actor = OWNER as never;
    for (const t of MCP_ONBOARDING_FLOW_TOOLS) {
      expect(exec.handles(t.name)).toBe(true);
      expect(TIER_OVERRIDES[t.name]?.tier).toBe(8);
    }
    await exec.dispatch(actor, 'get_onboarding_flow', {});
    expect(flows.get).toHaveBeenCalledWith('u1', false, null);
    await exec.dispatch(actor, 'update_onboarding_flow', {
      flow: { x: 1 },
      variantId: 'v_abc123',
    });
    expect(flows.saveDraft).toHaveBeenCalledWith(
      'u1',
      { x: 1 },
      false,
      'v_abc123',
    );
    await expect(
      exec.dispatch(actor, 'update_onboarding_flow', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    await exec.dispatch(actor, 'preview_onboarding_flow', {
      asOrganizationId: ORG,
      messages: [{ role: 'user', text: 'hi' }],
    });
    expect(flows.preview.mock.calls[0][2]).toMatchObject({
      asOrganizationId: ORG,
      messages: [{ role: 'owner', text: 'hi' }],
    });
    await exec.dispatch(actor, 'save_onboarding_flow_experiment', {
      name: 'T',
      arms: [],
    });
    expect(flows.saveExperiment).toHaveBeenCalled();
    await exec.dispatch(actor, 'get_onboarding_flow_analytics', {
      version: '3',
    });
    expect(flows.analytics).toHaveBeenCalledWith('u1', {
      variantId: null,
      version: 3,
      since: null,
    });
    await expect(
      exec.dispatch(actor, 'import_onboarding_flow', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    await exec.dispatch(actor, 'export_onboarding_flow', { all: true });
    expect(flows.exportJson).toHaveBeenCalledWith('u1', {
      variantId: null,
      version: null,
      all: true,
    });
    await exec.dispatch(actor, 'answer_onboarding_question', {
      questionId: 'q',
      value: 3,
    });
    expect(flows.answer).toHaveBeenCalledWith(actor, {
      questionId: 'q',
      value: 3,
    });
    await exec.dispatch(actor, 'complete_onboarding_step', {
      stepId: 's',
      skip: true,
    });
    expect(flows.completeStep).toHaveBeenCalledWith(actor, {
      stepId: 's',
      skip: true,
    });
    expect(ONBOARDING_AUTO_TOOLS.has('answer_onboarding_question')).toBe(true);
    expect(ONBOARDING_AUTO_TOOLS.has('complete_onboarding_step')).toBe(true);
  });
});
