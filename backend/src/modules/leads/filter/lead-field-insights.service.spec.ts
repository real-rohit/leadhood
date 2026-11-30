jest.mock('../leads.service.js', () => ({ LeadsService: class {} }));
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq, sql } from 'drizzle-orm';
import { conversations, leadStates } from '../../../core/database/schema/index.js';
import { LeadFieldInsightsService } from './lead-field-insights.service.js';

describe('filtered Lead Intelligence', () => {
  let service: any;
  let query: jest.Mock;
  beforeEach(() => {
    service = Object.create(LeadFieldInsightsService.prototype);
    query = jest.fn().mockResolvedValue({ rows: [['Factory visit', 2]] });
    service.dbService = { db: drizzle({ query } as any) };
  });

  it('joins both tables needed by cross-filters when aggregating extracted values', async () => {
    query.mockResolvedValue({ rows: [{ idx: 0, label: 'Factory visit', count: 2 }] });
    const result = await service.queryFieldInsights(
      'org',
      { key: 'visit_type', source: 'extracted_data', type: 'string', label: 'Visit', ops: ['eq'] },
      sql`${conversations.labels} ? 'dealer' AND ${leadStates.extractedData}->>'intent' = 'buy'`,
    );
    expect(result.rows).toEqual([{ label: 'Factory visit', count: 2 }]);
    const text = query.mock.calls[0][0].text;
    expect(text).toContain('FROM lead_field_values v');
    expect(text).toMatch(/LEFT JOIN "conversations"/i);
    expect(text).toMatch(/LEFT JOIN "lead_states"/i);
    // extracted_data field: extracted_data (store 2) before ai_memory (store 4)
    expect(text).toContain("(0, 0, 2::smallint");
    expect(text).toContain("(0, 1, 4::smallint");
  });

  it('keeps phone-country widgets available under extracted-data and conversation filters', async () => {
    query.mockResolvedValue({ rows: [['91', 2]] });
    const result = await service.buildPhoneCountryWidget(eq(conversations.status, 'open'), 2);
    expect(result.values).toEqual([{ value: '91', label: 'India (+91)', count: 2 }]);
    const text = query.mock.calls[0][0].text;
    expect(text).toContain('left join "conversations"');
    expect(text).toContain('left join "lead_states"');
  });

  it('reuses identical scoped conditions without removing other field filters', async () => {
    service.leadsService = { collectLeadListConditions: jest.fn().mockResolvedValue({ conditions: [sql`true`] }) };
    const opts = { query: { priority: 'high' }, scope: { userId: 'owner', role: 'owner' } };
    const cache = new Map();
    await Promise.all(['color', 'visit_type', 'phoneCountry'].map(key =>
      service.insightWhereForField('org', { key }, undefined, opts, cache),
    ));
    expect(service.leadsService.collectLeadListConditions).toHaveBeenCalledTimes(1);
    expect(service.leadsService.collectLeadListConditions).toHaveBeenCalledWith('org', { priority: 'high' }, { scope: opts.scope });
  });
  it('selects populated historical fields before the compact query cap', async () => {
    const emptyCurrent = Array.from({ length: 20 }, (_, i) => ({ key: `empty_${i}`, source: 'extracted_data', type: 'string', label: 'Empty', ops: ['eq'], observedCount: 0 }));
    const historic = { key: 'old_visit_type', source: 'extracted_data', type: 'string', label: 'Visits', ops: ['eq'], observedCount: 500 };
    service.catalogService = { buildCatalog: jest.fn().mockResolvedValue({ fields: [...emptyCurrent, historic] }) };
    service.canonicalizerService = { canonicalizeForInsights: jest.fn().mockImplementation(async (_org, fields) => fields) };
    const fields = await service.resolveInsightFields('org', false);
    expect(fields[0].key).toBe('old_visit_type');
    expect(fields).toHaveLength(16);
  });

});
