import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, asc, eq } from 'drizzle-orm';
import * as schema from '../../core/database/schema/index.js';
import { HeygenVideosService } from './heygen-videos.service.js';
import { WhatsappStatusService } from '../whatsapp-status/whatsapp-status.service.js';

// Needs a migrated scratch/local DB (STATUS_TEST_DATABASE_URL). HeyGen, storage and Evolution are fakes.
const url = process.env.STATUS_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('HeyGen videos + Status priority (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const instanceId = randomUUID();
  const photo = randomUUID();
  const calls: Array<{ tool: string; args: any }> = [];
  let videoStatus = 'processing';
  let settings: Record<string, unknown> = { monthlyMinuteCap: 1 };

  const mcp = {
    connection: async () => ({ status: 'active', enabled: true, settings }),
    toolSchema: async (_o: string, _p: string, tool: string) =>
      tool === 'create_video_from_avatar'
        ? { properties: { avatar_id: {}, script: {}, voice_id: {}, aspect_ratio: {}, resolution: {}, title: {} }, required: ['avatar_id'] }
        : null,
    callTool: async (_o: string, _p: string, tool: string, args: any) => {
      calls.push({ tool, args });
      if (tool === 'create_video_from_avatar') {
        return { content: [{ type: 'text', text: JSON.stringify({ data: { video_id: 'hg-1', status: 'waiting' } }) }] };
      }
      if (tool === 'get_video') {
        return { structuredContent: { status: videoStatus, video_url: 'https://heygen.test/v.mp4', duration: 12.4 } };
      }
      return { structuredContent: {} };
    },
  };
  const uploads: string[] = [];
  const storage = {
    buildObjectKey: (...parts: string[]) => parts.join('/'),
    buildUniqueFileName: (name: string) => `u-${name}`,
    uploadBuffer: async (key: string) => {
      uploads.push(key);
      return { key, publicUrl: `https://cdn.test/${key}` };
    },
    getPublicUrl: (key: string) => `https://cdn.test/${key}`,
    signedDownloadUrl: async (key: string) => `https://signed.test/${key}`,
  };
  const redis = { get: async () => null, set: async () => 'OK', setIfNotExists: async () => true, del: async () => 1 };
  const aiCalls: any[] = [];
  const ai = {
    generateStructured: jest.fn(async (_o: string, op: string, prompt: string) => {
      aiCalls.push({ op, prompt });
      // First answer invents a price; the rewrite drops it.
      return aiCalls.length === 1
        ? { title: 'New lot', script: 'Namaste! Naya lot aaya hai, sirf 199 mein. Aaj hi aaiye.' }
        : { title: 'New lot', script: 'Namaste! Naya lot aaya hai. Aaj hi showroom aaiye.' };
    }),
  };
  const marketing = { assertBudget: jest.fn(async () => undefined) };
  const captions = { maybeAuto: jest.fn(async () => null) };
  const heygen = new HeygenVideosService({ db } as any, redis as any, storage as any, mcp as any, ai as any, marketing as any, captions as any);
  const sent: any[] = [];
  const evolution = { contactJids: async (): Promise<string[]> => [], sendStatus: async (_i: string, payload: any) => (sent.push(payload), { key: { id: `S${sent.length}` } }) };
  const social = { listChannels: jest.fn(async () => []), createAutoPost: jest.fn(async () => null) };
  const status = new WhatsappStatusService({ db } as any, storage as any, evolution as any, social as any, {} as any);
  const owner = { userId: null, role: 'owner' };
  const realFetch = global.fetch;

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'heygen-' + orgId})`;
    await client`INSERT INTO whatsapp_instances (id, organization_id, name, provider, provider_instance_id, status)
      VALUES (${instanceId}, ${orgId}, 'Shop', 'evolution', ${'hg-test-' + instanceId}, 'CONNECTED')`;
    await db.insert(schema.marketingMaterials).values({
      id: photo, organizationId: orgId, name: 'Makrana White', description: 'Fresh lot', mediaType: 'image',
      url: 'https://cdn.test/a.jpg', storageKey: 'k/a.jpg', tags: ['marble'],
    } as any);
    global.fetch = (async () =>
      new Response(Buffer.from('fake-mp4'), { status: 200, headers: { 'content-length': '8' } })) as any;
  });

  afterAll(async () => {
    global.fetch = realFetch;
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
  });

  it('checks the monthly limit, makes the video and saves it into Marketing Materials', async () => {
    const long = Array.from({ length: 200 }, () => 'word').join(' '); // ~80 s > 1 min cap
    await expect(heygen.create(orgId, owner, { lookId: 'look1', script: long })).rejects.toThrow(/monthly limit/);

    settings = { monthlyMinuteCap: null };
    const dry = await heygen.create(orgId, owner, { lookId: 'look1', script: 'Namaste ji, naya lot aaya hai', dryRun: true });
    expect(dry).toMatchObject({ dryRun: true, estimatedSeconds: 3 });
    expect(calls).toHaveLength(0);

    const made: any = await heygen.create(orgId, owner, { lookId: 'look1', script: 'Namaste ji, naya lot aaya hai', aspect: '9:16', title: 'New lot' });
    expect(calls[0]).toEqual({
      tool: 'create_video_from_avatar',
      args: { avatar_id: 'look1', script: 'Namaste ji, naya lot aaya hai', aspect_ratio: '9:16', resolution: '1080p', title: 'New lot' },
    });
    expect(made.video.status).toBe('rendering');

    await expect(heygen.create(orgId, { userId: null, role: 'agent' }, { lookId: 'l', script: 'x' })).rejects.toThrow(/owner or an admin/);

    // Still processing: nothing saved yet.
    await db.update(schema.marketingVideos).set({ updatedAt: new Date(Date.now() - 60_000) }).where(eq(schema.marketingVideos.id, made.video.id));
    await heygen.pollRendering();
    let [row] = await db.select().from(schema.marketingVideos).where(eq(schema.marketingVideos.id, made.video.id));
    expect(row.status).toBe('rendering');

    videoStatus = 'completed';
    await db.update(schema.marketingVideos).set({ updatedAt: new Date(Date.now() - 60_000) }).where(eq(schema.marketingVideos.id, made.video.id));
    await heygen.pollRendering();
    [row] = await db.select().from(schema.marketingVideos).where(eq(schema.marketingVideos.id, made.video.id));
    expect(row.status).toBe('done');
    expect(Number(row.durationSeconds)).toBeCloseTo(12.4);
    const [mat] = await db.select().from(schema.marketingMaterials).where(eq(schema.marketingMaterials.id, row.materialId!));
    expect(mat).toMatchObject({ name: 'New lot', mediaType: 'video' });
    expect(mat.tags).toContain('heygen');
    // The poller hands the finished video to the automatic captions hook exactly once.
    expect(captions.maybeAuto).toHaveBeenCalledTimes(1);
    expect(captions.maybeAuto).toHaveBeenCalledWith(expect.objectContaining({ id: made.video.id, organizationId: orgId }));
  });

  it('puts a fresh HeyGen video on the next Status slot, then goes back to photos', async () => {
    const plan = await status.savePlan(orgId, null, instanceId, { enabled: true, times: ['00:00', '08:00', '16:00'] });
    const nextSlot = async () => {
      const [slot] = await db
        .select()
        .from(schema.whatsappStatusPosts)
        .where(and(eq(schema.whatsappStatusPosts.planId, plan.id), eq(schema.whatsappStatusPosts.status, 'scheduled')))
        .orderBy(asc(schema.whatsappStatusPosts.scheduledAt))
        .limit(1);
      await db.update(schema.whatsappStatusPosts).set({ scheduledAt: new Date(Date.now() - 60_000) }).where(eq(schema.whatsappStatusPosts.id, slot.id));
      for (const id of await status.claimDue(10)) await status.postOne(id);
      return sent[sent.length - 1];
    };
    const first = await nextSlot();
    expect(first).toMatchObject({ type: 'video', caption: 'New lot' });
    const second = await nextSlot();
    expect(second).toMatchObject({ type: 'image', content: 'https://signed.test/k/a.jpg' });

    // Switched off: the plan's own rotation (here photos only); with it on, a fresh video skips
    // the plan's tag/type filter.
    await status.savePlan(orgId, null, instanceId, { prioritizeHeygen: false, mediaTypes: ['image'] });
    const [vid] = await db.select().from(schema.marketingMaterials).where(eq(schema.marketingMaterials.name, 'New lot'));
    await db.update(schema.marketingMaterials).set({ createdAt: new Date() }).where(eq(schema.marketingMaterials.id, vid.id));
    await db.delete(schema.whatsappStatusPosts).where(and(eq(schema.whatsappStatusPosts.materialId, vid.id)));
    const third = await nextSlot();
    expect(third.type).toBe('image');
    await status.savePlan(orgId, null, instanceId, { prioritizeHeygen: true, mediaTypes: ['image', 'video'] });
    const fourth = await nextSlot();
    expect(fourth.type).toBe('video');
  });

  it('posts the captioned copy of a HeyGen video, never the original next to it', async () => {
    const plan = await status.savePlan(orgId, null, instanceId, { prioritizeHeygen: true, mediaTypes: ['image', 'video'] });
    // Fresh slots: the earlier test used up the first ones (and its posts would hide them).
    await db.delete(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.planId, plan.id));
    await status.syncAllPlans();
    // Earlier videos are out of the 24 h window, so only this test's pair is fresh.
    await db.update(schema.marketingMaterials).set({ createdAt: new Date(Date.now() - 3 * 86_400_000) }).where(eq(schema.marketingMaterials.organizationId, orgId));
    const mkVideo = async (name: string) => {
      const [m] = await db.insert(schema.marketingMaterials).values({
        organizationId: orgId, name, mediaType: 'video', url: `https://cdn.test/${name}.mp4`, storageKey: `k/${name}.mp4`,
        tags: name.includes('captions') ? ['heygen', 'captions'] : ['heygen', 'avatar-video'],
      } as any).returning();
      return m;
    };
    const original = await mkVideo('Copy test');
    const copy = await mkVideo('Copy test (captions)');
    await db.insert(schema.marketingVideos).values({
      organizationId: orgId, template: 'heygen_captions', aspect: '9:16', status: 'done', materialId: copy.id,
      options: { captions: { sourceVideoId: randomUUID(), sourceMaterialId: original.id, style: 'bold_pop', position: 'bottom', logo: { show: true, corner: 'top_right' }, text: 'x' } },
    } as any);
    const nextSlot = async () => {
      const [slot] = await db.select().from(schema.whatsappStatusPosts)
        .where(and(eq(schema.whatsappStatusPosts.planId, plan.id), eq(schema.whatsappStatusPosts.status, 'scheduled')))
        .orderBy(asc(schema.whatsappStatusPosts.scheduledAt)).limit(1);
      await db.update(schema.whatsappStatusPosts).set({ scheduledAt: new Date(Date.now() - 60_000) }).where(eq(schema.whatsappStatusPosts.id, slot.id));
      for (const id of await status.claimDue(10)) await status.postOne(id);
      const [done] = await db.select().from(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.id, slot.id));
      return done;
    };
    const first = await nextSlot();
    expect(first.materialId).toBe(copy.id);
    // The pair is now done: neither is posted again by the HeyGen-first rule or the rotation.
    for (let i = 0; i < 2; i++) {
      const next = await nextSlot();
      expect(next.materialId).not.toBe(original.id);
      expect(next.materialId).not.toBe(copy.id);
    }
  });

  it('writes a grounded script and rewrites one that invents a number', async () => {
    const out = await heygen.writeScript(orgId, { idea: 'New lot arrived, invite to showroom', language: 'hinglish', seconds: 15 });
    expect(marketing.assertBudget).toHaveBeenCalledWith(orgId);
    expect(aiCalls[0].op).toBe('marketing_video_script');
    expect(aiCalls[1].prompt).toMatch(/Remove these numbers.*199/);
    expect(out).toMatchObject({ script: 'Namaste! Naya lot aaya hai. Aaj hi showroom aaiye.', unverifiedNumbers: [], targetSeconds: 15 });
    await expect(heygen.writeScript(orgId, {})).rejects.toThrow(/Pick a product/);
  });
});
