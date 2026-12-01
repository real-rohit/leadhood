import {
  STUDIO_MAX_LINE_WORDS,
  STUDIO_MAX_TARGET_SECONDS,
  STUDIO_MIN_TARGET_SECONDS,
  clampTargetSeconds,
  cleanSpokenLine,
  countWords,
  dryRunRewriteLine,
  dryRunScript,
  estimateLineSeconds,
  fitOneLine,
  lengthFeedback,
  normalizeHashtags,
  normalizeScript,
  resolvePostIdea,
  scriptToTeleprompterLines,
  splitTeleprompterLine,
  studioFactsText,
  studioLanguageRule,
  studioProductDetails,
  studioRewriteLinePrompt,
  studioScriptSystemPrompt,
  studioScriptUserPrompt,
  studioTargetWords,
  validateScript,
  type StudioScriptFacts,
} from './studio-script.util.js';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';

const facts: StudioScriptFacts = {
  business: {
    name: 'Stone eXpert',
    industry: 'Marble and granite',
    description: 'Showroom in Kishangarh',
  },
  products: [
    {
      ref: 'P1',
      id: P1,
      name: 'Makrana White',
      category: 'Marble',
      description: '18 mm slabs, mirror polish',
      details: { size: '8 x 4 ft' },
      photos: 4,
      videos: 1,
    },
  ],
  offer: {
    title: 'Free cutting',
    details: 'On orders above 500 sq ft',
    endsOn: '2026-11-30',
  },
  brandHashtags: ['#StoneExpert', 'marble'],
  maxHashtags: 4,
  bannedPhrases: ['cheap'],
  voiceNotes: 'Speak like a craftsman',
};
const promptOpts = {
  language: 'en',
  targetSeconds: 45,
  aspect: '9:16' as const,
};

describe('studio script util: text helpers', () => {
  it('estimates speaking time at about 2.6 words a second', () => {
    expect(estimateLineSeconds('')).toBe(0);
    expect(
      estimateLineSeconds(
        'one two three four five six seven eight nine ten eleven twelve thirteen',
      ),
    ).toBe(5);
    expect(estimateLineSeconds('Hi')).toBe(0.8);
    expect(studioTargetWords(45)).toBe(117);
  });

  it('clamps the target length', () => {
    expect(clampTargetSeconds(undefined)).toBe(45);
    expect(clampTargetSeconds(3)).toBe(STUDIO_MIN_TARGET_SECONDS);
    expect(clampTargetSeconds(900)).toBe(STUDIO_MAX_TARGET_SECONDS);
    expect(clampTargetSeconds('60')).toBe(60);
  });

  it('keeps only spoken words', () => {
    expect(
      cleanSpokenLine('  **Look** at this "slab" [pause] (smile) 🔥 #marble  '),
    ).toBe('Look at this slab');
    expect(cleanSpokenLine('- First point')).toBe('First point');
    expect(cleanSpokenLine('2. Second point')).toBe('Second point');
    expect(cleanSpokenLine(null)).toBe('');
  });

  it('splits long lines at sentence ends, then commas, then evenly', () => {
    const short = 'This one is short.';
    expect(splitTeleprompterLine(short)).toEqual([short]);

    const sentences = splitTeleprompterLine(
      'We cut every slab in our own factory in Kishangarh. Then we polish it by hand until it shines like a mirror.',
    );
    expect(sentences).toHaveLength(2);
    expect(sentences[0]).toBe(
      'We cut every slab in our own factory in Kishangarh.',
    );

    const run = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ');
    const parts = splitTeleprompterLine(run);
    expect(parts.join(' ')).toBe(run);
    for (const p of parts)
      expect(countWords(p)).toBeLessThanOrEqual(STUDIO_MAX_LINE_WORDS);

    const clauses = splitTeleprompterLine(
      'When you pick marble for a kitchen, look at the thickness first, then the polish, then how the veins run across it.',
    );
    for (const p of clauses)
      expect(countWords(p)).toBeLessThanOrEqual(STUDIO_MAX_LINE_WORDS);
    expect(clauses.join(' ')).toContain('look at the thickness first,');
  });

  it('keeps one rewritten line as one line', () => {
    const long = Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ');
    expect(countWords(fitOneLine(long))).toBeLessThanOrEqual(
      STUDIO_MAX_LINE_WORDS,
    );
    expect(fitOneLine('"Come and see it."')).toBe('Come and see it.');
  });

  it('normalises hashtags', () => {
    expect(
      normalizeHashtags(
        ['#Marble', 'marble', 'Italian Marble!', '', '2026', 'granite'],
        3,
      ),
    ).toEqual(['#Marble', '#ItalianMarble', '#granite']);
    expect(normalizeHashtags('#a, #b #c')).toEqual(['#a', '#b', '#c']);
    expect(normalizeHashtags(null)).toEqual([]);
  });

  it('keeps buyer-facing product details only', () => {
    expect(
      studioProductDetails({
        finish: 'Mirror polish',
        thickness_mm: 18,
        cost_price: 90,
        price_per_sqft: 220,
        vendor_name: 'ABC',
        image_url: 'https://x',
        form_state: 'open',
        notes: 'x'.repeat(200),
        origin: ' Makrana ',
      }),
    ).toEqual({
      finish: 'Mirror polish',
      'thickness mm': '18',
      origin: 'Makrana',
    });
    expect(studioProductDetails(null)).toEqual({});
  });

  it('finds a post idea by position or title', () => {
    const topics = [{ title: 'Delivery time' }, { title: 'Slab sizes' }];
    expect(resolvePostIdea(topics, '2')).toBe(topics[1]);
    expect(resolvePostIdea(topics, 'idea-1')).toBe(topics[0]);
    expect(resolvePostIdea(topics, 'slab sizes')).toBe(topics[1]);
    expect(resolvePostIdea(topics, '9')).toBeNull();
    expect(resolvePostIdea(topics, 'something else')).toBeNull();
    expect(resolvePostIdea(null, '1')).toBeNull();
  });
});

