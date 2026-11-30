import {
  cosineSimilarity,
  normalizeChecklist,
  qcFollowUpStep,
  qcMatchPct,
  qcProtocolText,
  transportRfqText,
  withinClaimWindow,
} from './fulfilment.util.js';

describe('QC protocol', () => {
  it('asks for every protocol photo', () => {
    const t = qcProtocolText({ title: 'Alaska White · 18 mm', lotNo: 'L-77', thicknessMm: 18 });
    expect(t).toContain('lot L-77');
    expect(t).toMatch(/Number every slab/);
    expect(t).toMatch(/tape on the edge showing the thickness \(18 mm\)/);
    expect(t).toMatch(/daylight/);
    expect(t).toMatch(/full lot/);
    expect(t).toMatch(/white sheet or card/);
  });

  it('normalises the checklist', () => {
    expect(normalizeChecklist({ daylight: true, other: true })).toEqual({
      numberedSlabs: false,
      tapeOnEdge: false,
      daylight: true,
      fullLot: false,
      referenceCard: false,
    });
  });
});

describe('photo match', () => {
  it('cosine similarity', () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBe(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
    expect(cosineSimilarity([1], [1, 2])).toBe(0);
  });

  it('averages the best match per QC photo', () => {
    expect(qcMatchPct([[1, 0], [0, 1]], [[1, 0]])).toBe(50);
    expect(qcMatchPct([[1, 1]], [[1, 1], [0, 1]])).toBe(100);
    expect(qcMatchPct([], [[1, 0]])).toBeNull();
    expect(qcMatchPct([[1, 0]], [])).toBeNull();
  });
});

describe('transport and claims', () => {
  it('transport RFQ text names route, not parties', () => {
    expect(transportRfqText({ title: 'Alaska White', qty: 2000, unit: 'sqft', fromCity: 'Kishangarh', toCity: 'Pune' })).toBe(
      'Need a truck for 2000 sqft of Alaska White from Kishangarh to Pune. Material is ready for loading. Please share your rate, vehicle type and loading date.',
    );
  });

  it('48 h claim window', () => {
    const now = new Date('2026-11-18T12:00:00Z');
    expect(withinClaimWindow('2026-11-17T12:00:00Z', now)).toBe(true);
    expect(withinClaimWindow('2026-11-16T11:00:00Z', now)).toBe(false);
    expect(withinClaimWindow(null, now)).toBe(true);
  });

  it('QC follow-up: reminder after 24 h, then a task', () => {
    const now = new Date('2026-11-18T12:00:00Z');
    expect(qcFollowUpStep('2026-11-18T00:00:00Z', {}, now)).toBe('none');
    expect(qcFollowUpStep('2026-11-17T11:00:00Z', {}, now)).toBe('remind');
    expect(qcFollowUpStep('2026-11-16T11:00:00Z', { reminderAt: '2026-11-17T11:00:00Z' }, now)).toBe('task');
    expect(qcFollowUpStep('2026-11-16T11:00:00Z', { reminderAt: '2026-11-17T11:00:00Z', taskAt: 'x' }, now)).toBe('none');
  });
});
