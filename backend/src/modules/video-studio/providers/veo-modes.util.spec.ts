import {
  buildVeoRequestBody,
  isVeoVideoUri,
  veoModeMismatch,
  veoModeSeconds,
  veoModelModes,
} from './veo-modes.util.js';

const FAST = 'veo-3.1-fast-generate-preview';
const LITE = 'veo-3.1-lite-generate-preview';
const img = { data: 'AAAA', mimeType: 'image/jpeg' };

describe('Veo 3.1 modes', () => {
  it('Lite has text only; Fast and Quality have every mode', () => {
    expect(veoModelModes(LITE)).toEqual(['text']);
    expect(veoModelModes(FAST)).toEqual([
      'text',
      'ingredients',
      'frames',
      'extend',
    ]);
    expect(veoModelModes('veo-3.1-generate-preview')).toContain('ingredients');
  });

  it('refuses a mode the model or the inputs cannot run', () => {
    expect(
      veoModeMismatch(LITE, {
        mode: 'ingredients',
        aspect: '9:16',
        referenceCount: 1,
      }),
    ).toMatch(/does not work/);
    expect(
      veoModeMismatch(FAST, {
        mode: 'ingredients',
        aspect: '9:16',
        referenceCount: 0,
      }),
    ).toMatch(/at least one/);
    expect(
      veoModeMismatch(FAST, {
        mode: 'ingredients',
        aspect: '9:16',
        referenceCount: 4,
      }),
    ).toMatch(/up to 3/);
    expect(
      veoModeMismatch(FAST, {
        mode: 'frames',
        aspect: '16:9',
        hasFirstFrame: true,
      }),
    ).toMatch(/last frame/);
    expect(veoModeMismatch(FAST, { mode: 'extend', aspect: '16:9' })).toMatch(
      /Veo clip/,
    );
    expect(veoModeMismatch(FAST, { mode: 'text', aspect: '1:1' })).toMatch(
      /9:16 or 16:9/,
    );
    expect(
      veoModeMismatch(FAST, {
        mode: 'ingredients',
        aspect: '9:16',
        referenceCount: 3,
      }),
    ).toBeNull();
  });

  it('bills 8 s for ingredients / frames and 7 s for extend', () => {
    expect(veoModeSeconds('text', 4)).toBe(4);
    expect(veoModeSeconds('ingredients', 4)).toBe(8);
    expect(veoModeSeconds('frames', 6)).toBe(8);
    expect(veoModeSeconds('extend', 8)).toBe(7);
  });

  it('builds the request body per mode', () => {
    const ing = buildVeoRequestBody({
      mode: 'ingredients',
      prompt: 'p',
      aspect: '9:16',
      seconds: 4,
      referenceImages: [img, img, img, img],
    });
    expect((ing.instances[0].referenceImages as unknown[]).length).toBe(3);
    expect(ing.instances[0].referenceImages).toContainEqual({
      image: { bytesBase64Encoded: 'AAAA', mimeType: 'image/jpeg' },
      referenceType: 'asset',
    });
    expect(ing.parameters).toEqual({ aspectRatio: '9:16', durationSeconds: 8 });

    const fr = buildVeoRequestBody({
      mode: 'frames',
      prompt: 'p',
      aspect: '16:9',
      seconds: 4,
      firstFrame: img,
      lastFrame: img,
    });
    expect(fr.instances[0].image).toBeDefined();
    expect(fr.instances[0].lastFrame).toBeDefined();

    const ex = buildVeoRequestBody({
      mode: 'extend',
      prompt: 'p',
      aspect: '16:9',
      seconds: 8,
      extendVideoUri:
        'https://generativelanguage.googleapis.com/v1beta/files/abc',
    });
    expect(ex.instances[0].video).toEqual({
      uri: 'https://generativelanguage.googleapis.com/v1beta/files/abc',
    });
    expect(ex.parameters).toEqual({ resolution: '720p' });

    const tx = buildVeoRequestBody({
      mode: 'text',
      prompt: 'p',
      aspect: '9:16',
      seconds: 6,
    });
    expect(tx).toEqual({
      instances: [{ prompt: 'p' }],
      parameters: { aspectRatio: '9:16', durationSeconds: 6 },
    });
  });

  it('accepts only Gemini file uris for extend', () => {
    expect(
      isVeoVideoUri(
        'https://generativelanguage.googleapis.com/v1beta/files/x:download?alt=media',
      ),
    ).toBe(true);
    expect(isVeoVideoUri('https://evil.example.com/files/x')).toBe(false);
    expect(isVeoVideoUri(null)).toBe(false);
  });
});
