import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { AutoLostScannerService } from '../modules/followups/auto-lost-scanner.service.js';

async function run() {
  console.log('==========================================================');
  console.log(' Running Auto-Lost Scanner CLI');
  console.log('==========================================================');
  
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  
  const scanner = app.get(AutoLostScannerService);
  try {
    await scanner.scanAutoLost({ forceRun: true });
    console.log('✅ Auto-Lost scan completed successfully.');
  } catch (err: any) {
    console.error('❌ Failed to run Auto-Lost scan:', err);
  } finally {
    await app.close();
  }
}

run();
