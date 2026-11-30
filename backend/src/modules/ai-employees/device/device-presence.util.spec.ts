import { attendedMinutesLeft, deviceAttended, deviceReachable, presenceState } from './device-presence.util.js';

const NOW = 1_800_000_000_000;
const s = (sec: number) => NOW - sec * 1000;

describe('device-presence.util (isOnline matrix)', () => {
  const live = { panelSeenAt: s(10), lastClickAt: s(60), endedAt: null };

  it.each([
    ['socket presence fresh', { presenceAt: s(10), session: live }, 'attended'],
    ['only a recent pull', { lastPullAt: s(80), session: live }, 'attended'],
    ['pull too old', { lastPullAt: s(95), session: live }, 'offline'],
    ['revoked', { presenceAt: s(1), revoked: true, session: live }, 'offline'],
    ['no session', { presenceAt: s(1), session: null }, 'online'],
    ['session ended', { presenceAt: s(1), session: { ...live, endedAt: s(5) } }, 'online'],
    ['panel heartbeat too old', { presenceAt: s(1), session: { ...live, panelSeenAt: s(61) } }, 'online'],
    ['panel never seen', { presenceAt: s(1), session: { ...live, panelSeenAt: null } }, 'online'],
    ['click 29 min ago', { presenceAt: s(1), session: { ...live, lastClickAt: s(29 * 60) } }, 'attended'],
    ['click 31 min ago', { presenceAt: s(1), session: { ...live, lastClickAt: s(31 * 60) } }, 'online'],
    ['nothing at all', {}, 'offline'],
  ])('%s', (_name, facts, state) => {
    expect(presenceState(facts as never, NOW)).toBe(state);
    expect(deviceAttended(facts as never, NOW)).toBe(state === 'attended');
    expect(deviceReachable(facts as never, NOW)).toBe(state !== 'offline');
  });

  it('minutes left on the session timer', () => {
    expect(attendedMinutesLeft(s(6 * 60), NOW)).toBe(24);
    expect(attendedMinutesLeft(s(40 * 60), NOW)).toBe(0);
    expect(attendedMinutesLeft(null, NOW)).toBe(0);
  });
});
