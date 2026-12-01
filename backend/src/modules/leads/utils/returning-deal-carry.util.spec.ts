import { buildDealCarryForward } from './returning-deal-carry.util.js';

describe('buildDealCarryForward', () => {
  const lost = {
    facts: { city: 'Jaipur', quantity_sqft: '3000', budget: '200/sqft', material: 'Italian marble' },
    extractedData: { timeline: 'next week' },
    customerData: { leadType: 'Home Buyer' },
    aiMemory: { summary: 'Wanted Italian marble for a villa, went with a cheaper local option.' },
    record: { name: 'Ravi', company: 'Ravi Builders' },
    dealSequence: 1,
    stageName: 'Lost',
    stageKind: 'lost',
    lastActiveAt: new Date('2026-08-02T10:00:00Z'),
    value: '0.00',
  };

  it('carries only the facts that do not change between deals', () => {
    const c = buildDealCarryForward(lost);
    expect(c.facts).toEqual({ city: 'Jaipur' });
    expect(c.leadType).toBe('Home Buyer');
    expect(c.company).toBe('Ravi Builders');
  });

  it('writes a previous-deal note for the AI, without per-deal facts', () => {
    const c = buildDealCarryForward(lost);
    expect(c.summary).toContain('previous deal #1 was lost (Lost), last active 2026-08-02');
    expect(c.summary).toContain('Last deal: Wanted Italian marble');
    expect(c.summary).toContain('City: Jaipur');
    expect(c.summary).toContain('Lead type: Home Buyer');
    expect(c.summary).not.toContain('3000');
    expect(c.summary).not.toContain('200/sqft');
    expect(c.previousDeal).toMatchObject({ dealSequence: 1, outcome: 'lost', value: null });
  });

  it('finds the city under an alias and reads lead type from old ai_memory', () => {
    const c = buildDealCarryForward({
      extractedData: { location: 'Kishangarh' },
      aiMemory: { lead_type: 'Contractor', summary: 'Returning customer — new deal opened.' },
      stageKind: 'won',
      dealSequence: 2,
    });
    expect(Object.values(c.facts)).toEqual(['Kishangarh']);
    expect(c.leadType).toBe('Contractor');
    expect(c.summary).toContain('previous deal #2 was won');
    expect(c.summary).not.toContain('Last deal:');
  });

  it('skips declined answers and empty profiles', () => {
    const c = buildDealCarryForward({ facts: { city: '__DECLINED__' }, stageKind: 'lost' });
    expect(c.facts).toEqual({});
    expect(c.leadType).toBeNull();
    expect(c.company).toBeNull();
  });
});
