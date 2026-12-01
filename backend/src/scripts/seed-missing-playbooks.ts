/**
 * Ensure missing playbooks exist (does not overwrite existing ones).
 *
 *   npx tsx src/scripts/seed-missing-playbooks.ts --org <uuid>
 */
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { NurturePlaybookService } from '../modules/nurture/services/nurture-playbook.service.js';

async function main() {
  const args = process.argv.slice(2);
  const orgIdx = args.indexOf('--org');
  const orgId = orgIdx !== -1 ? args[orgIdx + 1] : null;
  if (!orgId) {
    console.error('Required: --org <organizationId>');
    process.exit(1);
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const playbooks = app.get(NurturePlaybookService);
    const result = await playbooks.ensurePlaybooksForAllSegments(orgId);
    console.log('Created:', result.created);
    console.log('Skipped:', result.skipped.length);
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
