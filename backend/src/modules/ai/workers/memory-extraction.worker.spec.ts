import { MemoryExtractionWorker } from './memory-extraction.worker';

/**
 * The worker must run the job name the producers enqueue. Until 2 Nov 2026 the resolver and the
 * context listener enqueued 'extract' while the worker only ran 'extract-memory', so the summary
 * never refreshed from chat. Both names run now (old queued jobs included).
 */
describe('MemoryExtractionWorker.process (job dispatch)', () => {
  const make = () => {
    const ruleAutoHeal = { autoHealRules: jest.fn() };
    const worker = new MemoryExtractionWorker(
      {} as any,
      {} as any,
      {} as any,
      ruleAutoHeal as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
    );
    const run = jest.fn().mockResolvedValue(undefined);
    (worker as any).processMemoryExtraction = run;
    return { worker, run, ruleAutoHeal };
  };

  it("runs 'extract-memory' and the legacy 'extract' name", async () => {
    const { worker, run } = make();
    await worker.process({ name: 'extract-memory', data: { conversationId: 'c', organizationId: 'o' } } as any);
    await worker.process({ name: 'extract', data: { conversationId: 'c', organizationId: 'o' } } as any);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('the rule auto-heal cron does not run an extraction', async () => {
    const { worker, run, ruleAutoHeal } = make();
    await worker.process({ name: 'rule-auto-heal-cron', data: {} } as any);
    expect(run).not.toHaveBeenCalled();
    expect(ruleAutoHeal.autoHealRules).toHaveBeenCalled();
  });
});
