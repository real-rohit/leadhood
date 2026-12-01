import { parseRenderInput } from './avatar-renders.service.js';
import {
  BACKGROUND_IDS,
  STOCK_AVATAR_IDS,
  timelineForTake,
} from './avatar-take.util.js';
import { AVATAR_RENDER_BUNDLE } from './render/avatar-render.bundle.js';
import { avatarFfmpegArgs } from './render/avatar-render.service.js';

describe('avatar server renders', () => {
  it('fills defaults for a plain script', () => {
    expect(parseRenderInput({ script: '  Hello there  ' })).toEqual({
      ok: true,
      value: {
        script: 'Hello there',
        avatarId: 'aarav',
        backgroundId: 'studio',
        aspect: '9:16',
        quality: 'hd',
        voiceId: 'mock-a',
      },
    });
  });

  it('refuses unknown avatars, backgrounds, aspects and empty scripts with English errors', () => {
    expect(parseRenderInput({ script: '' })).toEqual({
      ok: false,
      error: 'Write a script first.',
    });
    expect(parseRenderInput({ script: 'x', avatarId: 'bob' }).ok).toBe(false);
    expect(parseRenderInput({ script: 'x', backgroundId: 'beach' }).ok).toBe(
      false,
    );
    expect(parseRenderInput({ script: 'x', aspect: '4:5' }).ok).toBe(false);
    expect(parseRenderInput({ script: 'x', quality: '4k' }).ok).toBe(false);
    expect(parseRenderInput({ script: 'x'.repeat(3001) }).ok).toBe(false);
  });

  it('the bundled renderer knows every avatar and background the server accepts', () => {
    for (const id of [...STOCK_AVATAR_IDS, ...BACKGROUND_IDS])
      expect(AVATAR_RENDER_BUNDLE).toContain(`"${id}"`);
    expect(AVATAR_RENDER_BUNDLE).toContain('__avatarRender');
  });

  it('builds Timeline v1 with the take and caption words on the frame grid', () => {
    const tl = timelineForTake({
      takeKey: 'k.mp4',
      durationMs: 2000,
      aspect: '1:1',
      words: [
        { text: ' Hi ', startMs: 101, endMs: 400 },
        { text: 'late', startMs: 2500, endMs: 2600 },
      ],
    });
    expect(tl.aroll).toEqual([
      { id: 'avatar-1', takeKey: 'k.mp4', srcInMs: 0, srcOutMs: 2000, atMs: 0 },
    ]);
    expect(tl.captions).toEqual({
      styleId: 'default',
      words: [{ text: 'Hi', startMs: 100, endMs: 400 }],
    });
    expect(tl.fps).toBe(30);
  });

  it('ffmpeg reads JPEG frames from stdin and adds the voice when there is one', () => {
    const withVoice = avatarFfmpegArgs('/tmp/v.wav', '/tmp/o.mp4');
    expect(withVoice).toEqual(
      expect.arrayContaining([
        'image2pipe',
        '-',
        '/tmp/v.wav',
        'aac',
        'libx264',
        'yuv420p',
      ]),
    );
    const silent = avatarFfmpegArgs(null, '/tmp/o.mp4');
    expect(silent).not.toContain('aac');
    expect(silent[silent.length - 1]).toBe('/tmp/o.mp4');
  });
});
