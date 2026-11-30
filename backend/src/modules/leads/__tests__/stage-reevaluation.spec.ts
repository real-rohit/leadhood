import {
  decideStageReevaluation,
  PENDING_MOVE_TTL_MS,
} from '../stage-progression.service';

const stage = (
  id: string,
  order: number,
  extra: Record<string, unknown> = {},
) => ({
  id,
  slug: id,
  order,
  kind: 'open',
  name: id,
  exitCriteria: [] as Array<{ key: string; label: string }>,
  handoffToHuman: false,
  autoAdvanceToStageId: null as string | null,
  ...extra,
});

const now = Date.parse('2026-09-27T12:00:00Z');
const contacted = stage('contacted', 1, {
  exitCriteria: [{ key: 'customerCity', label: 'City' }],
  autoAdvanceToStageId: 'requirement_collected',
});
const stages = [
  stage('new', 0),
  contacted,
  stage('requirement_collected', 2),
  stage('ready_to_visit_factory', 6),
];
const pending = (over: Record<string, unknown> = {}) => ({
  toStageSlug: 'ready_to_visit_factory',
  fromStageSlug: 'contacted',
  trigger: 'keyword_any',
  ruleId: 'rule-1',
  missing: ['City'],
  at: new Date(now - 60_000).toISOString(),
  ...over,
});

describe('decideStageReevaluation (§10bb)', () => {
  it('retries a remembered blocked rule move out of the current stage', () => {
    const d = decideStageReevaluation({
      current: contacted,
      stages,
      pending: pending(),
      facts: {},
      now,
    });
    expect(d.action).toBe('retry');
    expect(d.action === 'retry' && d.target.slug).toBe(
      'ready_to_visit_factory',
    );
  });

  it('drops a remembered move once the lead left that stage, it expired, or it is not forward', () => {
    for (const p of [
      pending({ fromStageSlug: 'new' }),
      pending({ at: new Date(now - PENDING_MOVE_TTL_MS - 1).toISOString() }),
      pending({ toStageSlug: 'new' }),
      pending({ toStageSlug: 'deleted_stage' }),
    ]) {
      const d = decideStageReevaluation({
        current: contacted,
        stages,
        pending: p,
        facts: {},
        now,
      });
      expect(d.clearPending).toBe(true);
      expect(d.action).toBe('none');
    }
  });

  it('auto-advances when every exit criterion is met (any alias via profile facts), not before', () => {
    expect(
      decideStageReevaluation({
        current: contacted,
        stages,
        pending: null,
        facts: {},
        now,
      }).action,
    ).toBe('none');
    const d = decideStageReevaluation({
      current: contacted,
      stages,
      pending: null,
      facts: { customerCity: 'Jaipur' },
      now,
    });
    expect(d.action).toBe('advance');
    expect(d.action === 'advance' && d.target.slug).toBe(
      'requirement_collected',
    );
  });

  it('a stale remembered move is cleared and auto-advance still applies in the same pass', () => {
    const d = decideStageReevaluation({
      current: contacted,
      stages,
      pending: pending({ fromStageSlug: 'new' }),
      facts: { customerCity: 'Jaipur' },
      now,
    });
    expect(d).toMatchObject({ action: 'advance', clearPending: true });
  });

  it('never auto-advances a stage without exit criteria or without a target', () => {
    const noCriteria = stage('x', 1, {
      autoAdvanceToStageId: 'requirement_collected',
    });
    expect(
      decideStageReevaluation({
        current: noCriteria,
        stages,
        pending: null,
        facts: {},
        now,
      }).action,
    ).toBe('none');
    const noTarget = stage('y', 1, {
      exitCriteria: [{ key: 'a', label: 'A' }],
    });
    expect(
      decideStageReevaluation({
        current: noTarget,
        stages,
        pending: null,
        facts: { a: 1 },
        now,
      }).action,
    ).toBe('none');
  });
});
