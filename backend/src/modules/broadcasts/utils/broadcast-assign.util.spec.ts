import {
  buildBroadcastInstanceLookup,
  firstMatchingBroadcastPid,
  pickBroadcastInstance,
} from './broadcast-assign.util.js';

describe('pickBroadcastInstance', () => {
  const selectedByPid = new Map([
    ['evo-priyanka', 'uuid-p'],
    ['evo-sourabh', 'uuid-s'],
  ]);
  const rrOrder = ['uuid-p', 'uuid-s'];

  it('sticks to the existing Evolution number when it is selected', () => {
    expect(
      pickBroadcastInstance({
        preferredProviderInstanceId: 'evo-priyanka',
        selectedByPid,
        rrOrder,
        rrIndex: 0,
      }),
    ).toEqual({ instanceId: 'uuid-p', via: 'preferred', nextRr: 0 });
  });

  it('round-robins when the last thread is not in the selected set', () => {
    expect(
      pickBroadcastInstance({
        preferredProviderInstanceId: 'doubletick-1',
        selectedByPid,
        rrOrder,
        rrIndex: 1,
      }),
    ).toEqual({ instanceId: 'uuid-s', via: 'round_robin', nextRr: 2 });
  });
});

describe('buildBroadcastInstanceLookup', () => {
  it('matches both the row UUID and Evolution providerInstanceId', () => {
    const map = buildBroadcastInstanceLookup([
      { id: 'uuid-a', providerInstanceId: 'evo-ankit' },
    ]);
    expect(map.get('uuid-a')).toBe('uuid-a');
    expect(map.get('evo-ankit')).toBe('uuid-a');
  });
});

describe('firstMatchingBroadcastPid', () => {
  it('skips Instagram/other pids and uses the Evolution number that is selected', () => {
    const selectedByPid = buildBroadcastInstanceLookup([
      { id: 'uuid-a', providerInstanceId: 'evo-ankit' },
    ]);
    expect(
      firstMatchingBroadcastPid(
        ['ig-instance', 'evo-ankit'],
        selectedByPid,
      ),
    ).toBe('evo-ankit');
  });

  it('falls back to origin when last Evolution number is not selected', () => {
    const selectedByPid = buildBroadcastInstanceLookup([
      { id: 'uuid-a', providerInstanceId: 'evo-ankit' },
    ]);
    expect(
      firstMatchingBroadcastPid(
        ['evo-sourabh', 'evo-ankit'],
        selectedByPid,
      ),
    ).toBe('evo-ankit');
  });
});
