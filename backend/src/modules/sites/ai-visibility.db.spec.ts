import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { AiVisibilityService } from './ai-visibility.service.js';

const url = process.env.SITES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('G12.4 AI answer tracker (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const store = new Map<string, string>();
  const redis = {
    get: (k: string) => Promise.resolve(store.get(k) ?? null),
    del: (k: string) => Promise.resolve(Number(store.delete(k))),
    setIfNotExists: (k: string, v: string) =>
      Promise.resolve(store.has(k) ? false : (store.set(k, v), true)),
  };
  // Gemini with Google Search, faked: the answer names a rival first and the business second,
  // and cites the business's site, except for the question about Udaipur.
  const ai = {
    generateGroundedText: jest.fn(
      async (_org: string, op: string, prompt: string) => {
        expect(op).toBe('marketing_ai_visibility');
        if (prompt.includes('Udaipur'))
          return {
            text: 'Try Lake City Marbles.\nBUSINESSES: Lake City Marbles',
            sources: [
              {
                title: 'justdial.com',
                url: 'https://vertexaisearch.cloud.google.com/r/1',
              },
            ],
            model: 'gemini',
          };
        return {
          text: 'Marble Mart and Stone Studio are well rated.\nBUSINESSES: Marble Mart | Stone Studio',
          sources: [
            {
              title: 'stonestudio.in',
              url: 'https://vertexaisearch.cloud.google.com/r/2',
            },
            {
              title: 'indiamart.com',
              url: 'https://vertexaisearch.cloud.google.com/r/3',
            },
          ],
          model: 'gemini',
        };
      },
    ),
  };
  let budgetLeft = 100;
  const content = {
    assertBudget: jest.fn(async () => {
      if (budgetLeft-- <= 0) throw new Error('budget used up');
    }),
  };
  const local = { cities: jest.fn(async () => ['Jaipur']) };
  const service = new AiVisibilityService(
    { db } as any,
    ai as any,
    content as any,
    local as any,
    redis as any,
  );
  const orgId = randomUUID();

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'aiv-' + orgId})`;
    await client`INSERT INTO business_profiles (organization_id, company_name, industry) VALUES (${orgId}, 'Stone Studio', 'Marble')`;
    await client`INSERT INTO sites (organization_id, subdomain, custom_domain, contact) VALUES (${orgId}, ${'aiv-' + orgId.slice(0, 8)}, ${'stonestudio-' + orgId.slice(0, 6) + '.in'}, '{"address":"12 MI Road, Jaipur, Rajasthan 302001"}'::jsonb)`;
    await client`INSERT INTO website_connections (organization_id, platform, site_url, api_base, account, secret_enc, status)
      VALUES (${orgId}, 'wordpress', 'https://www.stonestudio.in', 'https://www.stonestudio.in/wp-json/', 'owner', 'x', 'connected')`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
  });

  it('adds questions once each, up to 20, and suggests more without the business name', async () => {
    await service.add(orgId, [
      { question: 'Best marble supplier in Jaipur' },
      { question: ' best marble supplier in jaipur ' },
      { question: 'Best marble supplier in Udaipur', source: 'suggested' },
    ]);
    expect((await service.questions(orgId)).map((q) => q.question)).toEqual([
      'Best marble supplier in Jaipur',
      'Best marble supplier in Udaipur',
    ]);
    await expect(
      service.add(
        orgId,
        Array.from({ length: 19 }, (_, i) => ({
          question: `Question number ${i}`,
        })),
      ),
    ).rejects.toThrow(/up to 20 questions/);
    const suggestions = await service.suggestions(orgId);
    expect(suggestions.every((s) => !/stone studio/i.test(s.question))).toBe(
      true,
    );
    expect(suggestions.map((s) => s.question)).not.toContain(
      'Best marble supplier in Jaipur',
    );
  });

  it('asks each question and shows where the business stands', async () => {
    const run = await service.run(orgId);
    expect(run).toEqual({ started: true, asked: 2 });
    const view = await service.overview(orgId);
    expect(view.summary).toEqual({
      questions: 2,
      answered: 2,
      namedPct: 50,
      citedPct: 50,
      firstPct: 0,
    });
    const jaipur = view.questions.find((q) => q.question.includes('Jaipur'))!;
    expect(jaipur.latest).toMatchObject({
      mentioned: true,
      rank: 2,
      cited: true,
      competitors: ['Marble Mart'],
      answer: 'Marble Mart and Stone Studio are well rated.',
    });
    expect(view.competitors).toEqual(
      expect.arrayContaining([
        { name: 'Marble Mart', answers: 1 },
        { name: 'Lake City Marbles', answers: 1 },
      ]),
    );
    // The business's own site is not in the list of places to be listed.
    expect(view.citedSites.map((s) => s.name)).toEqual(
      expect.arrayContaining(['indiamart.com', 'justdial.com']),
    );
    expect(view.citedSites.map((s) => s.name)).not.toContain('stonestudio.in');
    expect(view.weeks).toHaveLength(1);
    expect(view.weeks[0]).toMatchObject({ asked: 2, namedPct: 50 });
    // Just checked: not due again for a week.
    expect(await service.due()).not.toContain(orgId);
  });

  it('allows one check by hand a day, and stops asking when the budget runs out', async () => {
    await expect(service.checkNow(orgId)).resolves.toEqual({ started: true });
    await expect(service.checkNow(orgId)).rejects.toThrow(/today already/);
    // Wait for the background run to finish.
    for (
      let i = 0;
      i < 50 && (await redis.get(`ai-visibility:lock:${orgId}`));
      i++
    )
      await new Promise((r) => setTimeout(r, 50));
    budgetLeft = 1;
    const run = await service.run(orgId);
    expect(run).toEqual({ started: true, asked: 1 });
  });

  it('removes a question with its answers', async () => {
    const [q] = await service.questions(orgId);
    const view = await service.remove(orgId, q.id);
    expect(view.questions).toHaveLength(1);
    const left =
      await client`SELECT count(*)::int AS n FROM ai_visibility_checks WHERE question_id = ${q.id}`;
    expect(left[0].n).toBe(0);
    await expect(service.remove(orgId, q.id)).rejects.toThrow('not found');
  });
});
