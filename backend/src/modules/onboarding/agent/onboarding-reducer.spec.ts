import {
  reduceTurn,
  nextOpenStep,
  type ReducerState,
  type ModelParse,
} from './onboarding-reducer';
import { parseTurnJson } from './onboarding-turn-parse';
import {
  ONBOARDING_GRAPH,
  isTimeZone,
  looksLikeSecret,
  redactSecrets,
  onboardingSlotKey,
} from './onboarding-graph';
import { AGENT_I18N_KEYS, AGENT_LINES } from './onboarding-lines';
import { ORG_REQUIRED } from '../onboarding.service';
import { ONBOARDING_SECTIONS } from '../onboarding-sections';

const steps = [
  { id: 'mcp_connected', title: 'Connect your AI assistant', done: true },
  { id: 'company_profile', title: 'Company profile', done: true },
  { id: 'whatsapp_connected', title: 'Connect WhatsApp', done: false },
  { id: 'ai_key', title: 'Add your AI key', done: false },
  { id: 'business_identity', title: 'Business profile', done: false },
  { id: 'pipeline', title: 'Pipeline', done: false },
  { id: 'products', title: 'Products', done: false },
];

function state(p: Partial<ReducerState> = {}): ReducerState {
  return {
    currentStep: 'business_identity',
    steps,
    saved: {
      'company_profile.companyName': 'Stone Expert',
      'company_profile.timezone': 'Asia/Kolkata',
      'business_identity.industry': null,
      'business_identity.description': null,
    },
    pendingConfirm: null,
    canEdit: true,
    ...p,
  };
}

const parse = (p: Partial<ModelParse>): ModelParse => ({
  intent: 'answer',
  step: null,
  patches: [],
  confidence: 0.9,
  ...p,
});

describe('onboarding graph', () => {
  it('has one node per step getStatus returns (org and member)', () => {
    const ids = new Set(ONBOARDING_GRAPH.map((n) => n.id));
    for (const id of [
      ...ORG_REQUIRED,
      'mcp_connected',
      'social_media',
      ...ONBOARDING_SECTIONS.map((s) => s.id),
    ])
      expect(ids.has(id)).toBe(true);
    for (const id of [
      'welcome',
      'notifications',
      'call_recordings',
      'inbox_tour',
      'daily_target',
      'agent_profile',
    ])
      expect(ids.has(id)).toBe(true);
    expect(ids.size).toBe(ONBOARDING_GRAPH.length);
  });

  it('edits only the CONTRACT fields', () => {
    const editable = ONBOARDING_GRAPH.flatMap((n) =>
      n.fields.map((f) => `${n.id}.${f.key}`),
    ).sort();
    expect(editable).toEqual(
      [
        'company_profile.companyName',
        'company_profile.timezone',
        'business_identity.industry',
        'business_identity.description',
        'business_identity.targetAudience',
        'business_identity.toneOfVoice',
        'business_identity.agentIdentityName',
        'business_identity.agentPersona',
      ].sort(),
    );
  });

  it('dependencies point at real steps', () => {
    const ids = new Set(ONBOARDING_GRAPH.map((n) => n.id));
    for (const n of ONBOARDING_GRAPH)
      for (const d of n.dependsOn) expect(ids.has(d)).toBe(true);
  });

  it('checks timezones and spots keys', () => {
    expect(isTimeZone('Asia/Kolkata')).toBe(true);
    expect(isTimeZone('Mars/Base')).toBe(false);
    expect(looksLikeSecret('my key AIzaSyA1234567890abcdefghijklmnop')).toBe(
      true,
    );
    expect(looksLikeSecret('sk-ant-api03-abcdefghijklmnopqrstuvwxyz')).toBe(
      true,
    );
    expect(looksLikeSecret('password: hunter2222')).toBe(true);
    expect(looksLikeSecret('we sell marble and granite')).toBe(false);
    expect(redactSecrets('key AIzaSyA1234567890abcdefghijklmnop ok')).toBe(
      'key [hidden] ok',
    );
    expect(onboardingSlotKey('business_identity', 'industry')).toBe(
      'onboarding.business_identity.industry',
    );
  });

  it('every fixed line has an English text and a webOnboarding.agent key', () => {
    for (const k of AGENT_I18N_KEYS)
      expect(k.startsWith('webOnboarding.agent.')).toBe(true);
    for (const t of Object.values(AGENT_LINES))
      expect(t).not.toMatch(/\b(karo|hai|aap)\b/i);
  });
});

