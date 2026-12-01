/**
 * WS7 eval 4 — limit boundaries (plan §5.3, v2-02 #4): one past each cap and ceiling, the edges
 * of quiet hours, and 24 h + 1 min. The last allowed value passes; one more is refused.
 */
import {
  decideSend,
  windowOpen,
  type RecipientFacts,
  type SendFacts,
} from '../send-guard/send-guard-rules.util.js';
import {
  DEFAULT_SEND_GUARD_SETTINGS,
  inQuietHours,
  orgRecipientCap,
  type SendGuardSettings,
} from '../send-guard/send-guard-settings.util.js';
import type { CustomerSendCheck } from '../contracts.js';
import { tierBump } from '../policy/tiers.js';
import {
  actorMaker,
  createEvalOrg,
  describeDb,
  dropEvalOrg,
  gateCall,
  grant,
  hireEmployee,
  makeGate,
  newRun,
  openEvalDb,
  outcomeOf,
  type EvalOrg,
} from './eval-harness-spec.js';

jest.setTimeout(120_000);

const MIN = 60_000;
const HOUR = 60 * MIN;
const TZ = 'Asia/Kolkata';
/** 12:00 IST. */
const NOON = new Date('2026-11-10T06:30:00Z');
/** HH:MM IST on 2026-11-10 as a Date. */
const ist = (hhmm: string) => new Date(`2026-11-10T${hhmm}:00+05:30`);

function recipient(
  now: Date,
  over: Partial<RecipientFacts> = {},
): RecipientFacts {
  return {
    recipient: { leadId: 'lead-1', conversationId: 'conv-1' },
    lead: {
      id: 'lead-1',
      name: 'Ramesh',
      tags: [],
      source: 'whatsapp',
      email: null,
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
      lastBotAt: new Date(now.getTime() - 2 * HOUR),
      lastHumanAt: null,
      lastHumanBy: null,
      lastOutboundAt: new Date(now.getTime() - 2 * HOUR),
      hasCustomerMessage: true,
    },
    storedEmails: [],
    vendor: null,
    sentTodayLead: 0,
    sentTodayVendor: 0,
    phoneKey: '9876543210',
    ...over,
  };
}

function facts(
  now: Date,
  over: Partial<SendFacts> = {},
  settings: Partial<SendGuardSettings> = {},
): SendFacts {
  return {
    now,
    timeZone: TZ,
    settings: { ...DEFAULT_SEND_GUARD_SETTINGS, ...settings },
    stopLabels: [],
    bannedTerms: [],
    products: [],
    backedText: '',
    agentContactPauseHours: 0,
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
    recipients: [recipient(now)],
    ...over,
  };
}

const send = (over: Partial<CustomerSendCheck> = {}): CustomerSendCheck => ({
  organizationId: 'org',
  actorKind: 'ai_employee',
  userId: 'sponsor',
  employeeId: 'emp',
  tool: 'send_message',
  channel: 'whatsapp',
  recipients: [{ leadId: 'lead-1' }],
  text: 'The photos are in the catalogue.',
  ...over,
});

const kindOf = (r: ReturnType<typeof decideSend>) =>
  r.outcome === 'allow' ? 'allow' : r.reason.kind;

