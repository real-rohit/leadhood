import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import {
  DEFAULT_REVIEW_MESSAGE,
  reviewRequestSettings,
} from '../social-posts.service.js';
import {
  fillReviewMessage,
  readReviewReply,
  saysYesToShare,
} from './review-reply.util.js';
import { SocialReviewsService } from './social-reviews.service.js';

describe('review reply rules (G2.4)', () => {
  it('hears yes and no in English, Hinglish and Hindi; any no wins', () => {
    for (const yes of [
      'yes, share',
      'Haan share kar do',
      'sure',
      'हाँ',
      'you can share it',
    ])
      expect(saysYesToShare(yes)).toBe(true);
    for (const no of [
      'no',
      'please don’t share',
      "don't share",
      'share mat karna',
      'nahi',
      'नहीं',
      'Lovely floor, thanks',
      'thank you ji',
      'ok',
      '',
    ])
      expect(saysYesToShare(no)).toBe(false);
  });

  it('keeps the customer’s words and photos, without phone numbers or the bare "yes, share"', () => {
    const reply = readReviewReply([
      {
        content: '[Image]',
        metadata: {
          mediaType: 'image',
          storageKey: 'm/1.jpg',
          mimeType: 'image/jpeg',
        },
      },
      {
        content: 'Floor came out beautiful, call me 98765 43210',
        metadata: {},
      },
      { content: 'yes, share', metadata: {} },
      {
        content: '[Video]',
        metadata: {
          mediaType: 'video',
          storageKey: 'm/2.mp4',
          mimeType: 'video/mp4',
        },
      },
    ]);
    expect(reply).toEqual({
      text: 'Floor came out beautiful, call me [number]',
      photos: [
        {
          storageKey: 'm/1.jpg',
          mimeType: 'image/jpeg',
          fileName: 'photo-1.jpg',
        },
      ],
      consent: true,
    });
  });

  it('fills the message and settles on safe defaults', () => {
    expect(
      fillReviewMessage(
        'Hi {first_name}, thanks for buying {product} from {business}!',
        {
          firstName: null,
          business: 'Stone Studio',
          product: 'Statuario',
        },
      ),
    ).toBe('Hi, thanks for buying Statuario from Stone Studio!');
    expect(reviewRequestSettings(undefined)).toEqual({
      enabled: false,
      delayDays: 3,
      message: DEFAULT_REVIEW_MESSAGE,
      templateId: null,
    });
    expect(reviewRequestSettings({ delayDays: 99 }).delayDays).toBe(3);
  });
});

