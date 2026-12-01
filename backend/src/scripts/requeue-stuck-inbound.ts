import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { InboundStuckScannerService } from '../modules/followups/inbound-stuck-scanner.service.js';

async function run() {
  const args = process.argv.slice(2);
  const dryRun = !args.includes('--execute');
  const forceRun = args.includes('--force-run');

  let thresholdMinutes = 30;
  const thresholdIdx = args.indexOf('--threshold-minutes');
  if (thresholdIdx !== -1 && args[thresholdIdx + 1]) {
    thresholdMinutes = parseInt(args[thresholdIdx + 1], 10);
  }

  let perRunCap = 100;
  const capIdx = args.indexOf('--max-per-run');
  if (capIdx !== -1 && args[capIdx + 1]) {
    perRunCap = parseInt(args[capIdx + 1], 10);
  }

  console.log('====================================================');
  console.log('  requeue-stuck-inbound — one-shot inbound re-queue');
  console.log('====================================================');
  console.log(
    `Mode:              ${dryRun ? 'DRY-RUN (logs only)' : 'EXECUTE (live re-queue)'}`,
  );
  console.log(`Threshold:         ${thresholdMinutes} minutes`);
  console.log(`Max per run:       ${perRunCap}`);
  console.log(`Force (ignore env): ${forceRun}`);
  console.log('----------------------------------------------------');

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  try {
    const scanner = app.get(InboundStuckScannerService);
    await scanner.scanStuckInbound({
      dryRun,
      forceRun,
      thresholdMinutes,
      perRunCap,
    });
    console.log('✅ Done.');
  } finally {
    await app.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
