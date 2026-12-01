import {
  buildImportOrchestrationFacts,
  buildImportStateRow,
} from './import-orchestration-facts.util.js';
import { buildImportExtractedData } from './import-extracted-facts.util.js';
import { resolveRequiredFields } from '../../ai/services/orchestration-v2/resolve-required-fields.util.js';

const fields = resolveRequiredFields(
  [{ key: 'requiredSqft', label: 'Area' }],
  [
    { key: 'requiredSqft', label: 'Area', type: 'number' },
    { key: 'budgetRange', label: 'Budget', type: 'string' },
    { key: 'ready', label: 'Ready', type: 'boolean' },
    {
      key: 'buyerKind',
      label: 'Buyer category',
      type: 'enum',
      enumValues: ['Retail', 'Wholesale'],
    },
    {
      key: 'preferredMaterials',
      label: 'Materials',
      type: 'array',
      enumValues: ['Marble', 'Granite'],
    },
  ],
);
describe('import into current orchestration facts', () => {
  it('uses configured field types and keeps original columns, including zero/false', () => {
    const facts = buildImportOrchestrationFacts(
      {
        name: 'Dealer',
        city: 'Jaipur',
        product: 'Marble',
        leadType: 'Dukandar',
      },
      {
        Area: '0',
        Budget: '₹5 lakh',
        Ready: 'false',
        Materials: '["Marble"]',
        GST: 'GST-123',
      },
      { buyerKind: 'Wholesale' },
      fields,
    );
    expect(facts).toMatchObject({
      contact_name: 'Dealer',
      city: 'Jaipur',
      location: 'Jaipur',
      material_type: 'Marble',
      requiredSqft: 0,
      budgetRange: '₹5 lakh',
      ready: false,
      buyerKind: 'Wholesale',
      preferredMaterials: ['Marble'],
      unmapped: { GST: 'GST-123', Area: '0' },
    });
    expect(facts).not.toHaveProperty('customerSegment');
    expect(facts).not.toHaveProperty('productTypeInterest');
    expect(facts.human_confirmed_facts).toContain('requiredSqft');
  });
  it('seeds facts and legacy extraction in the same state row, without importing the old taxonomy', () => {
    const input = { name: 'Dealer', leadType: 'Dukandar', product: 'Marble' };
    const legacy = buildImportExtractedData(input);
    const facts = buildImportOrchestrationFacts(
      input,
      undefined,
      undefined,
      [],
    );
    const row = buildImportStateRow('lead', legacy, facts);
    expect(row.extractedData.customerSegment).toBe('Marble Dealer / Reseller');
    expect(row.facts).not.toHaveProperty('customerSegment');
    expect(row.facts.material_type).toBe('Marble');
    expect(row.leadId).toBe('lead');
  });
  it('honors explicit configured facts instead of ambiguous/invalid source strings', () => {
    expect(
      buildImportOrchestrationFacts(
        {},
        { Area: 'many', requiredSqft: '100' },
        { requiredSqft: 120 },
        fields,
      ).requiredSqft,
    ).toBe(120);
    expect(() =>
      buildImportOrchestrationFacts(
        {},
        { Area: '200', requiredSqft: '100' },
        undefined,
        fields,
      ),
    ).toThrow('multiple matching columns');
  });
  it('rejects unconfigured keys and invalid values rather than silently losing them', () => {
    for (const facts of [
      { customerSegment: 'Home buyer' },
      { requiredSqft: '200' },
      { buyerKind: 'Unknown' },
      { ready: 'yes' },
      { preferredMaterials: ['Wood'] },
    ])
      expect(() =>
        buildImportOrchestrationFacts({}, undefined, facts, fields),
      ).toThrow();
    expect(() =>
      buildImportOrchestrationFacts(
        {},
        { Area: '200 sqft' },
        undefined,
        fields,
      ),
    ).toThrow('number');
  });
  it('does not promote arbitrary notes or absent fields to qualification facts', () => {
    const facts = buildImportOrchestrationFacts(
      {},
      { Notes: 'Call tomorrow', Blank: 'N/A' },
      undefined,
      fields,
    );
    expect(facts).not.toHaveProperty('budgetRange');
    expect(facts.unmapped).toEqual({ Notes: 'Call tomorrow' });
  });
});
