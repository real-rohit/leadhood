import { CustomerSendGuardService } from './customer-send-guard.service.js';
import type { ResolvedRecipient } from './send-guard-facts.service.js';
import type { CustomerSendCheck } from '../contracts.js';

const NOON = new Date('2026-11-10T06:30:00Z');
const HOUR = 3600_000;

let orgSeq = 0;
function setup(opts: { guardOn?: boolean; sentToday?: number } = {}) {
  const organizationId = `org-svc-${++orgSeq}`;
  const settings = {
    timezone: 'Asia/Kolkata',
    enabledModules: opts.guardOn === false ? {} : { agentSendGuard: true },
  };
  const database = {
    db: {
      select: () => ({
        from: () => ({ where: () => ({ limit: async () => [{ settings }] }) }),
      }),
    },
  };
  const resolved: ResolvedRecipient = {
    recipient: { leadId: 'lead-1' },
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
      lastCustomerAt: new Date(NOON.getTime() - 2 * HOUR),
      lastCustomerText: 'Rate?',
      lastBotAt: new Date(NOON.getTime() - 2 * HOUR),
      lastHumanAt: null,
      lastHumanBy: null,
      lastOutboundAt: new Date(NOON.getTime() - 2 * HOUR),
      hasCustomerMessage: true,
    },
    storedEmails: [],
    vendor: null,
    phone: '919876543210',
    lastUsedProviderId: 'evo-1',
  };
  const facts = {
    recipient: jest.fn(async () => resolved),
    lookup: jest.fn(async () => ({ leadId: 'lead-1', conversationId: null })),
    rules: jest.fn(async () => ({ bannedTerms: [], backedText: '' })),
    priceFloors: jest.fn(async () => []),
    template: jest.fn(async () => ({ purpose: 'intro', hasOptOutLine: true })),
    introSent: jest.fn(async () => false),
    claimIntro: jest.fn(async () => true),
    notOptedInCount: jest.fn(async () => 0),
  };
  const counters = {
    get: jest.fn(
      async (_o: string, _d: string, _tz: string, scope: { kind: string }) =>
        scope.kind === 'actor' ? (opts.sentToday ?? 0) : 0,
    ),
    add: jest.fn(async () => undefined),
    orgRecipients24h: jest.fn(async () => ({ count: 0, counted: [] })),
  };
  const numbers = {
    pick: jest.fn(async () => ({
      instanceId: 'wa-1',
      provider: 'evolution',
      rejectedLabel: null,
      switched: false,
    })),
    resume: jest.fn(async () => true),
  };
  const svc = new CustomerSendGuardService(
    database as any,
    facts as any,
    counters as any,
    numbers as any,
  );
  const input = (over: Partial<CustomerSendCheck> = {}): CustomerSendCheck => ({
    organizationId,
    actorKind: 'ai_employee',
    userId: 'sponsor-1',
    employeeId: 'emp-1',
    tool: 'send_message',
    channel: 'whatsapp',
    recipients: [{ leadId: 'lead-1' }],
    text: 'Photos are in the catalogue.',
    ...over,
  });
  return { svc, facts, counters, numbers, input, resolved };
}

