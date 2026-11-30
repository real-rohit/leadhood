import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import { of, throwError } from 'rxjs';
import * as schema from '../../../core/database/schema/index.js';
import { SocialCommentsService } from './social-comments.service.js';
import { encryptToken } from '../accounts/social-crypto.util.js';
import type { SocialCommentReceivedEvent } from './social-comment.events.js';

// Explicit, migrated test DB only (needs organizations, users, leads, messenger_instances,
// instagram_instances and social_comments).
const url = process.env.SOCIAL_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('SocialCommentsService (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const fbId = randomUUID();
  const igId = randomUUID();
  const ig2Id = randomUUID();
  const agentUserId = randomUUID();

  const leadCreate = jest.fn();
  const addNote = jest.fn().mockResolvedValue({});
  const post = jest.fn();
  const generateStructured = jest.fn();
  const queueAdd = jest.fn().mockResolvedValue({});
  const templates = {
    list: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockResolvedValue({ id: 'tpl-1' }),
    get: jest.fn().mockResolvedValue({ id: 'tpl-1', name: 'social_chat_handoff', status: 'PENDING' }),
  };
  const service = new SocialCommentsService(
    { db } as never,
    { post } as never,
    { create: leadCreate, addNote } as never,
    { generateStructured } as never,
    {
      buildContext: jest.fn().mockResolvedValue({
        businessProfile: { companyName: 'Stone Co', industry: 'Marble', description: 'Marble and granite' },
        agentIdentity: { name: 'Palak' },
      }),
    } as never,
    { add: queueAdd } as never,
    templates as never,
  );

  let seq = 0;
  const event = (
    over: Partial<SocialCommentReceivedEvent['comment']> & {
      channel?: 'facebook' | 'instagram';
    } = {},
  ): SocialCommentReceivedEvent => {
    const channel = over.channel ?? 'instagram';
    seq += 1;
    return {
      organizationId: orgId,
      channel,
      instanceId: channel === 'instagram' ? igId : fbId,
      ownerExternalIds: channel === 'instagram' ? ['ig-own'] : ['page-own'],
      comment: {
        externalId: `c${seq}-${orgId.slice(0, 4)}`,
        postExternalId: 'post1',
        parentExternalId: null,
        authorExternalId: `author${seq}`,
        authorName: channel === 'facebook' ? 'Asha Rao' : null,
        authorUsername: channel === 'instagram' ? 'asha.r' : null,
        text: 'Looking for 7,000 sq ft, please share details',
        commentedAt: new Date(),
        ...over,
      },
    };
  };

  const rows = () =>
    db
      .select()
      .from(schema.socialComments)
      .where(eq(schema.socialComments.organizationId, orgId));

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${`comments-${orgId.slice(0, 8)}`})`;
    await client`INSERT INTO users (id, email, password_hash, name) VALUES (${agentUserId}, ${`agent-${orgId.slice(0, 8)}@test.local`}, 'x', 'Agent')`;
    await client`insert into messenger_instances (id, organization_id, name, page_id, page_access_token) values (${fbId}, ${orgId}, 'Page', 'page-own', 'EAAGfbtoken')`;
    await client`insert into instagram_instances (id, organization_id, name, instagram_account_id, page_access_token) values (${igId}, ${orgId}, 'IG', 'ig-own', 'EAAGigtoken')`;
  });

  beforeEach(async () => {
    leadCreate.mockReset();
    addNote.mockClear();
    post.mockReset().mockReturnValue(of({ data: {} }));
    leadCreate.mockImplementation(async () => {
      const id = randomUUID();
      await client`insert into leads (id, organization_id, name) values (${id}, ${orgId}, 'x')`;
      return { id };
    });
    await client`delete from social_comments where organization_id = ${orgId}`;
    await client`update organizations set settings = '{}'::jsonb where id = ${orgId}`;
  });

  afterAll(async () => {
    await client`delete from social_comments where organization_id = ${orgId}`;
    await client`delete from leads where organization_id = ${orgId}`;
    await client`delete from conversations where organization_id = ${orgId}`;
    await client`delete from messenger_instances where id = ${fbId}`;
    await client`delete from instagram_instances where id in (${igId}, ${ig2Id})`;
    await client`delete from users where id = ${agentUserId}`;
    await client`delete from organizations where id = ${orgId}`;
    await client.end();
  });

  it('turns a size requirement into a lead with the commenter details', async () => {
    const row = await service.ingest(event());
    expect(leadCreate).toHaveBeenCalledTimes(1);
    expect(leadCreate.mock.calls[0][2]).toMatchObject({
      name: '@asha.r',
      source: 'instagram_comment',
    });
    expect(row?.leadId).toBeTruthy();
    const [saved] = await rows();
    expect(saved.leadId).toBe(row?.leadId);
    expect(saved.intent).toBe('lead');
    expect(saved.facts.areaSqft).toBe(7000);
    expect(addNote.mock.calls[0][3].content).toContain('7,000 sq ft');
  });

  it('names Facebook leads with the commenter name and the facebook source', async () => {
    await service.ingest(event({ channel: 'facebook', text: 'Need 5000 sqft' }));
    expect(leadCreate.mock.calls[0][2]).toMatchObject({
      name: 'Asha Rao',
      source: 'facebook_comment',
    });
  });

  it('handles a retried webhook once', async () => {
    const e = event();
    await service.ingest(e);
    expect(await service.ingest(e)).toBeNull();
    expect(leadCreate).toHaveBeenCalledTimes(1);
    expect(await rows()).toHaveLength(1);
  });

  it('adds a second comment from the same person to their lead', async () => {
    const first = event();
    await service.ingest(first);
    await service.ingest(
      event({
        authorExternalId: first.comment.authorExternalId,
        text: 'Also need 3000 sq ft',
      }),
    );
    expect(leadCreate).toHaveBeenCalledTimes(1);
    expect(addNote).toHaveBeenCalledTimes(2);
    const all = await rows();
    expect(new Set(all.map((r) => r.leadId)).size).toBe(1);
  });

  it('keeps praise out of the leads', async () => {
    const row = await service.ingest(event({ text: 'Beautiful place!' }));
    expect(leadCreate).not.toHaveBeenCalled();
    expect(row?.leadId).toBeNull();
    expect(await rows()).toHaveLength(1);
  });

  it('ignores the account’s own replies', async () => {
    expect(
      await service.ingest(event({ authorExternalId: 'ig-own' })),
    ).toBeNull();
    expect(await rows()).toHaveLength(0);
  });

  it('respects the settings: leads off, and capture-all', async () => {
    await service.saveSettings(orgId, { role: 'owner' }, { createLeads: false });
    await service.ingest(event());
    expect(leadCreate).not.toHaveBeenCalled();

    await service.saveSettings(
      orgId,
      { role: 'owner' },
      { createLeads: true, mode: 'all' },
    );
    await service.ingest(event({ text: 'Beautiful place!' }));
    expect(leadCreate).toHaveBeenCalledTimes(1);
  });

  it('only lets the owner or an admin change settings and keeps unrelated social settings', async () => {
    await expect(
      service.saveSettings(orgId, { role: 'agent' }, { mode: 'all' }),
    ).rejects.toThrow('Only the owner or an admin');
    await client`update organizations set settings = '{"social":{"trackedLinks":true}}'::jsonb where id = ${orgId}`;
    const saved = await service.saveSettings(
      orgId,
      { role: 'admin' },
      { autoReply: { enabled: true, publicText: 'Hi {name}, check your DMs' } },
    );
    expect(saved.autoReply.enabled).toBe(true);
    const [org] = await client`select settings from organizations where id = ${orgId}`;
    expect(org.settings.social.trackedLinks).toBe(true);
    expect(org.settings.social.commentCapture.autoReply.publicText).toContain('{name}');
    await expect(
      service.saveSettings(orgId, { role: 'owner' }, { autoReply: { enabled: true, mode: 'template', publicText: '', privateText: '' } }),
    ).rejects.toThrow('Write the reply text');
  });

  it('answers publicly and privately on Instagram, once per private message', async () => {
    const row = await service.ingest(event());
    const id = row!.id;
    await service.reply(orgId, agentUserId, id, {
      publicText: 'Thanks, DM sent',
      privateText: 'Here are the details',
    });
    const urls = post.mock.calls.map((c) => c[0] as string);
    expect(urls[0]).toContain('graph.facebook.com');
    expect(urls[0]).toMatch(/\/c\d+-\w+\/replies$/);
    expect(urls[1]).toMatch(/\/me\/messages$/);
    expect(post.mock.calls[1][1]).toEqual({
      recipient: { comment_id: row!.externalId },
      message: { text: 'Here are the details' },
    });
    const [saved] = await rows();
    expect(saved.status).toBe('handled');
    expect(saved.privateRepliedAt).toBeTruthy();
    expect(saved.repliedBy).toBe(agentUserId);

    await expect(
      service.reply(orgId, agentUserId, id, { privateText: 'again' }),
    ).rejects.toThrow('already sent');
  });

  it('second Instagram account: replies go out with that account, its saved token read decrypted', async () => {
    // Saved the way the app saves it now (encrypted); the first account's row is still plain.
    await client`insert into instagram_instances (id, organization_id, name, instagram_account_id, page_access_token)
      values (${ig2Id}, ${orgId}, 'IG 2', 'ig-second', ${encryptToken('EAAGsecondtoken')})
      on conflict (id) do nothing`;
    const first = await service.ingest(event());
    const second = await service.ingest({ ...event(), instanceId: ig2Id, ownerExternalIds: ['ig-second'] });
    await service.reply(orgId, agentUserId, second!.id, { publicText: 'From the second account' });
    await service.reply(orgId, agentUserId, first!.id, { publicText: 'From the first account' });
    const sent = JSON.stringify(post.mock.calls[0]);
    expect(sent).toContain('EAAGsecondtoken');
    expect(sent).not.toContain('EAAGigtoken');
    expect(JSON.stringify(post.mock.calls[1])).toContain('EAAGigtoken');
  });

  it('replies on Facebook through the comments edge', async () => {
    const row = await service.ingest(
      event({ channel: 'facebook', text: 'price please' }),
    );
    await service.reply(orgId, agentUserId, row!.id, { publicText: 'Sent!' });
    expect(post.mock.calls[0][0]).toMatch(/\/c\d+-\w+\/comments$/);
  });

  it('keeps the error when Meta refuses and still saves what went out', async () => {
    const row = await service.ingest(event());
    post.mockReset();
    post
      .mockReturnValueOnce(of({ data: {} }))
      .mockReturnValueOnce(
        throwError(() => ({
          response: { data: { error: { message: 'Private reply window closed' } } },
        })),
      );
    await expect(
      service.reply(orgId, agentUserId, row!.id, {
        publicText: 'ok',
        privateText: 'dm',
      }),
    ).rejects.toThrow('Private reply window closed');
    const [saved] = await rows();
    expect(saved.publicRepliedAt).toBeTruthy();
    expect(saved.privateRepliedAt).toBeNull();
    expect(saved.lastError).toContain('Private reply window closed');
  });

  it('answers a new enquiry automatically when turned on, using the first name', async () => {
    await service.saveSettings(
      orgId,
      { role: 'owner' },
      {
        autoReply: {
          enabled: true,
          mode: 'template',
          publicText: 'Hi {name}, sent you a DM',
          privateText: 'Details…',
        },
      },
    );
    await service.ingest(event({ channel: 'facebook' }));
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[0][1]).toEqual({ message: 'Hi Asha, sent you a DM' });
    const [saved] = await rows();
    expect(saved.status).toBe('handled');
  });

  it('AI mode: the AI writes both replies, and its private message opens the DM chat on the lead', async () => {
    await service.saveSettings(orgId, { role: 'owner' }, { autoReply: { enabled: true, mode: 'ai' } });
    generateStructured.mockResolvedValueOnce({
      reply: true,
      publicReply: 'Hi Asha, DM kiya hai',
      privateMessage: 'Hi Asha! Apna WhatsApp number share karo, photos bhej dete hain.',
      reason: 'asks details',
    });
    post.mockReset();
    post
      .mockReturnValueOnce(of({ data: { id: 'reply1' } }))
      .mockReturnValueOnce(of({ data: { recipient_id: '17841400000000001', message_id: 'm1' } }));
    const row = await service.ingest(event());
    expect(post.mock.calls[0][1]).toEqual({ message: 'Hi Asha, DM kiya hai' });
    expect(post.mock.calls[1][1].message.text).toContain('WhatsApp number');

    const [saved] = await rows();
    expect(saved.dmRecipientId).toBe('17841400000000001');
    const [conv] = await db
      .select()
      .from(schema.conversations)
      .where(eq(schema.conversations.customerPhone, '17841400000000001'));
    expect(conv.activeLeadId).toBe(row!.leadId);
    const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, row!.leadId!));
    expect(lead.conversationId).toBe(conv.id);
  });

  it('every-comment mode: an emoji comment gets a public thank-you, no DM and no lead', async () => {
    await service.saveSettings(orgId, { role: 'owner' }, { createLeads: true, mode: 'all', autoReply: { enabled: true, mode: 'ai' } });
    generateStructured.mockResolvedValueOnce({ reply: true, publicReply: 'Thank you Asha!', privateMessage: '', reason: 'emoji reaction' });
    post.mockReset().mockReturnValue(of({ data: { id: 'reply1' } }));
    const row = await service.ingest(event({ text: '🙌' }));
    expect(generateStructured).toHaveBeenCalled();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][1]).toEqual({ message: 'Thank you Asha!' });
    expect(leadCreate).not.toHaveBeenCalled();
    const [saved] = await rows();
    expect(saved.status).toBe('handled');
    expect(saved.leadId ?? row?.leadId ?? null).toBeNull();
  });

  it('enquiry-only mode: an emoji comment is not even sent to the AI', async () => {
    await service.saveSettings(orgId, { role: 'owner' }, { autoReply: { enabled: true, mode: 'ai' } });
    generateStructured.mockClear();
    post.mockReset();
    await service.ingest(event({ text: '🙌' }));
    expect(generateStructured).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('AI mode: nothing is sent when the AI says it is not a buyer', async () => {
    await service.saveSettings(orgId, { role: 'owner' }, { autoReply: { enabled: true, mode: 'ai' } });
    generateStructured.mockResolvedValueOnce({ reply: false, publicReply: '', privateMessage: '', reason: 'praise' });
    post.mockReset();
    await service.ingest(event({ text: 'Wow so beautiful place' }));
    expect(post).not.toHaveBeenCalled();
  });

  it('needs a WhatsApp Web number before the WhatsApp hand-off can be switched on', async () => {
    await expect(
      service.saveSettings(orgId, { role: 'owner' }, { whatsappHandoff: { enabled: true } }),
    ).rejects.toThrow('Pick the WhatsApp number');
    await expect(
      service.saveSettings(orgId, { role: 'owner' }, { whatsappHandoff: { enabled: true, instanceId: randomUUID() } }),
    ).rejects.toThrow('not in this workspace');
  });

  it('DoubleTick hand-off: the template is made once, when the number is saved', async () => {
    const dtId = randomUUID();
    await client`insert into whatsapp_instances (id, organization_id, name, provider, provider_instance_id, status) values (${dtId}, ${orgId}, 'DT', 'doubletick', ${'dt-' + dtId.slice(0, 8)}, 'CONNECTED')`;
    try {
      const saved = await service.saveSettings(orgId, { role: 'owner' }, {
        whatsappHandoff: { enabled: true, instanceId: dtId },
      });
      expect(saved.whatsappHandoff.templateId).toBe('tpl-1');
      expect(templates.create).toHaveBeenCalledTimes(1);
      expect(templates.create.mock.calls[0][3]).toMatchObject({ name: 'social_chat_handoff', purpose: 'social_handoff' });

      await service.saveSettings(orgId, { role: 'owner' }, { createLeads: true });
      await service.saveSettings(orgId, { role: 'owner' }, { whatsappHandoff: { enabled: true } });
      expect(templates.create).toHaveBeenCalledTimes(1);
    } finally {
      await client`delete from whatsapp_instances where id = ${dtId}`;
    }
  });

  it('lists comments with counts and lets the team ignore or hand-create a lead', async () => {
    await service.ingest(event());
    const praise = await service.ingest(event({ text: 'Beautiful place!' }));
    const list = await service.list(orgId, { status: 'new' });
    expect(list.comments).toHaveLength(2);
    expect(list.counts).toEqual({ new: 2, newLeads: 1 });
    expect(list.comments.find((c) => c.id === praise!.id)?.canPrivateReply).toBe(true);

    await service.setStatus(orgId, praise!.id, 'ignored');
    expect((await service.list(orgId, { status: 'new' })).comments).toHaveLength(1);

    const made = await service.createLead(orgId, praise!.id);
    expect(made.leadId).toBeTruthy();
  });
});
