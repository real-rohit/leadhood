import {
  DEFAULT_TAKEOVER_HOURS,
  TakeoverFacts,
  TakeoverSettings,
  businessMinutesBetween,
  decideTeamLateTakeover,
  hasNoTakeoverMarker,
  isHumanOnlyReason,
  isRealCustomerMessage,
  msUntilBusinessMinutes,
  needsHumanTaskText,
} from './team-late-takeover.util.js';

const TZ = 'Asia/Kolkata';
const ist = (s: string) => new Date(`${s}+05:30`);
const MIN = 60_000;

const settings: TakeoverSettings = {
  enabled: true,
  minutes: 20,
  validateMinutes: 10,
  newMessageMinutes: 30,
  maxPerDay: 2,
  businessHoursOnly: false,
  passiveBackup: true,
};

function facts(over: Partial<TakeoverFacts> = {}): TakeoverFacts {
  return {
    now: ist('2026-10-30T11:25:00'),
    aiStatus: 'paused_by_system',
    aiAutoResumeAt: null,
    escalationCategory: 'llm',
    pauseReason: 'Escalation detected: customer gave a visit date',
    pausedAt: ist('2026-10-30T11:00:00'),
    lastCustomerMessageAt: ist('2026-10-30T10:59:00'),
    humanAfterCustomerMessage: false,
    aiAnsweredCustomerMessage: false,
    alreadyHandled: false,
    teamActedSincePause: false,
    instanceMode: 'active',
    stoppedByLabel: false,
    windowClosed: false,
    noTakeoverMarker: false,
    closedStage: false,
    takeoversToday: 0,
    hours: DEFAULT_TAKEOVER_HOURS,
    timezone: TZ,
    ...over,
  };
}

/** Real failing case (1 Nov 2026): imported Excel lead, agent "Hi" 11:44, customer "Hii" 22:54. */
function importedChat(over: Partial<TakeoverFacts> = {}): TakeoverFacts {
  return facts({
    aiStatus: 'paused_by_system',
    escalationCategory: null,
    pauseReason: 'imported_historical',
    aiAutoResumeAt: new Date('2099-01-01T00:00:00Z'),
    pausedAt: ist('2026-10-20T10:00:00'),
    // Agent's "Hi" at 11:44 is BEFORE the customer's message: it must not cancel.
    teamActedSincePause: true,
    lastCustomerMessageAt: ist('2026-11-01T22:54:00'),
    now: ist('2026-11-01T23:24:00'),
    ...over,
  });
}

describe('business minutes (IST, 09:30–20:00)', () => {
  it('counts only minutes inside business hours', () => {
    expect(businessMinutesBetween(ist('2026-10-30T11:00:00'), ist('2026-10-30T11:20:00'), DEFAULT_TAKEOVER_HOURS, TZ)).toBe(20);
    // 19:50 → next day 09:40 = 10 min before close + 10 min after open
    expect(businessMinutesBetween(ist('2026-10-30T19:50:00'), ist('2026-10-31T09:40:00'), DEFAULT_TAKEOVER_HOURS, TZ)).toBe(20);
  });

  it('a 9 PM handoff becomes due at 09:50 next morning', () => {
    const from = ist('2026-10-30T21:00:00');
    const ms = msUntilBusinessMinutes(from, 20, DEFAULT_TAKEOVER_HOURS, TZ);
    expect(new Date(from.getTime() + ms).toISOString()).toBe(ist('2026-10-31T09:50:00').toISOString());
  });
});

