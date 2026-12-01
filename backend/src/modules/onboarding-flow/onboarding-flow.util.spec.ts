import { BadRequestException } from '@nestjs/common';
import { DEFAULT_ONBOARDING_FLOW } from './onboarding-flow.default';
import {
  CHECKLIST_STEP_IDS,
  FlowError,
  emptySlot,
  flowTools,
  industryMatches,
  parseFlow,
  parseStore,
  planSteps,
  publish,
  removeVariant,
  renderFlowPrompt,
  resolveFlow,
  restore,
  saveDraft,
  upsertVariant,
  type FlowStore,
  type OnboardingFlow,
} from './onboarding-flow.util';
import { ONBOARDING_SECTIONS } from '../onboarding/onboarding-sections';

const NOW = new Date('2026-11-17T10:00:00Z');
const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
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

describe('onboarding flow: parse', () => {
  it('accepts the built-in flow as is', () => {
    expect(parseFlow(DEFAULT_ONBOARDING_FLOW)).toEqual(DEFAULT_ONBOARDING_FLOW);
  });

  it('knows every checklist step the onboarding status returns', () => {
    for (const s of ONBOARDING_SECTIONS)
      expect(CHECKLIST_STEP_IDS).toContain(s.id);
  });

  it('refuses a flow a Super Admin must fix', () => {
    const base = DEFAULT_ONBOARDING_FLOW;
    expect(() => parseFlow(null)).toThrow(BadRequestException);
    expect(() => parseFlow({ ...base, steps: [] })).toThrow(
      'at least one step',
    );
    expect(() => parseFlow({ ...base, intro: ' ' })).toThrow('intro');
    expect(() =>
      parseFlow({ ...base, steps: [base.steps[0], base.steps[0]] }),
    ).toThrow('same id');
    expect(() =>
      parseFlow({
        ...base,
        steps: [{ ...base.steps[0], statusSteps: ['nope'] }],
      }),
    ).toThrow('checklist');
    expect(() =>
      parseFlow({ ...base, steps: [{ ...base.steps[0], enabled: false }] }),
    ).toThrow('must be on');
    expect(() =>
      parseFlow(
        { ...base, steps: [{ ...base.steps[0], tools: ['made_up_tool'] }] },
        new Set(['create_product']),
      ),
    ).toThrow('Unknown tool');
  });

  it('fills an id from the title, defaults skip rules and cuts long text', () => {
    const f = parseFlow({
      intro: 'Hi',
      steps: [
        {
          title: 'Price list!',
          goal: 'x'.repeat(900),
          questions: [
            'Send it',
            { text: 'Unit?', options: ['sqft', 'sqft', 'kg'] },
          ],
        },
      ],
    });
    const s = f.steps[0];
    expect(s.id).toBe('price_list');
    expect(s.goal).toHaveLength(400);
    expect(s.questions.map((q) => [q.id, q.text, q.type, q.options])).toEqual([
      ['q1', 'Send it', 'text', []],
      ['q2', 'Unit?', 'choice', ['sqft', 'kg']],
    ]);
    expect(s.skip).toEqual({
      whenDone: true,
      industries: [],
      onlyIndustries: [],
      whenOwnerSays: true,
    });
    expect(s.enabled).toBe(true);
    expect(s.required).toBe(false);
  });

  it('drops broken stored flows instead of throwing', () => {
    const st = parseStore({
      default: {
        published: { steps: 'bad' },
        history: [{ version: 1, flow: null }],
      },
      variants: [{ id: 'bad id' }],
    });
    expect(st.default.published).toBeNull();
    expect(st.default.history).toEqual([]);
    expect(st.variants).toEqual([]);
  });
});

