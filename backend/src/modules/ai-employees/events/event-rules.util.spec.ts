import {
  currentActorChannel,
  runWithActorChannel,
} from '../../../shared/utils/actor-context.js';
import { DISPATCH_LIMITS } from '../contracts.js';
import {
  buildEventRow,
  deliveryOutcome,
  emitSkipReason,
  entityKeyOf,
  isStorm,
  istDayStart,
  matchesFilter,
  nextFireAt,
  normalizeFilter,
  sanitizePayload,
  simulateReplay,
  stageMoveSourceOf,
  STORM_FLOOR_PER_HOUR,
  type DispatchEvent,
  type DispatchSubscription,
} from './event-rules.util.js';
import {
  currentCause,
  jobCauseOf,
  runWithJobCause,
  withJobCause,
} from './job-cause.util.js';

const ORG = '00000000-0000-4000-8000-000000000001';
const EMP_A = '00000000-0000-4000-8000-0000000000aa';
const EMP_B = '00000000-0000-4000-8000-0000000000bb';
const T0 = new Date('2026-11-09T04:00:00.000Z'); // 09:30 IST

let n = 0;
const ev = (over: Partial<DispatchEvent> = {}): DispatchEvent => ({
  id: `e${++n}`,
  type: 'lead.stage_changed',
  entity: 'lead',
  entityId: 'L1',
  leadId: 'L1',
  payload: { toStageKind: 'won', toStageId: 'S9', source: 'person' },
  causedByEmployeeId: null,
  depth: 0,
  createdAt: T0,
  ...over,
});
const sub = (
  over: Partial<DispatchSubscription> = {},
): DispatchSubscription => ({
  id: 'sub1',
  employeeId: EMP_A,
  eventType: 'lead.stage_changed',
  filter: {},
  debounceSec: 90,
  maxWaitSec: 300,
  dailyCap: 30,
  ...over,
});
const at = (sec: number) => new Date(T0.getTime() + sec * 1000);

describe('emit rules', () => {
  it('writes only whitelisted types, never the "never" ones', () => {
    expect(
      emitSkipReason({ organizationId: ORG, type: 'lead.created' }),
    ).toBeNull();
    expect(
      emitSkipReason({ organizationId: ORG, type: 'capture.rows_saved' }),
    ).toBeNull();
    expect(
      emitSkipReason({
        organizationId: ORG,
        type: 'inbound_text.saved' as any,
      }),
    ).toBe('never');
    expect(
      emitSkipReason({
        organizationId: ORG,
        type: 'team.outbound_message' as any,
      }),
    ).toBe('never');
    expect(
      emitSkipReason({ organizationId: ORG, type: 'lead.deleted' as any }),
    ).toBe('not_whitelisted');
    expect(emitSkipReason({ organizationId: '', type: 'lead.created' })).toBe(
      'no_org',
    );
  });

  it('keeps ids and small scalars only (no customer text)', () => {
    const p = sanitizePayload({
      id: 'x',
      n: 3,
      ok: true,
      none: null,
      text: 'a'.repeat(500),
      obj: { a: 1 },
      ids: ['a', 'b', 'c'.repeat(300)],
    });
    expect(p).toEqual({ id: 'x', n: 3, ok: true, none: null, ids: ['a', 'b'] });
  });

  it('a person or schedule is depth 0; an employee step is one hop deeper than its run', () => {
    const base = {
      organizationId: ORG,
      type: 'lead.stage_changed' as const,
      entity: 'lead' as const,
      leadId: 'L1',
      payload: {},
    };
    expect(buildEventRow(base, null)).toMatchObject({
      depth: 0,
      causedByEmployeeId: null,
    });
    const ch = {
      via: 'mcp',
      client: null,
      employeeId: EMP_A,
      runId: 'R1',
      stepNo: 2,
      depth: 1,
    };
    expect(buildEventRow(base, ch)).toMatchObject({
      depth: 2,
      causedByEmployeeId: EMP_A,
      causedByRunId: 'R1',
      causedByKind: 'ai_employee',
    });
    // A depth-0 run (schedule) moving a stage makes a depth-1 event.
    expect(buildEventRow(base, { ...ch, depth: 0 }).depth).toBe(1);
    // Explicit cause / depth wins (system sweeps).
    expect(
      buildEventRow({ ...base, causedBy: { kind: 'system' }, depth: 0 }, ch),
    ).toMatchObject({
      depth: 0,
      causedByEmployeeId: null,
      causedByKind: 'system',
    });
  });

  it('maps leads.update write options to a stage-move source', () => {
    expect(stageMoveSourceOf(undefined)).toBe('person');
    expect(stageMoveSourceOf({ source: 'undo' })).toBe('undo');
    expect(
      stageMoveSourceOf({
        stageChangeMetadata: { source: 'auto_progression', ruleId: 'r' },
      }),
    ).toBe('progression_rule');
    expect(
      stageMoveSourceOf({ stageChangeMetadata: { proformaId: 'p' } }),
    ).toBe('proforma');
    expect(
      stageMoveSourceOf({ stageChangeMetadata: { source: 'ops_form' } }),
    ).toBe('form');
  });
});

