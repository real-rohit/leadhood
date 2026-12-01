import { median, scoreVendor, type VendorScoreInput } from './vendor-scorecard.util.js';

const base: VendorScoreInput = {
  vendorLeadId: 'v1',
  replyMinutes: [],
  rfqsSent: 0,
  rateChecks: [],
  qcResults: [],
  thickness: [],
  breakage: [],
  complaints: 0,
  deals: 0,
};

describe('scoreVendor', () => {
  it('gives A to a fast, accurate, clean vendor', () => {
    const s = scoreVendor({
      ...base,
      replyMinutes: [10, 20, 25],
      rfqsSent: 3,
      rateChecks: [{ quoted: 140, final: 140 }],
      qcResults: [true, true],
      thickness: [{ specMm: 18, measuredMm: 18.2 }],
      breakage: [{ broken: 0, qty: 2000 }],
      deals: 2,
    });
    expect(s.grade).toBe('A');
    expect(s.score).toBe(100);
    expect(s.medianReplyMinutes).toBe(20);
    expect(s.replyRatePct).toBe(100);
  });

  it('gives D to a slow vendor that fails QC and breaks stock', () => {
    const s = scoreVendor({
      ...base,
      replyMinutes: [2000],
      rfqsSent: 5,
      rateChecks: [{ quoted: 100, final: 115 }],
      qcResults: [false, false],
      thickness: [{ specMm: 18, measuredMm: 15 }],
      breakage: [{ broken: 100, qty: 1000 }],
      complaints: 2,
      deals: 2,
    });
    expect(s.grade).toBe('D');
    expect(s.breakagePct).toBe(10);
    expect(s.thicknessVarianceMm).toBe(3);
  });

  it('gives no grade with reply data only', () => {
    expect(scoreVendor({ ...base, replyMinutes: [5], rfqsSent: 1 }).grade).toBeNull();
  });

  it('grades in between', () => {
    const s = scoreVendor({ ...base, qcResults: [true, false], rateChecks: [{ quoted: 100, final: 100 }], deals: 2 });
    // qc 50 (w25) + accuracy 100 (w20) + complaints 100 (w10) → 4250 / 55 = 77.3
    expect(s.score).toBe(77);
    expect(s.grade).toBe('B');
  });
});

describe('median', () => {
  it('works for odd, even and empty lists', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});
