#!/usr/bin/env node
/* Quick read-only BullMQ health check for recovery verification. */
import { Queue } from 'bullmq';
import IORedis from 'ioredis';

const REDIS_URL = process.env.REDIS_URL;
if (!REDIS_URL) {
  console.error('REDIS_URL not set');
  process.exit(1);
}

const connection = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });
const names = ['outbound-messages', 'message-aggregation', 'ai-processing'];

for (const name of names) {
  const q = new Queue(name, { connection });
  const counts = await q.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed');
  console.log(`\n[${name}]`, JSON.stringify(counts));
  const failed = await q.getFailed(0, 9);
  for (const j of failed) {
    console.log(`  ✗ ${j.id} name=${j.name} to=${j.data?.to || ''} ch=${j.data?.channel || ''} reason=${(j.failedReason || '').slice(0, 160)}`);
  }
  await q.close();
}

await connection.quit();
