jest.mock('../leads.service.js', () => ({ LeadsService: class {} }));
import { execFileSync } from 'node:child_process';
import { drizzle } from 'drizzle-orm/node-postgres';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { leads, leadStates } from '../../../core/database/schema/index.js';
import { LeadFilterCatalogService } from './lead-filter-catalog.service.js';
import { LeadFieldInsightsService } from './lead-field-insights.service.js';
import { LeadFilterSqlBuilder } from './lead-filter-sql.builder.js';
import type { FilterFieldDefinition } from './lead-filter.types.js';

// Optional real-Postgres checks; all writes are session-local temporary tables.
const describePg =
  process.env.CRM_LOCAL_PG_TESTS === '1' ? describe : describe.skip;
const org = '11111111-1111-4111-8111-111111111111';
const fixture = `
CREATE TEMP TABLE leads (id uuid, organization_id uuid, deleted_at timestamptz, conversation_id uuid, ai_memory jsonb, customer_data jsonb);
CREATE TEMP TABLE lead_states (lead_id uuid, extracted_data jsonb);
CREATE TEMP TABLE conversations (id uuid, labels jsonb);
INSERT INTO leads SELECT md5(g::text)::uuid, '${org}', NULL, NULL,
  '{"legacyVisitType":"Factory visit","oldCity":"Jaipur","__system_flag":"hidden"}'::jsonb, '{}'::jsonb
  FROM generate_series(1,70000) g;
INSERT INTO lead_states SELECT id,
  CASE WHEN row_number() OVER () <= 35000 THEN '{"visit_type":"Video call"}'::jsonb ELSE '{}'::jsonb END
  FROM leads;
INSERT INTO leads VALUES (md5('other-org')::uuid, md5('other')::uuid, NULL, NULL, '{"privateOtherOrgFact":"hidden"}', '{}');
INSERT INTO leads VALUES (md5('deleted')::uuid, '${org}', now(), NULL, '{"deletedFact":"hidden"}', '{}');
CREATE TEMP TABLE lead_field_values AS
  SELECT l.id AS lead_id, l.organization_id, x.store, x.key, x.value FROM leads l
  LEFT JOIN lead_states s ON s.lead_id = l.id
  CROSS JOIN LATERAL (
    SELECT 2::smallint AS store, e.key, trim(e.value #>> '{}') AS value FROM jsonb_each(coalesce(s.extracted_data, '{}')) e
      WHERE jsonb_typeof(e.value) IN ('string', 'number', 'boolean')
    UNION ALL SELECT 4::smallint, e.key, trim(e.value #>> '{}') FROM jsonb_each(coalesce(l.ai_memory, '{}')) e
      WHERE jsonb_typeof(e.value) IN ('string', 'number', 'boolean')
  ) x WHERE x.value <> '';
ANALYZE leads; ANALYZE lead_states;
`;

function localClient() {
  return {
    query: jest.fn(
      async (config: { text: string; rowMode?: string }, params: unknown[]) => {
        const text = config.text.replace(
          /\$(\d+)/g,
          (_, n) => `'${String(params[Number(n) - 1]).replace(/'/g, "''")}'`,
        );
        const result = execFileSync(
          'psql',
          ['-d', 'postgres', '-qAt', '-v', 'ON_ERROR_STOP=1'],
          {
            input: `${fixture}\nSELECT coalesce(json_agg(row_to_json(q)), '[]'::json) FROM (${text}) q;`,
            encoding: 'utf8',
          },
        );
        const rows = JSON.parse(result.trim());
        return {
          rows:
            config.rowMode === 'array'
              ? rows.map((row: object) => Object.values(row))
              : rows,
        };
      },
    ),
  };
}

describePg('legacy orchestration insights on 70k saved leads', () => {
  it('discovers legacy fields without any remaining process or goal schema', async () => {
    const db = drizzle(localClient() as any);
    const service: any = new LeadFilterCatalogService(
      { db } as any,
      { get: async () => null, set: async () => {} } as any,
    );
    const start = Date.now();
    const fields = await service.discoverSavedFields(org);
    expect(
      fields.find((field: any) => field.key === 'oldCity').observedCount,
    ).toBe(70000);
    expect(
      fields.find((field: any) => field.key === 'legacyVisitType')
        .observedCount,
    ).toBe(70000);
    expect(
      fields.some((field: any) =>
        ['privateOtherOrgFact', 'deletedFact', '__system_flag'].includes(
          field.key,
        ),
      ),
    ).toBe(false);
    console.info(
      `70k legacy field discovery including fixture setup: ${Date.now() - start}ms`,
    );
  });

  it('shows legacy ai-memory aliases and keeps widget counts equal to clicked filter counts', async () => {
    const db = drizzle(localClient() as any);
    const service: any = Object.create(LeadFieldInsightsService.prototype);
    service.dbService = { db };
    const field: FilterFieldDefinition = {
      key: 'visit_type',
      source: 'extracted_data',
      type: 'string',
      label: 'Visit Type',
      ops: ['eq'],
      aliases: ['legacyVisitType'],
    };
    const where = and(eq(leads.organizationId, org), isNull(leads.deletedAt));
    const result = await service.queryFieldInsights(org, field, where);
    expect(result.rows).toEqual(
      expect.arrayContaining([
        { label: 'Factory visit', count: 35000 },
        { label: 'Video call', count: 35000 },
      ]),
    );
    const filter = LeadFilterSqlBuilder.buildConditions(
      {
        filters: [
          {
            field: field.key,
            source: field.source,
            op: 'eq',
            value: 'Factory visit',
            aliases: field.aliases,
          },
        ],
        logic: 'AND',
      },
      { fields: [field], generatedAt: '' },
    );
    const [count] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .where(and(where, filter));
    expect(count.count).toBe(35000);
  });
});
