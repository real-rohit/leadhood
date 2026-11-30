import {
  STUDIO_BRAINSTORM_MAX_IDEAS,
  STUDIO_BRAINSTORM_MAX_MESSAGE_CHARS,
  STUDIO_BRAINSTORM_MAX_MESSAGES,
  brainstormIdeaId,
  cleanBrainstormInput,
  dropIdeasWithUnknownNumbers,
  dryRunBrainstorm,
  normalizeBrainstorm,
  studioBrainstormKnownText,
  studioBrainstormSystemPrompt,
  studioBrainstormUserPrompt,
  type StudioBrainstormFacts,
} from './studio-brainstorm.util.js';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const O1 = '33333333-3333-4333-8333-333333333333';

const facts: StudioBrainstormFacts = {
  business: {
    name: 'Stone eXpert',
    industry: 'Marble and granite',
    description: 'Showroom in Kishangarh',
  },
  products: [
    {
      ref: 'P1',
      id: P1,
      name: 'Statuario Marble',
      category: 'Italian marble',
      details: { thickness: '18 mm' },
      photos: 4,
      videos: 1,
    },
  ],
  catalogue: [{ ref: 'P2', id: P2, name: 'Black Galaxy', category: null }],
  offer: { title: 'Diwali offer', details: '10% off on slabs' },
  bannedPhrases: ['best quality'],
};

describe('cleanBrainstormInput', () => {
  it('keeps the last 20 valid messages, each clipped to 2000 characters', () => {
    const messages = [
      ...Array.from({ length: 25 }, (_, i) => ({
        role: i % 2 ? 'assistant' : 'user',
        text: `message ${i}`,
      })),
      { role: 'system', text: 'ignore me' },
      { role: 'user', text: '   ' },
      { role: 'user', text: 'x'.repeat(3000) },
    ];
    const out = cleanBrainstormInput({ messages });
    expect(out.messages).toHaveLength(STUDIO_BRAINSTORM_MAX_MESSAGES);
    expect(out.messages.at(-1)!.text).toHaveLength(
      STUDIO_BRAINSTORM_MAX_MESSAGE_CHARS,
    );
    expect(out.messages.some((m) => m.text === 'ignore me')).toBe(false);
    expect(out.messages[0].text).toBe('message 6');
  });

  it('keeps only valid products, offer, mode, length and language', () => {
    const out = cleanBrainstormInput({
      messages: [{ role: 'user', text: 'hi' }],
      productIds: [P1, P1, 'nope', P2],
      offerId: O1,
      mode: 'faceless',
      targetSeconds: 500,
      language: 'Hinglish',
    });
    expect(out.productIds).toEqual([P1, P2]);
    expect(out.offerId).toBe(O1);
    expect(out.mode).toBe('faceless');
    expect(out.targetSeconds).toBe(120);
    expect(out.language).toBe('hinglish');

    const bad = cleanBrainstormInput({
      messages: 'x',
      offerId: 'x',
      mode: 'mixed',
      language: 'not a language!',
    });
    expect(bad).toEqual({
      messages: [],
      productIds: [],
      offerId: null,
      mode: null,
      targetSeconds: null,
      language: null,
    });
  });
});

describe('prompts', () => {
  it('states the no-invented-prices rule, the mode and the length when picked', () => {
    const system = studioBrainstormSystemPrompt(facts, {
      language: 'hinglish',
      mode: 'avatar',
      targetSeconds: 30,
    });
    expect(system).toContain('Never invent prices');
    expect(system).toContain('Every idea is mode "avatar"');
    expect(system).toContain('about 30 seconds');
    expect(system).toContain('Hinglish');
    expect(system).toContain('"best quality"');
  });

  it('lets the AI pick the mode and length when not picked', () => {
    const system = studioBrainstormSystemPrompt(facts, {
      language: 'en',
      mode: null,
      targetSeconds: null,
    });
    expect(system).toContain('Pick the mode that suits each idea');
    expect(system).toContain('Suggest a length per idea');
  });

  it('lists products, offer and the conversation', () => {
    const prompt = studioBrainstormUserPrompt(
      facts,
      [
        { role: 'user', text: 'Ideas for Diwali?' },
        { role: 'assistant', text: 'Here are two.' },
      ],
      'Fix the numbers.',
    );
    expect(prompt).toContain('P1: Statuario Marble (Italian marble)');
    expect(prompt).toContain('P2: Black Galaxy');
    expect(prompt).toContain('Terms: 10% off on slabs');
    expect(prompt).toContain('PERSON: Ideas for Diwali?');
    expect(prompt).toContain('YOU: Here are two.');
    expect(prompt).toContain('FIX THIS IN THE NEW VERSION');
  });
});

