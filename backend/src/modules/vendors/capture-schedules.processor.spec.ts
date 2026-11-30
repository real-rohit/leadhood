import { CaptureSchedulesProcessor } from './capture-schedules.processor';
import { CaptureSchedulesService } from './capture-schedules.service';

describe('CaptureSchedulesProcessor', () => {
  const OLD = { flag: process.env.DISABLE_BACKGROUND_WORKERS, env: process.env.NODE_ENV };
  afterEach(() => {
    process.env.DISABLE_BACKGROUND_WORKERS = OLD.flag;
    process.env.NODE_ENV = OLD.env;
  });

  it('runs no tick with DISABLE_BACKGROUND_WORKERS=true', async () => {
    process.env.NODE_ENV = 'development';
    process.env.DISABLE_BACKGROUND_WORKERS = 'true';
    const tick = jest.fn();
    await new CaptureSchedulesProcessor({ tick } as unknown as CaptureSchedulesService).process();
    expect(tick).not.toHaveBeenCalled();
  });

  it('ticks when background workers run', async () => {
    process.env.NODE_ENV = 'development';
    process.env.DISABLE_BACKGROUND_WORKERS = 'false';
    const tick = jest.fn().mockResolvedValue({ started: 1, missed: 0, moved: 0 });
    await new CaptureSchedulesProcessor({ tick } as unknown as CaptureSchedulesService).process();
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it('the service schedules no repeatable tick while workers are off', async () => {
    process.env.NODE_ENV = 'development';
    process.env.DISABLE_BACKGROUND_WORKERS = 'true';
    const queue = { add: jest.fn() };
    const svc = new CaptureSchedulesService({} as never, {} as never, {} as never, undefined, queue as never, undefined);
    await svc.onModuleInit();
    expect(queue.add).not.toHaveBeenCalled();
  });
});
