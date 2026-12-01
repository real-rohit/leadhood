import { inspect } from 'util';
import { LeadFilterSqlBuilder } from './lead-filter-sql.builder.js';
import { CanonicalFilterSpec, LeadFilterCatalog } from './lead-filter.types.js';
import { omitFieldsFromFiltersJson, parseFiltersParam } from './lead-filter.util.js';

describe('LeadFilterSqlBuilder', () => {
  const catalog: LeadFilterCatalog = {
    generatedAt: new Date().toISOString(),
    fields: [
      {
        key: 'location',
        source: 'extracted_data',
        type: 'string',
        label: 'Location',
        ops: ['contains', 'eq', 'exists'],
        aliases: ['projectLocation'],
      },
      {
        key: 'budget',
        source: 'extracted_data',
        type: 'number',
        label: 'Budget',
        ops: ['gte', 'exists'],
      },
      {
        key: 'stageName',
        source: 'stage',
        type: 'string',
        label: 'Stage',
        ops: ['contains', 'eq'],
      },
      {
        key: 'colorPreference',
        source: 'extracted_data',
        type: 'enum',
        label: 'Color Preference',
        ops: ['eq', 'contains'],
        aliases: [],
        enumValues: ['White', 'Red', 'Black'],
      },
    ],
  };

  it('builds SQL for location contains filter', () => {
    const spec: CanonicalFilterSpec = {
      filters: [
        {
          field: 'location',
          source: 'extracted_data',
          op: 'contains',
          value: 'Jaipur',
        },
      ],
      logic: 'AND',
    };

    const sql = LeadFilterSqlBuilder.buildConditions(spec, catalog);
    expect(sql).toBeDefined();
  });

  it('uses condition.aliases when catalog field has none', () => {
    const spec: CanonicalFilterSpec = {
      filters: [
        {
          field: 'colorPreference',
          source: 'extracted_data',
          op: 'eq',
          value: 'Italian Marble Breccia',
          aliases: ['colour_preference', 'flooringColorPreference'],
        },
      ],
      logic: 'AND',
    };

    const sql = LeadFilterSqlBuilder.buildConditions(spec, catalog);
    expect(sql).toBeDefined();
  });

  it('does not merge catalog aliases when insight aliases are provided', () => {
    const fatCatalog: LeadFilterCatalog = {
      generatedAt: new Date().toISOString(),
      fields: [
        {
          key: 'property_type',
          source: 'extracted_data',
          type: 'string',
          label: 'Project / Property Type',
          ops: ['eq', 'contains'],
          // Extra keys that inflate list counts vs Lead Intelligence buckets
          aliases: [
            'project_type',
            'application',
            'colour_preference',
            'productType',
          ],
        },
      ],
    };

    const withInsightAliases: CanonicalFilterSpec = {
      filters: [
        {
          field: 'property_type',
          source: 'extracted_data',
          op: 'eq',
          value: 'Italian Marble Breccia',
          // Exact keys the widget coalesced for count=373
          aliases: ['project_type', 'projectType', 'application'],
        },
      ],
      logic: 'AND',
    };

    const withoutAliases: CanonicalFilterSpec = {
      filters: [
        {
          field: 'property_type',
          source: 'extracted_data',
          op: 'eq',
          value: 'Italian Marble Breccia',
        },
      ],
      logic: 'AND',
    };

    const insightSql = LeadFilterSqlBuilder.buildConditions(
      withInsightAliases,
      fatCatalog,
    );
    const catalogSql = LeadFilterSqlBuilder.buildConditions(
      withoutAliases,
      fatCatalog,
    );

    expect(insightSql).toBeDefined();
    expect(catalogSql).toBeDefined();

    const insightDump = inspect(insightSql, { depth: 20, maxArrayLength: 200 });
    const catalogDump = inspect(catalogSql, { depth: 20, maxArrayLength: 200 });

    // Insight path must not pick up colour_preference / productType from catalog
    expect(insightDump).not.toContain('colour_preference');
    expect(insightDump).not.toContain('productType');
    // Catalog-only path still uses enriched catalog aliases
    expect(catalogDump).toContain('colour_preference');
  });

  it('synthesizes extracted_data field when missing from catalog', () => {
    const spec: CanonicalFilterSpec = {
      filters: [
        {
          field: 'mysteryField',
          source: 'extracted_data',
          op: 'eq',
          value: 'x',
          aliases: ['mystery_alias'],
        },
      ],
      logic: 'AND',
    };

    const sql = LeadFilterSqlBuilder.buildConditions(spec, catalog);
    expect(sql).toBeDefined();
  });

  it('returns undefined for empty filters', () => {
    const spec: CanonicalFilterSpec = { filters: [], logic: 'AND' };
    expect(LeadFilterSqlBuilder.buildConditions(spec, catalog)).toBeUndefined();
  });

  it('builds is_null SQL for extracted fields (NA / missing)', () => {
    const spec: CanonicalFilterSpec = {
      filters: [
        {
          field: 'location',
          source: 'extracted_data',
          op: 'is_null',
          aliases: ['projectLocation'],
        },
      ],
      logic: 'AND',
    };

    const sql = LeadFilterSqlBuilder.buildConditions(spec, catalog);
    expect(sql).toBeDefined();
    const dump = inspect(sql, { depth: 20, maxArrayLength: 200 });
    expect(dump.toLowerCase()).toContain('is null');
  });

  it('builds phoneCountry eq SQL', () => {
    const withPhone: LeadFilterCatalog = {
      ...catalog,
      fields: [
        ...catalog.fields,
        {
          key: 'phoneCountry',
          source: 'leads',
          type: 'string',
          label: 'Phone Country',
          ops: ['eq', 'is_null'],
        },
      ],
    };
    const spec: CanonicalFilterSpec = {
      filters: [
        {
          field: 'phoneCountry',
          source: 'leads',
          op: 'eq',
          value: '91',
        },
      ],
      logic: 'AND',
    };
    expect(LeadFilterSqlBuilder.buildConditions(spec, withPhone)).toBeDefined();
  });

  it('ORs multiple eq filters on the same field', () => {
    const spec: CanonicalFilterSpec = {
      filters: [
        {
          field: 'lead_type',
          source: 'extracted_data',
          op: 'eq',
          value: 'International Buyer',
        },
        {
          field: 'lead_type',
          source: 'extracted_data',
          op: 'eq',
          value: 'Dukandar',
        },
      ],
      logic: 'AND',
    };
    const sql = LeadFilterSqlBuilder.buildConditions(spec, catalog);
    expect(sql).toBeDefined();
    const dump = inspect(sql, { depth: 20, maxArrayLength: 200 }).toLowerCase();
    expect(dump).toContain('international buyer');
    expect(dump).toContain('dukandar');
    expect(dump).toMatch(/\bor\b/);
  });
});

describe('parseFiltersParam', () => {
  it('parses valid filters JSON', () => {
    const json = JSON.stringify({
      filters: [
        {
          field: 'location',
          source: 'extracted_data',
          op: 'contains',
          value: 'Jaipur',
        },
      ],
      logic: 'AND',
    });
    const result = parseFiltersParam(json);
    expect(result?.filters).toHaveLength(1);
    expect(result?.logic).toBe('AND');
  });

  it('returns null for empty string', () => {
    expect(parseFiltersParam('')).toBeNull();
    expect(parseFiltersParam(undefined)).toBeNull();
  });

  it('omits matching fields from filters JSON', () => {
    const json = JSON.stringify({
      filters: [
        {
          field: 'lead_type',
          source: 'extracted_data',
          op: 'eq',
          value: 'International Buyer',
        },
        {
          field: 'intent',
          source: 'extracted_data',
          op: 'eq',
          value: 'GENERAL INQUIRY',
        },
      ],
      logic: 'AND',
    });
    const next = omitFieldsFromFiltersJson(json, ['leadType', 'lead_type']);
    const parsed = parseFiltersParam(next);
    expect(parsed?.filters).toHaveLength(1);
    expect(parsed?.filters[0].field).toBe('intent');
  });
});
