/**
 * One-time Widget Studio backfill, run on prod after the release: for every org, widgets from
 * each existing custom dashboard (its key numbers, lists and charts), made by the same generator
 * as "Make widgets from this dashboard". Published for the dashboard's own audience and placed
 * nowhere (members add them from the widget gallery).
 *
 * Usage (inside the backend container, or from backend/ with DATABASE_URL set):
 *   node dist/src/scripts/backfill-custom-widgets.js --dry-run
 *   node dist/src/scripts/backfill-custom-widgets.js --org <id>
 *   node dist/src/scripts/backfill-custom-widgets.js
 * Options:
 *   --dry-run          list orgs / dashboards to split and the rough AI cost; calls no AI, writes nothing
 *   --org <id>         one organization (default: every org with custom dashboards)
 *   --limit-orgs N     only the first N orgs
 *   --limit N          at most N dashboards per org this run
 *
 * Idempotent and resumable: a dashboard that already has widgets made from it is skipped, and a
 * piece already made (same key) is never made twice. An org's AI spend cap stops that org; run the
 * same command again later to resume. Runs as each org's owner; uses that org's AI credits.
 */
import './lib/backfill-env.js';
import dotenv from 'dotenv';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { CustomWidgetsBackfillService } from '../modules/custom-widgets/custom-widgets-backfill.service.js';

dotenv.config({ quiet: true });

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const orgId = arg('--org');
  const limitOrgs = arg('--limit-orgs') ? Number(arg('--limit-orgs')) : undefined;
  const limitDashboards = arg('--limit') ? Number(arg('--limit')) : undefined;
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const report = await app.get(CustomWidgetsBackfillService).run({
      dryRun,
      orgId,
      limitOrgs,
      limitDashboards,
      log: (line) => console.log(line),
    });
    console.log(JSON.stringify(report.totals, null, 2));
    if (dryRun) console.log('Dry run: nothing was written. Run again without --dry-run to make the widgets.');
  } finally {
    await app.close();
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
