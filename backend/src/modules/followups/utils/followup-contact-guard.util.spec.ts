import { decideFollowupSend, ladderDelayHours, silenceStreakStart } from './followup-contact-guard.util.js';
import { DEFAULT_FOLLOWUP_POLICY, resolveFollowupPolicy } from './resolve-followup-policy.util.js';

const at = (h: number) => new Date(Date.UTC(2026, 9, 3, h, 0, 0));
const base = {
  now: at(16),
  lastCustomerAt: at(10),
  lastOutboundAt: at(11),
  lastAgentContactAt: null,
  sentToday: 0,
  nextDayStart: new Date(Date.UTC(2026, 9, 4, 4, 30)),
};

describe('follow-up contact guard', () => {
  it('sends when the customer is quiet, nobody from the team talked to them, and today is free', () => {
    expect(decideFollowupSend(DEFAULT_FOLLOWUP_POLICY, base)).toEqual({ action: 'send' });
  });
  it('opens an agent task when the customer’s last message is unanswered (Kumar asked the price)', () => {
    expect(
      decideFollowupSend(DEFAULT_FOLLOWUP_POLICY, { ...base, lastCustomerAt: at(13), lastOutboundAt: at(11) }),
    ).toEqual({ action: 'agent_task', reason: 'customer_waiting' });
  });
  it('waits 15 min when the customer just wrote (live reply may be on its way)', () => {
    const now = new Date(at(13).getTime() + 5 * 60_000);
    expect(
      decideFollowupSend(DEFAULT_FOLLOWUP_POLICY, { ...base, now, lastCustomerAt: at(13), lastOutboundAt: at(11) }),
    ).toEqual({ action: 'defer', until: new Date(at(13).getTime() + 15 * 60_000), reason: 'customer_just_wrote' });
  });

  it('stays out for 24h after an agent message or call', () => {
    const d = decideFollowupSend(DEFAULT_FOLLOWUP_POLICY, { ...base, lastAgentContactAt: at(13) });
    expect(d).toEqual({ action: 'defer', until: new Date(at(13).getTime() + 24 * 3600_000), reason: 'agent_contact' });
  });
  it('one AI follow-up per customer per day', () => {
    expect(decideFollowupSend(DEFAULT_FOLLOWUP_POLICY, { ...base, sentToday: 1 })).toEqual({
      action: 'defer',
      until: base.nextDayStart,
      reason: 'daily_limit',
    });
  });
  it('switches off cleanly', () => {
    const off = resolveFollowupPolicy({ aiSettings: { followupPolicy: { agentContactPauseHours: 0, customerWaitingToAgent: false, maxPerDay: 5 } } });
    expect(
      decideFollowupSend(off, { ...base, lastCustomerAt: at(13), lastAgentContactAt: at(15), sentToday: 3 }),
    ).toEqual({ action: 'send' });
  });
  it('ladder: 3h, 1 day, 3 days, 7 days, then 7 days again', () => {
    const h = DEFAULT_FOLLOWUP_POLICY.scheduleHours;
    expect([0, 1, 2, 3, 4, 9].map((i) => ladderDelayHours(h, i))).toEqual([3, 24, 72, 168, 168, 168]);
  });
  it('an agent call restarts the silence streak', () => {
    expect(silenceStreakStart(at(13), at(14))).toEqual(at(14));
    expect(silenceStreakStart(at(13), null)).toEqual(at(13));
    expect(silenceStreakStart(null, null)).toBeNull();
  });
});
