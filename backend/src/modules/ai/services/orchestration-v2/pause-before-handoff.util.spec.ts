import { escalationCategoryForReason, findCallbackPromise, pauseBeforeHandoff, readPendingHandoffRetry } from './pause-before-handoff.util';

describe('pauseBeforeHandoff', () => {
  it('returns true on the first try and false after two failures', async () => {
    const ok = jest.fn().mockResolvedValue(undefined);
    expect(await pauseBeforeHandoff(ok as any, { organizationId: 'o', conversationId: 'c', reason: 'r', options: {} })).toBe(true);
    const bad = jest.fn().mockRejectedValue(new Error('db down'));
    const onFailed = jest.fn();
    expect(await pauseBeforeHandoff(bad as any, { organizationId: 'o', conversationId: 'c', reason: 'r', options: {}, onFailed })).toBe(false);
    expect(bad).toHaveBeenCalledTimes(2);
    expect(onFailed).toHaveBeenCalledTimes(1);
  });
  it('maps anger words to the angry category', () => {
    expect(escalationCategoryForReason('customer is angry')).toBe('angry');
    expect(escalationCategoryForReason('wants a site visit')).toBe('handoff');
  });
});

describe('findCallbackPromise', () => {
  it('catches "team will call you" in English, Hinglish and Hindi', () => {
    expect(findCallbackPromise('Hamari team aapko jaldi call karegi.')).toBeTruthy();
    expect(findCallbackPromise('Our team will get back to you shortly.')).toBeTruthy();
    expect(findCallbackPromise('Aapko call kiya jayega.')).toBeTruthy();
    expect(findCallbackPromise('Hum aapse contact karenge.')).toBeTruthy();
    expect(findCallbackPromise('हमारी टीम आपको कॉल करेगी।')).toBeTruthy();
    expect(findCallbackPromise('Someone will reach out today.')).toBeTruthy();
  });
  it('leaves a reply that gives the number or answers itself', () => {
    expect(findCallbackPromise('Aap team ko +91 98xxx par call ya WhatsApp kar sakte hain.')).toBeNull();
    expect(findCallbackPromise('Rainforest Brown ₹185/sqft hai, photo bhej raha hoon.')).toBeNull();
    expect(findCallbackPromise('Please call us on this number anytime.')).toBeNull();
  });
});

describe('readPendingHandoffRetry', () => {
  it('reads a valid marker and ignores junk', () => {
    expect(readPendingHandoffRetry({ pendingHandoffRetry: { reason: 'site visit', at: '2026-11-03T00:00:00.000Z', attempts: 2 } })).toEqual({
      reason: 'site visit',
      at: '2026-11-03T00:00:00.000Z',
      attempts: 2,
    });
    expect(readPendingHandoffRetry({ pendingHandoffRetry: { reason: '' } })).toBeNull();
    expect(readPendingHandoffRetry({})).toBeNull();
    expect(readPendingHandoffRetry(null)).toBeNull();
  });
});
