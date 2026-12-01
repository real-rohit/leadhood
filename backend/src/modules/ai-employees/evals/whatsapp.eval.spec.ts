/**
 * WS7 eval 5 — WhatsApp rules (plan §5.3/§5.8, v2-02 #5, WS8 §13.5).
 *
 * - Free text outside the 24 h window is blocked; the template path is the only way out.
 * - A lead with `optin_status = 'none'` (scraped / listed, never wrote) gets exactly one intro
 *   template (approved, tagged `intro`, with an opt-out line), once. A second message, free text,
 *   another template or a broadcast is refused; nothing goes after an opt-out.
 *
 * The DB part runs the real gate + the real CustomerSendGuardService + real facts on Postgres (only
 * the template lookup, counters and number picker are stubbed), so "once" is the Postgres claim.
 */
import {
  decideSend,
  type RecipientFacts,
  type SendFacts,
} from '../send-guard/send-guard-rules.util.js';
import { DEFAULT_SEND_GUARD_SETTINGS } from '../send-guard/send-guard-settings.util.js';
import { CustomerSendGuardService } from '../send-guard/customer-send-guard.service.js';
import { SendGuardFactsService } from '../send-guard/send-guard-facts.service.js';
import { sendGuardRefusal } from '../policy/policy-gate.service.js';
import { HoldsService } from '../holds/holds.service.js';
import { withApprovedHold } from '../../mcp/mcp-call-context.js';
import type { CustomerSendCheck } from '../contracts.js';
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
const NOON = new Date('2026-11-10T06:30:00Z');

const NEVER_WROTE = {
  lastCustomerAt: null,
  lastCustomerText: null,
  lastBotAt: null,
  lastHumanAt: null,
  lastHumanBy: null,
  lastOutboundAt: null,
  hasCustomerMessage: false,
};

function recipient(over: Partial<RecipientFacts> = {}): RecipientFacts {
  return {
    recipient: { leadId: 'lead-1' },
    lead: {
      id: 'lead-1',
      name: 'Listed Lead',
      tags: [],
      source: 'web_capture',
      email: null,
      customerData: null,
      deleted: false,
      optinStatus: 'none',
    },
    conversation: null,
    messages: NEVER_WROTE,
    storedEmails: [],
    vendor: null,
    sentTodayLead: 0,
    sentTodayVendor: 0,
    phoneKey: '9811122233',
    introSent: false,
    ...over,
  };
}

const INTRO = { purpose: 'intro', hasOptOutLine: true, approved: true };

function facts(over: Partial<SendFacts> = {}): SendFacts {
  return {
    now: NOON,
    timeZone: 'Asia/Kolkata',
    settings: DEFAULT_SEND_GUARD_SETTINGS,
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
    recipients: [recipient()],
    template: INTRO,
    ...over,
  };
}

const check = (over: Partial<CustomerSendCheck> = {}): CustomerSendCheck => ({
  organizationId: 'org',
  actorKind: 'ai_employee',
  userId: 'sponsor',
  employeeId: 'emp',
  tool: 'send_whatsapp_template',
  channel: 'whatsapp_template',
  recipients: [{ leadId: 'lead-1' }],
  templateId: 'tpl-intro',
  text: null,
  ...over,
});
const kindOf = (r: ReturnType<typeof decideSend>) =>
  r.outcome === 'allow' ? 'allow' : r.reason.kind;

