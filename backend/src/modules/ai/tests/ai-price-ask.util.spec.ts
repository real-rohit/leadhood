import {
  isPriceAskOnlyEscalation,
  isPriceAskEscalationRuleText,
  shouldMarkCustomerAskedForPricing,
  isPriceAskText,
} from '../utils/ai-price-ask.util.js';

describe('ai-price-ask.util', () => {
  it('detects price ask only escalations', () => {
    expect(
      isPriceAskOnlyEscalation({
        intent: 'PRICE_OBJECTION',
        reason: 'Customer is asking for pricing information',
        message: 'Rate for 16mm',
      }),
    ).toBe(true);
    expect(
      isPriceAskOnlyEscalation({
        intent: 'ANGRY_CUSTOMER',
        reason: 'Customer angry about price',
        message: 'This price is terrible I want manager',
      }),
    ).toBe(false);
    expect(
      isPriceAskOnlyEscalation({
        intent: 'HUMAN_REQUEST',
        reason: 'Customer asked to speak to a human about price',
        message: 'I want to talk to a human',
      }),
    ).toBe(false);
  });

  it('marks sticky pricing ask signal', () => {
    expect(
      shouldMarkCustomerAskedForPricing({
        intent: 'GENERAL_INQUIRY',
        message: 'Rate for 16mm+',
      }),
    ).toBe(true);
    expect(
      shouldMarkCustomerAskedForPricing({
        intent: 'GREETING',
        message: 'Hi',
      }),
    ).toBe(false);
  });

  it('filters price-ask escalation rules', () => {
    expect(
      isPriceAskEscalationRuleText(
        'Escalate when customer asks for price or rate',
      ),
    ).toBe(true);
    expect(
      isPriceAskText('kitna daam hai'),
    ).toBe(true);
    expect(
      isPriceAskEscalationRuleText('Escalate if customer asks for a manager'),
    ).toBe(false);
  });
});
