import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import * as schema from '../../core/database/schema/index.js';
import { VideoDesignService } from './video-design.service.js';
import { VideosService, formatPhone } from './videos.service.js';
import { VideoRendererService } from './video-renderer.service.js';
import { HyperframesRendererService } from './hyperframes-renderer.service.js';

// Needs a fully migrated scratch DB (VIDEOS_TEST_DATABASE_URL). The full render case also needs
// VIDEO_RENDER_TEST=1 and NODE_OPTIONS=--experimental-vm-modules (see video-renderer.render.spec).
const url = process.env.VIDEOS_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
const itRender = process.env.VIDEO_RENDER_TEST === '1' ? it : it.skip;

describeDb('VideosService (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const uploads = new Map<string, Buffer>();
  const storage = {
    getPublicUrl: (key: string) => `https://cdn.test/${key}`,
    buildObjectKey: (...parts: string[]) => parts.join('/'),
    buildUniqueFileName: (name: string) => `u-${name}`,
    uploadBuffer: (key: string, buf: Buffer) => {
      uploads.set(key, buf);
      return Promise.resolve({ key, publicUrl: `https://cdn.test/${key}` });
    },
  };
  const queue = { add: jest.fn().mockResolvedValue({}) };
  const renderer = new VideoRendererService();
  const videos = new VideosService(
    { db } as any,
    storage as any,
    renderer,
    queue as any,
    new HyperframesRendererService(),
    new VideoDesignService({ db } as any),
  );

  const orgId = randomUUID();
  const emptyOrgId = randomUUID();
  const assets = mkdtempSync(join(tmpdir(), 'video-db-'));
  let photoDataUrl = '';

  beforeAll(async () => {
    const photo = join(assets, 'p.jpg');
    execFileSync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=1200x900',
      '-frames:v',
      '1',
      photo,
    ]);
    photoDataUrl = `data:image/jpeg;base64,${readFileSync(photo).toString('base64')}`;
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'video-' + orgId}), (${emptyOrgId}, 'glow-salon')`;
    await client`INSERT INTO business_profiles (organization_id, company_name, description)
      VALUES (${orgId}, 'Stone Studio', 'Marble and granite showroom in Kishangarh since 1998.')`;
    await client`INSERT INTO products (organization_id, type, name, slug, base_price, pricing_type, unit, images, description) VALUES
      (${orgId}, 'product', 'Statuario Marble', ${'s-' + orgId}, 450, 'unit', 'sqft', ${JSON.stringify([photoDataUrl])}::jsonb, 'Italian white'),
      (${orgId}, 'product', 'Black Galaxy', ${'g-' + orgId}, 180, 'unit', 'sqft', '[]'::jsonb, 'Gold flecks')`;
    await client`INSERT INTO testimonials (organization_id, title, content) VALUES (${orgId}, 'Mehta family', 'Perfect finish, installed in two days.')`;
    await client`INSERT INTO marketing_materials (organization_id, name, description, media_type, url) VALUES
      (${orgId}, 'Showroom', 'Our floor', 'image', ${photoDataUrl}), (${orgId}, 'Quarry', '', 'image', ${photoDataUrl})`;
    await client`INSERT INTO whatsapp_instances (organization_id, name, phone_number, provider_instance_id)
      VALUES (${orgId}, 'Main', '+91 98290 12345', ${'v-' + orgId})`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgId}, ${emptyOrgId})`;
    await client.end();
    rmSync(assets, { recursive: true, force: true });
  });

  it('formats phone numbers for the end card', () => {
    expect(formatPhone('919829012345')).toBe('+91 98290 12345');
    expect(formatPhone('971501234567')).toBe('+971501234567');
  });

  it('plans every template from the org’s data, with a WhatsApp end card', async () => {
    const spotlight = await videos.planScenes(orgId, 'product_spotlight', {});
    expect(spotlight.scenes.map((s) => s.overlay.layout)).toEqual([
      'product',
      'product',
      'outro',
    ]);
    expect(spotlight.scenes[0]).toMatchObject({
      imageUrl: photoDataUrl,
      overlay: { title: 'Statuario Marble', price: 'INR 450 / sqft' },
    });
    expect(spotlight.scenes[1].imageUrl).toBeUndefined(); // no photo → brand-colour card
    expect(spotlight.scenes[2].overlay).toMatchObject({
      title: 'Stone Studio',
      subtitle: 'Chat with us on WhatsApp',
      footer: 'WhatsApp +91 98290 12345',
    });

    const arrivals = await videos.planScenes(orgId, 'new_arrivals', {
      headline: 'Fresh this week',
    });
    expect(arrivals.scenes[0].overlay).toMatchObject({
      layout: 'intro',
      title: 'Fresh this week',
    });

    const quote = await videos.planScenes(orgId, 'testimonial', {});
    expect(quote.scenes[0].overlay).toMatchObject({
      layout: 'quote',
      subtitle: 'Mehta family',
    });

    await expect(videos.planScenes(orgId, 'offer', {})).rejects.toThrow(
      'Write the offer',
    );
    const offer = await videos.planScenes(orgId, 'offer', {
      headline: '10% off granite this weekend',
    });
    expect(offer.scenes[0].overlay).toMatchObject({
      layout: 'offer',
      title: '10% off granite this weekend',
    });

    const show = await videos.planScenes(orgId, 'showcase', {});
    expect(show.scenes.map((s) => s.overlay.layout)).toEqual([
      'intro',
      'caption',
      'caption',
      'outro',
    ]);
    expect(show.scenes[0].overlay.subtitle).toBe(
      'Marble and granite showroom in Kishangarh since 1998.',
    );
  });

  it('tells an org without the data what to add', async () => {
    await expect(
      videos.create(emptyOrgId, null, {
        template: 'product_spotlight',
        aspect: '9:16',
      }),
    ).rejects.toThrow('Add products');
    await expect(
      videos.create(emptyOrgId, null, {
        template: 'testimonial',
        aspect: '9:16',
      }),
    ).rejects.toThrow('testimonial');
    await expect(
      videos.create(emptyOrgId, null, { template: 'showcase', aspect: '9:16' }),
    ).rejects.toThrow('Add photos');
    await expect(
      videos.create(emptyOrgId, null, { template: 'nope', aspect: '9:16' }),
    ).rejects.toThrow('Unknown');
    await expect(
      videos.create(orgId, null, { template: 'showcase', aspect: '3:2' }),
    ).rejects.toThrow('Aspect must be one of');
    await expect(videos.planScenes(orgId, 'catalogue', {})).rejects.toThrow(
      'at least 2 products with photos',
    );
    await expect(videos.planScenes(orgId, 'before_after', {})).rejects.toThrow(
      'Pick two photos',
    );
    const brandless = await videos.planScenes(emptyOrgId, 'offer', {
      headline: 'Diwali offer',
    });
    expect(brandless.scenes[brandless.scenes.length - 1].overlay).toMatchObject(
      { title: 'Glow Salon', subtitle: 'Message us today' },
    );
  });

  it('plans a before/after pair from two picked photos, and drops the end card when asked', async () => {
    const photos = await db
      .select({ id: schema.marketingMaterials.id })
      .from(schema.marketingMaterials)
      .where(eq(schema.marketingMaterials.organizationId, orgId));
    const plan = await videos.planScenes(orgId, 'before_after', {
      materialIds: photos.map((p) => p.id),
      headline: 'Old floor, new floor',
    });
    expect(plan.scenes.map((s) => s.kind ?? s.overlay.layout)).toEqual([
      'compare',
      'outro',
    ]);
    expect(plan.scenes[0].imageUrls).toEqual([photoDataUrl, photoDataUrl]);

    const noEnd = await videos.planScenes(orgId, 'showcase', {
      outro: false,
    });
    expect(noEnd.scenes.some((s) => s.overlay.layout === 'outro')).toBe(false);
  });

  it('previews a composition without rendering or queueing', async () => {
    queue.add.mockClear();
    const preview = await videos.preview(orgId, {
      template: 'product_spotlight',
      aspect: '4:5',
      options: { secondsPerScene: 2, style: 'elegant', showPrice: false },
    });
    expect(preview.durationSeconds).toBeCloseTo(6.5, 1);
    expect(preview.width).toBe(1080);
    expect(preview.height).toBe(1350);
    expect(preview.html).toContain('window.__timelines["main"]');
    expect(preview.html).not.toContain('INR 450');
    expect(preview.html).not.toMatch(/<script src=/); // GSAP inline, no CDN
    expect(queue.add).not.toHaveBeenCalled();
  });

  itRender(
    'renders a queued job into a library video, once',
    async () => {
      const job = await videos.create(orgId, null, {
        template: 'product_spotlight',
        aspect: '1:1',
        // Extra tags are cleaned (no spaces / symbols); the library name can be set.
        options: { secondsPerScene: 2, extraTags: ['new-stock', 'bad tag!'], materialName: 'New stock: Makrana' },
      });
      expect(job.status).toBe('queued');
      expect(job.options).toMatchObject({ extraTags: ['new-stock'], materialName: 'New stock: Makrana' });
      expect(queue.add).toHaveBeenCalledWith(
        'render',
        { videoId: job.id },
        expect.objectContaining({ jobId: `video-${job.id}` }),
      );

      await Promise.all([videos.process(job.id), videos.process(job.id)]); // second call is a no-op
      const [row] = await db
        .select()
        .from(schema.marketingVideos)
        .where(eq(schema.marketingVideos.id, job.id));
      expect(row).toMatchObject({ status: 'done', sceneCount: 3, error: null });
      expect(Number(row.durationSeconds)).toBeCloseTo(6.5, 1); // 2 + 2 + 3.5 − 2 × 0.5
      const [material] = await db
        .select()
        .from(schema.marketingMaterials)
        .where(eq(schema.marketingMaterials.id, row.materialId!));
      expect(material).toMatchObject({
        mediaType: 'video',
        mimeType: 'video/mp4',
        name: 'New stock: Makrana',
        tags: ['auto-video', 'product_spotlight', '1:1', 'new-stock'],
      });
      expect(uploads.get(material.storageKey!)!.subarray(4, 8).toString()).toBe(
        'ftyp',
      ); // an MP4

      const listed = await videos.list(orgId);
      expect(listed[0]).toMatchObject({
        id: job.id,
        status: 'done',
        url: material.url,
        durationSeconds: 6.5,
      });
      await videos.remove(orgId, job.id);
      expect(
        await db
          .select()
          .from(schema.marketingMaterials)
          .where(eq(schema.marketingMaterials.id, material.id)),
      ).toHaveLength(1);
    },
    120_000,
  );

  it('fails stuck renders so they can be retried', async () => {
    const [row] = await db
      .insert(schema.marketingVideos)
      .values({
        organizationId: orgId,
        template: 'showcase',
        aspect: '9:16',
        status: 'rendering',
        updatedAt: new Date(Date.now() - 3_600_000),
      })
      .returning();
    expect(await videos.failStaleRenders()).toBeGreaterThanOrEqual(1);
    const retried = await videos.retry(orgId, row.id);
    expect(retried.status).toBe('queued');
    await expect(videos.retry(orgId, row.id)).rejects.toThrow('Only failed');
  });
});
