import { buildTurnDiagnostics } from './turn-diagnostics.util';

const base = {
  startedAt: 1000,
  now: 3500,
  alwaysOnRuleCount: 12,
  turnRules: ['Price ask'],
  fieldsToCollect: ['city', 'area'],
  llmRounds: 2,
  toolsCalled: ['search_products', 'update_lead_info'],
  validate: { outcome: 'passed' as const },
};

describe('buildTurnDiagnostics', () => {
  it('summarises a normal turn', () => {
    const d = buildTurnDiagnostics({
      ...base,
      analysis: {
        intent: 'PRICE_INQUIRY',
        intentConfidence: 92,
        detectedLanguage: 'hinglish',
        matchedObjectionPlaybook: 'NONE',
      },
      languageSource: 'llm',
      stage: 'Contacted',
      customerType: { label: 'Home Buyer', toneGuidance: 'Ask area.' },
      activeOffer: {
        offer: {
          title: 'Breccia',
          templateName: 'breccia',
          productIds: ['a', 'b'],
        },
      },
      searchMatchMode: 'exact',
      extractionAttempts: [
        { city: 'Jaipur', area: '' },
        { city: 'Jaipur', budget: null },
      ],
    });
    expect(d.durationMs).toBe(2500);
    expect(d.understand).toEqual({
      intent: 'PRICE_INQUIRY',
      intentConfidence: 92,
      language: 'hinglish',
      languageSource: 'llm',
      matchedObjectionPlaybook: null,
    });
    expect(d.context.customerType).toBe('Home Buyer');
    expect(d.context.customerTypeHasScript).toBe(true);
    expect(d.context.activeOffer).toEqual({
      title: 'Breccia',
      templateName: 'breccia',
      productCount: 2,
    });
    expect(d.reply.savedInfo).toEqual(['city']);
    expect(d.validate).toEqual({
      outcome: 'passed',
      reason: null,
      moneyFlagged: [],
      correctionRejected: null,
      ruleJudgeSkipped: false,
      guards: [],
    });
  });

  it('handles a lead with no type, no offer and a blocked reply', () => {
    const d = buildTurnDiagnostics({
      ...base,
      analysis: null,
      customerType: null,
      activeOffer: null,
      validate: {
        outcome: 'blocked',
        reason: 'Quoted ₹650',
        moneyFlagged: ['₹650'],
      },
    });
    expect(d.context.customerType).toBeNull();
    expect(d.context.customerTypeHasScript).toBe(false);
    expect(d.context.activeOffer).toBeNull();
    expect(d.validate.moneyFlagged).toEqual(['₹650']);
  });
});
