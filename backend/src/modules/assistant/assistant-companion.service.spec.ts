jest.mock('../mcp/mcp-executor.service.js', () => ({ McpExecutorService: class McpExecutorService {} }));

import { AssistantCompanionService, templateWindow, type CompanionHold } from './assistant-companion.service.js';
import { fixturePack } from './assistant-pack.fixture.js';
import type { AssistantBlock, LeadPack } from './assistant.types.js';

const LEAD = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const MINE = '33333333-3333-4333-8333-333333333333';
const viewer = { organizationId: 'org', userId: 'u1', role: 'agent' };
const now = new Date('2026-11-03T10:00:00Z');

function setup(packOver: Partial<LeadPack> = {}) {
  const store = new Map<string, string>();
  const redis = {
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => {
      store.set(k, v);
      return 'OK';
    }),
  };
  const base = fixturePack();
  const pack = fixturePack({ ...packOver, card: { ...base.card, id: LEAD, conversationId: 'c1', ...(packOver.card ?? {}) } });
  const mcpResults = new Map<string, { isError?: boolean; structuredContent: Record<string, unknown> }>();
  const executor = { call: jest.fn(async (_a: unknown, name: string) => mcpResults.get(name) ?? { isError: false, structuredContent: {} }) };
  const moduleRef = { get: () => executor };
  const db = { execute: jest.fn(async (): Promise<unknown[]> => []) };
  const context = { languageOf: jest.fn(async () => 'english'), leadCards: jest.fn(async (_o: string, ids: string[]) => ids.map((id) => ({ id, name: `Lead ${id.slice(0, 2)}`, displayName: `Lead ${id.slice(0, 2)}` }))) };
  const packSvc = {
    load: jest.fn(async () => pack),
    cards: jest.fn(async () => [pack.card]),
    visibleLeadIds: jest.fn(async (_v: unknown, ids: string[]) => new Set(ids.filter((id) => id === MINE))),
    invalidate: jest.fn(async () => undefined),
    observedRates: jest.fn(async () => []),
  };
  const service = new AssistantCompanionService({ db } as any, redis as any, moduleRef as any, context as any, packSvc as any);
  return { service, db, executor, mcpResults, store, packSvc, pack };
}

const holds = (store: Map<string, string>): CompanionHold[] => [...store.entries()].filter(([k]) => k.startsWith('assistant:confirm:')).map(([, v]) => JSON.parse(v));

describe('templateWindow (shared follow-up policy)', () => {
  it('only DoubleTick sends templates; Evolution / unknown never do', () => {
    expect(templateWindow('doubletick', null).capable).toBe(true);
    expect(templateWindow('evolution', null).capable).toBe(false);
    expect(templateWindow(null, null).capable).toBe(false);
  });
  it('window closed when the customer wrote ≥ 24 h ago or never', () => {
    const t = now.getTime();
    expect(templateWindow('doubletick', '2026-11-03T08:00:00Z', t).windowClosed).toBe(false);
    expect(templateWindow('doubletick', '2026-11-02T09:00:00Z', t).windowClosed).toBe(true);
    expect(templateWindow('doubletick', null, t).windowClosed).toBe(true);
  });
});

