import {
  correctOrHold,
  judgeUnavailableReason,
  validateHoldReason,
} from './validate-gate.util.js';
import { classifyPauseReason } from '../../constants/escalation-category.js';

// Prod case 387e95dc (3 Nov 2026): Alaska lot rates without the range line.
const DRAFT =
  'Thanks Pankaj, 500 sqft noted. Armani Gold at ₹208/sqft, Alaska Red at ₹180/sqft, and Armani Pink at ₹179/sqft. Which colour do you like?';

describe('correctOrHold', () => {
  it('corrected path: a rewrite that passes the code checks is sent', async () => {
    const rewrite =
      'Thanks Pankaj, 500 sqft noted. Armani Gold ₹208/sqft or Alaska Red ₹180/sqft — which colour?';
    const check = jest.fn().mockReturnValue(null);
    const result = await correctOrHold({
      regenerate: async () => rewrite,
      checkCorrection: check,
    });
    expect(result).toEqual({ kind: 'corrected', message: rewrite });
    expect(check).toHaveBeenCalledWith(rewrite);
  });

  it('runs the rewrite exactly once (existing single-retry limit)', async () => {
    const regenerate = jest.fn().mockResolvedValue('x');
    await correctOrHold({ regenerate, checkCorrection: () => 'rejected' });
    expect(regenerate).toHaveBeenCalledTimes(1);
  });

  it('rewrite still fails a code check: held, the draft is not returned for sending', async () => {
    const result = await correctOrHold({
      regenerate: async () => `${DRAFT} Range ₹125–490/sqft.`,
      checkCorrection: () =>
        'Correction introduced numbers not in the draft: 125, 490',
    });
    expect(result).toMatchObject({
      kind: 'held',
      correctionRejected:
        'Correction introduced numbers not in the draft: 125, 490',
    });
    // Nothing comes back to send: the rejected retry is only kept for the person (retryDraft).
    expect('message' in result).toBe(false);
  });

  it('rewrite unchanged: held', async () => {
    const result = await correctOrHold({
      regenerate: async () => DRAFT,
      checkCorrection: (c) =>
        c === DRAFT ? 'Correction did not change the blocked text' : null,
    });
    expect(result.kind).toBe('held');
  });

  it('rewrite returns nothing: held', async () => {
    for (const out of [null, '', '   ']) {
      const result = await correctOrHold({
        regenerate: async () => out,
        checkCorrection: () => null,
      });
      expect(result).toEqual({
        kind: 'held',
        correctionRejected: 'Correction returned no reply',
      });
    }
  });

  it('rewrite call throws or times out: held, never thrown to the caller', async () => {
    const result = await correctOrHold({
      regenerate: async () => {
        throw new Error(
          'AI call took too long (validate_correction, 60000 ms)',
        );
      },
      checkCorrection: () => null,
    });
    expect(result).toEqual({
      kind: 'held',
      correctionRejected:
        'Correction failed: AI call took too long (validate_correction, 60000 ms)',
    });
  });

  it('a check that throws holds the reply', async () => {
    const result = await correctOrHold({
      regenerate: async () => 'fine text',
      checkCorrection: () => {
        throw new Error('boom');
      },
    });
    expect(result).toEqual({
      kind: 'held',
      correctionRejected: 'Correction check failed: boom',
      retryDraft: 'fine text',
    });
  });
});

describe('hold reasons', () => {
  it('stays in the validate_flagged escalation category with a clear tag', () => {
    const blocked = validateHoldReason(
      'validator_blocked',
      'Violated rule "Price Sharing"',
    );
    expect(blocked).toBe(
      'Reply blocked by Validate (validator_blocked): Violated rule "Price Sharing"',
    );
    expect(classifyPauseReason(blocked)).toBe('validate_flagged');

    const down = validateHoldReason(
      'validator_unavailable',
      judgeUnavailableReason('provider timeout'),
    );
    expect(down).toContain('validator_unavailable');
    expect(down).toContain('provider timeout');
    expect(classifyPauseReason(down)).toBe('validate_flagged');
  });
});

// Audit R6 (owner, 11 Nov 2026): wrong name / rate conflict get ONE retry, checked again.
describe('wrong name / rate conflict: one retry, then hand off', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { findWrongAddressedName, findRateConflict } = require('./reply-consistency.util.js');
  const earlier = ['Indian marble white ka range ₹95 se ₹150 per sqft tak hai.'];
  const check = (reply: string): string | null => {
    const name = findWrongAddressedName({ reply, trustedNames: ['Kamlesh Kumar Goyal'], customerText: '' });
    if (name) return `wrong name ${name.name}`;
    const rate = findRateConflict({ reply, earlierReplies: earlier, customerText: '' });
    return rate ? `rate conflict ${rate.now}` : null;
  };
  const first = 'Ji Dinesh ji, Venatino White ₹120 per sqft hai.';
  it('the first draft is blocked', () => expect(check(first)).toMatch(/wrong name/));

  it('a clean retry is sent', async () => {
    const regenerate = jest.fn().mockResolvedValue('Kamlesh ji, Venatino White ₹120 per sqft hai.');
    const out = await correctOrHold({ regenerate, checkCorrection: check });
    expect(out).toEqual({ kind: 'corrected', message: 'Kamlesh ji, Venatino White ₹120 per sqft hai.' });
    expect(regenerate).toHaveBeenCalledTimes(1);
  });

  it('the same mistake on the retry hands off, with the retry kept for the person', async () => {
    const regenerate = jest.fn().mockResolvedValue('Dinesh ji, Venatino White ₹120 per sqft hai.');
    const out = await correctOrHold({ regenerate, checkCorrection: check });
    expect(out).toMatchObject({ kind: 'held', retryDraft: 'Dinesh ji, Venatino White ₹120 per sqft hai.' });
    expect(regenerate).toHaveBeenCalledTimes(1);
  });

  it('a different mistake on the retry also hands off', async () => {
    const regenerate = jest.fn().mockResolvedValue('Kamlesh ji, Venatino White ₹185 per sqft hai.');
    const out = await correctOrHold({ regenerate, checkCorrection: check });
    expect(out).toMatchObject({ kind: 'held', correctionRejected: 'rate conflict ₹185' });
  });

  it('never more than one retry, even when the check is async and keeps failing', async () => {
    const regenerate = jest.fn().mockResolvedValue('Dinesh ji, ok.');
    await correctOrHold({ regenerate, checkCorrection: async () => 'still wrong' });
    expect(regenerate).toHaveBeenCalledTimes(1);
  });
});
