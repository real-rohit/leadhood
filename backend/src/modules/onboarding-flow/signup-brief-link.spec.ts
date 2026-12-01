import { DEFAULT_ONBOARDING_FLOW } from './onboarding-flow.default';
import { parseFlow, planSteps, renderFlowPrompt } from './onboarding-flow.util';
import {
  briefToFlowRun,
  briefValue,
  BRIEF_FLOW_MAP,
  flowQuestionId,
} from './signup-brief-link';

const brief = {
  companyName: 'Shree Marble',
  about: 'Italian marble and granite slabs',
  customers: 'Builders, architects',
  answers: [
    {
      key: 'city',
      question: 'Where do you sell?',
      answer: 'Jaipur and nearby',
    },
    { key: 'hours', question: 'Hours?', answer: '10 am to 7 pm, Sunday off' },
    {
      key: 'pricePolicy',
      question: 'Price?',
      answer: 'Share a range, final after site visit',
    },
  ],
};

describe('signup brief → onboarding flow run', () => {
  it('every mapping lands on a question of the built-in flow', () => {
    for (const m of BRIEF_FLOW_MAP)
      expect(flowQuestionId(DEFAULT_ONBOARDING_FLOW, m)).toBe(m.questionId);
  });

  it('fills the business and AI salesperson questions and marks both steps done', () => {
    const r = briefToFlowRun(DEFAULT_ONBOARDING_FLOW, brief);
    expect(r.answers).toEqual({
      business_company_name: 'Shree Marble',
      business_sells_city:
        'What they sell: Italian marble and granite slabs\nWhere they sell: Jaipur and nearby',
      business_customers: 'Builders, architects',
      ai_hours_promises:
        'Working hours: 10 am to 7 pm, Sunday off\nPrice policy: Share a range, final after site visit',
    });
    expect(r.doneSteps).toEqual(['business', 'ai_salesperson']);
  });

  it('never overwrites an answer already in the run', () => {
    const r = briefToFlowRun(DEFAULT_ONBOARDING_FLOW, brief, {
      business_customers: 'Export only',
    });
    expect(r.answers.business_customers).toBeUndefined();
    expect(r.doneSteps).toContain('business');
  });

  it('leaves a step open when a question it needs was skipped', () => {
    const r = briefToFlowRun(DEFAULT_ONBOARDING_FLOW, {
      ...brief,
      customers: '',
      answers: [],
    });
    expect(r.answers.business_customers).toBeUndefined();
    expect(r.doneSteps).toEqual([]);
  });

  it('matches a flow copied from an older built-in one (q1, q2 ids) by question text', () => {
    const old = parseFlow({
      intro: 'x',
      steps: [
        {
          id: 'business',
          title: 'Business',
          goal: 'g',
          questions: [
            { text: 'Is this your company name?' },
            { text: 'What do you sell, and in which city?' },
            { text: 'Who are your customers?' },
          ],
        },
      ],
    });
    const r = briefToFlowRun(old, brief);
    expect(Object.keys(r.answers).sort()).toEqual(['q1', 'q2', 'q3']);
    expect(r.doneSteps).toEqual(['business']);
  });

  it('does not mark a step whose required question the brief cannot answer', () => {
    const flow = parseFlow({
      intro: 'x',
      steps: [
        {
          id: 'business',
          title: 'Business',
          goal: 'g',
          questions: [
            { id: 'business_company_name', text: 'Is this your company name?' },
            {
              id: 'business_sells_city',
              text: 'What do you sell, and in which city?',
            },
            { id: 'business_customers', text: 'Who are your customers?' },
            { id: 'gst', text: 'GST number?', required: true },
          ],
        },
      ],
    });
    expect(briefToFlowRun(flow, brief).doneSteps).toEqual([]);
  });

  it('reads about / customers from the brief fields or the answers', () => {
    expect(
      briefValue(
        { answers: [{ key: 'about', question: 'q', answer: ' tiles ' }] },
        'about',
      ),
    ).toBe('tiles');
    expect(briefValue(brief, 'companyName')).toBe('Shree Marble');
    expect(briefValue(brief, 'payment')).toBe('');
  });

  it("Veda's prompt shows the covered steps as set up, with the answers, and starts at the next open step", () => {
    const r = briefToFlowRun(DEFAULT_ONBOARDING_FLOW, brief);
    const at = '2026-11-17T00:00:00.000Z';
    const run = Object.fromEntries(
      r.doneSteps.map((id) => [id, { doneAt: at }]),
    );
    const plan = planSteps(DEFAULT_ONBOARDING_FLOW, {
      industry: null,
      doneSteps: new Set<string>(),
      answers: r.answers,
      run,
    });
    expect(plan.find((p) => p.id === 'business')?.state).toBe('done');
    expect(plan.find((p) => p.id === 'ai_salesperson')?.state).toBe('done');
    expect(plan.find((p) => p.state === 'todo')?.id).toBe('whatsapp');
    const prompt = renderFlowPrompt(
      DEFAULT_ONBOARDING_FLOW,
      plan,
      '',
      r.answers,
    );
    expect(prompt).toMatch(
      /Business \[stepId business\] \([^)]*already set up/,
    );
    expect(prompt).toContain('Answered: Builders, architects');
  });
});
