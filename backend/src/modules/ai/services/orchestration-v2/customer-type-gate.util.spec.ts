import { gateRulesForCustomerType } from './customer-type-gate.util';

describe('gateRulesForCustomerType', () => {
  const rules = [
    { ruleName: 'all', customerTypes: [] },
    { ruleName: 'dealer only', customerTypes: ['dealer'] },
    { ruleName: 'legacy', customerTypes: null },
    { ruleName: 'two', customerTypes: ['Dealer', 'exporter'] },
  ];

  it('keeps unscoped rules and the matching scoped ones (case-insensitive)', () => {
    expect(gateRulesForCustomerType(rules, 'dealer').map((r) => r.ruleName)).toEqual(['all', 'dealer only', 'legacy', 'two']);
    expect(gateRulesForCustomerType(rules, 'home_buyer').map((r) => r.ruleName)).toEqual(['all', 'legacy']);
  });

  it('a null slug (untyped or provisional) never removes a rule', () => {
    expect(gateRulesForCustomerType(rules, null)).toHaveLength(4);
    expect(gateRulesForCustomerType(rules, '')).toHaveLength(4);
    expect(gateRulesForCustomerType(null, 'dealer')).toEqual([]);
  });
});
