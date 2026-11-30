import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import * as schema from '../../core/database/schema/index.js';
import { VideoCaptionsService } from './video-captions.service.js';

// Needs a migrated scratch/local DB (STATUS_TEST_DATABASE_URL). Storage, AI and the renderer are fakes.
const url = process.env.STATUS_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('Animated captions (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const queue = { add: jest.fn(async () => undefined) };
  const storage = { readObject: async () => null };
  const realFetch = global.fetch;
  const svc = new VideoCaptionsService(
    { db } as any,
    storage as any,
    { workDir: async () => '/tmp/never-used-by-this-spec', cleanup: async () => undefined } as any,
    {} as any,
    {} as any,
    {} as any,
    queue as any,
  );
  const owner = { userId: null, role: 'owner' };

  /** A finished HeyGen video with its saved MP4 (manual and Auto plan videos look the same). */
  async function heygenVideo(script = 'Namaste ji, yeh tile sirf 500 rupaye mein hai.', seconds = 12) {
    const materialId = randomUUID();
    await db.insert(schema.marketingMaterials).values({
      id: materialId, organizationId: orgId, name: 'Tile', description: script, mediaType: 'video',
      url: 'https://cdn.test/v.mp4', storageKey: 'k/v.mp4', tags: ['heygen', 'avatar-video', '9:16'],
    } as any);
    const [row] = await db.insert(schema.marketingVideos).values({
      organizationId: orgId, template: 'heygen', aspect: '9:16', status: 'done', materialId,
      durationSeconds: String(seconds), createdBy: null,
      options: { heygen: { videoId: 'hg', lookId: 'l', title: 'Tile', script, estimatedSeconds: seconds } },
    } as any).returning();
    return row;
  }

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'captions-' + orgId})`;
  });
  afterAll(async () => {
    global.fetch = realFetch;
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
  });
  beforeEach(async () => {
    queue.add.mockClear();
    await client`DELETE FROM video_caption_settings WHERE organization_id = ${orgId}`;
    await client`DELETE FROM marketing_videos WHERE organization_id = ${orgId} AND template = 'heygen_captions'`;
  });

  it('uses the defaults when the org has no settings row', async () => {
    expect(await svc.getSettings(orgId)).toEqual({
      autoCaptions: true, style: 'bold_pop', position: 'bottom', showLogo: true, logoCorner: 'top_right', monthlyLimit: null,
    });
  });

  it('saves settings as a partial update and only for owner/admin', async () => {
    await svc.updateSettings(orgId, owner, { style: 'karaoke', monthlyLimit: 5 });
    await svc.updateSettings(orgId, owner, { position: 'middle', style: undefined, monthlyLimit: undefined });
    expect(await svc.getSettings(orgId)).toMatchObject({ style: 'karaoke', position: 'middle', monthlyLimit: 5, autoCaptions: true });
    await svc.updateSettings(orgId, owner, { monthlyLimit: null });
    expect((await svc.getSettings(orgId)).monthlyLimit).toBeNull();
    await expect(svc.updateSettings(orgId, { userId: null, role: 'agent' }, { style: 'bold_pop' })).rejects.toThrow(/owner or an admin/);
    await expect(svc.updateSettings(orgId, owner, { monthlyLimit: 0 })).rejects.toThrow(/1 to 500/);
    await expect(svc.updateSettings(orgId, owner, { monthlyLimit: 501 })).rejects.toThrow(/1 to 500/);
    await expect(svc.updateSettings(orgId, owner, { style: 'neon' })).rejects.toThrow(/style must be/);
  });

  it('queues a job with the settings as defaults and the script as the text', async () => {
    await svc.updateSettings(orgId, owner, { style: 'clean_line', showLogo: false });
    const src = await heygenVideo();
    const job: any = await svc.request(orgId, null, src.id);
    expect(job.template).toBe('heygen_captions');
    expect(job.status).toBe('queued');
    expect(job.aspect).toBe('9:16');
    expect(job.options.captions).toMatchObject({
      sourceVideoId: src.id, sourceMaterialId: src.materialId, style: 'clean_line', position: 'bottom',
      logo: { show: false, corner: 'top_right' }, text: 'Namaste ji, yeh tile sirf 500 rupaye mein hai.',
    });
    expect(job.options.captions.auto).toBeUndefined();
    expect(queue.add).toHaveBeenCalledWith('captions', { videoId: job.id }, expect.anything());
    // The button works again and again (another copy each time).
    await svc.request(orgId, null, src.id, { style: 'karaoke', text: 'Fixed text here' });
    const rows = await db.select().from(schema.marketingVideos).where(eq(schema.marketingVideos.template, 'heygen_captions'));
    expect(rows.filter((r) => r.organizationId === orgId)).toHaveLength(2);
  });

  it('refuses unfinished videos and videos over 90 seconds', async () => {
    const long = await heygenVideo('word '.repeat(10), 120);
    await expect(svc.request(orgId, null, long.id)).rejects.toThrow(/up to 90 seconds/);
    const [pending] = await db.insert(schema.marketingVideos).values({
      organizationId: orgId, template: 'heygen', aspect: '9:16', status: 'rendering', options: {},
    } as any).returning();
    await expect(svc.request(orgId, null, pending.id)).rejects.toThrow(/finished/);
    await expect(svc.request(orgId, null, randomUUID())).rejects.toThrow(/not found/);
  });

  it('automatic captions: one job per video, nothing when switched off', async () => {
    const a = await heygenVideo();
    const b = await heygenVideo('Doosra video, bilkul naya.');
    const first = await svc.maybeAuto(a as any);
    expect(first).toMatchObject({ template: 'heygen_captions' });
    expect((first as any).options.captions.auto).toBe(true);
    // The poller / a retry calling again never makes a second automatic copy.
    expect(await svc.maybeAuto(a as any)).toBeNull();
    expect(await svc.maybeAuto(b as any)).not.toBeNull();
    expect(queue.add).toHaveBeenCalledTimes(2);

    await svc.updateSettings(orgId, owner, { autoCaptions: false });
    const c = await heygenVideo('Teesra video.');
    expect(await svc.maybeAuto(c as any)).toBeNull();
    expect(queue.add).toHaveBeenCalledTimes(2);
  });

  it('monthly limit: counts done jobs only, stops automatic quietly and the button loudly; no limit never stops', async () => {
    const src = await heygenVideo();
    await svc.updateSettings(orgId, owner, { monthlyLimit: 2 });
    const mk = (status: string) =>
      db.insert(schema.marketingVideos).values({
        organizationId: orgId, template: 'heygen_captions', aspect: '9:16', status, finishedAt: new Date(), options: {},
      } as any);
    await mk('failed');
    await mk('done');
    expect((await svc.settingsWithUsage(orgId)).usageThisMonth).toBe(1);
    expect(await svc.request(orgId, null, src.id)).toBeTruthy(); // 1 of 2 used
    // That job is still on the way: it counts, so a second request at once can't pass the limit.
    await expect(svc.request(orgId, null, src.id)).rejects.toThrow(/Monthly caption limit reached/);

    await mk('done');
    expect((await svc.settingsWithUsage(orgId)).usageThisMonth).toBe(2);
    await expect(svc.request(orgId, null, src.id)).rejects.toThrow(/Monthly caption limit reached/);
    expect(await svc.maybeAuto(src as any)).toBeNull();

    await svc.updateSettings(orgId, owner, { monthlyLimit: null });
    expect(await svc.request(orgId, null, src.id)).toBeTruthy();
  });

  it('make again reuses the word timings already heard (no new AI call)', async () => {
    const src = await heygenVideo();
    const words = [{ w: 'namaste', start: 0.1, end: 0.5 }];
    await db.insert(schema.marketingVideos).values({
      organizationId: orgId, template: 'heygen_captions', aspect: '9:16', status: 'done',
      options: { captions: { sourceVideoId: src.id, sourceMaterialId: src.materialId, style: 'bold_pop', position: 'bottom', logo: { show: true, corner: 'top_right' }, text: 'x', words } },
    } as any);
    const again: any = await svc.request(orgId, null, src.id, { style: 'karaoke', text: 'Namaste ji, fixed words' });
    expect(again.options.captions.words).toEqual(words);
    const other = await heygenVideo('Alag video.');
    const fresh: any = await svc.request(orgId, null, other.id);
    expect(fresh.options.captions.words).toBeUndefined();
  });

  it('a job whose video file cannot be loaded fails with a plain reason', async () => {
    const src = await heygenVideo();
    const job: any = await svc.request(orgId, null, src.id);
    global.fetch = (async () => new Response('nope', { status: 404 })) as any;
    await svc.process(job.id);
    const [row] = await db.select().from(schema.marketingVideos).where(eq(schema.marketingVideos.id, job.id));
    expect(row.status).toBe('failed');
    expect(row.error).toBe('The video file could not be loaded.');
    // A queued job is only ever taken once.
    await svc.process(job.id);
  });
});
