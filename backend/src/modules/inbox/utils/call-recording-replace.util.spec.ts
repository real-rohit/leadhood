import {
  shouldReplaceImportedAudio,
  storedAudioBytesFromMeta,
} from './call-recording-replace.util.js';

describe('shouldReplaceImportedAudio', () => {
  it('replaces a 10s stub when the later OEM file is much larger', () => {
    expect(
      shouldReplaceImportedAudio({
        storedBytes: 12 * 1024,
        incomingBytes: 180 * 1024,
      }),
    ).toBe(true);
  });

  it('does not replace an identical content hash', () => {
    expect(
      shouldReplaceImportedAudio({
        storedBytes: 12 * 1024,
        incomingBytes: 180 * 1024,
        storedContentHash: 'abc',
        incomingContentHash: 'abc',
      }),
    ).toBe(false);
  });

  it('does not replace when incoming is the same size', () => {
    expect(
      shouldReplaceImportedAudio({
        storedBytes: 180 * 1024,
        incomingBytes: 180 * 1024,
      }),
    ).toBe(false);
  });

  it('replaces unknown stored size when incoming is larger than a stub', () => {
    expect(
      shouldReplaceImportedAudio({
        storedBytes: 0,
        incomingBytes: 180 * 1024,
      }),
    ).toBe(true);
  });
});

describe('storedAudioBytesFromMeta', () => {
  it('reads audioBytes from note/activity metadata', () => {
    expect(storedAudioBytesFromMeta({ audioBytes: 12288 })).toBe(12288);
    expect(storedAudioBytesFromMeta({})).toBe(0);
  });
});
