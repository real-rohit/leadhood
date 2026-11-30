import { canTransition, resumeTarget, isTerminal } from './trade-state.util.js';

describe('trade-state.util', () => {
  it('allows the happy path', () => {
    const path = ['NEW', 'MATCHING', 'SOURCING', 'QUOTES_IN', 'OFFERED', 'NEGOTIATING', 'AGREED', 'VENDOR_RECONFIRMED', 'PI_SENT', 'ADVANCE_PAID', 'PO_SENT', 'QC_PENDING', 'QC_APPROVED', 'DISPATCHED', 'DELIVERED', 'CLOSED'] as const;
    for (let i = 1; i < path.length; i++) expect(canTransition(path[i - 1], path[i]).ok).toBe(true);
  });

  it('refuses skipping a step', () => {
    expect(canTransition('AGREED', 'PI_SENT').ok).toBe(false);
    expect(canTransition('PI_SENT', 'PO_SENT').ok).toBe(false);
  });

  it('never moves a closed deal', () => {
    expect(canTransition('CLOSED', 'LOST').ok).toBe(false);
    expect(isTerminal('IN_STOCK')).toBe(true);
  });

  it('needs a person to lose a paid deal', () => {
    expect(canTransition('ADVANCE_PAID', 'LOST').ok).toBe(false);
    expect(canTransition('ADVANCE_PAID', 'LOST', { byHuman: true }).ok).toBe(true);
    expect(canTransition('OFFERED', 'LOST').ok).toBe(true);
  });

  it('pauses from any open stage and resumes to the stored stage', () => {
    expect(canTransition('NEGOTIATING', 'ESCALATED').ok).toBe(true);
    expect(canTransition('ESCALATED', 'NEGOTIATING', { resumeStage: 'NEGOTIATING' }).ok).toBe(true);
    expect(canTransition('ESCALATED', 'PI_SENT', { resumeStage: 'NEGOTIATING' }).ok).toBe(false);
    expect(canTransition('ESCALATED', 'AGREED', { resumeStage: 'NEGOTIATING', byHuman: true }).ok).toBe(true);
    expect(resumeTarget('ON_HOLD', 'OFFERED')).toBe('OFFERED');
  });
});