describe('send_template_pick', () => {
  it('suppressed on an Evolution (WhatsApp Web) number', async () => {
    const { service, db, executor } = setup();
    db.execute.mockResolvedValueOnce([{ id: 'w1', provider: 'evolution' }]).mockResolvedValueOnce([{ at: '2026-10-01T00:00:00Z' }]);
    const out = await service.templatePick(viewer, { leadId: LEAD }, { lang: 'english' });
    expect(out.blocks).toEqual([]);
    expect(out.result).toMatchObject({ suppressed: true });
    expect(executor.call).not.toHaveBeenCalled();
  });

  it('suppressed while the 24 h window is open', async () => {
    const { service, db } = setup();
    db.execute.mockResolvedValueOnce([{ id: 'w1', provider: 'doubletick' }]).mockResolvedValueOnce([{ at: new Date(Date.now() - 3600_000).toISOString() }]);
    const out = await service.templatePick(viewer, { leadId: LEAD }, { lang: 'english' });
    expect(out.blocks).toEqual([]);
  });

  it('closed window on DoubleTick → template card + one confirm hold (never sent here)', async () => {
    const { service, db, mcpResults, store, executor } = setup();
    db.execute.mockResolvedValueOnce([{ id: 'w1', provider: 'doubletick' }]).mockResolvedValueOnce([{ at: '2026-10-01T00:00:00Z' }]);
    mcpResults.set('list_whatsapp_templates', {
      structuredContent: {
        templates: [
          { id: 'tpl1', name: 'checkin', status: 'APPROVED', purpose: 'general_checkin', category: 'MARKETING', bodyText: 'Hi {{1}}, any update?', variableMap: { '1': 'customer_name' } },
          { id: 'tpl2', name: 'pi_reminder', status: 'APPROVED', purpose: 'quote_reminder', category: 'UTILITY', bodyText: 'Hi {{customer_name}}, did the quote work?' },
        ],
      },
    });
    const out = await service.templatePick(viewer, { leadId: LEAD }, { lang: 'english' });
    expect(out.blocks.map((b) => b.type)).toEqual(['template', 'confirm']);
    const tpl = out.blocks[0] as Extract<AssistantBlock, { type: 'template' }>;
    expect(tpl.preselectedId).toBe('tpl2'); // quote_waiting → quote reminder first
    expect(tpl.options[1].preview).toBe('Hi Sharma ji, any update?');
    expect(holds(store)).toEqual([expect.objectContaining({ tool: 'send_whatsapp_template', kind: 'confirm', args: { templateId: 'tpl2', conversationId: 'c1' } })]);
    expect(executor.call.mock.calls.map((c) => c[1])).toEqual(['list_whatsapp_templates']);
  });

  it('nothing approved → assistant.template.none', async () => {
    const { service, db } = setup();
    db.execute.mockResolvedValueOnce([{ id: 'w1', provider: 'doubletick' }]).mockResolvedValueOnce([]);
    const out = await service.templatePick(viewer, { leadId: LEAD }, { lang: 'english' });
    expect(out.blocks[0]).toMatchObject({ type: 'template', options: [] });
  });
});

