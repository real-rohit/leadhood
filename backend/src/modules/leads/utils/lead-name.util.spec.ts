import {
  isPlaceholderLeadName,
  isUnreliableLeadName,
  looksLikeRealPersonName,
  shouldReplaceLeadName,
  groundContactNameInCustomerMessages,
  OUTBOUND_LEAD_PLACEHOLDER_NAME,
  sanitizeWhatsAppProfileName,
  repairMojibakeName,
  resolveInboundLeadName,
  personNameForExtractionSeed,
} from './lead-name.util.js';
import {
  buildLeadColumnUpdates,
  EXTRACTED_FIELD_LEAD_COLUMNS,
} from './lead-column-sync.util.js';

describe('lead-name.util', () => {
  it('treats empty and WhatsApp Contact as placeholders', () => {
    expect(isPlaceholderLeadName(null)).toBe(true);
    expect(isPlaceholderLeadName('')).toBe(true);
    expect(isPlaceholderLeadName(OUTBOUND_LEAD_PLACEHOLDER_NAME)).toBe(true);
    expect(isPlaceholderLeadName('Messenger User 99')).toBe(true);
  });

  it('does not treat real customer names as placeholders (even if agent-like)', () => {
    expect(isPlaceholderLeadName('Priyanka')).toBe(false);
    expect(isPlaceholderLeadName('SRS Priyanka')).toBe(false);
    expect(isPlaceholderLeadName('Nilesh Laddha')).toBe(false);
  });

  it('rejects business / shop WhatsApp display names as person names', () => {
    expect(
      looksLikeRealPersonName(
        'rajendra gupta agresen and granite jaipur',
      ),
    ).toBe(false);
    expect(sanitizeWhatsAppProfileName('Ocean Steel Traders')).toBeNull();
    expect(isUnreliableLeadName('Shree Ram Stone')).toBe(true);
  });

  it('accepts normal person names', () => {
    expect(looksLikeRealPersonName('Vijay Agarwal')).toBe(true);
    expect(looksLikeRealPersonName('Priyanka')).toBe(true);
    expect(personNameForExtractionSeed('Vijay Agarwal')).toBe('Vijay Agarwal');
  });

  it('allows replacing placeholders and unreliable names but not real people', () => {
    expect(shouldReplaceLeadName('WhatsApp Contact', 'Nilesh')).toBe(true);
    expect(shouldReplaceLeadName('', 'Priyanka')).toBe(true);
    expect(
      shouldReplaceLeadName(
        'rajendra gupta agresen and granite jaipur',
        'Vijay Agarwal',
      ),
    ).toBe(true);
    expect(shouldReplaceLeadName('SRS Priyanka', 'Nilesh')).toBe(false);
    expect(shouldReplaceLeadName('Nilesh Laddha', 'Someone Else')).toBe(false);
  });

  it('sanitizes WhatsApp profile names', () => {
    expect(sanitizeWhatsAppProfileName('ocean steel')).toBe('ocean steel');
    expect(sanitizeWhatsAppProfileName('WhatsApp Contact')).toBeNull();
    expect(sanitizeWhatsAppProfileName('Você')).toBeNull();
    expect(sanitizeWhatsAppProfileName('  ')).toBeNull();
  });

  it('keeps shop WA display names on lead.name but not as person contact_name', () => {
    expect(sanitizeWhatsAppProfileName('Hyd Sb granite')).toBeNull();
    expect(personNameForExtractionSeed('Hyd Sb granite')).toBeNull();
    expect(
      resolveInboundLeadName({
        fromMe: false,
        customerName: 'Hyd Sb granite',
        resolvedProfileName: null,
      }),
    ).toBe('Hyd Sb granite');
  });

  it('repairs Devanagari mojibake and treats unrepaired junk as unreliable', () => {
    // UTF-8 for "अ" (U+0905) mis-decoded as Latin-1 then re-encoded → "à¤…"
    const mojibakeA = Buffer.from([0xc3, 0xa0, 0xc2, 0xa4, 0xc2, 0x85]).toString(
      'utf8',
    );
    const repaired = repairMojibakeName(`rajendra ${mojibakeA}`);
    expect(repaired).toBeTruthy();
    // Even after partial repair, business+mojibake combo stays unreliable for CRM person name
    const shopMojibake =
      'rajendra gupta à¤…à¤—à¥\u008Dà¤°à¤¸à¥‡à¤¨ à¤\u008Fà¤‚à¤¡ à¤—à¥\u008Dà¤°à¥‡à¤¨à¤¾à¤‡à¤Ÿ';
    expect(isUnreliableLeadName(shopMojibake)).toBe(true);
    expect(sanitizeWhatsAppProfileName(shopMojibake)).toBeNull();
    expect(shouldReplaceLeadName(shopMojibake, 'Vijay Agarwal')).toBe(true);
  });

  it('resolveInboundLeadName prefers person profile; keeps shop names for inbox display', () => {
    expect(
      resolveInboundLeadName({
        fromMe: false,
        customerName: 'Vijay Agarwal',
      }),
    ).toBe('Vijay Agarwal');
    expect(
      resolveInboundLeadName({
        fromMe: false,
        customerName: 'rajendra gupta granite jaipur',
      }),
    ).toBe('rajendra gupta granite jaipur');
    expect(
      resolveInboundLeadName({
        fromMe: true,
        resolvedProfileName: null,
      }),
    ).toBe(OUTBOUND_LEAD_PLACEHOLDER_NAME);
  });

  it('grounds new contact names in customer messages only', () => {
    const msgs = [
      { role: 'agent', content: 'Shree Ram Stone se Priyanka' },
      { role: 'customer', content: 'Haan ji' },
    ];
    expect(
      groundContactNameInCustomerMessages('Priyanka', null, msgs),
    ).toBeNull();
    expect(
      groundContactNameInCustomerMessages('Nilesh', null, [
        ...msgs,
        { role: 'customer', content: 'Mera naam Nilesh hai' },
      ]),
    ).toBe('Nilesh');
    expect(
      groundContactNameInCustomerMessages('Nilesh', 'Nilesh', msgs),
    ).toBe('Nilesh');
  });
});

describe('lead-column-sync name overwrite', () => {
  const mappings = EXTRACTED_FIELD_LEAD_COLUMNS;

  it('overwrites WhatsApp Contact placeholder from extracted name', () => {
    const updates = buildLeadColumnUpdates(
      { customerName: 'Nilesh Laddha' },
      mappings,
      { name: 'WhatsApp Contact' },
    );
    expect(updates.name).toBe('Nilesh Laddha');
  });

  it('overwrites mojibake/business display name from extracted person name', () => {
    const updates = buildLeadColumnUpdates(
      { customerName: 'Vijay Agarwal' },
      mappings,
      {
        name: 'rajendra gupta agresen and granite jaipur',
      },
    );
    expect(updates.name).toBe('Vijay Agarwal');
  });

  it('does not overwrite a real lead name', () => {
    const updates = buildLeadColumnUpdates(
      { customerName: 'Someone Else' },
      mappings,
      { name: 'Nilesh Laddha' },
    );
    expect(updates.name).toBeUndefined();
  });
});
