jest.mock('../providers/video-provider.http.js', () => ({
  downloadClipToTempFile: jest.fn(async () => ({
    path: '/tmp/none-heygen.mp4',
    bytes: 10,
    mime: 'video/mp4',
  })),
  isTransientProviderError: jest.fn(() => false),
}));
jest.mock('../render/ffmpeg-runner.js', () => ({
  probeMedia: jest.fn(async () => ({ durationMs: 61900 })),
}));
jest.mock('node:fs/promises', () => {
  const real = jest.requireActual('node:fs/promises');
  return {
    ...real,
    readFile: jest.fn(async () => Buffer.from('audio')),
    rm: jest.fn(async () => undefined),
  };
});
jest.mock('../tts/tts-provider.interface.js', () => ({
  discardTtsAudio: jest.fn(async () => undefined),
}));

import { StudioAvatarClipService } from './studio-avatar-clip.service.js';
import { STUDIO_JOBS } from '../studio.types.js';

function setup(
  opts: { connected?: boolean; created?: unknown; video?: unknown } = {},
) {
  const store = new Map<string, string>();
  const redis = {
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => void store.set(k, v)),
  };
  const project = {
    id: 'p1',
    aspect: '16:9',
    title: 'Demo',
    script: { lines: [{ id: 'l1', text: 'Hi' }] },
  };
  const studio = {
    assertEnabled: jest.fn(async () => ({})),
    assertAvatarEnabled: jest.fn(async () => undefined),
    getProject: jest.fn(async () => project),
    presenterClipContext: jest.fn(async () => ({
      project,
      voice: { provider: 'gemini', voiceId: 'Kore', model: 'm' },
    })),
    addProjectCost: jest.fn(async () => undefined),
    registerAvatarTake: jest.fn(async () => ({ id: 't1' })),
    emitCurrent: jest.fn(async () => undefined),
  };
  const narration = {
    speak: jest.fn(async () => ({
      audioPath: '/tmp/x/narration.mp3',
      mime: 'audio/mpeg',
      durationMs: 62000,
      words: [
        { text: 'नमस्ते', startMs: 0, endMs: 400 },
        { text: 'दोस्तों', startMs: 400, endMs: 900 },
      ],
      costUsd: 0.01,
      dryRun: false,
    })),
  };
  const storage = {
    buildObjectKey: jest.fn((...p: string[]) => p.join('/')),
    buildUniqueFileName: jest.fn((n: string) => `u-${n}`),
    uploadFile: jest.fn(async () => undefined),
    uploadBuffer: jest.fn(async () => undefined),
    signedDownloadUrl: jest.fn(
      async () => 'https://bucket.test/voice.mp3?sig=1',
    ),
    getPublicUrl: jest.fn(() => ''),
    delete: jest.fn(async () => undefined),
  };
  const renderer = {
    render: jest.fn(async () => ({
      mp4: Buffer.from('mp4'),
      durationMs: 62000,
      faceBox: { x: 0, y: 0, w: 1, h: 1 },
      width: 1920,
      height: 1080,
    })),
  };
  const queue = { add: jest.fn(async () => undefined) };
  const mcp = {
    connection: jest.fn(async () =>
      opts.connected === false ? null : { status: 'active', enabled: true },
    ),
    toolSchema: jest.fn(async () => ({
      properties: {
        avatarId: {},
        audioUrl: {},
        aspectRatio: {},
        resolution: {},
        title: {},
        video_id: {},
      },
    })),
    callTool: jest.fn(
      async (
        _o: string,
        _a: string,
        tool: string,
        _args?: Record<string, unknown>,
      ) => ({
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              tool === 'create_video_from_avatar'
                ? (opts.created ?? { data: { video_id: 'hv1' } })
                : (opts.video ?? {
                    data: {
                      status: 'completed',
                      video_url: 'https://h.test/v.mp4',
                    },
                  }),
            ),
          },
        ],
      }),
    ),
  };
  const svc = new StudioAvatarClipService(
    studio as any,
    narration as any,
    storage as any,
    redis as any,
    renderer as any,
    queue as any,
    mcp as any,
  );
  return { svc, studio, narration, storage, renderer, queue, mcp, store };
}

const actor = { userId: 'u1', role: 'owner' };
const job = { orgId: 'o1', projectId: 'p1', userId: 'u1', role: 'owner' };

