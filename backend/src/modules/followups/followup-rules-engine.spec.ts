import { BadRequestException } from '@nestjs/common';
import { FollowupRulesEngineService } from './followup-rules-engine.service.js';
import { FollowupsService } from './followups.service.js';
import {
  renderRuleTemplate,
  ruleTriggerParts,
} from './utils/followup-rule-trigger.util.js';

jest.mock('../../shared/utils/org-modules-gate.util.js', () => ({
  orgModuleOn: jest.fn().mockResolvedValue(true),
}));

const ORG = '00000000-0000-0000-0000-000000000001';
const rule = (over: Record<string, unknown> = {}) => ({
  id: 'rule-1',
  organization_id: ORG,
  rule_name: 'No reply',
  trigger_condition: 'no_reply',
  trigger_value: {},
  delay_hours: 24,
  message_template: 'Hi {{customerName}}, any questions for {{agentName}}?',
  ai_assisted: false,
  live_since: new Date('2026-11-01T00:00:00Z'),
  ...over,
});
const match = {
  lead_id: 'lead-1',
  conversation_id: 'conv-1',
  customer_name: 'Ravi',
  agent_name: 'Palak',
  product_interest: null,
  event_at: new Date(),
};

function build(scheduled: unknown, rows: unknown[] = []) {
  const execute = jest.fn().mockResolvedValue({ rows });
  const schedule = jest.fn().mockResolvedValue(scheduled);
  const engine = new FollowupRulesEngineService(
    { db: { execute } } as any,
    { get: () => undefined } as any,
    { scheduleFollowupWithQueue: schedule } as any,
  );
  return { engine, execute, schedule };
}

describe('follow-up rule template', () => {
  it('fills the variables and leaves no gap for a missing one', () => {
    expect(
      renderRuleTemplate(
        'Hi {{customerName}} , {{ productInterest }} is ready. {{agentName}}',
        {
          customerName: 'Ravi',
          agentName: '',
          productInterest: 'Kota Blue',
        },
      ),
    ).toBe('Hi Ravi, Kota Blue is ready.');
    expect(renderRuleTemplate('Price {{unknown}}', {})).toBe(
      'Price {{unknown}}',
    );
  });

  it('refuses a trigger the engine cannot run', () => {
    expect(() => ruleTriggerParts('time_based', {})).toThrow(
      BadRequestException,
    );
    expect(() => ruleTriggerParts('custom_ai', {})).toThrow(
      BadRequestException,
    );
  });
});

