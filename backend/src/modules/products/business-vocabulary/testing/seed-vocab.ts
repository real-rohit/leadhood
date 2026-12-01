/**
 * Tests only: one business's vocabulary built from its seed files under scripts/ai-eval/seed/<business>/
 * (business-vocabulary.json + catalog-knowledge.json), the same rows the loader reads once the seed is
 * loaded. Lets a spec prove a business gets the same result with its data loaded.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildBusinessVocabulary, type BusinessVocabulary } from '../business-vocabulary.util.js';

function seedDir(business: string): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const p = join(dir, 'scripts', 'ai-eval', 'seed', business);
    if (existsSync(p)) return p;
    dir = join(dir, '..');
  }
  throw new Error(`seed folder for ${business} not found`);
}

export function seedVocabulary(business: string): BusinessVocabulary {
  const dir = seedDir(business);
  const v = JSON.parse(readFileSync(join(dir, 'business-vocabulary.json'), 'utf8'));
  const ck = JSON.parse(readFileSync(join(dir, 'catalog-knowledge.json'), 'utf8'));
  return buildBusinessVocabulary({
    categories: (v.categoriesOnProd?.names ?? []).map((name: string) => ({ name })),
    categoryAliases: (v.categoryAliases ?? []).map((a: any) => ({
      alias: a.alias,
      categoryName: a.targetCategoryName,
    })),
    otherNames: [
      ...(ck.entries ?? []).map((e: any) => e.name),
      ...(ck.aliases ?? []).map((a: any) => a.alias),
    ],
    useCases: (ck.fitRules ?? []).map((r: any) => r.useCase),
    units: v.unitsOnProd ?? [],
  });
}

export function seedSettings(business: string): any {
  return JSON.parse(readFileSync(join(seedDir(business), 'business-vocabulary.json'), 'utf8'));
}

/** A business that is not a stone seller: a furniture shop selling sofas and beds by the piece. */
export const FURNITURE_VOCAB_INPUT = {
  categories: [
    { name: 'Sofas', aliases: ['couch', 'sofa set'] },
    { name: 'Beds', aliases: ['palang'] },
    { name: 'Dining Tables' },
    { name: 'Coffee Tables' },
  ],
  otherNames: ['Recliner', 'Chesterfield'],
  useCases: ['Living room', 'Bedroom', 'Office cabin'],
  units: ['pcs', 'set'],
};
