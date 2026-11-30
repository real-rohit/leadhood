import {
  runsVideoWorkers,
  videoWorkerMode,
} from '../../common/video-worker.js';
import { VideoWorkerService } from './video-worker.service.js';

const job = (o: Record<string, unknown> = {}) => ({
  timestamp: Date.now(),
  opts: {},
  ...o,
});
const queue = (counts: Record<string, number>, delayed: unknown[] = []) =>
  ({
    getJobs: jest
      .fn()
      .mockResolvedValue(
        Object.values(counts).flatMap((c) =>
          Array.from({ length: c }, () => job()),
        ),
      ),
    getDelayed: jest.fn().mockResolvedValue(delayed),
  }) as never;

describe('video worker mode', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('runs the video queues locally unless told otherwise', () => {
    delete process.env.VIDEO_WORKER_MODE;
    delete process.env.DISABLE_BACKGROUND_WORKERS;
    expect(videoWorkerMode()).toBe('local');
    expect(runsVideoWorkers()).toBe(true);
    process.env.DISABLE_BACKGROUND_WORKERS = 'true';
    expect(runsVideoWorkers()).toBe(false);
  });

  it('main server (remote) never runs them; the worker (only) always does', () => {
    process.env.VIDEO_WORKER_MODE = 'remote';
    expect(runsVideoWorkers()).toBe(false);
    process.env.VIDEO_WORKER_MODE = 'only';
    process.env.DISABLE_BACKGROUND_WORKERS = 'true';
    expect(runsVideoWorkers()).toBe(true);
  });
});

describe('VideoWorkerService', () => {
  const make = (counts: Record<string, number>, delayed: unknown[] = []) => {
    const s = new VideoWorkerService(
      queue(counts, delayed),
      queue({}),
      queue({}),
    );
    const send = jest.fn();
    (s as unknown as { ec2: unknown }).ec2 = { send };
    return { s, send };
  };

  it('starts a stopped worker when a video job waits', async () => {
    const { s, send } = make({ waiting: 1 });
    send.mockResolvedValueOnce({
      Reservations: [{ Instances: [{ State: { Name: 'stopped' } }] }],
    });
    await s.wakeIfNeeded('i-1');
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0].constructor.name).toBe(
      'StartInstancesCommand',
    );
  });

  it('does nothing when no job waits or the worker already runs', async () => {
    const idle = make({});
    await idle.s.wakeIfNeeded('i-1');
    expect(idle.send).not.toHaveBeenCalled();
    const busy = make({ active: 1 });
    busy.send.mockResolvedValueOnce({
      Reservations: [{ Instances: [{ State: { Name: 'running' } }] }],
    });
    await busy.s.wakeIfNeeded('i-1');
    expect(busy.send).toHaveBeenCalledTimes(1);
  });

  it('stops itself only after the idle time, and not while a poll is due soon', async () => {
    const { s, send } = make({});
    const t = s as unknown as { idleSince: number; bootedAt: number };
    await s.stopIfIdle('i-1');
    expect(send).not.toHaveBeenCalled();
    Object.assign(t, { idleSince: 0, bootedAt: 0 });
    await s.stopIfIdle('i-1');
    expect(send.mock.calls[0][0].constructor.name).toBe('StopInstancesCommand');

    const soon = make({}, [job({ opts: { delay: 60_000 } })]);
    Object.assign(soon.s as never, { idleSince: 0, bootedAt: 0 });
    await soon.s.stopIfIdle('i-1');
    expect(soon.send).not.toHaveBeenCalled();
  });

  it('ignores repeating upkeep jobs (recover-stale) both for waking and for staying up', async () => {
    const upkeep = {
      getJobs: jest.fn().mockResolvedValue([job({ repeatJobKey: 'rk' })]),
      getDelayed: jest
        .fn()
        .mockResolvedValue([
          job({ opts: { delay: 1000, repeat: { every: 300000 } } }),
        ]),
    } as never;
    const s = new VideoWorkerService(upkeep, upkeep, upkeep);
    const send = jest.fn();
    (s as unknown as { ec2: unknown }).ec2 = { send };
    await s.wakeIfNeeded('i-1');
    expect(send).not.toHaveBeenCalled();
    Object.assign(s as never, { idleSince: 0, bootedAt: 0 });
    await s.stopIfIdle('i-1');
    expect(send.mock.calls[0][0].constructor.name).toBe('StopInstancesCommand');
  });
});
