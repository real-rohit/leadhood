import { ConflictException } from '@nestjs/common';
import { VideoStudioService } from '../video-studio.service.js';

/**
 * FR-26 / FR-27 on VideoStudioService: a confirmed run with the same idempotency key (double
 * click, retry, agent re-send) is one run and one queue job; a queued run can be cancelled.
 * Database, queue and credit service are fakes.
 */
describe('VideoStudioService: one run per confirmed click', () => {
  const orgId = '00000000-0000-4000-8000-000000000001';
  const projectId = '00000000-0000-4000-8000-000000000002';

  function setup() {
    const project: Record<string, unknown> = {
      id: projectId,
      organizationId: orgId,
      createdBy: null,
      status: 'editing',
      mode: 'on_camera',
      step: null,
      progress: 0,
      error: null,
      script: { lines: [{ id: 'l1', text: 'Hello' }] },
      bestTakePlan: { takeId: 't1' },
      timeline: null,
      timelineMeta: {},
      settings: {},
      source: {},
    };
    const added: Array<{ name: string; jobId: string }> = [];
    const waiting: Array<{ id: string; data: unknown; remove: jest.Mock; getState: () => Promise<string> }> = [];
    const queue = {
      add: jest.fn(async (name: string, data: unknown, opts: { jobId: string }) => {
        added.push({ name, jobId: opts.jobId });
        waiting.unshift({ id: opts.jobId, data, remove: jest.fn(async () => undefined), getState: async () => 'waiting' });
      }),
      getWaiting: jest.fn(async () => waiting),
      getJob: jest.fn(async (id: string) => waiting.find((j) => j.id === id) ?? null),
    };
    const runs = new Map<string, Record<string, unknown>>();
    let n = 0;
    const credits = {
      existing: jest.fn(async (_o: string, key: unknown) => (key ? [...runs.values()].find((r) => r.idempotencyKey === key) ?? null : null)),
      begin: jest.fn(async (input: { idempotencyKey?: string; kind: string; prevStatus?: string }) => {
        const found = [...runs.values()].find((r) => input.idempotencyKey && r.idempotencyKey === input.idempotencyKey);
        if (found) return { run: found, duplicate: true };
        const run = { id: `run-${++n}`, status: 'queued', kind: input.kind, idempotencyKey: input.idempotencyKey, jobId: null, prevStatus: input.prevStatus };
        runs.set(run.id, run);
        return { run, duplicate: false };
      }),
      discard: jest.fn(async (id: string) => void runs.delete(id)),
      attachJob: jest.fn(async (id: string, jobId: string) => void ((runs.get(id) as Record<string, unknown>).jobId = jobId)),
      openRun: jest.fn(async () => [...runs.values()].reverse().find((r) => r.status === 'queued' || r.status === 'running') ?? null),
      finish: jest.fn(async (id: string, outcome: string) => void ((runs.get(id) as Record<string, unknown>).status = outcome)),
    };
    const svc = new VideoStudioService(
      { db: {} } as never,
      {} as never,
      queue as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      undefined,
      undefined,
      credits as never,
      undefined,
    );
    const s = svc as unknown as Record<string, jest.Mock>;
    jest.spyOn(svc, 'assertEnabled').mockResolvedValue({});
    jest.spyOn(svc, 'orgSettings').mockResolvedValue({});
    jest.spyOn(svc, 'findProject').mockImplementation(async () => project as never);
    s.project = jest.fn(async () => project);
    jest.spyOn(svc, 'takesOf').mockResolvedValue([
      { id: 't1', status: 'ready', storageKey: 'k', proxyKey: 'p', transcript: { words: [{ w: 'Hello', s: 0, e: 1 }], text: 'Hello' } },
    ] as never);
    s.fullEstimate = jest.fn(async () => ({ totalUsd: 0 }));
    s.claim = jest.fn(async (_o: string, _p: string, status: string) => {
      if (project.status === 'processing' || project.status === 'rendering') throw new ConflictException('busy');
      project.status = status;
      return { ...project };
    });
    return { svc, queue, added, credits, project, runs, waiting };
  }

  it('the same key twice: one run, one queue job (the second answer is the running video)', async () => {
    const { svc, added, credits } = setup();
    const first = await svc.process(orgId, { userId: 'u', role: 'owner' }, projectId, { idempotencyKey: 'click-42' });
    const again = await svc.process(orgId, { userId: 'u', role: 'owner' }, projectId, { idempotencyKey: 'click-42' });
    expect(added).toHaveLength(1);
    expect(added[0].jobId).toBe('studio-process-run-1');
    expect(credits.begin).toHaveBeenCalledTimes(1);
    expect(first.queue).toEqual({ state: 'queued', position: 1, runId: 'run-1' });
    expect(again.status).toBe('processing');
  });

  it('without a key a second start while busy is refused as before (409), not a second charge', async () => {
    const { svc, added } = setup();
    await svc.process(orgId, { userId: 'u', role: 'owner' }, projectId, {});
    await expect(svc.process(orgId, { userId: 'u', role: 'owner' }, projectId, {})).rejects.toBeInstanceOf(ConflictException);
    expect(added).toHaveLength(1);
  });

  it('a run that could not claim the video is dropped (no charge record left behind)', async () => {
    const { svc, credits, project } = setup();
    project.status = 'rendering';
    // Busy check first: refused before a run is made.
    await expect(svc.process(orgId, { userId: 'u', role: 'owner' }, projectId, { idempotencyKey: 'k2' })).rejects.toBeInstanceOf(ConflictException);
    expect(credits.begin).not.toHaveBeenCalled();
  });

  it('cancel while queued: job removed, video back, run cancelled (refunded)', async () => {
    const { svc, credits, waiting, runs } = setup();
    await svc.process(orgId, { userId: 'u', role: 'owner' }, projectId, { idempotencyKey: 'k3' });
    const s = svc as unknown as { db: unknown };
    Object.defineProperty(s, 'db', {
      get: () => ({
        update: () => ({ set: () => ({ where: () => ({ returning: async () => [{ id: projectId, status: 'editing', step: null, progress: 0, error: null }] }) }) }),
      }),
    });
    const out = await svc.cancelQueued(orgId, { userId: 'u', role: 'owner' }, projectId);
    expect(waiting[0].remove).toHaveBeenCalled();
    expect(credits.finish).toHaveBeenCalledWith('run-1', 'cancelled', 'cancelled_by_user');
    expect(runs.get('run-1')?.status).toBe('cancelled');
    expect(out.status).toBe('editing');
  });

  it('cancel is refused once the run started', async () => {
    const { svc, runs } = setup();
    await svc.process(orgId, { userId: 'u', role: 'owner' }, projectId, { idempotencyKey: 'k4' });
    (runs.get('run-1') as Record<string, unknown>).status = 'running';
    await expect(svc.cancelQueued(orgId, { userId: 'u', role: 'owner' }, projectId)).rejects.toBeInstanceOf(ConflictException);
  });
});
