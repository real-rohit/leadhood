import {
  callAudioContentHash,
  callImportIdentityKeys,
} from './call-import-identity.util.js';

describe('call-import-identity.util', () => {
  it('gives the same hash for the same audio regardless of filename', () => {
    const audio = Buffer.from('fake-m4a-bytes');
    expect(callAudioContentHash(audio)).toBe(
      callAudioContentHash(Buffer.from('fake-m4a-bytes')),
    );
  });

  it('gives a different hash for different audio', () => {
    expect(callAudioContentHash(Buffer.from('call-a'))).not.toBe(
      callAudioContentHash(Buffer.from('call-b'))
    );
  });

  it('checks the content hash before the weaker keys', () => {
    expect(
      callImportIdentityKeys({
        contentHash: 'abc',
        originalFileName: 'AUD-1.m4a',
        sourceFingerprint: 'fp-1',
      }).map((k) => k.field),
    ).toEqual(['contentHash', 'originalFileName', 'sourceFingerprint']);
  });

  it('drops blank keys so a missing one cannot match every row', () => {
    expect(
      callImportIdentityKeys({
        contentHash: 'abc',
        originalFileName: '   ',
        sourceFingerprint: null,
      }),
    ).toEqual([{ field: 'contentHash', value: 'abc' }]);
  });

  it('has nothing to match on when every key is missing', () => {
    expect(callImportIdentityKeys({})).toEqual([]);
  });
});
