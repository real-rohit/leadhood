import {
  runsStageSideEffects,
  shouldRerunStageRouting,
  stageChangeActivity,
  undoOpenState,
  UNDO_ACTIVITY_TYPE,
} from './stage-undo.util';

describe('stageChangeActivity', () => {
  it('writes a plain stage_change row for a real move', () => {
    const row = stageChangeActivity({
      fromStageId: 'new',
      toStageId: 'qualified',
      toStageName: 'Qualified',
      metadata: { via: 'pipeline' },
    });
    expect(row).toEqual({
      type: 'stage_change',
      description: 'Stage updated to Qualified',
      metadata: { fromStageId: 'new', toStageId: 'qualified', via: 'pipeline' },
    });
  });

  it('writes an undo row that the funnel never reads as a stage_change', () => {
    const row = stageChangeActivity({
      source: 'undo',
      fromStageId: 'qualified',
      toStageId: 'new',
      toStageName: 'New',
      metadata: { undoOfActivityId: 'act-1' },
    });
    expect(row.type).toBe(UNDO_ACTIVITY_TYPE);
    expect(row.description).toBe('Stage change undone — back to New');
    expect(row.metadata).toEqual({
      fromStageId: 'qualified',
      toStageId: 'new',
      undo: 'stage',
      undoOfActivityId: 'act-1',
    });
  });

  it('keeps a caller description and falls back to the stage id without a name', () => {
    expect(
      stageChangeActivity({
        fromStageId: null,
        toStageId: 's1',
        description: 'Moved by rule',
      }).description,
    ).toBe('Moved by rule');
    expect(
      stageChangeActivity({ fromStageId: null, toStageId: 's1' }).description,
    ).toBe('Stage updated to s1');
  });
});

describe('shouldRerunStageRouting', () => {
  const base = {
    stageId: 'visit',
    previousStageId: 'new',
    stageClosed: false,
    stageFuture: false,
  };

  it('re-checks routing for a real move to another open stage', () => {
    expect(shouldRerunStageRouting(base)).toBe(true);
  });

  it('never re-checks on an undo revert', () => {
    expect(shouldRerunStageRouting({ ...base, source: 'undo' })).toBe(false);
  });

  it('skips a hand-picked owner, same stage, closed and future stages', () => {
    expect(shouldRerunStageRouting({ ...base, assignedUserId: 'u1' })).toBe(
      false,
    );
    expect(shouldRerunStageRouting({ ...base, assignedUserId: null })).toBe(
      false,
    );
    expect(shouldRerunStageRouting({ ...base, stageId: 'new' })).toBe(false);
    expect(shouldRerunStageRouting({ ...base, stageId: undefined })).toBe(
      false,
    );
    expect(shouldRerunStageRouting({ ...base, stageClosed: true })).toBe(false);
    expect(shouldRerunStageRouting({ ...base, stageFuture: true })).toBe(false);
  });
});

describe('runsStageSideEffects / undoOpenState', () => {
  it('runs won/lost hooks only for real moves', () => {
    expect(runsStageSideEffects(undefined)).toBe(true);
    expect(runsStageSideEffects('undo')).toBe(false);
  });

  it('reopens the lead when the undo lands on an open stage and closes it on won/lost/future', () => {
    expect(undoOpenState('undo', 'open')).toBe(true);
    expect(undoOpenState('undo', 'won')).toBe(false);
    expect(undoOpenState('undo', 'lost')).toBe(false);
    expect(undoOpenState('undo', 'future')).toBe(false);
  });

  it('leaves is_open alone for plain writes or an unknown stage', () => {
    expect(undoOpenState(undefined, 'open')).toBeNull();
    expect(undoOpenState('undo', null)).toBeNull();
  });
});
