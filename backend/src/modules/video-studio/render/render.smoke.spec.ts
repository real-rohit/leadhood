import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { ffmpegBin, ffprobeBin } from './ffmpeg-runner.js';
import {
  VideoStudioRenderService,
  type RenderProgress,
} from './video-studio-render.service.js';

// One small real render (A-roll, B-roll photo + video, look, captions, overlays, music ducking).
// Skipped when ffmpeg/ffprobe are not installed.
const hasFfmpeg =
  spawnSync(ffmpegBin(), ['-version']).status === 0 &&
  spawnSync(ffprobeBin(), ['-version']).status === 0;
const describeSmoke = hasFfmpeg ? describe : describe.skip;

describeSmoke('video studio render (real ffmpeg)', () => {
  let dir: string;
  const uploads = new Map<string, Buffer>();

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'studio-smoke-'));
    const ff = (...args: string[]) =>
      execFileSync(ffmpegBin(), ['-v', 'error', '-y', ...args]);
    ff(
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=640x360:r=30:d=3',
      '-f',
      'lavfi',
      '-i',
      'sine=f=300:d=3',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-c:a',
      'aac',
      '-shortest',
      join(dir, 'take.mp4'),
    );
    ff(
      '-f',
      'lavfi',
      '-i',
      'testsrc=s=400x300:d=1',
      '-frames:v',
      '1',
      join(dir, 'photo.jpg'),
    );
    ff(
      '-f',
      'lavfi',
      '-i',
      'color=c=red:s=120x60:d=1',
      '-frames:v',
      '1',
      join(dir, 'logo.png'),
    );
    ff(
      '-f',
      'lavfi',
      '-i',
      'testsrc=s=320x180:r=30:d=1',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      join(dir, 'clip.mp4'),
    );
    ff(
      '-f',
      'lavfi',
      '-i',
      'sine=f=150:d=1',
      '-c:a',
      'aac',
      join(dir, 'music.m4a'),
    );
  }, 60_000);

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('renders a 480p preview MP4 with progress', async () => {
    const files: Record<string, string> = {
      'products/org1/take.mp4': 'take.mp4',
      'products/org1/photo.jpg': 'photo.jpg',
      'products/org1/logo.png': 'logo.png',
      'products/org1/clip.mp4': 'clip.mp4',
      'products/org1/music.m4a': 'music.m4a',
      'products/org1/veo.mp4': 'take.mp4',
    };
    const storage = {
      openObject: (key: string) =>
        Promise.resolve(
          files[key]
            ? {
                path: join(dir, files[key]),
                mimeType: 'application/octet-stream',
              }
            : null,
        ),
      buildObjectKey: (...parts: string[]) => parts.join('/'),
      uploadBuffer: (key: string, buffer: Buffer) => {
        uploads.set(key, buffer);
        return Promise.resolve({ key, publicUrl: `https://cdn.test/${key}` });
      },
      getPublicUrl: (key: string) => `https://cdn.test/${key}`,
    } as unknown as StorageService;
    const progress: RenderProgress[] = [];

    const result = await new VideoStudioRenderService(storage).render(
      {
        renderId: 'r1',
        organizationId: 'org1',
        quality: 'preview',
        keyPrefixes: ['products/org1/'],
        timeline: {
          version: 1,
          aspect: '9:16',
          fps: 30,
          look: { preset: 'showroom', intensity: 0.8 },
          audio: {
            denoise: true,
            targetLufs: -14,
            music: {
              trackKey: 'products/org1/music.m4a',
              volume: 0.3,
              duck: true,
            },
          },
          aroll: [
            {
              id: 'a1',
              takeKey: 'products/org1/take.mp4',
              srcInMs: 0,
              srcOutMs: 1200,
              atMs: 0,
              faceBox: { x: 0.6, y: 0.3, w: 0.2, h: 0.3 },
            },
            {
              id: 'a2',
              takeKey: 'products/org1/take.mp4',
              srcInMs: 1800,
              srcOutMs: 3000,
              atMs: 1200,
            },
          ],
          broll: [
            {
              id: 'b1',
              kind: 'product_photo',
              mediaKey: 'products/org1/photo.jpg',
              atMs: 300,
              durMs: 800,
              layout: 'full',
              transition: 'fade',
            },
            {
              id: 'b2',
              kind: 'ai_video',
              mediaKey: 'products/org1/clip.mp4',
              atMs: 1300,
              durMs: 900,
              layout: 'pip',
              transition: 'slide',
            },
            {
              // An AI clip that keeps its own sound (Veo native audio).
              id: 'b3',
              kind: 'ai_video',
              mediaKey: 'products/org1/veo.mp4',
              atMs: 2250,
              durMs: 150,
              layout: 'full',
              transition: 'cut',
              audio: 1,
            },
          ],
          captions: {
            styleId: 'bold_pop',
            words: [
              { text: 'Fresh', startMs: 0, endMs: 300 },
              { text: 'stock', startMs: 350, endMs: 700 },
              { text: 'today', startMs: 750, endMs: 1100 },
            ],
          },
          overlays: [
            {
              kind: 'logo',
              atMs: 0,
              durMs: 2400,
              props: { mediaKey: 'products/org1/logo.png' },
            },
            {
              kind: 'lower_third',
              atMs: 0,
              durMs: 1200,
              props: { title: 'Asha', subtitle: 'Owner' },
            },
            {
              kind: 'cta',
              atMs: 2400,
              durMs: 600,
              props: { title: 'Order now', button: 'WhatsApp us' },
            },
          ],
        },
      },
      (p) => progress.push(p),
    );

    expect(result.warnings).toEqual([]);
    expect(result).toMatchObject({
      width: 480,
      height: 854,
      durationMs: 3000,
      quality: 'preview',
    });
    expect(result.key).toMatch(
      /^products\/org1\/video-studio\/r1-preview-\d+\.mp4$/,
    );
    expect(uploads.get(result.key)?.length).toBe(result.bytes);
    expect(progress[0]).toEqual({ phase: 'preparing', percent: 0 });
    expect(progress.some((p) => p.phase === 'rendering')).toBe(true);
    expect(progress[progress.length - 1]).toEqual({
      phase: 'done',
      percent: 100,
    });

    const out = join(dir, 'out.mp4');
    writeFileSync(out, uploads.get(result.key)!);
    const probe = JSON.parse(
      execFileSync(ffprobeBin(), [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type,width,height:format=duration',
        '-of',
        'json',
        out,
      ]).toString(),
    ) as {
      streams: { codec_type: string; width?: number; height?: number }[];
      format: { duration: string };
    };
    expect(probe.streams.find((s) => s.codec_type === 'video')).toMatchObject({
      width: 480,
      height: 854,
    });
    expect(probe.streams.some((s) => s.codec_type === 'audio')).toBe(true);
    expect(Math.abs(Number(probe.format.duration) - 3)).toBeLessThan(0.15);
  }, 120_000);

  it('refuses media from another organization', async () => {
    const storage = {} as StorageService;
    await expect(
      new VideoStudioRenderService(storage).render({
        renderId: 'r2',
        organizationId: 'org1',
        quality: 'preview',
        keyPrefixes: ['products/org1/'],
        timeline: {
          version: 1,
          aspect: '1:1',
          fps: 30,
          look: { preset: 'none', intensity: 0 },
          audio: { denoise: false, targetLufs: -14 },
          aroll: [
            {
              id: 'a',
              takeKey: 'products/org2/take.mp4',
              srcInMs: 0,
              srcOutMs: 500,
              atMs: 0,
            },
          ],
          broll: [],
          overlays: [],
        },
      }),
    ).rejects.toThrow(/outside this organization/);
  });
});