describe('FollowupRulesEngineService', () => {
  it('schedules a rule_triggered follow-up with the rule text and id', async () => {
    const { engine, schedule } = build({ id: 'fu-1' });
    jest.spyOn(engine, 'matches').mockResolvedValue([match]);
    await expect(engine.runOrg(ORG, [rule()] as any)).resolves.toBe(1);
    expect(schedule).toHaveBeenCalledWith(
      ORG,
      expect.objectContaining({
        leadId: 'lead-1',
        conversationId: 'conv-1',
        type: 'rule_triggered',
        plannedMessage: 'Hi Ravi, any questions for Palak?',
        triggeredByRuleId: 'rule-1',
      }),
    );
    const due = schedule.mock.calls[0][1].dueAt.getTime();
    expect(due).toBeGreaterThan(Date.now());
    expect(due).toBeLessThan(Date.now() + 12 * 60_000);
  });

  it('leaves the text to the AI when the rule has none', async () => {
    const { engine, schedule } = build({ id: 'fu-1' });
    jest.spyOn(engine, 'matches').mockResolvedValue([match]);
    await engine.runOrg(ORG, [rule({ message_template: '  ' })]);
    expect(schedule.mock.calls[0][1].plannedMessage).toBeNull();
  });

  it('notes a lead a send gate refused, so the event is not retried every run', async () => {
    const { engine, execute } = build(null);
    jest.spyOn(engine, 'matches').mockResolvedValue([match]);
    await expect(engine.runOrg(ORG, [rule()] as any)).resolves.toBe(0);
    const insert = execute.mock.calls.at(-1)?.[0];
    const text = JSON.stringify(insert);
    expect(text).toContain('rule_skipped');
    expect(text).toContain('rule-1');
  });

  it('stops at the per-org cap', async () => {
    const { engine, schedule } = build({ id: 'fu' });
    const many = Array.from({ length: 25 }, (_, i) => ({
      ...match,
      lead_id: `lead-${i}`,
    }));
    jest.spyOn(engine, 'matches').mockResolvedValue(many);
    const made = await engine.runOrg(ORG, [
      rule(),
      rule({ id: 'r2' }),
      rule({ id: 'r3' }),
    ]);
    expect(made).toBe(60);
    expect(schedule).toHaveBeenCalledTimes(60);
  });

  it('runs only switched-on rules with a trigger it can run, and obeys the kill switch', async () => {
    const execute = jest.fn().mockResolvedValue({
      rows: [
        rule(),
        rule({ id: 'r-ai', trigger_condition: 'custom_ai' }),
        rule({ id: 'r-old', trigger_condition: 'time_based' }),
      ],
    });
    const engine = new FollowupRulesEngineService(
      { db: { execute } } as any,
      { get: () => undefined } as any,
      {} as any,
    );
    const runOrg = jest.spyOn(engine, 'runOrg').mockResolvedValue(0);
    await engine.runAll();
    expect(runOrg).toHaveBeenCalledWith(ORG, [
      expect.objectContaining({ id: 'rule-1' }),
    ]);
    expect(JSON.stringify(execute.mock.calls[0][0])).toContain(
      'live_since IS NOT NULL',
    );

    const off = new FollowupRulesEngineService(
      { db: { execute } } as any,
      { get: () => 'false' } as any,
      {} as any,
    );
    execute.mockClear();
    await expect(off.runAll()).resolves.toEqual({ scheduled: 0 });
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('follow-up rule save', () => {
  function svc(current: unknown) {
    const returning = jest.fn().mockResolvedValue([{ id: 'r' }]);
    const values = jest.fn(() => ({ returning }));
    const set = jest.fn(() => ({ where: () => ({ returning }) }));
    const limit = jest.fn().mockResolvedValue(current ? [current] : []);
    const db = {
      insert: () => ({ values }),
      update: () => ({ set }),
      select: () => ({ from: () => ({ where: () => ({ limit }) }) }),
    };
    const s = Object.create(FollowupsService.prototype) as FollowupsService;
    Object.assign(s, { db: { db } });
    return { s, values, set };
  }

  it('starts a new active rule from now and keeps only known fields', async () => {
    const { s, values } = svc(null);
    await s.createRule(ORG, {
      ruleName: 'Quote',
      triggerCondition: 'proposal_sent',
      delayHours: 24,
      organizationId: 'other-org',
      id: 'forced-id',
    });
    const v = (values.mock.calls[0] as any[])[0];
    expect(v.organizationId).toBe(ORG);
    expect(v.id).toBeUndefined();
    expect(v.liveSince).toBeInstanceOf(Date);
  });

  it('refuses an unknown trigger or a bad wait', async () => {
    const { s } = svc(null);
    await expect(
      s.createRule(ORG, { ruleName: 'x', triggerCondition: 'time_based' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      s.createRule(ORG, {
        ruleName: 'x',
        triggerCondition: 'no_reply',
        delayHours: -1,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('switching off clears liveSince; saving an active rule that never ran starts it', async () => {
    const a = svc({ isActive: true, liveSince: null });
    await a.s.updateRule(ORG, 'r', { delayHours: 12 });
    expect((a.set.mock.calls[0] as any[])[0].liveSince).toBeInstanceOf(Date);

    const since = new Date('2026-11-01T00:00:00Z');
    const b = svc({ isActive: true, liveSince: since });
    await b.s.updateRule(ORG, 'r', { ruleName: 'Renamed' });
    expect((b.set.mock.calls[0] as any[])[0].liveSince).toBe(since);

    const c = svc({ isActive: true, liveSince: since });
    await c.s.updateRule(ORG, 'r', { isActive: false });
    expect((c.set.mock.calls[0] as any[])[0].liveSince).toBeNull();
  });
});
