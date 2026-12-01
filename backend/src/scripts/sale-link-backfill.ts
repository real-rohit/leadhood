/**
 * Sale linking backfill (package S2): run the matcher over an org's unlinked sales and the old entries
 * of its sale forms, as proposals only. Nothing is linked: the owner approves on the web page
 * (Sales → Unlinked → Old records) or with MCP approve_sale_link_proposals.
 *
 *   # Dry run (default): counts by confidence band, no names or phones, writes nothing.
 *   # The connection is opened read-only.
 *   DATABASE_URL=… npx tsx src/scripts/sale-link-backfill.ts --org <orgId> [--forms id1,id2] [--json]
 *
 *   # Write proposals (the org's sales ledger must be on):
 *   DATABASE_URL=… npx tsx src/scripts/sale-link-backfill.ts --org <orgId> --write
 *
 * Deterministic only: no AI call, no cost. `--forms` reads forms not yet marked "records a sale"
 * (questions found by their labels) for a dry run before the owner marks them.
 */
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../core/database/schema/index.js';
import { SalesEffectsService } from '../modules/sales/sales-effects.service.js';
import { SalesSettingsService } from '../modules/sales/sales-settings.service.js';
import { SalesWritersService } from '../modules/sales/sales-writers.service.js';
import { SalesService } from '../modules/sales/sales.service.js';
import { SaleLinkingSettingsService } from '../modules/sales/linking/linking-settings.service.js';
import { SaleLinkBackfillService } from '../modules/sales/linking/sale-link-backfill.service.js';
import { SaleLinkingService } from '../modules/sales/linking/sale-linking.service.js';
import { SaleMatcherService } from '../modules/sales/linking/sale-matcher.service.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const url = process.env.DATABASE_URL;
  const org = arg('org');
  const write = process.argv.includes('--write');
  if (!url || !org) {
    console.error(
      'Usage: DATABASE_URL=… tsx src/scripts/sale-link-backfill.ts --org <orgId> [--forms a,b] [--write] [--json]',
    );
    process.exit(2);
  }
  const client = postgres(url, {
    max: 2,
    onnotice: () => {},
    ...(write ? {} : { connection: { default_transaction_read_only: 'on' } }),
  } as Parameters<typeof postgres>[1]);
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const settings = new SalesSettingsService(database);
  const sales = new SalesService(database, settings);
  // Effects never run here (nothing is linked); the writer only needs them for its constructor.
  const effects = new SalesEffectsService(
    database,
    sales,
    settings,
    null as any,
    null as any,
  );
  const writers = new SalesWritersService(database, sales, effects, settings);
  const linkSettings = new SaleLinkingSettingsService(database, settings);
  const matcher = new SaleMatcherService(database);
  const linking = new SaleLinkingService(
    database,
    sales,
    linkSettings,
    matcher,
    null as any,
  );
  const backfill = new SaleLinkBackfillService(
    database,
    sales,
    writers,
    linkSettings,
    matcher,
    linking,
  );
  try {
    const forms = arg('forms')
      ?.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const started = Date.now();
    const summary = await backfill.run(org, { dryRun: !write, formIds: forms });
    const out = {
      ...summary,
      seconds: Math.round((Date.now() - started) / 1000),
    };
    if (process.argv.includes('--json'))
      console.log(JSON.stringify(out, null, 2));
    else {
      console.log(
        `${write ? 'Wrote' : 'Dry run'}: ${summary.formEntries} old entries, ${summary.unlinkedSales} unlinked sales`,
      );
      for (const f of summary.forms)
        console.log(`  form "${f.name}": ${f.entries} entries without a sale`);
      console.log(
        `  bands: ${JSON.stringify(summary.bands)}  methods: ${JSON.stringify(summary.methods)}`,
      );
      console.log(
        `  entries already linked on the form: ${summary.entryAlreadyLinked}; shared phones: ${summary.sharedPhones}`,
      );
      if (write) console.log(`  proposals written: ${summary.written}`);
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(String(err?.message || err));
  process.exit(1);
});
