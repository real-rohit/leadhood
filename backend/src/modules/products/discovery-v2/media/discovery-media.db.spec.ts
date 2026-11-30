import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../../core/database/schema/index.js';
import { DiscoveryMediaJobsRepository } from './discovery-media-jobs.repository.js';
import { DiscoveryMediaService } from './discovery-media.service.js';
import {
  ProductVideoIndexService,
  VIDEO_INDEX_KIND,
} from './product-video-index.service.js';

// Needs a DB with migrations 0454 + 0463 (DMEDIA_TEST_DATABASE_URL or MEMORY_TEST_DATABASE_URL, e.g. the
// local one on :5433) and ffmpeg. Writes only its own test orgs and products and deletes them at the end.
const url =
  process.env.DMEDIA_TEST_DATABASE_URL || process.env.MEMORY_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(90_000);

const vec = (hot: number) =>
  `[${Array.from({ length: 3072 }, (_, i) => (i === hot ? 1 : 0)).join(',')}]`;
const arr = (hot: number) =>
  Array.from({ length: 3072 }, (_, i) => (i === hot ? 1 : 0));

describeDb('discovery media (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const orgA = randomUUID();
  const orgB = randomUUID();
  const lotA = randomUUID();
  const lotB = randomUUID();
  const role = `dmedia_rls_${Date.now()}`;
  const embeddings = {
    currentModel: async () => 'gemini-embedding-2',
    textFormatCutover: async () => false,
    resolveVisionImageInput: async () => null,
  } as any;
  const aiCore = {
    generateMultimodalEmbedding: jest.fn(async () => arr(7)),
    geminiKeyForPaidCall: async () => null,
    logExternalMediaUsage: async () => ({}),
  } as any;
  const repo = new DiscoveryMediaJobsRepository(database);
  const media = new DiscoveryMediaService(
    database,
    { get: async () => null, set: async () => undefined } as any,
    aiCore,
    embeddings,
  );
  const videos = new ProductVideoIndexService(
    database,
    repo,
    aiCore,
    embeddings,
  );
  let clip: Buffer;

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dmedia-spec-'));
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc=duration=4:size=160x120:rate=10',
      '-pix_fmt',
      'yuv420p',
      '-y',
      join(dir, 'c.mp4'),
    ]);
    clip = readFileSync(join(dir, 'c.mp4'));
    rmSync(dir, { recursive: true, force: true });
    const settings = JSON.stringify({
      discoveryMedia: { enabled: true, productVideoFrames: 3 },
    });
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${'dm-' + orgA}, ${settings}::text::jsonb), (${orgB}, ${'dm-' + orgB}, ${settings}::text::jsonb)`;
    await client`INSERT INTO products (id, organization_id, type, name, slug, base_price, pricing_type, unit, images, metadata) VALUES
      (${lotA}, ${orgA}, 'product', 'Lot A', ${'a-' + lotA}, '100', 'unit', 'sqft', ${JSON.stringify(['https://m.test/a.jpg', 'https://m.test/a.mp4'])}::text::jsonb, '{}'::jsonb),
      (${lotB}, ${orgB}, 'product', 'Lot B', ${'b-' + lotB}, '100', 'unit', 'sqft', ${JSON.stringify(['https://m.test/b.jpg'])}::text::jsonb, '{}'::jsonb)`;
    await client.unsafe(`
      INSERT INTO product_embeddings (organization_id, product_id, kind, embedding, model) VALUES
      ('${orgA}', '${lotA}', 'image', '${vec(1)}', 'gemini-embedding-2'),
      ('${orgB}', '${lotB}', 'image', '${vec(1)}', 'gemini-embedding-2')`);
    await client.unsafe(
      `CREATE ROLE ${role} NOLOGIN; GRANT USAGE ON SCHEMA public TO ${role}; GRANT SELECT, INSERT, UPDATE ON discovery_media_jobs TO ${role}`,
    );
  });

  afterAll(async () => {
    await client`DELETE FROM discovery_media_jobs WHERE organization_id IN (${orgA}, ${orgB})`;
    await client`DELETE FROM product_embeddings WHERE organization_id IN (${orgA}, ${orgB})`;
    await client`DELETE FROM products WHERE organization_id IN (${orgA}, ${orgB})`;
    await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB})`;
    await client.unsafe(
      `REVOKE ALL ON discovery_media_jobs FROM ${role}; REVOKE USAGE ON SCHEMA public FROM ${role}; DROP ROLE IF EXISTS ${role}`,
    );
    await client.end();
  });

  it("photo vector search never returns another org's lot, even with an identical vector", async () => {
    const a = await media.searchPhotoVectors(orgA, [arr(1)], 10);
    expect(a.map((h) => h.productId)).toEqual([lotA]);
    const b = await media.searchPhotoVectors(orgB, [arr(1)], 10);
    expect(b.map((h) => h.productId)).toEqual([lotB]);
  });

  it('product video run: frames become vframe vectors with the model recorded; resumable job; org-scoped', async () => {
    videos.videoLoader = async () => ({ bytes: clip, mimeType: 'video/mp4' });
    const est = await videos.estimate(orgA);
    expect(est).toMatchObject({ lots: 1, videos: 1, frameVectors: 3 });
    expect(await videos.estimate(orgB)).toMatchObject({ lots: 0 });

    const dry = await videos.start(
      orgA,
      { userId: null, role: 'owner', via: 'web' },
      { dryRun: true },
    );
    expect(dry).toMatchObject({ status: 'done', dryRun: true, total: 1 });
    expect(aiCore.generateMultimodalEmbedding).not.toHaveBeenCalled();

    await expect(
      videos.start(orgA, { userId: null, role: 'agent', via: 'web' }, {}),
    ).rejects.toThrow(/owner or admin/);
    const job = await videos.start(
      orgA,
      { userId: null, role: 'owner', via: 'web' },
      { budgetUsd: 1 },
    );
    await videos.waitFor(job.id);
    const done = await videos.get(orgA, job.id);
    expect(done).toMatchObject({
      status: 'done',
      processed: 1,
      failed: 0,
      remaining: 0,
    });
    expect((done.summary as any).frameVectors).toBe(3);
    const rows =
      await client`SELECT kind, model, model_version, image_url FROM product_embeddings WHERE product_id = ${lotA} AND kind LIKE 'vframe:%' ORDER BY kind`;
    expect(rows.map((r) => r.kind)).toEqual([
      'vframe:0:0',
      'vframe:0:1',
      'vframe:0:2',
    ]);
    expect(
      rows.every(
        (r) =>
          r.model === 'gemini-embedding-2' &&
          r.model_version === 'f2' &&
          /a\.mp4#t=/.test(String(r.image_url)),
      ),
    ).toBe(true);
    // A frame vector is found by the media search (kind vframe), never by another org.
    const hits = await media.searchPhotoVectors(orgA, [arr(7)], 5);
    expect(hits[0]).toMatchObject({
      productId: lotA,
      kind: expect.stringMatching(/^vframe:/),
    });
    // Running again replaces, never duplicates.
    await videos.indexLot(orgA, lotA, 2, false);
    const again =
      await client`SELECT count(*)::int AS n FROM product_embeddings WHERE product_id = ${lotA} AND kind LIKE 'vframe:%'`;
    expect(again[0].n).toBe(2);
    // Org B cannot read org A's run.
    await expect(videos.get(orgB, job.id)).rejects.toThrow(/not found/i);
    expect((await videos.list(orgB)).length).toBe(0);
  });

  it("row-level security hides another org's jobs from a non-superuser role", async () => {
    await repo.create(orgA, { kind: VIDEO_INDEX_KIND, status: 'done' });
    const seen = await client.begin(async (tx: any) => {
      await tx.unsafe(`SET LOCAL ROLE ${role}`);
      const none =
        await tx`SELECT count(*)::int AS n FROM discovery_media_jobs WHERE organization_id = ${orgA}`;
      await tx`select set_config('app.current_org_id', ${orgB}, true)`;
      const other =
        await tx`SELECT count(*)::int AS n FROM discovery_media_jobs WHERE organization_id = ${orgA}`;
      await tx`select set_config('app.current_org_id', ${orgA}, true)`;
      const own =
        await tx`SELECT count(*)::int AS n FROM discovery_media_jobs WHERE organization_id = ${orgA}`;
      return [none[0].n, other[0].n, own[0].n];
    });
    expect(seen[0]).toBe(0);
    expect(seen[1]).toBe(0);
    expect(seen[2]).toBeGreaterThan(0);
  });
});
