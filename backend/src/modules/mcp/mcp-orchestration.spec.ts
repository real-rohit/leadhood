import { MCP_TOOLS } from './mcp-tools.catalog';
import { AI_ORCHESTRATION_SETTINGS } from './ai-orchestration-guide';
import { MCP_ORCHESTRATION_TOOLS } from './mcp-orchestration.tools';
import {
  McpOrchestrationService,
  buildOrchestrationStatus,
} from './mcp-orchestration.service';

const toolNames = new Set(MCP_TOOLS.map((t) => t.name));

describe('AI orchestration MCP tools (§10ax)', () => {
  it('every tool the guide points to exists in the catalog', () => {
    const referenced = AI_ORCHESTRATION_SETTINGS.flatMap((s) => [
      ...s.mcpTools.read,
      ...s.mcpTools.write,
    ]);
    expect(referenced.filter((n) => !toolNames.has(n))).toEqual([]);
  });

  it('are in the catalog, read tools are ai.read and read-only, deletes need confirm', () => {
    for (const t of MCP_ORCHESTRATION_TOOLS) {
      expect(toolNames.has(t.name)).toBe(true);
      if (t.annotations?.readOnlyHint) expect(t.scope).toBe('ai.read');
      else expect(t.scope).toBe('ai.write');
      if (t.name.startsWith('delete_')) {
        expect((t.inputSchema as any).required).toContain('confirm');
        expect(t.annotations?.destructiveHint).toBe(true);
      }
    }
  });
});

