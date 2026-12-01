import {
  connectionEventTime,
  decideConnectionWebhook,
  isLoggedOutReason,
  statusFromEvolutionInstance,
} from './evolution-connection-state.util.js';

const T1 = '2026-11-05T10:44:31.000Z';
const T2 = '2026-11-05T10:44:37.000Z';

describe('evolution-connection-state.util', () => {
  it('treats 401 and 403 as logged out, other codes as blips', () => {
    expect(isLoggedOutReason(401)).toBe(true);
    expect(isLoggedOutReason('403')).toBe(true);
    for (const c of [200, 408, 428, 440, 503, 515, undefined, null]) {
      expect(isLoggedOutReason(c)).toBe(false);
    }
  });

  it('reads the event time from date_time', () => {
    expect(connectionEventTime({ date_time: '2026-11-05T10:44:31Z' })).toBe(T1);
    expect(connectionEventTime({})).toBeNull();
    expect(connectionEventTime({ date_time: 'nope' })).toBeNull();
  });

  describe('decideConnectionWebhook', () => {
    it('marks a 401 close as logged out even when saved as connected', () => {
      expect(
        decideConnectionWebhook({
          state: 'close',
          statusReason: 401,
          eventAt: T2,
          currentStatus: 'CONNECTED',
          meta: {},
        }),
      ).toEqual({ action: 'set', status: 'DISCONNECTED', loggedOut: true });
    });

    it('skips a late "open" older than the logout', () => {
      expect(
        decideConnectionWebhook({
          state: 'open',
          statusReason: 200,
          eventAt: T1,
          currentStatus: 'DISCONNECTED',
          meta: { connectionEventAt: T2, loggedOutAt: T2 },
        }),
      ).toEqual({ action: 'skip', why: 'stale' });
    });

    it('keeps a logged-out number down while Evolution says "connecting"', () => {
      expect(
        decideConnectionWebhook({
          state: 'connecting',
          statusReason: 200,
          eventAt: '2026-11-05T11:00:00.000Z',
          currentStatus: 'DISCONNECTED',
          meta: { connectionEventAt: T2, loggedOutAt: T2 },
        }).action,
      ).toBe('skip');
    });

    it('ignores "connecting" blips on a connected number', () => {
      expect(
        decideConnectionWebhook({
          state: 'connecting',
          eventAt: T2,
          currentStatus: 'CONNECTED',
          meta: {},
        }).action,
      ).toBe('skip');
    });

    it('a new "open" after the logout reconnects and clears the logout mark', () => {
      expect(
        decideConnectionWebhook({
          state: 'open',
          statusReason: 200,
          eventAt: '2026-11-05T12:00:00.000Z',
          currentStatus: 'DISCONNECTED',
          meta: { connectionEventAt: T2, loggedOutAt: T2 },
        }),
      ).toEqual({ action: 'set', status: 'CONNECTED', loggedOut: false });
    });

    it('a plain close still disconnects; same status is not rewritten', () => {
      expect(
        decideConnectionWebhook({
          state: 'close',
          statusReason: 428,
          eventAt: T1,
          currentStatus: 'CONNECTED',
          meta: {},
        }),
      ).toEqual({ action: 'set', status: 'DISCONNECTED', loggedOut: false });
      expect(
        decideConnectionWebhook({
          state: 'open',
          eventAt: T1,
          currentStatus: 'CONNECTED',
          meta: {},
        }).action,
      ).toBe('skip');
    });

    it('works without event times (old payloads)', () => {
      expect(
        decideConnectionWebhook({
          state: 'close',
          statusReason: 401,
          eventAt: null,
          currentStatus: 'CONNECTED',
          meta: { connectionEventAt: T2 },
        }),
      ).toEqual({ action: 'set', status: 'DISCONNECTED', loggedOut: true });
    });
  });

  it('reads the status from a fetchInstances row', () => {
    expect(statusFromEvolutionInstance({ connectionStatus: 'open', disconnectionReasonCode: 401 })).toBe(
      'CONNECTED',
    );
    expect(statusFromEvolutionInstance({ connectionStatus: 'close' })).toBe('DISCONNECTED');
    expect(
      statusFromEvolutionInstance({ connectionStatus: 'connecting', disconnectionReasonCode: 401 }),
    ).toBe('DISCONNECTED');
    expect(
      statusFromEvolutionInstance({ connectionStatus: 'connecting', disconnectionReasonCode: 428 }),
    ).toBeNull();
    expect(statusFromEvolutionInstance({})).toBeNull();
  });
});
