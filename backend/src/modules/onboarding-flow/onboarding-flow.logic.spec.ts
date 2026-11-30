import {
  atPath,
  checkPasses,
  evalCondition,
  funnel,
  parseCondition,
  pickArm,
  renderTemplate,
  validateAnswer,
  type QuestionShape,
} from './onboarding-flow.logic';

const err = (m: string) => new Error(m);
const q = (patch: Partial<QuestionShape>): QuestionShape => ({
  type: 'text',
  options: [],
  required: false,
  validation: {},
  ...patch,
});

describe('onboarding flow logic', () => {
  it('evaluates conditions on facts, answers, checklist and nested groups', () => {
    const ctx = {
      industry: 'Marble & granite',
      plan: 'growth',
      role: 'owner',
      tenantAgeDays: 3,
      checklist: { whatsapp_connected: true },
      answers: { sells: 'Products', size: 12, cats: ['tiles', 'slabs'] },
    };
    const c = parseCondition(
      {
        all: [
          { fact: 'industry', op: 'contains', value: 'granite' },
          {
            any: [
              { fact: 'plan', op: 'in', value: ['growth', 'scale'] },
              { fact: 'role', op: 'eq', value: 'admin' },
            ],
          },
          { not: { fact: 'answer.sells', op: 'eq', value: 'services' } },
          { fact: 'answer.size', op: 'gte', value: 10 },
          { fact: 'answer.cats', op: 'contains', value: 'Tiles' },
          { fact: 'channel.whatsapp', op: 'exists' },
          { fact: 'checklist.products', op: 'missing' },
          { fact: 'tenant.ageDays', op: 'lt', value: 7 },
          { fact: 'industry', op: 'matches', value: '^marble' },
        ],
      },
      err,
    );
    expect(evalCondition(c, ctx)).toBe(true);
    expect(evalCondition(c, { ...ctx, plan: 'trial' })).toBe(false);
    expect(evalCondition(null, {})).toBe(true);
  });

  it('refuses bad conditions', () => {
    expect(() => parseCondition({ fact: 'nope', op: 'eq' }, err)).toThrow(
      'Unknown fact',
    );
    expect(() => parseCondition({ fact: 'plan', op: 'like' }, err)).toThrow(
      'Unknown operator',
    );
    expect(() =>
      parseCondition({ fact: 'plan', op: 'matches', value: '(' }, err),
    ).toThrow('pattern');
    let deep: unknown = { fact: 'plan', op: 'exists' };
    for (let i = 0; i < 10; i++) deep = { not: deep };
    expect(() => parseCondition(deep, err)).toThrow('too deep');
  });

  it('fills templates and keeps the type of a whole-value template', () => {
    const ctx = {
      answer: 42,
      answers: { cats: ['a', 'b'] },
      org: { name: 'Shree Stones' },
    };
    expect(
      renderTemplate(
        {
          n: '{{answer}}',
          s: 'Hi {{org.name}} ({{answers.cats}})',
          list: ['{{answers.cats}}'],
          miss: '{{answers.none}}',
        },
        ctx,
      ),
    ).toEqual({
      n: 42,
      s: 'Hi Shree Stones (a, b)',
      list: [['a', 'b']],
      miss: '',
    });
  });

  it('validates answers by type and rules', () => {
    expect(
      validateAnswer(
        q({ type: 'number', validation: { min: 1, max: 10 } }),
        '1,000',
      ),
    ).toEqual({ ok: false, error: 'The number is too big' });
    expect(validateAnswer(q({ type: 'number' }), '5')).toEqual({
      ok: true,
      value: 5,
    });
    expect(validateAnswer(q({ type: 'yes_no' }), 'Haan')).toEqual({
      ok: true,
      value: true,
    });
    expect(
      validateAnswer(
        q({ type: 'choice', options: ['Products', 'Services'] }),
        'services',
      ),
    ).toEqual({ ok: true, value: 'Services' });
    expect(validateAnswer(q({ type: 'choice', options: ['A'] }), 'B').ok).toBe(
      false,
    );
    expect(
      validateAnswer(
        q({
          type: 'multi_choice',
          options: ['A', 'B', 'C'],
          validation: { max: 2 },
        }),
        'a, b, c',
      ),
    ).toEqual({ ok: false, error: 'Pick fewer options' });
    expect(validateAnswer(q({ type: 'email' }), 'Me@Shop.IN')).toEqual({
      ok: true,
      value: 'me@shop.in',
    });
    expect(validateAnswer(q({ type: 'phone' }), '+91 98290 12345')).toEqual({
      ok: true,
      value: '+919829012345',
    });
    expect(validateAnswer(q({ type: 'url' }), 'shop.in')).toEqual({
      ok: true,
      value: 'https://shop.in/',
    });
    expect(validateAnswer(q({ type: 'timezone' }), 'Asia/Kolkata').ok).toBe(
      true,
    );
    expect(validateAnswer(q({ type: 'date' }), '17-11-2026').ok).toBe(false);
    expect(
      validateAnswer(q({ validation: { pattern: '^[A-Z]{2}$' } }), 'RJ'),
    ).toEqual({ ok: true, value: 'RJ' });
    expect(validateAnswer(q({ required: true }), ' ')).toEqual({
      ok: false,
      error: 'This answer is required',
    });
    expect(validateAnswer(q({}), '')).toEqual({ ok: true, value: null });
  });

  it('reads check results by path', () => {
    const r = { items: [{ id: 'a' }], total: 3, status: 'CONNECTED' };
    expect(atPath(r, 'items.0.id')).toBe('a');
    expect(checkPasses(r, 'items.length', 'gt', 0)).toBe(true);
    expect(checkPasses(r, 'items', 'nonEmpty', undefined)).toBe(true);
    expect(checkPasses(r, 'status', 'eq', 'connected')).toBe(true);
    expect(checkPasses(r, 'missing.x', 'exists', undefined)).toBe(false);
  });

  it('picks sticky A/B arms by weight', () => {
    const arms = [
      { key: 'A', weight: 90 },
      { key: 'B', weight: 10 },
    ];
    expect(pickArm('x1', 'org-1', arms)).toEqual(pickArm('x1', 'org-1', arms));
    let b = 0;
    for (let i = 0; i < 1000; i++)
      if (pickArm('x1', `org-${i}`, arms)!.key === 'B') b++;
    expect(b).toBeGreaterThan(50);
    expect(b).toBeLessThan(160);
    expect(pickArm('x1', 'o', [{ key: 'A', weight: 0 }])).toBeNull();
  });

  it('builds the step funnel with drop-off', () => {
    const order = [
      { id: 'a', title: 'A' },
      { id: 'b', title: 'B' },
      { id: 'c', title: 'C' },
    ];
    const t = '2026-11-17T10:00:00Z';
    const res = funnel(order, [
      {
        key: '1',
        startedAt: t,
        completedAt: '2026-11-17T12:00:00Z',
        steps: { a: { doneAt: t }, b: { doneAt: t }, c: { doneAt: t } },
      },
      { key: '2', startedAt: t, steps: { a: { doneAt: t }, b: { seenAt: t } } },
      { key: '3', startedAt: t, steps: { a: { seenAt: t } } },
      {
        key: '4',
        startedAt: t,
        steps: { a: { skippedAt: t }, c: { seenAt: t } },
      },
    ]);
    expect(res).toMatchObject({
      started: 4,
      completed: 1,
      completionRate: 25,
      medianHoursToComplete: 2,
    });
    expect(
      res.steps.map((s) => [s.id, s.reached, s.done, s.skipped, s.dropped]),
    ).toEqual([
      ['a', 4, 2, 1, 1],
      ['b', 3, 1, 0, 1],
      ['c', 2, 1, 0, 1],
    ]);
  });
});
