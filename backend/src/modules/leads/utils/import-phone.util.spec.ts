import { existingInternationalImportKey, importPhoneKey } from './import-phone.util.js';

describe('international import phone identity', () => {
  it('keeps an Indian local suffix and a full Myanmar number as separate contacts', () => {
    expect(importPhoneKey('919512345678', true)).toBe('919512345678');
    expect(importPhoneKey('9512345678', true)).toBe('9512345678');
    expect(importPhoneKey('919512345678', false)).toBe('9512345678');
  });
  it('uses an existing conversation country code to resolve legacy lead numbers', () => {
    expect(existingInternationalImportKey('9512345678', '919512345678')).toBe('919512345678');
    expect(existingInternationalImportKey('9512345678', '9512345678')).toBe('9512345678');
    expect(existingInternationalImportKey('9512345678')).toBe('919512345678');
    expect(existingInternationalImportKey('+9512345678')).toBe('9512345678');
  });
});
