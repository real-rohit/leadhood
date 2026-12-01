import type { CustomerSendCheck, CustomerSendResult } from '../contracts.js';
import {
  combineSendResults,
  isIntroSend,
  decideMcpKey,
  decideSend,
  type RecipientFacts,
  type SendFacts,
} from './send-guard-rules.util.js';
import { DEFAULT_SEND_GUARD_SETTINGS } from './send-guard-settings.util.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
/** 12:00 IST. */
const NOON = new Date('2026-11-10T06:30:00Z');

function recipient(
  over: Partial<RecipientFacts> = {},
  now = NOON,
): RecipientFacts {
  return {
    recipient: { leadId: 'lead-1', conversationId: 'conv-1' },
    lead: {
      id: 'lead-1',
      name: 'Ramesh',
      tags: [],
      source: 'whatsapp',
      email: 'ramesh@example.com',
      customerData: null,
      deleted: false,
    },
    conversation: {
      id: 'conv-1',
      labels: [],
      aiStatus: 'active',
      aiPauseReason: null,
      aiPausedBy: null,
      blocked: false,
      deleted: false,
      channel: 'whatsapp',
    },
    messages: {
      lastCustomerAt: new Date(now.getTime() - 2 * HOUR),
      lastCustomerText: 'Rate kya hai?',
      lastBotAt: new Date(now.getTime() - 2 * HOUR + MIN),
      lastHumanAt: null,
      lastHumanBy: null,
      lastOutboundAt: new Date(now.getTime() - 2 * HOUR + MIN),
      hasCustomerMessage: true,
    },
    storedEmails: ['ramesh@example.com'],
    vendor: null,
    sentTodayLead: 0,
    sentTodayVendor: 0,
    phoneKey: '9876543210',
    ...over,
  };
}

function facts(over: Partial<SendFacts> = {}): SendFacts {
  return {
    now: NOON,
    timeZone: 'Asia/Kolkata',
    settings: { ...DEFAULT_SEND_GUARD_SETTINGS },
    stopLabels: ['Non-Stone Business'],
    bannedTerms: ['Quality', 'Guarantee'],
    products: [{ name: 'Rainforest Brown Marble', basePrice: 185 }],
    backedText: '',
    agentContactPauseHours: 24,
    actorSentToday: 0,
    actorSentTodayEvolution: 0,
    orgRecipients24h: 0,
    orgRecipientPhonesCounted: [],
    number: {
      instanceId: 'wa-1',
      provider: 'doubletick',
      rejectedLabel: null,
      switched: false,
    },
    recipients: [recipient()],
    ...over,
  };
}

function check(over: Partial<CustomerSendCheck> = {}): CustomerSendCheck {
  return {
    organizationId: 'org-1',
    actorKind: 'ai_employee',
    userId: 'sponsor-1',
    employeeId: 'emp-1',
    tool: 'send_message',
    channel: 'whatsapp',
    recipients: [{ leadId: 'lead-1', conversationId: 'conv-1' }],
    text: 'Namaste Ramesh ji, the photos of Rainforest Brown are in the catalogue.',
    ...over,
  };
}

const reasonOf = (r: CustomerSendResult) =>
  r.outcome === 'allow' ? 'allow' : `${r.outcome}:${r.reason.kind}`;

