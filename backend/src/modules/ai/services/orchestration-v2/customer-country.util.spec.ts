import {
  customerCountryPromptLine,
  gateRulesForCountry,
  resolveCustomerCountry,
  ruleAppliesToCountry,
} from './customer-country.util.js';
import { phoneCallingCode } from '../../../leads/utils/phone-country.util.js';

// Rules as the owner would set them (audience is the only thing gating reads).
const INTERNATIONAL_RULE = {
  ruleName: 'International Customers English + USD',
  audience: 'international' as const,
  content: 'Quote all prices in USD per SQUARE METRE, FOB only.',
};
const LANGUAGE_MIRROR = {
  ruleName: 'Language Mirror',
  audience: 'all' as const,
  content:
    'Reply in the same language the customer is writing in.\n\nINTERNATIONAL BUYERS: the first reply is in English.',
};
const DOMESTIC_RULE = {
  ruleName: 'Delivered Rate - Ghar Tak',
  audience: 'domestic' as const,
  content: '₹/sqft + transport.',
};
// Name says International, but the owner left it for everyone: it is NOT gated.
const NAMED_ONLY = {
  ruleName: 'Prevent Indian Numbers as International Export',
  audience: 'all' as const,
  content: '+91 is never international.',
};
const LEGACY = {
  ruleName: 'Overseas Buyer Videos',
  content: 'For International Buyer customer type ONLY.',
};
type TestRule = {
  ruleName: string;
  content: string;
  audience?: 'all' | 'domestic' | 'international';
};
const RULES: TestRule[] = [
  INTERNATIONAL_RULE,
  LANGUAGE_MIRROR,
  DOMESTIC_RULE,
  NAMED_ONLY,
  LEGACY,
];

describe('phoneCallingCode (TS twin of phoneCallingCodeSql)', () => {
  it.each([
    ['918118861668', '91'],
    ['+91 98290 12345', '91'],
    ['8118861668', '91'],
    ['08118861668', '91'],
    ['971501234567', '971'],
    ['+1 (415) 555-0100', '1'],
    ['0044 20 7946 0958', '44'],
    ['', null],
    [null, null],
  ])('%s → %s', (phone, code) => {
    expect(phoneCallingCode(phone)).toBe(code);
  });
});

describe('resolveCustomerCountry', () => {
  it('spec #1: 918118861668 is India, domestic, from the phone', () => {
    expect(resolveCustomerCountry({ phone: '918118861668' })).toEqual({
      callingCode: '91',
      countryName: 'India',
      isInternational: false,
      source: 'phone_parse',
    });
  });

  it('spec #2: "+91 98290 12345" with spaces and plus is India', () => {
    const c = resolveCustomerCountry({ phone: '+91 98290 12345' });
    expect(c.callingCode).toBe('91');
    expect(c.isInternational).toBe(false);
  });

  it('spec #3: 971501234567 is UAE, international', () => {
    expect(resolveCustomerCountry({ phone: '971501234567' })).toEqual({
      callingCode: '971',
      countryName: 'UAE',
      isInternational: true,
      source: 'phone_parse',
    });
  });

  it('a country the customer stated beats the phone number', () => {
    expect(
      resolveCustomerCountry({
        phone: '919829012345',
        statedCountry: 'Dubai, UAE',
      }),
    ).toMatchObject({
      countryName: 'Dubai, UAE',
      isInternational: true,
      source: 'customer_stated',
    });
    expect(
      resolveCustomerCountry({ phone: '971501234567', statedCountry: 'India' }),
    ).toMatchObject({
      callingCode: '91',
      countryName: 'India',
      isInternational: false,
      source: 'customer_stated',
    });
  });

  it("home is the org's defaultCountryCode, not always 91", () => {
    expect(
      resolveCustomerCountry({ phone: '971501234567', homeCallingCode: '971' }),
    ).toMatchObject({
      countryName: 'UAE',
      isInternational: false,
    });
    expect(
      resolveCustomerCountry({ phone: '918118861668', homeCallingCode: '971' })
        .isInternational,
    ).toBe(true);
    // Unset / junk → 91 (normalizeDefaultCountryCode).
    expect(
      resolveCustomerCountry({ phone: '918118861668', homeCallingCode: null })
        .isInternational,
    ).toBe(false);
  });

  it("a stated country is home when it names the home code's country label", () => {
    expect(
      resolveCustomerCountry({
        phone: '971501234567',
        statedCountry: 'Jaipur, India',
        homeCallingCode: '91',
      }),
    ).toMatchObject({ isInternational: false, countryName: 'India' });
    expect(
      resolveCustomerCountry({
        phone: '918118861668',
        statedCountry: 'UAE',
        homeCallingCode: '971',
      }),
    ).toMatchObject({ isInternational: false, countryName: 'UAE' });
    expect(
      resolveCustomerCountry({
        phone: '918118861668',
        statedCountry: 'India',
        homeCallingCode: '971',
      }),
    ).toMatchObject({ isInternational: true, countryName: 'India' });
  });

  it('no phone (Instagram) → unknown, not international', () => {
    expect(
      resolveCustomerCountry({
        phone:
          'Not provided yet (Instagram/Messenger chat — ask for their WhatsApp number)',
      }),
    ).toMatchObject({ isInternational: null, source: 'unknown' });
  });
});

