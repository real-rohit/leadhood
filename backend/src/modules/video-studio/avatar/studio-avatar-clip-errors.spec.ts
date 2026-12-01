import {
  HEYGEN_NO_CREDITS_ERROR,
  isHeygenNoCredits,
  readableError,
} from './studio-avatar-clip.service.js';

describe('presenter clip error text', () => {
  // The answer HeyGen gave on 2026-11-24 (Problem & Solution group: clip failed, page said "being made").
  const heygen402 =
    '{"error": true, "message": "Insufficient generative credits. Upgrade your plan at https://app.heygen.com/home", "status_code": 402, "retryable": false, "error_code": "insufficient_credit"}';

  it('says HeyGen is out of credits instead of "try again"', () => {
    expect(isHeygenNoCredits(heygen402)).toBe(true);
    expect(readableError(heygen402)).toBe(HEYGEN_NO_CREDITS_ERROR);
  });

  it('keeps other messages as before', () => {
    expect(isHeygenNoCredits('HeyGen did not return a video id.')).toBe(false);
    expect(readableError('HeyGen did not return a video id.')).toBe('HeyGen did not return a video id.');
    expect(readableError('ECONNRESET socket hang up')).toBe('The presenter clip could not be made. Try again.');
  });
});
