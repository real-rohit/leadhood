import { fitScale } from './html-to-pdf.util.js';

describe('fitScale', () => {
  it('keeps content that fits A4 at full size', () => {
    expect(fitScale(702)).toBe(1);
    expect(fitScale(500)).toBe(1);
  });
  it('shrinks wider content to the page, never below half', () => {
    expect(fitScale(900)).toBeCloseTo(702 / 900, 2);
    expect(fitScale(900)).toBeLessThan(1);
    expect(fitScale(5000)).toBe(0.5);
  });
});