describe('studio script util: prompts', () => {
  it('states the camera, grounding and B-roll rules', () => {
    const system = studioScriptSystemPrompt(facts, promptOpts);
    expect(system).toContain('Stone eXpert');
    expect(system).toMatch(/natural spoken English/);
    expect(system).toContain(`at most ${STUDIO_MAX_LINE_WORDS} words`);
    expect(system).toMatch(/Never invent prices/);
    expect(system).toMatch(/first line is the hook/);
    expect(system).toMatch(/last line is the call to action/);
    expect(system).toMatch(/"ai_image" and "ai_video" are only suggestions/);
    expect(system).toContain('"cheap"');
    expect(system).toContain('Speak like a craftsman');
    expect(system).not.toMatch(/\n\n\n/);
  });

  it('uses the picked tone over the brand tone', () => {
    const withBrand = { ...facts, brandTone: 'formal' };
    expect(studioScriptSystemPrompt(withBrand, promptOpts)).toContain(
      'Tone: formal.',
    );
    const picked = studioScriptSystemPrompt(withBrand, {
      ...promptOpts,
      tone: 'energetic',
    });
    expect(picked).toMatch(/upbeat and quick/);
    expect(picked).not.toContain('Tone: formal.');
  });

  it('writes the language rule for known and free-text languages', () => {
    expect(studioLanguageRule('en')).toMatch(/English/);
    expect(studioLanguageRule(undefined)).toMatch(/English/);
    expect(studioLanguageRule('hinglish')).toMatch(/Hinglish/);
    expect(studioLanguageRule('hi')).toMatch(/Devanagari/);
    expect(studioLanguageRule('Gujarati')).toMatch(/spoken Gujarati/);
  });

  it('lists the facts, the product media and the length', () => {
    const user = studioScriptUserPrompt(facts, promptOpts);
    expect(user).toContain('P1: Makrana White (Marble)');
    expect(user).toContain('Media: 4 photo(s), 1 video(s)');
    expect(user).toContain('Terms: On orders above 500 sq ft');
    expect(user).toContain('about 117 words in total (45 seconds spoken)');
    expect(user).toContain('at most 4.');
    expect(user).toContain('#StoneExpert #marble');
    expect(user).toContain('9:16 (vertical, phone)');
    expect(user).not.toContain('FIX THIS');
    expect(studioScriptUserPrompt(facts, promptOpts, 'Too long.')).toContain(
      'FIX THIS IN THE NEW VERSION\nToo long.',
    );
  });

  it('gathers every quotable fact for the number check', () => {
    const text = studioFactsText(facts);
    expect(text).toContain('18 mm slabs');
    expect(text).toContain('size 8 x 4 ft');
    expect(text).toContain('500 sq ft');
  });

  it('marks the line to rewrite inside the full script', () => {
    const script = dryRunScript({ topic: 'Italian marble' });
    const line = script.lines[1];
    const prompt = studioRewriteLinePrompt(script, line, 'Make it shorter');
    expect(prompt).toContain(`>> ${line.text}`);
    expect(prompt).toContain('Make it shorter');
    expect(prompt).toContain('a body line');
  });
});