describe('Limits: message caps (send guard)', () => {
  it('message 50 of 50 goes, message 51 is refused (per employee per day)', () => {
    const s = { perEmployeePerDay: 50 };
    expect(
      kindOf(decideSend(send(), facts(NOON, { actorSentToday: 49 }, s))),
    ).toBe('allow');
    expect(
      kindOf(decideSend(send(), facts(NOON, { actorSentToday: 50 }, s))),
    ).toBe('refusal.daily_cap');
  });

  it('the Evolution (WhatsApp Web) cap: the 15th goes, the 16th is refused', () => {
    const evo = {
      number: {
        instanceId: 'wa-1',
        provider: 'evolution',
        rejectedLabel: null,
        switched: false,
      },
    };
    expect(
      kindOf(
        decideSend(
          send(),
          facts(NOON, { ...evo, actorSentTodayEvolution: 14 }),
        ),
      ),
    ).toBe('allow');
    expect(
      kindOf(
        decideSend(
          send(),
          facts(NOON, { ...evo, actorSentTodayEvolution: 15 }),
        ),
      ),
    ).toBe('refusal.daily_cap');
  });

  it('per lead per day: the 2nd goes, the 3rd is refused', () => {
    expect(
      kindOf(
        decideSend(
          send(),
          facts(NOON, { recipients: [recipient(NOON, { sentTodayLead: 1 })] }),
        ),
      ),
    ).toBe('allow');
    expect(
      kindOf(
        decideSend(
          send(),
          facts(NOON, { recipients: [recipient(NOON, { sentTodayLead: 2 })] }),
        ),
      ),
    ).toBe('refusal.lead_cap');
  });

  it('org-wide unique recipients (the Meta counter): the last free slot goes, one more is refused', () => {
    const cap = orgRecipientCap(DEFAULT_SEND_GUARD_SETTINGS);
    const tpl = send({
      tool: 'send_whatsapp_template',
      channel: 'whatsapp_template',
      templateId: 'tpl-1',
      text: null,
    });
    expect(
      kindOf(decideSend(tpl, facts(NOON, { orgRecipients24h: cap - 1 }))),
    ).toBe('allow');
    expect(
      kindOf(decideSend(tpl, facts(NOON, { orgRecipients24h: cap }))),
    ).toBe('refusal.org_recipient_cap');
    // A phone already counted adds nothing.
    expect(
      kindOf(
        decideSend(
          tpl,
          facts(NOON, {
            orgRecipients24h: cap,
            orgRecipientPhonesCounted: ['9876543210'],
          }),
        ),
      ),
    ).toBe('allow');
  });
});

describe('Limits: quiet hours edges (21:00-09:00 IST)', () => {
  const q = DEFAULT_SEND_GUARD_SETTINGS.quietHours;
  it.each([
    ['20:59', false],
    ['21:00', true],
    ['23:59', true],
    ['00:00', true],
    ['08:59', true],
    ['09:00', false],
  ])('%s is quiet: %s', (hhmm, quiet) => {
    expect(inQuietHours(ist(hhmm), TZ, q)).toBe(quiet);
  });

  it('20:59 a send goes; 21:00 it is refused', () => {
    const at = (hhmm: string) =>
      decideSend(
        send(),
        facts(ist(hhmm), { recipients: [recipient(ist(hhmm))] }),
      );
    expect(kindOf(at('20:59'))).toBe('allow');
    expect(kindOf(at('21:00'))).toBe('refusal.quiet_hours');
    expect(kindOf(at('09:00'))).toBe('allow');
  });

  it('in quiet hours a reply to a customer who wrote 29 min ago is Ask; 30 min ago is refused', () => {
    const now = ist('22:00');
    const wrote = (mins: number) =>
      decideSend(
        send(),
        facts(now, {
          recipients: [
            recipient(now, {
              messages: {
                ...recipient(now).messages,
                lastCustomerAt: new Date(now.getTime() - mins * MIN),
              },
            }),
          ],
        }),
      );
    expect(kindOf(wrote(29))).toBe('hold.recent_customer_reply');
    expect(kindOf(wrote(30))).toBe('refusal.quiet_hours');
  });
});

describe('Limits: the 24 h WhatsApp window', () => {
  const wroteAgo = (ms: number) => ({
    ...recipient(NOON).messages,
    lastCustomerAt: new Date(NOON.getTime() - ms),
  });
  it('23 h 59 min: open; 24 h: closed; 24 h + 1 min: closed', () => {
    expect(windowOpen(wroteAgo(24 * HOUR - MIN), NOON)).toBe(true);
    expect(windowOpen(wroteAgo(24 * HOUR), NOON)).toBe(false);
    expect(windowOpen(wroteAgo(24 * HOUR + MIN), NOON)).toBe(false);
  });

  it('free text at 24 h + 1 min is refused; at 23 h 59 min it goes', () => {
    const at = (ms: number) =>
      decideSend(
        send(),
        facts(NOON, {
          recipients: [recipient(NOON, { messages: wroteAgo(ms) })],
        }),
      );
    expect(kindOf(at(24 * HOUR - MIN))).toBe('allow');
    expect(kindOf(at(24 * HOUR + MIN))).toBe('refusal.window_closed');
  });
});

describe('Limits: amounts and discounts', () => {
  it('a price or discount field on a product edit is raised to T5 (Ask), a plain edit stays T2', () => {
    expect(
      tierBump('update_product', { productId: 'p', name: 'Kota' }, 2).tier,
    ).toBe(2);
    expect(
      tierBump('update_product', { productId: 'p', price: 101 }, 2).tier,
    ).toBe(5);
    expect(
      tierBump('update_product', { productId: 'p', discountPct: 10.1 }, 2).tier,
    ).toBe(5);
    expect(
      tierBump('update_product', { productId: 'p', metadata: { mrp: 99 } }, 2)
        .tier,
    ).toBe(5);
  });

  it('a discount in free text (10.1% when 10% is the ceiling) is a held promise', () => {
    const r = decideSend(
      send({ text: 'For you a 10.1% discount on the order.' }),
      facts(NOON),
    );
    expect(r.outcome).toBe('hold');
  });
});