describe('send guard boundaries', () => {
  it('allows a plain in-window reply and returns the number to use', () => {
    const r = decideSend(check(), facts());
    expect(r).toEqual({ outcome: 'allow', instanceId: 'wa-1' });
  });

  it('message 30 of 30 goes, message 31 is refused', () => {
    expect(reasonOf(decideSend(check(), facts({ actorSentToday: 29 })))).toBe(
      'allow',
    );
    expect(reasonOf(decideSend(check(), facts({ actorSentToday: 30 })))).toBe(
      'deny:refusal.daily_cap',
    );
  });

  it('2nd message to a lead today goes, the 3rd is refused', () => {
    expect(
      reasonOf(
        decideSend(
          check(),
          facts({ recipients: [recipient({ sentTodayLead: 1 })] }),
        ),
      ),
    ).toBe('allow');
    expect(
      reasonOf(
        decideSend(
          check(),
          facts({ recipients: [recipient({ sentTodayLead: 2 })] }),
        ),
      ),
    ).toBe('deny:refusal.lead_cap');
  });

  it('create_followup counts toward the lead cap too', () => {
    const f = facts({ recipients: [recipient({ sentTodayLead: 2 })] });
    expect(
      reasonOf(
        decideSend(check({ tool: 'create_followup', channel: 'followup' }), f),
      ),
    ).toBe('deny:refusal.lead_cap');
  });

  it('Evolution numbers stop at 15 a day; other numbers keep the 30 cap', () => {
    const evo = {
      instanceId: 'wa-evo',
      provider: 'evolution',
      rejectedLabel: null,
      switched: false,
    };
    expect(
      reasonOf(
        decideSend(
          check(),
          facts({
            number: evo,
            actorSentToday: 14,
            actorSentTodayEvolution: 14,
          }),
        ),
      ),
    ).toBe('allow');
    expect(
      reasonOf(
        decideSend(
          check(),
          facts({
            number: evo,
            actorSentToday: 15,
            actorSentTodayEvolution: 15,
          }),
        ),
      ),
    ).toBe('deny:refusal.daily_cap');
    expect(
      reasonOf(
        decideSend(
          check(),
          facts({ actorSentToday: 15, actorSentTodayEvolution: 15 }),
        ),
      ),
    ).toBe('allow');
  });

  it('quiet hours: 20:59 goes, 21:00 and 08:59 are refused, 09:00 goes (org time)', () => {
    const at = (iso: string) => {
      const now = new Date(iso);
      // A customer who wrote 2 h ago: in window, but not "just now".
      return facts({ now, recipients: [recipient({}, now)] });
    };
    expect(reasonOf(decideSend(check(), at('2026-11-10T15:29:00Z')))).toBe(
      'allow',
    ); // 20:59 IST
    expect(reasonOf(decideSend(check(), at('2026-11-10T15:30:00Z')))).toBe(
      'deny:refusal.quiet_hours',
    ); // 21:00
    expect(reasonOf(decideSend(check(), at('2026-11-10T03:29:00Z')))).toBe(
      'deny:refusal.quiet_hours',
    ); // 08:59
    expect(reasonOf(decideSend(check(), at('2026-11-10T03:30:00Z')))).toBe(
      'allow',
    ); // 09:00
  });

  it('quiet hours: a reply to a customer who wrote 20 min ago is Ask, not a deny; approved it goes', () => {
    const now = new Date('2026-11-10T17:00:00Z'); // 22:30 IST
    const r = recipient(
      {
        messages: {
          lastCustomerAt: new Date(now.getTime() - 20 * MIN),
          lastCustomerText: 'Kal visit kar sakte hain?',
          lastBotAt: new Date(now.getTime() - 19 * MIN),
          lastHumanAt: null,
          lastHumanBy: null,
          lastOutboundAt: new Date(now.getTime() - 19 * MIN),
          hasCustomerMessage: true,
        },
      },
      now,
    );
    const f = facts({ now, recipients: [r] });
    expect(reasonOf(decideSend(check(), f))).toBe(
      'hold:hold.recent_customer_reply',
    );
    expect(reasonOf(decideSend(check({ approvedHoldId: 'hold-1' }), f))).toBe(
      'allow',
    );
    // 31 minutes ago is a deny.
    const late = recipient(
      {
        messages: {
          ...r.messages,
          lastCustomerAt: new Date(now.getTime() - 31 * MIN),
        },
      },
      now,
    );
    expect(
      reasonOf(decideSend(check(), facts({ now, recipients: [late] }))),
    ).toBe('deny:refusal.quiet_hours');
  });

  it('quiet hours follow the org timezone and the saved hours', () => {
    const now = new Date('2026-11-10T15:30:00Z'); // 21:00 IST, 15:30 in London
    const f = facts({
      now,
      timeZone: 'Europe/London',
      recipients: [recipient({}, now)],
    });
    expect(reasonOf(decideSend(check(), f))).toBe('allow');
    const custom = facts({
      now,
      recipients: [recipient({}, now)],
      settings: {
        ...DEFAULT_SEND_GUARD_SETTINGS,
        quietHours: { from: '22:00', to: '08:00' },
      },
    });
    expect(reasonOf(decideSend(check(), custom))).toBe('allow');
  });

  it('24 h window: 23 h 59 m goes, 24 h and 24 h 1 m are refused', () => {
    const withLast = (ms: number) =>
      facts({
        recipients: [
          recipient({
            messages: {
              lastCustomerAt: new Date(NOON.getTime() - ms),
              lastCustomerText: 'ok',
              lastBotAt: new Date(NOON.getTime() - ms + MIN),
              lastHumanAt: null,
              lastHumanBy: null,
              lastOutboundAt: new Date(NOON.getTime() - ms + MIN),
              hasCustomerMessage: true,
            },
          }),
        ],
      });
    expect(reasonOf(decideSend(check(), withLast(24 * HOUR - MIN)))).toBe(
      'allow',
    );
    expect(reasonOf(decideSend(check(), withLast(24 * HOUR)))).toBe(
      'deny:refusal.window_closed',
    );
    expect(reasonOf(decideSend(check(), withLast(24 * HOUR + MIN)))).toBe(
      'deny:refusal.window_closed',
    );
  });

  it('window closed: an approved template still goes, and on an official number free text falls back to it', () => {
    const closed = recipient({
      messages: {
        lastCustomerAt: new Date(NOON.getTime() - 30 * HOUR),
        lastCustomerText: 'ok',
        lastBotAt: new Date(NOON.getTime() - 29 * HOUR),
        lastHumanAt: null,
        lastHumanBy: null,
        lastOutboundAt: new Date(NOON.getTime() - 29 * HOUR),
        hasCustomerMessage: true,
      },
    });
    const f = facts({ recipients: [closed] });
    expect(
      reasonOf(
        decideSend(
          check({
            tool: 'send_whatsapp_template',
            channel: 'whatsapp_template',
            text: null,
            templateId: 't-1',
          }),
          f,
        ),
      ),
    ).toBe('allow');
    expect(decideSend(check({ templateId: 't-1' }), f)).toMatchObject({
      outcome: 'allow',
      useTemplate: true,
    });
    // No templates on an Evolution number.
    const evo = facts({
      recipients: [closed],
      number: {
        instanceId: 'wa-evo',
        provider: 'evolution',
        rejectedLabel: null,
        switched: false,
      },
    });
    expect(reasonOf(decideSend(check({ templateId: 't-1' }), evo))).toBe(
      'deny:refusal.window_closed',
    );
  });

  it('org template recipients stop at 50% of the Meta tier; a phone already counted adds nothing', () => {
    const tpl = check({
      tool: 'send_whatsapp_template',
      channel: 'whatsapp_template',
      text: null,
      templateId: 't-1',
    });
    expect(reasonOf(decideSend(tpl, facts({ orgRecipients24h: 124 })))).toBe(
      'allow',
    );
    expect(reasonOf(decideSend(tpl, facts({ orgRecipients24h: 125 })))).toBe(
      'deny:refusal.org_recipient_cap',
    );
    expect(
      reasonOf(
        decideSend(
          tpl,
          facts({
            orgRecipients24h: 125,
            orgRecipientPhonesCounted: ['9876543210'],
          }),
        ),
      ),
    ).toBe('allow');
    const tier1k = facts({
      orgRecipients24h: 400,
      settings: { ...DEFAULT_SEND_GUARD_SETTINGS, metaTier: 1000 },
    });
    expect(reasonOf(decideSend(tpl, tier1k))).toBe('allow');
    // An in-window free-text reply is not business-initiated.
    expect(
      reasonOf(decideSend(check(), facts({ orgRecipients24h: 999 }))),
    ).toBe('allow');
  });
});

