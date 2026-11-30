import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import * as schema from '../../../core/database/schema/index.js';
import { BrainV3ReviewService } from './brain-v3-review.service.js';
import { leftSideFor } from './brain-v3-pairs.util.js';

// Needs a DB with migrations 0450 + 0461 (BRAIN_V3_TEST_DATABASE_URL, e.g. the local one on :5433).
// Writes only its own test orgs and deletes them at the end.
const url = process.env.BRAIN_V3_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('chat brain v3 blind review (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const review = new BrainV3ReviewService({ db } as any);
  const orgA = randomUUID();
  const orgB = randomUUID();
  const owner = { organizationId: orgA, userId: randomUUID(), role: 'owner' };
  const manager = {
    organizationId: orgA,
    userId: randomUUID(),
    role: 'manager',
  };
  const agent = { organizationId: orgA, userId: randomUUID(), role: 'agent' };
  const otherOwner = {
    organizationId: orgB,
    userId: randomUUID(),
    role: 'owner',
  };

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES (${orgA}, ${'bv3r-' + orgA}), (${orgB}, ${'bv3r-' + orgB})`;
  });
  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB})`;
    await client.end();
  });

  it('saves a replay pair, lists it blind, votes map to old / v3, tally per pattern', async () => {
    const id = await review.savePair({
      organizationId: orgA,
      source: 'replay',
      conversationRef: 'prod-conv-1',
      customerMessageRef: 'prod-msg-1',
      customerText: 'Alaska ka rate kya hai?',
      context: [{ role: 'ai', text: 'Namaste ji' }],
      oldReply: 'Aapko kitna area chahiye?',
      oldBy: 'ai',
      v3Reply: 'Alaska Gold ₹145 per sq ft hai.',
      v3Summary: { handover: false },
    });
    expect(id).toBeTruthy();
    // same customer message again: no duplicate
    expect(
      await review.savePair({
        organizationId: orgA,
        source: 'replay',
        customerMessageRef: 'prod-msg-1',
        customerText: 'x',
        context: [],
        oldReply: 'y',
        oldBy: 'ai',
        v3Reply: 'z',
      }),
    ).toBeNull();

    const list = await review.listPairs(owner);
    expect(list.total).toBe(1);
    const p = list.pairs[0];
    expect(p.reveal).toBeNull();
    expect(p.patterns).toEqual(['skipped_question']);
    const v3OnLeft = leftSideFor(id!, owner.userId) === 'v3';
    expect(v3OnLeft ? p.left : p.right).toContain('₹145');

    const v = await review.vote(
      owner,
      id!,
      v3OnLeft ? 'left' : 'right',
      'Answers the rate',
    );
    expect(v.winner).toBe('v3');
    await review.vote(manager, id!, 'both_bad');
    const again = await review.listPairs(owner, { filter: 'voted' });
    expect(again.pairs[0].reveal?.leftIs).toBe(v3OnLeft ? 'v3' : 'old');
    expect((await review.listPairs(owner)).pairs).toHaveLength(0);

    const t = await review.tally(owner);
    expect(t.voters).toBe(2);
    expect(t.rows.find((r) => r.pattern === 'skipped_question')).toMatchObject({
      votes: 2,
      v3: 1,
      bothBad: 1,
    });
  });

  it('agents cannot review; bad choice refused', async () => {
    await expect(review.listPairs(agent)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(review.tally(agent)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const [row] =
      await client`SELECT id FROM brain_v3_pairs WHERE organization_id = ${orgA} LIMIT 1`;
    await expect(review.vote(owner, row.id, 'v3')).rejects.toThrow(
      'choice must be',
    );
  });

  it('tenant isolation: another org sees no pairs, cannot vote on them, tally empty', async () => {
    const [row] =
      await client`SELECT id FROM brain_v3_pairs WHERE organization_id = ${orgA} LIMIT 1`;
    expect((await review.listPairs(otherOwner, { filter: 'all' })).total).toBe(
      0,
    );
    await expect(
      review.vote(otherOwner, row.id, 'left'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect((await review.tally(otherOwner)).voters).toBe(0);
  });

  it('a shadow turn becomes a pair once the real reply is in the chat', async () => {
    const conv = randomUUID();
    await client`INSERT INTO conversations (id, organization_id, customer_phone) VALUES (${conv}, ${orgA}, ${'+9197' + Math.floor(Math.random() * 1e8)})`;
    const t0 = Date.now() - 600_000;
    const [cust] =
      await client`INSERT INTO messages (organization_id, conversation_id, sender_type, content, created_at)
      VALUES (${orgA}, ${conv}, 'customer', 'Photo bhejo', ${new Date(t0).toISOString()}::timestamptz) RETURNING id`;
    await client`INSERT INTO brain_v3_turns (organization_id, conversation_id, mode, status, customer_message_id, draft, trace)
      VALUES (${orgA}, ${conv}, 'shadow', 'drafted', ${cust.id}, ${JSON.stringify({ messages: ['Ye rahe photos ji.'] })}::jsonb, ${JSON.stringify({ roundCount: 2, toolCalls: [{ name: 'search_products' }] })}::jsonb)`;
    expect(await review.syncShadowPairs(orgA)).toBe(0); // no real reply yet
    await client`INSERT INTO messages (organization_id, conversation_id, sender_type, content, created_at)
      VALUES (${orgA}, ${conv}, 'ai', 'Kaunsa stone chahiye?', ${new Date(t0 + 60_000).toISOString()}::timestamptz)`;
    expect(await review.syncShadowPairs(orgA)).toBe(1);
    expect(await review.syncShadowPairs(orgA)).toBe(0);
    expect(await review.syncShadowPairs(orgB)).toBe(0);
    const [pair] =
      await client`SELECT old_reply, v3_reply, v3_summary FROM brain_v3_pairs WHERE organization_id = ${orgA} AND source = 'shadow'`;
    expect(pair.old_reply).toBe('Kaunsa stone chahiye?');
    expect(pair.v3_reply).toBe('Ye rahe photos ji.');
    expect(pair.v3_summary.tools).toEqual(['search_products']);
  });
});
