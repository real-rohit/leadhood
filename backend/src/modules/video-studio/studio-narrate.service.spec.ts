import { spawnSync } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeMedia } from './render/ffmpeg-runner';
import {
  NARRATION_FRAME_SIZE,
  StudioNarrationService,
  narrationFfmpegArgs,
} from './studio-narrate.service';
import { MockTtsProvider } from './tts/mock-tts.provider';
import { StudioTtsRegistry } from './tts/tts.registry';
import { narrationHash, narrationText } from './tts/tts.util';

const ORG = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';

/** A drizzle stand-in that records what the narration step writes. */
function fakeDb(oldTakes: Array<Record<string, unknown>>) {
  const writes: Record<string, unknown[]> = {
    insert: [],
    update: [],
    delete: [],
  };
  const chain = (result: unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ['from', 'where', 'set', 'values'])
      c[m] = (arg: unknown) => {
        if (m === 'set') writes.update.push(arg);
        if (m === 'values') writes.insert.push(arg);
        return c;
      };
    c.returning = async () => [
      { id: 'new-take', ...(writes.insert.at(-1) as object) },
    ];
    c.then = (ok: (v: unknown) => unknown) => Promise.resolve(result).then(ok);
    return c;
  };
  const tx = {
    select: () => chain(oldTakes),
    delete: () => {
      writes.delete.push(true);
      return chain(undefined);
    },
    insert: () => chain(undefined),
    update: () => chain(undefined),
  };
  return {
    writes,
    database: {
      db: {
        transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
        // Outside the transaction: the uploading-take lookup and the kept old narration keys.
        select: () => chain([]),
        update: () => {
          writes.update.push('previousKeys');
          return chain(undefined);
        },
      },
    },
  };
}

// Needs ffmpeg + ffprobe on the machine (CI runners have none: the spec is skipped there).
const hasFfmpeg =
  spawnSync('ffmpeg', ['-version']).status === 0 &&
  spawnSync('ffprobe', ['-version']).status === 0;

(hasFfmpeg ? describe : describe.skip)(
  'narrate step (dry run, real ffmpeg)',
  () => {
    const DRY = process.env.VIDEO_STUDIO_AI_DRY_RUN;
    let store: string;

    beforeAll(async () => {
      process.env.VIDEO_STUDIO_AI_DRY_RUN = 'true';
      store = await fsp.mkdtemp(path.join(os.tmpdir(), 'vs-narrate-test-'));
    });
    afterAll(async () => {
      if (DRY === undefined) delete process.env.VIDEO_STUDIO_AI_DRY_RUN;
      else process.env.VIDEO_STUDIO_AI_DRY_RUN = DRY;
      await fsp.rm(store, { recursive: true, force: true });
    });

    it('builds the ffmpeg command for the plain frame in the project shape', () => {
      const args = narrationFfmpegArgs({
        audioPath: '/t/a.wav',
        outPath: '/t/o.mp4',
        aspect: '16:9',
      });
      expect(args.join(' ')).toContain('s=1280x720:r=30');
      expect(args).toContain('-shortest');
      expect(args.at(-1)).toBe('/t/o.mp4');
    });

    it('makes the narration MP4, replaces the old take and saves the voice', async () => {
      const ai = {
        assertStudioSpendAllowed: jest.fn(),
        logExternalMediaUsage: jest.fn(),
      };
      const eleven = {
        id: 'elevenlabs',
        label: 'ElevenLabs',
        canClone: true,
        models: () => [],
      };
      const registry = new StudioTtsRegistry(
        eleven as never,
        new MockTtsProvider(),
        ai as never,
      );
      const { database, writes } = fakeDb([
        {
          id: 'old',
          storageKey: `studio/${ORG}/${PROJECT}/narration-1.mp4`,
          proxyKey: `studio/${ORG}/${PROJECT}/narration-1.mp4`,
        },
      ]);
      const deleted: string[] = [];
      const storage = {
        buildObjectKey: (...parts: string[]) => parts.join('/'),
        uploadFile: async (key: string, file: string) => {
          const target = path.join(store, key.replace(/\//g, '_'));
          await fsp.copyFile(file, target);
          return { key };
        },
        delete: async (key: string) => {
          deleted.push(key);
        },
      };
      const service = new StudioNarrationService(
        database as never,
        storage as never,
        registry,
      );
      const script = {
        lines: [
          { id: 'l1', text: 'New Italian marble is here.', estSeconds: 2 },
          { id: 'l2', text: 'Visit our showroom today.', estSeconds: 2 },
        ],
      };
      const voice = {
        provider: 'elevenlabs' as const,
        model: 'eleven_multilingual_v2',
        voiceId: 'mock-a',
      };
      const { take, voice: saved } = await service.narrate(
        ORG,
        {
          id: PROJECT,
          aspect: '9:16',
          language: 'en',
          script,
          createdBy: null,
        } as never,
        voice,
      );

      // The file: a 720x1280 video with the narration audio, as long as the speech.
      const files = await fsp.readdir(store);
      expect(files).toHaveLength(1);
      const info = await probeMedia(path.join(store, files[0]));
      expect(info).toMatchObject({
        width: NARRATION_FRAME_SIZE['9:16'].width,
        height: NARRATION_FRAME_SIZE['9:16'].height,
        hasAudio: true,
        hasVideo: true,
      });
      expect(
        Math.abs((info.durationMs ?? 0) - (saved.narrationMs ?? 0)),
      ).toBeLessThan(200);

      // The take row: synthetic, ready, words in seconds, full marks.
      expect(take).toMatchObject({
        device: 'tts',
        status: 'ready',
        takeNumber: 1,
        mimeType: 'video/mp4',
      });
      expect(take.storageKey).toBe(take.proxyKey);
      expect(take.storageKey).toMatch(
        new RegExp(`^studio/${ORG}/${PROJECT}/narration-\\d+\\.mp4$`),
      );
      const transcript = take.transcript as { words: Array<{ w: string }> };
      expect(transcript.words.map((w) => w.w)).toEqual([
        'New',
        'Italian',
        'marble',
        'is',
        'here.',
        'Visit',
        'our',
        'showroom',
        'today.',
      ]);
      expect((take.score as { overall: number }).overall).toBe(100);

      // The voice: narration key, ms, words, no cost in a dry run, and the fingerprint.
      expect(saved).toMatchObject({
        narrationKey: take.storageKey,
        costUsd: 0,
        dryRun: true,
        narrationHash: narrationHash(narrationText(script), voice, '9:16'),
      });
      expect(saved.words?.[0]).toMatchObject({ text: 'New' });
      expect(writes.delete).toHaveLength(1);
      // The old narration file stays until the new timeline is saved (the pipeline deletes it then).
      expect(deleted).toEqual([]);
      expect(writes.update).toContain('previousKeys');
      expect(ai.assertStudioSpendAllowed).not.toHaveBeenCalled();
    }, 60_000);

    it('refuses an empty script', async () => {
      const service = new StudioNarrationService(
        {} as never,
        {} as never,
        {} as never,
      );
      await expect(
        service.narrate(
          ORG,
          { id: PROJECT, aspect: '9:16', script: { lines: [] } } as never,
          { provider: 'mock', model: 'mock-tts', voiceId: 'mock-a' },
        ),
      ).rejects.toThrow('Write the script first.');
    });
  },
);
