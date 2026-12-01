import {
  extractPhoneFromExtractedData,
  isPlatformSenderId,
  normalizePhoneNumber,
  parseFacebookLeadFormMessage,
  resolveDisplayPhone,
  resolveLeadPhoneForStorage,
  resolveCustomerWaMeUrl,
  resolvePhoneForAiPrompt,
  resolvePhoneForWhatsAppBridge,
  toEvolutionCustomerPhone,
  toStoredLeadPhone,
  preserveSocialIdentityMemory,
  extractPhoneFromChatText,
  SOCIAL_PHONE_MISSING,
} from './phone.util.js';

describe('phone.util', () => {
  it('detects Facebook PSIDs as platform sender IDs', () => {
    expect(isPlatformSenderId('10234567890123456')).toBe(true);
    expect(isPlatformSenderId('+919835002039')).toBe(false);
    expect(isPlatformSenderId('9835002039')).toBe(false);
  });

  it('preserves social identity keys when aiMemory is fully replaced', () => {
    const preserved = preserveSocialIdentityMemory(
      { location: 'Delhi', timeline: 'this month' },
      {
        social_sender_id: '28440622045574730',
        origin_channel: 'messenger',
        whatsapp_thread_phone: '918950067007',
        location: 'old',
      },
    );
    expect(preserved).toEqual({
      location: 'Delhi',
      timeline: 'this month',
      social_sender_id: '28440622045574730',
      origin_channel: 'messenger',
      whatsapp_thread_phone: '918950067007',
    });
  });

  it('does not overwrite an incoming social_sender_id', () => {
    const preserved = preserveSocialIdentityMemory(
      { social_sender_id: 'new-psid', origin_channel: 'instagram' },
      { social_sender_id: 'old-psid', origin_channel: 'messenger' },
    );
    expect(preserved.social_sender_id).toBe('new-psid');
    expect(preserved.origin_channel).toBe('instagram');
  });

  it('parses Facebook lead form phone numbers with spaces', () => {
    const text = `Hello! I filled out your form and would like to know more about your business.
Full name: Girish Bansal
Phone number: 098370 20390
City: Meerut City`;

    const parsed = parseFacebookLeadFormMessage(text);
    expect(parsed?.phone).toBe('9837020390');
    expect(parsed?.fullName).toBe('Girish Bansal');
    expect(parsed?.city).toBe('Meerut City');
  });

  it('normalizes Indian phone numbers', () => {
    expect(normalizePhoneNumber('091350 04127')).toBe('9135004127');
    expect(normalizePhoneNumber('+91 98370 20390')).toBe('9837020390');
  });

  it('does not store PSID as lead phone for messenger channel', () => {
    expect(
      resolveLeadPhoneForStorage('messenger', '10234567890123456', '', {}),
    ).toBeNull();
  });

  it('stores Messenger/IG form phone when conversation has no real number', () => {
    const form = `Hello! I filled out your form and would like to know more about your business.
Full name: Girish Bansal
Phone number: 098370 20390
City: Meerut City`;
    expect(
      resolveLeadPhoneForStorage(
        'messenger',
        '10234567890123456',
        form,
        {},
      ),
    ).toBe('919837020390');
  });

  it('stores WhatsApp chatting JID even when Double Tick form has another number', () => {
    const form = `Hello! I filled in your form and would like to know more about your business.
Full name: Jayant Brijwasi
Phone number: 9762261145`;
    expect(
      resolveLeadPhoneForStorage(
        'whatsapp',
        '917817833006',
        form,
        { phone: '9762261145' },
      ),
    ).toBe('917817833006');
  });

  it('extracts phone from process goal extractedData', () => {
    expect(extractPhoneFromExtractedData({ phone: '098370 20390' })).toBe(
      '9837020390',
    );
  });

  it('extracts phone from mobileNumber alias when phone key missing', () => {
    expect(
      extractPhoneFromExtractedData({ mobileNumber: '+91 98959 56699' }),
    ).toBe('9895956699');
  });

  describe('resolveDisplayPhone', () => {
    it('uses extracted mobileNumber when lead.phone is empty', () => {
      expect(
        resolveDisplayPhone({
          leadPhone: null,
          conversationCustomerPhone: '27582203461417935',
          extractedData: { mobileNumber: '098959 56699' },
        }),
      ).toBe('9895956699');
    });

    it('never returns a PSID', () => {
      expect(
        resolveDisplayPhone({
          leadPhone: '27582203461417935',
          conversationCustomerPhone: '27582203461417935',
          extractedData: {},
        }),
      ).toBeNull();
    });

    it('prefers WhatsApp chatting number over form phone on the lead', () => {
      expect(
        resolveDisplayPhone({
          leadPhone: '9762261145',
          conversationCustomerPhone: '917817833006',
          extractedData: { phone: '9762261145' },
        }),
      ).toBe('7817833006');
    });
  });

  describe('toEvolutionCustomerPhone', () => {
    it('prefixes Indian 10-digit mobiles with 91', () => {
      expect(toEvolutionCustomerPhone('9537568130', '91')).toBe('919537568130');
      expect(toEvolutionCustomerPhone('9825016168')).toBe('919825016168');
      expect(toEvolutionCustomerPhone('+91 98250 16168')).toBe('919825016168');
    });

    it('leaves numbers that already include the country code unchanged', () => {
      expect(toEvolutionCustomerPhone('919537568130', '91')).toBe(
        '919537568130',
      );
      expect(toEvolutionCustomerPhone('+91 95375 68130')).toBe('919537568130');
    });

    it('uses the org default country code for local 10-digit numbers', () => {
      expect(toEvolutionCustomerPhone('2025550100', '1')).toBe('12025550100');
    });

    it('rejects Facebook PSIDs', () => {
      expect(toEvolutionCustomerPhone('10234567890123456')).toBeNull();
      expect(toEvolutionCustomerPhone('1079297861232846', '91')).toBeNull();
    });
  });

  describe('resolvePhoneForWhatsAppBridge', () => {
    it('uses mobileNumber alias from extractedData', () => {
      expect(
        resolvePhoneForWhatsAppBridge({
          leadPhone: null,
          extractedData: { mobileNumber: '9825016168' },
        }),
      ).toBe('919825016168');
    });

    it('falls back to lead.phone', () => {
      expect(
        resolvePhoneForWhatsAppBridge({
          leadPhone: '919872226161',
          extractedData: {},
        }),
      ).toBe('919872226161');
    });

    it('returns null when only a PSID is available', () => {
      expect(
        resolvePhoneForWhatsAppBridge({
          leadPhone: '10234567890123456',
          extractedData: {},
        }),
      ).toBeNull();
    });
  });

  describe('toStoredLeadPhone', () => {
    it('adds 91 to a bare Indian mobile', () => {
      expect(toStoredLeadPhone('8118861668')).toBe('918118861668');
      expect(toStoredLeadPhone('98370 20390')).toBe('919837020390');
    });

    it('drops a leading 0 before adding 91', () => {
      expect(toStoredLeadPhone('098370 20390')).toBe('919837020390');
    });

    it('keeps numbers that already carry 91', () => {
      expect(toStoredLeadPhone('919837020390')).toBe('919837020390');
      expect(toStoredLeadPhone('+91 98370 20390')).toBe('919837020390');
    });

    it('keeps foreign numbers with their own code', () => {
      expect(toStoredLeadPhone('8801911260537')).toBe('8801911260537');
      expect(toStoredLeadPhone('+971 50 123 4567')).toBe('971501234567');
      expect(toStoredLeadPhone('0097150 1234567')).toBe('971501234567');
      expect(toStoredLeadPhone('+1 (415) 555-0123')).toBe('14155550123');
      // "+" = already has a country code: a 10-digit foreign number must not get 91
      // 10 digits keep the "+" — bare they would read as an Indian mobile again
      expect(toStoredLeadPhone('+6591853080')).toBe('+6591853080'); // Singapore
      expect(toStoredLeadPhone('+961 3 254080')).toBe('+9613254080'); // Lebanon
      expect(toStoredLeadPhone('+64 21 828 453')).toBe('+6421828453'); // New Zealand
      expect(toStoredLeadPhone('+6591853080')).toBe(toStoredLeadPhone(toStoredLeadPhone('+6591853080')));
    });

    it('a customer WhatsApp id keeps its own country code', () => {
      expect(resolveLeadPhoneForStorage('whatsapp', '6596166111', '', undefined, undefined, true)).toBe('+6596166111');
      expect(resolveLeadPhoneForStorage('whatsapp', '919876543210', '', undefined, undefined, true)).toBe('919876543210');
      // not sent by the customer (CRM echo / import thread): old local-number rule
      expect(resolveLeadPhoneForStorage('whatsapp', '9876543210', '')).toBe('919876543210');
      expect(toEvolutionCustomerPhone('+6596166111')).toBe('6596166111');
      expect(
        resolvePhoneForAiPrompt({
          conversationCustomerPhone: '6596166111',
          leadPhone: '+6596166111',
          channel: 'whatsapp',
        }),
      ).toBe('+6596166111');
    });

    it('uses the org default code for 10-digit locals when given', () => {
      expect(toStoredLeadPhone('8118861668', '91')).toBe('918118861668');
      expect(toStoredLeadPhone('2025550123', '1')).toBe('12025550123');
    });

    it('does not guess a code for a non-mobile 10-digit number without an org code', () => {
      expect(toStoredLeadPhone('2025550123')).toBe('2025550123');
    });

    it('rejects PSIDs, WhatsApp internal IDs and junk', () => {
      expect(toStoredLeadPhone('10234567890123456')).toBeNull();
      expect(toStoredLeadPhone('217158529331237:14')).toBeNull();
      expect(toStoredLeadPhone('12345')).toBeNull();
      expect(toStoredLeadPhone('')).toBeNull();
      expect(toStoredLeadPhone(null)).toBeNull();
    });
  });

  describe('resolvePhoneForAiPrompt', () => {
    it('prefers conversation phone with country code over stripped lead phone', () => {
      expect(
        resolvePhoneForAiPrompt({
          conversationCustomerPhone: '918118871595',
          leadPhone: '8118871595',
          channel: 'whatsapp',
        }),
      ).toBe('918118871595');
    });

    it('falls back to lead phone when conversation phone is a PSID', () => {
      expect(
        resolvePhoneForAiPrompt({
          conversationCustomerPhone: '10234567890123456',
          leadPhone: '9837020390',
          channel: 'messenger',
        }),
      ).toBe('919837020390');
    });

    it('never hands the AI a bare 10-digit Indian number (Validate saw it as non +91)', () => {
      expect(
        resolvePhoneForAiPrompt({
          conversationCustomerPhone: '8118861668',
          leadPhone: '8118861668',
          channel: 'whatsapp',
        }),
      ).toBe('918118861668');
      expect(
        resolvePhoneForAiPrompt({
          conversationCustomerPhone: null,
          leadPhone: null,
          extractedData: { phone: '098370 20390' },
          channel: 'whatsapp',
        }),
      ).toBe('919837020390');
    });

    it('keeps foreign numbers exactly as they are', () => {
      expect(
        resolvePhoneForAiPrompt({
          conversationCustomerPhone: '8801911260537',
          leadPhone: null,
          channel: 'whatsapp',
        }),
      ).toBe('8801911260537');
    });

    it('returns social placeholder when no real phone exists', () => {
      expect(
        resolvePhoneForAiPrompt({
          conversationCustomerPhone: '10234567890123456',
          leadPhone: null,
          channel: 'instagram',
        }),
      ).toBe(
        SOCIAL_PHONE_MISSING,
      );
    });
  });

  describe('resolveCustomerWaMeUrl', () => {
    it('resolves direct phone for whatsapp channel', () => {
      const res = resolveCustomerWaMeUrl('whatsapp', '919876543210', null);
      expect(res.url).toBe('https://wa.me/919876543210');
      expect(res.source).toBe('whatsapp_number');
    });

    it('rejects PSID for whatsapp channel', () => {
      const res = resolveCustomerWaMeUrl('whatsapp', '10234567890123456', null);
      expect(res.url).toBeNull();
    });

    it('resolves from extractedData for non-whatsapp channel', () => {
      const res = resolveCustomerWaMeUrl('instagram', 'insta_psid', null, {
        phone: '9837020390',
      });
      expect(res.url).toBe('https://wa.me/919837020390');
      expect(res.source).toBe('extracted_phone');
    });

    it('resolves from leadPhone for non-whatsapp channel', () => {
      const res = resolveCustomerWaMeUrl(
        'messenger',
        'msg_psid',
        '919837020390',
      );
      expect(res.url).toBe('https://wa.me/919837020390');
      expect(res.source).toBe('lead_phone');
    });

    it('returns null if no phone exists', () => {
      const res = resolveCustomerWaMeUrl('instagram', 'insta_psid', null);
      expect(res.url).toBeNull();
      expect(res.source).toBeNull();
    });
  });
});

describe('extractPhoneFromChatText', () => {
  it.each([
    ['9960695146', '9960695146'],
    ['my number +91 99606 95146 call me', '9960695146'],
    ['whatsapp: 0 99606-95146', '9960695146'],
    ['919960695146', '9960695146'],
    ['Contact +90 532 123 4567 (Istanbul)', '905321234567'],
  ])('%s → %s', (text, phone) => {
    expect(extractPhoneFromChatText(text)).toBe(phone);
  });

  it.each([
    ['2000sqr in 15 days'],
    ['price 12,500 per sqft'],
    ['order 1234567890'],
    ['1228824282708660'],
    ['9960695146 or 9024201368'],
    [''],
  ])('ignores %s', (text) => {
    expect(extractPhoneFromChatText(text)).toBeNull();
  });
});
