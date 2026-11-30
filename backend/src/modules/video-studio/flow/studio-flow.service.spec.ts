jest.mock('../../../shared/utils/org-modules-gate.util.js', () => ({
  orgSettingsCached: jest.fn(async () => (globalThis as { __flowOrg?: unknown }).__flowOrg ?? {}),
  clearOrgModulesCache: jest.fn(),
}));

import { BadRequestException } from '@nestjs/common';
import { fakeDb } from '../../ai-employees/device/test-utils/fake-device-db.js';
import { FlowVideoProvider } from '../providers/flow.provider.js';
import { FlowOffError, looksLikeVideo, StudioFlowService } from './studio-flow.service.js';
import { FLOW_JOB_TTL_MS } from './studio-flow.util.js';

const ORG = 'o1';
const JOB = '22222222-2222-4222-8222-222222222222';
const BATCH = '33333333-3333-4333-8333-333333333333';
const ASSET = '44444444-4444-4444-8444-444444444444';
const at = new Date('2026-11-11T06:30:00Z');

// Leadhood turns the Studio off by default: every org here has it switched on.
const STUDIO_ON = { enabledModules: { videoStudio: true, videoStudioFlow: true } };
const setOrg = (s: Record<string, unknown>) => ((globalThis as { __flowOrg?: unknown }).__flowOrg = { ...STUDIO_ON, ...s });

const job = (over: Record<string, unknown> = {}) => ({
  id: JOB,
  organizationId: ORG,
  userId: 'u1',
  deviceId: 'd1',
  projectId: 'p1',
  assetId: null,
  batchId: BATCH,
  kind: 'video',
  mode: 'text',
  model: 'flow-veo-3.1-fast',
  aspect: '9:16',
  seconds: 8,
  prompt: 'Slow pan over white marble',
  refs: [],
  status: 'awaiting_confirm',
  step: null,
  log: [],
  error: null,
  errorCode: null,
  resultKey: null,
  resultMime: null,
  thumbKey: null,
  attempts: 0,
  leaseUntil: null,
  expiresAt: new Date(at.getTime() + FLOW_JOB_TTL_MS),
  confirmedAt: null,
  startedAt: null,
  finishedAt: null,
  createdAt: at,
  ...over,
});

function build(queue: unknown[], device: Record<string, unknown> | null = { id: 'd1', userId: 'u1', name: 'Office Chrome', extVersion: '1.10.0', online: true, lastSeenAt: at }) {
  const { database, calls } = fakeDb(queue);
  const devices = {
    deviceFor: jest.fn().mockResolvedValue(device),
    devicesOf: jest.fn().mockResolvedValue(device ? [device] : []),
    nudge: jest.fn().mockResolvedValue(undefined),
  };
  const storage = {
    uploadBuffer: jest.fn().mockResolvedValue(undefined),
    buildObjectKey: (...p: string[]) => p.join('/'),
    readObject: jest.fn(),
    downloadToFile: jest.fn(),
  };
  const svc = new StudioFlowService(database, storage as never, { get: jest.fn() } as never, devices as never);
  return { svc, calls, devices, storage };
}

const caller = { organizationId: ORG, userId: 'u1', deviceId: 'd1', extVersion: '1.10.0' };

