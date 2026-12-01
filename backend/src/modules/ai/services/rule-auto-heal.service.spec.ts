import { RuleAutoHealService } from './rule-auto-heal.service.js';

describe('RuleAutoHealService.autoHealRules — §10k embedding backfill', () => {
  function buildService(opts: { rows: any[]; generateTextText?: string; coreCount?: number; maxCoreRules?: number; tagFailure?: boolean }) {
    const setMock = jest.fn();
    const updateWhereMock = jest.fn().mockResolvedValue(undefined);
    const db: any = {
      select: jest.fn().mockReturnThis(),
      from: jest.fn().mockReturnThis(),
      // Awaited directly = the always-on rule count query; .limit() = the rules needing heal.
      where: jest.fn().mockImplementation(() =>
        Object.assign(Promise.resolve([{ count: opts.coreCount ?? 0 }]), {
          limit: jest.fn().mockResolvedValue(opts.rows),
        }),
      ),
      update: jest.fn().mockReturnValue({
        set: (arg: unknown) => {
          setMock(arg);
          return { where: updateWhereMock };
        },
      }),
    };

    const generateEmbedding = jest.fn().mockResolvedValue([0.1, 0.2, 0.3]);
    // Tagging uses structured output; the old generateText JSON mock is parsed into the object.
    const generateText = jest.fn().mockImplementation(async () =>
      opts.tagFailure
        ? Promise.reject(new Error('AI_EMPTY_RESPONSE'))
        : JSON.parse(opts.generateTextText ?? JSON.stringify({ tags: ['pricing'], isCoreRule: false })),
    );
    const getRuleImprovementSettings = jest.fn().mockResolvedValue({ maxCoreRules: opts.maxCoreRules ?? 25 });
    const aiCore = { generateEmbedding, generateStructured: generateText, getRuleImprovementSettings } as any;
    const queue = { add: jest.fn() } as any;

    const service = new RuleAutoHealService({ db } as any, aiCore, queue);
    return { service, db, setMock, updateWhereMock, generateEmbedding, generateText };
  }

  it('generates only the embedding for a rule that already has tags', async () => {
    const rule = {
      id: 'r1',
      organizationId: 'org-1',
      ruleName: 'Discount cap',
      content: 'Never discount more than 10%',
      category: 'Pricing',
      tags: ['pricing', 'discount'],
      embedding: null,
    };
    const { service, generateEmbedding, generateText, setMock } = buildService({ rows: [rule] });

    await service.autoHealRules();

    expect(generateText).not.toHaveBeenCalled();
    expect(generateEmbedding).toHaveBeenCalledWith(
      'org-1',
      'Pricing: Discount cap\nNever discount more than 10%',
    );
    expect(setMock).toHaveBeenCalledWith(
      expect.objectContaining({ embedding: [0.1, 0.2, 0.3] }),
    );
    expect(setMock).not.toHaveBeenCalledWith(expect.objectContaining({ tags: expect.anything() }));
  });

  it('generates only tags for a rule that already has an embedding', async () => {
    const rule = {
      id: 'r2',
      organizationId: 'org-1',
      ruleName: 'Mirror language',
      content: 'Always reply in the customer\'s language',
      category: 'Tone',
      tags: null,
      embedding: [0.9, 0.1, 0.0],
    };
    const { service, generateEmbedding, generateText, setMock } = buildService({ rows: [rule] });

    await service.autoHealRules();

    expect(generateEmbedding).not.toHaveBeenCalled();
    expect(generateText).toHaveBeenCalled();
    expect(setMock).toHaveBeenCalledWith(
      expect.objectContaining({ tags: ['pricing'], isCoreRule: false }),
    );
    expect(setMock).not.toHaveBeenCalledWith(expect.objectContaining({ embedding: expect.anything() }));
  });

  it('never demotes an owner-set core rule when it re-tags an edited rule', async () => {
    const rule = {
      id: 'r-core',
      organizationId: 'org-1',
      ruleName: 'Price Sharing',
      content: 'Share the range from the category minimum',
      category: 'Pricing',
      isCoreRule: true,
      tags: null,
      embedding: [0.1],
    };
    const { service, setMock } = buildService({
      rows: [rule],
      generateTextText: JSON.stringify({ tags: ['pricing'], isCoreRule: false }),
    });

    await service.autoHealRules();

    expect(setMock).toHaveBeenCalledWith(
      expect.objectContaining({ tags: ['pricing'], isCoreRule: true }),
    );
  });

  it('promotes a rule to core only while the always-on limit has room', async () => {
    const rule = (id: string) => ({
      id,
      organizationId: 'org-1',
      ruleName: `Tone ${id}`,
      content: 'Sound natural',
      category: 'Tone',
      isCoreRule: false,
      isActive: true,
      tags: null,
      embedding: [0.1],
    });
    const { service, setMock } = buildService({
      rows: [rule('a'), rule('b')],
      coreCount: 24,
      maxCoreRules: 25,
      generateTextText: JSON.stringify({ tags: ['tone'], isCoreRule: true }),
    });

    await service.autoHealRules();

    expect(setMock).toHaveBeenNthCalledWith(1, expect.objectContaining({ isCoreRule: true }));
    expect(setMock).toHaveBeenNthCalledWith(2, expect.objectContaining({ isCoreRule: false }));
  });

  it('generates both when a rule is missing tags and an embedding', async () => {
    const rule = {
      id: 'r3',
      organizationId: 'org-1',
      ruleName: 'New rule',
      content: 'Some new instruction',
      category: 'General',
      tags: [],
      embedding: null,
    };
    const { service, generateEmbedding, generateText, setMock } = buildService({ rows: [rule] });

    await service.autoHealRules();

    expect(generateText).toHaveBeenCalled();
    expect(generateEmbedding).toHaveBeenCalled();
    expect(setMock).toHaveBeenCalledWith(
      expect.objectContaining({ tags: ['pricing'], embedding: [0.1, 0.2, 0.3] }),
    );
  });

  it('still persists tags when embedding generation fails (partial success, not all-or-nothing)', async () => {
    const rule = {
      id: 'r4',
      organizationId: 'org-1',
      ruleName: 'New rule',
      content: 'Some new instruction',
      category: 'General',
      tags: [],
      embedding: null,
    };
    const { service, setMock, db } = buildService({ rows: [rule] });
    db.update = jest.fn().mockReturnValue({
      set: (arg: unknown) => {
        setMock(arg);
        return { where: jest.fn().mockResolvedValue(undefined) };
      },
    });
    (service as any).aiCore.generateEmbedding = jest
      .fn()
      .mockRejectedValue(new Error('embedding API down'));

    await service.autoHealRules();

    expect(setMock).toHaveBeenCalledWith(
      expect.objectContaining({ tags: ['pricing'] }),
    );
    expect(setMock).toHaveBeenCalledWith(
      expect.not.objectContaining({ embedding: expect.anything() }),
    );
  });

  it('tags through structured output (rule_tagging, tags + isCoreRule schema)', async () => {
    const rule = { id: 'r1', organizationId: 'org', ruleName: 'Min price', content: 'Never below ₹100', category: 'Pricing', tags: null, embedding: [0.1], isCoreRule: false, isActive: true };
    const { service, generateText } = buildService({ rows: [rule] });
    await service.autoHealRules();
    const call = generateText.mock.calls[0];
    expect(call[1]).toBe('rule_tagging');
    expect(call[3].properties.tags.type).toBe('array');
    expect(call[3].required).toEqual(['tags', 'isCoreRule']);
    expect(call[2]).not.toContain('Return ONLY a JSON object');
  });

  it('a tagging failure persists nothing (never "general") and leaves the core flag alone', async () => {
    const rule = { id: 'r1', organizationId: 'org', ruleName: 'Tone', content: 'Be warm', category: 'Tone', tags: null, embedding: [0.1], isCoreRule: true, isActive: true };
    const { service, setMock } = buildService({ rows: [rule], tagFailure: true });
    await service.autoHealRules();
    expect(setMock).not.toHaveBeenCalled();
  });

  it('an empty or "general"-only answer is a failure too', async () => {
    const rule = { id: 'r1', organizationId: 'org', ruleName: 'Tone', content: 'Be warm', category: 'Tone', tags: [], embedding: [0.1], isCoreRule: false, isActive: true };
    const { service, setMock } = buildService({ rows: [rule], generateTextText: JSON.stringify({ tags: ['general'], isCoreRule: true }) });
    await service.autoHealRules();
    expect(setMock).not.toHaveBeenCalled();
  });

  it('does nothing when no rules need healing', async () => {
    const { service, generateEmbedding, generateText } = buildService({ rows: [] });
    await service.autoHealRules();
    expect(generateEmbedding).not.toHaveBeenCalled();
    expect(generateText).not.toHaveBeenCalled();
  });
});