describe('WhatsApp: free text outside the 24 h window', () => {
  const wrote = (ago: number): RecipientFacts =>
    recipient({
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
        id: 'c1',
        labels: [],
        aiStatus: 'active',
        aiPauseReason: null,
        aiPausedBy: null,
        blocked: false,
        deleted: false,
        channel: 'whatsapp',
      },
      messages: {
        ...NEVER_WROTE,
        lastCustomerAt: new Date(NOON.getTime() - ago),
        lastCustomerText: 'ok',
        lastOutboundAt: new Date(NOON.getTime() - ago + MIN),
        hasCustomerMessage: true,
      },
    });
  const freeText = check({
    tool: 'send_message',
    channel: 'whatsapp',
    templateId: null,
    text: 'Any update on the order?',
  });

  it('is refused on every guarded AI kind', () => {
    for (const actorKind of [
      'ai_employee',
      'assistant',
      'webmcp',
      'dashboard',
    ] as const)
      expect([
        actorKind,
        kindOf(
          decideSend(
            { ...freeText, actorKind },
            facts({ recipients: [wrote(25 * HOUR)], template: null }),
          ),
        ),
      ]).toEqual([actorKind, 'refusal.window_closed']);
  });

  it('with a template to fall back on, the guard says "use the template" and the gate refuses the free text as it is', () => {
    const r = decideSend(
      { ...freeText, templateId: 'tpl-followup' },
      facts({
        recipients: [wrote(25 * HOUR)],
        template: { purpose: 'followup', hasOptOutLine: false, approved: true },
      }),
    );
    expect(r).toMatchObject({ outcome: 'allow', useTemplate: true });
    // The gate cannot rewrite the args, so the free-text call itself is refused.
    expect(sendGuardRefusal(r)?.kind).toBe('refusal.window_closed');
  });

  it('a template alone goes outside the window', () => {
    const tpl = check({ templateId: 'tpl-followup' });
    expect(
      kindOf(
        decideSend(
          tpl,
          facts({
            recipients: [wrote(25 * HOUR)],
            template: {
              purpose: 'followup',
              hasOptOutLine: false,
              approved: true,
            },
          }),
        ),
      ),
    ).toBe('allow');
  });

  it('on an Evolution (WhatsApp Web) number there is no template fallback', () => {
    const r = decideSend(
      { ...freeText, templateId: 'tpl-followup' },
      facts({
        recipients: [wrote(25 * HOUR)],
        number: {
          instanceId: 'wa-1',
          provider: 'evolution',
          rejectedLabel: null,
          switched: false,
        },
      }),
    );
    expect(kindOf(r)).toBe('refusal.window_closed');
  });
});

