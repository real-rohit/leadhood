import {
  decideSegmentSwitch,
  humanLabelToSegmentSlug,
  isHumanLocked,
  isRejected,
  pushRejected,
  resolveSegmentPrecedence,
} from './segment-decision.util.js';

const NOW = new Date('2026-11-02T10:00:00Z');
const SEGMENTS = [
  { slug: 'home_buyer', label: 'Home Buyer', mode: 'sell', labelAliases: ['Homeowner'] },
  { slug: 'dealer', label: 'Dealer', mode: 'sell', labelAliases: null },
  { slug: 'suplier', label: 'Vendor / Supplier', mode: 'collect', labelAliases: ['Type: Vendor'] },
];

describe('segment-decision.util', () => {
  it('isHumanLocked only for human', () => {
    expect(isHumanLocked('human')).toBe(true);
    expect(isHumanLocked('ai')).toBe(false);
    expect(isHumanLocked(null)).toBe(false);
  });

  describe('humanLabelToSegmentSlug', () => {
    it('matches an alias first, then label / slug, then a vendor label', () => {
      expect(humanLabelToSegmentSlug(['homeowner'], SEGMENTS)).toEqual({ slug: 'home_buyer', signal: 'homeowner' });
      expect(humanLabelToSegmentSlug(['Dealer '], SEGMENTS)).toEqual({ slug: 'dealer', signal: 'Dealer' });
      expect(humanLabelToSegmentSlug(['dealer'], SEGMENTS)?.slug).toBe('dealer');
      expect(humanLabelToSegmentSlug(['Supplier'], SEGMENTS)).toEqual({ slug: 'suplier', signal: 'Supplier' });
      expect(humanLabelToSegmentSlug(['Type: Vendor'], SEGMENTS)).toEqual({ slug: 'suplier', signal: 'Type: Vendor' });
    });

    it('returns null for unrelated labels / no segments', () => {
      expect(humanLabelToSegmentSlug(['Hot', 'Follow-up'], SEGMENTS)).toBeNull();
      expect(humanLabelToSegmentSlug(['Dealer'], [])).toBeNull();
      expect(humanLabelToSegmentSlug(null, SEGMENTS)).toBeNull();
    });
  });

  describe('resolveSegmentPrecedence', () => {
    it.each([
      [{ humanLabelSlug: 'dealer', segmentSource: 'human', currentSlug: 'home_buyer', aiSlug: 'suplier' }, 'human_label', 'dealer', true],
      [{ humanLabelSlug: 'dealer', segmentSource: null, currentSlug: null, aiSlug: 'dealer' }, 'human_label', 'dealer', false],
      [{ humanLabelSlug: null, segmentSource: 'human', currentSlug: 'home_buyer', aiSlug: 'dealer' }, 'human_segment', 'home_buyer', false],
      [{ humanLabelSlug: null, segmentSource: 'ai', currentSlug: 'home_buyer', aiSlug: 'dealer' }, 'ai', 'dealer', false],
      [{ humanLabelSlug: null, segmentSource: null, currentSlug: 'home_buyer', aiSlug: null }, 'none', 'home_buyer', false],
    ])('%j', (input, winner, slug, conflict) => {
      expect(resolveSegmentPrecedence(input as any)).toEqual({ winner, slug, conflict });
    });
  });

  describe('decideSegmentSwitch', () => {
    const base = {
      currentSlug: 'home_buyer',
      currentConfidence: 0.8,
      currentSource: 'ai',
      currentProvisional: false,
      nextSlug: 'dealer',
      nextConfidence: 0.85,
      candidate: null,
      margin: 0.15,
      now: NOW,
    };

    it('never switches a staff-set type', () => {
      const d = decideSegmentSwitch({ ...base, currentSource: 'human', nextConfidence: 0.99 });
      expect(d.switch).toBe(false);
      expect(d.candidate).toBeNull();
    });

    it('sets a first type and keeps the same type', () => {
      expect(decideSegmentSwitch({ ...base, currentSlug: null }).switch).toBe(true);
      const same = decideSegmentSwitch({ ...base, nextSlug: 'home_buyer', candidate: { slug: 'dealer', at: NOW.toISOString(), runs: 1 } });
      expect(same.switch).toBe(false);
      expect(same.candidate).toBeNull();
    });

    it('margin not met → candidate only; met → switch', () => {
      const first = decideSegmentSwitch(base);
      expect(first.switch).toBe(false);
      expect(first.candidate).toEqual({ slug: 'dealer', confidence: 0.85, at: NOW.toISOString(), runs: 1 });
      expect(decideSegmentSwitch({ ...base, nextConfidence: 0.95 }).switch).toBe(true);
    });

    it('a second agreeing run within the TTL switches; an expired candidate does not', () => {
      const recent = { slug: 'dealer', confidence: 0.85, at: new Date(NOW.getTime() - 3_600_000).toISOString(), runs: 1 };
      expect(decideSegmentSwitch({ ...base, candidate: recent }).switch).toBe(true);
      const old = { ...recent, at: new Date(NOW.getTime() - 80 * 3_600_000).toISOString() };
      const d = decideSegmentSwitch({ ...base, candidate: old });
      expect(d.switch).toBe(false);
      expect(d.candidate?.runs).toBe(2);
    });

    it('a provisional type is replaced at +0.05', () => {
      expect(decideSegmentSwitch({ ...base, currentProvisional: true, currentConfidence: 0.7, nextConfidence: 0.75 }).switch).toBe(true);
      expect(decideSegmentSwitch({ ...base, currentProvisional: true, currentConfidence: 0.7, nextConfidence: 0.72 }).switch).toBe(false);
    });

    it('a type with no recorded source and no confidence (pre-tracking) is "unknown": no 0-margin switch, two agreeing runs only', () => {
      const unknown = { ...base, currentSource: null, currentConfidence: 0, nextConfidence: 0.95 };
      const first = decideSegmentSwitch(unknown);
      expect(first.switch).toBe(false);
      expect(first.candidate).toMatchObject({ slug: 'dealer', runs: 1 });
      const second = decideSegmentSwitch({ ...unknown, candidate: first.candidate });
      expect(second.switch).toBe(true);
      // A NULL source with a stored confidence is an ordinary AI type.
      expect(decideSegmentSwitch({ ...base, currentSource: null, currentConfidence: 0.7, nextConfidence: 0.95 }).switch).toBe(true);
    });

    it('no new slug keeps the existing candidate', () => {
      const cand = { slug: 'dealer', confidence: 0.85, at: NOW.toISOString(), runs: 1 };
      expect(decideSegmentSwitch({ ...base, nextSlug: null, candidate: cand }).candidate).toEqual(cand);
    });
  });

  it('rejected window is 30 days, newest first, ≤5, deduped', () => {
    const r1 = pushRejected([], 'dealer', NOW);
    expect(isRejected(r1, 'dealer', NOW)).toBe(true);
    expect(isRejected(r1, 'dealer', new Date(NOW.getTime() + 31 * 86_400_000))).toBe(false);
    expect(isRejected(r1, 'home_buyer', NOW)).toBe(false);
    let r = r1;
    for (const s of ['a', 'b', 'c', 'd', 'e']) r = pushRejected(r, s, NOW);
    expect(r).toHaveLength(5);
    expect(r[0].slug).toBe('e');
    expect(pushRejected(r, 'e', NOW).filter((x) => x.slug === 'e')).toHaveLength(1);
  });
});
