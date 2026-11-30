import { pickReadyRecipient } from './broadcast-window.util.js';

describe('pickReadyRecipient', () => {
  it('returns empty when there are no recipients', () => {
    expect(pickReadyRecipient([], () => 0)).toEqual({ kind: 'empty' });
  });

  it('picks the first in-window recipient even if an earlier one is waiting', () => {
    const pick = pickReadyRecipient(
      [
        { id: 'us', delay: 3_600_000 },
        { id: 'in', delay: 0 },
        { id: 'ae', delay: 0 },
      ],
      (row) => row.delay,
    );
    expect(pick).toEqual({ kind: 'ready', recipient: { id: 'in', delay: 0 } });
  });

  it('waits for the soonest window when nobody is ready', () => {
    const pick = pickReadyRecipient(
      [
        { id: 'a', delay: 90_000 },
        { id: 'b', delay: 30_000 },
      ],
      (row) => row.delay,
    );
    expect(pick).toEqual({ kind: 'wait', delayMs: 30_000 });
  });
});
