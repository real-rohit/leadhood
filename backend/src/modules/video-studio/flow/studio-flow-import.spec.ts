jest.mock('../../ai/services/ai-core.service.js', () => ({ AiCoreService: class AiCoreService {} }));
jest.mock('../../connected-apps/mcp-app.client.js', () => ({ McpAppClient: class McpAppClient {} }));

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { fakeDb } from '../../ai-employees/device/test-utils/fake-device-db.js';
import { StudioBrollService } from '../studio-broll.service.js';

const ORG = 'o1';
const PROJECT = '11111111-1111-4111-8111-111111111111';
const ASSET = '22222222-2222-4222-8222-222222222222';

const project = {
  id: PROJECT,
  organizationId: ORG,
  createdBy: 'u1',
  title: 'Marble reel',
  status: 'editing',
  mode: 'on_camera',
  aspect: '9:16',
  source: {},
  settings: {},
  script: {
    lines: [{ id: 'l1', text: 'Our marble', startMs: 0, endMs: 3000 }],
    brollSlots: [{ id: 's1', lineId: 'l1', kind: 'ai_video', description: 'Marble slab in sunlight' }],
  },
  deletedAt: null,
};

let dir = '';
let mp4: Buffer;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'flow-import-spec-'));
  const file = join(dir, 'clip.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=64x112:r=24:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', file]);
  mp4 = readFileSync(file);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function build(queue: unknown[]) {
  const { database, calls } = fakeDb(queue);
  const storage = {
    uploadFile: jest.fn().mockResolvedValue(undefined),
    buildObjectKey: (...p: string[]) => p.join('/'),
  };
  const svc = new StudioBrollService(database, storage as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  return { svc, calls, storage };
}

describe('Import from Flow (StudioBrollService.importClip)', () => {
  it('puts a downloaded Flow clip into the video\'s B-roll library as a ready clip at 0 cost', async () => {
    const row = { id: ASSET, projectId: PROJECT, slotId: null, status: 'planned' };
    const ready = { ...row, status: 'ready', storageKey: `studio/${ORG}/${PROJECT}/broll-${ASSET}.mp4` };
    const { svc, calls, storage } = build([[project], [{ settings: {} }], [row], [ready]]);
    const out = await svc.importClip(ORG, PROJECT, { body: mp4, mimeType: 'video/mp4', prompt: 'Marble slab' });
    expect(out).toBe(ready);
    const values = calls.find((c) => c.op === 'values')!.args[0] as Record<string, unknown>;
    expect(values).toMatchObject({ kind: 'ai_video', provider: 'flow', model: 'flow-import', costUsd: '0', estimatedCostUsd: '0', slotId: null });
    expect(Number(values.durationSec)).toBeGreaterThan(0.5);
    expect(storage.uploadFile).toHaveBeenCalledWith(`studio/${ORG}/${PROJECT}/broll-${ASSET}.mp4`, expect.any(String), 'video/mp4');
  });

  it('with a slot it takes that slot\'s place', async () => {
    const row = { id: ASSET, projectId: PROJECT, slotId: 's1', status: 'planned' };
    // project, org, replaceSlot transaction, markReady, timeline transaction.
    const { svc } = build([[project], [{ settings: {} }], row, [{ ...row, status: 'ready', storageKey: 'k', durationSec: '1' }], []]);
    const out = await svc.importClip(ORG, PROJECT, { body: mp4, mimeType: 'video/mp4', slotId: 's1' });
    expect(out).toMatchObject({ slotId: 's1', status: 'ready' });
  });

  it('refuses a file that is not a video, and an unknown slot', async () => {
    await expect(build([[project], [{ settings: {} }]]).svc.importClip(ORG, PROJECT, { body: mp4, mimeType: 'image/png' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      build([[project], [{ settings: {} }]]).svc.importClip(ORG, PROJECT, { body: Buffer.alloc(4096, 1), mimeType: 'video/mp4' }),
    ).rejects.toThrow(/could not be read as a video/);
    await expect(build([[project], [{ settings: {} }]]).svc.importClip(ORG, PROJECT, { body: mp4, mimeType: 'video/mp4', slotId: 'zz' })).rejects.toThrow(/slot/);
  });
});
