import { checkPrivacy, cleanBlockedNames, findNames, hasPhoneNumber, privacyReasonLine } from './privacy-filter.util.js';

describe('trading privacy filter', () => {
  it('passes a normal trade message with rates and quantities', () => {
    const r = checkPrivacy({ text: 'Alaska White 18 mm, 2000 sqft. Rate ₹178 per sqft, stock ready, dispatch in 3 days.' });
    expect(r).toMatchObject({ ok: true, reasons: [] });
  });

  it('blocks 10-digit, +91, spaced and dashed phone numbers', () => {
    expect(hasPhoneNumber('call 9876543210')).toBe(true);
    expect(hasPhoneNumber('call +91 98765 43210')).toBe(true);
    expect(hasPhoneNumber('call 98765-43210')).toBe(true);
    expect(hasPhoneNumber('0091 9876543210')).toBe(true);
    expect(hasPhoneNumber('2000 sqft at 150, 15 freight')).toBe(false);
    expect(checkPrivacy({ text: 'my number 98765 43210' }).reasons).toEqual(['phone']);
  });

  it('blocks wa.me links, emails and GSTINs', () => {
    expect(checkPrivacy({ text: 'chat on wa.me/919876' }).reasons).toContain('whatsapp_link');
    expect(checkPrivacy({ text: 'mail sales@vendor.in' }).reasons).toEqual(['email']);
    expect(checkPrivacy({ text: 'GST 08ABCDE1234F1Z5' }).reasons).toEqual(['gstin']);
  });

  it("blocks the other party's name, company or city as a whole phrase only", () => {
    const names = cleanBlockedNames(['Ram', 'Shree Balaji Marbles', '  ', null, 'Kishangarh', 'ram']);
    expect(names).toEqual(['Ram', 'Shree Balaji Marbles', 'Kishangarh']);
    expect(findNames('Ramesh will call', names)).toEqual([]);
    expect(findNames('From shree balaji marbles, Kishangarh.', names)).toEqual(['Shree Balaji Marbles', 'Kishangarh']);
    const r = checkPrivacy({ text: 'Material is at Kishangarh godown', blockedNames: names });
    expect(r).toMatchObject({ ok: false, reasons: ['party_name'], matchedNames: ['Kishangarh'] });
  });

  it('drops photos flagged with a watermark or contact details, keeps the rest', () => {
    const r = checkPrivacy({
      text: 'Photos attached',
      media: [{ storageKey: 'a', flags: ['watermark'] }, { storageKey: 'b' }, { storageKey: 'c', flags: ['contact_in_photo'] }, { storageKey: 'd', flags: ['low_photo_match'] }],
    });
    expect(r.ok).toBe(true);
    expect(r.media.map((m) => m.storageKey)).toEqual(['b', 'd']);
    expect(r.droppedMedia).toBe(2);
  });

  it('writes a plain English reason line', () => {
    expect(privacyReasonLine(['phone', 'party_name'])).toBe("a phone number, the other party's name");
  });
});