describe('onboarding flow: draft, publish, restore', () => {
  it('publishes versions in order and keeps history', () => {
    let st = saveDraft(store0(), null, flowNamed('One'), 'u1', NOW);
    expect(st.default.published).toBeNull();
    st = publish(st, null, 'u1', NOW, 'first');
    expect(st.default.version).toBe(1);
    expect(st.default.draft).toBeNull();
    st = publish(
      saveDraft(st, null, flowNamed('Two'), 'u1', NOW),
      null,
      'u1',
      NOW,
      'second',
    );
    expect(st.default.version).toBe(2);
    expect(st.default.history.map((h) => [h.version, h.note])).toEqual([
      [2, 'second'],
      [1, 'first'],
    ]);
    expect(() => publish(st, null, 'u1', NOW)).toThrow('no draft');
  });

  it('restores an old version as the draft, or live as a new version', () => {
    let st = publish(
      saveDraft(store0(), null, flowNamed('One'), 'u', NOW),
      null,
      'u',
      NOW,
    );
    st = publish(
      saveDraft(st, null, flowNamed('Two'), 'u', NOW),
      null,
      'u',
      NOW,
    );
    const drafted = restore(st, null, 1, 'u', NOW);
    expect(drafted.default.draft?.steps[0].title).toBe('One');
    expect(drafted.default.published?.steps[0].title).toBe('Two');
    const live = restore(st, null, 1, 'u', NOW, true);
    expect(live.default.version).toBe(3);
    expect(live.default.published?.steps[0].title).toBe('One');
    expect(live.default.history[0].note).toBe('Restored version 1');
    expect(() => restore(st, null, 9, 'u', NOW)).toThrow('Version not found');
  });

  it('survives a round trip through the stored JSON', () => {
    const st = publish(
      saveDraft(store0(), null, flowNamed('One'), 'u', NOW),
      null,
      'u',
      NOW,
    );
    expect(parseStore(JSON.parse(JSON.stringify(st)))).toEqual(st);
  });
});

describe('onboarding flow: resolver', () => {
  const withVariant = (
    meta: { industries?: string[]; organizationIds?: string[] },
    live = true,
  ) => {
    const made = upsertVariant(
      store0(),
      { name: 'Stone', ...meta },
      flowNamed('Variant'),
      'u',
      NOW,
      newId,
    );
    return live ? publish(made.store, made.id, 'u', NOW) : made.store;
  };

  it('keeps the built-in flow until something is published', () => {
    expect(
      resolveFlow(store0(), { organizationId: ORG }, DEFAULT_ONBOARDING_FLOW)
        .source,
    ).toEqual({ kind: 'builtin' });
  });

  it('uses the published default for everyone without a variant', () => {
    const st = publish(
      saveDraft(store0(), null, flowNamed('Default'), 'u', NOW),
      null,
      'u',
      NOW,
    );
    const r = resolveFlow(
      st,
      { organizationId: ORG, industry: 'Textiles' },
      DEFAULT_ONBOARDING_FLOW,
    );
    expect(r.source).toEqual({ kind: 'default', version: 1 });
    expect(r.flow.steps[0].title).toBe('Default');
  });

  it('assigns a variant by workspace first, then by industry; drafts are never used', () => {
    expect(
      resolveFlow(
        withVariant({ organizationIds: [ORG] }),
        { organizationId: ORG },
        DEFAULT_ONBOARDING_FLOW,
      ).source,
    ).toMatchObject({
      kind: 'variant',
      match: 'organization',
    });
    const byIndustry = withVariant({ industries: ['marble'] });
    expect(
      resolveFlow(
        byIndustry,
        { organizationId: OTHER, industry: 'Marble & Granite' },
        DEFAULT_ONBOARDING_FLOW,
      ).source,
    ).toMatchObject({
      kind: 'variant',
      match: 'industry',
    });
    expect(
      resolveFlow(
        byIndustry,
        { organizationId: OTHER, industry: 'Salon' },
        DEFAULT_ONBOARDING_FLOW,
      ).source.kind,
    ).toBe('builtin');
    expect(
      resolveFlow(
        withVariant({ organizationIds: [ORG] }, false),
        { organizationId: ORG },
        DEFAULT_ONBOARDING_FLOW,
      ).source.kind,
    ).toBe('builtin');
  });

  it('variant edits: rename keeps lists, bad ids drop, delete', () => {
    const made = upsertVariant(
      store0(),
      { name: 'A', organizationIds: [ORG, 'not-a-uuid'] },
      DEFAULT_ONBOARDING_FLOW,
      'u',
      NOW,
      newId,
    );
    expect(made.store.variants[0].organizationIds).toEqual([ORG]);
    expect(made.store.variants[0].draft).toEqual(DEFAULT_ONBOARDING_FLOW);
    const renamed = upsertVariant(
      made.store,
      { id: made.id, name: 'B' },
      DEFAULT_ONBOARDING_FLOW,
      'u',
      NOW,
      newId,
    );
    expect(renamed.store.variants[0]).toMatchObject({
      name: 'B',
      organizationIds: [ORG],
    });
    expect(() =>
      upsertVariant(
        store0(),
        { name: '' },
        DEFAULT_ONBOARDING_FLOW,
        'u',
        NOW,
        newId,
      ),
    ).toThrow('name');
    expect(removeVariant(renamed.store, made.id).variants).toEqual([]);
    expect(() => removeVariant(store0(), 'v_none')).toThrow('not found');
  });

  it('matches industries loosely', () => {
    expect(industryMatches('Marble & granite', ['granite'])).toBe(true);
    expect(industryMatches('stone', ['Natural stone'])).toBe(true);
    expect(industryMatches(null, ['stone'])).toBe(false);
    expect(industryMatches('Salon', ['stone'])).toBe(false);
  });
});