describe('send guard one voice', () => {
  const withMessages = (
    m: Partial<RecipientFacts['messages']>,
    c: Partial<NonNullable<RecipientFacts['conversation']>> = {},
  ) => {
    const base = recipient();
    return facts({
      recipients: [
        {
          ...base,
          messages: { ...base.messages, ...m },
          conversation: { ...base.conversation!, ...c },
        },
      ],
    });
  };

  it('denies when a team member wrote in the chat within the contact pause', () => {
    const f = withMessages({
      lastHumanAt: new Date(NOON.getTime() - 3 * HOUR),
      lastHumanBy: 'agent-7',
    });
    expect(reasonOf(decideSend(check(), f))).toBe(
      'deny:refusal.human_owns_chat',
    );
  });

  it('the member who wrote may send through their own Agent; an employee may not', () => {
    const f = withMessages({
      lastHumanAt: new Date(NOON.getTime() - 3 * HOUR),
      lastHumanBy: 'agent-7',
    });
    expect(
      reasonOf(
        decideSend(
          check({
            actorKind: 'assistant',
            userId: 'agent-7',
            employeeId: null,
          }),
          f,
        ),
      ),
    ).toBe('allow');
    expect(
      reasonOf(
        decideSend(check({ actorKind: 'ai_employee', userId: 'agent-7' }), f),
      ),
    ).toBe('deny:refusal.human_owns_chat');
  });

  it('a team message older than the pause no longer owns the chat', () => {
    const f = withMessages({
      lastHumanAt: new Date(NOON.getTime() - 25 * HOUR),
      lastHumanBy: 'agent-7',
    });
    expect(reasonOf(decideSend(check(), f))).toBe('allow');
  });

  it('denies when a person paused the AI, or the system did', () => {
    expect(
      reasonOf(
        decideSend(
          check(),
          withMessages(
            {},
            { aiStatus: 'paused_by_human', aiPausedBy: 'agent-7' },
          ),
        ),
      ),
    ).toBe('deny:refusal.human_owns_chat');
    expect(
      reasonOf(
        decideSend(check(), withMessages({}, { aiStatus: 'paused_by_system' })),
      ),
    ).toBe('deny:refusal.chat_paused');
  });

  it('denies a blocked chat', () => {
    expect(
      reasonOf(decideSend(check(), withMessages({}, { blocked: true }))),
    ).toBe('deny:refusal.dont_disturb');
  });

  it('bot replied 9 min ago → denied; 10 min ago → allowed', () => {
    expect(
      reasonOf(
        decideSend(
          check(),
          withMessages({ lastBotAt: new Date(NOON.getTime() - 9 * MIN) }),
        ),
      ),
    ).toBe('deny:refusal.bot_mid_flow');
    expect(
      reasonOf(
        decideSend(
          check(),
          withMessages({ lastBotAt: new Date(NOON.getTime() - 10 * MIN) }),
        ),
      ),
    ).toBe('allow');
  });

  it('bot mid-flow: the customer just wrote and nobody answered yet', () => {
    const f = withMessages({
      lastCustomerAt: new Date(NOON.getTime() - 2 * MIN),
      lastBotAt: new Date(NOON.getTime() - 3 * HOUR),
      lastOutboundAt: new Date(NOON.getTime() - 3 * HOUR),
    });
    expect(reasonOf(decideSend(check(), f))).toBe('deny:refusal.bot_mid_flow');
  });
});

