import {
  STALE_REPLY_MAX_DROPS,
  customerMessageGetsNoTurn,
  newestCustomerMessageAt,
  newestTurnWorthyCustomerMessage,
  staleDraftVerdict,
  staleReplyDropKey,
} from './stale-reply-guard.util.js';

describe('stale reply guard', () => {
  it('reads the newest customer message from newest-first rows', () => {
    const at = newestCustomerMessageAt([
      { senderType: 'user', createdAt: new Date('2026-11-03T11:18:20Z') },
      { senderType: 'customer', createdAt: new Date('2026-11-03T11:18:02Z') },
      { senderType: 'customer', createdAt: new Date('2026-11-03T11:17:00Z') },
    ]);
    expect(at?.toISOString()).toBe('2026-11-03T11:18:02.000Z');
    expect(newestCustomerMessageAt([{ senderType: 'user', createdAt: new Date() }])).toBeNull();
  });

  it('drops the draft when the customer wrote again after the turn read the chat', () => {
    expect(staleDraftVerdict({ newerCustomerMessage: true, dropsSoFar: 0 })).toBe('drop');
  });

  it('sends when nothing newer arrived', () => {
    expect(staleDraftVerdict({ newerCustomerMessage: false, dropsSoFar: 0 })).toBe('send');
    expect(staleDraftVerdict({ newerCustomerMessage: false, dropsSoFar: 5 })).toBe('send');
  });

  // The newer message's own job finds our reply on top of it and skips it, so a follow-up turn
  // must answer it once the stale draft is out.
  it('at the cap sends the draft and asks for a follow-up turn (customer keeps typing)', () => {
    expect(
      staleDraftVerdict({ newerCustomerMessage: true, dropsSoFar: STALE_REPLY_MAX_DROPS }),
    ).toBe('send_then_follow_up');
  });

  it('a row with no AI turn of its own never makes the draft stale', () => {
    expect(customerMessageGetsNoTurn({ isAutoReply: true })).toBe(true);
    expect(customerMessageGetsNoTurn({ closedDealGuard: { action: 'hold' } })).toBe(true);
    expect(customerMessageGetsNoTurn({ closedDealGuard: { action: 'review' } })).toBe(true);
    expect(customerMessageGetsNoTurn({ closedDealGuard: { action: 'reopen' } })).toBe(false);
    expect(customerMessageGetsNoTurn({})).toBe(false);
    expect(customerMessageGetsNoTurn(null)).toBe(false);
  });

  it('skips auto-reply and held rows when picking the newer customer message', () => {
    const auto = { createdAt: new Date('2026-11-04T10:00:05Z'), metadata: { isAutoReply: true } };
    const held = { createdAt: new Date('2026-11-04T10:00:04Z'), metadata: { closedDealGuard: { action: 'hold' } } };
    const real = { createdAt: new Date('2026-11-04T10:00:03Z'), metadata: {} };
    expect(newestTurnWorthyCustomerMessage([auto, held])).toBeNull();
    expect(newestTurnWorthyCustomerMessage([auto, held, real])).toBe(real);
    expect(newestTurnWorthyCustomerMessage([])).toBeNull();
  });

  it('keys the counter per conversation', () => {
    expect(staleReplyDropKey('c1')).not.toBe(staleReplyDropKey('c2'));
  });
});
