import {
  decideBrainV3,
  inRollout,
  resolveBrainV3Flag,
  rolloutBucket,
} from './brain-v3-flag.util.js';

const on = (chatBrainV3: unknown) => ({
  enabledModules: { chatBrainV3: true },
  chatBrainV3,
});

describe('chat brain v3 flag', () => {
  it('defaults to off at 0% on Sonnet 5.5, low effort', () => {
    expect(resolveBrainV3Flag(undefined)).toEqual({
      mode: 'off',
      rolloutPercent: 0,
      model: 'claude-sonnet-5-5',
      effort: 'low',
    });
    expect(
      resolveBrainV3Flag({
        mode: 'turbo',
        rolloutPercent: 250,
        model: 'gpt-x',
        effort: 'max',
      }),
    ).toEqual({
      mode: 'off',
      rolloutPercent: 100,
      model: 'claude-sonnet-5-5',
      effort: 'low',
    });
  });

  it('hashes a conversation to the same bucket every time', () => {
    const id = '3f1c2a10-8a5e-4d5f-9b1e-1a2b3c4d5e6f';
    expect(rolloutBucket(id)).toBe(rolloutBucket(id));
    expect(rolloutBucket(id)).toBeGreaterThanOrEqual(0);
    expect(rolloutBucket(id)).toBeLessThan(100);
  });

  it('takes about the asked share of chats, and raising it only adds chats', () => {
    const ids = Array.from(
      { length: 4000 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    const at10 = ids.filter((id) => inRollout(id, 10));
    const at50 = ids.filter((id) => inRollout(id, 50));
    expect(at10.length / ids.length).toBeGreaterThan(0.07);
    expect(at10.length / ids.length).toBeLessThan(0.13);
    expect(at50.length / ids.length).toBeGreaterThan(0.45);
    expect(at50.length / ids.length).toBeLessThan(0.55);
    const set50 = new Set(at50);
    expect(at10.every((id) => set50.has(id))).toBe(true);
    expect(ids.filter((id) => inRollout(id, 0))).toHaveLength(0);
    expect(ids.filter((id) => inRollout(id, 100))).toHaveLength(ids.length);
  });

  it('runs only with the module on, a mode and the chat in the rollout', () => {
    const conv = 'c-1';
    expect(
      decideBrainV3(
        { chatBrainV3: { mode: 'live', rolloutPercent: 100 } },
        conv,
      ),
    ).toEqual({ run: false, reason: 'module_off' });
    expect(
      decideBrainV3(on({ mode: 'off', rolloutPercent: 100 }), conv),
    ).toEqual({ run: false, reason: 'mode_off' });
    expect(
      decideBrainV3(on({ mode: 'shadow', rolloutPercent: 0 }), conv),
    ).toEqual({ run: false, reason: 'not_in_rollout' });
    const d = decideBrainV3(on({ mode: 'shadow', rolloutPercent: 100 }), conv);
    expect(d.run && d.mode).toBe('shadow');
  });
});
