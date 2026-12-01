import { findModelSpec } from './price-table';
import {
  baseModelId,
  buildFalInput,
  buildReplicateInput,
  buildRunwayBody,
  decodeJobId,
  dryRunJobId,
  encodeJobId,
  falAppId,
  falJobState,
  finishedCostUsd,
  hasImage,
  isDryRunJobId,
  isFalPath,
  isRemoteId,
  isReplicateModel,
  modelEndpoint,
  parseDryRunJobId,
  pickVideoUrl,
  prepareVideoRequest,
  providerErrorText,
  referenceImageUrl,
  replicateJobState,
  runwayJobState,
  safeHttpsUrl,
  wrapPlaceholderText,
} from './video-provider.util';

const fal = (id: string) => findModelSpec('fal', id)!;
const replicate = (id: string) => findModelSpec('replicate', id)!;

describe('prepareVideoRequest', () => {
  const base = {
    modelId: 'veo-3.1-fast-generate-preview',
    prompt: '  slow pan over\n white marble  ',
    aspect: '9:16' as const,
    seconds: 5,
  };

  it('cleans the prompt and snaps the seconds', () => {
    const p = prepareVideoRequest('veo', base);
    expect(p.prompt).toBe('slow pan over white marble');
    expect(p.seconds).toBe(4);
    expect(p.useImage).toBe(false);
    expect(p.spec.id).toBe(base.modelId);
  });

  it('refuses an unknown model, an empty prompt and a shape the model cannot make', () => {
    expect(() => prepareVideoRequest('fal', base)).toThrow(
      /not a fal\.ai video model/,
    );
    expect(() => prepareVideoRequest('veo', { ...base, prompt: '  ' })).toThrow(
      /prompt/,
    );
    expect(() =>
      prepareVideoRequest('veo', { ...base, aspect: '1:1' }),
    ).toThrow(/1:1/);
    expect(() =>
      prepareVideoRequest('runway', { ...base, modelId: 'gen4_turbo' }),
    ).toThrow(/reference image/);
  });

  it('uses the image only when the model can start from one', () => {
    const image = { url: 'https://cdn.example.com/a.jpg' };
    expect(
      prepareVideoRequest('veo', { ...base, referenceImage: image }).useImage,
    ).toBe(true);
    expect(
      prepareVideoRequest('heygen', {
        ...base,
        modelId: 'heygen-avatar',
        referenceImage: image,
      }).useImage,
    ).toBe(false);
  });
});

describe('reference image', () => {
  it('knows an empty reference', () => {
    expect(hasImage(undefined)).toBe(false);
    expect(hasImage({ url: '' })).toBe(false);
    expect(hasImage({ data: Buffer.alloc(0), mime: 'image/png' })).toBe(false);
    expect(hasImage({ data: Buffer.from('x'), mime: 'image/png' })).toBe(true);
  });

  it('passes an https link and inlines bytes', () => {
    expect(referenceImageUrl({ url: 'https://cdn.example.com/a.jpg' })).toBe(
      'https://cdn.example.com/a.jpg',
    );
    expect(
      referenceImageUrl({ data: Buffer.from('hi'), mime: 'image/PNG; x=1' }),
    ).toBe(`data:image/png;base64,${Buffer.from('hi').toString('base64')}`);
  });

  it('refuses plain http, other file types and oversize bytes', () => {
    expect(() =>
      referenceImageUrl({ url: 'http://cdn.example.com/a.jpg' }),
    ).toThrow(/https/);
    expect(() =>
      referenceImageUrl({ data: Buffer.from('x'), mime: 'image/svg+xml' }),
    ).toThrow(/JPEG, PNG or WebP/);
    expect(() =>
      referenceImageUrl({ data: Buffer.alloc(11), mime: 'image/jpeg' }, 10),
    ).toThrow(/too large/);
  });
});

describe('safeHttpsUrl', () => {
  it('accepts public https links only', () => {
    expect(
      safeHttpsUrl('https://v3.fal.media/files/a/clip.mp4'),
    ).not.toBeNull();
    for (const bad of [
      'http://example.com/a.mp4',
      'https://localhost/a.mp4',
      'https://app.localhost/a.mp4',
      'https://127.0.0.1/a.mp4',
      'https://10.0.0.5/a.mp4',
      'https://[::1]/a.mp4',
      'https://intranet/a.mp4',
      'https://db.internal/a.mp4',
      'https://user:pw@example.com/a.mp4',
      'file:///etc/passwd',
      'not a url',
      '',
      null,
    ]) {
      expect(safeHttpsUrl(bad)).toBeNull();
    }
  });
});

