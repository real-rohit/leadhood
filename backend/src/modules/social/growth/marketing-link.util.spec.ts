import {
  REF_ALPHABET,
  displayPhone,
  findRefCode,
  newRefCode,
  waDigits,
  whatsappRedirectUrl,
  withTrackedLink,
} from './marketing-link.util.js';

describe('marketing link utils', () => {
  it('makes 5-character codes without look-alike characters', () => {
    for (let i = 0; i < 200; i++) {
      const code = newRefCode();
      expect(code).toHaveLength(5);
      expect([...code].every((c) => REF_ALPHABET.includes(c))).toBe(true);
    }
    expect(REF_ALPHABET).not.toMatch(/[01OIL]/);
  });

  it('finds the ref however the customer typed it', () => {
    expect(findRefCode('Hi, I saw your post (ref P7K2Q)')).toBe('P7K2Q');
    expect(findRefCode('ref: p7k2q please send price')).toBe('P7K2Q');
    expect(findRefCode('REF-P7K2Q')).toBe('P7K2Q');
    expect(findRefCode('reference number 12345')).toBeNull();
    expect(findRefCode('ref P0K2Q')).toBeNull(); // 0 is never in a code
    expect(findRefCode('preferred P7K2Q')).toBeNull();
    expect(findRefCode(null)).toBeNull();
  });

  it('normalises WhatsApp numbers', () => {
    expect(waDigits('98765 43210')).toBe('919876543210');
    expect(waDigits('+91 98765-43210')).toBe('919876543210');
    expect(waDigits('+1 (415) 555-0100')).toBe('14155550100');
    expect(waDigits('12345')).toBeNull();
    expect(displayPhone('919876543210')).toBe('+91 98765 43210');
  });

  it('builds the WhatsApp redirect with the ref at the end of the message', () => {
    const url = whatsappRedirectUrl('919876543210', 'Hi Stone Expert', 'P7K2Q');
    expect(decodeURIComponent(url)).toBe(
      'https://wa.me/919876543210?text=Hi Stone Expert (ref P7K2Q)',
    );
  });

  it('adds a clickable link, or the number on Instagram, and never overflows a caption', () => {
    const link = {
      url: 'https://api.x/api/r/P7K2Q',
      code: 'P7K2Q',
      phoneDigits: '919876543210',
    };
    expect(withTrackedLink('Hello ', 'facebook', link)).toBe(
      'Hello\n\nChat with us on WhatsApp: https://api.x/api/r/P7K2Q',
    );
    expect(withTrackedLink('Hello', 'instagram', link)).toBe(
      'Hello\n\nWhatsApp us on +91 98765 43210 and mention ref P7K2Q',
    );
    const full = 'x'.repeat(2190);
    expect(withTrackedLink(full, 'instagram', link)).toBe(full);
  });
});
