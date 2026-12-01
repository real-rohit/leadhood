/* eslint-disable @typescript-eslint/unbound-method */
import {
  NurtureClassifierService,
  NURTURE_CLASSIFICATION_SUBSET_JSON_SCHEMA,
} from '../services/nurture-classifier.service.js';
import {
  leads,
  leadStates,
  leadEnquiries,
  nurtureSegments,
  nurtureIntents,
  nurtureEngagementStatuses,
} from '../../../core/database/schema/index.js';
import { conversations, messages } from '../../../core/database/schema/conversations.js';
import { conversationEvents } from '../../../core/database/schema/orchestration_events.js';
import { aiMistakes } from '../../../core/database/schema/ai_training.js';
import { segmentPlaybooks } from '../../../core/database/schema/business_rules.js';

// nurture_meta is written as a jsonb merge (only the keys this run changed): the mock hands the
// patch back so the specs can read what would be merged / removed.
jest.mock('../utils/nurture-meta-merge.util.js', () => {
  const actual = jest.requireActual('../utils/nurture-meta-merge.util.js');
  return { ...actual, nurtureMetaMergeSql: (p: unknown) => ({ __metaPatch: p }) };
});

/**
 * Thresholds now come from aiSettings.segmentClassification with per-provider defaults
 * (segment-classification-settings.util.ts): gemini auto-apply 0.85 / provisional 0.6. The mock
 * org runs on gemini with the evidence gate off unless a test switches it on.
 */
