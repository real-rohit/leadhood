import {
  CONTACT_RULE_TAGS,
  buildContactNumberPromptBlock,
  isContactNumberAsk,
} from './contact-number-ask.util.js';

describe('isContactNumberAsk', () => {
  it.each([
    'Ph no send me',
    'Hello\nPh no send me',
    'phone number please',
    'contact no?',
    'aapka number do',
    'Apka no. bhejo',
    'whatsapp number share karo',
    'number send karo',
    'your number?',
    'What is your contact number?',
    'Phone number?',
    'मुझे आपका नंबर दीजिए',
  ])('detects "%s"', (text) => {
    expect(isContactNumberAsk(text)).toBe(true);
  });

  it.each([
    'Flooring',
    'mera number 9876543210 hai',
    'my number is 9876543210',
    'is number pe call karo',
    'No please',
    'block number 1136 ka rate?',
    'number of slabs kitne hain',
    // "send it here", not an ask for our number (review 2026-11-04)
    'Isi whatsapp number pe photos bhejo',
    'whatsapp number pe bhej do',
    'same number par call karo',
    'this whatsapp number pe details send karo',
    'contact no. pe call karna',
    '',
  ])('ignores "%s"', (text) => {
    expect(isContactNumberAsk(text)).toBe(false);
  });
});

describe('buildContactNumberPromptBlock', () => {
  it('gives the assigned member number as the fallback after the org rule', () => {
    const block = buildContactNumberPromptBlock({ agentName: 'Priyanka', agentWhatsapp: '91 92162 33380' });
    expect(block).toContain('[CONTACT NUMBER ASKED]');
    expect(block).toContain("Priyanka's WhatsApp number: +919216233380");
    expect(block).toContain('a rule above names');
    expect(block).toMatch(/do not make it wait/i);
  });

  it('hands off when no number is on file', () => {
    const block = buildContactNumberPromptBlock({ agentName: null, agentWhatsapp: null });
    expect(block).toContain('no number on file');
    expect(block).toContain('escalate_to_human');
  });

  it('ignores a value that is not a phone number', () => {
    expect(buildContactNumberPromptBlock({ agentName: 'X', agentWhatsapp: '123' })).toContain('no number on file');
  });

  it('covers the tags org number rules use', () => {
    expect(CONTACT_RULE_TAGS.has('contacts')).toBe(true);
    expect(CONTACT_RULE_TAGS.has('contact')).toBe(true);
  });
});