describe('job ids', () => {
  it('round-trips a dry-run job', () => {
    const id = dryRunJobId(
      'fal',
      '9:16',
      5.4,
      'Slow pan over white marble, संगमरमर',
    );
    expect(isDryRunJobId(id)).toBe(true);
    expect(parseDryRunJobId(id)).toEqual({
      provider: 'fal',
      aspect: '9:16',
      seconds: 5,
      text: 'Slow pan over white marble, संगमरमर',
    });
  });

  it('keeps only the start of a long prompt and survives an empty one', () => {
    const long = parseDryRunJobId(
      dryRunJobId('veo', '16:9', 8, 'x'.repeat(500)),
    )!;
    expect(long.text.length).toBe(90);
    expect(parseDryRunJobId(dryRunJobId('veo', '1:1', 0, ''))).toEqual({
      provider: 'veo',
      aspect: '1:1',
      seconds: 1,
      text: '',
    });
  });

  it('does not take other ids for a placeholder job', () => {
    // AiCoreService's own dry-run names are dry-run ids, but not ours.
    expect(isDryRunJobId('dry-run/veo/9x16/6/0123456789ab')).toBe(true);
    expect(parseDryRunJobId('dry-run/veo/9x16/6/0123456789ab')).toBeNull();
    expect(parseDryRunJobId('dry-run/clip/fal/4x3/5/aGk')).toBeNull();
    expect(isDryRunJobId('s5.abc')).toBe(false);
    expect(isDryRunJobId(null)).toBe(false);
  });

  it('remembers the clip length in a real job id', () => {
    const id = encodeJobId(5, '8f14e45f-ceea-467f-a0e6-1b2c3d4e5f60');
    expect(id).toBe('s5.8f14e45f-ceea-467f-a0e6-1b2c3d4e5f60');
    expect(decodeJobId(id)).toEqual({
      seconds: 5,
      remoteId: '8f14e45f-ceea-467f-a0e6-1b2c3d4e5f60',
    });
    expect(decodeJobId('plain-id')).toEqual({
      seconds: null,
      remoteId: 'plain-id',
    });
  });

  it('lets only simple ids into a URL', () => {
    expect(isRemoteId('abc-123_DEF')).toBe(true);
    expect(isRemoteId('../../admin')).toBe(false);
    expect(isRemoteId('a/b')).toBe(false);
    expect(isRemoteId('a?b=1')).toBe(false);
    expect(isRemoteId('')).toBe(false);
  });

  it('bills the longest clip when the length is unknown', () => {
    const kling = fal('fal-ai/kling-video/v2.1/standard');
    expect(finishedCostUsd(kling, 5)).toBe(0.28);
    expect(finishedCostUsd(kling, null)).toBe(0.56);
    expect(finishedCostUsd(null, 5)).toBe(0);
  });

  it('strips the avatar look from a HeyGen model id only', () => {
    expect(baseModelId('heygen', 'heygen-avatar:look_123')).toBe(
      'heygen-avatar',
    );
    expect(baseModelId('heygen', 'heygen-avatar')).toBe('heygen-avatar');
    expect(baseModelId('fal', 'fal-ai/wan/v2.2-a14b')).toBe(
      'fal-ai/wan/v2.2-a14b',
    );
    expect(baseModelId('veo', null)).toBe('');
  });
});

