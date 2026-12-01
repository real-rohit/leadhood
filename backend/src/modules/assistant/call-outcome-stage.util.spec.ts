import { stageForCallOutcome, stageRole, type OutcomeStage } from './call-outcome-stage.util.js';

// Stone eXpert's real pipeline (prod, 2026-11-23).
const S = (name: string, slug: string, kind: string, order: number): OutcomeStage => ({ id: slug, name, slug, kind, order });
const STAGES: OutcomeStage[] = [
  S('New Lead', 'new', 'open', 0),
  S('Contacted', 'contacted', 'open', 1),
  S('Requirement Collected', 'requirement_collected', 'open', 2),
  S('Interested / Follow-up', 'interested_follow_up', 'open', 4),
  S('Negotiation', 'negotiation', 'open', 11),
  S('Won – Customer', 'won', 'won', 13),
  S('Future / Nurture Later', 'future', 'future', 14),
  S('Not Connected', 'not_connected', 'open', 15),
  S('Not Interested', 'not_interested', 'lost', 16),
  S('Lost', 'lost', 'lost', 17),
];
const move = (outcome: Parameters<typeof stageForCallOutcome>[0], current: string | null, stages = STAGES) =>
  stageForCallOutcome(outcome, stages, current)?.name ?? null;

describe('stageRole', () => {
  it('reads roles from slug or name, never "not interested" as interested', () => {
    expect(stageRole({ name: 'Not Interested', slug: 'not_interested' })).toBe('not_interested');
    expect(stageRole({ name: 'Interested / Follow-up', slug: null })).toBe('interested');
    expect(stageRole({ name: 'No Answer', slug: null })).toBe('not_connected');
    expect(stageRole({ name: 'Negotiation', slug: 'negotiation' })).toBeNull();
  });
});

describe('stageForCallOutcome', () => {
  it('no answer / busy move a new lead to Not Connected (the reported case)', () => {
    expect(move('no_answer', 'new')).toBe('Not Connected');
    expect(move('busy', null)).toBe('Not Connected');
  });
  it('a missed call never drags a worked lead back', () => {
    expect(move('no_answer', 'negotiation')).toBeNull();
    expect(move('no_answer', 'interested_follow_up')).toBeNull();
    expect(move('no_answer', 'not_connected')).toBeNull();
  });
  it('not interested moves from any stage but Won', () => {
    expect(move('not_interested', 'negotiation')).toBe('Not Interested');
    expect(move('not_interested', 'new')).toBe('Not Interested');
    expect(move('not_interested', 'won')).toBeNull();
  });
  it('interested moves forward, or back from Not Connected / lost', () => {
    expect(move('interested', 'new')).toBe('Interested / Follow-up');
    expect(move('interested', 'not_connected')).toBe('Interested / Follow-up');
    expect(move('interested', 'not_interested')).toBe('Interested / Follow-up');
    expect(move('interested', 'negotiation')).toBeNull();
  });
  it('talked / call back mark a new or not-connected lead Contacted', () => {
    expect(move('talked', 'new')).toBe('Contacted');
    expect(move('call_back', 'not_connected')).toBe('Contacted');
    expect(move('talked', 'requirement_collected')).toBeNull();
  });
  it('an org without matching stages keeps the lead where it is', () => {
    const plain = [S('New', 'new', 'open', 0), S('Won', 'won', 'won', 1)];
    expect(move('no_answer', 'new', plain)).toBeNull();
    expect(move('wrong_number', 'new')).toBeNull();
  });
});
