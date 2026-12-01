import {
  cleanSendSafetyPatch,
  resolveSendSafety,
  SEND_SAFETY_DEFAULTS,
} from './send-safety.util.js';

describe('WhatsApp send safety setting', () => {
  it('is on with defaults when never saved', () => {
    expect(resolveSendSafety({})).toEqual(SEND_SAFETY_DEFAULTS);
    expect(resolveSendSafety(null)).toEqual(SEND_SAFETY_DEFAULTS);
  });

  it('keeps saved values and clamps bad ones', () => {
    const s = resolveSendSafety({
      whatsappSendSafety: {
        deafWatchdog: false,
        perChatPerMinute: 500,
        perNumberPerMinute: 'x',
      },
    });
    expect(s.deafWatchdog).toBe(false);
    expect(s.burstGuard).toBe(true);
    expect(s.perChatPerMinute).toBe(60);
    expect(s.perNumberPerMinute).toBe(SEND_SAFETY_DEFAULTS.perNumberPerMinute);
  });

  it('patch keeps only the fields sent', () => {
    expect(
      cleanSendSafetyPatch({
        burstGuard: false,
        sameTextPer10Min: '3',
        foo: 1,
        deafWatchdog: undefined,
      }),
    ).toEqual({
      burstGuard: false,
      sameTextPer10Min: 3,
    });
  });
});