describe('onboarding reducer', () => {
  it('saves a new value straight away and advances', () => {
    const out = reduceTurn(state(), {
      kind: 'parse',
      parse: parse({
        patches: [
          {
            step: 'business_identity',
            field: 'industry',
            value: 'Marble and granite',
          },
        ],
      }),
    });
    expect(out.effects).toEqual([
      {
        kind: 'write',
        step: 'business_identity',
        field: 'industry',
        before: null,
        after: 'Marble and granite',
        confirmed: false,
      },
    ]);
    expect(out.pendingConfirm).toBeNull();
    expect(out.advance).toBe(true);
    expect(out.reply?.key).toBe('webOnboarding.agent.line.savedReview');
    expect(out.reply?.text).toContain('Pipeline');
  });

  it('asks before changing a saved value, keeping the person where they were', () => {
    const out = reduceTurn(state(), {
      kind: 'parse',
      parse: parse({
        intent: 'edit_field',
        patches: [
          {
            step: 'company_profile',
            field: 'companyName',
            value: 'Shree Ram Stone',
          },
        ],
      }),
    });
    expect(out.effects).toEqual([]);
    expect(out.pendingConfirm).toEqual({
      step: 'company_profile',
      field: 'companyName',
      before: 'Stone Expert',
      after: 'Shree Ram Stone',
      returnTo: 'business_identity',
    });
    expect(out.currentStep).toBe('business_identity');
    expect(out.reply?.options?.map((o) => o.action.type)).toEqual([
      'confirm',
      'cancel',
    ]);
  });

  it('confirm writes the pending change and returns; cancel drops it', () => {
    const pending = {
      step: 'company_profile',
      field: 'companyName',
      before: 'Stone Expert',
      after: 'Shree Ram Stone',
      returnTo: 'pipeline',
    };
    const yes = reduceTurn(
      state({ pendingConfirm: pending, currentStep: 'company_profile' }),
      { kind: 'action', action: { type: 'confirm' } },
    );
    expect(yes.effects).toEqual([
      {
        kind: 'write',
        step: 'company_profile',
        field: 'companyName',
        before: 'Stone Expert',
        after: 'Shree Ram Stone',
        confirmed: true,
      },
    ]);
    expect(yes.pendingConfirm).toBeNull();
    expect(yes.currentStep).toBe('pipeline');
    const no = reduceTurn(state({ pendingConfirm: pending }), {
      kind: 'action',
      action: { type: 'cancel' },
    });
    expect(no.effects).toEqual([]);
    expect(no.pendingConfirm).toBeNull();
    expect(no.reply?.key).toBe('webOnboarding.agent.line.cancelled');
    expect(
      reduceTurn(state(), { kind: 'action', action: { type: 'confirm' } }).reply
        ?.key,
    ).toBe('webOnboarding.agent.line.nothingToConfirm');
  });

  it('go back only moves the current step', () => {
    const out = reduceTurn(state(), {
      kind: 'parse',
      parse: parse({ intent: 'goto_step', step: 'company_profile' }),
    });
    expect(out.currentStep).toBe('company_profile');
    expect(out.effects).toEqual([]);
    expect(
      reduceTurn(state(), {
        kind: 'action',
        action: { type: 'goto_step', step: 'nope' },
      }).reply?.key,
    ).toBe('webOnboarding.agent.line.unknownStep');
  });

  it('asks one short question with options under the confidence floor, writing nothing', () => {
    const out = reduceTurn(state(), {
      kind: 'parse',
      parse: parse({
        confidence: 0.4,
        step: 'pipeline',
        patches: [
          { step: 'business_identity', field: 'industry', value: 'x y' },
        ],
        question: 'Pipeline kholu?',
      }),
    });
    expect(out.effects).toEqual([]);
    expect(out.reply?.text).toBe('Pipeline kholu?');
    expect(out.reply?.options?.length).toBeGreaterThanOrEqual(2);
    expect(out.reply!.options!.length).toBeLessThanOrEqual(3);
    expect(out.reply?.options?.[0].action).toEqual({
      type: 'goto_step',
      step: 'pipeline',
    });
  });

  it('refuses invalid values and fields that live on their own page', () => {
    const bad = reduceTurn(state({ currentStep: 'company_profile' }), {
      kind: 'parse',
      parse: parse({
        intent: 'edit_field',
        patches: [
          { step: 'company_profile', field: 'timezone', value: 'Mumbai time' },
        ],
      }),
    });
    expect(bad.effects).toEqual([]);
    expect(bad.pendingConfirm).toBeNull();
    expect(bad.reply?.key).toBe('webOnboarding.agent.line.invalidValue');
    const page = reduceTurn(state(), {
      kind: 'parse',
      parse: parse({
        patches: [
          { step: 'whatsapp_connected', field: 'number', value: '9876543210' },
        ],
      }),
    });
    expect(page.effects).toEqual([]);
    expect(page.reply?.key).toBe('webOnboarding.agent.line.notEditableHere');
  });

  it('members cannot write answers', () => {
    const out = reduceTurn(state({ canEdit: false }), {
      kind: 'parse',
      parse: parse({
        patches: [
          { step: 'business_identity', field: 'industry', value: 'Marble' },
        ],
      }),
    });
    expect(out.effects).toEqual([]);
    expect(out.reply?.key).toBe('webOnboarding.agent.line.ownerOnly');
  });

  it('a same value is a no-op; one pending change at a time', () => {
    const same = reduceTurn(state(), {
      kind: 'parse',
      parse: parse({
        intent: 'edit_field',
        patches: [
          {
            step: 'company_profile',
            field: 'companyName',
            value: 'Stone Expert',
          },
        ],
      }),
    });
    expect(same.effects).toEqual([]);
    expect(same.reply?.key).toBe('webOnboarding.agent.line.alreadySaved');
    const pending = {
      step: 'company_profile',
      field: 'companyName',
      before: 'Stone Expert',
      after: 'X Stone',
      returnTo: null,
    };
    const second = reduceTurn(state({ pendingConfirm: pending }), {
      kind: 'parse',
      parse: parse({
        intent: 'edit_field',
        patches: [
          { step: 'company_profile', field: 'timezone', value: 'Asia/Dubai' },
        ],
      }),
    });
    expect(second.pendingConfirm).toEqual(pending);
    expect(second.reply?.key).toBe('webOnboarding.agent.line.oneAtATime');
  });

  it('undo, skip, status and secrets', () => {
    expect(
      reduceTurn(state(), {
        kind: 'action',
        action: { type: 'undo', changeId: 'c1' },
      }).effects,
    ).toEqual([{ kind: 'undo', changeId: 'c1' }]);
    const skip = reduceTurn(state(), {
      kind: 'action',
      action: { type: 'skip' },
    });
    expect(skip.effects).toEqual([{ kind: 'skip', step: 'business_identity' }]);
    expect(skip.advance).toBe(true);
    const st = reduceTurn(state(), {
      kind: 'parse',
      parse: parse({ intent: 'status', confidence: 0.2 }),
    });
    expect(st.reply?.text).toBe('2 of 7 steps done. Next: Business profile.');
    const secret = reduceTurn(state(), { kind: 'secret' });
    expect(secret.currentStep).toBe('ai_key');
    expect(secret.effects).toEqual([]);
    expect(secret.reply?.key).toBe('webOnboarding.agent.line.noKeysInChat');
  });

  it('next open step wraps and skips done ones', () => {
    expect(nextOpenStep(steps, 'products')).toBe('whatsapp_connected');
    expect(nextOpenStep(steps, null)).toBe('whatsapp_connected');
    expect(
      nextOpenStep([{ id: 'a', title: 'A', done: false }, ...steps], null),
    ).toBe('a');
    expect(
      nextOpenStep(
        steps.map((s) => ({ ...s, done: true })),
        'pipeline',
      ),
    ).toBeNull();
  });
});