describe('customerCountryPromptLine', () => {
  it('says India, system verified, do not re-derive', () => {
    expect(
      customerCountryPromptLine(
        resolveCustomerCountry({ phone: '918118861668' }),
      ),
    ).toBe(
      'Customer country: India (system verified, domestic customer — do not re-derive from phone number)',
    );
  });

  it('marks an international buyer', () => {
    expect(
      customerCountryPromptLine(
        resolveCustomerCountry({ phone: '971501234567' }),
      ),
    ).toContain('UAE (system verified, international buyer');
  });

  it('is empty when the country is unknown', () => {
    expect(
      customerCountryPromptLine(resolveCustomerCountry({ phone: null })),
    ).toBe('');
  });
});

describe('gateRulesForCountry (audience field only)', () => {
  const names = (rules: { ruleName: string }[]) => rules.map((r) => r.ruleName);

  it('spec #1/#2: an Indian lead never gets an international-only rule', () => {
    const gated = gateRulesForCountry(
      RULES,
      resolveCustomerCountry({ phone: '918118861668', homeCallingCode: '91' }),
    );
    expect(names(gated)).toEqual([
      'Language Mirror',
      'Delivered Rate - Ghar Tak',
      'Prevent Indian Numbers as International Export',
      'Overseas Buyer Videos',
    ]);
    // Rule text is never cut, whatever it says.
    expect(gated.find((r) => r.ruleName === 'Language Mirror')!.content).toBe(
      LANGUAGE_MIRROR.content,
    );
  });

  it('spec #3: a UAE lead gets international + all rules, not domestic-only ones', () => {
    const gated = gateRulesForCountry(
      RULES,
      resolveCustomerCountry({ phone: '971501234567', homeCallingCode: '91' }),
    );
    expect(names(gated)).toEqual([
      'International Customers English + USD',
      'Language Mirror',
      'Prevent Indian Numbers as International Export',
      'Overseas Buyer Videos',
    ]);
  });

  it('a rule without an audience (old row) is for everyone; names and tags are never read', () => {
    expect(
      ruleAppliesToCountry(
        undefined,
        resolveCustomerCountry({ phone: '918118861668' }),
      ),
    ).toBe(true);
    expect(
      ruleAppliesToCountry(
        'all',
        resolveCustomerCountry({ phone: '971501234567' }),
      ),
    ).toBe(true);
  });

  it('unknown country gates nothing', () => {
    expect(
      gateRulesForCountry(RULES, resolveCustomerCountry({ phone: '' })),
    ).toEqual(RULES);
  });
});