describe('next_move similar leads', () => {
  it('only leads the viewer may see, structured facts only', async () => {
    const { service, db, pack } = setup();
    db.execute.mockResolvedValueOnce([
      { id: OTHER, name: 'Someone else', kind: 'won', created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-10T00:00:00Z', stage_path: ['New', 'Visit', 'Won'], last_activity: 'meeting', last_quote_at: null },
      { id: MINE, name: 'Mine', kind: 'won', created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-10T00:00:00Z', stage_path: ['New', 'Visit', 'Won'], last_activity: 'meeting', last_quote_at: null },
    ]);
    const similar = await service.similarLeads(viewer, pack);
    expect(similar).toEqual([{ leadId: MINE, displayName: 'Lead 33', outcome: 'won', stagePath: ['New', 'Visit', 'Won'], daysToWin: 9, lastOutboundKind: 'visit' }]);
  });
});

describe('call_prep (rule part)', () => {
  it('nonTrivial when a promise is open; questions capped at 3', () => {
    const { service, pack } = setup();
    const b = service.prepBlock(pack, 'english', now);
    expect(b.nonTrivial).toBe(true);
    expect(b.goal).toMatch(/^Close the open promise/);
    expect(b.questions.length).toBeLessThanOrEqual(3);
    expect(b.priceBand).toBe('Quoted before: Makrana White 110–120/sqft');
  });

  it('nothing on record → goal + questions, not non-trivial', () => {
    const { service } = setup();
    const empty = fixturePack({ commitments: [], openTasks: [], quotes: [], signals: [], calls: [], lastMessages: [], memory: { summary: '', internal: '', facts: [] }, wants: { products: [], productInterest: null, qtyText: null, budgetText: null, city: null, timeline: null }, pricing: { listed: [], rules: [], authority: null, observed: [] } });
    const b = service.prepBlock(empty, 'english', now);
    expect(b.nonTrivial).toBe(false);
    expect(b.facts).toEqual([]);
    expect(b.questions.length).toBeGreaterThan(0);
  });

  it('a handoff in the last 24 h or an open instruction makes it non-trivial', () => {
    const { service } = setup();
    const quiet = fixturePack({ commitments: [], openTasks: [], quotes: [], signals: [] });
    expect(service.prepBlock(quiet, 'english', now).nonTrivial).toBe(false);
    expect(service.prepBlock({ ...quiet, handoff: { at: '2026-11-03T06:00:00Z', reason: 'r', category: null, diagnosis: null, handedBy: 'bot', taskId: 't', brief: null } }, 'english', now).nonTrivial).toBe(true);
    expect(service.prepBlock(quiet, 'english', now, true).nonTrivial).toBe(true);
  });
});

describe('quote hold (orphan-safe chain)', () => {
  const hold = (over: Partial<CompanionHold> = {}): CompanionHold => ({ orgId: 'org', userId: 'u1', tool: 'quote_draft', kind: 'quote', leadId: LEAD, proformaId: 'pi1', args: { leadId: LEAD, proformaId: 'pi1', conversationId: 'c1' }, summary: 's', ...over });

  it('generate → send → confirmed', async () => {
    const { service, executor, mcpResults, packSvc } = setup();
    mcpResults.set('generate_proforma', { structuredContent: { proforma: { number: 'PI-31', grandTotal: 1000, currency: 'INR' } } });
    const res = await service.runQuoteHold(viewer, hold(), 'english');
    expect(res.ok).toBe(true);
    expect(res.block).toMatchObject({ type: 'quote', resolved: 'confirmed', proformaId: 'pi1' });
    expect(res.text).toContain('PI-31');
    expect(executor.call.mock.calls.map((c) => c[1])).toEqual(['generate_proforma', 'send_proforma', 'get_proforma_pdf_link']);
    expect(packSvc.invalidate).toHaveBeenCalledWith(LEAD);
  });

  it('send fails → partial keeps the PI id; Retry send reruns only send', async () => {
    const { service, executor, mcpResults, store } = setup();
    mcpResults.set('generate_proforma', { structuredContent: { proforma: { number: 'PI-32' } } });
    mcpResults.set('send_proforma', { isError: true, structuredContent: { error: 'WhatsApp down' } });
    const res = await service.runQuoteHold(viewer, hold(), 'english');
    expect(res.ok).toBe(false);
    expect(res.block).toMatchObject({ type: 'quote', resolved: 'partial', failedStep: 'send', proformaId: 'pi1' });
    const retry = holds(store).find((h) => h.failedStep === 'send')!;
    expect(retry).toMatchObject({ proformaId: 'pi1', kind: 'quote' });
    expect((res.block as Extract<AssistantBlock, { type: 'quote' }>).actionId).toBeTruthy();

    executor.call.mockClear();
    mcpResults.delete('send_proforma');
    const again = await service.runQuoteHold(viewer, retry, 'english');
    expect(again.ok).toBe(true);
    expect(executor.call.mock.calls.map((c) => c[1])).toEqual(['send_proforma', 'get_proforma_pdf_link']);
  });

  it('generate fails → partial at generate, nothing sent', async () => {
    const { service, executor, mcpResults } = setup();
    mcpResults.set('generate_proforma', { isError: true, structuredContent: { error: 'no firm' } });
    const res = await service.runQuoteHold(viewer, hold(), 'english');
    expect(res.block).toMatchObject({ resolved: 'partial', failedStep: 'generate' });
    expect(executor.call.mock.calls.map((c) => c[1])).toEqual(['generate_proforma']);
  });
});

describe('quote_draft', () => {
  it('quoteMode off → refused before anything is created', async () => {
    const { service, db, executor } = setup();
    db.execute.mockResolvedValueOnce([{ mode: 'off' }]);
    const out = await service.quoteDraft(viewer, { leadId: LEAD }, { lang: 'english' });
    expect(out.blocks[0]).toMatchObject({ type: 'done', ok: false });
    expect(executor.call).not.toHaveBeenCalled();
  });
});
