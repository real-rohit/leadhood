/**
 * Local measurements of the D4 media path (never against prod). Boots the app with background
 * workers off, routes Gemini calls through GEMINI_API_KEY in memory only, serves the cached
 * customer photos (D6_MEDIA_DIR, outside the repo) on 127.0.0.1 and runs:
 *
 *   --task kinds   photo-kind check, Decisions API vs vision model, on D6's labelled photo cases
 *   --task photos  D6 runner, engine d4-media, photo cases (--verdict decision|vision)
 *   --task voice   D6 runner, engine d4-media, voice cases
 *   --task speed   the photo path on N photos, cold (caches cleared) then warm
 *
 *   cd backend && npx tsc -p tsconfig.json --outDir ./dist-tmp
 *   D6_MEDIA_DIR=<scratch>/media node --env-file=<main>/backend/.env \
 *     dist-tmp/src/modules/products/discovery-v2/media/cli/run-media-eval.js --task kinds --out <scratch>/kinds.json
 */
import '../../../../ai-eval/discovery/cli/env-first.js';
import {
  createReadStream,
  existsSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, join, resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../../../../app.module.js';
import { RedisService } from '../../../../../core/redis/redis.service';
import { AiCoreService } from '../../../../ai/services/ai-core.service.js';
import { AiPlatformService } from '../../../../ai/services/ai-platform.service.js';
import { providerApiKey } from '../../../../ai/utils/ai-service-routing.util.js';
import { DiscoveryEngineRegistry } from '../../../../ai-eval/discovery/discovery-engine.registry.js';
import { DiscoveryEvalService } from '../../../../ai-eval/discovery/discovery-eval.service.js';
import { loadDiscoverySet } from '../../../../ai-eval/discovery/discovery-golden.js';
import { mediaFileName } from '../../../../ai-eval/discovery/engines/today.engine.js';
import type { MediaPhotoKind } from '../contracts.js';
import { DiscoveryMediaService } from '../discovery-media.service.js';
import type { D4MediaEvalEngine } from '../discovery-media.eval-engine.js';
import { resolveDiscoveryMediaSettings } from '../media-settings.util.js';
import { statedFromCase } from '../discovery-media.eval-engine.js';

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const D6_TO_KIND: Record<string, MediaPhotoKind> = {
  slab_closeup: 'close_up',
  installed: 'in_use',
  catalog_screenshot: 'screenshot',
  not_stone: 'not_product',
};
const pct = (a: number, b: number) =>
  b ? Math.round((a / b) * 1000) / 10 : null;
const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null;
};

