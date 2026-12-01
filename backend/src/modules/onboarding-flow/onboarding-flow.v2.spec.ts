import { DEFAULT_ONBOARDING_FLOW } from './onboarding-flow.default';
import {
  emptySlot,
  exportFlow,
  importFlow,
  parseFlow,
  pickText,
  planSteps,
  publish,
  removeExperiment,
  removeVariant,
  renderFlowPrompt,
  resolveFlow,
  saveDraft,
  uiFor,
  upsertExperiment,
  upsertVariant,
  type FlowStore,
  type OnboardingFlow,
} from './onboarding-flow.util';

const NOW = new Date('2026-11-17T10:00:00Z');
const ORG = '11111111-1111-4111-8111-111111111111';
const store0 = (): FlowStore => ({
  default: emptySlot(),
  variants: [],
  experiments: [],
});
const flowNamed = (title: string): OnboardingFlow => ({
  ...DEFAULT_ONBOARDING_FLOW,
  steps: [{ ...DEFAULT_ONBOARDING_FLOW.steps[0], id: 'only', title }],
});
let n = 0;
const newId = () => `v_test${++n}`;

const tools = {
  has: (t: string) =>
    [
      'update_business_identity',
      'list_products',
      'delete_lead',
      'create_product',
    ].includes(t),
  readOnly: (t: string) => t === 'list_products',
  destructive: (t: string) => t === 'delete_lead',
};

const v2 = () => ({
  intro: 'Guide',
  goalStepId: 'catalog',
  steps: [
    {
      id: 'basics',
      title: 'Basics',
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
          validation: { min: 1, max: 500 },
        },
      ],
      completion: { answers: ['sells'] },
    },
    {
      id: 'catalog',
      title: 'Catalog',
      when: { fact: 'answer.sells', op: 'eq', value: 'Products' } as unknown,
      actions: [
        {
          id: 'seed',
          tool: 'create_product',
          args: { name: '{{org.name}} sample' },
          on: 'step_complete',
        },
      ],
      completion: {
        check: {
          tool: 'list_products',
          path: 'items.length',
          op: 'gt',
          value: 0,
        },
      },
    },
    {
      id: 'big_team',
      title: 'Team setup',
      when: {
        all: [
          { fact: 'answer.team', op: 'gte', value: 5 },
          { fact: 'plan', op: 'in', value: ['growth', 'scale'] },
        ],
      } as unknown,
    },
  ],
  ui: {
    welcome: [
      {
        title: { english: 'Welcome', hindi: 'स्वागत है' },
        body: 'Let us set you up',
        imageUrl: 'https://cdn.example.com/a.png',
        roles: ['owner'],
      },
    ],
    checklist: {
      title: 'Get started',
      hidden: ['mcp_connected', 'nope'],
      order: ['whatsapp_connected'],
    },
    tour: [
      {
        target: '.vq-dock',
        title: 'Your dock',
        body: 'Apps live here',
        when: { fact: 'role', op: 'eq', value: 'owner' },
      },
    ],
  },
});