const url = process.env.SOCIAL_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('customer photo and review requests (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const settings = reviewRequestSettings({ enabled: true, delayDays: 3 });

  const posts = {
    getSettings: jest.fn(() => Promise.resolve({ reviewRequests: settings })),
  };
  const content = {
    draftFromReview: jest.fn(() => Promise.resolve({ postId: randomUUID() })),
  };
  const inbox = { sendMessage: jest.fn().mockResolvedValue({}) };
  const windowOpen = new Map<string, boolean>();
  const templateSend = {
    windowStatus: jest.fn((_org: string, conv: string) =>
      Promise.resolve({ open: windowOpen.get(conv) ?? false }),
    ),
    send: jest.fn().mockResolvedValue({}),
  };
  const knowledge = {
    createTestimonial: jest.fn(() => Promise.resolve({ id: randomUUID() })),
  };
  const storage = {
    readObject: jest.fn().mockResolvedValue({ buffer: Buffer.from('jpeg') }),
  };
  const materials = {
    create: jest.fn(() => Promise.resolve({ id: randomUUID() })),
  };
  const reviews = new SocialReviewsService(
    { db } as any,
    posts as any,
    content as any,
    inbox as any,
    templateSend as any,
    knowledge as any,
    storage as any,
    materials as any,
  );

  /** A won deal `daysAgo` days back, with its own customer and conversation. */
  const deal = async (
    name: string,
    daysAgo: number,
    opts: { open?: boolean; customerId?: string } = {},
  ) => {
    const phone = `9198${Math.floor(Math.random() * 1e8)}`;
    const customerId =
      opts.customerId ??
      (
        await client`INSERT INTO customers (organization_id, phone, name) VALUES (${orgId}, ${phone}, ${name}) RETURNING id`
      )[0].id;
    const [conv] =
      await client`INSERT INTO conversations (organization_id, customer_phone) VALUES (${orgId}, ${phone}) RETURNING id`;
    const [lead] =
      await client`INSERT INTO leads (organization_id, conversation_id, customer_id, name, is_open)
      VALUES (${orgId}, ${conv.id}, ${customerId}, ${name}, false) RETURNING id`;
    await client`INSERT INTO customer_purchases (organization_id, customer_id, lead_id, closed_at, products)
      VALUES (${orgId}, ${customerId}, ${lead.id}, now() - make_interval(days => ${daysAgo}),
        ${JSON.stringify([{ productId: null, name: 'Statuario Marble', quantity: 1 }])}::jsonb)`;
    windowOpen.set(conv.id, opts.open ?? false);
    return {
      leadId: lead.id as string,
      conversationId: conv.id as string,
      customerId: customerId as string,
    };
  };
  const requestFor = async (leadId: string) =>
    (
      await db
        .select()
        .from(schema.marketingReviewRequests)
        .where(eq(schema.marketingReviewRequests.leadId, leadId))
    )[0];
  /** Pretend the request went out two hours ago, so the replies below come after it. */
  const sentEarlier = (leadId: string) =>
    client`UPDATE marketing_review_requests SET sent_at = now() - interval '2 hours' WHERE lead_id = ${leadId}`;
  const customerSays = (
    conversationId: string,
    content: string,
    minutesAgo: number,
    metadata = {},
  ) =>
    client`INSERT INTO messages (organization_id, conversation_id, sender_type, content, metadata, created_at)
      VALUES (${orgId}, ${conversationId}, 'customer', ${content}, ${JSON.stringify(metadata)}::jsonb,
        now() - make_interval(mins => ${minutesAgo}))`;

  let meera: Awaited<ReturnType<typeof deal>>;
  let ravi: Awaited<ReturnType<typeof deal>>;
  let tooSoon: Awaited<ReturnType<typeof deal>>;
  let tooOld: Awaited<ReturnType<typeof deal>>;
  let repeat: Awaited<ReturnType<typeof deal>>;

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'reviews-' + orgId})`;
    await client`INSERT INTO business_profiles (organization_id, company_name) VALUES (${orgId}, 'Stone Studio')`;
    meera = await deal('Meera Shah', 4, { open: true });
    ravi = await deal('Ravi Kumar', 5); // window closed
    tooSoon = await deal('Asha', 1, { open: true });
    tooOld = await deal('Old Customer', 20, { open: true }); // won before the feature was on
    repeat = await deal('Meera again', 4, {
      open: true,
      customerId: meera.customerId,
    });
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
  });

  it('asks each due customer once: free text in the window, nothing without a template outside it', async () => {
    expect(await reviews.sendDue(orgId, settings)).toBe(1);
    expect(inbox.sendMessage).toHaveBeenCalledTimes(1);
    const [, user, conv, text, meta] = inbox.sendMessage.mock.calls[0];
    expect([user, conv]).toEqual(['system', meera.conversationId]);
    expect(text).toContain('Hi Meera, thank you for choosing Stone Studio!');
    expect(text).toContain('photo of your Statuario Marble');
    expect(meta).toMatchObject({ origin: 'review_request' });

    expect(await requestFor(meera.leadId)).toMatchObject({
      status: 'sent',
      sentVia: 'message',
    });
    expect(await requestFor(ravi.leadId)).toMatchObject({ status: 'skipped' });
    expect(await requestFor(tooSoon.leadId)).toBeUndefined();
    expect(await requestFor(tooOld.leadId)).toBeUndefined();
    // Same customer, second deal: not asked twice.
    expect(await requestFor(repeat.leadId)).toBeUndefined();

    // Next sweep: nothing new.
    expect(await reviews.sendDue(orgId, settings)).toBe(0);
    expect(inbox.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('uses the approved template once the chat window has closed', async () => {
    const late = await deal('Kiran', 6);
    const withTemplate = { ...settings, templateId: randomUUID() };
    expect(await reviews.sendDue(orgId, withTemplate)).toBe(1);
    expect(templateSend.send).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: late.conversationId,
        templateId: withTemplate.templateId,
      }),
    );
    expect(await requestFor(late.leadId)).toMatchObject({
      status: 'sent',
      sentVia: 'template',
    });
  });

  it('waits until the customer goes quiet, then turns a "yes, share" reply into a testimonial and draft', async () => {
    await sentEarlier(meera.leadId);
    await customerSays(meera.conversationId, '[Image]', 40, {
      mediaType: 'image',
      storageKey: 'media/floor.jpg',
      mimeType: 'image/jpeg',
    });
    await customerSays(meera.conversationId, 'yes, share', 5);
    expect(await reviews.collectReplies(orgId)).toBe(0); // still typing
    expect((await requestFor(meera.leadId)).status).toBe('sent');

    await client`UPDATE messages SET created_at = now() - interval '35 minutes'
      WHERE conversation_id = ${meera.conversationId} AND content = 'yes, share'`;
    await customerSays(
      meera.conversationId,
      'The floor came out beautiful, everyone asks about it',
      34,
    );
    expect(await reviews.collectReplies(orgId)).toBe(1);

    const row = await requestFor(meera.leadId);
    expect(row).toMatchObject({ status: 'used', consent: true });
    expect(row.photos).toHaveLength(1);
    expect(knowledge.createTestimonial).toHaveBeenCalledWith(orgId, {
      title: 'Meera — Statuario Marble',
      content: 'The floor came out beautiful, everyone asks about it',
      approved: true,
    });
    const [, , material] = materials.create.mock.calls[0] as unknown as [
      string,
      null,
      Record<string, unknown>,
    ];
    expect(material).toMatchObject({
      isActive: false,
      tags: ['customer-photo'],
    });
    expect(content.draftFromReview).toHaveBeenCalledWith(
      orgId,
      expect.objectContaining({
        firstName: 'Meera',
        product: 'Statuario Marble',
        requestId: row.id,
      }),
    );
    expect(row.postId).toBeTruthy();
  });

  it('keeps a reply without consent for the owner, who can use or dismiss it', async () => {
    const asha = await deal('Asha Rao', 4, { open: true });
    await reviews.sendDue(orgId, settings);
    await client`UPDATE marketing_review_requests SET sent_at = now() - interval '3 days' WHERE lead_id = ${asha.leadId}`;
    await customerSays(
      asha.conversationId,
      'Very happy with the kitchen top, thank you',
      60 * 48,
    );
    // Two days later: a new enquiry, not part of the review.
    await customerSays(
      asha.conversationId,
      'Do you also have black granite?',
      45,
    );
    content.draftFromReview.mockClear();
    await reviews.collectReplies(orgId);
    const row = await requestFor(asha.leadId);
    expect(row).toMatchObject({
      status: 'replied',
      consent: false,
      replyText: 'Very happy with the kitchen top, thank you',
    });
    expect(content.draftFromReview).not.toHaveBeenCalled();

    await expect(reviews.use(orgId, row.id, { role: 'agent' })).rejects.toThrow(
      /owner or an admin/,
    );
    const used = await reviews.use(orgId, row.id, { role: 'owner' });
    expect(used).toMatchObject({ status: 'used', consent: true });
    expect(content.draftFromReview).toHaveBeenCalledTimes(1);
    await expect(reviews.use(orgId, row.id, { role: 'owner' })).rejects.toThrow(
      /not used yet/,
    );

    const list = await reviews.list(orgId);
    expect(list.counts.used).toBe(2);
    expect(list.requests.find((r) => r.id === row.id)).toMatchObject({
      customerName: 'Asha Rao',
    });
  });

  it('never sends for another business or when the send fails', async () => {
    const otherSettings = reviewRequestSettings({ enabled: true });
    expect(await reviews.sendDue(randomUUID(), otherSettings)).toBe(0);

    const broken = await deal('Neha', 4, { open: true });
    inbox.sendMessage.mockRejectedValueOnce(new Error('WhatsApp disconnected'));
    expect(await reviews.sendDue(orgId, settings)).toBe(0);
    expect(await requestFor(broken.leadId)).toMatchObject({
      status: 'failed',
      error: 'WhatsApp disconnected',
    });
  });
});