async function main() {
  const host = new URL(process.env.DATABASE_URL || 'postgres://x@nowhere/x')
    .hostname;
  if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host))
    throw new Error(`Refusing a non-local database (${host}).`);
  const dir = process.env.D6_MEDIA_DIR;
  if (!dir)
    throw new Error(
      'Set D6_MEDIA_DIR (cached customer photos, outside the repo).',
    );
  const server = await serveMedia(dir);
  const set = loadDiscoverySet();
  const org = set.org;
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const task = arg('task') || 'kinds';
  let out: unknown = null;
  try {
    await useEnvGeminiKey(app, org);
    const media = app.get(DiscoveryMediaService);
    const base = resolveDiscoveryMediaSettings({
      ...(await media.getSettings(org)).settings,
      enabled: true,
      kindPreset: 'natural_stone',
    });
    const photoCases = set.cases.filter(
      (c) => c.modality === 'photo' && c.request.photo?.storageKey,
    );
    const dataUrl = (key: string) => {
      const f = join(dir, mediaFileName(key));
      return existsSync(f)
        ? `data:image/jpeg;base64,${readFileSync(f).toString('base64')}`
        : null;
    };

    if (task === 'kinds') {
      const seen = new Map<string, MediaPhotoKind>();
      for (const c of photoCases)
        if (c.photoKind && !seen.has(c.request.photo!.storageKey))
          seen.set(c.request.photo!.storageKey, D6_TO_KIND[c.photoKind]);
      const rows: any[] = [];
      for (const [key, want] of seen) {
        const d = dataUrl(key);
        if (!d) continue;
        const img = { mimeType: 'image/jpeg', base64: d.split(',')[1] };
        const row: any = { key: key.slice(-12), want };
        for (const by of ['decision', 'vision'] as const) {
          const t0 = Date.now();
          const r = await media
            .classifyKind(org, img, { ...base, kindClassifier: by })
            .catch(
              (e: any) =>
                ({
                  kind: 'error',
                  confidence: 0,
                  by: String(e?.message || e).slice(0, 80),
                  costUsd: 0,
                }) as any,
            );
          row[by] = {
            kind: r.kind,
            conf: Math.round(r.confidence * 100) / 100,
            by: r.by,
            ms: Date.now() - t0,
            usd: r.costUsd,
          };
        }
        rows.push(row);
        console.log(JSON.stringify(row));
      }
      const score = (by: 'decision' | 'vision') => {
        const ok = rows.filter((r) => r[by].by === by);
        const right = ok.filter((r) => r[by].kind === r.want).length;
        const np = rows.filter((r) => r.want === 'not_product');
        const npRight = np.filter(
          (r) =>
            r[by].kind === 'not_product' &&
            r[by].conf >= base.notProductMinConfidence,
        ).length;
        const falseBlock = rows.filter(
          (r) =>
            r.want !== 'not_product' &&
            r[by].kind === 'not_product' &&
            r[by].conf >= base.notProductMinConfidence,
        ).length;
        return {
          answered: ok.length,
          accuracy: pct(right, ok.length),
          productPhotosWronglyBlocked: falseBlock,
          notProductCaught: `${npRight}/${np.length}`,
          p50ms: q(
            ok.map((r) => r[by].ms),
            0.5,
          ),
          p90ms: q(
            ok.map((r) => r[by].ms),
            0.9,
          ),
          usd:
            Math.round(ok.reduce((s, r) => s + (r[by].usd || 0), 0) * 1e5) /
            1e5,
        };
      };
      out = {
        photos: rows.length,
        decision: score('decision'),
        vision: score('vision'),
        rows,
      };
    }

    if (task === 'photos' || task === 'voice') {
      const registry = app.get(DiscoveryEngineRegistry);
      const engine = registry.get('d4-media') as D4MediaEvalEngine | undefined;
      if (!engine) throw new Error('engine d4-media is not registered');
      engine.overrides = {
        enabled: true,
        kindPreset: 'natural_stone',
        verdictBy: (arg('verdict') as any) || base.verdictBy,
      };
      const svc = app.get(DiscoveryEvalService);
      const input = {
        engine: 'd4-media',
        modality: task === 'photos' ? 'photo' : 'voice',
        budgetUsd: Number(arg('budget') || 2),
        note: `d4 ${task} ${arg('verdict') || ''}`.trim(),
      };
      const res: any = await svc.start(
        org,
        { userId: null, role: 'owner', via: 'cli' },
        input,
        { wait: true },
      );
      const run: any = await svc.get(org, res.id);
      out = { run: { ...run, results: undefined }, results: run.results };
      console.log(JSON.stringify(run.summary, null, 1));
    }

    if (task === 'voicefix') {
      // Transcript name correction only (catalog names + approved aliases): no model call.
      const rows = [];
      for (const c of set.cases.filter(
        (x) => x.modality === 'voice' && x.request.voiceTranscript,
      )) {
        const r = await media.correctVoiceText(org, c.request.voiceTranscript!);
        rows.push({
          caseId: c.id,
          transcript: c.request.voiceTranscript,
          corrected: r.text,
          changes: r.changes,
          askedFor: (c.expected as any).askedFor ?? null,
        });
        console.log(JSON.stringify(rows[rows.length - 1]));
      }
      out = {
        cases: rows.length,
        changed: rows.filter((r) => r.changes.length).length,
        rows,
      };
    }

    if (task === 'video') {
      // One video through the customer-video path (--url: a video link, e.g. one of our product videos).
      const url = arg('url');
      if (!url) throw new Error('--url <video link>');
      const r = await media.analyzeVideo(
        org,
        { url, mimeType: 'video/mp4' },
        base,
        null,
      );
      out = {
        url,
        ...r,
        photo: r.photo && {
          ...r.photo,
          candidates: r.photo.candidates.slice(0, 5),
        },
      };
    }

    if (task === 'speed') {
      const redis = app.get(RedisService);
      const n = Number(arg('n') || 10);
      const keys = [
        ...new Set(
          photoCases
            .filter((c) => c.photoKind !== 'not_stone')
            .map((c) => c.request.photo!.storageKey),
        ),
      ].slice(0, n);
      const runOnce = async (label: string) => {
        const rows: any[] = [];
        for (const k of keys) {
          const c = photoCases.find((x) => x.request.photo!.storageKey === k)!;
          const r = await media.analyzePhoto(
            org,
            { dataUrl: dataUrl(k)! },
            base,
            statedFromCase(c),
          );
          rows.push({
            label,
            ...r.timings,
            usd: r.costUsd,
            kind: r.kind.kind,
            top: r.candidates[0]?.verdict ?? null,
          });
          console.log(JSON.stringify(rows[rows.length - 1]));
        }
        return rows;
      };
      const client = redis.getClient();
      const flush = async () => {
        if (!client?.keys) return false;
        const ks: string[] = await client.keys('dmedia:*');
        if (ks.length) await client.del(...ks);
        return true;
      };
      const flushed = await flush();
      const cold = await runOnce('cold');
      const warm = await runOnce('warm');
      const sum = (rows: any[]) => ({
        p50: q(
          rows.map((r) => r.totalMs),
          0.5,
        ),
        p90: q(
          rows.map((r) => r.totalMs),
          0.9,
        ),
        max: Math.max(...rows.map((r) => r.totalMs)),
        kindP50: q(
          rows.map((r) => r.kindMs),
          0.5,
        ),
        readP50: q(
          rows.map((r) => r.readMs),
          0.5,
        ),
        embedP50: q(
          rows.map((r) => r.embedMs),
          0.5,
        ),
        verdictP50: q(
          rows.map((r) => r.verdictMs),
          0.5,
        ),
        usd: Math.round(rows.reduce((s, r) => s + r.usd, 0) * 1e4) / 1e4,
      });
      out = {
        photos: keys.length,
        cachesCleared: flushed,
        cold: sum(cold),
        warm: sum(warm),
        rows: [...cold, ...warm],
      };
    }
    console.log(
      JSON.stringify(
        { ...(out as any), rows: undefined, results: undefined },
        null,
        1,
      ).slice(0, 4000),
    );
    const file = arg('out');
    if (file) writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
  } finally {
    await app.close();
    server?.close();
  }
}

async function useEnvGeminiKey(
  app: { get: <T>(t: new (...a: any[]) => T) => T },
  org: string,
) {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) throw new Error('GEMINI_API_KEY is not set; stopping.');
  const platform = app.get(AiPlatformService);
  const original = platform.platform.bind(platform);
  platform.platform = async () => {
    const p: any = await original();
    const ai = { ...(p?.ai || {}) };
    ai.providerKeys = { ...(ai.providerKeys || {}), gemini: key };
    if (ai.provider === 'gemini') ai.apiKey = key;
    return { ...p, enabled: true, byokMode: 'off', byokOrgs: {}, ai };
  };
  const eff = await app.get(AiCoreService).getSettings(org);
  if (providerApiKey(eff, 'gemini') !== key)
    throw new Error('The Gemini key did not reach the org settings; stopping.');
}

async function serveMedia(dir: string): Promise<Server> {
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

let stray = 0;
process.on('unhandledRejection', (e: any) => {
  if (++stray <= 3)
    console.warn(
      `(ignored stray rejection: ${String(e?.message || e).slice(0, 160)})`,
    );
});

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e?.stack || e);
    process.exit(1);
  },
);