describe('customer replied, team silent 30 min → AI answers (owner rule 1 Nov 2026)', () => {
  it('imported_historical chat: takes over 30 min after the customer message', () => {
    expect(decideTeamLateTakeover(settings, importedChat())).toEqual({
      action: 'take_over',
      reason: 'customer_waiting_30m',
      send: 'resume',
    });
  });

  it('waits until 30 min have passed (wall clock)', () => {
    const d = decideTeamLateTakeover(settings, importedChat({ now: ist('2026-11-01T23:10:00') }));
    expect(d).toMatchObject({ action: 'wait' });
    expect((d as any).waitMs).toBe(14 * MIN);
  });

  it('night message 22:54 is due at 23:24, not next morning (24x7)', () => {
    const at = ist('2026-11-01T22:55:00');
    const d = decideTeamLateTakeover(settings, importedChat({ now: at }));
    expect(d.action).toBe('wait');
    expect(new Date(at.getTime() + (d as any).waitMs).toISOString()).toBe(ist('2026-11-01T23:24:00').toISOString());
  });

  it('businessHoursOnly=true pushes the night message to the morning', () => {
    const d = decideTeamLateTakeover({ ...settings, businessHoursOnly: true }, importedChat());
    expect(d.action).toBe('wait');
    const due = ist('2026-11-01T23:24:00').getTime() + (d as any).waitMs;
    expect(new Date(due).toISOString()).toBe(ist('2026-11-02T10:00:00').toISOString());
  });

  it('a team reply or call AFTER the customer message cancels', () => {
    expect(decideTeamLateTakeover(settings, importedChat({ humanAfterCustomerMessage: true }))).toEqual({
      action: 'skip',
      reason: 'team_acted',
    });
  });

  it('a team message BEFORE the customer message does not cancel', () => {
    // teamActedSincePause is true in importedChat (agent "Hi" at 11:44); only the pause clock cares.
    expect(decideTeamLateTakeover(settings, importedChat()).action).toBe('take_over');
  });

  it('any pause reason counts: stalled, validate, handoff, no category', () => {
    for (const escalationCategory of ['stall', 'validate_flagged', 'handoff', 'qualified', null]) {
      expect(
        decideTeamLateTakeover(settings, importedChat({ escalationCategory, aiAutoResumeAt: null })).action,
      ).toBe('take_over');
    }
  });

  it('inbox soft pause past its auto-resume counts; a manual pause does not', () => {
    const soft = importedChat({ aiStatus: 'paused_by_human', aiAutoResumeAt: ist('2026-11-01T23:00:00') });
    expect(decideTeamLateTakeover(settings, soft).action).toBe('take_over');
    const manual = importedChat({ aiStatus: 'paused_by_human', aiAutoResumeAt: null });
    expect(decideTeamLateTakeover(settings, manual)).toEqual({ action: 'skip', reason: 'manual_pause' });
    const softPending = importedChat({ aiStatus: 'paused_by_human', aiAutoResumeAt: ist('2026-11-02T09:00:00') });
    expect(decideTeamLateTakeover(settings, softPending).action).toBe('skip');
    expect(decideTeamLateTakeover(settings, importedChat({ escalationCategory: 'manual' })).action).toBe('skip');
  });

  it('active AI on an active number: nothing to do', () => {
    expect(decideTeamLateTakeover(settings, importedChat({ aiStatus: 'active' }))).toEqual({
      action: 'skip',
      reason: 'ai_active',
    });
  });

  it('active chat, customer still unanswered before the clock is due: keep checking (later stall is covered)', () => {
    // Inbound scheduled the check; the first run (10 min) still sees "active" — the AI may stall later.
    const early = importedChat({ aiStatus: 'active', now: ist('2026-11-01T23:04:00') });
    expect(decideTeamLateTakeover(settings, early)).toEqual({
      action: 'wait',
      waitMs: 20 * MIN,
      reason: 'ai_active_unanswered',
    });
    // AI answered or the team replied: the job ends as before.
    expect(decideTeamLateTakeover(settings, { ...early, aiAnsweredCustomerMessage: true }).action).toBe('skip');
    expect(decideTeamLateTakeover(settings, { ...early, humanAfterCustomerMessage: true }).action).toBe('skip');
    // Same chat, now stalled at the due mark: the AI takes over.
    expect(
      decideTeamLateTakeover(settings, importedChat({ aiStatus: 'paused_by_system', aiAutoResumeAt: null })).action,
    ).toBe('take_over');
  });

  it('provider outage pauses are never taken over (replay would fail, false "AI answered" alert)', () => {
    const due = facts({ now: ist('2026-10-30T11:40:00') });
    expect(decideTeamLateTakeover(settings, { ...due, escalationCategory: 'api_failure' })).toEqual({
      action: 'skip',
      reason: 'provider_wait',
    });
    expect(
      decideTeamLateTakeover(settings, {
        ...due,
        escalationCategory: null,
        pauseReason: 'AI provider unavailable — waiting until quota/provider is restored.',
      }).reason,
    ).toBe('provider_wait');
  });

  it('"AI must not reply" pauses are not taken over: bot loop, ignored customer type', () => {
    const due = facts({ now: ist('2026-10-30T11:40:00') });
    for (const pauseReason of [
      'Bot loop detected: Customer is replying instantly',
      'Customer type is set to ignore',
    ]) {
      expect(decideTeamLateTakeover(settings, { ...due, pauseReason })).toEqual({
        action: 'skip',
        reason: 'no_ai_pause',
      });
    }
  });

  it('Validate hold whose rule text mentions a human is still taken over (judge text, not the customer)', () => {
    const d = decideTeamLateTakeover(
      settings,
      facts({
        now: ist('2026-10-30T11:40:00'),
        escalationCategory: 'validate_flagged',
        pauseReason:
          'Reply blocked by Validate (validator_blocked): Violated rule "Hand over to a human when the customer asks for a manager"',
      }),
    );
    expect(d.action).toBe('take_over');
  });

  it('already answered by the AI or already handled: no second reply', () => {
    expect(decideTeamLateTakeover(settings, importedChat({ aiAnsweredCustomerMessage: true })).action).toBe('skip');
    expect(decideTeamLateTakeover(settings, importedChat({ alreadyHandled: true })).action).toBe('skip');
  });

  it('stop label / vendor marker / lost stage → nothing', () => {
    expect(decideTeamLateTakeover(settings, importedChat({ stoppedByLabel: true }))).toEqual({
      action: 'skip',
      reason: 'stop_label',
    });
    expect(decideTeamLateTakeover(settings, importedChat({ noTakeoverMarker: true })).action).toBe('skip');
    expect(decideTeamLateTakeover(settings, importedChat({ closedStage: true })).action).toBe('skip');
  });

  it('angry / order-payment / manager → urgent task only, no AI reply', () => {
    expect(decideTeamLateTakeover(settings, importedChat({ escalationCategory: 'angry' }))).toMatchObject({
      action: 'needs_human',
      why: 'human_only',
    });
    expect(
      decideTeamLateTakeover(settings, importedChat({ pauseReason: 'Customer wants to confirm order, advance bhej deta hoon' })),
    ).toMatchObject({ action: 'needs_human', why: 'human_only' });
  });

  it('daily cap stops the third takeover', () => {
    expect(decideTeamLateTakeover(settings, importedChat({ takeoversToday: 2 }))).toEqual({
      action: 'skip',
      reason: 'daily_cap',
    });
  });
});