describe('onboarding flow v2', () => {
  it('reads typed questions, conditions, actions, checks and UI', () => {
    const f = parseFlow(v2(), tools);
    expect(f.goalStepId).toBe('catalog');
    expect(f.steps[0].questions[0]).toMatchObject({
      id: 'sells',
      type: 'choice',
      required: true,
      writes: { tool: 'update_business_identity' },
    });
    expect(f.steps[0].questions[1].validation).toMatchObject({
      min: 1,
      max: 500,
    });
    expect(f.steps[1].completion.check).toMatchObject({
      tool: 'list_products',
      op: 'gt',
    });
    expect(f.ui.checklist.hidden).toEqual(['mcp_connected']);
    expect(f.ui.welcome[0].id).toBe('screen_1');
  });

  it('refuses unsafe or unknown config', () => {
    const bad = (patch: (f: ReturnType<typeof v2>) => void) => () => {
      const f = v2();
      patch(f);
      return parseFlow(f, tools);
    };
    expect(bad((f) => (f.steps[1].actions![0].tool = 'delete_lead'))).toThrow(
      'cannot run on its own',
    );
    expect(
      bad((f) => (f.steps[1].completion!.check!.tool = 'create_product')),
    ).toThrow('read-only');
    expect(
      bad((f) => (f.steps[2].when = { fact: 'shoe.size', op: 'eq', value: 1 })),
    ).toThrow('Unknown fact');
    expect(bad((f) => (f.steps[1].actions![0].on = 'answer:nope'))).toThrow(
      'unknown trigger',
    );
    expect(
      bad((f) => (f.ui.welcome[0].imageUrl = 'javascript:alert(1)')),
    ).toThrow('Image links');
    // A manual action may use any tool: Veda proposes it and the owner confirms.
    expect(
      bad((f) =>
        Object.assign(f.steps[1].actions![0], {
          tool: 'delete_lead',
          on: 'manual',
        }),
      ),
    ).not.toThrow();
  });

  it('branches on answers and plan, and completes by answers or a check', () => {
    const f = parseFlow(v2(), tools);
    const base = { doneSteps: new Set<string>(), plan: 'growth' };
    expect(planSteps(f, base).map((p) => p.state)).toEqual([
      'todo',
      'skipped',
      'skipped',
    ]);
    const products = planSteps(f, {
      ...base,
      answers: { sells: 'Products', team: 12 },
      checks: { catalog: true },
    });
    expect(products.map((p) => p.state)).toEqual(['done', 'done', 'todo']);
    const services = planSteps(f, {
      ...base,
      plan: 'trial',
      answers: { sells: 'Services', team: 12 },
    });
    expect(services.map((p) => p.state)).toEqual([
      'done',
      'skipped',
      'skipped',
    ]);
    const prompt = renderFlowPrompt(f, products, '', { sells: 'Products' });
    expect(prompt).toContain('answer_onboarding_question');
    expect(prompt).toContain(
      'Ask [questionId sells]: Products or services? (type choice; required; chips: Products | Services; saves to update_business_identity) Answered: Products',
    );
    expect(prompt).toContain(
      'Runs on its own (do not call these yourself): create_product.',
    );
  });

  it('shows UI pieces per role and language', () => {
    const f = parseFlow(v2(), tools);
    const owner = uiFor(f, { role: 'owner', lang: 'hindi' });
    expect(owner.welcome[0].title).toBe('स्वागत है');
    expect(owner.welcome[0].body).toBe('Let us set you up');
    expect(owner.tour).toHaveLength(1);
    const agent = uiFor(f, { role: 'agent', lang: 'french' });
    expect(agent.welcome).toEqual([]);
    expect(agent.tour).toEqual([]);
    expect(pickText({ english: 'Hi', french: 'Salut' }, 'french')).toBe(
      'Salut',
    );
  });

  it('picks variants by plan and splits A/B arms stickily', () => {
    let st = store0();
    const a = upsertVariant(
      st,
      { name: 'Growth plan', plans: ['Growth'] },
      flowNamed('Growth flow'),
      'u',
      NOW,
      newId,
    );
    st = publish(a.store, a.id, 'u', NOW);
    expect(
      resolveFlow(
        st,
        { organizationId: ORG, plan: 'growth' },
        DEFAULT_ONBOARDING_FLOW,
      ).source,
    ).toMatchObject({ kind: 'variant', match: 'plan' });
    expect(
      resolveFlow(
        st,
        { organizationId: ORG, plan: 'trial' },
        DEFAULT_ONBOARDING_FLOW,
      ).source.kind,
    ).toBe('builtin');

    st = publish(
      saveDraft(st, null, flowNamed('Default'), 'u', NOW),
      null,
      'u',
      NOW,
    );
    const b = upsertVariant(
      st,
      { name: 'Challenger' },
      flowNamed('Challenger'),
      'u',
      NOW,
      newId,
    );
    st = publish(b.store, b.id, 'u', NOW);
    st = upsertExperiment(
      st,
      {
        name: 'Shorter setup',
        arms: [
          { key: 'A', weight: 50 },
          { key: 'B', variantId: b.id, weight: 50 },
        ],
      },
      NOW,
      () => 'x_test01',
    ).store;
    const arms = new Map<string, number>();
    for (let i = 0; i < 200; i++) {
      const org = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      const r1 = resolveFlow(
        st,
        { organizationId: org, plan: 'trial' },
        DEFAULT_ONBOARDING_FLOW,
      ).source as { arm?: string };
      const r2 = resolveFlow(
        st,
        { organizationId: org, plan: 'trial' },
        DEFAULT_ONBOARDING_FLOW,
      ).source as { arm?: string };
      expect(r1.arm).toBe(r2.arm);
      arms.set(r1.arm!, (arms.get(r1.arm!) ?? 0) + 1);
    }
    expect(arms.get('A')! > 60 && arms.get('B')! > 60).toBe(true);
    expect(() =>
      upsertExperiment(
        st,
        {
          name: 'Again',
          arms: [
            { key: 'A', weight: 1 },
            { key: 'B', weight: 1 },
          ],
        },
        NOW,
        () => 'x_test02',
      ),
    ).toThrow('Another active');
    expect(() => removeVariant(st, b.id)).toThrow('A/B test');
    st = removeExperiment(st, 'x_test01');
    expect(
      resolveFlow(
        st,
        { organizationId: ORG, plan: 'trial' },
        DEFAULT_ONBOARDING_FLOW,
      ).source,
    ).toEqual({ kind: 'default', version: 1 });
  });

  it('exports and imports JSON', () => {
    const f = parseFlow(v2(), tools);
    const json = JSON.stringify(exportFlow(f));
    expect(importFlow(json, tools)).toEqual(f);
    expect(importFlow(JSON.parse(json).flow, tools)).toEqual(f);
    expect(() => importFlow('{not json', tools)).toThrow('valid JSON');
  });
});