describe('provider answers', () => {
  it('finds the clip link in each provider shape', () => {
    const url = 'https://v3.fal.media/files/clip.mp4';
    expect(pickVideoUrl({ video: { url, content_type: 'video/mp4' } })).toBe(
      url,
    );
    expect(pickVideoUrl(url)).toBe(url);
    expect(pickVideoUrl([url])).toBe(url);
    expect(pickVideoUrl({ output: [url] })).toBe(url);
    expect(pickVideoUrl({ videos: [{ url }] })).toBe(url);
    expect(
      pickVideoUrl({ video: { url: 'http://insecure.example.com/a.mp4' } }),
    ).toBeNull();
    expect(pickVideoUrl({ seed: 3 })).toBeNull();
    expect(pickVideoUrl(null)).toBeNull();
  });

  it('reads a short reason from an error answer', () => {
    expect(providerErrorText({ detail: 'Invalid   key' }, 'x')).toBe(
      'Invalid key',
    );
    expect(
      providerErrorText(
        { detail: [{ msg: 'field required', loc: ['body', 'prompt'] }] },
        'x',
      ),
    ).toBe('field required');
    expect(providerErrorText({ error: { message: 'NSFW' } }, 'x')).toBe('NSFW');
    expect(providerErrorText('Content moderated', 'x')).toBe(
      'Content moderated',
    );
    expect(providerErrorText(null, 'fallback')).toBe('fallback');
    expect(providerErrorText({ detail: 'y'.repeat(900) }, 'x').length).toBe(
      300,
    );
  });

  it('maps job states', () => {
    expect(falJobState('IN_QUEUE')).toBe('pending');
    expect(falJobState('IN_PROGRESS')).toBe('pending');
    expect(falJobState('COMPLETED')).toBe('done');
    expect(falJobState('FAILED')).toBe('failed');
    expect(replicateJobState('starting')).toBe('pending');
    expect(replicateJobState('processing')).toBe('pending');
    expect(replicateJobState('succeeded')).toBe('done');
    expect(replicateJobState('canceled')).toBe('failed');
    expect(replicateJobState('failed')).toBe('failed');
    expect(runwayJobState('THROTTLED')).toBe('pending');
    expect(runwayJobState('RUNNING')).toBe('pending');
    expect(runwayJobState('SUCCEEDED')).toBe('done');
    expect(runwayJobState('FAILED')).toBe('failed');
    expect(runwayJobState(undefined)).toBe('pending');
  });
});

describe('fal.ai requests', () => {
  it('picks the endpoint by mode and derives the app id', () => {
    const kling = fal('fal-ai/kling-video/v2.5-turbo/pro');
    expect(modelEndpoint(kling, false)).toBe(
      'fal-ai/kling-video/v2.5-turbo/pro/text-to-video',
    );
    expect(modelEndpoint(kling, true)).toBe(
      'fal-ai/kling-video/v2.5-turbo/pro/image-to-video',
    );
    expect(falAppId(modelEndpoint(kling, true))).toBe('fal-ai/kling-video');
    expect(falAppId('fal-ai/bytedance/seedance/v1/lite/text-to-video')).toBe(
      'fal-ai/bytedance',
    );
    expect(() =>
      modelEndpoint(fal('fal-ai/kling-video/v2.1/standard'), false),
    ).toThrow(/reference image/);
  });

  it('checks paths that go into a URL', () => {
    expect(isFalPath('fal-ai/kling-video/v2.1/pro/image-to-video')).toBe(true);
    expect(isFalPath('fal-ai/../admin')).toBe(false);
    expect(isFalPath('fal-ai')).toBe(false);
    expect(isFalPath('fal-ai/x?y=1')).toBe(false);
  });

  it('builds the body per model family', () => {
    const req = { prompt: 'marble slab', aspect: '9:16' as const, seconds: 5 };
    expect(
      buildFalInput(fal('fal-ai/kling-video/v2.5-turbo/pro'), req),
    ).toEqual({
      prompt: 'marble slab',
      duration: '5',
      aspect_ratio: '9:16',
    });
    expect(
      buildFalInput(fal('fal-ai/kling-video/v2.1/pro'), {
        ...req,
        imageUrl: 'https://x.io/a.jpg',
      }),
    ).toEqual({
      prompt: 'marble slab',
      duration: '5',
      image_url: 'https://x.io/a.jpg',
    });
    expect(buildFalInput(fal('fal-ai/luma-dream-machine/ray-2'), req)).toEqual({
      resolution: '720p',
      prompt: 'marble slab',
      duration: '5s',
      aspect_ratio: '9:16',
    });
    expect(
      buildFalInput(fal('fal-ai/bytedance/seedance/v1/pro'), {
        ...req,
        seconds: 7,
      }),
    ).toEqual({
      resolution: '1080p',
      prompt: 'marble slab',
      duration: '7',
      aspect_ratio: '9:16',
    });
    expect(
      buildFalInput(fal('fal-ai/minimax/hailuo-02/standard'), {
        ...req,
        seconds: 6,
      }),
    ).toEqual({ prompt: 'marble slab', duration: '6', prompt_optimizer: true });
    expect(buildFalInput(fal('fal-ai/wan/v2.2-a14b'), req)).toEqual({
      resolution: '720p',
      prompt: 'marble slab',
      aspect_ratio: '9:16',
    });
  });
});