describe('onboarding flow: plan and prompt', () => {
  const flow = parseFlow({
    intro: 'You are their setup guide.',
    tone: 'Short and warm.',
    greeting: 'Welcome aboard!',
    steps: [
      {
        id: 'wa',
        title: 'WhatsApp',
        required: true,
        statusSteps: ['whatsapp_connected'],
        tools: ['create_whatsapp_instance'],
        questions: [{ text: 'Which kind?', options: ['Official', 'QR'] }],
      },
      {
        id: 'stone',
        title: 'Stone sizes',
        skip: { onlyIndustries: ['marble'] },
        tools: ['create_product'],
      },
      { id: 'salon', title: 'Services', skip: { industries: ['marble'] } },
      { id: 'off', title: 'Off step', enabled: false },
      { id: 'team', title: 'Team', skip: { whenOwnerSays: false } },
    ],
  });

  it('plans each step for the business', () => {
    const plan = planSteps(flow, {
      industry: 'Marble',
      doneSteps: new Set(['whatsapp_connected']),
    });
    expect(plan.map((p) => [p.id, p.state])).toEqual([
      ['wa', 'done'],
      ['stone', 'todo'],
      ['salon', 'skipped'],
      ['off', 'off'],
      ['team', 'todo'],
    ]);
    expect(flowTools(flow, plan)).toEqual([
      'create_whatsapp_instance',
      'create_product',
    ]);
  });

  it('renders the prompt with the fixed safety rules', () => {
    const plan = planSteps(flow, { industry: 'Marble', doneSteps: new Set() });
    const p = renderFlowPrompt(
      flow,
      plan,
      '- [todo] whatsapp_connected: WhatsApp',
    );
    expect(p).toMatch(/^ONBOARDING MODE\. You are their setup guide\./);
    expect(p).toContain('Style: Short and warm.');
    expect(p).toContain('"Welcome aboard!"');
    expect(p).toContain('1. WhatsApp [stepId wa] (required).');
    expect(p).toContain(
      '   - Ask [questionId q1]: Which kind? (type choice; chips: Official | QR)',
    );
    expect(p).toContain('2. Stone sizes [stepId stone] (optional).');
    expect(p).not.toContain('Services');
    expect(p).not.toContain('Off step');
    expect(p).toContain('3. Team [stepId team] (optional).');
    expect(p).toContain('Do not skip this step.');
    expect(p).toContain('Options: answer 1 | answer 2 | answer 3');
    expect(p).toContain('finish_onboarding');
    expect(p).toContain('Status now:\n- [todo] whatsapp_connected: WhatsApp');
  });

  it('renders the built-in flow with every step in order', () => {
    const plan = planSteps(DEFAULT_ONBOARDING_FLOW, { doneSteps: new Set() });
    const p = renderFlowPrompt(DEFAULT_ONBOARDING_FLOW, plan, '');
    const at = DEFAULT_ONBOARDING_FLOW.steps.map((s, i) =>
      p.indexOf(`${i + 1}. ${s.title} [stepId ${s.id}] (`),
    );
    expect(p).not.toContain('answer_onboarding_question');
    expect(at.every((x) => x > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(p).toContain('show_doubletick_form');
  });
});
