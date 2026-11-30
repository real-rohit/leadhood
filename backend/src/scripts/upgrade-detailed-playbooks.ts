/**
 * Upgrade all segment playbooks to the detailed 9-step engagement ladder.
 *
 *   npx tsx src/scripts/upgrade-detailed-playbooks.ts --org <uuid>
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
    const result = await playbooks.upgradeAllPlaybooksToDetailed(orgId);
    console.log('Updated:', result.updated);
    console.log('Created:', result.created);
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