describe('StudioAvatarClipService', () => {
  const dry = process.env.VIDEO_STUDIO_AI_DRY_RUN;
  beforeAll(() => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'false';
  });
  afterAll(() => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = dry;
  });

  it('makes the free Studio presenter from the narration and saves it as the avatar take', async () => {
    const t = setup();
    await t.svc.start('o1', actor, 'p1', {
      source: 'studio',
      stockId: 'priya',
    });
    expect(t.queue.add).toHaveBeenCalledWith(
      STUDIO_JOBS.avatarClip,
      job,
      expect.any(Object),
    );
    const out = await t.svc.runMake(job);
    expect(t.renderer.render).toHaveBeenCalledWith(
      expect.objectContaining({
        aspect: '16:9',
        avatarId: 'priya',
        durationMs: 62000,
        quality: 'fullhd',
      }),
      expect.any(Buffer),
    );
    expect(t.studio.registerAvatarTake).toHaveBeenCalledWith(
      'o1',
      { userId: 'u1', role: 'owner' },
      'p1',
      expect.objectContaining({
        takeKey: 'products/o1/video-studio/avatar-takes/u-studio-priya.mp4',
        durationMs: 62000,
        words: expect.arrayContaining([
          expect.objectContaining({ text: 'नमस्ते' }),
        ]),
      }),
    );
    expect(out).toEqual({
      takeKey: 'products/o1/video-studio/avatar-takes/u-studio-priya.mp4',
      durationMs: 62000,
    });
    expect((await t.svc.status('o1', 'p1')).status).toBe('done');
  });

  it('refuses HeyGen without confirm or without a connection', async () => {
    const t = setup();
    await expect(
      t.svc.start('o1', actor, 'p1', { source: 'heygen', lookId: 'look_1' }),
    ).rejects.toThrow();
    const off = setup({ connected: false });
    await expect(
      off.svc.start('o1', actor, 'p1', {
        source: 'heygen',
        lookId: 'look_1',
        confirm: true,
      }),
    ).rejects.toThrow(/not connected/);
  });

  it('sends the narration link to HeyGen once, polls, then saves the clip', async () => {
    const t = setup();
    await t.svc.start('o1', actor, 'p1', {
      source: 'heygen',
      lookId: 'look_1',
      confirm: true,
    });
    await t.svc.runMake(job);
    const create = t.mcp.callTool.mock.calls.filter(
      (c) => c[2] === 'create_video_from_avatar',
    );
    expect(create).toHaveLength(1);
    expect(create[0][3]).toMatchObject({
      avatarId: 'look_1',
      audioUrl: 'https://bucket.test/voice.mp3?sig=1',
      aspectRatio: '16:9',
      resolution: '1080p',
    });
    expect(t.queue.add).toHaveBeenLastCalledWith(
      STUDIO_JOBS.avatarClipPoll,
      job,
      expect.objectContaining({ delay: 30000 }),
    );
    const out = await t.svc.runPoll(job);
    expect(out).toEqual(expect.objectContaining({ durationMs: 61900 }));
    expect(t.studio.registerAvatarTake).toHaveBeenCalledTimes(1);
    // The narration file HeyGen downloaded is removed once the clip is saved.
    expect(t.storage.delete).toHaveBeenCalledWith(
      expect.stringMatching(/presenter-voice-/),
    );
    expect((await t.svc.status('o1', 'p1')).status).toBe('done');
  });

  it('keeps polling while HeyGen works and fails with its reason', async () => {
    const working = setup({ video: { status: 'processing' } });
    await working.svc.start('o1', actor, 'p1', {
      source: 'heygen',
      lookId: 'look_1',
      confirm: true,
    });
    await working.svc.runMake(job);
    expect(await working.svc.runPoll(job)).toEqual({ waiting: true, polls: 1 });
    expect(working.studio.registerAvatarTake).not.toHaveBeenCalled();

    const failed = setup({
      video: { status: 'failed', failure_message: 'Audio too long' },
    });
    await failed.svc.start('o1', actor, 'p1', {
      source: 'heygen',
      lookId: 'look_1',
      confirm: true,
    });
    await failed.svc.runMake(job);
    await failed.svc.runPoll(job);
    const v = await failed.svc.status('o1', 'p1');
    expect(v).toMatchObject({
      status: 'failed',
      error: 'HeyGen: Audio too long',
    });
  });

  it('does not start a second clip while one is being made', async () => {
    const t = setup();
    await t.svc.start('o1', actor, 'p1', { source: 'studio' });
    await expect(
      t.svc.start('o1', actor, 'p1', { source: 'studio' }),
    ).rejects.toThrow(/already being made/);
  });
});
