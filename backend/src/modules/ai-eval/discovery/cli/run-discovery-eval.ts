/**
 * Product search test run from the command line (chat brain v3, D6). Used for the baseline of
 * today's engine on a LOCAL database that holds a copy of the org's catalog
 * (scripts/ai-eval/discovery/run/copy-catalog.mjs). The web page and MCP start the same service.
 *
 *   cd backend
 *   npx tsc -p tsconfig.json --outDir ./dist-tmp
 *   AI_EVAL_MEDIA_DIR=$D6_MEDIA_DIR node --env-file=<main checkout>/backend/.env dist-tmp/src/modules/ai-eval/discovery/cli/run-discovery-eval.js \
 *     [--engine today] [--limit 20] [--families a,b] [--modality photo] [--budget 2] [--dry-run] \
 *     [--out ../scripts/ai-eval/discovery/run/results/<file>.json]
 *
 * - Boots the app context with background workers off (env-first.ts, before the app module loads).
 * - Run the compiled file (tsc → dist-tmp): tsx does not emit decorator metadata, so Nest cannot boot from it.
 * - Local copies: set S3_PUBLIC_BASE_URL / S3_PRODUCTS_PUBLIC_BASE_URL to the prod product media host
 *   (public, read-only) so the engine's "photo is reachable" check works on the copied catalog.
 * - Gemini key: read from GEMINI_API_KEY in the environment (the --env-file) at run time and put
 *   into the platform AI settings IN MEMORY for this process only; never written to the database, a
 *   file or a log. The run stops when the variable is missing (--use-saved-key runs on whatever key the
 *   local database holds instead).
 * - Refuses any database that is not local: the engine logs each test search (source "test").
 * - The run is stored in `evaluations` (kind discovery) of that local database and, with --out,
 *   as a JSON file (summary + every case).
 * - AI_EVAL_MEDIA_DIR: folder with the customer photos of the photo cases (read from prod
 *   read-only by scripts/ai-eval/discovery/golden/03-label.mjs). The CLI serves it on 127.0.0.1
 *   for the length of the run and gives the engine that address (AI_EVAL_MEDIA_URL); without it
 *   photo cases pass the storage key, which only works where that bucket is reachable.
 */
import './env-first.js';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../../../app.module.js';
import { AiCoreService } from '../../../ai/services/ai-core.service.js';
import { AiPlatformService } from '../../../ai/services/ai-platform.service.js';
import { providerApiKey } from '../../../ai/utils/ai-service-routing.util.js';
import { DiscoveryEvalService } from '../discovery-eval.service.js';
import { loadDiscoverySet } from '../discovery-golden.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

let strayRejections = 0;
// A local database copy points product photos at the prod media host; a background storage call
// that fails on the local bucket must not end the run. Counted and reported instead.
process.on('unhandledRejection', (err: any) => {
  strayRejections++;
  if (strayRejections <= 3)
    console.warn(
      `(ignored stray rejection: ${String(err?.message || err).slice(0, 160)})`,
    );
});

async function main() {
  const host = new URL(process.env.DATABASE_URL || 'postgres://x@nowhere/x')
    .hostname;
  if (!/^(localhost|127\.0\.0\.1|::1|.*\.local)$/.test(host))
    throw new Error(`Refusing to run against a non-local database (${host}).`);

  const server = await serveMedia(process.env.AI_EVAL_MEDIA_DIR);
  const set = loadDiscoverySet();
  const org = arg('org') || set.org;
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    await useEnvGeminiKey(app, org);
    const svc = app.get(DiscoveryEvalService);
    const input = {
      engine: arg('engine') || 'today',
      families: arg('families')?.split(',').filter(Boolean),
      modality: arg('modality'),
      limit: arg('limit') ? Number(arg('limit')) : undefined,
      budgetUsd: arg('budget') ? Number(arg('budget')) : 2,
      note: arg('note') || 'cli run',
    };
    const est = svc.estimate(org, input);
    console.log(
      `estimate: ${est.cases} cases (${est.photoCases} photo), about $${est.totalUsd}`,
    );
    if (flag('dry-run')) return;
    const t0 = Date.now();
    const res: any = await svc.start(
      org,
      { userId: null, role: 'owner', via: 'cli' },
      input,
      { wait: true },
    );
    const run = await svc.get(org, res.id);
    if (strayRejections)
      console.warn(
        `${strayRejections} stray background rejection(s) ignored during the run`,
      );
    console.log(
      `run ${res.id}: ${run.status} in ${((Date.now() - t0) / 1000).toFixed(0)} s, score ${run.score}`,
    );
    console.log(JSON.stringify(run.summary, null, 1));
    const out = arg('out');
    if (out) {
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(
        out,
        JSON.stringify(
          {
            run: { ...run, results: undefined },
            golden: { version: set.version, sha256: set.sha256 },
            results: run.results,
          },
          null,
          1,
        ) + '\n',
      );
      console.log(`wrote ${out}`);
    }
  } finally {
    await app.close();
    server?.close();
  }
}

/** Route every Gemini call of this process through GEMINI_API_KEY (memory only), and prove it did. */
async function useEnvGeminiKey(
  app: { get: <T>(t: new (...a: any[]) => T) => T },
  org: string,
) {
  if (flag('use-saved-key')) {
    console.log(
      'gemini key: the one saved in the local database (--use-saved-key)',
    );
    return;
  }
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key)
    throw new Error(
      'GEMINI_API_KEY is not set in the environment; stopping (see --use-saved-key).',
    );
  const platform = app.get(AiPlatformService);
  const original = platform.platform.bind(platform);
  platform.platform = async () => {
    const p: any = await original();
    const ai = { ...(p?.ai || {}) };
    ai.providerKeys = { ...(ai.providerKeys || {}), gemini: key };
    if (ai.provider === 'gemini') ai.apiKey = key;
    if (ai.fallbackProvider === 'gemini') ai.fallbackApiKey = key;
    return { ...p, enabled: true, byokMode: 'off', byokOrgs: {}, ai };
  };
  const eff = await app.get(AiCoreService).getSettings(org);
  if (providerApiKey(eff, 'gemini') !== key)
    throw new Error(
      'The Gemini key from GEMINI_API_KEY did not reach the org settings; stopping.',
    );
  console.log(
    'gemini key: GEMINI_API_KEY from the environment (in memory only)',
  );
}

/** Serve the cached customer photos (file names only, read-only) on 127.0.0.1 for this run. */
async function serveMedia(dir: string | undefined): Promise<Server | null> {
  if (!dir) return null;
  const root = resolve(dir);
  const server = createServer((req, res) => {
    const file = join(
      root,
      basename(decodeURIComponent((req.url || '').split('?')[0])),
    );
    if (!existsSync(file)) {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.setHeader('content-type', 'image/jpeg');
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  process.env.AI_EVAL_MEDIA_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return server;
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err?.stack || err);
    process.exit(1);
  },
);