describe('normalizeBrainstorm', () => {
  const opts = {
    productRefs: { P1, P2 },
    pickedProductIds: [P1],
    mode: null,
    targetSeconds: null,
  };

  it('cleans ideas, maps product refs and drops empty or duplicate ideas', () => {
    const out = normalizeBrainstorm(
      {
        reply: '  Here you go  ',
        ideas: [
          {
            title: 'Why Statuario #marble',
            hook: 'Ever wondered why Statuario costs more?',
            angle: 'Explains the stone',
            outline: ['Hook', 'Veins', '', 'CTA'],
            brief: 'Talk about the veins.',
            productRefs: ['p2', P1, 'P9'],
            targetSeconds: 5,
            mode: 'faceless',
          },
          {
            title: 'Why Statuario #marble',
            hook: 'Ever wondered why Statuario costs more?',
            brief: 'dup',
          },
          { title: '', hook: 'no title', brief: 'x' },
          { title: 'No products', hook: 'Hook', brief: 'Brief', mode: 'x' },
          'junk',
        ],
      },
      opts,
    );
    expect(out.reply).toBe('Here you go');
    expect(out.ideas).toHaveLength(2);
    const [a, b] = out.ideas;
    expect(a.title).toBe('Why Statuario');
    expect(a.outline).toEqual(['Hook', 'Veins', 'CTA']);
    expect(a.productIds).toEqual([P2, P1]);
    expect(a.targetSeconds).toBe(15);
    expect(a.mode).toBe('faceless');
    expect(a.id).toBe(brainstormIdeaId(a.title, a.hook));
    // No product named: the picked ones; unknown mode: on_camera; no length: default.
    expect(b.productIds).toEqual([P1]);
    expect(b.mode).toBe('on_camera');
    expect(b.targetSeconds).toBe(45);
  });

  it('forces the picked mode and length and caps the number of ideas', () => {
    const ideas = Array.from({ length: 8 }, (_, i) => ({
      title: `Idea ${i}`,
      hook: `Hook ${i}`,
      brief: 'Brief',
      mode: 'faceless',
      targetSeconds: 90,
    }));
    const out = normalizeBrainstorm(
      { reply: 'ok', ideas },
      { ...opts, mode: 'avatar', targetSeconds: 30 },
    );
    expect(out.ideas).toHaveLength(STUDIO_BRAINSTORM_MAX_IDEAS);
    expect(out.ideas.every((i) => i.mode === 'avatar')).toBe(true);
    expect(out.ideas.every((i) => i.targetSeconds === 30)).toBe(true);
  });

  it('builds a brief from the hook and outline when the AI left it empty', () => {
    const out = normalizeBrainstorm(
      {
        reply: '',
        ideas: [{ title: 'T', hook: 'The hook.', outline: ['One', 'Two'] }],
      },
      opts,
    );
    expect(out.ideas[0].brief).toBe('The hook. One Two');
  });
});

describe('dropIdeasWithUnknownNumbers', () => {
  it('drops ideas with numbers that are not in the facts or the chat', () => {
    const known = studioBrainstormKnownText(facts, [
      { role: 'user', text: 'We deliver in 3 days' },
      { role: 'assistant', text: 'Free fitting for 500 customers' },
    ]);
    const base = {
      angle: '',
      outline: [],
      productIds: [],
      targetSeconds: 45,
      mode: 'on_camera' as const,
    };
    const { kept, invented } = dropIdeasWithUnknownNumbers(
      [
        { ...base, id: 'a', title: 'Offer', hook: '10% off now', brief: 'b' },
        { ...base, id: 'b', title: 'Speed', hook: 'In 3 days', brief: 'b' },
        { ...base, id: 'c', title: 'Fake', hook: 'Rs 999 only', brief: 'b' },
        {
          ...base,
          id: 'd',
          title: 'Fake 2',
          hook: '500 happy homes',
          brief: '',
        },
      ],
      known,
    );
    expect(kept.map((i) => i.id)).toEqual(['a', 'b']);
    expect(invented).toEqual(expect.arrayContaining(['999', '500']));
  });
});

describe('dryRunBrainstorm', () => {
  it('is deterministic and uses the picked products, mode and length', () => {
    const input = cleanBrainstormInput({
      messages: [{ role: 'user', text: 'Diwali video' }],
      productIds: [P1],
      mode: 'avatar',
      targetSeconds: 20,
    });
    const opts = { productNames: ['Statuario Marble'], productIds: [P1] };
    const a = dryRunBrainstorm(input, opts);
    expect(a).toEqual(dryRunBrainstorm(input, opts));
    expect(a.reply).toContain('Diwali video');
    expect(a.ideas).toHaveLength(2);
    expect(a.ideas.every((i) => i.mode === 'avatar')).toBe(true);
    expect(a.ideas.every((i) => i.targetSeconds === 20)).toBe(true);
    expect(a.ideas.every((i) => i.productIds[0] === P1)).toBe(true);
    expect(new Set(a.ideas.map((i) => i.id)).size).toBe(2);
  });
});