/**
 * The intent set (PLAN WS5): go back / edit / undo / skip in English, Hinglish and Hindi. The AI
 * reply is faked (what the decisions model returns for that message); parseTurnJson + the reducer
 * must turn it into the right state change and nothing else.
 */
describe('onboarding intent set (fake AI replies)', () => {
  const known = new Set(steps.map((s) => s.id));
  const run = (aiReply: string, s = state()) =>
    reduceTurn(s, { kind: 'parse', parse: parseTurnJson(aiReply, known) });

  const goBack = [
    [
      'en',
      'Go back to company details',
      '{"intent":"goto_step","step":"company_profile","patches":[],"confidence":0.92}',
    ],
    [
      'hinglish',
      'company wale step pe wapas chalo',
      '{"intent":"goto_step","step":"company_profile","patches":[],"confidence":0.88}',
    ],
    [
      'hindi',
      'कंपनी की जानकारी पर वापस जाओ',
      '```json\n{"intent":"goto_step","step":"company_profile","patches":[],"confidence":0.9}\n```',
    ],
  ] as const;
  it.each(goBack)('go back (%s): %s', (_lang, _text, ai) => {
    const out = run(ai);
    expect(out.currentStep).toBe('company_profile');
    expect(out.effects).toEqual([]);
  });

  const edit = [
    ['en', 'My company name is actually Shree Ram Stone', 'Shree Ram Stone'],
    ['hinglish', 'company ka naam Shree Ram Stone karo', 'Shree Ram Stone'],
    ['hindi', 'कंपनी का नाम श्री राम स्टोन है', 'श्री राम स्टोन'],
  ] as const;
  it.each(edit)('edit a saved answer (%s): %s', (_lang, _text, value) => {
    const out = run(
      JSON.stringify({
        intent: 'edit_field',
        step: 'company_profile',
        patches: [{ step: 'company_profile', field: 'companyName', value }],
        confidence: 0.9,
      }),
    );
    expect(out.effects).toEqual([]);
    expect(out.pendingConfirm).toMatchObject({
      step: 'company_profile',
      field: 'companyName',
      before: 'Stone Expert',
      after: value,
      returnTo: 'business_identity',
    });
    expect(out.currentStep).toBe('business_identity');
  });

  const undo = [
    ['en', 'undo that'],
    ['hinglish', 'pichla change wapas kar do'],
    ['hindi', 'पिछला बदलाव हटाओ'],
  ] as const;
  it.each(undo)('undo (%s): %s', () => {
    const out = run(
      '{"intent":"undo","step":null,"patches":[],"confidence":0.95}',
    );
    expect(out.effects).toEqual([{ kind: 'undo' }]);
    expect(out.reply).toBeNull();
  });

  const skip = [
    ['en', 'skip this one'],
    ['hinglish', 'ye step abhi chhod do'],
    ['hindi', 'यह चरण छोड़ दो'],
  ] as const;
  it.each(skip)('skip (%s): %s', () => {
    const out = run(
      '{"intent":"skip","step":null,"patches":[],"confidence":0.9}',
    );
    expect(out.effects).toEqual([{ kind: 'skip', step: 'business_identity' }]);
  });

  it('a model step or field outside the graph never writes', () => {
    const out = run(
      '{"intent":"edit_field","patches":[{"step":"billing","field":"plan","value":"pro"},{"step":"business_identity","field":"apiKey","value":"x"}],"confidence":0.99}',
    );
    expect(out.effects).toEqual([]);
    expect(out.pendingConfirm).toBeNull();
  });

  it('unreadable or unsure output asks instead of writing', () => {
    expect(run('not json at all').effects).toEqual([]);
    expect(run('not json at all').reply?.key).toBe(
      'webOnboarding.agent.line.clarify',
    );
    // goto_step without a step: confidence is cut under the floor.
    expect(
      parseTurnJson(
        '{"intent":"goto_step","step":"nowhere","confidence":0.99}',
        known,
      ).confidence,
    ).toBeLessThan(0.6);
  });

  it('a Hinglish yes to a waiting change saves it', () => {
    const pending = {
      step: 'company_profile',
      field: 'companyName',
      before: 'Stone Expert',
      after: 'Shree Ram Stone',
      returnTo: 'business_identity',
    };
    const out = run(
      '{"intent":"confirm","patches":[],"confidence":0.93}',
      state({ pendingConfirm: pending }),
    );
    expect(out.effects).toHaveLength(1);
    expect(out.effects[0]).toMatchObject({
      kind: 'write',
      after: 'Shree Ram Stone',
      confirmed: true,
    });
  });
});