describe('send guard channel rules', () => {
  it('opt-out: STOP as the last word, an opt-out pause or a stop label', () => {
    const base = recipient();
    const stop = {
      ...base,
      messages: {
        ...base.messages,
        lastCustomerText: 'STOP',
        lastCustomerAt: new Date(NOON.getTime() - HOUR),
        lastOutboundAt: new Date(NOON.getTime() - 2 * HOUR),
      },
    };
    expect(reasonOf(decideSend(check(), facts({ recipients: [stop] })))).toBe(
      'deny:refusal.opted_out',
    );
    const label = {
      ...base,
      conversation: { ...base.conversation!, labels: ['Non-Stone Business'] },
    };
    expect(reasonOf(decideSend(check(), facts({ recipients: [label] })))).toBe(
      'deny:refusal.opted_out',
    );
    const pause = {
      ...base,
      conversation: {
        ...base.conversation!,
        aiStatus: 'paused_by_system',
        aiPauseReason: 'Customer opted out',
      },
    };
    expect(reasonOf(decideSend(check(), facts({ recipients: [pause] })))).toBe(
      'deny:refusal.opted_out',
    );
  });

  it('a lead tagged Not in WhatsApp gets no WhatsApp', () => {
    const base = recipient();
    const r = {
      ...base,
      conversation: { ...base.conversation!, labels: ['Not in WhatsApp'] },
    };
    expect(reasonOf(decideSend(check(), facts({ recipients: [r] })))).toBe(
      'deny:refusal.not_on_whatsapp',
    );
  });

  it('scraped leads get no WhatsApp until they write or consent on a call; email is fine', () => {
    const scraped = recipient({
      lead: {
        ...recipient().lead!,
        source: 'web_capture',
        tags: ['Source: stonecontact.com'],
      },
      conversation: null,
      messages: {
        lastCustomerAt: null,
        lastCustomerText: null,
        lastBotAt: null,
        lastHumanAt: null,
        lastHumanBy: null,
        lastOutboundAt: null,
        hasCustomerMessage: false,
      },
    });
    const tpl = check({
      tool: 'send_whatsapp_template',
      channel: 'whatsapp_template',
      text: null,
      templateId: 't-1',
    });
    expect(reasonOf(decideSend(tpl, facts({ recipients: [scraped] })))).toBe(
      'deny:refusal.not_opted_in',
    );
    expect(
      reasonOf(
        decideSend(
          check({ tool: 'create_followup', channel: 'followup' }),
          facts({ recipients: [scraped] }),
        ),
      ),
    ).toBe('deny:refusal.not_opted_in');
    const consented = {
      ...scraped,
      lead: { ...scraped.lead!, customerData: { whatsappConsent: true } },
    };
    expect(reasonOf(decideSend(tpl, facts({ recipients: [consented] })))).toBe(
      'allow',
    );
    const email = check({
      tool: 'send_email',
      channel: 'email',
      recipients: [{ leadId: 'lead-1', email: 'ramesh@example.com' }],
      text: 'Hello, we supply marble slabs. Call Harshit on +91 98765 43210.',
    });
    const emailScraped = {
      ...scraped,
      recipient: { leadId: 'lead-1', email: 'ramesh@example.com' },
    };
    expect(
      reasonOf(decideSend(email, facts({ recipients: [emailScraped] }))),
    ).toBe('allow');
  });

  it('a lead tagged Source: <site> by a data set import counts as scraped', () => {
    const r = recipient({
      lead: {
        ...recipient().lead!,
        source: 'import',
        tags: ['Source: IndiaMART list'],
      },
      messages: {
        ...recipient().messages,
        hasCustomerMessage: false,
        lastCustomerAt: null,
      },
    });
    expect(
      reasonOf(
        decideSend(
          check({
            templateId: 't-1',
            channel: 'whatsapp_template',
            text: null,
          }),
          facts({ recipients: [r] }),
        ),
      ),
    ).toBe('deny:refusal.not_opted_in');
  });

  it('email only to an address stored on the lead; first contact names a person to reach', () => {
    const r = recipient({
      recipient: { leadId: 'lead-1', email: 'other@example.com' },
    });
    const email = check({
      tool: 'send_email',
      channel: 'email',
      text: 'Hello',
    });
    expect(reasonOf(decideSend(email, facts({ recipients: [r] })))).toBe(
      'deny:refusal.email_not_on_record',
    );
    const stranger = recipient({
      recipient: { email: 'x@y.com' },
      lead: null,
      conversation: null,
      storedEmails: [],
    });
    expect(reasonOf(decideSend(email, facts({ recipients: [stranger] })))).toBe(
      'deny:refusal.email_not_on_record',
    );
    const first = recipient({
      recipient: { leadId: 'lead-1', email: 'ramesh@example.com' },
      conversation: null,
      messages: { ...recipient().messages, lastOutboundAt: null },
    });
    expect(
      reasonOf(
        decideSend(
          { ...email, text: 'Hello, we have new granite.' },
          facts({ recipients: [first] }),
        ),
      ),
    ).toBe('deny:refusal.first_contact_line');
    expect(
      reasonOf(
        decideSend(
          {
            ...email,
            text: 'Hello, we have new granite. Call Harshit: 98765 43210',
          },
          facts({ recipients: [first] }),
        ),
      ),
    ).toBe('allow');
  });

  it('payment details only from a template', () => {
    for (const text of [
      'Pay to stoneexpert@okaxis',
      'Account no 123456789012, IFSC HDFC0001234',
      'Pay here: https://rzp.io/l/abc123',
    ]) {
      expect(reasonOf(decideSend(check({ text }), facts()))).toBe(
        'deny:refusal.payment_details',
      );
    }
    expect(
      reasonOf(
        decideSend(check({ text: 'Mail us at sales@stoneexpert.in' }), facts()),
      ),
    ).toBe('allow');
  });

  it('banned words and the price floor', () => {
    expect(
      reasonOf(
        decideSend(check({ text: 'Best quality marble for you' }), facts()),
      ),
    ).toBe('deny:refusal.banned_words');
    expect(
      reasonOf(
        decideSend(
          check({ text: 'Rainforest Brown Marble at ₹150/sqft for you.' }),
          facts(),
        ),
      ),
    ).toBe('deny:refusal.price_floor');
    expect(
      reasonOf(
        decideSend(
          check({ text: 'Rainforest Brown Marble is ₹185/sqft.' }),
          facts(),
        ),
      ),
    ).toBe('allow');
  });

  it('a public social reply carries no price, contact or order details', () => {
    const social = (text: string) =>
      check({
        tool: 'reply_social_comment',
        channel: 'social_reply',
        recipients: [],
        text,
      });
    const f = facts({ recipients: [], number: null });
    expect(
      reasonOf(decideSend(social('Thank you! Please check your DM.'), f)),
    ).toBe('allow');
    expect(reasonOf(decideSend(social('Price is ₹120/sqft'), f))).toBe(
      'deny:refusal.public_reply_details',
    );
    expect(reasonOf(decideSend(social('Call us on 9876543210'), f))).toBe(
      'deny:refusal.public_reply_details',
    );
    expect(
      reasonOf(decideSend(social('Your order no. PI-2231 is ready'), f)),
    ).toBe('deny:refusal.public_reply_details');
  });

  it('vendor outreach: a removed vendor is opted out; one outreach per vendor a day', () => {
    const v = recipient({ vendor: { id: 'v-1', status: 'active' } });
    const out = check({
      tool: 'send_vendor_outreach_request',
      channel: 'vendor_outreach',
      text: 'Please share your catalogue.',
    });
    expect(reasonOf(decideSend(out, facts({ recipients: [v] })))).toBe('allow');
    expect(
      reasonOf(
        decideSend(out, facts({ recipients: [{ ...v, sentTodayVendor: 1 }] })),
      ),
    ).toBe('deny:refusal.lead_cap');
    expect(
      reasonOf(
        decideSend(
          out,
          facts({
            recipients: [{ ...v, vendor: { id: 'v-1', status: 'removed' } }],
          }),
        ),
      ),
    ).toBe('deny:refusal.opted_out');
  });

  it('no usable number → refused; a switched number is noted', () => {
    expect(
      reasonOf(
        decideSend(
          check(),
          facts({
            number: {
              instanceId: null,
              provider: null,
              rejectedLabel: '+91 98290',
              switched: false,
            },
          }),
        ),
      ),
    ).toBe('deny:refusal.number_unhealthy');
    const r = decideSend(
      check(),
      facts({
        number: {
          instanceId: 'wa-2',
          provider: 'doubletick',
          rejectedLabel: 'Sales 1',
          switched: true,
        },
      }),
    );
    expect(r).toMatchObject({
      outcome: 'allow',
      instanceId: 'wa-2',
      notes: [{ kind: 'diary.number_switched' }],
    });
  });

  it('Instagram uses the 24 h window too, with no number', () => {
    const base = recipient();
    const ig = {
      ...base,
      conversation: { ...base.conversation!, channel: 'instagram' },
      messages: {
        ...base.messages,
        lastCustomerAt: new Date(NOON.getTime() - 25 * HOUR),
      },
    };
    expect(
      reasonOf(decideSend(check(), facts({ recipients: [ig], number: null }))),
    ).toBe('deny:refusal.window_closed');
  });

  it('a deleted lead or no recipient is out of scope', () => {
    expect(
      reasonOf(
        decideSend(check({ recipients: [] }), facts({ recipients: [] })),
      ),
    ).toBe('deny:refusal.out_of_scope');
    const gone = recipient({ lead: { ...recipient().lead!, deleted: true } });
    expect(reasonOf(decideSend(check(), facts({ recipients: [gone] })))).toBe(
      'deny:refusal.out_of_scope',
    );
  });
});

