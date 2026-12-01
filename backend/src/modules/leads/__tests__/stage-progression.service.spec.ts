import { StageProgressionService } from '../stage-progression.service.js';
import {
  leads,
  leadStages,
  leadActivities,
  stageProgressionRules,
  leadStates,
} from '../../../core/database/schema/leads.js';

describe('StageProgressionService.isMemoryQualified', () => {
  it('returns true for budget with confidence', () => {
    expect(
      StageProgressionService.isMemoryQualified(
        { budget: '50000', budget_confidence: 0.9 },
        {},
        0.75,
      ),
    ).toBe(true);
  });

  it('returns true for location with confidence', () => {
    expect(
      StageProgressionService.isMemoryQualified(
        { location: 'Jaipur', location_confidence: 0.8 },
        {},
      ),
    ).toBe(true);
  });

  it('returns true for a Warm buying-signal score (>= 30)', () => {
    expect(
      StageProgressionService.isMemoryQualified({ buying_signals: 30 }, {}),
    ).toBe(true);
  });

  it('returns false for a Cold buying-signal score', () => {
    expect(
      StageProgressionService.isMemoryQualified({ buying_signals: 20 }, {}),
    ).toBe(false);
  });

  it('returns false when empty', () => {
    expect(StageProgressionService.isMemoryQualified({}, {})).toBe(false);
  });

  it('returns false when budget confidence too low', () => {
    expect(
      StageProgressionService.isMemoryQualified(
        { budget: '50000', budget_confidence: 0.2 },
        {},
        0.75,
      ),
    ).toBe(false);
  });
});

describe('StageProgressionService forward-only / missing slug behavior', () => {
  it('skips closed leads for mid-funnel signals', async () => {
    const update = jest.fn();
    const db: any = {
      select: jest.fn().mockReturnThis(),
      from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      limit: jest
        .fn()
        .mockResolvedValueOnce([
          { id: 'lead-1', stageId: 's1', isOpen: false },
        ]),
    };
    const moduleRef = {
      get: jest.fn().mockReturnValue({ update }),
    };
    const service = new StageProgressionService(
      { db } as any,
      moduleRef as any,
      {} as any,
    );
    await expect(
      service.evaluate('org', 'lead-1', { trigger: 'first_customer_reply' }),
    ).resolves.toBe('skipped');
    expect(update).not.toHaveBeenCalled();
  });

  it('skips when no lead found', async () => {
    const update = jest.fn();
    const db: any = {
      select: jest.fn().mockReturnThis(),
      from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValueOnce([]),
    };
    const moduleRef = {
      get: jest.fn().mockReturnValue({ update }),
    };
    const service = new StageProgressionService(
      { db } as any,
      moduleRef as any,
      {} as any,
    );
    await expect(
      service.evaluate('org', 'missing', { trigger: 'artifact_sent' }),
    ).resolves.toBe('skipped');
    expect(update).not.toHaveBeenCalled();
  });
});

/**
 * Builds a `db` mock replicating drizzle's chainable-and-thenable query builder, dispatching by
 * WHICH table `.from()` was called with (each table's results are consumed in call order, so e.g. the
 * two separate `leadStages` queries — current stage, then target stage — resolve independently, and
 * the two separate `leads` queries — initial read, then must_read_before_write's fresh re-check —
 * resolve independently too).
 */
function buildDb(resultsByTable: Map<any, any[][]>) {
  const callIndex = new Map<any, number>();
  const select = jest.fn(() => {
    let currentTable: any = null;
    const chain: any = {
      from: jest.fn((table: any) => {
        currentTable = table;
        return chain;
      }),
      where: jest.fn(() => chain),
      orderBy: jest.fn(() => chain),
      limit: jest.fn(() => chain),
      then: (resolve: any, reject: any) => {
        const queue = resultsByTable.get(currentTable) || [];
        const idx = callIndex.get(currentTable) || 0;
        callIndex.set(currentTable, idx + 1);
        return Promise.resolve(queue[idx] ?? []).then(resolve, reject);
      },
    };
    return chain;
  });
  return { select };
}

