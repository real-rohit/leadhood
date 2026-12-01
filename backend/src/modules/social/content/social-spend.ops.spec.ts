import { MARKETING_OPS, SocialSpendService } from './social-spend.service.js';
import { STUDIO_OPS } from '../../video-studio/studio.types.js';
import { serviceForOperation } from '../../ai/utils/ai-service-routing.util.js';

describe('MARKETING_OPS', () => {
  it('counts every Video Studio AI job toward the marketing monthly budget', () => {
    const marketing = new Set<string>(Object.values(MARKETING_OPS));
    for (const op of Object.values(STUDIO_OPS))
      expect(marketing.has(op)).toBe(true);
  });

  it('has no two names for the same job', () => {
    const ops = Object.values(MARKETING_OPS);
    expect(new Set(ops).size).toBe(ops.length);
  });

  it('every marketing job belongs to a service, so a per-service cap can stop it', () => {
    for (const op of Object.values(MARKETING_OPS)) {
      expect(['marketing', 'video_scripts']).toContain(serviceForOperation(op));
    }
  });
});

describe('SocialSpendService.onUsageLogged', () => {
  const make = () => {
    const evalFn = jest.fn().mockResolvedValue(null);
    const redis = { getClient: () => ({ eval: evalFn }) };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const svc = new SocialSpendService({} as any, redis as any);
    return { svc, evalFn };
  };

  it('lowers the cached month total for a refund (negative cost)', async () => {
    const { svc, evalFn } = make();
    await svc.onUsageLogged({
      organizationId: 'o1',
      log: { operationType: STUDIO_OPS.refund, costEstimate: '-1.55' },
    });
    expect(evalFn).toHaveBeenCalledWith(expect.any(String), 1, svc.key('o1'), '-1.55');
  });

  it('skips zero-cost and non-marketing logs', async () => {
    const { svc, evalFn } = make();
    await svc.onUsageLogged({ organizationId: 'o1', log: { operationType: STUDIO_OPS.tts, costEstimate: '0' } });
    await svc.onUsageLogged({ organizationId: 'o1', log: { operationType: 'chat_reply', costEstimate: '1' } });
    expect(evalFn).not.toHaveBeenCalled();
  });
});
