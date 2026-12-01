import { canBeDoneFor, onBehalfFor, readOnBehalf } from './on-behalf.util.js';

const at = new Date('2026-11-14T10:00:00Z');
const mark = {
  forUserId: 'worker',
  byUserId: 'owner',
  at: '2026-11-14T09:59:00Z',
};

describe('done for someone', () => {
  it('reads a well-formed mark only', () => {
    expect(readOnBehalf({ onBehalf: mark })).toEqual(mark);
    expect(readOnBehalf({ onBehalf: { forUserId: 'worker' } })).toBeNull();
    expect(readOnBehalf({})).toBeNull();
    expect(readOnBehalf(null)).toBeNull();
  });

  it('applies to the slip of the person who set it, while fresh', () => {
    expect(onBehalfFor({ onBehalf: mark }, 'owner', at)).toEqual(mark);
  });

  it('does not apply to another person, a stale mark or oneself', () => {
    expect(onBehalfFor({ onBehalf: mark }, 'someone', at)).toBeNull();
    expect(onBehalfFor({ onBehalf: mark }, null, at)).toBeNull();
    expect(
      onBehalfFor(
        { onBehalf: { ...mark, at: '2026-11-14T09:00:00Z' } },
        'owner',
        at,
      ),
    ).toBeNull();
    expect(
      onBehalfFor({ onBehalf: { ...mark, forUserId: 'owner' } }, 'owner', at),
    ).toBeNull();
  });

  it('lets a step be done only for its own people', () => {
    expect(
      canBeDoneFor(
        { assignedToId: 'worker', candidateUserIds: null },
        'worker',
      ),
    ).toBe(true);
    expect(
      canBeDoneFor(
        { assignedToId: null, candidateUserIds: ['a', 'worker'] },
        'worker',
      ),
    ).toBe(true);
    expect(
      canBeDoneFor({ assignedToId: 'other', candidateUserIds: [] }, 'worker'),
    ).toBe(false);
  });
});
