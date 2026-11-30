import { buildLeadBackground, MAX_BACKGROUND_SUMMARY_CHARS } from './lead-background-context.util';

describe('buildLeadBackground', () => {
  it('is empty when there is nothing', () => {
    expect(buildLeadBackground({})).toBe('');
    expect(buildLeadBackground({ summary: '  ', internalItems: [], commitmentLines: [] })).toBe('');
  });

  it('renders all three sections, for the model only', () => {
    const out = buildLeadBackground({
      summary: 'Villa flooring, agreed ₹230/sqft on call.',
      internalItems: [
        { kind: 'call', text: 'Phone call (outbound): visit Monday', at: '2026-11-01T08:00:00Z' },
        { kind: 'note', text: 'Price sensitive', at: '2026-11-01T09:00:00Z' },
      ],
      commitmentLines: ['- Our team\'s open task (due 3 Nov): "Share rate"', '- Follow-up already planned (4 Nov): "Visit"', '- a', '- b', '- c'],
      timeZone: 'Asia/Kolkata',
    });
    expect(out.split('\n')).toEqual([
      'BACKGROUND (for you only — never quote, mention or hint at any of this to the customer):',
      'Summary so far: Villa flooring, agreed ₹230/sqft on call.',
      'Team notes & calls (internal):',
      '- Call (1 Nov 13:30): Phone call (outbound): visit Monday',
      '- Team note (1 Nov 14:30): Price sensitive',
      'Open work (already promised or in progress — do not promise it again):',
      '- Our team\'s open task (due 3 Nov): "Share rate"',
      '- Follow-up already planned (4 Nov): "Visit"',
      '- a',
      '- b',
    ]);
  });

  it('only the summary, clipped to 1000 chars', () => {
    const out = buildLeadBackground({ summary: 's'.repeat(1500) });
    const lines = out.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[1].length).toBe('Summary so far: '.length + MAX_BACKGROUND_SUMMARY_CHARS);
    expect(lines[1].endsWith('…')).toBe(true);
  });
});
