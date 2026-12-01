import { LeadInsightCanonicalizerService } from './lead-insight-canonicalizer.service.js';
import { FilterFieldDefinition } from './lead-filter.types.js';

describe('LeadInsightCanonicalizerService.splitProductProjectGroups', () => {
  const service = Object.create(
    LeadInsightCanonicalizerService.prototype,
  ) as LeadInsightCanonicalizerService;

  it('splits productType clusters that incorrectly include property_type', () => {
    const fields: FilterFieldDefinition[] = [
      {
        key: 'productType',
        source: 'extracted_data',
        type: 'string',
        label: 'Product Type',
        ops: ['contains', 'eq'],
        aliases: ['property_type', 'product_type', 'productInterest'],
      },
    ];

    const result = service.splitProductProjectGroups(fields);

    const product = result.find((f) => f.key === 'productType');
    const project = result.find((f) => f.key === 'property_type');

    expect(product).toBeDefined();
    expect(product!.aliases).toEqual(
      expect.arrayContaining(['product_type', 'productInterest']),
    );
    expect(product!.aliases).not.toContain('property_type');

    expect(project).toBeDefined();
    expect(project!.label).toBe('Project Type');
    expect(project!.aliases).toEqual([]);
  });

  it('leaves pure product clusters unchanged', () => {
    const fields: FilterFieldDefinition[] = [
      {
        key: 'productType',
        source: 'extracted_data',
        type: 'string',
        label: 'Product Type',
        ops: ['contains'],
        aliases: ['product_type', 'productTypeInterest'],
      },
    ];

    const result = service.splitProductProjectGroups(fields);
    expect(result).toHaveLength(1);
    expect(result[0].key).toBe('productType');
    expect(result[0].aliases).toEqual(['product_type', 'productTypeInterest']);
  });
});

describe('LeadInsightCanonicalizerService.sanitizeClusterAliases', () => {
  const service = Object.create(
    LeadInsightCanonicalizerService.prototype,
  ) as LeadInsightCanonicalizerService;

  it('removes colour_preference from colorPreference (stores materials)', () => {
    const fields: FilterFieldDefinition[] = [
      {
        key: 'colorPreference',
        source: 'extracted_data',
        type: 'enum',
        label: 'Color Preference',
        ops: ['eq'],
        aliases: ['flooringColorPreference', 'colour_preference'],
      },
    ];

    const result = service.sanitizeClusterAliases(fields);
    expect(result[0].aliases).toEqual(['flooringColorPreference']);
    expect(result[0].aliases).not.toContain('colour_preference');
  });
});
