/**
 * Development sample of the truth-card photo reader (D1): reads N lots of one org on the LOCAL
 * database (refuses any other host), then writes a review table to a markdown file.
 *
 *   npx tsc -p tsconfig.json --outDir ./dist-tmp
 *   DISABLE_BACKGROUND_WORKERS=true DISABLE_S3_RETENTION=true S3_PUBLIC_BASE_URL=https://media.ventaiq.ai \
 *     node --env-file=<main>/backend/.env dist-tmp/src/modules/products/truth-card/cli/run-sample.js \
 *     --org <id> --lots 30 --budget 3 --model gemini-3.5-flash --out ../docs/ai/truth-card-sample-stone-expert.md
 *
 * Spends real AI money (the org's Gemini key); --dry-run only prints the plan.
 */
import { writeFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import sharp from 'sharp';
import { AppModule } from '../../../../app.module.js';
import { TruthCardExtractionService } from '../truth-card-extraction.service.js';
import { TruthCardRepository } from '../truth-card.repository.js';
import { TruthCardService } from '../truth-card.service.js';
import type { TruthActor } from '../truth-card.types.js';

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const flag = (n: string) => process.argv.includes(`--${n}`);

function assertLocalDb() {
  const u = new URL(process.env.DATABASE_URL || 'postgres://none');
  if (!['localhost', '127.0.0.1', '::1'].includes(u.hostname))
    throw new Error(`Refusing to run on a non-local database (${u.hostname}).`);
}

// Other modules' background calls (e.g. a dead local storage endpoint) must not end the sample.
process.on('uncaughtException', (e) => console.error('ignored (not truth-card):', (e as Error).message));
process.on('unhandledRejection', (e) => console.error('ignored (not truth-card):', (e as Error)?.message || e));

async function main() {
  assertLocalDb();
  const org = arg('org');
  if (!org) throw new Error('--org is required');
  const lotsWanted = Number(arg('lots') || 30);
  const budget = Number(arg('budget') || 3);
  const model = arg('model') || '';
  const out = arg('out');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const cards = app.get(TruthCardService);
  const runs = app.get(TruthCardExtractionService);
  const repo = app.get(TruthCardRepository);
  const actor: TruthActor = { userId: null, role: 'owner', via: 'system' };

  // Photos straight from the public media host (the local storage settings may point elsewhere).
  runs.photoLoader = async (url: string) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    const jpeg = await sharp(bytes).rotate().resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
    return { mimeType: 'image/jpeg', base64: jpeg.toString('base64') };
  };

  await cards.installPreset(org, actor, 'natural_stone');
  await cards.updateSettings(org, actor, { enabled: true, ...(model ? { extractionModel: model } : {}), maxPhotosPerLot: 6 });

  // A spread over the categories: every k-th lot of each category (by name), photos first.
  const all = (await repo.loadProducts(org)).filter((p) => p.images.some((u) => !/\.(mp4|mov|webm)(\?|$)/i.test(u)));
  const byCat = new Map<string, typeof all>();
  for (const p of all) {
    const meta = p.metadata.category_name;
    const c = (typeof meta === 'string' && meta ? meta : p.categoryName || 'other').toLowerCase();
    byCat.set(c, [...(byCat.get(c) ?? []), p]);
  }
  const picked: typeof all = [];
  const cats = [...byCat.entries()].sort((a, b) => b[1].length - a[1].length);
  for (const [, list] of cats) {
    const share = Math.max(1, Math.round((list.length / all.length) * lotsWanted));
    const sorted = [...list].sort((a, b) => a.name.localeCompare(b.name));
    const step = Math.max(1, Math.floor(sorted.length / share));
    for (let i = 0; i < sorted.length && picked.length < lotsWanted; i += step) {
      if (picked.filter((x) => sorted.includes(x)).length >= share) break;
      picked.push(sorted[i]);
    }
  }
  const ids = picked.slice(0, lotsWanted).map((p) => p.id);
  const est = await runs.estimate(org, { productIds: ids });
  const full = await runs.estimate(org, {});
  console.log(`plan: ${est.lots} lots, ${est.photos} photos, ~$${est.estimatedUsd} on ${est.model}; full catalog ${full.lots} lots ~$${full.estimatedUsd}`);
  if (flag('dry-run')) return app.close();

  const job = await runs.start(org, actor, { productIds: ids, budgetUsd: budget });
  const timer = setInterval(() => {
    void runs
      .get(org, job.id)
      .then((j) => console.log(`progress ${j.processed}/${j.total} lots, USD ${j.spentUsd.toFixed(4)}`))
      .catch(() => null);
  }, 15000);
  await runs.waitFor(job.id);
  clearInterval(timer);
  const done = await runs.get(org, job.id);
  console.log(`run ${done.status}: ${done.processed} lots, ${done.failed} failed, $${done.spentUsd.toFixed(4)}`, done.summary);

  if (out) {
    const lines: string[] = [];
    const keys = ['stone_type', 'base_colour', 'tone', 'lightness', 'vein_colour', 'vein_style', 'pattern_size', 'contrast', 'suited_uses', 'photo_kinds'];
    const cell = (s: string) => s.replace(/\|/g, '/');
    let lotCost = 0;
    let lotsRead = 0;
    let reviewItems = 0;
    let conflicts = 0;
    let feedAgree = 0;
    let feedCompared = 0;
    for (const id of ids) {
      const c = await cards.getCard(org, id, actor);
      const f = (k: string) => c.fields.find((x) => x.key === k);
      const show = (k: string) => {
        const x = f(k);
        if (!x) return '';
        const ai = x.aiValue === null || x.aiValue === undefined ? '' : Array.isArray(x.aiValue) ? x.aiValue.join(', ') : String(x.aiValue);
        const conf = x.aiConfidence === null || x.aiConfidence === undefined ? '' : ` (${Math.round(x.aiConfidence * 100)})`;
        const flagTxt = x.reviewStatus === 'pending' ? (x.reviewReason === 'conflict' ? ' ⚠conflict' : ' ?review') : '';
        if (x.reviewStatus === 'pending') reviewItems++;
        if (x.reviewReason === 'conflict' && x.reviewStatus === 'pending') conflicts++;
        return cell(`${ai || '—'}${conf}${flagTxt}`);
      };
      const colour = f('base_colour');
      if (colour?.standing === 'feed' && colour.aiValue) {
        feedCompared++;
        if (JSON.stringify(colour.aiValue) === JSON.stringify(colour.value)) feedAgree++;
      }
      const [card] = await repo.getCards(org, [id]);
      const cost = Number(card?.visionCostUsd || 0);
      if (card?.visionReadAt) {
        lotCost += cost;
        lotsRead++;
      }
      lines.push(
        `| ${cell(c.product.name)} | ${card?.photosRead ?? 0} | ${cell(colour?.standing === 'feed' ? String(colour.value) : '—')} | ${keys.map(show).join(' | ')} | ${cost ? cost.toFixed(4) : '—'} | ☐ |`,
      );
    }
    const perLot = lotsRead ? lotCost / lotsRead : 0;
    const md = [
      '# Truth-card photo reader: sample check, Stone eXpert',
      '',
      `Date: ${new Date().toISOString().slice(0, 10)}. Package D1 (product truth cards). Run on the LOCAL database copy of the Stone eXpert catalog (photos fetched from the public media host); nothing written to prod.`,
      '',
      '## How to check',
      '',
      'Open each lot in Products, look at its photos, and tick the last column when the AI values are right. Each cell is the AI read with its confidence (0-100). "?review" = below the review bar (0.70), sent to the review queue. "⚠conflict" = a confident read that disagrees with the catalog feed; the feed value is kept until a person decides. Values outside the allowed lists were dropped before saving.',
      '',
      `## Run`,
      '',
      `| Item | Value |`,
      `|---|---|`,
      `| Lots read | ${lotsRead} of ${ids.length} picked (spread over the categories by size) |`,
      `| Model | ${done.model} (truth-card model setting; prod's photo-reading model is gemini-3.5-flash) |`,
      `| Photos per lot | up to 6 (all photos of the lot, not one per variety); videos skipped |`,
      `| Spent | USD ${done.spentUsd.toFixed(4)} (from ai_usage_logs) |`,
      `| Cost per lot | USD ${perLot.toFixed(4)} (measured) |`,
      `| Full catalog estimate | ${full.lots} live lots, ${full.photos} photos: about USD ${(perLot * (full.lots - full.lotsWithoutPhotos)).toFixed(2)} at the measured cost per lot (the token estimate says USD ${full.estimatedUsd.toFixed(2)}) |`,
      `| Values set by AI / sent to review / dropped | ${(done.summary as any).valuesSet} / ${(done.summary as any).sentToReview} / ${(done.summary as any).dropped} |`,
      `| Open review items in this sample | ${reviewItems} (${conflicts} conflicts with the feed) |`,
      `| AI base colour agrees with the feed colour | ${feedAgree} of ${feedCompared} lots that have a feed colour |`,
      '',
      '## Values to verify',
      '',
      `| Lot | Photos | Feed colour | ${keys.map((k) => k.replace(/_/g, ' ')).join(' | ')} | USD | OK |`,
      `|${'---|'.repeat(keys.length + 5)}`,
      ...lines,
      '',
    ].join('\n');
    writeFileSync(out, md);
    console.log(`wrote ${out}`);
  }
  await app.close();
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
