import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, asc, eq } from 'drizzle-orm';
import * as schema from '../../core/database/schema/index.js';
import { WhatsappStatusService } from './whatsapp-status.service.js';
import { StatusRepliesService } from '../evolution/services/status-replies.service.js';

// Needs a migrated scratch/local DB (STATUS_TEST_DATABASE_URL). Evolution is faked: nothing is posted.
const url = process.env.STATUS_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('WhatsApp Status planner (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const sent: any[] = [];
  const evolution = {
    sendStatus: jest.fn(async (instance: string, payload: any) => {
      sent.push({ instance, payload });
      return { key: { id: `ST-${sent.length}`, remoteJid: 'status@broadcast', fromMe: true } };
    }),
    // No chat list → the old "all contacts" payload (the checks below expect it).
    contactJids: jest.fn(async (): Promise<string[]> => []),
  };
  const storage = { signedDownloadUrl: jest.fn(async (key: string) => `https://signed.test/${key}`) };
  const social = { listChannels: jest.fn(async () => []), createAutoPost: jest.fn(async () => null) };
  const videos = { create: jest.fn(async () => ({ id: randomUUID() })) };
  const service = new WhatsappStatusService({ db } as any, storage as any, evolution as any, social as any, videos as any);
  const replies = new StatusRepliesService({ db } as any);

  const orgId = randomUUID();
  const instanceId = randomUUID();
  const providerInstanceId = `status-test-${instanceId}`;
  const photoA = randomUUID();
  const photoB = randomUUID();

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'status-' + orgId})`;
    await client`INSERT INTO whatsapp_instances (id, organization_id, name, provider, provider_instance_id, status)
      VALUES (${instanceId}, ${orgId}, 'Shop', 'evolution', ${providerInstanceId}, 'CONNECTED')`;
    await db.insert(schema.marketingMaterials).values([
      { id: photoA, organizationId: orgId, name: 'Makrana White', description: 'Fresh lot', mediaType: 'image', url: 'https://cdn.test/a.jpg', storageKey: 'k/a.jpg', tags: ['marble'], createdAt: new Date(Date.now() - 2 * 86400_000) },
      { id: photoB, organizationId: orgId, name: 'Black Galaxy', description: '', mediaType: 'image', url: 'https://cdn.test/b.jpg', storageKey: 'k/b.jpg', tags: ['granite'], createdAt: new Date(Date.now() - 86400_000) },
    ] as any);
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
  });

  const due = async (planId: string) => {
    // Pretend a plan slot's time has come.
    const [slot] = await db
      .select()
      .from(schema.whatsappStatusPosts)
      .where(
        and(
          eq(schema.whatsappStatusPosts.planId, planId),
          eq(schema.whatsappStatusPosts.status, 'scheduled'),
        ),
      )
      .orderBy(asc(schema.whatsappStatusPosts.scheduledAt))
      .limit(1);
    await db
      .update(schema.whatsappStatusPosts)
      .set({ scheduledAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.whatsappStatusPosts.id, slot.id));
    return slot.id;
  };

  it('posts plan slots from the library in rotation and records replies', async () => {
    const plan = await service.savePlan(orgId, null, instanceId, {
      enabled: true,
      times: ['00:00', '04:00', '06:00', '12:00', '18:00'],
      captionMode: 'name',
    });

    const first = await due(plan.id);
    const claimed = await service.claimDue(10);
    expect(claimed).toContain(first);
    for (const id of claimed) await service.postOne(id);
    expect(sent[0]).toEqual({
      instance: providerInstanceId,
      payload: { type: 'image', content: 'https://signed.test/k/a.jpg', caption: 'Makrana White', allContacts: true },
    });
    const [posted] = await db.select().from(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.id, first));
    expect(posted.status).toBe('posted');
    expect(posted.providerMessageId).toBe('ST-1');
    expect(posted.materialId).toBe(photoA);

    // Next slot rotates to the photo this number hasn't posted yet.
    const second = await due(plan.id);
    for (const id of await service.claimDue(10)) await service.postOne(id);
    const [p2] = await db.select().from(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.id, second));
    expect(p2.materialId).toBe(photoB);
    // With a contact list, the status goes to everyone in parts of 1,000: nobody twice, nobody missed.
    const contacts = Array.from({ length: 2500 }, (_, i) => `9198${String(i).padStart(8, '0')}@s.whatsapp.net`);
    evolution.contactJids.mockResolvedValue(contacts);
    const big = await due(plan.id);
    const before = sent.length;
    for (const id of await service.claimDue(10)) await service.postOne(id);
    const ago = () =>
      db.update(schema.whatsappStatusPosts).set({ updatedAt: new Date(Date.now() - 60_000) }).where(eq(schema.whatsappStatusPosts.id, big));
    await ago();
    await service.continueChunks();
    await ago();
    await service.continueChunks();
    await ago();
    await service.continueChunks(); // nothing left: no fourth send
    const parts = sent.slice(before).map((x) => x.payload);
    expect(parts).toHaveLength(3);
    expect(parts.map((x) => x.statusJidList.length)).toEqual([1000, 1000, 500]);
    expect(new Set(parts.flatMap((x) => x.statusJidList)).size).toBe(2500);
    expect(parts.every((x) => x.allContacts === false && x.content === parts[0].content)).toBe(true);
    const [bigRow] = await db.select().from(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.id, big));
    expect(bigRow).toMatchObject({ status: 'posted', audienceTotal: 2500, audienceSent: 2500 });
    expect(bigRow.providerMessageIds).toHaveLength(3);
    evolution.contactJids.mockResolvedValue([]);

    // A customer replies to the first status.
    await replies.recordFromInbound(
      orgId,
      {
        providerInstanceId,
        customerPhone: '919812345678',
        customerName: 'Ramesh',
        content: 'Price?',
        fromMe: false,
        extraMetadata: { statusReply: { statusMessageId: 'ST-1', quotedType: 'image' } },
      } as any,
      { message: { id: randomUUID() }, conversation: { id: randomUUID(), activeLeadId: null } },
    );
    const list = await service.listReplies(orgId, {});
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ statusPostId: first, content: 'Price?', materialName: 'Makrana White' });
    const [after] = await db.select().from(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.id, first));
    expect(after.replyCount).toBe(1);
  });

  it('only rotates through the plan tags and fails clearly when nothing matches', async () => {
    const plan = await service.savePlan(orgId, null, instanceId, { materialTags: ['onyx'] });
    const id = await due(plan.id);
    for (const c of await service.claimDue(10)) await service.postOne(c);
    const [row] = await db.select().from(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.id, id));
    expect(row.status).toBe('failed');
    expect(row.error).toMatch(/Nothing to post/);
  });

  it('skips a slot once the plan is switched off and marks long-missed slots skipped', async () => {
    const plan = await service.savePlan(orgId, null, instanceId, { materialTags: [] });
    const id = await due(plan.id);
    await db
      .update(schema.whatsappStatusPlans)
      .set({ enabled: false })
      .where(eq(schema.whatsappStatusPlans.id, plan.id));
    for (const c of await service.claimDue(10)) await service.postOne(c);
    const [row] = await db.select().from(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.id, id));
    expect(row.status).toBe('skipped');

    // Booked for later (a "now" post would be sent right away), then the server misses its time.
    const manual = await service.addPost(orgId, null, {
      whatsappInstanceId: instanceId,
      type: 'text',
      text: 'Old',
      scheduledAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
    await db
      .update(schema.whatsappStatusPosts)
      .set({ scheduledAt: new Date(Date.now() - 2 * 3600 * 1000) })
      .where(eq(schema.whatsappStatusPosts.id, manual.id));
    await service.claimDue(10);
    const [missed] = await db.select().from(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.id, manual.id));
    expect(missed.status).toBe('skipped');
    expect(missed.error).toMatch(/Missed/);
  });

  it('sends "post now" statuses one after another, never side by side', async () => {
    await db.delete(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.organizationId, orgId));
    let running = 0;
    let most = 0;
    evolution.sendStatus.mockImplementation(async (instance: string, payload: any) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 40));
      running -= 1;
      sent.push({ instance, payload });
      return { key: { id: `ST-${sent.length}`, remoteJid: 'status@broadcast', fromMe: true } };
    });
    // The composer adds one status per ticked number in the same instant.
    const posts = await Promise.all(
      ['One', 'Two', 'Three', 'Four'].map((text) =>
        service.addPost(orgId, null, { whatsappInstanceId: instanceId, type: 'text', text }),
      ),
    );
    // The scanner joins the same line: it never sends beside a "post now" status, and it sends
    // a row that became due while the line was busy.
    const later = await service.addPost(orgId, null, {
      whatsappInstanceId: instanceId,
      type: 'text',
      text: 'Five',
      scheduledAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
    await db
      .update(schema.whatsappStatusPosts)
      .set({ scheduledAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.whatsappStatusPosts.id, later.id));
    posts.push(later);
    while (await service.postNextDue());
    await service.immediateLineIdle();
    expect(most).toBe(1);
    const rows = await db
      .select()
      .from(schema.whatsappStatusPosts)
      .where(eq(schema.whatsappStatusPosts.organizationId, orgId));
    expect(rows.filter((r) => posts.some((p) => p.id === r.id)).map((r) => r.status)).toEqual([
      'posted',
      'posted',
      'posted',
      'posted',
      'posted',
    ]);
  });

  it('moves waiting slots when the time zone changes and keeps picked slots when switched off', async () => {
    await db.delete(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.organizationId, orgId));
    const plan = await service.savePlan(orgId, null, instanceId, {
      enabled: true,
      times: ['23:30'],
      timezone: 'Asia/Kolkata',
      materialTags: [],
    });
    const before = await db.select().from(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.planId, plan.id));
    expect(before.length).toBeGreaterThan(0);
    await service.savePlan(orgId, null, instanceId, { timezone: 'Asia/Dubai' });
    const after = await db.select().from(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.planId, plan.id));
    const moved = after.find((r) => r.slotKey === before[before.length - 1].slotKey)!;
    // 23:30 in Dubai is 90 minutes later than 23:30 in Kolkata.
    expect(moved.scheduledAt.getTime() - before[before.length - 1].scheduledAt.getTime()).toBe(90 * 60 * 1000);

    await service.updatePost(orgId, moved.id, { materialId: photoA });
    await service.savePlan(orgId, null, instanceId, { enabled: false });
    const kept = await db.select().from(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.id, moved.id));
    expect(kept).toHaveLength(1);
    await expect(service.savePlan(orgId, null, instanceId, { enabled: true, days: [] })).rejects.toThrow(/at least one day/);
  });

  it('makes a video for new stock and posts it next, then keeps it in the rotation', async () => {
    await db.delete(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.organizationId, orgId));
    const marbleCat = randomUUID();
    const graniteCat = randomUUID();
    await db.insert(schema.productCategories).values([
      { id: marbleCat, organizationId: orgId, name: 'Italian marble', slug: `im-${marbleCat}` },
      { id: graniteCat, organizationId: orgId, name: 'Alaska granite', slug: `ag-${graniteCat}` },
    ] as any);
    const fresh = randomUUID();
    const base = { organizationId: orgId, type: 'product', basePrice: '0', pricingType: 'unit' };
    await db.insert(schema.products).values([
      { ...base, id: fresh, name: 'Statuario (Italian Marble - Block 8/1677)', slug: `p-${fresh}`, categoryId: marbleCat, description: 'Thickness: 18 mm\nTotal Slabs: 81', images: ['k/p1.jpg'] },
      // Other category, no photo, and old stock are all left out.
      { ...base, name: 'Alaska Gold', slug: `p-${randomUUID()}`, categoryId: graniteCat, images: ['k/p2.jpg'] },
      { ...base, name: 'No photo', slug: `p-${randomUUID()}`, categoryId: marbleCat, images: [] },
      { ...base, name: 'Old lot', slug: `p-${randomUUID()}`, categoryId: marbleCat, images: ['k/p3.jpg'], createdAt: new Date(Date.now() - 3 * 86400_000) },
    ] as any);

    await expect(
      service.savePlan(orgId, null, instanceId, { newStockCategoryIds: [randomUUID()] }),
    ).rejects.toThrow(/not found/);
    const plan = await service.savePlan(orgId, null, instanceId, {
      enabled: true,
      times: ['00:00', '04:00', '06:00', '12:00', '18:00'],
      materialTags: ['marble'],
      captionMode: 'name',
      autoNewStock: true,
      newStockCategoryIds: [marbleCat],
      newStockCaption: '🔥 {name} | {details} | Rate ke liye reply karein',
    });
    expect(plan.autoNewStock).toBe(true);

    (service as any).lastNewStockSweep = 0;
    await service.sweepNewStock();
    expect(videos.create).toHaveBeenCalledTimes(1);
    const [, , input] = videos.create.mock.calls[0] as any[];
    expect(input).toMatchObject({
      template: 'product_spotlight',
      aspect: '9:16',
      options: {
        productIds: [fresh],
        headline: 'New stock: Statuario',
        showPrice: false,
        showLogo: true,
        extraTags: ['new-stock', `category:${marbleCat}`],
        materialName: '🔥 Statuario | 18 mm | 81 slabs | Rate ke liye reply karein',
        materialDescription: '🔥 Statuario | 18 mm | 81 slabs | Rate ke liye reply karein',
      },
    });

    // The render finished: the video row and its library item exist.
    const video = randomUUID();
    await db.insert(schema.marketingMaterials).values({
      id: video, organizationId: orgId, name: input.options.materialName, mediaType: 'video',
      url: 'https://cdn.test/v.mp4', storageKey: 'k/v.mp4', tags: ['auto-video', 'new-stock', `category:${marbleCat}`],
    } as any);
    await db.insert(schema.marketingVideos).values({
      organizationId: orgId, template: 'product_spotlight', aspect: '9:16', options: input.options, status: 'done', materialId: video,
    } as any);
    // A product that already has its video is not queued again.
    (service as any).lastNewStockSweep = 0;
    await service.sweepNewStock();
    expect(videos.create).toHaveBeenCalledTimes(1);

    // New stock takes the next slot, ahead of photos never posted on this number…
    const first = await due(plan.id);
    for (const id of await service.claimDue(10)) await service.postOne(id);
    const [p1] = await db.select().from(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.id, first));
    expect(p1.materialId).toBe(video);
    expect(sent[sent.length - 1].payload.caption).toBe('🔥 Statuario | 18 mm | 81 slabs | Rate ke liye reply karein');
    // …once only; then the rotation (plan tag "marble" plus new stock) goes on.
    const second = await due(plan.id);
    for (const id of await service.claimDue(10)) await service.postOne(id);
    const [p2] = await db.select().from(schema.whatsappStatusPosts).where(eq(schema.whatsappStatusPosts.id, second));
    expect(p2.materialId).toBe(photoA);

    const overview = await service.overview(orgId);
    expect(overview.categories.map((c) => c.name)).toEqual(['Alaska granite', 'Italian marble']);
  });
});
