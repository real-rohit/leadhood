import {
  isRealPhoneNumber,
  isSegmentAllowedForPhone,
  normalizePhoneForCountryCode,
  matchesPhoneRule,
  resolvePhoneBasedSegment,
} from './resolve-phone-based-segment.util.js';

describe('normalizePhoneForCountryCode', () => {
  it('strips +, spaces, hyphens and parentheses', () => {
    expect(normalizePhoneForCountryCode('+91 98765 43210')).toBe('919876543210');
    expect(normalizePhoneForCountryCode('(91) 98765-43210')).toBe('919876543210');
    expect(normalizePhoneForCountryCode('919876543210')).toBe('919876543210');
  });
});

describe('matchesPhoneRule', () => {
  it('returns false for a missing phone number regardless of rule type', () => {
    expect(matchesPhoneRule(null, { type: 'not_country_code', countryCodes: ['91'] })).toBe(false);
    expect(matchesPhoneRule(undefined, { type: 'country_code_in', countryCodes: ['91'] })).toBe(false);
    expect(matchesPhoneRule('', { type: 'not_country_code', countryCodes: ['91'] })).toBe(false);
  });

  it('not_country_code matches any number NOT starting with the listed codes', () => {
    const rule = { type: 'not_country_code' as const, countryCodes: ['91'] };
    expect(matchesPhoneRule('+91 98765 43210', rule)).toBe(false); // is +91 -> does NOT match "not 91"
    expect(matchesPhoneRule('+971 50 123 4567', rule)).toBe(true); // UAE -> matches "not 91"
    expect(matchesPhoneRule('+48 501 234 567', rule)).toBe(true); // Poland -> matches "not 91"
  });

  it('country_code_in matches only numbers starting with a listed code', () => {
    const rule = {
      type: 'country_code_in' as const,
      countryCodes: ['7', '994', '998', '374', '995', '375', '996', '992', '373', '48'],
    };
    expect(matchesPhoneRule('+7 900 123 45 67', rule)).toBe(true); // Russia/Kazakhstan
    expect(matchesPhoneRule('+994 50 123 45 67', rule)).toBe(true); // Azerbaijan
    expect(matchesPhoneRule('+48 501 234 567', rule)).toBe(true); // Poland
    expect(matchesPhoneRule('+91 98765 43210', rule)).toBe(false); // India, not in list
    expect(matchesPhoneRule('+971 50 123 4567', rule)).toBe(false); // UAE, not in list
  });

  it('does not let a short code falsely prefix-match a longer, different code', () => {
    // A '9'-only rule should not accidentally swallow '994' or '91' — this rule only lists '994'.
    const rule = { type: 'country_code_in' as const, countryCodes: ['994'] };
    expect(matchesPhoneRule('+91 98765 43210', rule)).toBe(false);
    expect(matchesPhoneRule('+994 50 123 45 67', rule)).toBe(true);
  });
});

describe('resolvePhoneBasedSegment', () => {
  const internationalBuyer = {
    slug: 'international_buyer',
    phoneRule: { type: 'not_country_code' as const, countryCodes: ['91'] },
  };
  const cisPoland = {
    slug: 'cis_poland_buyer',
    phoneRule: {
      type: 'country_code_in' as const,
      countryCodes: ['7', '994', '998', '374', '995', '375', '996', '992', '373', '48'],
    },
  };
  const homeBuyer = { slug: 'home_buyer' }; // no phoneRule at all

  it('returns null when no segment has a phoneRule configured', () => {
    expect(resolvePhoneBasedSegment('+91 98765 43210', [homeBuyer])).toBeNull();
  });

  it('returns null when the phone matches no configured rule (e.g. a +91 number, only international configured)', () => {
    expect(resolvePhoneBasedSegment('+91 98765 43210', [internationalBuyer, homeBuyer])).toBeNull();
  });

  it('resolves a single matching broad rule', () => {
    expect(resolvePhoneBasedSegment('+971 50 123 4567', [internationalBuyer, homeBuyer])).toBe(
      'international_buyer',
    );
  });

  it('prefers the specific country_code_in match over the broad not_country_code match for the same number', () => {
    // A Poland number matches BOTH "not 91" (international_buyer) and "in CIS/Poland list" (cis_poland)
    // — expected overlap, not ambiguity. The specific rule should win.
    const result = resolvePhoneBasedSegment('+48 501 234 567', [internationalBuyer, cisPoland]);
    expect(result).toBe('cis_poland_buyer');
  });

  it('still resolves the broad rule for a number that only matches it, not the specific one', () => {
    // UAE matches "not 91" but is not in the CIS/Poland list.
    const result = resolvePhoneBasedSegment('+971 50 123 4567', [internationalBuyer, cisPoland]);
    expect(result).toBe('international_buyer');
  });

  it('returns null (defers to the LLM) when two equally specific rules both match', () => {
    const otherSpecific = {
      slug: 'other_specific',
      phoneRule: { type: 'country_code_in' as const, countryCodes: ['48'] },
    };
    const result = resolvePhoneBasedSegment('+48 501 234 567', [cisPoland, otherSpecific]);
    expect(result).toBeNull();
  });
});

describe('phone guard — a +91 number is never International Buyer', () => {
  const intl = { type: 'not_country_code' as const, countryCodes: ['91'] };

  it('Messenger PSID / Instagram IGSID are not phone numbers', () => {
    expect(isRealPhoneNumber('24835566190012345')).toBe(false);
    expect(isRealPhoneNumber('918008247347')).toBe(true);
    expect(matchesPhoneRule('24835566190012345', intl)).toBe(false);
  });

  it('blocks International Buyer for +91 and bare 10-digit Indian mobiles', () => {
    expect(isSegmentAllowedForPhone('918008247347', intl)).toBe(false);
    expect(isSegmentAllowedForPhone('+91 80082 47347', intl)).toBe(false);
    expect(isSegmentAllowedForPhone('8008247347', intl)).toBe(false);
    expect(matchesPhoneRule('8008247347', intl)).toBe(false);
  });

  it('allows International Buyer for foreign numbers and unknown ids', () => {
    expect(isSegmentAllowedForPhone('971501234567', intl)).toBe(true);
    expect(isSegmentAllowedForPhone('24835566190012345', intl)).toBe(true);
    expect(isSegmentAllowedForPhone(null, intl)).toBe(true);
    // stored with "+" because it is 10 digits — Singapore, not an Indian mobile
    expect(isSegmentAllowedForPhone('+6596166111', intl)).toBe(true);
    expect(matchesPhoneRule('+9613254080', intl)).toBe(true);
  });

  it('segments without a phone rule are always allowed', () => {
    expect(isSegmentAllowedForPhone('918008247347', null)).toBe(true);
    expect(isSegmentAllowedForPhone('918008247347', undefined)).toBe(true);
  });
});
