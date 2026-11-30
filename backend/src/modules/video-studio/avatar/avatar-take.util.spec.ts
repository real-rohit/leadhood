import {
  MAX_TAKE_MS,
  arollEntryForTake,
  looksLikeVideo,
  parseTakeMeta,
  snapToFrame,
} from './avatar-take.util.js';

describe('avatar take utils', () => {
  it('accepts a valid take query', () => {
    expect(
      parseTakeMeta({
        aspect: '9:16',
        durationMs: '3010',
        mimeType: 'video/webm;codecs=vp9',
        avatar: 'aarav',
      }),
    ).toEqual({
      ok: true,
      meta: {
        aspect: '9:16',
        durationMs: 3010,
        mimeType: 'video/webm',
        avatar: 'aarav',
      },
    });
  });

  it('rejects bad aspect, duration and type with English errors', () => {
    expect(parseTakeMeta({ aspect: '4:3', durationMs: '1000' })).toEqual({
      ok: false,
      error: 'Aspect must be 9:16, 1:1 or 16:9.',
    });
    expect(
      parseTakeMeta({ aspect: '1:1', durationMs: String(MAX_TAKE_MS + 1) }).ok,
    ).toBe(false);
    expect(parseTakeMeta({ aspect: '1:1', durationMs: 'x' }).ok).toBe(false);
    expect(
      parseTakeMeta({ aspect: '1:1', durationMs: '10', mimeType: 'image/png' })
        .ok,
    ).toBe(false);
  });

  it('cleans the avatar name used in the file name', () => {
    const r = parseTakeMeta({
      aspect: '16:9',
      durationMs: '10',
      avatar: '../../etc',
    });
    expect(r.ok && r.meta.avatar).toBe('etc');
  });

  it('checks the file signature', () => {
    const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(looksLikeVideo(webm, 'video/webm')).toBe(true);
    expect(looksLikeVideo(webm, 'video/mp4')).toBe(false);
    const mp4 = Buffer.concat([
      Buffer.from([0, 0, 0, 0x18]),
      Buffer.from('ftypisom'),
    ]);
    expect(looksLikeVideo(mp4, 'video/mp4')).toBe(true);
    expect(looksLikeVideo(Buffer.from('hello'), 'video/webm')).toBe(false);
  });

  it('builds a Timeline v1 A-roll entry on the 30 fps grid', () => {
    expect(
      arollEntryForTake('products/o/video-studio/avatar-takes/a.webm', 3010),
    ).toEqual({
      id: 'avatar-1',
      takeKey: 'products/o/video-studio/avatar-takes/a.webm',
      srcInMs: 0,
      srcOutMs: 3000,
      atMs: 0,
    });
    expect(snapToFrame(50)).toBe(67);
  });
});
