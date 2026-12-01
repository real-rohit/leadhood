import { parseByteRange } from './byte-range.util.js';

describe('parseByteRange', () => {
  it('reads start-end, open-ended and suffix ranges against a known size', () => {
    expect(parseByteRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
    expect(parseByteRange('bytes=500-', 1000)).toEqual({
      start: 500,
      end: 999,
    });
    expect(parseByteRange('bytes=-200', 1000)).toEqual({
      start: 800,
      end: 999,
    });
    expect(parseByteRange(' bytes=10-20 ', 1000)).toEqual({
      start: 10,
      end: 20,
    });
  });

  it('clamps the end to the file and a long suffix to the whole file', () => {
    expect(parseByteRange('bytes=900-5000', 1000)).toEqual({
      start: 900,
      end: 999,
    });
    expect(parseByteRange('bytes=-5000', 1000)).toEqual({ start: 0, end: 999 });
  });

  it('rejects ranges it cannot serve', () => {
    expect(parseByteRange(undefined, 1000)).toBeNull();
    expect(parseByteRange('bytes=-', 1000)).toBeNull();
    expect(parseByteRange('bytes=1000-', 1000)).toBeNull();
    expect(parseByteRange('bytes=50-10', 1000)).toBeNull();
    expect(parseByteRange('bytes=0-10,20-30', 1000)).toBeNull();
    expect(parseByteRange('items=0-10', 1000)).toBeNull();
    expect(parseByteRange('bytes=-0', 1000)).toBeNull();
    expect(parseByteRange('bytes=0-10', 0)).toBeNull();
  });

  it('without a size keeps open ranges open and refuses suffix ranges', () => {
    expect(parseByteRange('bytes=0-')).toEqual({ start: 0 });
    expect(parseByteRange('bytes=5-9')).toEqual({ start: 5, end: 9 });
    expect(parseByteRange('bytes=-200')).toBeNull();
    expect(parseByteRange('bytes=9-5')).toBeNull();
  });
});
