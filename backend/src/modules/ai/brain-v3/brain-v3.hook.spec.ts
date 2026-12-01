import { BRAIN_V3_TURN, brainV3Handles } from './brain-v3.hook.js';

const ctx: any = { event: { organizationId: 'o', conversationId: 'c' } };

describe('brainV3Handles (the reply-path hook)', () => {
  it('is false without a module ref, a provider, or on any error', async () => {
    expect(await brainV3Handles(undefined, ctx)).toBe(false);
    expect(await brainV3Handles({ get: () => undefined }, ctx)).toBe(false);
    expect(
      await brainV3Handles(
        {
          get: () => {
            throw new Error('no provider');
          },
        },
        ctx,
      ),
    ).toBe(false);
    expect(
      await brainV3Handles(
        {
          get: () => ({
            handleTurn: async () => {
              throw new Error('boom');
            },
          }),
        },
        ctx,
      ),
    ).toBe(false);
  });

  it('is true only when v3 handled the turn', async () => {
    const get = jest.fn(() => ({
      handleTurn: async () => ({ handled: true }),
    }));
    expect(await brainV3Handles({ get }, ctx)).toBe(true);
    expect(get).toHaveBeenCalledWith(BRAIN_V3_TURN, { strict: false });
    expect(
      await brainV3Handles(
        { get: () => ({ handleTurn: async () => ({ handled: false }) }) },
        ctx,
      ),
    ).toBe(false);
  });
});