describe('filters', () => {
  it('equality, one-of, leadId; empty matches all', () => {
    expect(matchesFilter({}, ev())).toBe(true);
    expect(matchesFilter({ toStageKind: 'won' }, ev())).toBe(true);
    expect(matchesFilter({ toStageKind: 'lost' }, ev())).toBe(false);
    expect(matchesFilter({ toStageKind: ['lost', 'won'] }, ev())).toBe(true);
    expect(matchesFilter({ leadId: 'L1', source: 'person' }, ev())).toBe(true);
    expect(matchesFilter({ leadId: 'L2' }, ev())).toBe(false);
  });

  it('rejects unknown keys and nested values with a readable message', () => {
    expect(
      normalizeFilter('lead.stage_changed', { toStageKind: 'won' }),
    ).toEqual({ toStageKind: 'won' });
    expect(() =>
      normalizeFilter('lead.stage_changed', { stage: 'won' }),
    ).toThrow(/not known for lead.stage_changed/);
    expect(() =>
      normalizeFilter('lead.created', { source: { $ne: 'x' } }),
    ).toThrow(/plain value/);
    expect(() => normalizeFilter('lead.created', [])).toThrow(/object/);
    expect(normalizeFilter('lead.created', null)).toEqual({});
  });
});

describe('loop guard', () => {
  it('an employee never wakes on events it caused', () => {
    expect(
      deliveryOutcome(ev({ causedByEmployeeId: EMP_A, depth: 1 }), sub()),
    ).toBe('self');
    expect(
      deliveryOutcome(
        ev({ causedByEmployeeId: EMP_A, depth: 1 }),
        sub({ employeeId: EMP_B }),
      ),
    ).toBe('deliver');
  });

  it(`drops at depth ${DISPATCH_LIMITS.dropDepth} and deeper`, () => {
    expect(
      deliveryOutcome(ev({ causedByEmployeeId: EMP_B, depth: 1 }), sub()),
    ).toBe('deliver');
    expect(
      deliveryOutcome(ev({ causedByEmployeeId: EMP_B, depth: 2 }), sub()),
    ).toBe('depth');
    expect(
      deliveryOutcome(ev({ causedByEmployeeId: EMP_B, depth: 5 }), sub()),
    ).toBe('depth');
  });

  it('filter and type mismatches are not deliveries', () => {
    expect(
      deliveryOutcome(ev(), sub({ filter: { toStageKind: 'lost' } })),
    ).toBe('no_match');
    expect(deliveryOutcome(ev({ type: 'lead.created' }), sub())).toBe(
      'no_match',
    );
  });
});

describe('debounce, caps, storm', () => {
  it('trailing debounce never waits past max wait', () => {
    expect(nextFireAt(T0, T0, 90, 300)).toEqual(at(90));
    expect(nextFireAt(at(200), T0, 90, 300)).toEqual(at(290));
    expect(nextFireAt(at(280), T0, 90, 300)).toEqual(at(300));
  });

  it('merges events per lead, else per entity', () => {
    expect(entityKeyOf(ev())).toBe('lead:L1');
    expect(
      entityKeyOf({
        id: 'e',
        leadId: null,
        entity: 'whatsapp_instance',
        entityId: 'W1',
      }),
    ).toBe('whatsapp_instance:W1');
    expect(
      entityKeyOf({ id: 'e9', leadId: null, entity: 'task', entityId: null }),
    ).toBe('task:e9');
  });

  it(`storm = 3× the 7-day hourly average, never below ${STORM_FLOOR_PER_HOUR} an hour`, () => {
    expect(isStorm(STORM_FLOOR_PER_HOUR - 1, 0)).toBe(false);
    expect(isStorm(STORM_FLOOR_PER_HOUR, 0)).toBe(true);
    // 167 h × 5/h average → 15 an hour is the line.
    expect(isStorm(14, 5 * 167)).toBe(false);
    expect(isStorm(15, 5 * 167)).toBe(true);
  });

  it('the India day starts at 18:30 UTC', () => {
    expect(istDayStart(new Date('2026-11-09T04:00:00Z')).toISOString()).toBe(
      '2026-11-08T18:30:00.000Z',
    );
    expect(istDayStart(new Date('2026-11-09T19:00:00Z')).toISOString()).toBe(
      '2026-11-09T18:30:00.000Z',
    );
  });
});

