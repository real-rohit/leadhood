import {
  agentLeadFieldLines,
  agentLeadSummaryText,
} from './agent-lead-summary.util.js';
import { LeadFieldIndex, STARTER_LEAD_FIELDS } from './lead-fields.util.js';

describe('agentLeadSummaryText', () => {
  it('returns empty text when nothing is known', () => {
    expect(agentLeadSummaryText({})).toBe('');
  });

  it('uses Lead Fields labels across facts, extracted_data, customer_data and ai_memory', () => {
    const lines = agentLeadFieldLines({
      facts: { city: 'Jaipur' },
      extractedData: { requirementSqft: 1200, intent: 'buy', last_updated: 'x' },
      customerData: { state: 'Rajasthan' },
      record: { name: 'Ravi', phone: '919999999999', email: 'r@x.in' },
    });
    expect(lines).toEqual(
      expect.arrayContaining([
        '• City: Jaipur',
        '• Quantity (sqft): 1200',
        '• Email: r@x.in',
      ]),
    );
    // Name and phone are already in the notification header.
    expect(lines.some((l) => l.includes('Ravi'))).toBe(false);
    expect(lines.some((l) => l.includes('919999999999'))).toBe(false);
    // Bookkeeping keys never show up.
    expect(lines.some((l) => /intent|last updated/i.test(l))).toBe(false);
  });

  it('facts win over extracted_data for the same field', () => {
    const lines = agentLeadFieldLines({
      facts: { city: 'Udaipur' },
      extractedData: { location: 'Jaipur' },
    });
    expect(lines).toContain('• City: Udaipur');
    expect(lines.join('\n')).not.toContain('Jaipur');
  });

  it('puts ai_memory.summary first, then the collected fields', () => {
    const text = agentLeadSummaryText({
      facts: { city: 'Jaipur' },
      aiMemory: { summary: '  Wants white marble for a villa.  ' },
    });
    expect(text).toBe(
      '\n\n*AI Conversation Summary:*\nWants white marble for a villa.' +
        '\n\n*Collected Info:*\n• City: Jaipur',
    );
  });

  it('labels come from the org dictionary', () => {
    const index = new LeadFieldIndex(
      STARTER_LEAD_FIELDS.map((f) =>
        f.key === 'city' ? { ...f, label: 'Site city' } : f,
      ),
    );
    const text = agentLeadSummaryText({ facts: { location: 'Pune' }, index });
    expect(text).toContain('• Site city: Pune');
  });
});
