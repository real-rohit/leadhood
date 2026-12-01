import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import {
  looksLikeQuestion,
  messageText,
  pickQuestions,
  scrubPersonal,
} from './inbox-questions.util.js';
import { SocialIdeasService } from './social-ideas.service.js';

describe('customer question rules (G2.2)', () => {
  it('spots questions in English, Hinglish and Hindi, not greetings', () => {
    expect(looksLikeQuestion('What is the price of Statuario?')).toBe(true);
    expect(looksLikeQuestion('statuario ka rate kya hai')).toBe(true);
    expect(looksLikeQuestion('granite kitne ka milega')).toBe(true);
    expect(looksLikeQuestion('मार्बल का भाव क्या है')).toBe(true);
    expect(looksLikeQuestion('do you deliver to Jaipur')).toBe(true);
    expect(looksLikeQuestion('Hello')).toBe(false);
    expect(looksLikeQuestion('ok thanks')).toBe(false);
    expect(looksLikeQuestion('Sent the payment just now')).toBe(false);
  });

  it('removes phone numbers, emails and links before anything reaches the AI', () => {
    expect(
      scrubPersonal(
        'Call me on +91 98765 43210 or a.b@x.com, see https://x.io/p?q=1',
      ),
    ).toBe('Call me on [number] or [email], see [link]');
  });

  it('reads text out of media messages and counts repeats', () => {
    expect(
      messageText('{"message":"Is this available?","images":["a.jpg"]}'),
    ).toBe('Is this available?');
    const { questions, asked } = pickQuestions([
      'Price of Statuario?',
      'price of statuario',
      'Do you deliver to Ajmer?',
      'Price of statuario?!',
      'hi',
    ]);
    expect(asked).toBe(4);
    expect(questions).toEqual([
      { text: 'Price of Statuario?', times: 3 },
      { text: 'Do you deliver to Ajmer?', times: 1 },
    ]);
  });
});

const url = process.env.SOCIAL_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('post ideas from customer questions (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const otherOrgId = randomUUID();
  const store = new Map<string, string>();
  const redis = {
    setIfNotExists: (k: string) => {
      if (store.has(k)) return Promise.resolve(false);
      store.set(k, '1');
      return Promise.resolve(true);
    },
    del: (k: string) => Promise.resolve(store.delete(k) ? 1 : 0),
  };
  const ai = { generateStructured: jest.fn() };
  const content = {
    assertBudget: jest.fn().mockResolvedValue(undefined),
    getProfile: jest
      .fn()
      .mockResolvedValue({ strategy: { language: 'Hinglish' } }),
  };
  const ideas = new SocialIdeasService(
    { db } as any,
    redis as any,
    ai as any,
    content as any,
  );

  const say = async (
    org: string,
    convo: string,
    senderType: 'customer' | 'user' | 'ai',
    text: string,
  ) =>
    client`INSERT INTO messages (organization_id, conversation_id, sender_type, content)
      VALUES (${org}, ${convo}, ${senderType}, ${text})`;

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES
      (${orgId}, ${'ideas-' + orgId}), (${otherOrgId}, ${'ideas-' + otherOrgId})`;
    const [c1] =
      await client`INSERT INTO conversations (organization_id, customer_phone) VALUES (${orgId}, '919800000001') RETURNING id`;
    const [c2] =
      await client`INSERT INTO conversations (organization_id, customer_phone) VALUES (${otherOrgId}, '919800000002') RETURNING id`;
    await say(orgId, c1.id, 'customer', 'Hi');
    await say(orgId, c1.id, 'customer', 'Statuario ka rate kya hai?');
    await say(orgId, c1.id, 'customer', 'statuario ka rate kya hai');
    await say(orgId, c1.id, 'customer', 'What thickness for kitchen top?');
    await say(
      orgId,
      c1.id,
      'customer',
      'Do you deliver to Jaipur? call 98765 43210',
    );
    await say(
      orgId,
      c1.id,
      'customer',
      'Difference between granite and marble for flooring?',
    );
    await say(
      orgId,
      c1.id,
      'customer',
      '{"message":"Is this slab available in 18mm?","images":["x.jpg"]}',
    );
    await say(orgId, c1.id, 'user', 'What size do you need?'); // our own reply: not a customer question
    await say(
      otherOrgId,
      c2.id,
      'customer',
      'Secret question from another business?',
    );
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgId}, ${otherOrgId})`;
    await client.end();
  });

  it('groups this business’s customer questions with counts, scrubbed, in its language', async () => {
    ai.generateStructured.mockResolvedValueOnce({
      topics: [
        {
          title: 'Statuario rate',
          example: 'Statuario ka rate kya hai?',
          asked: 2,
          postIdea: 'Explain how marble is priced per sq ft',
        },
        {
          title: 'Delivery',
          example: 'Do you deliver to Jaipur?',
          asked: 99,
          postIdea: 'Where we deliver and how long it takes',
        },
        { title: '', example: '', asked: 1, postIdea: '' },
      ],
    });
    const out = await ideas.refresh(orgId);
    const [, op, prompt] = ai.generateStructured.mock.calls[0];
    expect(op).toBe('marketing_inbox_questions');
    expect(prompt).toContain('(×2) statuario ka rate kya hai'); // newest wording kept
    expect(prompt).toContain('[number]');
    expect(prompt).not.toContain('98765');
    expect(prompt).toContain('Is this slab available in 18mm?');
    expect(prompt).not.toContain('What size do you need');
    expect(prompt).not.toContain('Secret question');
    expect(prompt).toContain('Write titles and ideas in Hinglish');

    expect(out!.questionsFound).toBe(6);
    // Invalid topics dropped; counts capped to what was actually asked.
    expect(out!.topics.map((t) => [t.title, t.asked])).toEqual([
      ['Delivery', 6],
      ['Statuario rate', 2],
    ]);
    const [row] = await db
      .select()
      .from(schema.socialInboxInsights)
      .where(eq(schema.socialInboxInsights.organizationId, orgId));
    expect(row.topics).toHaveLength(2);
  });

  it('refreshes at most hourly, and says plainly when there is too little to go on', async () => {
    ai.generateStructured.mockClear();
    expect((await ideas.refresh(orgId))!.topics).toHaveLength(2);
    expect(ai.generateStructured).not.toHaveBeenCalled();
    await expect(ideas.refresh(otherOrgId)).rejects.toThrow(
      /Only 1 customer question/,
    );
    expect(store.has(`social:ideas:refresh:${otherOrgId}`)).toBe(false);
  });

  it('gives a clear message when the AI fails, and allows trying again', async () => {
    store.clear();
    ai.generateStructured.mockRejectedValueOnce(new Error('provider down'));
    await expect(ideas.refresh(orgId)).rejects.toThrow(
      /The AI did not respond/,
    );
    expect(store.size).toBe(0);
    expect((await ideas.latest(orgId))!.topics).toHaveLength(2); // last good result kept
  });
});