describe('7-day replay', () => {
  const window = {
    from: new Date(T0.getTime() - 7 * 86400_000),
    to: at(86400),
  };

  it('debounces bursts per lead and keeps separate leads apart', () => {
    const events = [
      ev({ createdAt: at(0) }),
      ev({ createdAt: at(30) }),
      ev({ createdAt: at(60) }),
      ev({ leadId: 'L2', entityId: 'L2', createdAt: at(10) }),
      ev({ createdAt: at(1000) }),
    ];
    const r = simulateReplay(sub(), events, window);
    expect(r).toMatchObject({
      eventsSeen: 5,
      matched: 5,
      merged: 2,
      wouldRun: 3,
      costUsd: 0,
    });
    expect(r.samples[0]).toMatchObject({ entityKey: 'lead:L2' });
    expect(r.samples[1]).toMatchObject({
      entityKey: 'lead:L1',
      fireAt: at(150).toISOString(),
    });
    expect(r.samples[1].eventIds).toHaveLength(3);
  });

  it('applies the filter, the loop guard and the depth drop', () => {
    const r = simulateReplay(
      sub({ filter: { toStageKind: 'won' } }),
      [
        ev({ payload: { toStageKind: 'lost' } }),
        ev({ causedByEmployeeId: EMP_A, depth: 1, leadId: 'L3' }),
        ev({ causedByEmployeeId: EMP_B, depth: 2, leadId: 'L4' }),
        ev({ leadId: 'L5' }),
      ],
      window,
    );
    expect(r).toMatchObject({
      skippedFilter: 1,
      skippedSelf: 1,
      droppedDepth: 1,
      matched: 1,
      wouldRun: 1,
    });
  });

  it('daily cap per subscription and hourly cap per employee', () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      ev({ leadId: `D${i}`, entityId: `D${i}`, createdAt: at(i * 600) }),
    );
    const daily = simulateReplay(sub({ dailyCap: 5 }), many, window);
    expect(daily.cappedDaily).toBeGreaterThan(0);
    expect(daily.perDay.reduce((s, d) => s + d.runs, 0)).toBe(daily.wouldRun);
    const burst = Array.from({ length: 30 }, (_, i) =>
      ev({ leadId: `H${i}`, entityId: `H${i}`, createdAt: at(i) }),
    );
    const hourly = simulateReplay(sub({ dailyCap: 100 }), burst, window);
    expect(hourly.wouldRun).toBe(DISPATCH_LIMITS.runsPerHourPerEmployee);
    expect(hourly.cappedHourly).toBe(
      30 - DISPATCH_LIMITS.runsPerHourPerEmployee,
    );
    expect(hourly.maxRunsInAnHour).toBe(DISPATCH_LIMITS.runsPerHourPerEmployee);
  });

  it('caps samples at 30 and says when there were no events', () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      ev({ leadId: `S${i}`, entityId: `S${i}`, createdAt: at(i * 4000) }),
    );
    expect(
      simulateReplay(sub({ dailyCap: 100 }), many, window).samples,
    ).toHaveLength(30);
    expect(simulateReplay(sub(), [], window).notes[0]).toMatch(/No events/);
  });
});

describe('job-data cause', () => {
  it('carries the step cause across a queue hop and restores it', () => {
    expect(withJobCause({ a: 1 })).toEqual({ a: 1 });
    const data = runWithActorChannel(
      {
        via: 'mcp',
        client: null,
        employeeId: EMP_A,
        runId: 'R1',
        stepNo: 3,
        depth: 1,
      },
      () => withJobCause({ a: 1 }),
    );
    expect(jobCauseOf(data)).toEqual({
      employeeId: EMP_A,
      runId: 'R1',
      stepNo: 3,
      depth: 1,
    });
    expect(runWithJobCause(data, () => currentCause())).toEqual({
      employeeId: EMP_A,
      runId: 'R1',
      stepNo: 3,
      depth: 1,
    });
    // The restored cause makes an emitted event one hop deeper, so the loop guard still applies.
    const row = runWithJobCause(data, () =>
      buildEventRow(
        {
          organizationId: ORG,
          type: 'lead.created',
          entity: 'lead',
          payload: {},
        },
        currentActorChannel(),
      ),
    );
    expect(row).toMatchObject({ causedByEmployeeId: EMP_A, depth: 2 });
    expect(runWithJobCause({ a: 1 }, () => currentCause())).toBeNull();
  });
});
