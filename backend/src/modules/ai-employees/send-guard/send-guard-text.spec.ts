import {
  findPaymentDetails,
  findPublicReplyDetails,
  findUnbackedClaims,
  hasContactLine,
  hasOptOutLine,
} from './send-guard-text.util.js';
import {
  extractSendChecks,
  isSendGuardTool,
} from './send-guard-recipients.util.js';
import {
  inQuietHours,
  orgDayKey,
  orgRecipientCap,
  resolveSendGuardSettings,
} from './send-guard-settings.util.js';

describe('promise hook: unbacked claims', () => {
  it.each([
    ['delivery in 2 days guaranteed', 'delivery'],
    ['Dispatch by tomorrow, pakka', 'delivery'],
    ['2 din mein delivery ho jayegi', 'delivery'],
    ['10 year warranty on all slabs', 'warranty'],
    ['Lifetime guarantee on polish', 'warranty'],
    ['No crack guarantee', 'warranty'],
    ['Free replacement for any broken piece', 'return'],
    ['We will refund if you are not happy', 'return'],
    ['Paisa wapas guarantee', 'return'],
    ['Flat 5% for you today', 'discount'],
    ['₹500 discount on this order', 'discount'],
    ['I will update you once the lot comes', 'later_action'],
    ['Call karenge kal', 'later_action'],
  ])('"%s" → %s', (text, kind) => {
    expect(findUnbackedClaims(text).map((c) => c.kind)).toContain(kind);
  });

  it.each([
    'The slab is 18 mm thick, 18% GST extra.',
    'Delivery depends on your location; the team will confirm.',
    'Kya main photos bhej doon?',
    'We have 12 colours in stock.',
  ])('no claim in "%s"', (text) => {
    expect(findUnbackedClaims(text)).toEqual([]);
  });

  it('a claim the org rules already state is backed', () => {
    expect(
      findUnbackedClaims('10 year warranty on all slabs', {
        backedText: 'We give a 10 year warranty on granite.',
      }),
    ).toEqual([]);
  });
});

describe('payment details, public replies, contact line', () => {
  it.each([
    'UPI: harshit@okhdfcbank',
    'Pay on 9876543210@ybl',
    'A/c no 50100123456789 IFSC HDFC0000123',
    'Account number: 1234 5678 9012',
    'https://rzp.io/l/xyz',
    'Scan the QR to pay',
  ])('payment detail in "%s"', (text) => {
    expect(findPaymentDetails(text)).not.toBeNull();
  });

  it.each([
    'Mail sales@stoneexpert.in',
    'Call 9876543210',
    'Order of 1200 sqft confirmed',
    'Rate ₹185/sqft',
  ])('no payment detail in "%s"', (text) => {
    expect(findPaymentDetails(text)).toBeNull();
  });

  it('public replies: price, contact and order details are found', () => {
    expect(findPublicReplyDetails('Rs. 1,200 per sqft')?.kind).toBe('price');
    expect(findPublicReplyDetails('Rate is 95 only')?.kind).toBe('price');
    expect(findPublicReplyDetails('WhatsApp +91 98765 43210')?.kind).toBe(
      'contact',
    );
    expect(findPublicReplyDetails('Write to sales@x.in')?.kind).toBe('contact');
    expect(findPublicReplyDetails('Your invoice no. 4411 is ready')?.kind).toBe(
      'order',
    );
    expect(findPublicReplyDetails('Thanks! Sent you a DM 🙏')).toBeNull();
  });

  it('contact line needs a phone number', () => {
    expect(hasContactLine('Call Harshit on +91 98765 43210')).toBe(true);
    expect(hasContactLine('Reply here for details')).toBe(false);
  });
});

