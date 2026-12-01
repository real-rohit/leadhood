import {
  buildOfferingEmbedText,
  findVendorPhoneInText,
  lexicallyGrounded,
  normalizeOfferingName,
  normalizeRateUnit,
  parseOfferedRate,
  phoneDigitRunsIn,
  phoneKey,
  splitOfferingNames,
} from './vendor-offering-name.util.js';

describe('normalizeOfferingName', () => {
  it('builds a stable key', () => {
    expect(normalizeOfferingName('  Katni Beige  marble slabs ')).toEqual({
      rawName: 'Katni Beige marble slabs',
      normalizedKey: 'katni beige marble slabs',
    });
    expect(normalizeOfferingName('Industrial Bearings (6205-2RS)')?.normalizedKey).toBe('industrial bearings 6205 2rs');
  });
  it('rejects empty names', () => {
    expect(normalizeOfferingName('')).toBeNull();
    expect(normalizeOfferingName(null)).toBeNull();
  });
});

describe('splitOfferingNames', () => {
  it('splits comma / aur / and lists and de-duplicates', () => {
    expect(splitOfferingNames('Dholpur Sandstone, Gwalior Mint Stone and Pink Sandstone, dholpur sandstone')).toEqual([
      'Dholpur Sandstone',
      'Gwalior Mint Stone',
      'Pink Sandstone',
    ]);
    expect(splitOfferingNames('cement aur steel')).toEqual(['cement', 'steel']);
  });
  it('keeps a single name whole and caps the list', () => {
    expect(splitOfferingNames('Kashmir White 3cm')).toEqual(['Kashmir White 3cm']);
    expect(splitOfferingNames('a1, a2, a3, a4', 2)).toEqual(['a1', 'a2']);
  });
});

describe('parseOfferedRate / normalizeRateUnit', () => {
  it('reads rates with units across industries', () => {
    expect(parseOfferedRate('₹110 per sqft')).toEqual({ rate: 110, rateUnit: 'sqft', currency: 'INR' });
    expect(parseOfferedRate('Rs 2,500/ton')).toEqual({ rate: 2500, rateUnit: 'ton', currency: 'INR' });
    expect(parseOfferedRate('$18 per kg')).toEqual({ rate: 18, rateUnit: 'kg', currency: 'USD' });
    expect(parseOfferedRate('€4.5 / box')).toEqual({ rate: 4.5, rateUnit: 'box', currency: 'EUR' });
  });
  it('accepts a bare number, tolerates no unit and keeps unknown units as typed', () => {
    expect(parseOfferedRate(95)).toEqual({ rate: 95, rateUnit: null, currency: null });
    expect(parseOfferedRate('')).toEqual({ rate: null, rateUnit: null, currency: null });
    expect(normalizeRateUnit('quintal')).toBe('quintal');
    expect(normalizeRateUnit('Pcs')).toBe('piece');
  });
});

describe('buildOfferingEmbedText', () => {
  it('joins the known fields and skips blanks', () => {
    expect(buildOfferingEmbedText({ rawName: 'Katni Beige', categoryLabel: 'Indian Marble', thickness: '18mm', notes: null })).toBe(
      'Katni Beige | Indian Marble | 18mm',
    );
  });
});

describe('lexicallyGrounded (catalog-link check)', () => {
  const vocab = {
    categoryWords: new Set(['marble', 'granite', 'italian', 'indian', 'alaska']),
    genericWords: new Set(['white', 'black', 'gold', 'beige', 'brown', 'pink', 'premium']),
  };
  it('accepts a shared product word, including plural / small drift', () => {
    expect(lexicallyGrounded('Katni Beige slabs 18mm', 'Katni Beige (Indian Marble - Block 12)', vocab)).toBe(true);
    expect(lexicallyGrounded('Patagonia granite', 'Patagonia (Alaska Granite)', vocab)).toBe(true);
    expect(lexicallyGrounded('Capichino White', 'Cappuccino White', vocab)).toBe(false); // real spelling gap — not claimed
    expect(lexicallyGrounded('Monalisa whites', 'Monalisa White (Italian Marble)', vocab)).toBe(true);
  });
  it('rejects trigram / description coincidences', () => {
    expect(lexicallyGrounded('Tent', 'Ten Brown (Granite Marble)', vocab)).toBe(false);
    expect(lexicallyGrounded('sofas', 'Sofita Beige (Italian Marble)', vocab)).toBe(false);
    expect(lexicallyGrounded('kitchen', 'Ten Brown', vocab)).toBe(false);
    expect(lexicallyGrounded('Magnum gold Patagonia', 'Armani Gold (Alaska granite)', vocab)).toBe(false);
    expect(lexicallyGrounded('3D design services', 'Fandi Blue', vocab)).toBe(false);
    expect(lexicallyGrounded('stone', 'Spanish Grey', vocab)).toBe(false);
  });
});

describe('vendor phone guard', () => {
  const vendors = new Set([phoneKey('+91 77328 65515')!, phoneKey('9251954807')!]);
  it('finds a vendor number however it is written', () => {
    expect(findVendorPhoneInText('Call Harshit at 077328-65515 for sandstone', vendors)).toBe('077328-65515');
    expect(findVendorPhoneInText('Contact: +91-9251954807', vendors)).toBe('+91-9251954807');
  });
  it('ignores other numbers and prices', () => {
    expect(findVendorPhoneInText('Rate ₹1,10,000 for 500 sqft, call 9119114151', vendors)).toBeNull();
    expect(findVendorPhoneInText('no numbers here', vendors)).toBeNull();
    expect(findVendorPhoneInText('anything', new Set())).toBeNull();
  });
  it('extracts digit runs', () => {
    expect(phoneDigitRunsIn('Call 98765 43210 or +91 91191 14151')).toEqual(['9876543210', '9119114151']);
    expect(phoneKey('12345')).toBeNull();
  });
});