describe('CustomerSendGuardService', () => {
  it('people and server jobs are never checked', async () => {
    const { svc, facts, input } = setup();
    for (const actorKind of ['human', 'super_admin', 'system'] as const) {
      expect(await svc.check(input({ actorKind }), { now: NOON })).toEqual({
        outcome: 'allow',
      });
    }
    expect(facts.recipient).not.toHaveBeenCalled();
  });

  it('the Agent is checked only when agentSendGuard is on; an employee always', async () => {
    const off = setup({ guardOn: false, sentToday: 30 });
    expect(
      await off.svc.check(
        off.input({ actorKind: 'assistant', employeeId: null }),
        { now: NOON },
      ),
    ).toEqual({
      outcome: 'allow',
    });
    expect((await off.svc.check(off.input(), { now: NOON })).outcome).toBe(
      'deny',
    );
    const on = setup({ sentToday: 30 });
    expect(
      (
        await on.svc.check(
          on.input({ actorKind: 'webmcp', employeeId: null }),
          { now: NOON },
        )
      ).outcome,
    ).toBe('deny');
  });

  it('an allowed send counts on the actor, its Evolution cap and the lead', async () => {
    const { svc, counters, input } = setup();
    const r = await svc.check(input(), { now: NOON });
    expect(r).toEqual({ outcome: 'allow', instanceId: 'wa-1' });
    expect(counters.add).toHaveBeenCalledWith(
      expect.any(String),
      '2026-11-10',
      'Asia/Kolkata',
      [
        { kind: 'actor', id: 'emp:emp-1' },
        { kind: 'actor_evolution', id: 'emp:emp-1' },
        { kind: 'lead', id: 'lead-1' },
      ],
    );
  });

  it('a shadow check (count: false) and a refused send count nothing', async () => {
    const a = setup();
    await a.svc.check(a.input(), { now: NOON, count: false });
    expect(a.counters.add).not.toHaveBeenCalled();
    const b = setup({ sentToday: 30 });
    await b.svc.check(b.input(), { now: NOON });
    expect(b.counters.add).not.toHaveBeenCalled();
  });

  it('MCP keys get the window check only and are never counted', async () => {
    const { svc, counters, facts, input } = setup({ sentToday: 99 });
    expect(
      await svc.check(input({ actorKind: 'mcp_key', employeeId: null }), {
        now: NOON,
      }),
    ).toMatchObject({ outcome: 'allow' });
    expect(counters.add).not.toHaveBeenCalled();
    expect(facts.rules).not.toHaveBeenCalled();
  });

  it('checkTool resolves a lookup and combines the outputs', async () => {
    const { svc, facts, input } = setup();
    const base = {
      organizationId: input().organizationId,
      actorKind: 'ai_employee' as const,
      employeeId: 'emp-1',
    };
    const r = await svc.checkTool(
      base,
      'update_followup',
      { followupId: 'f-1', plannedMessage: 'Delivery in 2 days guaranteed' },
      { now: NOON },
    );
    expect(facts.lookup).toHaveBeenCalledWith(
      base.organizationId,
      'followup',
      'f-1',
    );
    expect(r).toMatchObject({
      outcome: 'hold',
      reason: { kind: 'hold.promise_claim' },
    });
    expect(await svc.checkTool(base, 'add_lead_note', { leadId: 'x' })).toEqual(
      { outcome: 'allow' },
    );
  });

  it('a guard error holds an employee send and lets the Agent send', async () => {
    const { svc, facts, input } = setup();
    facts.recipient.mockRejectedValue(new Error('db down'));
    expect((await svc.check(input(), { now: NOON })).outcome).toBe('hold');
    expect(
      (
        await svc.check(input({ actorKind: 'assistant', employeeId: null }), {
          now: NOON,
        })
      ).outcome,
    ).toBe('allow');
  });

  it('the intro to a contact that never opted in is claimed once in Postgres', async () => {
    const { svc, facts, resolved, input } = setup();
    resolved.lead = { ...resolved.lead!, source: 'web_capture' };
    resolved.conversation = null;
    resolved.messages = {
      lastCustomerAt: null,
      lastCustomerText: null,
      lastBotAt: null,
      lastHumanAt: null,
      lastHumanBy: null,
      lastOutboundAt: null,
      hasCustomerMessage: false,
    };
    const intro = input({
      tool: 'send_whatsapp_template',
      channel: 'whatsapp_template',
      text: null,
      templateId: 'tpl-intro',
    });
    expect((await svc.check(intro, { now: NOON })).outcome).toBe('allow');
    expect(facts.claimIntro).toHaveBeenCalledWith(
      expect.objectContaining({ phoneKey: '9876543210', leadId: 'lead-1' }),
    );
    // Someone claimed it first (a race or a repeat): denied.
    facts.claimIntro.mockResolvedValueOnce(false);
    expect(await svc.check(intro, { now: NOON })).toMatchObject({
      outcome: 'deny',
      reason: { kind: 'refusal.not_opted_in' },
    });
    // A shadow check claims nothing.
    facts.claimIntro.mockClear();
    await svc.check(intro, { now: NOON, count: false });
    expect(facts.claimIntro).not.toHaveBeenCalled();
  });
});
