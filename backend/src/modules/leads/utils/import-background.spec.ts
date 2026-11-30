import 'reflect-metadata';
import { LeadsService } from '../leads.service.js';
import {
  leadStages,
  leads,
  nurtureSegments,
  users,
} from '../../../core/database/schema/index.js';

function setup() {
  const service = Object.create(LeadsService.prototype) as LeadsService;
  const query = (result: unknown[]) => {
    const chain: any = {
      then: (resolve: any) => Promise.resolve(result).then(resolve),
    };
    for (const key of ['where', 'orderBy', 'limit', 'leftJoin', 'groupBy'])
      chain[key] = () => chain;
    return chain;
  };
  (service as any).databaseService = {
    db: {
      select: () => ({
        from: (table: unknown) =>
          query(
            table === leadStages
              ? [{ id: 'stage' }]
              : table === users
                ? [
                    { id: 'a', name: 'A' },
                    { id: 'b', name: 'B' },
                    { id: 'c', name: 'C' },
                  ]
                : [],
          ),
      }),
    },
  };
  service.getImportOrchestrationOptions = jest
    .fn()
    .mockResolvedValue({ fieldsBySegment: [], stageFields: [] });
  const background = {
    indexOffset: 0,
    seenInFile: new Map<string, number>(),
    assignmentOffset: 0,
    previewAssignedCounts: {},
    newSegmentLabels: new Set<string>(),
    onProgress: jest.fn(),
  };
  return { service, background };
}

describe('bounded background import chunks', () => {
  it('preserves explicit international calling codes across chunks', async () => {
    const { service, background } = setup();
    const first = await service.importLeads('org', 'user', { dryRun: true, phonesIncludeCountryCode: true, rows: [{ phone: '+91 9512345678' }] }, undefined, background);
    background.indexOffset = 1;
    const next = await service.importLeads('org', 'user', { dryRun: true, phonesIncludeCountryCode: true, rows: [{ phone: '+95 12345678' }] }, undefined, background);
    expect(first.preview[0].phone).toBe('919512345678');
    expect(next.preview[0].phone).toBe('9512345678');
    expect(next.summary).toMatchObject({ willCreate: 1, duplicateInFile: 0 });
  });

  it('detects normalized duplicate phones across chunks and preserves file row numbers', async () => {
    const { service, background } = setup();
    const first = await service.importLeads(
      'org',
      'user',
      { dryRun: true, rows: [{ phone: '9876543210', name: 'First' }] },
      undefined,
      background,
    );
    expect(first.summary.willCreate).toBe(1);
    background.indexOffset = 1000;
    const next = await service.importLeads(
      'org',
      'user',
      {
        dryRun: true,
        rows: [
          { phone: '+91 9876543210', name: 'Duplicate' },
          { phone: '9876543211' },
          { phone: '' },
        ],
      },
      undefined,
      background,
    );
    expect(next.summary).toMatchObject({
      duplicateInFile: 1,
      willCreate: 1,
      invalid: 1,
      total: 3,
    });
    expect(next.preview[0]).toMatchObject({
      index: 1000,
      status: 'duplicate_in_file',
      reason: 'Duplicate of row 1',
    });
    expect(next.preview[1].index).toBe(1001);
  });

  it('continues round-robin assignment across a chunk boundary', async () => {
    const { service, background } = setup();
    background.assignmentOffset = 1000;
    const result = await service.importLeads(
      'org',
      'user',
      {
        dryRun: true,
        assignmentMode: 'auto',
        assigneeUserIds: ['a', 'b', 'c'],
        rows: [{ phone: '9876543210' }, { phone: '9876543211' }],
      },
      { userId: 'user', role: 'owner' },
      background,
    );
    expect(result.preview.map((r) => r.willAssignTo?.id)).toEqual(['b', 'c']);
  });

  it('tracks every new lead type, including rows outside the truncated preview', async () => {
    const { service, background } = setup();
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      phone: String(9000000000 + i),
      segment: i < 250 ? 'Dealer' : 'Architect',
    }));
    const result = await service.importLeads(
      'org',
      'user',
      { dryRun: true, rows },
      undefined,
      background,
    );
    expect(result.preview).toHaveLength(200);
    expect(background.newSegmentLabels).toEqual(
      new Set(['Dealer', 'Architect']),
    );
    expect(result.summary.willCreate).toBe(1000);
  });

  it('carries simulated least-open assignment load across verification chunks', async () => {
    const { service, background } = setup();
    const options = {
      dryRun: true,
      assignmentMode: 'auto' as const,
      assignStrategy: 'least_open' as const,
      assigneeUserIds: ['a', 'b', 'c'],
    };
    const first = await service.importLeads(
      'org',
      'user',
      { ...options, rows: [{ phone: '9876543210' }] },
      { userId: 'user', role: 'owner' },
      background,
    );
    background.indexOffset = 1;
    background.assignmentOffset = 1;
    const next = await service.importLeads(
      'org',
      'user',
      { ...options, rows: [{ phone: '9876543211' }] },
      { userId: 'user', role: 'owner' },
      background,
    );
    expect(first.preview[0].willAssignTo?.id).toBe('a');
    expect(next.preview[0].willAssignTo?.id).toBe('b');
  });
});