describe('send guard settings', () => {
  it('defaults are the plan numbers; bad values fall back', () => {
    const s = resolveSendGuardSettings({
      aiSendGuard: {
        perLeadPerDay: 'x',
        quietHours: { from: '25:00' },
        metaTier: 1000,
      },
    });
    expect(s.perLeadPerDay).toBe(2);
    expect(s.perEmployeePerDay).toBe(30);
    expect(s.perEmployeePerDayEvolution).toBe(15);
    expect(s.quietHours).toEqual({ from: '21:00', to: '09:00' });
    expect(s.mcpKeyWindowCheck).toBe(true);
    expect(orgRecipientCap(s)).toBe(500);
    expect(orgRecipientCap(resolveSendGuardSettings({}))).toBe(125);
  });

  it('quiet hours across midnight and a same-day window', () => {
    const tz = 'Asia/Kolkata';
    expect(
      inQuietHours(new Date('2026-11-10T18:30:00Z'), tz, {
        from: '21:00',
        to: '09:00',
      }),
    ).toBe(true); // 00:00
    expect(
      inQuietHours(new Date('2026-11-10T08:30:00Z'), tz, {
        from: '13:00',
        to: '15:00',
      }),
    ).toBe(true); // 14:00
    expect(
      inQuietHours(new Date('2026-11-10T09:30:00Z'), tz, {
        from: '13:00',
        to: '15:00',
      }),
    ).toBe(false); // 15:00
    expect(
      inQuietHours(new Date('2026-11-10T09:30:00Z'), tz, {
        from: '09:00',
        to: '09:00',
      }),
    ).toBe(false);
  });

  it('org day follows the org timezone', () => {
    expect(orgDayKey(new Date('2026-11-10T19:00:00Z'), 'Asia/Kolkata')).toBe(
      '2026-11-11',
    );
    expect(orgDayKey(new Date('2026-11-10T19:00:00Z'), 'Europe/London')).toBe(
      '2026-11-10',
    );
  });
});

describe('channel recipient extractors', () => {
  it('send_message: chat, text and the number asked for', () => {
    expect(
      extractSendChecks('send_message', {
        conversationId: 'c',
        content: 'hi',
        fromInstanceId: 'wa',
      }),
    ).toEqual([
      {
        tool: 'send_message',
        channel: 'whatsapp',
        recipients: [{ conversationId: 'c', leadId: null }],
        text: 'hi',
        instanceId: 'wa',
      },
    ]);
  });

  it('templates, email, follow-ups and broadcasts', () => {
    expect(
      extractSendChecks('send_whatsapp_template', {
        templateId: 't',
        conversationId: 'c',
      })[0],
    ).toMatchObject({
      channel: 'whatsapp_template',
      templateId: 't',
    });
    expect(
      extractSendChecks('send_email', {
        leadId: 'l',
        subject: 'S',
        text: 'T',
      })[0],
    ).toMatchObject({
      channel: 'email',
      recipients: [{ leadId: 'l', email: null }],
      text: 'S\nT',
    });
    expect(
      extractSendChecks('send_mailbox_email', {
        to: ['a@b.in'],
        cc: ['c@d.in'],
        subject: 'S',
      })[0].recipients,
    ).toEqual([{ email: 'a@b.in' }, { email: 'c@d.in' }]);
    expect(
      extractSendChecks('create_followup', {
        leadId: 'l',
        dueAt: 'x',
        plannedMessage: 'P',
      })[0],
    ).toMatchObject({
      channel: 'followup',
      recipients: [{ leadId: 'l', conversationId: null }],
      text: 'P',
    });
    expect(
      extractSendChecks('update_followup', { followupId: 'f' })[0].lookup,
    ).toEqual({ kind: 'followup', id: 'f' });
    expect(
      extractSendChecks('broadcast_template', {
        leadIds: ['a', 'b'],
        templateName: 'x',
        whatsappInstanceId: 'wa',
      })[0],
    ).toMatchObject({
      channel: 'broadcast',
      recipients: [{ leadId: 'a' }, { leadId: 'b' }],
      instanceId: 'wa',
    });
  });

  it('a social comment reply gives a public and a private check', () => {
    const c = extractSendChecks('reply_social_comment', {
      commentId: 'k',
      publicText: 'Thanks',
      privateText: 'Rate ₹100',
    });
    expect(c.map((x) => x.channel)).toEqual(['social_reply', 'instagram']);
    expect(c[0].lookup).toEqual({ kind: 'social_comment', id: 'k' });
  });

  it('tools that reach no customer give no check', () => {
    expect(extractSendChecks('add_lead_note', { leadId: 'l' })).toEqual([]);
    expect(isSendGuardTool('send_message')).toBe(true);
    expect(isSendGuardTool('get_lead')).toBe(false);
  });
});

describe('intro opt-out line', () => {
  it.each([
    ['Reply STOP to stop these messages', true],
    ['Opt-out: reply NO MORE MESSAGES', true],
    ['Message band karne ke liye STOP likhein', true],
    ['Namaste, we supply granite.', false],
  ])('"%s" → %s', (text, ok) => {
    expect(hasOptOutLine(text)).toBe(ok);
  });
});
