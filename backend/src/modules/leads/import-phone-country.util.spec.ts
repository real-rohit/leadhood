import {
  importRowCountry,
  isIndiaCountryName,
  shouldPrependDefaultCountryCode,
} from './import-phone-country.util.js';

describe('importRowCountry', () => {
  it('reads Country from extra columns or facts', () => {
    expect(importRowCountry({ extraFields: { Country: 'Singapore' } })).toBe('Singapore');
    expect(importRowCountry({ facts: { country: 'Lebanon' } })).toBe('Lebanon');
    expect(importRowCountry({ extraFields: { City: 'Jaipur' } })).toBeNull();
  });
});

describe('isIndiaCountryName', () => {
  it('recognises India names', () => {
    expect(isIndiaCountryName('India')).toBe(true);
    expect(isIndiaCountryName('भारत')).toBe(true);
    expect(isIndiaCountryName('Singapore')).toBe(false);
  });
});

describe('shouldPrependDefaultCountryCode', () => {
  const base = { defaultCode: '91', rowCountry: null as string | null };
  it('adds 91 to a plain Indian 10-digit mobile', () => {
    expect(shouldPrependDefaultCountryCode({ ...base, rawPhone: '8008247347', digits: '8008247347' })).toBe(true);
  });
  it('never adds 91 when the row country is not India (Singapore / Lebanon)', () => {
    expect(shouldPrependDefaultCountryCode({ ...base, rowCountry: 'Singapore', rawPhone: '6596166111', digits: '6596166111' })).toBe(false);
    expect(shouldPrependDefaultCountryCode({ ...base, rowCountry: 'Lebanon', rawPhone: '9613254080', digits: '9613254080' })).toBe(false);
  });
  it('never adds a code to a number written with + or 00', () => {
    expect(shouldPrependDefaultCountryCode({ ...base, rawPhone: '+65 9616 6111', digits: '6596166111' })).toBe(false);
    expect(shouldPrependDefaultCountryCode({ ...base, rawPhone: '0065 9616 6111', digits: '00659616611' })).toBe(false);
  });
  it('keeps numbers that already carry 91', () => {
    expect(shouldPrependDefaultCountryCode({ ...base, rawPhone: '918008247347', digits: '918008247347' })).toBe(false);
  });
});
