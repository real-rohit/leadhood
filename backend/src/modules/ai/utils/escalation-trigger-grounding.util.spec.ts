import {
  buildEscalationTriggers,
  groundEscalationDecision,
} from './escalation-trigger-grounding.util.js';

// The real Stone Expert escalation_rules rows (2 inactive price/visit rules are filtered upstream by is_active).
const orgRules = [
  { rule: 'A request to talk to a human or agent', priority: 'high' },
  { rule: 'A demand for a manager or supervisor', priority: 'high' },
  { rule: 'A severe complaint, abusive language, or extreme anger (Angry Customer)', priority: 'urgent' },
  { rule: 'Repeated frustration after the AI has already tried to help', priority: 'medium' },
];

describe('buildEscalationTriggers (§10ag)', () => {
  it('drops custom rules that just repeat a base trigger (the prompt listed them twice)', () => {
    expect(buildEscalationTriggers(orgRules).map((t) => t.id)).toEqual(['T1', 'T2', 'T3', 'T4']);
  });

  it('appends genuinely new custom rules with their priority', () => {
    const t = buildEscalationTriggers([...orgRules, { rule: 'Customer mentions a legal notice', priority: 'urgent' }]);
    expect(t[4]).toEqual({ id: 'T5', text: 'Customer mentions a legal notice (Priority: urgent)' });
  });

  it('still omits price-ask escalation rules', () => {
    const t = buildEscalationTriggers([
      { rule: 'Customer asks for product prices, rates, quotations, rate lists, or "kitna rate hai / price batao" (price inquiry). Escalate so a human can share pricing.', priority: 'high' },
    ]);
    expect(t.map((x) => x.text).join(' ')).not.toMatch(/price inquiry/);
  });

  it('keeps the old defaults when the org has no rules', () => {
    const t = buildEscalationTriggers([]);
    expect(t.map((x) => x.text)).toEqual(expect.arrayContaining(['A refund request']));
  });
});

describe('groundEscalationDecision (§10ag)', () => {
  const triggers = buildEscalationTriggers(orgRules);

  it('discards the real 3.1-flash-lite Namibia escalation (no listed trigger)', () => {
    const analysis = {
      intent: 'QUALIFICATION_ANSWER',
      requiresEscalation: true,
      escalationTrigger: 'NONE',
      escalationReason:
        'The customer is proposing a B2B contract-based service for a marble quarry in Namibia, which is a complex business inquiry outside the scope of standard retail sales and requires human review.',
    };
    const { result, discardedReason } = groundEscalationDecision(analysis, triggers);
    expect(result.requiresEscalation).toBe(false);
    expect(result.escalationReason).toBe('');
    expect(discardedReason).toMatch(/Namibia/);
  });

  it('discards an escalation with a missing or unknown trigger id', () => {
    expect(groundEscalationDecision({ requiresEscalation: true, escalationReason: 'x' }, triggers).result.requiresEscalation).toBe(false);
    expect(groundEscalationDecision({ requiresEscalation: true, escalationReason: 'x', escalationTrigger: 'T9' }, triggers).result.requiresEscalation).toBe(false);
  });

  it('keeps an escalation that names a listed trigger', () => {
    const a = { intent: 'FAQ', requiresEscalation: true, escalationReason: 'wants a person', escalationTrigger: 't1' };
    expect(groundEscalationDecision(a, triggers)).toEqual({ result: a, discardedReason: null });
  });

  it('never discards HUMAN_REQUEST / ANGRY_CUSTOMER even if the id was left out', () => {
    for (const intent of ['HUMAN_REQUEST', 'ANGRY_CUSTOMER']) {
      const a = { intent, requiresEscalation: true, escalationReason: 'r', escalationTrigger: 'NONE' };
      expect(groundEscalationDecision(a, triggers).result.requiresEscalation).toBe(true);
    }
  });

  it('passes non-escalations through untouched', () => {
    const a = { requiresEscalation: false, escalationReason: '' };
    expect(groundEscalationDecision(a, triggers)).toEqual({ result: a, discardedReason: null });
  });
});
