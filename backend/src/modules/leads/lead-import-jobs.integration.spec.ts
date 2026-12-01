import 'reflect-metadata';
import Redis from 'ioredis';
import { Queue, Worker } from 'bullmq';
import { randomUUID } from 'node:crypto';
import {
  LeadImportJobsService,
  LEAD_IMPORT_QUEUE,
} from './lead-import-jobs.service.js';
import { LeadImportProcessor } from './lead-import.processor.js';
import { LeadsService } from './leads.service.js';
import {
  leadStages,
  organizationMemberships,
} from '../../core/database/schema/index.js';

const integration = process.env.LEAD_IMPORT_TEST_REDIS_URL
  ? describe
  : describe.skip;
integration('Redis-backed large import lifecycle', () => {
  let redis: Redis;
  let queue: Queue;
  let worker: Worker;
  let service: LeadImportJobsService;
  let processor: LeadImportProcessor;
  const ids: string[] = [];

  beforeAll(async () => {
    const url = process.env.LEAD_IMPORT_TEST_REDIS_URL!;
    redis = new Redis(url, { maxRetriesPerRequest: null });
    const prefix = `test-lead-import-${randomUUID()}`;
    queue = new Queue(LEAD_IMPORT_QUEUE, { prefix, connection: { url } });
    service = new LeadImportJobsService(queue, {
      getClient: () => redis,
    } as any);
    const query = (values: unknown[]) => {
      const chain: any = {
        then: (resolve: any) => Promise.resolve(values).then(resolve),
      };
      for (const name of [
        'where',
        'limit',
        'orderBy',
        'leftJoin',
        'innerJoin',
        'groupBy',
      ])
        chain[name] = () => chain;
      return chain;
    };
    const database = {
      db: {
        select: () => ({
          from: (table: unknown) =>
            query(
              table === leadStages
                ? [{ id: 'stage' }]
                : table === organizationMemberships
                  ? [{ role: 'owner' }]
                  : [],
            ),
        }),
      },
    };
    const leads = Object.create(LeadsService.prototype) as LeadsService;
    (leads as any).databaseService = database;
    leads.getImportOrchestrationOptions = jest
      .fn()
      .mockResolvedValue({ fieldsBySegment: [], stageFields: [] });
    processor = new LeadImportProcessor(service, leads, database as any);
    worker = new Worker(LEAD_IMPORT_QUEUE, (job) => processor.process(job), {
      prefix,
      connection: { url },
      concurrency: 1,
    });
  });

  afterAll(async () => {
    await worker?.close();
    for (const id of ids) await redis.del(service.key(id));
    await queue?.obliterate({ force: true });
    await queue?.close();
    await redis?.quit();
  });

  it('uploads and verifies 1,00,001 rows, with duplicates spanning chunks', async () => {
    const upload = await service.create('org', 'user', { totalRows: 100001 });
    ids.push(upload.id);
    for (let index = 0; index < 101; index++) {
      const rows = Array.from(
        { length: Math.min(1000, 100001 - index * 1000) },
        (_, i) => ({ phone: String(9000000000 + index * 1000 + i) }),
      );
      if (index === 100) rows[0].phone = '+91 9000000000';
      await service.upload(upload.id, index, 'org', 'user', { rows });
    }
    await service.start(upload.id, 'org', 'user', true);
    const deadline = Date.now() + 45000;
    let status = await service.status(upload.id, 'org', 'user', true);
    while (
      !['completed', 'failed'].includes(status.state) &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      status = await service.status(upload.id, 'org', 'user', true);
    }
    expect(status.state).toBe('completed');
    expect(status.result.summary).toMatchObject({
      total: 100001,
      willCreate: 100000,
      duplicateInFile: 1,
      created: 0,
    });
    expect(status.result.preview).toHaveLength(200);
    expect(status.progress).toMatchObject({ processed: 100001, total: 100001 });
    // A refreshed browser can read the same durable result without original rows.
    expect(
      (await service.status(upload.id, 'org', 'user', true)).result.summary
        .total,
    ).toBe(100001);
  }, 60000);

  it('enforces ownership and rejects incomplete or conflicting uploads', async () => {
    const upload = await service.create('org', 'user', { totalRows: 2 });
    ids.push(upload.id);
    await expect(
      service.upload(upload.id, 0, 'other-org', 'user', {
        rows: [{ phone: '9876543210' }],
      }),
    ).rejects.toThrow('Import not found');
    await expect(
      service.status(upload.id, 'org', 'other-user', true),
    ).rejects.toThrow('Import not found');
    await expect(
      service.upload(upload.id, 1, 'org', 'user', {
        rows: [{ phone: '9876543210' }],
      }),
    ).rejects.toThrow('Upload chunk conflicts');
    const data = { rows: [{ phone: '9876543210' }] };
    expect(
      (await service.upload(upload.id, 0, 'org', 'user', data)).uploaded,
    ).toBe(1);
    // Network retries must not double count uploaded rows.
    expect(
      (await service.upload(upload.id, 0, 'org', 'user', data)).uploaded,
    ).toBe(1);
    await expect(
      service.upload(upload.id, 0, 'org', 'user', {
        rows: [{ phone: '9876543211' }],
      }),
    ).rejects.toThrow('Upload chunk conflicts');
    await expect(service.start(upload.id, 'org', 'user', true)).rejects.toThrow(
      'Finish uploading',
    );
    await expect(
      service.start(upload.id, 'org', 'user', false),
    ).rejects.toThrow('Finish uploading');
  });

  it('requires completed verification before writing and deduplicates start requests', async () => {
    const upload = await service.create('org', 'user', { totalRows: 1 });
    ids.push(upload.id);
    await service.upload(upload.id, 0, 'org', 'user', {
      rows: [{ phone: '9876543210' }],
    });
    await expect(
      service.start(upload.id, 'org', 'user', false),
    ).rejects.toThrow('verification');
    await Promise.all([
      service.start(upload.id, 'org', 'user', true),
      service.start(upload.id, 'org', 'user', true),
    ]);
    const jobs = await queue.getJobs(['active', 'waiting', 'completed']);
    expect(
      jobs.filter((job) => job.id === service.jobId(upload.id, true)),
    ).toHaveLength(1);
  });
});
