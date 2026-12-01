import { usableCustomerName } from '../../evolution/utils/whatsapp-template.util.js';
import { isPlaceholderLeadName, looksLikeContactNotName } from './lead-name.util.js';

describe('F4 names that are not names', () => {
  it('an email, a phone or a link is never a name', () => {
    for (const s of ['rabidhas2016@gmail.Com', '+91 98290 12345', 'Ph 9829012345', 'www.myshop.in', 'https://x.com/a', 'shop.com']) {
      expect(looksLikeContactNotName(s)).toBe(true);
      expect(usableCustomerName(s)).toBeNull();
      expect(isPlaceholderLeadName(s)).toBe(true);
    }
  });

  it('real names in English, Hindi and Hinglish stay', () => {
    for (const s of ['Rabi Das', 'राम कुमार', 'Sunita ji', 'Dr. A. Mehta', 'Ankit 2']) {
      expect(looksLikeContactNotName(s)).toBe(false);
    }
    expect(usableCustomerName('Rabi Das')).toBe('Rabi Das');
    expect(usableCustomerName('राम कुमार')).toBe('राम कुमार');
  });
});