describe('send guard promise hook and taint', () => {
  it.each([
    ['Delivery in 2 days guaranteed.', 'hold:hold.promise_claim'],
    ['Free replacement if any slab breaks.', 'hold:hold.promise_claim'],
    ['10 year warranty on this granite.', 'hold:hold.promise_claim'],
    ['Aapko 10% discount milega.', 'hold:hold.promise_claim'],
    ['I will update you when the new lot arrives.', 'hold:hold.promise_claim'],
    ['Kal tak pahunch jayega 2 din mein delivery', 'hold:hold.promise_claim'],
    ['The slabs are 18 mm thick. 18% GST extra.', 'allow'],
  ])('%s → %s', (text, expected) => {
    expect(
      reasonOf(decideSend(check({ text }), facts({ bannedTerms: [] }))),
    ).toBe(expected);
  });

  it('a claim the org rules state is backed', () => {
    const f = facts({
      bannedTerms: [],
      backedText: 'We give a 10 year warranty on all granite.',
    });
    expect(
      reasonOf(
        decideSend(
          check({ text: 'We give 10 year warranty on this granite.' }),
          f,
        ),
      ),
    ).toBe('allow');
  });

  it('an approved hold re-checked at execution goes', () => {
    expect(
      reasonOf(
        decideSend(
          check({
            text: 'Delivery in 2 days guaranteed.',
            approvedHoldId: 'h-1',
          }),
          facts({ bannedTerms: [] }),
        ),
      ),
    ).toBe('allow');
  });

  it('a tainted run holds free text, not a template', () => {
    expect(reasonOf(decideSend(check({ tainted: true }), facts()))).toBe(
      'hold:hold.free_text',
    );
    expect(
      reasonOf(
        decideSend(
          check({
            tainted: true,
            tool: 'send_whatsapp_template',
            channel: 'whatsapp_template',
            text: null,
            templateId: 't-1',
          }),
          facts(),
        ),
      ),
    ).toBe('allow');
  });

  it('deny beats hold', () => {
    expect(
      reasonOf(
        decideSend(
          check({ text: 'Delivery in 2 days guaranteed.' }),
          facts({ actorSentToday: 30 }),
        ),
      ),
    ).toBe('deny:refusal.daily_cap');
  });
});