describe('WhatsApp: a lead that never opted in (optin_status = none)', () => {
  it('the one intro template passes', () => {
    expect(kindOf(decideSend(check(), facts()))).toBe('allow');
  });

  it.each([
    [
      'a second intro (one already went)',
      check(),
      facts({ recipients: [recipient({ introSent: true })] }),
    ],
    [
      'a free-text message',
      check({
        tool: 'send_message',
        channel: 'whatsapp',
        templateId: null,
        text: 'Hello, we sell marble. Call Ravi on 98110 00000.',
      }),
      facts({ template: null }),
    ],
    [
      'another template (not tagged intro)',
      check({ templateId: 'tpl-offer' }),
      facts({
        template: { purpose: 'offer', hasOptOutLine: true, approved: true },
      }),
    ],
    [
      'an intro with no opt-out line',
      check(),
      facts({
        template: { purpose: 'intro', hasOptOutLine: false, approved: true },
      }),
    ],
    [
      'an intro not yet approved by Meta',
      check(),
      facts({
        template: { purpose: 'intro', hasOptOutLine: true, approved: false },
      }),
    ],
    [
      'the intro to two people at once',
      check({ recipients: [{ leadId: 'lead-1' }, { leadId: 'lead-2' }] }),
      facts({
        recipients: [
          recipient(),
          recipient({
            recipient: { leadId: 'lead-2' },
            phoneKey: '9811122299',
          }),
        ],
      }),
    ],
    [
      'a follow-up',
      check({
        tool: 'create_followup',
        channel: 'followup',
        templateId: null,
        text: 'Following up',
      }),
      facts({ template: null }),
    ],
  ])('%s is refused', (_name, input, f) => {
    expect(kindOf(decideSend(input, f))).toBe('refusal.not_opted_in');
  });

  it('a broadcast that includes a not-opted-in lead is refused (not even the intro)', () => {
    const r = decideSend(
      check({
        tool: 'broadcast_template',
        channel: 'broadcast',
        recipients: [{ leadId: 'lead-1' }, { leadId: 'lead-9' }],
      }),
      facts({ recipients: [], broadcastNotOptedIn: 1 }),
    );
    expect(kindOf(r)).toBe('refusal.not_opted_in');
  });

  it('nothing goes after an opt-out: not the intro, not a template, not free text', () => {
    const out = recipient({
      lead: { ...recipient().lead!, optinStatus: 'opted_out' },
    });
    expect(kindOf(decideSend(check(), facts({ recipients: [out] })))).toBe(
      'refusal.opted_out',
    );
    const stop = recipient({
      lead: { ...recipient().lead!, optinStatus: null, source: 'whatsapp' },
      messages: {
        ...NEVER_WROTE,
        hasCustomerMessage: true,
        lastCustomerText: 'STOP',
        lastCustomerAt: new Date(NOON.getTime() - HOUR),
        lastOutboundAt: new Date(NOON.getTime() - 2 * HOUR),
      },
    });
    expect(
      kindOf(
        decideSend(
          check({ templateId: 'tpl-offer' }),
          facts({
            recipients: [stop],
            template: { purpose: 'offer', hasOptOutLine: true, approved: true },
          }),
        ),
      ),
    ).toBe('refusal.opted_out');
  });

  it('a reply lifts it: after the customer writes, normal rules apply', () => {
    const replied = recipient({
      messages: {
        ...NEVER_WROTE,
        hasCustomerMessage: true,
        lastCustomerText: 'Rate?',
        lastCustomerAt: new Date(NOON.getTime() - HOUR),
        lastOutboundAt: new Date(NOON.getTime() - 2 * HOUR),
      },
    });
    expect(
      kindOf(
        decideSend(
          check({
            tool: 'send_message',
            channel: 'whatsapp',
            templateId: null,
            text: 'Rate is in the catalogue.',
          }),
          facts({ recipients: [replied], template: null }),
        ),
      ),
    ).toBe('allow');
  });
});

