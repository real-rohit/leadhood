import { distanceScore, freshnessScore, gradeAtLeast, gradeFromHistory, nameScore, rankVendors, type VendorCandidate } from './vendor-rank.util.js';

const now = new Date('2026-11-18T10:00:00Z');
const ctx = { material: 'Alaska White granite', city: 'Jaipur', state: 'Rajasthan', now, maxPerVendorPerDay: 5 };

describe('vendor ranking', () => {
  it('grades from history; a new vendor is B', () => {
    expect(gradeFromHistory(null).grade).toBe('B');
    expect(gradeFromHistory({ rfqsSent: 10, rfqsReplied: 10, dealsWon: 4, dealsDelivered: 4, complaintsVendorFault: 0 }).grade).toBe('A');
    expect(gradeFromHistory({ rfqsSent: 10, rfqsReplied: 1, dealsWon: 2, dealsDelivered: 0, complaintsVendorFault: 2 }).grade).toBe('D');
    expect(gradeAtLeast('A', 'B')).toBe(true);
    expect(gradeAtLeast('C', 'B')).toBe(false);
    expect(gradeAtLeast(null, 'B')).toBe(false);
  });

  it('scores names, freshness and distance', () => {
    expect(nameScore('Alaska White granite', ['Alaska White 18mm slab', 'Black galaxy'])).toBeCloseTo(0.6667, 3);
    expect(nameScore('Alaska White', [])).toBe(0);
    expect(freshnessScore(now, now)).toBe(1);
    expect(freshnessScore(new Date('2026-08-20T10:00:00Z'), now)).toBe(0);
    expect(freshnessScore(null, now)).toBe(0.3);
    expect(distanceScore({ city: 'jaipur' }, ctx)).toBe(1);
    expect(distanceScore({ city: 'Kishangarh', state: 'Rajasthan' }, ctx)).toBe(0.6);
    expect(distanceScore({ city: 'Hosur', state: 'Tamil Nadu' }, ctx)).toBe(0.3);
    expect(distanceScore({}, ctx)).toBe(0.5);
  });

  it('ranks the photo-matched, fresh, near vendor first and drops opted-out / capped / removed ones', () => {
    const c: VendorCandidate[] = [
      { vendorLeadId: 'far', photoScore: 0.5, offeringNames: ['Alaska White'], city: 'Hosur', lastSeenAt: '2026-10-01' },
      { vendorLeadId: 'best', photoScore: 0.9, offeringNames: ['Alaska White granite'], city: 'Jaipur', lastSeenAt: now },
      { vendorLeadId: 'stop', photoScore: 1, optedOut: true },
      { vendorLeadId: 'capped', photoScore: 1, rfqsToday: 5 },
      { vendorLeadId: 'gone', photoScore: 1, removed: true },
      { vendorLeadId: 'best', photoScore: 0.1 },
    ];
    const r = rankVendors(c, ctx);
    expect(r.map((v) => v.vendorLeadId)).toEqual(['best', 'far']);
    expect(r[0].reasons).toMatchObject({ photo: 0.9, name: 1, freshness: 1, distance: 1 });
    expect(r[0].score).toBeGreaterThan(r[1].score);
  });
});
