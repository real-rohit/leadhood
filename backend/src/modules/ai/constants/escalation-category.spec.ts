import {
  classifyPauseReason,
  ESCALATION_CATEGORY_LABELS,
} from './escalation-category';

describe('classifyPauseReason (new-engine reasons, §10ay)', () => {
  it('recognises Validate blocks, high-value deals and qualified handoffs instead of "stall"', () => {
    expect(
      classifyPauseReason(
        'Reply blocked by Validate: Quoted price(s) ₹650 not found',
      ),
    ).toBe('validate_flagged');
    expect(classifyPauseReason('High-value deal detected — ₹6,00,000')).toBe(
      'high_value',
    );
    expect(
      classifyPauseReason('Lead qualified — reached "Requirement Collected"'),
    ).toBe('qualified');
  });

  it('keeps existing classifications', () => {
    expect(classifyPauseReason('AI provider unavailable')).toBe('api_failure');
    expect(classifyPauseReason('anything else')).toBe('stall');
  });

  it('has a label for every category', () => {
    for (const c of [
      'validate_flagged',
      'qualified',
      'high_value',
      'stall',
    ] as const) {
      expect(ESCALATION_CATEGORY_LABELS[c]).toBeTruthy();
    }
  });
});