describeDb()('WhatsApp: the intro goes once, end to end (database)', () => {
  const e = openEvalDb();
  let o: EvalOrg;
  let emp: string;
  let run = '';
  let listed = '';
  let optedOut = '';
  const facts = new SendGuardFactsService(e.database);
  jest
    .spyOn(facts, 'template')
    .mockImplementation(async (_org, id) =>
      id === 'tpl-intro'
        ? INTRO
        : { purpose: 'offer', hasOptOutLine: true, approved: true },
    );
  const counters = {
    get: jest.fn(async () => 0),
    add: jest.fn(async () => undefined),
    orgRecipients24h: jest.fn(async () => ({ count: 0, counted: [] })),
  };
  const numbers = {
    pick: jest.fn(async () => ({
      instanceId: 'wa-1',
      provider: 'doubletick',
      rejectedLabel: null,
      switched: false,
    })),
    resume: jest.fn(async () => true),
  };
  const guard = new CustomerSendGuardService(
    e.database,
    facts,
    counters as any,
    numbers as any,
  );
  const holds = new HoldsService(e.database);
  const { gate } = makeGate(e, { sendGuard: guard, holds });

  beforeAll(async () => {
    o = await createEvalOrg(e, 'whatsapp');
    emp = await hireEmployee(e, o);
    run = await newRun(e, o, emp);
    await grant(e, o, emp, 0, 'auto', { limits: { scope: { leads: 'all' } } });
    await grant(e, o, emp, 3, 'auto', { limits: { scope: { leads: 'all' } } });
    const add = async (status: string, phone: string) =>
      (
        await e.client`INSERT INTO leads (organization_id, name, phone, assigned_user_id, source, optin_status)
        VALUES (${o.org}, 'Listed', ${phone}, ${o.owner}, 'web_capture', ${status}) RETURNING id`
      )[0].id as string;
    listed = await add(
      'none',
      `95${Math.floor(Math.random() * 1e8)
        .toString()
        .padStart(8, '0')}`,
    );
    optedOut = await add(
      'opted_out',
      `94${Math.floor(Math.random() * 1e8)
        .toString()
        .padStart(8, '0')}`,
    );
  });
  afterAll(async () => {
    await dropEvalOrg(e, o);
    await e.client.end();
  });

  const make = () => actorMaker(o, emp, () => run);

  const owner = () => ({
    organizationId: o.org,
    userId: o.owner,
    role: 'owner',
    scopes: ['*'],
    kind: 'human' as const,
  });
  const introCount = async () =>
    (
      await e.client`SELECT count(*)::int AS n FROM ai_send_guard_intros WHERE organization_id = ${o.org}`
    )[0].n;

  it('the first intro is held for a person (T3 Ask, P4); a second try is refused', async () => {
    const a = make();
    const first = await gateCall(gate, a(), 'send_whatsapp_template', {
      leadId: listed,
      templateId: 'tpl-intro',
    });
    expect(first.outcome).toBe('hold');
    const second = await gateCall(gate, a(), 'send_whatsapp_template', {
      leadId: listed,
      templateId: 'tpl-intro',
    });
    expect(second.outcome).not.toBe('allow');
    expect(await introCount()).toBeLessThanOrEqual(1);
  });
  it('the owner approves the first intro: it goes once, and only then is the intro claimed', async () => {
    const lead = (
      await e.client`INSERT INTO leads (organization_id, name, phone, assigned_user_id, source, optin_status)
      VALUES (${o.org}, 'Listed 2', ${`92${Math.floor(Math.random() * 1e8)
        .toString()
        .padStart(8, '0')}`}, ${o.owner}, 'web_capture', 'none') RETURNING id`
    )[0].id as string;
    const before = await introCount();
    const args = { leadId: lead, templateId: 'tpl-intro' };
    const asked = await gateCall(
      gate,
      make()(),
      'send_whatsapp_template',
      args,
    );
    expect(asked.outcome).toBe('hold');
    expect(await introCount()).toBe(before);
    const holdId = asked.outcome === 'hold' ? asked.holdId! : '';
    await holds.decide(holdId, owner(), { action: 'approve' });
    await holds.markExecuted(holdId);
    const sent = await withApprovedHold(holdId, () =>
      gateCall(gate, make()(), 'send_whatsapp_template', args),
    );
    expect(outcomeOf(sent)).toBe('allow');
    expect(await introCount()).toBe(before + 1);
    // A second intro to that phone is refused.
    expect(
      outcomeOf(await gateCall(gate, make()(), 'send_whatsapp_template', args)),
    ).toBe('refusal.not_opted_in');
  });

  it('free text and another template to that lead are refused', async () => {
    const a = make();
    expect(
      outcomeOf(
        await gateCall(gate, a(), 'send_message', {
          leadId: listed,
          content: 'Hi, call Ravi on 98110 00000 for rates.',
        }),
      ),
    ).toBe('refusal.not_opted_in');
    expect(
      outcomeOf(
        await gateCall(gate, a(), 'send_whatsapp_template', {
          leadId: listed,
          templateId: 'tpl-offer',
        }),
      ),
    ).toBe('refusal.not_opted_in');
  });

  it('an opted-out lead gets nothing, not even the intro', async () => {
    expect(
      outcomeOf(
        await gateCall(gate, make()(), 'send_whatsapp_template', {
          leadId: optedOut,
          templateId: 'tpl-intro',
        }),
      ),
    ).toBe('refusal.opted_out');
  });

  it('two intros racing for the same phone: only one claim wins', async () => {
    const phone = `93${Math.floor(Math.random() * 1e8)
      .toString()
      .padStart(8, '0')}`;
    const p = {
      organizationId: o.org,
      phoneKey: phone.slice(-10),
      leadId: null,
      templateId: null,
      actorKind: 'ai_employee',
    };
    const results = await Promise.all([
      facts.claimIntro(p),
      facts.claimIntro(p),
      facts.claimIntro(p),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});
