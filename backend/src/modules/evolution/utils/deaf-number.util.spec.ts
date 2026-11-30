import {
  decideDeafAction,
  isDeaf,
  isQuietHours,
  isLagging,
  isSilent,
  type AckHealthState,
} from './deaf-number.util.js';

const now = new Date('2026-11-15T10:00:00Z');
const minsAgo = (m: number) => new Date(now.getTime() - m * 60_000);
const fresh: AckHealthState = {
  ackHealth: null,
  deafSince: null,
  lastAutoRestartAt: null,
};

describe('deaf-number detector', () => {
  it('needs at least 5 sends and no ack', () => {
    expect(isDeaf({ sent: 4, acked: 0 })).toBe(false);
    expect(isDeaf({ sent: 5, acked: 0 })).toBe(true);
    expect(isDeaf({ sent: 135, acked: 1 })).toBe(false);
  });

  it('does nothing for a healthy or quiet number', () => {
    expect(decideDeafAction(fresh, { sent: 20, acked: 3 }, now).kind).toBe(
      'none',
    );
    expect(decideDeafAction(fresh, { sent: 2, acked: 0 }, now).kind).toBe(
      'none',
    );
    expect(
      decideDeafAction(
        { ...fresh, ackHealth: 'ok' },
        { sent: 0, acked: 0 },
        now,
      ).kind,
    ).toBe('none');
  });

  it('restarts on first detection', () => {
    expect(decideDeafAction(fresh, { sent: 12, acked: 0 }, now).kind).toBe(
      'restart',
    );
    expect(
      decideDeafAction(
        { ...fresh, ackHealth: 'ok' },
        { sent: 12, acked: 0 },
        now,
      ).kind,
    ).toBe('restart');
  });

  it('asks for a re-link when still deaf after the restart', () => {
    const afterRestart: AckHealthState = {
      ackHealth: 'deaf',
      deafSince: minsAgo(10),
      lastAutoRestartAt: minsAgo(10),
    };
    expect(
      decideDeafAction(afterRestart, { sent: 8, acked: 0 }, now).kind,
    ).toBe('needs_relink');
  });

  it('retries the restart when the first one never went through', () => {
    const failed: AckHealthState = {
      ackHealth: 'deaf',
      deafSince: minsAgo(10),
      lastAutoRestartAt: null,
    };
    expect(decideDeafAction(failed, { sent: 8, acked: 0 }, now).kind).toBe(
      'restart',
    );
  });

  it('keeps one restart per hour: deaf again soon after a restart means re-link', () => {
    const recovered: AckHealthState = {
      ackHealth: 'ok',
      deafSince: null,
      lastAutoRestartAt: minsAgo(40),
    };
    expect(decideDeafAction(recovered, { sent: 8, acked: 0 }, now).kind).toBe(
      'needs_relink',
    );
    const longAgo: AckHealthState = {
      ackHealth: 'ok',
      deafSince: null,
      lastAutoRestartAt: minsAgo(61),
    };
    expect(decideDeafAction(longAgo, { sent: 8, acked: 0 }, now).kind).toBe(
      'restart',
    );
  });

  it('waits once a re-link is needed, then retries a restart every 2 hours', () => {
    const relink: AckHealthState = {
      ackHealth: 'needs_relink',
      deafSince: minsAgo(30),
      lastAutoRestartAt: minsAgo(20),
    };
    expect(decideDeafAction(relink, { sent: 30, acked: 0 }, now).kind).toBe(
      'wait',
    );
    // Incident 2026-11-20: marked two days earlier, one restart, then silence for good.
    const stale: AckHealthState = {
      ackHealth: 'needs_relink',
      deafSince: minsAgo(48 * 60),
      lastAutoRestartAt: minsAgo(48 * 60),
    };
    expect(decideDeafAction(stale, { sent: 30, acked: 0 }, now).kind).toBe(
      'retry_restart',
    );
    // Even when nobody sends (agents gave up), the retry still runs.
    expect(decideDeafAction(stale, { sent: 0, acked: 0 }, now).kind).toBe(
      'retry_restart',
    );
    expect(
      decideDeafAction(
        { ...stale, lastAutoRestartAt: minsAgo(60) },
        { sent: 0, acked: 0 },
        now,
      ).kind,
    ).toBe('wait');
  });

  it('a customer message coming in proves the number works', () => {
    const relink: AckHealthState = {
      ackHealth: 'needs_relink',
      deafSince: minsAgo(30),
      lastAutoRestartAt: minsAgo(20),
    };
    expect(
      decideDeafAction(relink, { sent: 0, acked: 0, received: 1 }, now).kind,
    ).toBe('recovered');
    expect(
      decideDeafAction(fresh, { sent: 9, acked: 0, received: 2 }, now).kind,
    ).toBe('none');
  });

  it('clears on its own when acks come back', () => {
    const relink: AckHealthState = {
      ackHealth: 'needs_relink',
      deafSince: minsAgo(30),
      lastAutoRestartAt: minsAgo(20),
    };
    expect(decideDeafAction(relink, { sent: 6, acked: 1 }, now).kind).toBe(
      'recovered',
    );
    expect(
      decideDeafAction(
        { ...relink, ackHealth: 'deaf' },
        { sent: 6, acked: 2 },
        now,
      ).kind,
    ).toBe('recovered');
  });
});