describe('StudioFlowService', () => {
  beforeEach(() => setOrg({}));

  it('queues a job that waits for the OK in the member\'s own Chrome, and nudges it', async () => {
    const row = job();
    const { svc, calls, devices } = build([[], [row]]);
    const out = await svc.enqueue(ORG, {
      userId: 'u1',
      projectId: 'p1',
      model: 'flow-veo-3.1-fast',
      aspect: '1:1',
      seconds: 10,
      prompt: '  Slow   pan over white marble ',
      refs: [{ key: 'products/o1/a.jpg', role: 'ingredient' }],
    });
    expect(out).toBe(row);
    const values = calls.find((c) => c.op === 'values')!.args[0] as Record<string, unknown>;
    expect(values).toMatchObject({
      userId: 'u1',
      deviceId: 'd1',
      status: 'awaiting_confirm',
      mode: 'ingredients',
      aspect: '9:16',
      seconds: 8,
      prompt: 'Slow pan over white marble',
      refs: [{ key: 'products/o1/a.jpg', role: 'ingredient' }],
    });
    expect(typeof values.batchId).toBe('string');
    expect(devices.nudge).toHaveBeenCalledWith('d1');
  });

  it('joins the open confirm card of the same video', async () => {
    const { svc, calls } = build([[{ batchId: BATCH }], [job()]]);
    await svc.enqueue(ORG, { userId: 'u1', projectId: 'p1', model: 'flow-veo-3.1-fast', prompt: 'x' });
    expect((calls.find((c) => c.op === 'values')!.args[0] as { batchId: string }).batchId).toBe(BATCH);
  });

  it('refuses without a paired Chrome, with an old extension, or with Flow off', async () => {
    await expect(build([], null).svc.enqueue(ORG, { userId: 'u1', model: 'm', prompt: 'x' })).rejects.toMatchObject({ code: 'no_device' });
    await expect(
      build([], { id: 'd1', userId: 'u1', name: 'C', extVersion: '1.9.0', online: true, lastSeenAt: null }).svc.enqueue(ORG, { userId: 'u1', model: 'm', prompt: 'x' }),
    ).rejects.toBeInstanceOf(FlowOffError);
    setOrg({ videoStudio: { flow: { enabled: false } } });
    await expect(build([]).svc.enqueue(ORG, { userId: 'u1', model: 'm', prompt: 'x' })).rejects.toMatchObject({ code: 'flow_off' });
  });

  it('confirms a batch only as far as today\'s cap allows', async () => {
    setOrg({ videoStudio: { flow: { dailyCap: 5 } } });
    const jobs = [job({ id: 'a' }), job({ id: 'b' }), job({ id: 'c' })];
    // batch jobs, used today = 3, two queued updates, the third ends with daily_cap.
    const { svc, calls } = build([jobs, [{ n: 3 }], [{ id: 'a' }], [{ id: 'b' }], [job({ id: 'c', status: 'failed' })]]);
    const out = await svc.confirm(caller, BATCH);
    expect(out).toEqual({ queued: 2, overCap: 1 });
    const sets = calls.filter((c) => c.op === 'set').map((c) => c.args[0] as Record<string, unknown>);
    expect(sets[0]).toMatchObject({ status: 'queued', deviceId: 'd1' });
    expect(sets[2]).toMatchObject({ status: 'failed', errorCode: 'daily_cap' });
  });

  it('never lets an extension older than 1.10.0 pull or confirm', async () => {
    const { svc } = build([]);
    await expect(svc.pull({ ...caller, extVersion: '1.9.0' })).rejects.toMatchObject({ code: 'version_too_old' });
    await expect(svc.confirm({ ...caller, extVersion: '1.9.0' }, BATCH)).rejects.toMatchObject({ code: 'version_too_old' });
  });

  it('accepts only a video file for a clip, and finishing needs the upload first', async () => {
    const running = job({ status: 'running' });
    const { svc, storage } = build([[running], [running], [running]]);
    await expect(svc.upload(caller, JOB, Buffer.from('not a video at all'), 'video/mp4', 'main')).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.uploadBuffer).not.toHaveBeenCalled();
    await expect(svc.upload(caller, JOB, Buffer.from('x'), 'text/html', 'main')).rejects.toThrow(/video file is needed/);
    await expect(svc.finish(caller, JOB, { ok: true })).rejects.toThrow(/Upload the file/);
  });

  it('refuses a job that is not running on this Chrome', async () => {
    const { svc } = build([[job({ status: 'running', deviceId: 'other' })]]);
    await expect(svc.progress(caller, JOB, { step: 'wait', text: 'x' })).rejects.toMatchObject({ status: 409 });
  });

  it('stores the upload under studio/<org>/flow and closes the job, finishing its B-roll clip', async () => {
    const running = job({ status: 'running', assetId: ASSET });
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(32)]);
    const done = job({ status: 'done', assetId: ASSET, resultKey: `studio/${ORG}/flow/${JOB}.mp4` });
    const { svc, storage, calls } = build([[running], [], [{ ...running, resultKey: done.resultKey }], [done]]);
    const finishClip = jest.spyOn(svc as unknown as { finishClip: (j: unknown) => Promise<void> }, 'finishClip').mockResolvedValue();
    await svc.upload(caller, JOB, mp4, 'video/mp4', 'main');
    expect(storage.uploadBuffer).toHaveBeenCalledWith(`studio/${ORG}/flow/${JOB}.mp4`, mp4, 'video/mp4');
    await svc.finish(caller, JOB, { ok: true });
    expect(calls.filter((c) => c.op === 'set').pop()!.args[0]).toMatchObject({ status: 'done', errorCode: null });
    expect(finishClip).toHaveBeenCalledWith(done);
  });

  it('a failure keeps the extension\'s code and plain text', async () => {
    const running = job({ status: 'running' });
    const { svc, calls } = build([[running], [job({ status: 'failed' })]]);
    await svc.finish(caller, JOB, { ok: false, code: 'signed_out' });
    expect(calls.filter((c) => c.op === 'set').pop()!.args[0]).toMatchObject({
      status: 'failed',
      errorCode: 'signed_out',
      error: 'Sign in to Flow in Chrome, then try again.',
    });
  });

  it('knows a video file by its header', () => {
    expect(looksLikeVideo(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom'), Buffer.alloc(8)]))).toBe(true);
    expect(looksLikeVideo(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(true);
    expect(looksLikeVideo(Buffer.from('<html><body>login</body></html>'))).toBe(false);
  });
});

describe('FlowVideoProvider', () => {
  const flow = {
    enqueue: jest.fn(),
    get: jest.fn(),
    resultToTempFile: jest.fn(),
    availableFor: jest.fn(),
    usable: jest.fn(),
  };
  const provider = new FlowVideoProvider(flow as never);
  const req = { modelId: 'flow-veo-3.1-fast', prompt: 'marble slab close up', aspect: '9:16' as const, seconds: 8 };

  beforeEach(() => jest.clearAllMocks());

  it('costs nothing and queues the clip for the video owner\'s Chrome', async () => {
    expect(provider.estimateUsd()).toBe(0);
    expect(provider.models().every((m) => m.usdPerSecond === 0)).toBe(true);
    flow.enqueue.mockResolvedValue({ id: JOB });
    const out = await provider.start(ORG, {
      ...req,
      requestedBy: 'u1',
      projectId: 'p1',
      assetId: ASSET,
      referenceKeys: [{ key: 'products/o1/a.jpg', role: 'ingredient' }],
    });
    expect(out).toEqual({ jobId: `flow:${JOB}`, dryRun: false });
    expect(flow.enqueue).toHaveBeenCalledWith(ORG, expect.objectContaining({
      userId: 'u1',
      projectId: 'p1',
      assetId: ASSET,
      kind: 'video',
      refs: [{ key: 'products/o1/a.jpg', role: 'ingredient' }],
    }));
    await expect(provider.start(ORG, req)).rejects.toThrow(/needs an owner/);
  });

  it('polls: waiting, done with a file, and every ending as a readable error', async () => {
    flow.get.mockResolvedValueOnce(job({ status: 'awaiting_confirm' }));
    expect(await provider.poll(ORG, 'm', `flow:${JOB}`)).toEqual({ done: false });
    flow.get.mockResolvedValueOnce(job({ status: 'done', resultKey: 'k', resultMime: 'video/mp4' }));
    flow.resultToTempFile.mockResolvedValueOnce('/tmp/vs-clip-x/clip.mp4');
    expect(await provider.poll(ORG, 'm', `flow:${JOB}`)).toEqual({ done: true, video: { path: '/tmp/vs-clip-x/clip.mp4' }, mime: 'video/mp4', costUsd: 0 });
    flow.get.mockResolvedValueOnce(job({ status: 'declined', errorCode: 'declined', error: null }));
    expect(await provider.poll(ORG, 'm', `flow:${JOB}`)).toMatchObject({ done: true, error: 'Google Flow: You said no in Chrome.' });
    expect(await provider.poll(ORG, 'm', 'operations/x')).toMatchObject({ done: true, error: /gone/ });
  });

  it('is available for a member with a paired Chrome; prefers it only when online', async () => {
    flow.availableFor.mockResolvedValue(true);
    expect(await provider.isAvailable(ORG, 'u1')).toBe(true);
    await provider.isOnline(ORG, 'u1');
    expect(flow.availableFor).toHaveBeenLastCalledWith(ORG, 'u1', { online: true });
    expect(await provider.isOnline(ORG, null)).toBe(false);
  });
});