describe('McpOrchestrationService', () => {
  const actor = { organizationId: 'org', userId: 'u1', scopes: ['*'] } as any;
  const make = (over: Record<string, any> = {}) => {
    const deps = {
      businessRules: {
        getBusinessProfile: jest.fn().mockResolvedValue({
          companyName: 'Shree Ram Stone',
          toneOfVoice: 'warm',
        }),
        upsertBusinessProfile: jest.fn((_o: string, d: any) =>
          Promise.resolve(d),
        ),
        deleteEscalationRule: jest.fn(),
      },
      aiRules: {
        updateRule: jest.fn((_o: string, _id: string, d: any) =>
          Promise.resolve(d),
        ),
      },
      aiCore: {
        getSettings: jest.fn().mockResolvedValue({
          highValueDealThreshold: 500000,
          apiKey: 'secret',
          dailySpendCapUsd: 5,
        }),
        getSpendCapStatus: jest.fn().mockResolvedValue({ dailySpendCapUsd: 5, spentTodayUsd: 0, monthlySpendCapUsd: null }),
        getReopenGuardSettings: jest.fn().mockResolvedValue({ enabled: true, greetingSenderMinHolds: 3 }),
        getSegmentClassificationSettings: jest.fn().mockResolvedValue({
          mode: 'auto',
          autoApplyThreshold: null,
          provisionalThreshold: null,
          switchMargin: 0.15,
          recheckEveryMessages: 5,
          firstMessages: 3,
          requireEvidence: true,
          effective: {
            autoApply: 0.85,
            provisional: 0.6,
            provider: 'gemini',
            model: 'gemini-3.1-flash-lite',
            source: 'provider_default',
            providerDefaults: { autoApply: 0.85, provisional: 0.6 },
          },
        }),
        failedCallsSince: jest.fn().mockResolvedValue({ total: 0, byOperation: {} }),
        getRuleImprovementSettings: jest.fn().mockResolvedValue({
          maxCoreRules: 25,
          ruleAutoApprove: { enabled: false, categories: ['Tone'], actions: ['update'], minFixRate: 0.8, maxRegressions: 0, dailyMax: 3 },
        }),
      },
      segmentPlaybooks: {
        list: jest.fn().mockResolvedValue([]),
        upsert: jest.fn(),
      },
      templateOffers: {},
      nurtureVocab: { updateSegment: jest.fn() },
      stages: {},
      knowledge: {},
      leadFields: { get: jest.fn(), save: jest.fn() },
      ...over,
    };
    const svc = new McpOrchestrationService(
      deps.businessRules as any,
      deps.aiRules as any,
      deps.aiCore as any,
      deps.segmentPlaybooks as any,
      deps.templateOffers as any,
      deps.nurtureVocab as any,
      deps.stages as any,
      deps.knowledge as any,
      deps.leadFields as any,
    );
    return { svc, deps };
  };

  it('update_business_identity keeps fields that were not passed', async () => {
    const { svc, deps } = make();
    await svc.run(actor, 'update_business_identity', {
      agentIdentityName: 'Palak',
    });
    expect(deps.businessRules.upsertBusinessProfile).toHaveBeenCalledWith(
      'org',
      {
        companyName: 'Shree Ram Stone',
        toneOfVoice: 'warm',
        agentIdentityName: 'Palak',
      },
    );
  });

  it('update_customer_type only touches what was passed; null phoneRule removes the rule', async () => {
    const { svc, deps } = make();
    await svc.run(actor, 'update_customer_type', {
      segmentId: 's1',
      phoneRule: null,
    });
    expect(deps.nurtureVocab.updateSegment).not.toHaveBeenCalled();
    expect(deps.segmentPlaybooks.upsert).toHaveBeenCalledWith(
      'org',
      's1',
      { phoneRule: null },
      'u1',
    );
  });

  it('update_customer_type passes recognition criteria through (lists replace, null clears)', async () => {
    const { svc, deps } = make();
    await svc.run(actor, 'update_customer_type', {
      segmentId: 's1',
      labelAliases: ['Type: Vendor', 'Supplier'],
      exampleQuotes: ['hum supplier hain'],
      distinguishesFrom: null,
    });
    expect(deps.nurtureVocab.updateSegment).not.toHaveBeenCalled();
    expect(deps.segmentPlaybooks.upsert).toHaveBeenCalledWith(
      'org',
      's1',
      { labelAliases: ['Type: Vendor', 'Supplier'], exampleQuotes: ['hum supplier hain'], distinguishesFrom: null },
      'u1',
    );
  });

  it('update_lead_fields adds to the saved dictionary; listRemove deletes; listReplace replaces', async () => {
    const saved = [
      { key: 'city', label: 'City' },
      { key: 'team_size', label: 'Team size' },
    ];
    const leadFields = { get: jest.fn().mockResolvedValue({ fields: saved }), save: jest.fn() };
    const { svc } = make({ leadFields });
    await svc.run(actor, 'update_lead_fields', { fields: [{ key: 'demo_done', label: 'Demo done' }] });
    expect(leadFields.save).toHaveBeenLastCalledWith('org', [...saved, { key: 'demo_done', label: 'Demo done' }], 'u1');
    await svc.run(actor, 'update_lead_fields', { listRemove: { fields: ['team_size'] } });
    expect(leadFields.save).toHaveBeenLastCalledWith('org', [saved[0]], 'u1');
    await svc.run(actor, 'update_lead_fields', { fields: [{ key: 'x', label: 'X' }], listReplace: ['fields'] });
    expect(leadFields.save).toHaveBeenLastCalledWith('org', [{ key: 'x', label: 'X' }], 'u1');
    await expect(svc.run(actor, 'update_lead_fields', {})).rejects.toThrow(/Send fields/);
  });

  it('update_customer_type merges requiredFields into the saved list', async () => {
    const segmentPlaybooks = {
      list: jest.fn().mockResolvedValue([
        { segmentId: 's1', playbook: { requiredFields: [{ key: 'city', label: 'City' }], isActive: true } },
      ]),
      upsert: jest.fn(),
    };
    const { svc } = make({ segmentPlaybooks });
    await svc.run(actor, 'update_customer_type', {
      segmentId: 's1',
      requiredFields: [{ key: 'budget', label: 'Budget' }],
    });
    expect(segmentPlaybooks.upsert).toHaveBeenCalledWith(
      'org',
      's1',
      { requiredFields: [{ key: 'city', label: 'City' }, { key: 'budget', label: 'Budget' }] },
      'u1',
    );
  });

  it('update_ai_behavior_rule sends only the passed fields', async () => {
    const { svc, deps } = make();
    await svc.run(actor, 'update_ai_behavior_rule', {
      ruleId: 'r1',
      isCoreRule: true,
    });
    expect(deps.aiRules.updateRule).toHaveBeenCalledWith('org', 'r1', {
      isCoreRule: true,
    });
  });

  it('deletes require confirm=true', async () => {
    const { svc, deps } = make();
    await expect(
      svc.run(actor, 'delete_escalation_rule', { ruleId: 'e1' }),
    ).rejects.toThrow(/confirm=true/);
    expect(deps.businessRules.deleteEscalationRule).not.toHaveBeenCalled();
  });

  it('settings never leak provider keys', async () => {
    const { svc } = make();
    const s = await svc.run(actor, 'get_ai_orchestration_settings', {});
    expect(JSON.stringify(s)).not.toContain('secret');
    expect(s).toMatchObject({
      highValueDealThreshold: 500000,
      dailySpendCapUsd: 5,
      reopenGuard: { enabled: true, greetingSenderMinHolds: 3 },
      maxCoreRules: 25,
      ruleAutoApprove: { enabled: false },
    });
  });

  it('guide can be narrowed to one area', () => {
    const { svc } = make();
    const g: any = svc.guide('customer types');
    expect(g.settings.map((s: any) => s.area)).toEqual([
      'Customer types (segments)',
    ]);
    expect(g.howTheAiReplies).toBeUndefined();
  });
});

