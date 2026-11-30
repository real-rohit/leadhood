import { completionProof } from './task-proof.util.js';

const ORG = 'org-1';
const photo = { storageKey: `ops/${ORG}/proof/a.jpg`, mimeType: 'image/jpeg' };

describe('completionProof', () => {
  it('needs nothing when the task asks for nothing', () => {
    expect(completionProof(null, undefined, 'u', ORG)).toEqual({
      value: null,
      error: null,
    });
    expect(completionProof('none', {}, 'u', ORG).error).toBeNull();
  });

  it('refuses a photo task without an image', () => {
    expect(completionProof('photo', {}, 'u', ORG).error).toMatch(
      /proof.photoRequired/,
    );
    expect(
      completionProof(
        'photo',
        { files: [{ ...photo, mimeType: 'application/pdf' }] },
        'u',
        ORG,
      ).error,
    ).toMatch(/proof.photoRequired/);
    const ok = completionProof('photo', { files: [photo] }, 'u', ORG);
    expect(ok.error).toBeNull();
    expect(ok.value?.files).toEqual([{ ...photo, fileName: undefined }]);
    expect(ok.value?.via).toBe('app');
  });

  it('refuses files from another org', () => {
    const r = completionProof(
      'photo',
      { files: [{ storageKey: 'ops/other/x.jpg', mimeType: 'image/jpeg' }] },
      'u',
      ORG,
    );
    expect(r.error).toMatch(/proof.photoNotUploaded/);
  });

  it('refuses a number task without a valid number', () => {
    expect(completionProof('number', {}, 'u', ORG).error).toMatch(
      /proof.numberRequired/,
    );
    expect(
      completionProof('number', { number: 'abc' }, 'u', ORG).error,
    ).toMatch(/proof.badNumber/);
    expect(
      completionProof('number', { number: '0' }, 'u', ORG).value?.number,
    ).toBe(0);
  });

  it('keeps optional proof given on a task that does not need it', () => {
    const r = completionProof(null, { number: 42, via: 'mcp' }, 'u', ORG);
    expect(r.value).toMatchObject({ number: 42, via: 'mcp', by: 'u' });
  });
});
