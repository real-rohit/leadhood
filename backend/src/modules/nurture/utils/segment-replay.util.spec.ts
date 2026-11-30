import { pickReplayLeads, replayCaseOutcome, summarizeReplay } from './segment-replay.util.js';

const row = (id: string, over: Partial<Parameters<typeof pickReplayLeads>[0][number]> = {}) => ({
  leadId: id,
  leadName: id,
  humanSlug: 'builder',
  humanSetAt: null,
  hasCorrection: false,
  ...over,
});

describe('pickReplayLeads', () => {
  it('puts leads with a logged correction first, then newest staff decisions, and caps', () => {
    const out = pickReplayLeads(
      [
        row('old', { humanSetAt: '2026-01-01T00:00:00Z' }),
        row('new', { humanSetAt: '2026-10-01T00:00:00Z' }),
        row('corr-old', { humanSetAt: '2025-01-01T00:00:00Z', hasCorrection: true }),
        row('untracked'),
        row('corr-new', { humanSetAt: '2026-05-01T00:00:00Z', hasCorrection: true }),
      ],
      4,
    );
    expect(out.map((r) => r.leadId)).toEqual(['corr-new', 'corr-old', 'new', 'old']);
  });

  it('never exceeds 30 and tolerates a bad max', () => {
    const many = Array.from({ length: 40 }, (_, i) => row(`l${i}`));
    expect(pickReplayLeads(many, 100)).toHaveLength(30);
    expect(pickReplayLeads(many, 0)).toHaveLength(1);
  });
});

describe('replayCaseOutcome + summarizeReplay', () => {
  const base = { leadId: 'l', leadName: null, humanSlug: 'builder', evidence: null, evidenceFound: true };
  it('correct at/above auto-apply, provisional below, wrong on another slug, none on null', () => {
    expect(replayCaseOutcome({ ...base, predictedSlug: 'builder', confidence: 0.9 }, 0.85).outcome).toBe('correct');
    expect(replayCaseOutcome({ ...base, predictedSlug: 'builder', confidence: 0.7 }, 0.85).outcome).toBe('provisional');
    const wrong = replayCaseOutcome({ ...base, predictedSlug: 'vendor', confidence: 0.95 }, 0.85);
    expect(wrong.outcome).toBe('wrong');
    expect(wrong.wouldAutoApply).toBe(true);
    const wrongLow = replayCaseOutcome({ ...base, predictedSlug: 'vendor', confidence: 0.5 }, 0.85);
    expect(wrongLow.wouldAutoApply).toBe(false);
    const none = replayCaseOutcome({ ...base, predictedSlug: null, confidence: 0.99 }, 0.85);
    expect(none.outcome).toBe('none');
    expect(none.wouldAutoApply).toBe(false);
    expect(replayCaseOutcome({ ...base, predictedSlug: 'builder', confidence: Number.NaN }, 0.85).confidence).toBe(0);
  });

  it('summarizes counts incl. would-auto-apply-wrong and errors', () => {
    const cases = [
      replayCaseOutcome({ ...base, predictedSlug: 'builder', confidence: 0.9 }, 0.85),
      replayCaseOutcome({ ...base, predictedSlug: 'builder', confidence: 0.6 }, 0.85),
      replayCaseOutcome({ ...base, predictedSlug: 'vendor', confidence: 0.9 }, 0.85),
      replayCaseOutcome({ ...base, predictedSlug: 'vendor', confidence: 0.6 }, 0.85),
      replayCaseOutcome({ ...base, predictedSlug: null, confidence: 0, error: 'boom' }, 0.85),
    ];
    expect(summarizeReplay(cases)).toEqual({ total: 5, correct: 1, provisional: 1, wrong: 2, none: 1, wouldAutoApplyWrong: 1, errors: 1 });
  });
});
