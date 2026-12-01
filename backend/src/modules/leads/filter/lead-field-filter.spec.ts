import { PgDialect } from 'drizzle-orm/pg-core';
import { LeadFilterSqlBuilder } from './lead-filter-sql.builder.js';
import { leadFieldFilter } from './lead-filter-catalog.service.js';
import type { LeadFilterCatalog } from './lead-filter.types.js';
import { STARTER_LEAD_FIELDS } from '../utils/lead-fields.util.js';

const dialect = new PgDialect();
const render = (s: any) => dialect.sqlToQuery(s);

describe('Lead Field filters', () => {
  const catalog: LeadFilterCatalog = {
    generatedAt: new Date().toISOString(),
    fields: STARTER_LEAD_FIELDS.filter((f) => f.storage === 'facts').map(leadFieldFilter),
  };

  it('a saved filter on an old extracted_data key runs as the Lead Field across all stores', () => {
    const where = LeadFilterSqlBuilder.buildConditions(
      { logic: 'AND', filters: [{ field: 'location', source: 'extracted_data', op: 'contains', value: 'Jaipur' }] },
      catalog,
    );
    const { sql, params } = render(where);
    expect(sql).toContain('"lead_states"."facts"');
    expect(sql).toContain('"lead_states"."extracted_data"');
    expect(sql).toContain('"leads"."customer_data"');
    expect(params).toEqual(expect.arrayContaining(['city', 'customerCity', 'location', '%Jaipur%']));
  });

  it('a budget field also counts the deal value', () => {
    const where = LeadFilterSqlBuilder.buildConditions(
      { logic: 'AND', filters: [{ field: 'budget', source: 'lead_field', op: 'gte', value: 100000 }] },
      catalog,
    );
    expect(render(where).sql).toContain('"leads"."value"');
  });

  it('exists / is_null use one value per lead', () => {
    const where = LeadFilterSqlBuilder.buildConditions(
      { logic: 'AND', filters: [{ field: 'quantity_sqft', source: 'lead_field', op: 'is_null' }] },
      catalog,
    );
    expect(render(where).sql).toMatch(/COALESCE\(.*\) IS NULL/s);
  });
});
