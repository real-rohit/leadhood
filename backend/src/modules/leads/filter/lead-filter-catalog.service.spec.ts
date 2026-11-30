import { drizzle } from 'drizzle-orm/node-postgres';
import { LeadFilterCatalogService } from './lead-filter-catalog.service.js';

describe('historical lead field discovery', () => {
  let service: any;
  let query: jest.Mock;
  let redis: any;
  beforeEach(() => {
    query = jest.fn();
    redis = { get: jest.fn().mockResolvedValue(null), set: jest.fn() };
    service = new LeadFilterCatalogService(
      { db: drizzle({ query } as any) } as any,
      redis,
    );
  });

  it('discovers saved scalar keys after schema removal and caches concurrent lookups', async () => {
    query.mockResolvedValue({
      rows: [{ key: 'oldVisitType', type: 'string', count: 400 }],
    });
    const [first, second] = await Promise.all([
      service.discoverSavedFields('org'),
      service.discoverSavedFields('org'),
    ]);
    expect(first).toEqual(second);
    expect(first).toEqual([
      expect.objectContaining({
        key: 'oldVisitType',
        source: 'extracted_data',
        observedCount: 400,
      }),
    ]);
    expect(query).toHaveBeenCalledTimes(1);
    const [config, params] = query.mock.calls[0];
    expect(config.text).toContain('"ai_memory"');
    expect(config.text).toContain('"extracted_data"');
    expect(config.text).toContain('"deleted_at" IS NULL');
    expect(config.text).toContain('"organization_id" =');
    expect(params).toContain('org');
    expect(redis.set).toHaveBeenCalledWith(
      'lead_filter_saved_fields:v3:org',
      expect.stringContaining(JSON.stringify(first)),
      24 * 60 * 60,
    );
    redis.get.mockResolvedValue(JSON.stringify({ at: Date.now(), v: first }));
    await service.discoverSavedFields('org');
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('lists saved keys with their coverage, including orphan keys', async () => {
    jest.spyOn(service, 'discoverSavedFields').mockResolvedValue([
      {
        key: 'oldVisitType',
        source: 'extracted_data',
        type: 'string',
        label: 'old Visit Type',
        ops: ['eq'],
        observedCount: 400,
      },
      {
        key: 'orphanFact',
        source: 'extracted_data',
        type: 'string',
        label: 'orphan Fact',
        ops: ['eq'],
        observedCount: 100,
      },
    ]);
    query.mockResolvedValue({ rows: [] });
    const catalog = await service.buildCatalog('org');
    expect(
      catalog.fields.find((field: any) => field.key === 'oldVisitType'),
    ).toMatchObject({ label: 'old Visit Type', observedCount: 400 });
    expect(
      catalog.fields.some((field: any) => field.key === 'orphanFact'),
    ).toBe(true);
  });
});