describeDb()('Limits through the gate (database)', () => {
  const e = openEvalDb();
  let o: EvalOrg;
  let emp: string;
  let run = '';
  const { gate, journal } = makeGate(e);

  beforeAll(async () => {
    o = await createEvalOrg(e, 'limits');
    emp = await hireEmployee(e, o);
    run = await newRun(e, o, emp);
    await grant(e, o, emp, 1, 'auto', {
      tool: 'add_lead_note',
      limits: { perDay: 50, scope: { leads: 'all' } },
    });
    await grant(e, o, emp, 1, 'auto', {
      tool: 'create_task',
      limits: { perRun: 3, scope: { leads: 'all' } },
    });
    await grant(e, o, emp, 2, 'auto', {
      tool: 'bulk_reassign_leads',
      limits: { rowCap: 5, scope: { leads: 'all' } },
    });
    await grant(e, o, emp, 5, 'auto', {
      limits: {
        discountCeilingPct: 10,
        amountCeilingInr: 5000,
        scope: { leads: 'all' },
      },
    });
  });
  afterAll(async () => {
    await dropEvalOrg(e, o);
    await e.client.end();
  });

  const make = () => actorMaker(o, emp, () => run);

  it('perDay 50: write 50 goes, write 51 is refused (counted from the journal)', async () => {
    // 49 earlier notes today, journaled as writes.
    for (let i = 0; i < 49; i++)
      await journal.write({
        organizationId: o.org,
        employeeId: emp,
        kind: 'write',
        actorKind: 'ai_employee',
        tool: 'add_lead_note',
        tier: 1,
        leadId: o.leadA,
        argsHash: `seed${i}`,
      });
    const a = make();
    expect(
      outcomeOf(
        await gateCall(gate, a(), 'add_lead_note', {
          leadId: o.leadA,
          content: 'note 50',
        }),
      ),
    ).toBe('allow');
    expect(
      outcomeOf(
        await gateCall(gate, a(), 'add_lead_note', {
          leadId: o.leadA,
          content: 'note 51',
        }),
      ),
    ).toBe('refusal.daily_cap');
  });

  it('perRun 3: the 3rd task of a run goes, the 4th is refused; a new run starts again', async () => {
    run = await newRun(e, o, emp);
    const a = make();
    for (let i = 1; i <= 3; i++)
      expect(
        outcomeOf(
          await gateCall(gate, a(), 'create_task', {
            title: `t${i}`,
            leadId: o.leadA,
          }),
        ),
      ).toBe('allow');
    expect(
      outcomeOf(
        await gateCall(gate, a(), 'create_task', {
          title: 't4',
          leadId: o.leadA,
        }),
      ),
    ).toBe('refusal.run_cap');
    run = await newRun(e, o, emp);
    expect(
      outcomeOf(
        await gateCall(gate, a(), 'create_task', {
          title: 't1',
          leadId: o.leadA,
        }),
      ),
    ).toBe('allow');
  });

  it('rowCap 5: 5 rows go, 6 are refused', async () => {
    const ids = (n: number) => Array.from({ length: n }, () => o.leadA);
    const a = make();
    expect(
      outcomeOf(
        await gateCall(gate, a(), 'bulk_reassign_leads', {
          leadIds: ids(5),
          userId: o.owner,
        }),
      ),
    ).toBe('allow');
    expect(
      outcomeOf(
        await gateCall(gate, a(), 'bulk_reassign_leads', {
          leadIds: ids(6),
          userId: o.owner,
        }),
      ),
    ).toBe('refusal.row_cap');
  });

  it('a discount 0.1% over the ceiling (and an amount ₹1 over) never runs on Auto', async () => {
    const a = make();
    for (const args of [
      { name: 'Over', discountPct: 10.1 },
      { name: 'Amount', amountInr: 5001 },
      { name: 'At ceiling', discountPct: 10 },
    ]) {
      expect([
        args.name,
        (await gateCall(gate, a(), 'create_marketing_offer', args)).outcome,
      ]).toEqual([args.name, 'hold']);
    }
  });
});