describe('passive (Extract Only) and disabled numbers', () => {
  it('backup mode: one reply from the passive number even if the chat says active', () => {
    for (const aiStatus of ['active', 'paused_by_system']) {
      expect(
        decideTeamLateTakeover(settings, importedChat({ instanceMode: 'passive', aiStatus })),
      ).toEqual({ action: 'take_over', reason: 'customer_waiting_30m', send: 'passive_once' });
    }
  });

  it('backup mode off: urgent task, no send', () => {
    expect(
      decideTeamLateTakeover({ ...settings, passiveBackup: false }, importedChat({ instanceMode: 'passive' })),
    ).toEqual({ action: 'needs_human', reason: 'customer_waiting_30m', why: 'passive_no_backup' });
  });

  it('disabled number never sends', () => {
    for (const aiStatus of ['active', 'paused_by_system']) {
      expect(
        decideTeamLateTakeover(settings, importedChat({ instanceMode: 'disabled', aiStatus })),
      ).toEqual({ action: 'skip', reason: 'instance_disabled' });
    }
  });

  it('task text names the time, the message and the reason (English app text)', () => {
    const text = needsHumanTaskText({
      why: 'passive_no_backup',
      customerMessage: 'Hii',
      customerMessageAt: ist('2026-11-01T22:54:00'),
      minutes: 30,
      timezone: TZ,
    });
    expect(text).toMatch(/Customer wrote 'Hii' at 10:54 pm, no reply for 30 min/i);
    expect(text).toMatch(/Extract Only/);
  });
});