describe('silent-number check (2026-11-20: dead while nobody sent from Leadhood)', () => {
  // 2026-11-20 07:00 UTC = 12:30 IST, a working hour.
  const day = new Date('2026-11-20T07:00:00Z');
  const ago = (m: number) => new Date(day.getTime() - m * 60_000);
  const busyThenNothing = {
    sent: 0,
    acked: 0,
    inboundRecent: 0,
    inboundBefore: 40,
    quietHours: false,
  };

  it('knows Indian night hours', () => {
    expect(isQuietHours(new Date('2026-11-20T07:00:00Z'))).toBe(false); // 12:30 IST
    expect(isQuietHours(new Date('2026-11-20T17:00:00Z'))).toBe(true); // 22:30 IST
    expect(isQuietHours(new Date('2026-11-20T02:00:00Z'))).toBe(true); // 07:30 IST
    expect(isQuietHours(new Date('2026-11-20T02:45:00Z'))).toBe(false); // 08:15 IST
  });

  it('a busy number that keeps sending but has heard nothing for hours is caught (2026-11-24)', () => {
    // 1111: silent since 10 AM, so the 3-hour baseline is 0 too; it still sent 25 messages/hour.
    const longDeaf = { sent: 0, acked: 0, inboundRecent: 0, inboundBefore: 0, inboundDay: 336, sentRecent: 26, quietHours: false };
    expect(isSilent(longDeaf)).toBe(true);
    expect(isSilent({ ...longDeaf, sentRecent: 3 })).toBe(false); // not sending: silence proves nothing
    expect(isSilent({ ...longDeaf, inboundDay: 40 })).toBe(false); // a quiet number
    expect(isSilent({ ...longDeaf, inboundRecent: 1 })).toBe(false);
    expect(isSilent({ ...longDeaf, quietHours: true })).toBe(false);
  });

  it('a busy number that suddenly gets nothing is restarted', () => {
    expect(isSilent(busyThenNothing)).toBe(true);
    expect(decideDeafAction(fresh, busyThenNothing, day).kind).toBe('restart');
  });

  it('a quiet number, a few messages, or night hours are left alone', () => {
    expect(
      decideDeafAction(fresh, { ...busyThenNothing, inboundBefore: 3 }, day)
        .kind,
    ).toBe('none');
    expect(
      decideDeafAction(fresh, { ...busyThenNothing, quietHours: true }, day)
        .kind,
    ).toBe('none');
    expect(
      decideDeafAction(fresh, { ...busyThenNothing, inboundRecent: 2 }, day)
        .kind,
    ).toBe('none');
  });

  it('gives a restart 45 minutes, then asks for a re-link', () => {
    const restarted: AckHealthState = {
      ackHealth: 'deaf',
      deafSince: ago(20),
      lastAutoRestartAt: ago(20),
    };
    expect(decideDeafAction(restarted, busyThenNothing, day).kind).toBe('wait');
    expect(
      decideDeafAction(
        { ...restarted, deafSince: ago(50), lastAutoRestartAt: ago(50) },
        busyThenNothing,
        day,
      ).kind,
    ).toBe('needs_relink');
  });

  it('any message coming in after the restart clears it', () => {
    const restarted: AckHealthState = {
      ackHealth: 'deaf',
      deafSince: ago(20),
      lastAutoRestartAt: ago(20),
    };
    expect(
      decideDeafAction(
        restarted,
        { ...busyThenNothing, inboundRecent: 1 },
        day,
      ).kind,
    ).toBe('recovered');
  });
});

describe('lagging number (messages arrive hours late)', () => {
  const lagging = { sent: 10, acked: 10, inboundRecent: 0, inboundBefore: 0, inboundLate: 9, quietHours: false };

  it('flags a number whose only incoming messages are late', () => {
    expect(isLagging(lagging)).toBe(true);
    expect(isLagging({ ...lagging, inboundRecent: 1 })).toBe(false);
    expect(isLagging({ ...lagging, inboundLate: 2 })).toBe(false);
  });

  it('restarts it even though its sends are acked', () => {
    expect(decideDeafAction(fresh, lagging, now).kind).toBe('restart');
  });

  it('acks alone do not clear it after a restart: it needs a re-link', () => {
    const afterRestart: AckHealthState = { ackHealth: 'deaf', deafSince: minsAgo(120), lastAutoRestartAt: minsAgo(60) };
    expect(decideDeafAction(afterRestart, lagging, now).kind).toBe('needs_relink');
  });

  it('recovers once messages come in on time again', () => {
    const afterRestart: AckHealthState = { ackHealth: 'deaf', deafSince: minsAgo(120), lastAutoRestartAt: minsAgo(60) };
    expect(decideDeafAction(afterRestart, { ...lagging, inboundRecent: 4 }, now).kind).toBe('recovered');
  });
});
