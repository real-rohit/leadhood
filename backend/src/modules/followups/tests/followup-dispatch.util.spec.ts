import {
  isTerminalSkipReason,
  jitteredRequeueDueAt,
  jitteredDueAtBackfill,
  jitteredDueAtEvolutionBridge,
  resolveSessionKeeperNextDue,
  isInSessionLastChanceWindow,
  getSessionLastChanceAt,
  resetSessionKeeperMemory,
  SESSION_KEEPER_LAST_CHANCE_REMAINING_MS,
  SESSION_KEEPER_WINDOW_MS,
} from '../utils/followup-dispatch.util.js';

describe('followup-dispatch.util (Phase 3N)', () => {
  describe('isTerminalSkipReason', () => {
    it('returns false for soft out-of-context skips', () => {
      expect(isTerminalSkipReason('Message is redundant given last AI ping')).toBe(
        false,
      );
      expect(isTerminalSkipReason('Slightly out of context')).toBe(false);
    });

    it('returns true for terminal allowlisted reasons', () => {
      expect(isTerminalSkipReason('Customer said not interested')).toBe(true);
      expect(isTerminalSkipReason('Deal closed / won')).toBe(true);
      expect(isTerminalSkipReason('Lead marked lost')).toBe(true);
      expect(isTerminalSkipReason('Customer opted out')).toBe(true);
    });
  });

  describe('jitteredRequeueDueAt', () => {
    it('returns a due date within ~30s–10min window', () => {
      const now = Date.now();
      const due = jitteredRequeueDueAt(0);
      const delta = due.getTime() - now;
      expect(delta).toBeGreaterThanOrEqual(30_000);
      expect(delta).toBeLessThanOrEqual(10 * 60_000);
    });
  });

  describe('session-keeper last-chance (Phase 1 §6.3)', () => {
    const HOUR = 60 * 60 * 1000;

    it('detects last-chance window when ≤2h remaining', () => {
      const lastCustomer = new Date(Date.now() - 22.5 * HOUR);
      expect(isInSessionLastChanceWindow(lastCustomer)).toBe(true);
      const early = new Date(Date.now() - 5 * HOUR);
      expect(isInSessionLastChanceWindow(early)).toBe(false);
    });

    it('snaps next due to last-chance when gap would miss it', () => {
      // Customer messaged 21h ago → last-chance at T+22h = 1h from now
      // Gap 90m would land after last-chance → snap
      const now = Date.now();
      const lastCustomer = new Date(now - 21 * HOUR);
      const next = resolveSessionKeeperNextDue({
        lastCustomerAt: lastCustomer,
        gapMinutes: 90,
        lastChanceAlreadySent: false,
        now,
      });
      expect(next.skip).toBe(false);
      expect(next.isLastChance).toBe(true);
      expect(next.reason).toBe('snap_to_last_chance');
      expect(next.dueAt.getTime()).toBe(
        getSessionLastChanceAt(lastCustomer).getTime(),
      );
    });

    it('uses normal gap when plenty of window left', () => {
      const now = Date.now();
      const lastCustomer = new Date(now - 2 * HOUR);
      const next = resolveSessionKeeperNextDue({
        lastCustomerAt: lastCustomer,
        gapMinutes: 90,
        lastChanceAlreadySent: false,
        now,
      });
      expect(next.skip).toBe(false);
      expect(next.isLastChance).toBe(false);
      expect(next.reason).toBe('normal_gap');
      expect(next.dueAt.getTime()).toBe(now + 90 * 60 * 1000);
    });

    it('schedules immediate last-chance when already in ≤2h band', () => {
      const now = Date.now();
      const lastCustomer = new Date(now - 23 * HOUR);
      const next = resolveSessionKeeperNextDue({
        lastCustomerAt: lastCustomer,
        gapMinutes: 90,
        lastChanceAlreadySent: false,
        now,
      });
      expect(next.skip).toBe(false);
      expect(next.isLastChance).toBe(true);
      expect(next.reason).toBe('in_last_chance_window');
      expect(next.dueAt.getTime()).toBeGreaterThan(now);
      expect(next.dueAt.getTime() - now).toBeLessThanOrEqual(91_000);
    });

    it('skips when last-chance already sent', () => {
      const now = Date.now();
      const lastCustomer = new Date(now - 5 * HOUR);
      const next = resolveSessionKeeperNextDue({
        lastCustomerAt: lastCustomer,
        gapMinutes: 90,
        lastChanceAlreadySent: true,
        now,
      });
      expect(next.skip).toBe(true);
      expect(next.reason).toBe('last_chance_already_sent');
    });

    it('skips when window already closed', () => {
      const now = Date.now();
      const lastCustomer = new Date(now - SESSION_KEEPER_WINDOW_MS - HOUR);
      const next = resolveSessionKeeperNextDue({
        lastCustomerAt: lastCustomer,
        gapMinutes: 90,
        lastChanceAlreadySent: false,
        now,
      });
      expect(next.skip).toBe(true);
      expect(next.reason).toBe('window_closed');
    });

    it('resetSessionKeeperMemory clears touches and last-chance flag', () => {
      const reset = resetSessionKeeperMemory({
        session_keeper_touch_count: 2,
        session_keeper_last_chance_sent: true,
        other: 'keep',
      });
      expect(reset.session_keeper_touch_count).toBe(0);
      expect(reset.session_keeper_last_chance_sent).toBeUndefined();
      expect(reset.other).toBe('keep');
    });

    it('last-chance remaining constant is 2h', () => {
      expect(SESSION_KEEPER_LAST_CHANCE_REMAINING_MS).toBe(2 * HOUR);
    });
  });

  describe('safe backfill / evolution schedule jitter', () => {
    it('backfill due is at least ~15 minutes out', () => {
      const now = Date.now();
      const due = jitteredDueAtBackfill(0);
      expect(due.getTime() - now).toBeGreaterThanOrEqual(14 * 60_000);
    });

    it('evolution bridge due is at least ~2 hours out', () => {
      const now = Date.now();
      const due = jitteredDueAtEvolutionBridge(0);
      expect(due.getTime() - now).toBeGreaterThanOrEqual(2 * 60 * 60_000 - 1000);
    });
  });
});
