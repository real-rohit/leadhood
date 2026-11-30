import {
  correctionConversation,
  shouldRunRuleJudge,
} from './rule-judge-policy.util.js';

describe('shouldRunRuleJudge', () => {
  const judge = (
    reply: string,
    customerMessage = 'Mujhe kitchen ke liye stone dekhna hai, kya options hain?',
  ) => shouldRunRuleJudge({ reply, customerMessage, isCollectMode: false });

  it('skips a short conversational reply', () => {
    expect(
      judge('Ji, flooring ke liye chahiye ya wall cladding ke liye?'),
    ).toBe(false);
    expect(
      judge('Namaste ji! Aapko kaunsa colour pasand hai — white ya beige?'),
    ).toBe(false);
  });

  it('runs on anything with a figure, link, price, delivery, stock or contact', () => {
    expect(judge('Rate 180 per sqft hai')).toBe(true);
    expect(judge('Iska price hum confirm karke batate hain')).toBe(true);
    expect(judge('Discount ke liye team se baat karni hogi')).toBe(true);
    expect(judge('Delivery Mumbai tak ho jayegi')).toBe(true);
    expect(judge('Ye stock mein available hai')).toBe(true);
    expect(judge('Showroom ki location bhej dete hain')).toBe(true);
    expect(judge('Dekhiye https://example.com/p/1')).toBe(true);
    expect(judge('इसकी कीमत टीम बताएगी')).toBe(true);
  });

  it('runs on a long reply', () => {
    expect(judge('Ji '.repeat(150))).toBe(true);
  });

  it('always runs in collect (vendor) mode', () => {
    expect(
      shouldRunRuleJudge({
        reply: 'Ji, aur photos bhej dijiye',
        customerMessage: 'ye lo',
        isCollectMode: true,
      }),
    ).toBe(true);
  });

  it('always runs when the customer only said ok / thanks or their bot replied (the judge keeps the AI silent)', () => {
    expect(judge('Aapka swagat hai ji', 'Ok thanks 👍')).toBe(true);
    expect(
      judge(
        'Ji zaroor',
        'Thank you for contacting Sharma Marbles! How can we help you?',
      ),
    ).toBe(true);
  });
});

describe('correctionConversation', () => {
  it('gives the rewrite the recent chat oldest first, our replies as plain text, no internal notes', () => {
    const text = correctionConversation([
      { senderType: 'customer', content: 'granite chahiye' },
      {
        senderType: 'user',
        content: JSON.stringify({
          message: 'Namaste ji! Kis area ke liye?',
          images: [],
        }),
      },
      {
        senderType: 'user',
        content: 'internal: rate mat batana',
        isInternal: true,
      },
      { senderType: 'system', content: 'Customer received template' },
      { senderType: 'customer', content: 'hello' },
    ]);
    expect(text).toBe(
      'Customer: hello\nYou: Namaste ji! Kis area ke liye?\nCustomer: granite chahiye',
    );
  });

  it('keeps only the last 12 turns', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({
      senderType: 'customer',
      content: `msg ${20 - i}`,
    }));
    const lines = correctionConversation(many).split('\n');
    expect(lines).toHaveLength(12);
    expect(lines[0]).toBe('Customer: msg 9');
    expect(lines[11]).toBe('Customer: msg 20');
  });
});