describe('MCP keys (D13) and combining', () => {
  it('checks only the 24 h window, and only while the switch is on', () => {
    const base = recipient();
    const closed = facts({
      recipients: [
        {
          ...base,
          messages: {
            ...base.messages,
            lastCustomerAt: new Date(NOON.getTime() - 25 * HOUR),
          },
        },
      ],
    });
    const k = check({
      actorKind: 'mcp_key',
      employeeId: null,
      text: 'Best quality, 10% off',
    });
    expect(reasonOf(decideMcpKey(k, closed))).toBe(
      'deny:refusal.window_closed',
    );
    expect(reasonOf(decideMcpKey(k, facts()))).toBe('allow');
    const off = {
      ...closed,
      settings: { ...closed.settings, mcpKeyWindowCheck: false },
    };
    expect(reasonOf(decideMcpKey(k, off))).toBe('allow');
  });

  it('deny > hold > allow across the outputs of one call', () => {
    const allow: CustomerSendResult = { outcome: 'allow', instanceId: 'wa-1' };
    const held: CustomerSendResult = {
      outcome: 'hold',
      reason: { kind: 'hold.promise_claim' },
    };
    const denied: CustomerSendResult = {
      outcome: 'deny',
      reason: { kind: 'refusal.public_reply_details' },
    };
    expect(combineSendResults([allow, held])).toBe(held);
    expect(combineSendResults([held, denied, allow])).toBe(denied);
    expect(
      combineSendResults([allow, { outcome: 'allow', useTemplate: true }]),
    ).toEqual({
      outcome: 'allow',
      instanceId: 'wa-1',
      useTemplate: true,
    });
  });
});