describe('NurtureClassifierService.classifyInbound', () => {
  const ORG = 'org-1';
  const LEAD = 'lead-1';

  const homeBuyerSegment = {
    id: 'seg-home',
    slug: 'home_buyer',
    label: 'Home Buyer',
    description: 'Buying for personal home use',
    classificationCriteria: null,
  };
  const dealerSegment = {
    id: 'seg-dealer',
    slug: 'dealer',
    label: 'Dealer',
    description: 'Buys in bulk to resell',
    classificationCriteria: null,
  };
  const vendorSegment = {
    id: 'seg-vendor',
    slug: 'suplier',
    label: 'Vendor / Supplier',
    description: 'Sells to us',
    classificationCriteria: null,
  };
  const internationalBuyerSegment = {
    id: 'seg-intl',
    slug: 'international_buyer',
    label: 'International Buyer',
    description: 'Non-India buyer',
    classificationCriteria: { phoneRule: { type: 'not_country_code', countryCodes: ['91'] } },
  };

  const baseLead = {
    id: LEAD,
    organizationId: ORG,
    conversationId: 'conv-1',
    segmentId: null,
    segmentSource: null,
    nurtureMeta: {},
    intentIds: [],
    engagementStatusId: null,
    nurtureSummary: { who: '', wants: '', stuck: '', last_topic: '' },
    segmentClassificationStatus: null,
    phone: '+91 98765 43210',
    tags: [],
    source: 'whatsapp',
    customerData: {},
    aiMemory: {},
    name: 'Ramesh',
    company: null,
  };

  const customerMessage = {
    senderType: 'customer',
    content: 'I want to buy marble for my new home.',
    createdAt: new Date(),
  };

  const llm = (over: Record<string, unknown> = {}) => ({
    segmentSlug: null,
    segmentConfidence: 0,
    segmentEvidence: '',
    intents: [],
    engagementStatusSlug: null,
    engagementConfidence: 0,
    nurtureSummary: { who: '', wants: '', stuck: '', last_topic: '' },
    ...over,
  });

  /**
   * Each table's rows resolve the moment `.from(table)` is called — safe under Promise.all.
   * `.where()`/`.limit()`/`.orderBy()` are no-ops returning the same array. A select whose fields
   * carry `n` is the customer-message COUNT and answers with the customer rows of the window.
   */
  function buildService(opts: {
    leadRow?: any;
    messageRows?: any[];
    customerMsgCount?: number;
    segmentRows?: any[];
    intentRows?: any[];
    statusRows?: any[];
    labelRows?: any[];
    stateRows?: any[];
    mistakeRows?: any[];
    llmResponse?: any;
    aiSettings?: Record<string, unknown>;
    withEvents?: boolean;
    updatedRows?: any[];
  }) {
    const messageRows = opts.messageRows ?? [customerMessage];
    const rowsByTable = new Map<unknown, any[]>([
      [leads, opts.leadRow ? [opts.leadRow] : []],
      [messages, messageRows],
      [nurtureSegments, opts.segmentRows ?? [homeBuyerSegment, dealerSegment]],
      [nurtureIntents, opts.intentRows ?? []],
      [nurtureEngagementStatuses, opts.statusRows ?? []],
      [segmentPlaybooks, []],
      [conversations, opts.labelRows ?? [{ labels: [] }]],
      [leadStates, opts.stateRows ?? []],
      [leadEnquiries, []],
      [aiMistakes, opts.mistakeRows ?? []],
    ]);
    const customerCount =
      opts.customerMsgCount ?? messageRows.filter((m) => m.senderType === 'customer').length;

    function tableRows(table: unknown, fields: any) {
      const rows =
        table === messages && fields && 'n' in fields
          ? [{ n: customerCount }]
          : (rowsByTable.get(table) ?? []).slice();
      (rows as any).where = jest.fn(() => rows);
      (rows as any).limit = jest.fn(() => rows);
      (rows as any).orderBy = jest.fn(() => rows);
      (rows as any).leftJoin = jest.fn(() => rows);
      (rows as any).innerJoin = jest.fn(() => rows);
      return rows;
    }

    const setCalls: any[] = [];
    const insertCalls: Array<{ table: unknown; values: any }> = [];
    // `.where()` resolves like a promise and also offers `.returning()` (the guarded segment write);
    // `updatedRows` = what the guarded write reports back ([] = staff locked the type meanwhile).
    const updatedRows = opts.updatedRows ?? [{ id: LEAD }];
    const db: any = {
      select: jest.fn((fields?: any) => ({
        from: jest.fn((table: unknown) => tableRows(table, fields)),
      })),
      update: jest.fn(() => ({
        set: jest.fn((data: any) => {
          setCalls.push(data);
          const whereResult: any = Promise.resolve(undefined);
          whereResult.returning = jest.fn().mockResolvedValue(updatedRows);
          return { where: jest.fn(() => whereResult) };
        }),
      })),
      insert: jest.fn((table: unknown) => ({
        values: jest.fn((values: any) => {
          insertCalls.push({ table, values });
          const p: any = Promise.resolve(undefined);
          p.onConflictDoNothing = jest.fn().mockResolvedValue(undefined);
          return p;
        }),
      })),
    };
    const dbService = { db } as any;

    const aiCore = {
      generateStructured: jest.fn().mockResolvedValue(opts.llmResponse ?? llm()),
      getSettings: jest
        .fn()
        .mockResolvedValue(
          opts.aiSettings ?? { provider: 'gemini', segmentClassification: { requireEvidence: false } },
        ),
    } as any;

    const stageProgression = { evaluate: jest.fn().mockResolvedValue(undefined) } as any;
    const events = opts.withEvents ? ({ emit: jest.fn() } as any) : undefined;

    const service = new NurtureClassifierService(dbService, aiCore, stageProgression, events);
    return { service, db, aiCore, stageProgression, setCalls, insertCalls, events };
  }

  /** Segment keys the run would merge into nurture_meta.segment (first write). */
  const segmentMeta = (setCalls: any[]) => setCalls[0]?.nurtureMeta?.__metaPatch?.segment;
  /** Segment keys the run would remove. */
  const segmentRemoved = (setCalls: any[]): string[] => setCalls[0]?.nurtureMeta?.__metaPatch?.segmentRemove ?? [];
  const intentsMeta = (setCalls: any[]) => setCalls[0]?.nurtureMeta?.__metaPatch?.intents;
  const schemaOf = (aiCore: any) => aiCore.generateStructured.mock.calls[0][3];
  const userPromptOf = (aiCore: any) => aiCore.generateStructured.mock.calls[0][2];
  const systemPromptOf = (aiCore: any) => aiCore.generateStructured.mock.calls[0][4];

  it('returns null and never calls the LLM when the lead does not exist', async () => {
    const { service, aiCore } = buildService({ leadRow: undefined });
    expect(await service.classifyInbound(ORG, LEAD)).toBeNull();
    expect(aiCore.generateStructured).not.toHaveBeenCalled();
  });

  it('returns null when the lead has no conversationId', async () => {
    const { service } = buildService({ leadRow: { ...baseLead, conversationId: null } });
    expect(await service.classifyInbound(ORG, LEAD)).toBeNull();
  });

  it('returns null when there are no customer messages', async () => {
    const { service } = buildService({
      leadRow: baseLead,
      messageRows: [{ senderType: 'user', content: 'Hi!', createdAt: new Date() }],
    });
    expect(await service.classifyInbound(ORG, LEAD)).toBeNull();
  });

  it('skips when typed and fewer than K new customer messages', async () => {
    const { service, aiCore, setCalls } = buildService({
      leadRow: {
        ...baseLead,
        segmentId: homeBuyerSegment.id,
        segmentSource: 'ai',
        nurtureMeta: { segment: { customerMsgCount: 3, classifiedAt: new Date().toISOString() } },
      },
      customerMsgCount: 4,
    });
    const result = await service.classifyInbound(ORG, LEAD, { reason: 'inbound' });
    expect(aiCore.generateStructured).not.toHaveBeenCalled();
    expect(setCalls).toHaveLength(0);
    expect(result?.decision.action).toBe('skipped');
    expect(result?.confidence).toBe(1);
  });

  it('auto-applies a first-time classification at or above the gemini default (0.85) with source ai', async () => {
    const { service, setCalls, aiCore } = buildService({
      leadRow: baseLead,
      llmResponse: llm({ segmentSlug: 'home_buyer', segmentConfidence: 0.9 }),
    });
    const result = await service.classifyInbound(ORG, LEAD);
    expect(result?.segmentSlug).toBe('home_buyer');
    expect(result?.decision.action).toBe('auto_apply');
    expect(result?.decision.thresholds).toEqual({ autoApply: 0.85, provisional: 0.6, mode: 'auto' });
    expect(setCalls).toHaveLength(1);
    expect(setCalls[0].segmentId).toBe(homeBuyerSegment.id);
    expect(setCalls[0].segmentClassificationStatus).toBeNull();
    expect(setCalls[0].segmentSource).toBe('ai');
    expect(segmentMeta(setCalls)).toMatchObject({ confidence: 0.9, provider: 'gemini', customerMsgCount: 1 });
    expect(segmentMeta(setCalls)).not.toHaveProperty('candidate');
    // The model is never told its own earlier guess / current AI type.
    expect(userPromptOf(aiCore)).not.toContain('Current customer type');
    expect(userPromptOf(aiCore)).not.toContain('AI guess under review');
  });

  it('does NOT write a low-confidence first-time guess; it is only a candidate', async () => {
    const { service, setCalls } = buildService({
      leadRow: baseLead,
      llmResponse: llm({ segmentSlug: 'dealer', segmentConfidence: 0.3 }),
    });
    const result = await service.classifyInbound(ORG, LEAD);
    expect(result?.predictedSlug).toBe('dealer');
    expect(result?.segmentSlug).toBeNull();
    expect(result?.decision.action).toBe('candidate');
    expect(setCalls[0].segmentId).toBeUndefined();
    expect(segmentMeta(setCalls).candidate).toMatchObject({ slug: 'dealer', confidence: 0.3, runs: 1 });
  });

  it('writes a provisional type between the gemini thresholds (0.6–0.85) and remembers the previous confirmed one', async () => {
    const { service, setCalls } = buildService({
      leadRow: { ...baseLead, segmentId: homeBuyerSegment.id, segmentSource: 'ai', nurtureMeta: { segment: { confidence: 0.5 } } },
      llmResponse: llm({ segmentSlug: 'dealer', segmentConfidence: 0.65 }),
    });
    const result = await service.classifyInbound(ORG, LEAD, { force: true });
    expect(result?.decision.action).toBe('provisional');
    expect(setCalls[0].segmentId).toBe(dealerSegment.id);
    expect(setCalls[0].segmentClassificationStatus).toBe('provisional');
    expect(segmentMeta(setCalls).previousSegmentId).toBe(homeBuyerSegment.id);
  });

  it('clears a stale provisional flag when the same type is re-confirmed at auto-apply confidence', async () => {
    const { service, setCalls } = buildService({
      leadRow: {
        ...baseLead,
        segmentId: homeBuyerSegment.id,
        segmentClassificationStatus: 'provisional',
        nurtureMeta: { segment: { previousSegmentId: dealerSegment.id, confidence: 0.7 } },
      },
      llmResponse: llm({ segmentSlug: 'home_buyer', segmentConfidence: 0.95 }),
    });
    const result = await service.classifyInbound(ORG, LEAD, { force: true });
    expect(result?.decision.action).toBe('auto_apply');
    expect(setCalls[0].segmentId).toBeUndefined();
    expect(setCalls[0].segmentClassificationStatus).toBeNull();
    expect(segmentMeta(setCalls).previousSegmentId).toBeNull();
    expect(segmentMeta(setCalls).confidence).toBe(0.95);
  });

  it('overrides a low-confidence / wrong LLM guess with a deterministic phone-based match (source phone)', async () => {
    const { service, setCalls } = buildService({
      leadRow: { ...baseLead, phone: '+971 50 123 4567' },
      segmentRows: [homeBuyerSegment, dealerSegment, internationalBuyerSegment],
      llmResponse: llm({ segmentSlug: 'home_buyer', segmentConfidence: 0.2 }),
    });
    const result = await service.classifyInbound(ORG, LEAD);
    expect(result?.segmentSlug).toBe('international_buyer');
    expect(setCalls[0].segmentId).toBe(internationalBuyerSegment.id);
    expect(setCalls[0].segmentClassificationStatus).toBeNull();
    expect(setCalls[0].segmentSource).toBe('phone');
    expect(segmentMeta(setCalls).evidence).toBe('phone country code');
  });

  it('does not phone-match a number with no matching phoneRule (falls through to the LLM)', async () => {
    const { service, setCalls } = buildService({
      leadRow: baseLead,
      segmentRows: [homeBuyerSegment, dealerSegment, internationalBuyerSegment],
      llmResponse: llm({ segmentSlug: 'home_buyer', segmentConfidence: 0.9 }),
    });
    const result = await service.classifyInbound(ORG, LEAD);
    expect(result?.segmentSlug).toBe('home_buyer');
    expect(setCalls[0].segmentId).toBe(homeBuyerSegment.id);
  });

  it('never gives International Buyer to a +91 number, even when the LLM is sure', async () => {
    const { service, setCalls } = buildService({
      leadRow: { ...baseLead, phone: '918008247347' },
      segmentRows: [homeBuyerSegment, dealerSegment, internationalBuyerSegment],
      llmResponse: llm({ segmentSlug: 'international_buyer', segmentConfidence: 0.95 }),
    });
    const result = await service.classifyInbound(ORG, LEAD);
    expect(result?.predictedSlug).toBeNull();
    expect(setCalls[0].segmentId).toBeUndefined();
  });

  it('clears an International Buyer type already sitting on a +91 lead (phone forces the run)', async () => {
    const { service, aiCore, setCalls } = buildService({
      leadRow: {
        ...baseLead,
        phone: '918008247347',
        segmentId: internationalBuyerSegment.id,
        segmentSource: 'ai',
        nurtureMeta: { segment: { customerMsgCount: 1 } },
      },
      // The table mock ignores .where(), so the current-segment lookup reads the first row.
      segmentRows: [internationalBuyerSegment, homeBuyerSegment, dealerSegment],
      llmResponse: llm({ segmentSlug: 'international_buyer', segmentConfidence: 0.9 }),
    });
    const result = await service.classifyInbound(ORG, LEAD);
    expect(aiCore.generateStructured).toHaveBeenCalled();
    expect(result?.decision.action).toBe('cleared');
    expect(setCalls[0].segmentId).toBeNull();
    expect(setCalls[0].segmentSource).toBeNull();
  });

  it('does not read a country code from a Messenger PSID stored as phone', async () => {
    const { service, setCalls } = buildService({
      leadRow: { ...baseLead, phone: '24835566190012345' },
      segmentRows: [homeBuyerSegment, dealerSegment, internationalBuyerSegment],
      llmResponse: llm({ segmentSlug: 'home_buyer', segmentConfidence: 0.9 }),
    });
    const result = await service.classifyInbound(ORG, LEAD);
    expect(result?.segmentSlug).toBe('home_buyer');
    expect(setCalls[0].segmentId).toBe(homeBuyerSegment.id);
  });

  it('returns null when there is no active vocabulary at all', async () => {
    const { service, aiCore } = buildService({ leadRow: baseLead, segmentRows: [], intentRows: [], statusRows: [] });
    expect(await service.classifyInbound(ORG, LEAD)).toBeNull();
    expect(aiCore.generateStructured).not.toHaveBeenCalled();
  });

  it('a staff-set type is never rewritten (even at 0.99) and the model gets the subset schema', async () => {
    const { service, aiCore, setCalls } = buildService({
      leadRow: { ...baseLead, segmentId: homeBuyerSegment.id, segmentSource: 'human' },
      llmResponse: llm({ segmentSlug: 'dealer', segmentConfidence: 0.99 }),
    });
    const result = await service.classifyInbound(ORG, LEAD, { force: true });
    expect(result?.decision.action).toBe('locked');
    expect(result?.decision.humanLocked).toBe(true);
    expect(result?.segmentSlug).toBe('home_buyer');
    expect(setCalls[0].segmentId).toBeUndefined();
    expect(setCalls[0].segmentSource).toBeUndefined();
    expect(schemaOf(aiCore)).toBe(NURTURE_CLASSIFICATION_SUBSET_JSON_SCHEMA);
    // Lead-specific text lives in the user prompt; the system prompt is the same for every lead.
    expect(userPromptOf(aiCore)).toContain('fixed by staff: "Home Buyer"');
    expect(systemPromptOf(aiCore)).not.toContain('fixed by staff');
    expect(systemPromptOf(aiCore)).toContain('<<<PROMPT_CACHE_BREAK>>>');
  });

  it('a "Type: Vendor" label with a different AI type records a conflict and writes no segmentId', async () => {
    const { service, setCalls } = buildService({
      leadRow: { ...baseLead, segmentId: vendorSegment.id, segmentSource: 'ai' },
      segmentRows: [homeBuyerSegment, dealerSegment, vendorSegment],
      labelRows: [{ labels: ['Type: Vendor'] }],
      llmResponse: llm({ segmentSlug: 'dealer', segmentConfidence: 0.9 }),
    });
    const result = await service.classifyInbound(ORG, LEAD, { force: true });
    expect(result?.decision.action).toBe('conflict');
    expect(setCalls[0].segmentId).toBeUndefined();
    expect(segmentMeta(setCalls).conflict).toMatchObject({
      aiSlug: 'dealer',
      aiSegmentId: dealerSegment.id,
      humanSlug: 'suplier',
      humanSignal: 'label:Type: Vendor',
    });
  });

  it('a label with no current type sets the type with source human', async () => {
    const { service, setCalls } = buildService({
      leadRow: baseLead,
      labelRows: [{ labels: ['Dealer'] }],
      llmResponse: llm({ segmentSlug: null, segmentConfidence: 0 }),
    });
    const result = await service.classifyInbound(ORG, LEAD);
    expect(result?.decision.action).toBe('label_applied');
    expect(setCalls[0].segmentId).toBe(dealerSegment.id);
    expect(setCalls[0].segmentSource).toBe('human');
    expect(setCalls[0].segmentClassificationStatus).toBeNull();
    expect(segmentMeta(setCalls)).toMatchObject({ confidence: 1, evidence: 'label:Dealer' });
  });

  it('switch margin: a confirmed AI type at 0.8 is only a candidate at 0.85; a second agreeing run switches', async () => {
    const first = buildService({
      leadRow: { ...baseLead, segmentId: homeBuyerSegment.id, segmentSource: 'ai', nurtureMeta: { segment: { confidence: 0.8 } } },
      llmResponse: llm({ segmentSlug: 'dealer', segmentConfidence: 0.85 }),
    });
    const r1 = await first.service.classifyInbound(ORG, LEAD, { force: true });
    expect(r1?.decision.action).toBe('candidate');
    expect(first.setCalls[0].segmentId).toBeUndefined();
    const candidate = segmentMeta(first.setCalls).candidate;
    expect(candidate).toMatchObject({ slug: 'dealer', runs: 1 });

    const second = buildService({
      leadRow: {
        ...baseLead,
        segmentId: homeBuyerSegment.id,
        segmentSource: 'ai',
        nurtureMeta: { segment: { confidence: 0.8, candidate } },
      },
      llmResponse: llm({ segmentSlug: 'dealer', segmentConfidence: 0.86 }),
    });
    const r2 = await second.service.classifyInbound(ORG, LEAD, { force: true });
    expect(r2?.decision.action).toBe('auto_apply');
    expect(r2?.decision.switched).toBe(true);
    expect(second.setCalls[0].segmentId).toBe(dealerSegment.id);
    expect(segmentMeta(second.setCalls)).not.toHaveProperty('candidate');
    expect(segmentRemoved(second.setCalls)).toContain('candidate');
  });

  it('evidence gate: a quote missing from the chat caps the guess below provisional (candidate only)', async () => {
    const settings = { provider: 'gemini', segmentClassification: { requireEvidence: true } };
    const missing = buildService({
      leadRow: baseLead,
      aiSettings: settings,
      llmResponse: llm({ segmentSlug: 'home_buyer', segmentConfidence: 0.9, segmentEvidence: 'the customer owns a flat' }),
    });
    const r = await missing.service.classifyInbound(ORG, LEAD);
    expect(r?.evidenceFound).toBe(false);
    expect(r?.segmentConfidence).toBe(0.59);
    expect(r?.decision.action).toBe('candidate');
    expect(missing.setCalls[0].segmentId).toBeUndefined();

    const found = buildService({
      leadRow: baseLead,
      aiSettings: settings,
      llmResponse: llm({ segmentSlug: 'home_buyer', segmentConfidence: 0.9, segmentEvidence: 'marble for my new home' }),
    });
    const r2 = await found.service.classifyInbound(ORG, LEAD);
    expect(r2?.evidenceFound).toBe(true);
    expect(found.setCalls[0].segmentId).toBe(homeBuyerSegment.id);
  });

  it('review mode: even 0.95 is written as provisional', async () => {
    const { service, setCalls } = buildService({
      leadRow: baseLead,
      aiSettings: { provider: 'gemini', segmentClassification: { mode: 'review', requireEvidence: false } },
      llmResponse: llm({ segmentSlug: 'home_buyer', segmentConfidence: 0.95 }),
    });
    const result = await service.classifyInbound(ORG, LEAD);
    expect(result?.decision.action).toBe('provisional');
    expect(result?.decision.thresholds.mode).toBe('review');
    expect(setCalls[0].segmentClassificationStatus).toBe('provisional');
  });

  it('a rejected type is named as excluded to the model and refused if it names it anyway (30 days)', async () => {
    const rejectedMeta = { segment: { rejected: [{ slug: 'dealer', at: new Date().toISOString() }] } };
    const { service, aiCore, setCalls } = buildService({
      leadRow: { ...baseLead, nurtureMeta: rejectedMeta },
      llmResponse: llm({ segmentSlug: 'dealer', segmentConfidence: 0.95 }),
    });
    const result = await service.classifyInbound(ORG, LEAD);
    // The system prompt keeps the full org list (prefix cache); the exclusion is per lead.
    expect(systemPromptOf(aiCore)).toContain('- dealer');
    expect(userPromptOf(aiCore)).toContain('excluded for this lead');
    expect(userPromptOf(aiCore)).toContain('dealer');
    expect(result?.predictedSlug).toBeNull();
    expect(result?.decision.reason).toContain('rejected by staff');
    expect(setCalls[0].segmentId).toBeUndefined();
  });

  it('a label naming a rejected type is ignored (recorded), not re-applied', async () => {
    const { service, setCalls } = buildService({
      leadRow: { ...baseLead, nurtureMeta: { segment: { rejected: [{ slug: 'suplier', at: new Date().toISOString() }] } } },
      segmentRows: [homeBuyerSegment, dealerSegment, vendorSegment],
      labelRows: [{ labels: ['Type: Vendor'] }],
      llmResponse: llm({ segmentSlug: null, segmentConfidence: 0 }),
      withEvents: true,
    });
    const result = await service.classifyInbound(ORG, LEAD);
    expect(result?.decision.action).not.toBe('label_applied');
    expect(setCalls[0].segmentId).toBeUndefined();
    expect(segmentMeta(setCalls).labelIgnored).toMatchObject({ slug: 'suplier', signal: 'Type: Vendor' });
  });

  it('replay (dryRun) on a staff-typed lead never shows the model the staff type, type labels or the AI summary', async () => {
    const { service, aiCore, setCalls } = buildService({
      leadRow: {
        ...baseLead,
        segmentId: homeBuyerSegment.id,
        segmentSource: 'human',
        tags: ['Home Buyer', 'vip'],
        aiMemory: { summary: 'Home buyer looking for marble for a flat' },
        nurtureMeta: { segment: { candidate: { slug: 'dealer', confidence: 0.7, at: new Date().toISOString(), runs: 1 } } },
      },
      labelRows: [{ labels: ['Dealer', 'Hot'] }],
      llmResponse: llm({ segmentSlug: 'dealer', segmentConfidence: 0.9 }),
    });
    const result = await service.classifyInbound(ORG, LEAD, { reason: 'replay', dryRun: true, force: true });
    const user = userPromptOf(aiCore);
    expect(user).not.toContain('Current customer type');
    expect(user).not.toContain('(set by staff)');
    expect(user).not.toContain('Home Buyer');
    expect(user).not.toContain('Dealer');
    expect(user).not.toContain('AI guess under review');
    expect(user).not.toContain('Summary so far');
    expect(user).toContain('Hot');
    expect(user).toContain('vip');
    expect(user).not.toContain('fixed by staff');
    expect(systemPromptOf(aiCore)).not.toContain('fixed by staff');
    expect(result?.predictedSlug).toBe('dealer');
    expect(result?.decision.action).not.toBe('label_applied');
    expect(setCalls).toHaveLength(0);
  });

  it('staff type set during the model call wins: the guarded write finds no row and the type is not touched', async () => {
    const { service, setCalls, events } = buildService({
      leadRow: baseLead,
      segmentRows: [homeBuyerSegment, dealerSegment, vendorSegment],
      llmResponse: llm({ segmentSlug: 'suplier', segmentConfidence: 0.95 }),
      updatedRows: [],
      withEvents: true,
    });
    const result = await service.classifyInbound(ORG, LEAD);
    expect(setCalls).toHaveLength(2);
    expect(setCalls[0].segmentId).toBe(vendorSegment.id);
    expect(setCalls[1].segmentId).toBeUndefined();
    expect(setCalls[1].segmentSource).toBeUndefined();
    expect(setCalls[1].nurtureMeta.__metaPatch.segment).toEqual({ classifiedAt: expect.any(String), customerMsgCount: 1 });
    expect(result?.decision.action).toBe('locked');
    expect(result?.decision.humanLocked).toBe(true);
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('a staff label replaces an AI-set type (human label > AI) and logs the correction', async () => {
    const { service, setCalls, insertCalls } = buildService({
      leadRow: {
        ...baseLead,
        segmentId: homeBuyerSegment.id,
        segmentSource: 'ai',
        nurtureMeta: { segment: { confidence: 0.9, evidence: 'for my new home', provider: 'gemini' } },
      },
      labelRows: [{ labels: ['Dealer'] }],
      llmResponse: llm({ segmentSlug: 'dealer', segmentConfidence: 0.7 }),
    });
    const result = await service.classifyInbound(ORG, LEAD, { force: true });
    expect(result?.decision.action).toBe('label_applied');
    expect(result?.segmentSlug).toBe('dealer');
    expect(setCalls[0].segmentId).toBe(dealerSegment.id);
    expect(setCalls[0].segmentSource).toBe('human');
    expect(segmentMeta(setCalls)).toMatchObject({ confidence: 1, evidence: 'label:Dealer' });
    const correction = insertCalls.find((c) => c.table === aiMistakes);
    expect(correction?.values).toMatchObject({ kind: 'segment', source: 'segment_correction' });
    expect(correction?.values.metadata).toMatchObject({ aiSlug: 'home_buyer', humanSlug: 'dealer' });
  });

  it('a staff label the model disagrees with still wins and the disagreement is recorded', async () => {
    const { service, setCalls } = buildService({
      leadRow: { ...baseLead, segmentId: homeBuyerSegment.id, segmentSource: 'ai', nurtureMeta: { segment: { confidence: 0.9 } } },
      segmentRows: [homeBuyerSegment, dealerSegment, vendorSegment],
      labelRows: [{ labels: ['Type: Vendor'] }],
      llmResponse: llm({ segmentSlug: 'home_buyer', segmentConfidence: 0.9 }),
    });
    const result = await service.classifyInbound(ORG, LEAD, { force: true });
    expect(result?.decision.action).toBe('label_applied');
    expect(setCalls[0].segmentId).toBe(vendorSegment.id);
    expect(setCalls[0].segmentSource).toBe('human');
    expect(segmentMeta(setCalls).conflict).toMatchObject({ aiSlug: 'home_buyer', humanSlug: 'suplier' });
  });

  it('a provisional vendor type confirmed in place reaches the vendor list', async () => {
    const { service, setCalls, events } = buildService({
      leadRow: {
        ...baseLead,
        segmentId: vendorSegment.id,
        segmentSource: 'ai',
        segmentClassificationStatus: 'provisional',
        nurtureMeta: { segment: { confidence: 0.7 } },
      },
      segmentRows: [vendorSegment, homeBuyerSegment, dealerSegment],
      llmResponse: llm({ segmentSlug: 'suplier', segmentConfidence: 0.92 }),
      withEvents: true,
    });
    const result = await service.classifyInbound(ORG, LEAD, { force: true });
    expect(result?.decision.action).toBe('auto_apply');
    expect(setCalls[0].segmentClassificationStatus).toBeNull();
    expect(events.emit).toHaveBeenCalledWith('vendor.detected', expect.objectContaining({ leadId: LEAD, via: 'customer_type' }));
  });

  it('a phone-rule match replaces a confident AI type at once (no margin, no candidate)', async () => {
    const { service, setCalls } = buildService({
      leadRow: {
        ...baseLead,
        phone: '+971 50 123 4567',
        segmentId: homeBuyerSegment.id,
        segmentSource: 'ai',
        nurtureMeta: { segment: { confidence: 0.95 } },
      },
      segmentRows: [homeBuyerSegment, dealerSegment, internationalBuyerSegment],
      llmResponse: llm({ segmentSlug: 'home_buyer', segmentConfidence: 0.9 }),
    });
    const result = await service.classifyInbound(ORG, LEAD, { force: true });
    expect(result?.segmentSlug).toBe('international_buyer');
    expect(result?.decision.switched).toBe(true);
    expect(setCalls[0].segmentId).toBe(internationalBuyerSegment.id);
    expect(setCalls[0].segmentSource).toBe('phone');
    expect(setCalls[0].segmentClassificationStatus).toBeNull();
  });

  it('review mode: a phone-rule match is still confirmed, not Likely', async () => {
    const { service, setCalls } = buildService({
      leadRow: { ...baseLead, phone: '+971 50 123 4567' },
      segmentRows: [homeBuyerSegment, dealerSegment, internationalBuyerSegment],
      aiSettings: { provider: 'gemini', segmentClassification: { mode: 'review', requireEvidence: false } },
      llmResponse: llm({ segmentSlug: null, segmentConfidence: 0 }),
    });
    const result = await service.classifyInbound(ORG, LEAD);
    expect(result?.segmentSlug).toBe('international_buyer');
    expect(setCalls[0].segmentClassificationStatus).toBeNull();
    expect(setCalls[0].segmentSource).toBe('phone');
  });

  it('a staff-set type the phone rule contradicts is recorded once, not re-classified on every message', async () => {
    const { service, aiCore, setCalls } = buildService({
      leadRow: {
        ...baseLead,
        phone: '918008247347',
        segmentId: internationalBuyerSegment.id,
        segmentSource: 'human',
        nurtureMeta: { segment: { customerMsgCount: 3, confidence: 1 } },
      },
      customerMsgCount: 4,
      segmentRows: [internationalBuyerSegment, homeBuyerSegment, dealerSegment],
    });
    const result = await service.classifyInbound(ORG, LEAD);
    expect(aiCore.generateStructured).not.toHaveBeenCalled();
    expect(result?.decision.action).toBe('skipped');
    expect(setCalls).toHaveLength(1);
    expect(setCalls[0].nurtureMeta.__metaPatch.segment.phoneMismatchAt).toEqual(expect.any(String));

    // Already recorded: no write at all.
    const again = buildService({
      leadRow: {
        ...baseLead,
        phone: '918008247347',
        segmentId: internationalBuyerSegment.id,
        segmentSource: 'human',
        nurtureMeta: { segment: { customerMsgCount: 3, confidence: 1, phoneMismatchAt: '2026-11-01T00:00:00.000Z' } },
      },
      customerMsgCount: 4,
      segmentRows: [internationalBuyerSegment, homeBuyerSegment, dealerSegment],
    });
    await again.service.classifyInbound(ORG, LEAD);
    expect(again.setCalls).toHaveLength(0);
  });

  it('AI-extracted facts are shown as such and never count as evidence; staff facts do', async () => {
    const settings = { provider: 'gemini', segmentClassification: { requireEvidence: true } };
    const withAiFact = buildService({
      leadRow: baseLead,
      stateRows: [{ facts: null, extractedData: { role: 'builder' } }],
      aiSettings: settings,
      llmResponse: llm({ segmentSlug: 'dealer', segmentConfidence: 0.9, segmentEvidence: 'role=builder' }),
    });
    const r = await withAiFact.service.classifyInbound(ORG, LEAD);
    expect(userPromptOf(withAiFact.aiCore)).toContain('Facts the AI extracted (may be wrong, not evidence): role=builder');
    expect(r?.evidenceFound).toBe(false);
    expect(r?.decision.action).toBe('candidate');

    const withStaffFact = buildService({
      leadRow: { ...baseLead, customerData: { role: 'builder' } },
      aiSettings: settings,
      llmResponse: llm({ segmentSlug: 'dealer', segmentConfidence: 0.9, segmentEvidence: 'role=builder' }),
    });
    const r2 = await withStaffFact.service.classifyInbound(ORG, LEAD);
    expect(userPromptOf(withStaffFact.aiCore)).toContain('Facts confirmed by staff: role=builder');
    expect(r2?.evidenceFound).toBe(true);
  });

  it('dryRun writes nothing, emits nothing, and still reports predictedSlug', async () => {
    const { service, setCalls, insertCalls, stageProgression, events } = buildService({
      leadRow: { ...baseLead, segmentId: homeBuyerSegment.id, segmentSource: 'human' },
      intentRows: [{ id: 'int-1', slug: 'price_enquiry', label: 'Price', description: '' }],
      llmResponse: llm({ segmentSlug: 'dealer', segmentConfidence: 0.9, intents: [{ slug: 'price_enquiry', confidence: 0.8 }] }),
      withEvents: true,
    });
    const result = await service.classifyInbound(ORG, LEAD, { reason: 'replay', dryRun: true, force: true });
    expect(result?.predictedSlug).toBe('dealer');
    expect(result?.segmentConfidence).toBe(0.9);
    expect(setCalls).toHaveLength(0);
    expect(insertCalls).toHaveLength(0);
    expect(stageProgression.evaluate).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('writes one conversation_events classification row per run', async () => {
    const { service, insertCalls } = buildService({
      leadRow: baseLead,
      llmResponse: llm({ segmentSlug: 'home_buyer', segmentConfidence: 0.9 }),
    });
    await service.classifyInbound(ORG, LEAD, { reason: 'inbound' });
    const row = insertCalls.find((c) => c.table === conversationEvents);
    expect(row?.values).toMatchObject({
      organizationId: ORG,
      leadId: LEAD,
      conversationId: 'conv-1',
      eventType: 'classification',
      payload: { predictedSlug: 'home_buyer', action: 'auto_apply', trigger: 'inbound', provider: 'gemini' },
    });
  });

  it('passes each intent its own confidence to stage progression and rotates intents (21st drops the oldest)', async () => {
    const existing = Array.from({ length: 20 }, (_, i) => `old-${i}`);
    const { service, setCalls, stageProgression } = buildService({
      leadRow: { ...baseLead, intentIds: existing },
      intentRows: [{ id: 'int-1', slug: 'price_enquiry', label: 'Price', description: '' }],
      llmResponse: llm({ intents: [{ slug: 'price_enquiry', confidence: 0.7 }] }),
    });
    await service.classifyInbound(ORG, LEAD);
    expect(stageProgression.evaluate).toHaveBeenCalledWith(ORG, LEAD, {
      trigger: 'nurture_intent',
      nurtureIntentSlug: 'price_enquiry',
      confidence: 0.7,
    });
    expect(setCalls[0].intentIds).toHaveLength(20);
    expect(setCalls[0].intentIds[19]).toBe('int-1');
    expect(setCalls[0].intentIds).not.toContain('old-0');
    expect(intentsMeta(setCalls)['int-1']).toBeDefined();
  });

  it('a model failure records lastError on the lead and returns null', async () => {
    const { service, setCalls, insertCalls, aiCore } = buildService({ leadRow: baseLead });
    aiCore.generateStructured.mockRejectedValue(new Error('AI_EMPTY_RESPONSE'));
    expect(await service.classifyInbound(ORG, LEAD)).toBeNull();
    expect(segmentMeta(setCalls).lastError.message).toBe('AI_EMPTY_RESPONSE');
    expect(setCalls[0].segmentId).toBeUndefined();
    expect(insertCalls[0].values.payload.error).toBe('AI_EMPTY_RESPONSE');
  });
});