describe('Replicate requests', () => {
  it('uses the model id, or the endpoint of the mode', () => {
    expect(modelEndpoint(replicate('luma/ray-2-720p'), false)).toBe(
      'luma/ray-2-720p',
    );
    expect(modelEndpoint(replicate('kwaivgi/kling-v2.1/pro'), true)).toBe(
      'kwaivgi/kling-v2.1',
    );
    expect(modelEndpoint(replicate('wan-video/wan-2.2-fast'), true)).toBe(
      'wan-video/wan-2.2-i2v-fast',
    );
    expect(isReplicateModel('kwaivgi/kling-v2.1')).toBe(true);
    expect(isReplicateModel('kwaivgi/kling-v2.1/pro')).toBe(false);
    expect(isReplicateModel('../x')).toBe(false);
  });

  it('builds the input per model family', () => {
    const req = { prompt: 'marble slab', aspect: '16:9' as const, seconds: 5 };
    const image = 'https://x.io/a.jpg';
    expect(
      buildReplicateInput(replicate('kwaivgi/kling-v2.1/pro'), {
        ...req,
        imageUrl: image,
      }),
    ).toEqual({
      mode: 'pro',
      prompt: 'marble slab',
      duration: 5,
      start_image: image,
    });
    expect(
      buildReplicateInput(replicate('luma/ray-2-720p'), {
        ...req,
        imageUrl: image,
      }),
    ).toEqual({
      prompt: 'marble slab',
      duration: 5,
      aspect_ratio: '16:9',
      start_image_url: image,
    });
    expect(
      buildReplicateInput(replicate('bytedance/seedance-1-lite'), req),
    ).toEqual({
      resolution: '720p',
      prompt: 'marble slab',
      duration: 5,
      aspect_ratio: '16:9',
    });
    expect(
      buildReplicateInput(replicate('minimax/hailuo-02'), {
        ...req,
        seconds: 6,
        imageUrl: image,
      }),
    ).toEqual({
      resolution: '768p',
      prompt: 'marble slab',
      duration: 6,
      prompt_optimizer: true,
      first_frame_image: image,
    });
    expect(
      buildReplicateInput(replicate('wan-video/wan-2.2-fast'), req),
    ).toEqual({
      prompt: 'marble slab',
      aspect_ratio: '16:9',
    });
  });
});

describe('Runway requests', () => {
  const spec = findModelSpec('runway', 'gen4_turbo')!;

  it('builds an image_to_video body', () => {
    expect(
      buildRunwayBody(spec, {
        prompt: 'p'.repeat(1500),
        aspect: '9:16',
        seconds: 10,
        imageUrl: 'https://x.io/a.jpg',
      }),
    ).toEqual({
      model: 'gen4_turbo',
      promptImage: 'https://x.io/a.jpg',
      promptText: 'p'.repeat(1000),
      ratio: '720:1280',
      duration: 10,
    });
  });

  it('needs a reference image', () => {
    expect(() =>
      buildRunwayBody(spec, { prompt: 'x', aspect: '1:1', seconds: 5 }),
    ).toThrow(/reference image/);
  });
});

describe('wrapPlaceholderText', () => {
  it('wraps into short lines and drops characters drawtext would read as commands', () => {
    const text = wrapPlaceholderText(
      'AI clip (fal) slow pan over 100% white marble: %{pts} \\n',
      12,
      3,
    );
    const lines = text.split('\n');
    expect(lines.length).toBeLessThanOrEqual(3);
    expect(lines.every((l) => l.length <= 12)).toBe(true);
    expect(text).not.toMatch(/[%{}\\:]/);
    expect(text.startsWith('AI clip')).toBe(true);
  });

  it('is empty for an empty prompt', () => {
    expect(wrapPlaceholderText('')).toBe('');
  });
});