describe('buildOrchestrationStatus', () => {
  const base = {
    settings: {
      highValueDealThreshold: 0,
      dailySpendCapUsd: null,
      pausedBySpendCapAt: null,
    },
    profile: { companyName: 'Shree Ram Stone', agentIdentityName: 'Palak' },
    stages: [
      {
        name: 'New Lead',
        kind: 'open',
        exitCriteria: [],
        handoffToHuman: false,
      },
    ],
    types: [] as any[],
    rules: [{ isActive: true, isCoreRule: true }],
    offers: [] as any[],
    escalation: [],
    playbooks: [],
    negotiation: { maxDiscountPercent: '5' },
    pricing: [],
    knowledge: { battlecards: 0, pastProjects: 0, reviews: 0 },
    now: new Date('2026-09-27T00:00:00Z'),
  };
  const script = (toneGuidance: string | null) => ({
    toneGuidance,
    requiredFields: [],
    isActive: true,
  });

  it('flags types without a script or description, duplicates, missing handoff and spend cap', () => {
    const r = buildOrchestrationStatus({
      ...base,
      types: [
        {
          label: 'Builder / Project',
          description: 'x',
          segmentActive: true,
          phoneRule: null,
          playbook: script('Ask area'),
        },
        {
          label: 'Builder Hai',
          description: '',
          segmentActive: true,
          phoneRule: null,
          playbook: null,
        },
        {
          label: 'Old',
          description: 'x',
          segmentActive: false,
          phoneRule: null,
          playbook: null,
        },
      ],
    });
    const text = r.issues.map((i) => i.issue).join('\n');
    expect(text).toContain('"Builder Hai" has no description');
    expect(text).toContain('"Builder Hai" has no script');
    expect(text).toContain(
      'Possible duplicates: "Builder / Project", "Builder Hai"',
    );
    expect(text).toContain('No handoff stage');
    expect(text).toContain('No daily credit limit');
    expect(text).not.toContain('"Old"');
    expect(r.issues[0].severity).toBe('high');
    expect(r.summary.customerTypes).toEqual({
      active: 2,
      withScript: 1,
      withPhoneRule: 0,
    });
  });

  it('reports a spend-cap pause as high and expired offers', () => {
    const r = buildOrchestrationStatus({
      ...base,
      settings: {
        highValueDealThreshold: 500000,
        dailySpendCapUsd: 5,
        pausedBySpendCapAt: '2026-09-26T10:00:00Z',
      },
      offers: [{ title: 'Breccia', isActive: true, validUntil: '2026-09-01' }],
    });
    expect(r.issues.find((i) => i.area === 'Cost controls')?.severity).toBe(
      'high',
    );
    expect(r.summary.templateOffers).toEqual({ active: 1, expired: 1 });
  });
});
