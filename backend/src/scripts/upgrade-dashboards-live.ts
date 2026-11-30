/**
 * Make existing custom dashboards live (bridge SDK v2) from the server, without a login token: the
 * same job as the Super Admin tool `upgrade_custom_dashboards_live` (docs/dashboards/live-upgrade.md).
 *
 * Usage (inside the backend container, or from backend/ with DATABASE_URL set):
 *   node dist/src/scripts/upgrade-dashboards-live.js --dry-run [--org <id>] [--limit N]
 *   node dist/src/scripts/upgrade-dashboards-live.js --org <id> --limit 3 --concurrency 1
 *   node dist/src/scripts/upgrade-dashboards-live.js --limit 500 --concurrency 2
 * Options:
 *   --dry-run          counts, kind per dashboard and estimated AI cost; calls no AI, writes nothing
 *   --org <id>         one organization (default: every org)
 *   --ids a,b,c        only these dashboards
 *   --limit N          dashboards to look at (default 20, max 500)
 *   --concurrency N    AI calls at once (default 2, max 5)
 *   --force            also rewrite pages already on SDK v2
 *
 * Safe to repeat: upgraded pages are skipped. Every rewrite keeps the old page as a version
 * (restore_custom_dashboard_version rolls one back). Prints the AI cost per organization at the end.
 */
import './lib/backfill-env.js';
import dotenv from 'dotenv';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import {
  McpDashboardLiveUpgradeService,
  type LiveUpgradeOptions,
  type LiveUpgradeReport,
} from '../modules/mcp/mcp-dashboard-live-upgrade.service.js';

dotenv.config({ quiet: true });

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function summary(report: LiveUpgradeReport) {
  const byOrg = new Map<
    string,
    {
      upgraded: number;
      skipped: number;
      failed: number;
      would: number;
      usd: number;
    }
  >();
  for (const it of report.items) {
    const o = byOrg.get(it.organizationId) ?? {
      upgraded: 0,
      skipped: 0,
      failed: 0,
      would: 0,
      usd: 0,
    };
    if (it.status === 'upgraded') o.upgraded++;
    else if (it.status === 'skipped') o.skipped++;
    else if (it.status === 'failed') o.failed++;
    else o.would++;
    o.usd += it.costUsd ?? it.estimatedUsd ?? 0;
    byOrg.set(it.organizationId, o);
  }
  for (const it of report.items) {
    const extra = it.reason
      ? ` — ${it.reason}`
      : it.problems?.length
        ? ` — ${it.problems.join('; ')}`
        : '';
    console.log(
      `${it.status.padEnd(14)} ${it.kind.padEnd(8)} ${it.organizationId} ${it.dashboardId} ${it.name}${extra}`,
    );
  }
  console.log('\nPer organization (usd = AI cost, estimated on a dry run):');
  for (const [org, o] of byOrg)
    console.log(
      JSON.stringify({ org, ...o, usd: Math.round(o.usd * 10000) / 10000 }),
    );
  console.log(
    '\nTotals:',
    JSON.stringify({
      ...report.counts,
      estimatedUsd: report.estimatedUsd,
      costUsd: report.costUsd,
    }),
  );
}

async function main() {
  const opts: LiveUpgradeOptions = {
    organizationId: arg('--org'),
    dashboardIds: arg('--ids')?.split(',').filter(Boolean),
    limit: arg('--limit') ? Number(arg('--limit')) : undefined,
    concurrency: arg('--concurrency')
      ? Number(arg('--concurrency'))
      : undefined,
    force: process.argv.includes('--force'),
  };
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const job = app.get(McpDashboardLiveUpgradeService);
    if (process.argv.includes('--dry-run')) {
      summary(await job.dryRun(opts));
      console.log('Dry run: nothing was written.');
      return;
    }
    const { jobId, dashboards } = await job.start(opts, null);
    console.log(`Job ${jobId}: ${dashboards} dashboard(s)`);
    for (;;) {
      await new Promise((r) => setTimeout(r, 5000));
      const r = job.status(jobId);
      const done = r.counts.upgraded + r.counts.skipped + r.counts.failed;
      console.log(
        `… ${done}/${dashboards} (upgraded ${r.counts.upgraded}, skipped ${r.counts.skipped}, failed ${r.counts.failed})`,
      );
      if (r.state === 'done') {
        summary(r);
        return;
      }
    }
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
