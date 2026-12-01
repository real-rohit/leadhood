/**
 * Load a catalog knowledge seed file (scripts/ai-eval/seed/<business>/catalog-knowledge.json) into
 * one org as DRAFTS. Nothing is approved: the owner reviews on the web page. Idempotent: names that
 * already exist (any standing) are skipped. Goes through CatalogKnowledgeService, so every row is
 * validated (substitutes must be live products of the org) and audited with via = seed.
 *
 *   DATABASE_URL=... npx tsx src/modules/products/catalog-knowledge/cli/import-seed.ts \
 *     --file ../scripts/ai-eval/seed/stone-expert/catalog-knowledge.json --org <uuid> [--all] [--dry-run]
 *
 * --all also loads the names asked only once (tier "later"). Prod needs the owner's go-ahead.
 * A business-vocabulary.json seed (fix package F1) carries `categoryAliases` ({ alias,
 * targetCategoryName }): they load as category aliases, the category found by name in the org.
 */
import { readFileSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { CatalogKnowledgeRepository } from '../catalog-knowledge.repository.js';
import {
  CatalogKnowledgeService,
  type CatalogKnowledgeActor,
} from '../catalog-knowledge.service.js';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const flag = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const file = arg('file');
  const org = arg('org');
  const url = process.env.DATABASE_URL;
  if (!file || !org || !url)
    throw new Error(
      'usage: --file <seed.json> --org <uuid> (and DATABASE_URL)',
    );
  const seed = JSON.parse(readFileSync(file, 'utf8'));
  if (seed.organizationId && seed.organizationId !== org && !flag('other-org'))
    throw new Error(
      'The seed file was made for another org (pass --other-org to load it anyway)',
    );
  const client = postgres(url, { max: 2 });
  const repo = new CatalogKnowledgeRepository({ db: drizzle(client) } as any);
  const service = new CatalogKnowledgeService(repo);
  const actor: CatalogKnowledgeActor = {
    userId: null,
    role: 'system',
    via: 'seed',
  };
  const dry = flag('dry-run');
  const done = { entries: 0, aliases: 0, fitRules: 0, skipped: [] as string[] };

  for (const e of seed.entries ?? []) {
    if (e.tier === 'later' && !flag('all')) continue;
    if (dry) {
      done.entries++;
      continue;
    }
    try {
      await service.createEntry(
        org,
        actor,
        {
          name: e.name,
          whatItIs: e.whatItIs,
          answerMode: 'do_not_have',
          substituteProductIds: e.suggestedSubstitute?.productIds ?? [],
          difference: e.suggestedSubstitute?.difference ?? null,
        },
        { source: 'seed', evidence: e.evidence ?? {} },
      );
      done.entries++;
    } catch (err) {
      done.skipped.push(`entry ${e.name}: ${(err as Error).message}`);
    }
  }
  const cats = (await client`
    select id, lower(trim(name)) as key from product_categories
    where organization_id = ${org} and deleted_at is null`) as unknown as Array<{ id: string; key: string }>;
  const catId = (name: unknown) =>
    cats.find((c) => c.key === String(name ?? '').trim().toLowerCase())?.id ?? null;
  const allAliases = [
    ...(seed.aliases ?? []),
    ...(seed.categoryAliases ?? []).map((a: any) => ({
      ...a,
      targetKind: 'category',
      targetCategoryId: catId(a.targetCategoryName),
      form: a.form ?? 'other',
    })),
  ];
  for (const a of allAliases) {
    if (a.targetKind === 'category' && !a.targetCategoryId) {
      done.skipped.push(`alias ${a.alias}: no category named ${a.targetCategoryName}`);
      continue;
    }
    if (dry) {
      done.aliases++;
      continue;
    }
    try {
      await service.createAlias(
        org,
        actor,
        {
          alias: a.alias,
          targetKind: a.targetKind,
          targetVarietyKey: a.targetVarietyKey,
          targetVarietyName: a.targetVarietyName,
          targetCategoryId: a.targetCategoryId,
          form: a.form,
          note: a.why ?? null,
        },
        { source: 'seed', evidence: a.evidence ?? {} },
      );
      done.aliases++;
    } catch (err) {
      done.skipped.push(`alias ${a.alias}: ${(err as Error).message}`);
    }
  }
  const existingFit = dry ? [] : await repo.list(org, 'fit_rule');
  for (const r of seed.fitRules ?? []) {
    const dup = existingFit.some(
      (x) => x.productKind === r.productKind && x.useCase === r.useCase,
    );
    if (dup) {
      done.skipped.push(`fit rule ${r.productKind} / ${r.useCase}: exists`);
      continue;
    }
    if (!dry)
      await service.createFitRule(
        org,
        actor,
        {
          productKind: r.productKind,
          useCase: r.useCase,
          verdict: r.verdict,
          thicknessNote: r.thicknessNote,
          notes: r.notes,
        },
        { source: 'seed' },
      );
    done.fitRules++;
  }
  console.log(JSON.stringify({ dryRun: dry, ...done }, null, 2));
  await client.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