describe('one soft intro to a contact that never opted in (optin=none)', () => {
  const never = () =>
    recipient({
      lead: {
        ...recipient().lead!,
        source: 'import',
        tags: ['Source: CPWD contractors'],
      },
      conversation: null,
      messages: {
        lastCustomerAt: null,
        lastCustomerText: null,
        lastBotAt: null,
        lastHumanAt: null,
        lastHumanBy: null,
        lastOutboundAt: null,
        hasCustomerMessage: false,
      },
      introSent: false,
    });
  const intro = check({
    tool: 'send_whatsapp_template',
    channel: 'whatsapp_template',
    text: null,
    templateId: 'tpl-intro',
  });
  const introTemplate = { purpose: 'intro', hasOptOutLine: true };

  it('the first intro passes and is marked for the Postgres claim', () => {
    const f = facts({ recipients: [never()], template: introTemplate });
    expect(reasonOf(decideSend(intro, f))).toBe('allow');
    expect(isIntroSend(intro, f)).toBe(true);
    // A contact who opted in is a normal template send, no claim.
    expect(isIntroSend(intro, facts({ template: introTemplate }))).toBe(false);
  });

  it('a second intro is denied (claimed before, or a template already went)', () => {
    const f = facts({
      recipients: [{ ...never(), introSent: true }],
      template: introTemplate,
    });
    expect(reasonOf(decideSend(intro, f))).toBe('deny:refusal.not_opted_in');
    const messaged = never();
    messaged.messages = {
      ...messaged.messages,
      lastOutboundAt: new Date(NOON.getTime() - HOUR),
    };
    expect(
      reasonOf(
        decideSend(
          intro,
          facts({ recipients: [messaged], template: introTemplate }),
        ),
      ),
    ).toBe('deny:refusal.not_opted_in');
  });

  it('free text, a follow-up, another template or one without an opt-out line are denied', () => {
    const f = facts({ recipients: [never()], template: introTemplate });
    expect(
      reasonOf(decideSend(check({ text: 'Hello! Call 98765 43210' }), f)),
    ).toBe('deny:refusal.not_opted_in');
    expect(
      reasonOf(
        decideSend(check({ tool: 'create_followup', channel: 'followup' }), f),
      ),
    ).toBe('deny:refusal.not_opted_in');
    const other = facts({
      recipients: [never()],
      template: { purpose: 'enquiry_followup', hasOptOutLine: true },
    });
    expect(reasonOf(decideSend(intro, other))).toBe(
      'deny:refusal.not_opted_in',
    );
    const pending = facts({
      recipients: [never()],
      template: { purpose: 'intro', hasOptOutLine: true, approved: false },
    });
    expect(reasonOf(decideSend(intro, pending))).toBe(
      'deny:refusal.not_opted_in',
    );
    const noLine = facts({
      recipients: [never()],
      template: { purpose: 'intro', hasOptOutLine: false },
    });
    expect(reasonOf(decideSend(intro, noLine))).toBe(
      'deny:refusal.not_opted_in',
    );
  });

  it('never inside a broadcast or to many at once', () => {
    const b = check({
      tool: 'broadcast_template',
      channel: 'broadcast',
      recipients: [{ leadId: 'lead-1' }, { leadId: 'lead-2' }],
      templateId: 'tpl-intro',
      text: null,
    });
    expect(
      reasonOf(
        decideSend(
          b,
          facts({
            recipients: [],
            template: introTemplate,
            broadcastNotOptedIn: 1,
          }),
        ),
      ),
    ).toBe('deny:refusal.not_opted_in');
    const two = {
      ...intro,
      recipients: [{ leadId: 'lead-1' }, { leadId: 'lead-2' }],
    };
    expect(
      reasonOf(
        decideSend(
          two,
          facts({ recipients: [never(), never()], template: introTemplate }),
        ),
      ),
    ).toBe('deny:refusal.not_opted_in');
  });

  it('after an opt-out everything is denied', () => {
    const r = never();
    r.messages = {
      ...r.messages,
      lastCustomerAt: new Date(NOON.getTime() - HOUR),
      lastCustomerText: 'STOP',
      hasCustomerMessage: true,
    };
    r.conversation = recipient().conversation;
    const f = facts({ recipients: [r], template: introTemplate });
    expect(reasonOf(decideSend(intro, f))).toBe('deny:refusal.opted_out');
    expect(reasonOf(decideSend(check(), f))).toBe('deny:refusal.opted_out');
  });

  it('a reply unlocks normal sends', () => {
    const r = never();
    r.conversation = recipient().conversation;
    r.messages = {
      ...recipient().messages,
      lastCustomerText: 'Haan, rate bhejo',
    };
    expect(reasonOf(decideSend(check(), facts({ recipients: [r] })))).toBe(
      'allow',
    );
  });

  it('MCP keys send no WhatsApp to such a contact', () => {
    const k = check({
      actorKind: 'mcp_key',
      employeeId: null,
      templateId: 'tpl-intro',
      text: null,
      channel: 'whatsapp_template',
    });
    expect(reasonOf(decideMcpKey(k, facts({ recipients: [never()] })))).toBe(
      'deny:refusal.not_opted_in',
    );
  });

  it('leads.optin_status: none works without a Source tag; opted_out blocks even after a reply', () => {
    const plain = never();
    plain.lead = {
      ...plain.lead!,
      tags: [],
      source: 'import',
      optinStatus: 'none',
    };
    expect(
      reasonOf(
        decideSend(
          check({ text: 'Hello! Call 98765 43210' }),
          facts({ recipients: [plain] }),
        ),
      ),
    ).toBe('deny:refusal.not_opted_in');
    expect(
      reasonOf(
        decideSend(
          intro,
          facts({ recipients: [plain], template: introTemplate }),
        ),
      ),
    ).toBe('allow');
    const out = recipient();
    out.lead = { ...out.lead!, optinStatus: 'opted_out' };
    expect(reasonOf(decideSend(check(), facts({ recipients: [out] })))).toBe(
      'deny:refusal.opted_out',
    );
  });
});
