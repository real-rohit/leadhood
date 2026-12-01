import { buildLeadSummary } from './lead-summary.util.js';
import {
  LeadFieldIndex,
  STARTER_LEAD_FIELDS,
} from '../modules/leads/utils/lead-fields.util.js';

const row = (items: { label: string; value: string }[], label: string) =>
  items.find((i) => i.label === label)?.value;

describe('buildLeadSummary', () => {
  it('includes lead_states.facts and resolves aliases into one row per field', () => {
    const items = buildLeadSummary({
      facts: { city: 'Jaipur', material: 'Lasa White' },
      leadStateData: { customerCity: 'Delhi', requirementSqft: 1500 },
      customerData: { state: 'Rajasthan' },
      aiMemory: { summary: 'Wants white marble for a villa', location: 'Agra' } as any,
      phone: '9876543210',
      stageName: 'Qualified',
    });
    expect(items[0]).toEqual({ label: 'Stage', value: 'Qualified' });
    expect(row(items, 'Summary')).toBe('Wants white marble for a villa');
    expect(row(items, 'City')).toBe('Jaipur');
    expect(items.filter((i) => i.label === 'City')).toHaveLength(1);
    expect(row(items, 'Material')).toBe('Lasa White');
    expect(row(items, 'Quantity (sqft)')).toBe('1500');
    expect(row(items, 'State')).toBe('Rajasthan');
    expect(row(items, 'Phone')).toBe('9876543210');
    expect(items.filter((i) => i.label === 'Phone')).toHaveLength(1);
  });

  it('skips declined / not-relevant answers and confidence keys', () => {
    const items = buildLeadSummary({
      facts: { budget: '__DECLINED__', timeline: '__NOT_RELEVANT__' },
      leadStateData: { city_confidence: 0.9, city: 'Pune' },
    });
    expect(row(items, 'Budget')).toBeUndefined();
    expect(row(items, 'Timeline')).toBeUndefined();
    expect(items.map((i) => i.label)).toEqual(['City']);
  });

  it('uses the org labels from its Lead Fields dictionary', () => {
    const index = new LeadFieldIndex(
      STARTER_LEAD_FIELDS.map((f) =>
        f.key === 'city' ? { ...f, label: 'Site city' } : f,
      ),
    );
    const items = buildLeadSummary({ facts: { location: 'Surat' }, index });
    expect(row(items, 'Site city')).toBe('Surat');
  });

  it('keeps ai_memory notes and falls back to the lead name', () => {
    expect(
      buildLeadSummary({
        aiMemory: { next_action: 'Send Lasa rates', intent: 'buy' } as any,
      }),
    ).toEqual([
      { label: 'Intent', value: 'buy', fullWidth: false },
      { label: 'Next Action', value: 'Send Lasa rates', fullWidth: true },
    ]);
    expect(buildLeadSummary({ leadName: 'Ravi' })).toEqual([
      { label: 'Lead', value: 'Ravi' },
    ]);
  });
});