describe('StageProgressionService qualified-handoff trigger', () => {
  it('fires onLeadQualifiedForHandoff when the lead moves into a handoff-flagged stage', async () => {
    const leadsUpdate = jest.fn().mockResolvedValue(undefined);
    const onLeadQualifiedForHandoff = jest.fn().mockResolvedValue(undefined);

    const db = buildDb(
      new Map<any, any[][]>([
        [
          leads,
          [
            [
              {
                id: 'lead-1',
                stageId: 'stage-open',
                isOpen: true,
                name: 'Kal Wala Lead',
                conversationId: 'conv-1',
                assignedUserId: 'user-1',
                updatedAt: new Date('2026-09-23T10:00:00Z'),
              },
            ],
            // 2nd call: must_read_before_write's fresh re-check, immediately before the write —
            // same updatedAt, so the gate allows.
            [{ updatedAt: new Date('2026-09-23T10:00:00Z') }],
          ],
        ],
        [
          leadStages,
          [
            // 1st call: current stage (no exit criteria set, so the gate is skipped)
            [
              {
                id: 'stage-open',
                slug: 'open',
                order: 1,
                kind: 'open',
                name: 'Open',
                exitCriteria: [],
              },
            ],
            // 2nd call: target stage — flagged for handoff
            [
              {
                id: 'stage-qualified',
                slug: 'qualified',
                order: 2,
                kind: 'open',
                name: 'Qualified',
                handoffToHuman: true,
              },
            ],
          ],
        ],
        [leadActivities, [[]]],
        [
          stageProgressionRules,
          [
            [
              {
                id: 'rule-1',
                trigger: 'memory_qualified',
                toStageSlug: 'qualified',
                fromStageSlug: null,
                minConfidence: '0.75',
                priority: 0,
                forwardOnly: true,
                config: {},
              },
            ],
          ],
        ],
      ]),
    );

    const moduleRef = { get: jest.fn().mockReturnValue({ update: leadsUpdate }) };
    const escalationTasks = {
      onLeadQualifiedForHandoff,
    };

    const service = new StageProgressionService(
      { db } as any,
      moduleRef as any,
      escalationTasks as any,
    );

    const result = await service.evaluate('org-1', 'lead-1', {
      trigger: 'memory_qualified',
      confidence: 0.9,
    });

    expect(result).toBe('moved');
    expect(leadsUpdate).toHaveBeenCalled();
    expect(onLeadQualifiedForHandoff).toHaveBeenCalledWith({
      organizationId: 'org-1',
      leadId: 'lead-1',
      conversationId: 'conv-1',
      assignedUserId: 'user-1',
      leadName: 'Kal Wala Lead',
      stageName: 'Qualified',
    });
  });

  it('does NOT fire onLeadQualifiedForHandoff when the target stage has no handoff flag', async () => {
    const leadsUpdate = jest.fn().mockResolvedValue(undefined);
    const onLeadQualifiedForHandoff = jest.fn().mockResolvedValue(undefined);

    const db = buildDb(
      new Map<any, any[][]>([
        [
          leads,
          [
            [
              {
                id: 'lead-1',
                stageId: 'stage-open',
                isOpen: true,
                name: 'Regular Lead',
                conversationId: 'conv-1',
                assignedUserId: 'user-1',
                updatedAt: new Date('2026-09-23T10:00:00Z'),
              },
            ],
            [{ updatedAt: new Date('2026-09-23T10:00:00Z') }],
          ],
        ],
        [
          leadStages,
          [
            [
              {
                id: 'stage-open',
                slug: 'open',
                order: 1,
                kind: 'open',
                name: 'Open',
                exitCriteria: [],
              },
            ],
            [
              {
                id: 'stage-next',
                slug: 'next',
                order: 2,
                kind: 'open',
                name: 'Next',
                handoffToHuman: false,
              },
            ],
          ],
        ],
        [leadActivities, [[]]],
        [
          stageProgressionRules,
          [
            [
              {
                id: 'rule-1',
                trigger: 'memory_qualified',
                toStageSlug: 'next',
                fromStageSlug: null,
                minConfidence: '0.75',
                priority: 0,
                forwardOnly: true,
                config: {},
              },
            ],
          ],
        ],
      ]),
    );

    const moduleRef = { get: jest.fn().mockReturnValue({ update: leadsUpdate }) };
    const escalationTasks = { onLeadQualifiedForHandoff };

    const service = new StageProgressionService(
      { db } as any,
      moduleRef as any,
      escalationTasks as any,
    );

    const result = await service.evaluate('org-1', 'lead-1', {
      trigger: 'memory_qualified',
      confidence: 0.9,
    });

    expect(result).toBe('moved');
    expect(onLeadQualifiedForHandoff).not.toHaveBeenCalled();
  });
});

describe('StageProgressionService must_read_before_write gate', () => {
  it('blocks the stage move when the lead changed between the initial read and the write', async () => {
    const leadsUpdate = jest.fn().mockResolvedValue(undefined);

    const db = buildDb(
      new Map<any, any[][]>([
        [
          leads,
          [
            [
              {
                id: 'lead-1',
                stageId: 'stage-open',
                isOpen: true,
                name: 'Kal Wala Lead',
                conversationId: 'conv-1',
                assignedUserId: 'user-1',
                updatedAt: new Date('2026-09-23T10:00:00Z'),
              },
            ],
            // Fresh re-check finds a LATER updatedAt — something wrote to this lead mid-turn.
            [{ updatedAt: new Date('2026-09-23T10:00:05Z') }],
          ],
        ],
        [
          leadStages,
          [
            [
              {
                id: 'stage-open',
                slug: 'open',
                order: 1,
                kind: 'open',
                name: 'Open',
                exitCriteria: [],
              },
            ],
            [
              {
                id: 'stage-qualified',
                slug: 'qualified',
                order: 2,
                kind: 'open',
                name: 'Qualified',
                handoffToHuman: false,
              },
            ],
          ],
        ],
        [leadActivities, [[]]],
        [
          stageProgressionRules,
          [
            [
              {
                id: 'rule-1',
                trigger: 'memory_qualified',
                toStageSlug: 'qualified',
                fromStageSlug: null,
                minConfidence: '0.75',
                priority: 0,
                forwardOnly: true,
                config: {},
              },
            ],
          ],
        ],
      ]),
    );

    (db as any).insert = jest.fn().mockReturnValue({
      values: jest.fn().mockResolvedValue(undefined),
    });

    const moduleRef = { get: jest.fn().mockReturnValue({ update: leadsUpdate }) };
    const service = new StageProgressionService(
      { db } as any,
      moduleRef as any,
      {} as any,
    );

    const result = await service.evaluate('org-1', 'lead-1', {
      trigger: 'memory_qualified',
      confidence: 0.9,
    });

    expect(result).toBe('blocked');
    expect(leadsUpdate).not.toHaveBeenCalled();
  });
});

describe('Stone keyword matching', () => {
  it('matches factory visit Hindi/English phrases', () => {
    const keywords = [
      'factory visit',
      'factory aana',
      'site visit',
      'factory pe aana',
    ];
    const text = 'Hum factory aana chahte hain next week'.toLowerCase();
    expect(keywords.some((k) => text.includes(k.toLowerCase()))).toBe(true);
  });
});
