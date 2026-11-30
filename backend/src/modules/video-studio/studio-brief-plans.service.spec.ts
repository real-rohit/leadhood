import { StudioBriefPlansService } from './studio-brief-plans.service.js';

describe('StudioBriefPlansService runner', () => {
  const make = () =>
    new StudioBriefPlansService({} as never, {} as never, {} as never);

  afterEach(() => {
    delete process.env.DISABLE_BACKGROUND_WORKERS;
  });

  it('never starts its timer in tests', () => {
    const spy = jest.spyOn(global, 'setInterval');
    const svc = make();
    svc.onModuleInit();
    expect(spy).not.toHaveBeenCalled();
    svc.onModuleDestroy();
    spy.mockRestore();
  });

  it('never starts its timer when background workers are off', () => {
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    process.env.DISABLE_BACKGROUND_WORKERS = 'true';
    const spy = jest.spyOn(global, 'setInterval');
    try {
      make().onModuleInit();
      expect(spy).not.toHaveBeenCalled();
    } finally {
      process.env.NODE_ENV = env;
      spy.mockRestore();
    }
  });
});
