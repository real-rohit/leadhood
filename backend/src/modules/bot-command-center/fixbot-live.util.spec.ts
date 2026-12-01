import { agentExpiry, checkRunAt, isThreadId, newWebThreadId, pickHue, presenceOf, repeatMinutes } from './fixbot-live.util.js';

describe('fixbot-live util', () => {
  const now = Date.parse('2026-11-24T10:00:00Z');

  it('makes sortable, file-safe web thread ids', () => {
    const id = newWebThreadId(new Date(now), () => 0.5);
    expect(id).toMatch(/^web-20261124-100000-[0-9a-z]{4}$/);
    expect(isThreadId(id)).toBe(true);
    expect(isThreadId('../etc')).toBe(false);
    expect(isThreadId('a b')).toBe(false);
  });

  it('agent expiry: null = permanent, clamped 5 min … 90 days', () => {
    expect(agentExpiry(null, now)).toBeNull();
    expect(agentExpiry(0, now)).toBeNull();
    expect(agentExpiry(60, now)?.toISOString()).toBe('2026-11-24T11:00:00.000Z');
    expect(agentExpiry(1, now)?.toISOString()).toBe('2026-11-24T10:05:00.000Z');
    expect(agentExpiry(10 ** 9, now)!.getTime()).toBe(now + 90 * 24 * 60 * 60_000);
  });

  it('repeat and run-at validation', () => {
    expect(repeatMinutes(10)).toBe(30);
    expect(repeatMinutes(null)).toBeNull();
    expect(checkRunAt('2026-11-24T09:00:00Z', now)!.getTime()).toBe(now);
    expect(checkRunAt('nonsense', now)).toBeNull();
    expect(checkRunAt('2028-01-01T00:00:00Z', now)).toBeNull();
  });

  it('hue falls back to the palette', () => {
    expect(pickHue('teal')).toBe('teal');
    expect(pickHue('neon', 1)).toBe('teal');
  });

  it('presence from the heartbeat', () => {
    const at = new Date(now - 20_000).toISOString();
    expect(presenceOf(null, null, now)).toBe('offline');
    expect(presenceOf({ at: new Date(now - 10 * 60_000).toISOString() }, null, now)).toBe('offline');
    expect(presenceOf({ at, running: [{}] }, null, now)).toBe('working');
    expect(presenceOf({ at, running: [], paused: true }, null, now)).toBe('paused');
    expect(presenceOf({ at, running: [{}], limitUntil: new Date(now + 60_000).toISOString() }, null, now)).toBe('limited');
    expect(presenceOf({ at, running: [] }, null, now)).toBe('idle');
  });
});