describe('isRealCustomerMessage', () => {
  it('drops reactions, sticker-only and the customer\'s auto-reply; keeps greetings and photos', () => {
    expect(isRealCustomerMessage('Hii', {})).toBe(true);
    expect(isRealCustomerMessage('[Image]', { mediaType: 'image' })).toBe(true);
    expect(isRealCustomerMessage('', { mediaType: 'sticker' })).toBe(false);
    expect(isRealCustomerMessage('[Sticker]', {})).toBe(false);
    expect(isRealCustomerMessage('👍', { isReaction: true })).toBe(false);
    expect(isRealCustomerMessage('Thanks for contacting us', { isAutoReply: true })).toBe(false);
  });
});

describe('pause clock after a handoff (PR #280)', () => {
  it('takes over after 20 business minutes when the team did nothing', () => {
    expect(decideTeamLateTakeover(settings, facts())).toMatchObject({ action: 'take_over', reason: 'team_late_20m' });
  });

  it('waits until 20 minutes have passed', () => {
    const d = decideTeamLateTakeover(settings, facts({ now: ist('2026-10-30T11:12:00') }));
    expect(d).toMatchObject({ action: 'wait' });
    expect((d as any).waitMs).toBe(8 * MIN);
  });

  it('uses 10 minutes when Validate only blocked the AI reply', () => {
    const d = decideTeamLateTakeover(
      settings,
      facts({ escalationCategory: 'validate_flagged', now: ist('2026-10-30T11:10:00') }),
    );
    expect(d.action).toBe('take_over');
  });

  it('a team reply since the pause stops only the pause clock', () => {
    const d = decideTeamLateTakeover(settings, facts({ teamActedSincePause: true }));
    expect(d).toMatchObject({ action: 'wait' });
    expect((d as any).waitMs).toBe(4 * MIN); // customer clock: 10:59 + 30 = 11:29
  });

  it('skips when off or the 24h window has closed', () => {
    expect(decideTeamLateTakeover({ ...settings, enabled: false }, facts()).action).toBe('skip');
    expect(decideTeamLateTakeover(settings, facts({ windowClosed: true }))).toEqual({
      action: 'skip',
      reason: 'window_closed',
    });
  });
});

describe('markers', () => {
  it('vendor / junk / opted out never get the AI back', () => {
    expect(hasNoTakeoverMarker(['Type: Vendor'])).toBe(true);
    expect(hasNoTakeoverMarker(['Opted Out'])).toBe(true);
    expect(hasNoTakeoverMarker([], 'suplier')).toBe(true);
    expect(hasNoTakeoverMarker(['Src: Meta Ad', 'Type: Ghar Wala'], 'home_buyer')).toBe(false);
  });

  it('a visit-date handoff is not human-only', () => {
    expect(isHumanOnlyReason('Customer gave a date (November 30) for a visit')).toBe(false);
  });

  it('the model saying "requires human" is not the customer asking for one (prod reasons, 31 Oct)', () => {
    for (const reason of [
      'Escalation detected: Customer has provided a specific time (tomorrow at 4pm) for a video call, which requires human intervention to conduct.',
      'Escalation detected: Customer is ready to finalise a specific requirement for Alaska granite and is planning a factory visit, requiring human follow-up.',
      'Escalation detected: The customer is explicitly asking if the company provides labor services, which requires a human representative to clarify.',
    ]) {
      expect(isHumanOnlyReason(reason)).toBe(false);
    }
    for (const reason of [
      'Customer wants to talk to a human',
      'Customer asked for a real person',
      'Customer is asking to speak with someone from the team',
      'Customer requested a human',
      'Customer says bot se nahi, aapse baat karni hai',
      'Escalation detected: The customer has confirmed availability for a call regarding outstanding payments, triggering the handover for a human',
    ]) {
      expect(isHumanOnlyReason(reason)).toBe(true);
    }
  });
});
