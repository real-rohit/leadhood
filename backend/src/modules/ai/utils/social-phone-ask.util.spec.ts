import { replyAsksForPhone, withSocialPhoneAsk } from './social-phone-ask.util.js';

describe('withSocialPhoneAsk', () => {
  const base = { reply: 'Hello! What kind of stone are you looking for today?', previousOutbound: [] as string[] };

  it('appends a WhatsApp-number ask when the phone is missing and the reply does not ask', () => {
    const out = withSocialPhoneAsk({ ...base, phoneMissing: true, language: 'english' });
    expect(out).toContain('What kind of stone');
    expect(out).toMatch(/WhatsApp number/);
  });

  it('uses the reply language', () => {
    expect(withSocialPhoneAsk({ ...base, phoneMissing: true, language: 'hinglish' })).toContain('Apna WhatsApp number');
    expect(withSocialPhoneAsk({ ...base, phoneMissing: true, language: 'hindi' })).toContain('WhatsApp नंबर');
  });

  it('leaves the reply alone when the phone is known or the reply already asks', () => {
    expect(withSocialPhoneAsk({ ...base, phoneMissing: false })).toBe(base.reply);
    const asking = 'Sure! Apna WhatsApp number bhej dijiye.';
    expect(withSocialPhoneAsk({ reply: asking, phoneMissing: true, previousOutbound: [] })).toBe(asking);
  });

  it('asks at most twice per chat', () => {
    const out = withSocialPhoneAsk({
      ...base,
      phoneMissing: true,
      previousOutbound: ['Please share your WhatsApp number', '{"message":"Apna number share kijiye"}'],
    });
    expect(out).toBe(base.reply);
  });

  it('recognises phone asks in Hindi and English', () => {
    expect(replyAsksForPhone('अपना मोबाइल नंबर भेजें')).toBe(true);
    expect(replyAsksForPhone('What size do you need?')).toBe(false);
  });
});
