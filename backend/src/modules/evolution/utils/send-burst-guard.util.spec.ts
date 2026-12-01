import {
  burstRules,
  reserveSlot,
  SAME_TEXT_MIN_LENGTH,
} from './send-burst-guard.util.js';
import { SEND_SAFETY_DEFAULTS } from './send-safety.util.js';

const pid = 'priyanka';

describe('send burst guard', () => {
  it('lets a normal burst through and spaces the rest to one chat (none dropped)', () => {
    const store = new Map<string, number>();
    const now = 1_000_000;
    // 30 photos to one chat in the same second (incident 2026-11-15).
    const waits = Array.from(
      { length: 30 },
      () =>
        reserveSlot(
          store,
          burstRules(SEND_SAFETY_DEFAULTS, {
            providerInstanceId: pid,
            to: '919800000001',
          }),
          now,
        ) - now,
    );
    expect(waits.slice(0, 8).every((w) => w === 0)).toBe(true);
    expect(waits[8]).toBeCloseTo(60_000 / 8);
    // Each later send gets a later slot: order kept, nothing lost.
    for (let i = 9; i < waits.length; i++)
      expect(waits[i]).toBeGreaterThan(waits[i - 1]);
    expect(waits).toHaveLength(30);
  });

  it('spaces the same long text sent to many chats', () => {
    const store = new Map<string, number>();
    const now = 5_000_000;
    const text = 'Namaste, our new marble stock has arrived, visit us today!';
    expect(text.length).toBeGreaterThanOrEqual(SAME_TEXT_MIN_LENGTH);
    const waits = Array.from(
      { length: 25 },
      (_, i) =>
        reserveSlot(
          store,
          burstRules(SEND_SAFETY_DEFAULTS, {
            providerInstanceId: pid,
            to: `91980000${1000 + i}`,
            text,
          }),
          now,
        ) - now,
    );
    expect(waits.filter((w) => w === 0)).toHaveLength(5);
    // 5 per 10 minutes: one every 2 minutes after the first 5.
    expect(waits[5]).toBeCloseTo(120_000);
    expect(waits[24]).toBeCloseTo(20 * 120_000);
  });

  it('does not treat short or different texts as repeats', () => {
    expect(
      burstRules(SEND_SAFETY_DEFAULTS, {
        providerInstanceId: pid,
        to: '1',
        text: 'ok thanks',
      }),
    ).toHaveLength(2);
    const a = burstRules(SEND_SAFETY_DEFAULTS, {
      providerInstanceId: pid,
      to: '1',
      text: 'Your order of 20 slabs is ready',
    });
    const b = burstRules(SEND_SAFETY_DEFAULTS, {
      providerInstanceId: pid,
      to: '2',
      text: 'your order of 20  slabs is READY',
    });
    const c = burstRules(SEND_SAFETY_DEFAULTS, {
      providerInstanceId: pid,
      to: '3',
      text: 'Your order of 21 slabs is ready',
    });
    expect(a[2].key).toBe(b[2].key);
    expect(a[2].key).not.toBe(c[2].key);
  });

  it('frees slots again as time passes', () => {
    const store = new Map<string, number>();
    const rules = () =>
      burstRules(SEND_SAFETY_DEFAULTS, {
        providerInstanceId: pid,
        to: '919800000009',
      });
    for (let i = 0; i < 8; i++) reserveSlot(store, rules(), 0);
    expect(reserveSlot(store, rules(), 0)).toBeGreaterThan(0);
    expect(reserveSlot(store, rules(), 5 * 60_000)).toBe(5 * 60_000);
  });
});
