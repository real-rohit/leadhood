import { RetrieveService } from './retrieve.service.js';
import { messages } from '../../../../core/database/schema/conversations.js';
import { segmentPlaybooks } from '../../../../core/database/schema/business_rules.js';
import { leadStages } from '../../../../core/database/schema/leads.js';

describe('RetrieveService', () => {
  const baseContext = {
    businessProfile: { name: 'Stone Expert', industry: 'marble' },
    agentPersona: undefined,
    knowledge: { reviews: [], projects: [], faqs: [] },
    behaviorRules: [],
    pricingRules: [],
    escalationRules: [],
    negotiationRules: null,
    objectionPlaybooks: [
      { objectionType: 'PRICE', segmentId: null, instructions: 'Generic price framing.' },
      { objectionType: 'PRICE', segmentId: 'seg-builder', instructions: 'Builder-specific price framing.' },
      { objectionType: 'TRUST', segmentId: null, instructions: 'Share testimonials.' },
    ],
  };

  /**
   * Table-aware mock: `.from(table)` remembers which table this query chain is for, so `.limit()`
   * (the terminal call for both the recentMessages and segmentPlaybooks queries in RetrieveService)
   * can resolve different data per table instead of one shared mock value.
   */
  function buildService(opts?: {
    recentMessagesRows?: any[];
    segmentPlaybookRows?: any[];
    stageRows?: any[];
    context?: any;
  }) {
    const recentMessagesRows = opts?.recentMessagesRows ?? [];
    const segmentPlaybookRows = opts?.segmentPlaybookRows ?? [];
    const stageRows = opts?.stageRows ?? [];
    const contextBuilder = {
      buildContext: jest.fn().mockResolvedValue(opts?.context ?? baseContext),
    } as any;

    let currentTable: unknown;
    const db: any = {
      select: jest.fn().mockReturnThis(),
      from: jest.fn((table: unknown) => {
        currentTable = table;
        return db;
      }),
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockImplementation(() => {
        if (currentTable === segmentPlaybooks) return segmentPlaybookRows;
        if (currentTable === leadStages) return stageRows;
        return recentMessagesRows;
      }),
    };
    const dbService = { db } as any;
    return { service: new RetrieveService(contextBuilder, dbService), contextBuilder, db };
  }

  it('resolves the generic objection playbook when no segment is given', async () => {
    const { service } = buildService();
    const result = await service.retrieve('org-1', 'conv-1', 'PRICE', null);
    expect(result.matchedObjectionResponse).toEqual(baseContext.objectionPlaybooks[0]);
  });

  it('prefers the segment-specific objection playbook over the generic one', async () => {
    const { service } = buildService();
    const result = await service.retrieve('org-1', 'conv-1', 'PRICE', 'seg-builder');
    expect(result.matchedObjectionResponse).toEqual(baseContext.objectionPlaybooks[1]);
  });

  it('falls back to the generic playbook when the segment has no specific one for that type', async () => {
    const { service } = buildService();
    const result = await service.retrieve('org-1', 'conv-1', 'TRUST', 'seg-builder');
    expect(result.matchedObjectionResponse).toEqual(baseContext.objectionPlaybooks[2]);
  });

  it('returns null when no objection was matched (NONE)', async () => {
    const { service } = buildService();
    const result = await service.retrieve('org-1', 'conv-1', 'NONE', null);
    expect(result.matchedObjectionResponse).toBeNull();
  });

  it('returns null when matchedObjectionPlaybook is null/undefined', async () => {
    const { service } = buildService();
    expect(
      (await service.retrieve('org-1', 'conv-1', null, null)).matchedObjectionResponse,
    ).toBeNull();
    expect(
      (await service.retrieve('org-1', 'conv-1', undefined, null)).matchedObjectionResponse,
    ).toBeNull();
  });

  it('returns null (not throw) when the matched type does not exist in the fetched playbooks', async () => {
    const { service } = buildService();
    const result = await service.retrieve('org-1', 'conv-1', 'COMPETITOR', null);
    expect(result.matchedObjectionResponse).toBeNull();
  });

  it('fetches the segment playbook for the given segment', async () => {
    const row = { id: 'sp-1', segmentId: 'seg-builder', toneGuidance: 'Speak like a project consultant.' };
    const { service } = buildService({ segmentPlaybookRows: [row] });
    const result = await service.retrieve('org-1', 'conv-1', 'NONE', 'seg-builder');
    expect(result.segmentPlaybook).toEqual(row);
  });

  it('returns null segmentPlaybook when segmentId is not provided (skips the query)', async () => {
    const { service, db } = buildService();
    const result = await service.retrieve('org-1', 'conv-1', 'NONE', null);
    expect(result.segmentPlaybook).toBeNull();
    expect(db.from).not.toHaveBeenCalledWith(segmentPlaybooks);
  });

  it('returns null segmentPlaybook when the segment has no active playbook row', async () => {
    const { service } = buildService({ segmentPlaybookRows: [] });
    const result = await service.retrieve('org-1', 'conv-1', 'NONE', 'seg-unknown');
    expect(result.segmentPlaybook).toBeNull();
  });

  it('returns empty requiredFields when neither stageId nor a segment playbook is given', async () => {
    const { service, db } = buildService();
    const result = await service.retrieve('org-1', 'conv-1', 'NONE', null);
    expect(result.requiredFields).toEqual([]);
    expect(db.from).not.toHaveBeenCalledWith(leadStages);
  });

  it('resolves requiredFields from the stage exit criteria alone when no segment playbook exists', async () => {
    const { service } = buildService({
      stageRows: [{ exitCriteria: [{ key: 'quantity', label: 'Quantity known' }] }],
    });
    const result = await service.retrieve('org-1', 'conv-1', 'NONE', null, {
      stageId: 'stage-1',
    });
    expect(result.requiredFields).toEqual([
      { key: 'quantity', label: 'Quantity known', type: 'string', source: 'stage' },
    ]);
  });

  it('merges stage exit criteria with the segment playbook required fields', async () => {
    const { service } = buildService({
      stageRows: [{ exitCriteria: [{ key: 'quantity', label: 'Quantity known' }] }],
      segmentPlaybookRows: [
        {
          id: 'sp-1',
          segmentId: 'seg-builder',
          requiredFields: [
            { key: 'quantity', label: 'Required sqft', type: 'number' },
            { key: 'timeline', label: 'Project timeline', type: 'string' },
          ],
        },
      ],
    });
    const result = await service.retrieve('org-1', 'conv-1', 'NONE', 'seg-builder', {
      stageId: 'stage-1',
    });
    const byKey = Object.fromEntries(result.requiredFields.map((f) => [f.key, f]));
    expect(byKey.quantity).toEqual({
      key: 'quantity',
      label: 'Required sqft',
      type: 'number',
      source: 'stage+segment',
    });
    expect(byKey.timeline).toEqual({
      key: 'timeline',
      label: 'Project timeline',
      type: 'string',
      source: 'segment',
    });
  });

  it('passes through recent messages and the full context untouched', async () => {
    const rows = [{ senderType: 'customer', content: 'hi', createdAt: new Date(), isInternal: false, metadata: null }];
    const { service, contextBuilder, db } = buildService({ recentMessagesRows: rows });
    const result = await service.retrieve('org-1', 'conv-1', 'NONE', null, {
      queryText: 'marble price',
      messageLimit: 5,
    });
    expect(result.recentMessages).toEqual(rows);
    expect(result.context).toEqual(baseContext);
    expect(contextBuilder.buildContext).toHaveBeenCalledWith('org-1', 'marble price');
    expect(db.from).toHaveBeenCalledWith(messages);
  });

  describe('matchedBehaviorRules (§10k — semantic rule matching)', () => {
    const coreRule = { ruleName: 'Mirror language', isCoreRule: true, embedding: null };
    const matchingRule = { ruleName: 'Discount policy', isCoreRule: false, embedding: [1, 0, 0] };
    const unrelatedRule = { ruleName: 'Warranty terms', isCoreRule: false, embedding: [0, 1, 0] };
    const notYetEmbeddedRule = { ruleName: 'New rule', isCoreRule: false, embedding: null };

    function contextWith(behaviorRules: any[], queryEmbedding: number[] | null) {
      return { ...baseContext, behaviorRules, queryEmbedding };
    }

    it('always includes core rules regardless of similarity', async () => {
      const { service } = buildService({
        context: contextWith([coreRule, unrelatedRule], [1, 0, 0]),
      });
      const result = await service.retrieve('org-1', 'conv-1', 'NONE', null);
      expect(result.matchedBehaviorRules).toContainEqual(coreRule);
    });

    it('includes a non-core rule whose embedding matches the query above threshold', async () => {
      const { service } = buildService({
        context: contextWith([matchingRule], [1, 0, 0]),
      });
      const result = await service.retrieve('org-1', 'conv-1', 'NONE', null);
      expect(result.matchedBehaviorRules).toContainEqual(matchingRule);
    });

    it('excludes a non-core rule whose embedding is orthogonal to the query (below threshold)', async () => {
      const { service } = buildService({
        context: contextWith([matchingRule, unrelatedRule], [1, 0, 0]),
      });
      const result = await service.retrieve('org-1', 'conv-1', 'NONE', null);
      expect(result.matchedBehaviorRules).toContainEqual(matchingRule);
      expect(result.matchedBehaviorRules).not.toContainEqual(unrelatedRule);
    });

    it('includes a rule that has not been embedded yet (fail-open, not silently dropped)', async () => {
      const { service } = buildService({
        context: contextWith([unrelatedRule, notYetEmbeddedRule], [1, 0, 0]),
      });
      const result = await service.retrieve('org-1', 'conv-1', 'NONE', null);
      expect(result.matchedBehaviorRules).toContainEqual(notYetEmbeddedRule);
      expect(result.matchedBehaviorRules).not.toContainEqual(unrelatedRule);
    });

    it('includes every rule when there is no query embedding (nothing to compare against)', async () => {
      const { service } = buildService({
        context: contextWith([matchingRule, unrelatedRule, notYetEmbeddedRule], null),
      });
      const result = await service.retrieve('org-1', 'conv-1', 'NONE', null);
      expect(result.matchedBehaviorRules).toHaveLength(3);
    });

    it('caps semantic matches at the configured max, keeping the highest-scoring ones', async () => {
      const rules = Array.from({ length: 10 }, (_, i) => ({
        ruleName: `Rule ${i}`,
        isCoreRule: false,
        embedding: [1, 0, 0],
      }));
      const { service } = buildService({ context: contextWith(rules, [1, 0, 0]) });
      const result = await service.retrieve('org-1', 'conv-1', 'NONE', null);
      expect(result.matchedBehaviorRules.length).toBeLessThanOrEqual(5);
    });
  });
});
