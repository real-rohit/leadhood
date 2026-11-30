import 'reflect-metadata';
import { LeadImportProcessor } from './lead-import.processor.js';
import { UnrecoverableError } from 'bullmq';

function setup(total = 100001, dryRun = true) {
  const rows = (index: number) =>
    Array.from({ length: Math.min(1000, total - index * 1000) }, (_, i) => ({
      phone: String(9000000000 + index * 1000 + i),
    }));
  const imports = { chunk: jest.fn(async (_id, index) => rows(index)) };
  const leads = {
    importLeads: jest.fn(async (_org, _user, dto, _scope, context) => {
      const n = dto.rows.length;
      const counts = {
        total: n,
        ready: n,
        invalid: 0,
        duplicate: 0,
        duplicateInFile: 0,
        willCreate: n,
        created: dryRun ? 0 : n,
        unassigned: n,
        assigned: 0,
        assignmentMode: 'unassigned',
        autoAssignedByAgent: [],
        segmentId: null,
        segmentLabel: 'Dealer',
        segmentsCreated: 0,
      };
      if (!dryRun) await context.onProgress(n, n);
      return {
        dryRun,
        summary: counts,
        preview: dto.rows
          .slice(0, 200)
          .map((r: { phone: string }, i: number) => ({
            ...r,
            index: context.indexOffset + i,
            status: 'ready',
          })),
      };
    }),
  };
  const limit = jest.fn().mockResolvedValue([{ role: 'owner' }]);
  const database = {
    db: {
      select: () => ({
        from: () => ({ innerJoin: () => ({ where: () => ({ limit }) }) }),
      }),
    },
  };
  const job = {
    data: {
      sessionId: 'session',
      organizationId: 'org',
      userId: 'user',
      options: {},
      totalRows: total,
      dryRun,
      chunks: Math.ceil(total / 1000),
    },
    updateProgress: jest.fn(),
  };
  const processor = new LeadImportProcessor(
    imports as any,
    leads as any,
    database as any,
  );
  return { processor, imports, leads, job, limit };
}

describe('lead import worker', () => {
  it('verifies more than one lakh rows with bounded payloads and a bounded preview', async () => {
    const { processor, leads, job } = setup();
    const result = await processor.process(job as any);
    expect(leads.importLeads).toHaveBeenCalledTimes(101);
    expect(
      leads.importLeads.mock.calls.every((args) => args[2].rows.length <= 1000),
    ).toBe(true);
    expect(result.summary).toMatchObject({
      total: 100001,
      ready: 100001,
      willCreate: 100001,
      created: 0,
    });
    expect(result.preview).toHaveLength(200);
    expect(result.previewTruncated).toBe(true);
    expect(job.updateProgress).toHaveBeenLastCalledWith({
      phase: 'checking',
      total: 100001,
      processed: 100001,
      created: 0,
    });
    expect(leads.importLeads.mock.calls[100][4].assignmentOffset).toBe(100000);
  });

  it('reports committed progress before finishing a chunk', async () => {
    const { processor, job } = setup(2500, false);
    const result = await processor.process(job as any);
    expect(result.summary.created).toBe(2500);
    expect(job.updateProgress.mock.calls).toContainEqual([
      { phase: 'importing', total: 2500, processed: 1000, created: 1000 },
    ]);
    expect(job.updateProgress).toHaveBeenLastCalledWith({
      phase: 'importing',
      total: 2500,
      processed: 2500,
      created: 2500,
    });
  });

  it('stops before a chunk if the queued user loses organization access', async () => {
    const { processor, job, leads, limit } = setup(2000, false);
    limit.mockResolvedValueOnce([{ role: 'owner' }]).mockResolvedValueOnce([]);
    await expect(processor.process(job as any)).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    expect(leads.importLeads).toHaveBeenCalledTimes(1);
    expect(job.updateProgress).toHaveBeenLastCalledWith({
      phase: 'importing',
      total: 2000,
      processed: 1000,
      created: 1000,
    });
  });

  it('does not automatically replay partly committed writes after a failure', async () => {
    const { processor, job, leads } = setup(2000, false);
    leads.importLeads.mockRejectedValueOnce(new Error('database failed'));
    await expect(processor.process(job as any)).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    expect(leads.importLeads).toHaveBeenCalledTimes(1);
  });
});
