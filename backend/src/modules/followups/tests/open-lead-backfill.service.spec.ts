import { OpenLeadBackfillService } from '../open-lead-backfill.service.js';

describe('OpenLeadBackfillService', () => {
  it('returns empty when disabled and forceRun is false', async () => {
    const config = {
      get: jest.fn((key: string) => {
        if (key === 'FOLLOWUP_OPEN_LEAD_BACKFILL_ENABLED') return 'false';
        return undefined;
      }),
    };
    const svc = new OpenLeadBackfillService(
      { db: { select: jest.fn(), execute: jest.fn() } } as any,
      config as any,
      {} as any,
      {} as any,
    );

    const res = await svc.runBackfill({ dryRun: true });
    expect(res.leadsExamined).toBe(0);
    expect(res.orgsScanned).toBe(0);
    expect(config.get).toHaveBeenCalledWith(
      'FOLLOWUP_OPEN_LEAD_BACKFILL_ENABLED',
    );
  });
});