describe('studio script util: normalizeScript', () => {
  const raw = {
    title: '  "Makrana White" in your home  ',
    lines: [
      {
        text: 'Why does everyone ask for Makrana White?',
        role: 'body',
        brollKind: 'none',
        brollDescription: '',
        productRef: '',
      },
      {
        text: 'It is 18 mm thick and we polish it to a mirror finish in our own factory, so every slab that leaves us is ready to lay.',
        role: 'body',
        brollKind: 'product_video',
        brollDescription: 'Slow pan over a polished slab',
        productRef: 'p1',
      },
      {
        text: '   ',
        role: 'body',
        brollKind: 'none',
        brollDescription: '',
        productRef: '',
      },
      {
        text: 'This is how it looks in a finished living room.',
        role: 'cta',
        brollKind: 'ai_image',
        brollDescription: 'A bright living room with white marble floor',
        productRef: '',
      },
      {
        text: 'A second product nobody picked.',
        role: 'hook',
        brollKind: 'product_photo',
        brollDescription: 'Another slab',
        productRef: 'P7',
      },
      {
        text: 'Message us on WhatsApp for the catalogue. 👍',
        role: 'cta',
        brollKind: 'stock',
        brollDescription: '',
        productRef: '',
      },
    ],
    hashtags: ['#MakranaWhite', 'makranawhite', 'Marble Flooring'],
  };

  it('gives stable ids, short lines, roles and timings', () => {
    const script = normalizeScript(raw, {
      language: 'en',
      productIds: [P1],
      productRefs: { P1 },
    });
    expect(script.title).toBe('Makrana White in your home');
    expect(script.lines.map((l) => l.id)).toEqual(
      script.lines.map((_, i) => `l${i + 1}`),
    );
    for (const line of script.lines) {
      expect(countWords(line.text)).toBeLessThanOrEqual(STUDIO_MAX_LINE_WORDS);
      expect(line.estSeconds).toBe(estimateLineSeconds(line.text));
    }
    expect(script.lines[0].role).toBe('hook');
    expect(script.lines[script.lines.length - 1].role).toBe('cta');
    expect(script.lines.slice(1, -1).every((l) => l.role === 'body')).toBe(
      true,
    );
    expect(script.hook).toBe('Why does everyone ask for Makrana White?');
    expect(script.cta).toBe('Message us on WhatsApp for the catalogue.');
    expect(script.hashtags).toEqual(['#MakranaWhite', '#MarbleFlooring']);
    expect(script.language).toBe('en');
    expect(script.estSeconds).toBeCloseTo(
      script.lines.reduce((s, l) => s + l.estSeconds, 0),
      1,
    );
    expect(validateScript(script)).toEqual([]);
  });

  it('links B-roll to lines and products, one slot per line', () => {
    const script = normalizeScript(raw, {
      language: 'en',
      productIds: [P1],
      productRefs: { P1 },
    });
    expect(script.brollSlots.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    const [video, image, photo] = script.brollSlots;
    // The long line was split: the slot stays on its first part.
    expect(video).toMatchObject({
      lineId: 'l2',
      kind: 'product_video',
      productId: P1,
      startPct: 0,
      endPct: 1,
    });
    expect(image).toMatchObject({ kind: 'ai_image', productId: null });
    // An unknown product reference falls back to the only product of the video.
    expect(photo).toMatchObject({ kind: 'product_photo', productId: P1 });
    // The stock slot had nothing to show, so it is dropped.
    expect(script.brollSlots.some((s) => s.kind === 'stock')).toBe(false);
    const lineIds = new Set(script.lines.map((l) => l.id));
    expect(script.brollSlots.every((s) => lineIds.has(s.lineId))).toBe(true);
  });

  it('turns product slots into picture ideas when the video has no product', () => {
    const script = normalizeScript(raw, { language: 'en' });
    expect(script.brollSlots.every((s) => s.productId === null)).toBe(true);
    expect(script.brollSlots.map((s) => s.kind)).toEqual([
      'ai_image',
      'ai_image',
      'ai_image',
    ]);
  });

  it('drops slot kinds the org has switched off', () => {
    const script = normalizeScript(raw, {
      productIds: [P1],
      productRefs: { P1 },
      allowedKinds: ['product_photo', 'product_video', 'showcase'],
    });
    expect(script.brollSlots.map((s) => s.kind)).toEqual([
      'product_video',
      'product_photo',
    ]);
  });

  it('keeps ids of an edited script and never renumbers the other lines', () => {
    const edited = normalizeScript(
      {
        title: 'Edited',
        language: 'hinglish',
        editedByUser: true,
        lines: [
          { id: 'l1', text: 'Hook line here.', role: 'hook', estSeconds: 99 },
          { id: 'l4', text: 'A line that was kept.', role: 'body' },
          { text: 'A brand new line.' },
          { id: 'l4', text: 'A copy with the same id.' },
          { id: 'l9', text: 'Message us today.', role: 'cta' },
        ],
        brollSlots: [
          {
            id: 's2',
            lineId: 'l4',
            kind: 'product_photo',
            description: 'Slab',
            productId: P2,
            startPct: 0.5,
            endPct: 0.55,
          },
          {
            id: 's2',
            lineId: 'l9',
            kind: 'ai_video',
            description: 'A truck leaving',
            productId: 'not-allowed',
          },
          {
            id: 's7',
            lineId: 'l404',
            kind: 'ai_image',
            description: 'Lost slot',
          },
          {
            id: 's8',
            lineId: 'l4',
            kind: 'ai_image',
            description: 'Second slot on one line',
          },
        ],
        hashtags: [],
      },
      { productIds: [P1, P2] },
    );
    expect(edited.lines.map((l) => l.id)).toEqual([
      'l1',
      'l4',
      'l2',
      'l3',
      'l9',
    ]);
    expect(edited.lines[0].estSeconds).toBe(
      estimateLineSeconds('Hook line here.'),
    );
    expect(edited.language).toBe('hinglish');
    expect(edited.editedByUser).toBe(true);
    expect(edited.brollSlots).toHaveLength(2);
    expect(edited.brollSlots[0]).toMatchObject({
      id: 's2',
      lineId: 'l4',
      productId: P2,
    });
    expect(
      edited.brollSlots[0].endPct! - edited.brollSlots[0].startPct!,
    ).toBeCloseTo(0.2, 5);
    expect(edited.brollSlots[1]).toMatchObject({
      lineId: 'l9',
      kind: 'ai_video',
      productId: null,
    });
    expect(edited.brollSlots[1].id).not.toBe('s2');
    expect(validateScript(edited)).toEqual([]);
  });

  it('survives junk input', () => {
    for (const junk of [
      null,
      undefined,
      'text',
      42,
      {},
      { lines: 'no' },
      { lines: [null, 3, {}] },
    ]) {
      const script = normalizeScript(junk);
      expect(script.lines.length).toBeLessThanOrEqual(1);
      expect(script.brollSlots).toEqual([]);
      expect(script.language).toBe('en');
      expect(script.title).toBeTruthy();
    }
    expect(
      normalizeScript({ lines: ['Plain string line.', 'Second one.'] }).lines,
    ).toHaveLength(2);
  });
});

describe('studio script util: validateScript', () => {
  it('reports what blocks recording', () => {
    expect(validateScript(null)).toEqual(['The script has no lines yet.']);
    const script = normalizeScript({ lines: ['Hook.', 'Body.', 'Call us.'] });
    expect(validateScript(script)).toEqual([]);

    const broken = {
      ...script,
      lines: [
        {
          ...script.lines[0],
          text: Array.from({ length: 20 }, () => 'word').join(' '),
        },
        { ...script.lines[1], id: script.lines[0].id },
        { ...script.lines[2], text: ' ' },
      ],
      brollSlots: [
        {
          id: 's1',
          lineId: 'l77',
          kind: 'ai_image' as const,
          description: 'x',
        },
      ],
    };
    const issues = validateScript(broken);
    expect(issues.some((i) => /20 words/.test(i))).toBe(true);
    expect(issues.some((i) => /no unique id/.test(i))).toBe(true);
    expect(issues.some((i) => /Line 3 is empty/.test(i))).toBe(true);
    expect(issues.some((i) => /not in the script/.test(i))).toBe(true);
  });

  it('refuses a script longer than one take', () => {
    const lines = Array.from({ length: 60 }, (_, i) => ({
      id: `l${i + 1}`,
      text: 'one two three four five six seven eight nine ten eleven twelve',
      estSeconds: 4.6,
    }));
    const issues = validateScript({
      title: 't',
      hook: '',
      cta: '',
      lines,
      brollSlots: [],
      hashtags: [],
      language: 'en',
      estSeconds: 276,
    });
    expect(
      issues.some((i) => /One take can be up to 180 seconds/.test(i)),
    ).toBe(true);
  });

  it('says when the length is off target', () => {
    const script = normalizeScript({ lines: ['Hook line.', 'Call us today.'] });
    expect(lengthFeedback(script, 45)).toMatch(/only 5 words/);
    expect(
      lengthFeedback(dryRunScript({ topic: 'x' }, { targetSeconds: 45 }), 45),
    ).toBeNull();
  });
});

describe('studio script util: teleprompter + dry run', () => {
  it('gives the recorder plain lines', () => {
    const script = normalizeScript({ lines: ['Hook  line.', 'Call us.'] });
    expect(scriptToTeleprompterLines(script)).toEqual([
      'Hook line.',
      'Call us.',
    ]);
    expect(scriptToTeleprompterLines(null)).toEqual([]);
  });

  it('makes the same valid script for the same source', () => {
    const source = {
      productIds: [P1, P2],
      targetSeconds: 30,
      tone: 'friendly' as const,
    };
    const a = dryRunScript(source, {
      productNames: ['Makrana White', 'Black Galaxy'],
    });
    const b = dryRunScript(source, {
      productNames: ['Makrana White', 'Black Galaxy'],
    });
    expect(a).toEqual(b);
    expect(validateScript(a)).toEqual([]);
    expect(a.title).toContain('dry run');
    expect(a.lines[0].role).toBe('hook');
    expect(a.lines[0].text).toContain('Makrana White');
    expect(a.lines[a.lines.length - 1].role).toBe('cta');
    expect(a.estSeconds).toBeLessThanOrEqual(30 + 5);
    expect(a.estSeconds).toBeGreaterThan(15);
    expect(a.brollSlots.length).toBeGreaterThan(0);
    for (const slot of a.brollSlots) {
      expect(['product_photo', 'showcase']).toContain(slot.kind);
      expect([P1, P2]).toContain(slot.productId);
    }
    // The face stays on screen for the hook and the call to action.
    const edge = new Set([a.lines[0].id, a.lines[a.lines.length - 1].id]);
    expect(a.brollSlots.some((s) => edge.has(s.lineId))).toBe(false);
  });

  it('follows the asked length and works without products', () => {
    const short = dryRunScript(
      { topic: 'Italian marble arrivals' },
      { targetSeconds: 15 },
    );
    const long = dryRunScript(
      { topic: 'Italian marble arrivals' },
      { targetSeconds: 120 },
    );
    expect(long.lines.length).toBeGreaterThan(short.lines.length);
    expect(long.estSeconds).toBeLessThanOrEqual(125);
    expect(validateScript(long)).toEqual([]);
    expect(
      short.brollSlots.every(
        (s) => s.kind === 'ai_image' && s.productId === null,
      ),
    ).toBe(true);
    expect(dryRunScript(null).lines.length).toBeGreaterThanOrEqual(3);
    expect(
      dryRunScript(
        { offerId: 'o1' },
        { offerTitle: 'Free cutting' },
      ).lines.some((l) => /offer running/.test(l.text)),
    ).toBe(true);
  });

  it('rewrites a line without AI in dry run', () => {
    const script = dryRunScript({ topic: 'granite' });
    const line = script.lines[2];
    const shorter = dryRunRewriteLine(line, 'make it shorter');
    expect(shorter.id).toBe(line.id);
    expect(countWords(shorter.text)).toBeLessThan(countWords(line.text));
    const other = dryRunRewriteLine(line, 'more natural');
    expect(other.text).not.toBe(line.text);
    expect(countWords(other.text)).toBeLessThanOrEqual(STUDIO_MAX_LINE_WORDS);
    expect(other.estSeconds).toBe(estimateLineSeconds(other.text));
  });
});
