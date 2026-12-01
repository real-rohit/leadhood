/**
 * Accepted search corrections → a NEW discovery golden version file (D6 format). Existing cases and
 * existing version files are never edited: the new file holds every case of the base version
 * unchanged plus the correction cases not in it yet, and its catalog snapshot adds the lots those
 * cases need.
 *
 *   cd backend
 *   npx tsx src/modules/products/discovery-v2/feedback/cli/export-golden.ts \
 *     --db "$DATABASE_URL" [--org <uuid>] [--base d1] [--version d1-fb20261124] [--dry-run]
 *
 * Run the new set with the D6 runner: AI_EVAL_DISCOVERY_FILE=<written file> (see
 * modules/ai-eval/discovery/discovery-golden.ts). Cases are marked exported only after the file is
 * written (no --dry-run), so a case lands in exactly one first version.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '../../../../../core/database/schema/index.js';
import {
  products,
  productCategories,
} from '../../../../../core/database/schema/products.js';
import {
  discoverySha256,
  validateDiscoveryCase,
} from '../../../../ai-eval/discovery/discovery-golden.js';
import type {
  CatalogLot,
  DiscoveryCase,
  DiscoveryGoldenSet,
} from '../../../../ai-eval/discovery/discovery-eval.types.js';
import { DiscoveryFeedbackRepository } from '../discovery-feedback.repository.js';

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const flag = (n: string) => process.argv.includes(`--${n}`);

async function main() {
  const url = arg('db') || process.env.DATABASE_URL;
  if (!url) throw new Error('--db or DATABASE_URL is required');
  const goldenDir = resolve(
    process.cwd(),
    'src/modules/ai-eval/discovery/golden',
  );
  const baseVersion = arg('base') || 'd1';
  const basePath = join(goldenDir, `discovery-golden.${baseVersion}.json`);
  if (!existsSync(basePath)) throw new Error(`Base set ${basePath} not found`);
  const base = JSON.parse(readFileSync(basePath, 'utf8')) as DiscoveryGoldenSet;
  const org = arg('org') || base.org;
  const version =
    arg('version') ||
    `${baseVersion}-fb${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
  const outPath = join(goldenDir, `discovery-golden.${version}.json`);
  if (existsSync(outPath))
    throw new Error(
      `${outPath} already exists: pick another --version (files are never overwritten)`,
    );

  const client = postgres(url, { max: 2, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const repo = new DiscoveryFeedbackRepository({ db } as any);
  try {
    const rows = await repo.listCases(org);
    const have = new Set(base.cases.map((c) => c.id));
    const fresh = rows.filter((r) => !have.has(r.caseId));
    const ids = [
      ...new Set(
        fresh.flatMap((r) => {
          const e = (r.caseJson as DiscoveryCase).expected;
          return e.kind === 'exact'
            ? e.productIds
            : e.kind === 'not_stocked'
              ? e.substituteIds
              : e.preferredIds;
        }),
      ),
    ];
    const known = new Set(base.catalog.map((l) => l.id));
    const missing = ids.filter((id) => !known.has(id));
    const extra: CatalogLot[] = missing.length
      ? (
          await db
            .select({
              id: products.id,
              name: products.name,
              category: productCategories.name,
              price: products.basePrice,
            })
            .from(products)
            .leftJoin(
              productCategories,
              eq(productCategories.id, products.categoryId),
            )
            .where(
              and(
                eq(products.organizationId, org),
                inArray(products.id, missing),
              ),
            )
        ).map((p: any) => ({
          id: String(p.id),
          variety: String(p.name),
          category: p.category ?? null,
          colour: null,
          thicknessMm: null,
          finish: null,
          price:
            p.price != null && Number(p.price) > 0 ? Number(p.price) : null,
          tone: null,
          stoneType: null,
        }))
      : [];
    const catalog = [...base.catalog, ...extra];
    const catalogIds = new Set(catalog.map((l) => l.id));
    const added: DiscoveryCase[] = [];
    const skipped: Array<{ caseId: string; problems: string[] }> = [];
    for (const r of fresh) {
      const c = r.caseJson as DiscoveryCase;
      const problems = validateDiscoveryCase(c, catalogIds);
      if (problems.length) skipped.push({ caseId: r.caseId, problems });
      else added.push(c);
    }
    const cases = [...base.cases, ...added];
    const set: DiscoveryGoldenSet = {
      version,
      org,
      createdAt: new Date().toISOString(),
      sha256: discoverySha256(cases),
      cases,
      catalog,
    };
    console.log(
      JSON.stringify(
        {
          base: baseVersion,
          version,
          baseCases: base.cases.length,
          added: added.length,
          skipped,
          out: outPath,
        },
        null,
        2,
      ),
    );
    if (flag('dry-run') || !added.length) return;
    writeFileSync(outPath, JSON.stringify(set, null, 1) + '\n');
    await repo.markExported(
      org,
      fresh
        .filter((r) => added.some((c) => c.id === r.caseId))
        .map((r) => r.id),
      version,
    );
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e?.message || e);
  process.exit(1);
});
