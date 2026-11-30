import { bestWindowLabel, leadHealth, rankPlaybooks } from './assistant-context.service.js';
import type { McpToolDef } from '../mcp/mcp-tools.catalog.js';
import { callFollowupOf, callOutcomeOf, followupFromModel, localWhen, nowForModel, tidyReply, writtenLanguage } from './assistant-agent.service.js';
import { actionPolicy, buildAgentTools, compactForModel, COMPANION_TOOLS, searchTools, UI_TOOL_NAMES } from './assistant-tools.js';
import { CALL_OUTCOMES } from './assistant.types.js';

const def = (name: string, scope: string, ro: boolean, destructive = false): McpToolDef =>
  ({
    name,
    scope,
    description: `${name.replace(/_/g, ' ')} tool`,
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: ro, destructiveHint: destructive, openWorldHint: false },
  }) as McpToolDef;

describe('AI Agent confirm / allowlist policy', () => {
  it('UI tools run in-process', () => {
    expect(actionPolicy('next_lead')).toBe('ui');
    expect(actionPolicy('open_call')).toBe('ui');
    expect(actionPolicy('create_directive')).toBe('ui');
  });

  it('reads run at once', () => {
    expect(actionPolicy('search_leads', def('search_leads', 'leads.read', true))).toBe('read');
  });

  it("the member's own day-to-day writes run at once", () => {
    for (const n of ['complete_task', 'create_followup', 'log_lead_call', 'add_lead_note']) {
      expect([n, actionPolicy(n, def(n, 'leads.write', false))]).toEqual([n, 'auto']);
    }
  });

  it('send_message becomes a draft unless the member has aiAgentSendDirect on (rule 15)', () => {
    const d = def('send_message', 'inbox.write', false);
    expect(actionPolicy('send_message', d, { conversationId: 'c', text: 'hi' })).toBe('draft');
    expect(actionPolicy('send_message', d, { conversationId: 'c', text: 'hi' }, { sendDirect: false })).toBe('draft');
    expect(actionPolicy('send_message', d, { conversationId: 'c', text: 'hi' }, { sendDirect: true })).toBe('auto');
  });

  it('send_product_message is held for Confirm unless the member has aiAgentSendDirect on (rule 15)', () => {
    const d = def('send_product_message', 'inbox.write', false);
    expect(actionPolicy('send_product_message', d, { conversationId: 'c', productId: 'p' })).toBe('confirm');
    expect(actionPolicy('send_product_message', d, { conversationId: 'c', productId: 'p' }, { sendDirect: true })).toBe('auto');
  });

  it('money actions are always confirmed, whatever the catalogue says (rule 5)', () => {
    for (const n of ['send_whatsapp_template', 'create_proforma', 'generate_proforma', 'send_proforma']) {
      expect([n, actionPolicy(n, def(n, 'documents.write', false))]).toEqual([n, 'confirm']);
    }
  });

  it('update_lead: a stage / priority move runs, other edits are confirmed', () => {
    const d = def('update_lead', 'leads.write', false);
    expect(actionPolicy('update_lead', d, { leadId: 'x', stageId: 'y' })).toBe('auto');
    expect(actionPolicy('update_lead', d, { leadId: 'x', name: 'New name' })).toBe('confirm');
  });

  it('every other change is held for Confirm (incl. bulk reassign, assign)', () => {
    expect(actionPolicy('bulk_reassign_leads', def('bulk_reassign_leads', 'leads.write', false))).toBe('confirm');
    expect(actionPolicy('assign_lead', def('assign_lead', 'leads.write', false))).toBe('confirm');
    expect(actionPolicy('create_proforma', def('create_proforma', 'documents.write', false))).toBe('confirm');
  });

  it('deletes, blocked tools and tools the member cannot see are refused', () => {
    expect(actionPolicy('delete_lead', def('delete_lead', 'leads.write', false, true))).toBe('deny');
    expect(actionPolicy('remove_x', def('remove_x', 'leads.delete', false))).toBe('deny');
    expect(actionPolicy('update_webmcp_settings', def('update_webmcp_settings', 'settings.write', false))).toBe('deny');
    expect(actionPolicy('send_message', undefined)).toBe('deny');
  });

  it('declares core MCP tools only when the member may use them; director tools only for owner/admin', () => {
    const visible = new Map([['search_leads', def('search_leads', 'leads.read', true)]]);
    const member = buildAgentTools({ canDirect: false, visible }).map((t) => t.function.name);
    expect(member).toContain('search_leads');
    expect(member).not.toContain('send_message');
    expect(member).not.toContain('create_directive');
    const owner = buildAgentTools({ canDirect: true, visible }).map((t) => t.function.name);
    expect(owner).toContain('create_directive');
    expect(member.length).toBeLessThanOrEqual(26);
  });

  it('companion tools are UI tools, declared only when the hub turns them on; stock tools only with ops stock', () => {
    for (const t of COMPANION_TOOLS) {
      expect(UI_TOOL_NAMES.has(t.function.name)).toBe(true);
      expect(actionPolicy(t.function.name)).toBe('ui');
    }
    const visible = new Map([
      ['search_blocks', def('search_blocks', 'ops.read', true)],
      ['list_ops_stock_items', def('list_ops_stock_items', 'ops.read', true)],
    ]);
    const off = buildAgentTools({ canDirect: false, visible }).map((t) => t.function.name);
    expect(off).not.toContain('lead_dossier');
    expect(off).not.toContain('search_blocks');
    const on = buildAgentTools({ canDirect: false, visible, companion: true }).map((t) => t.function.name);
    expect(on).toEqual(expect.arrayContaining(['lead_dossier', 'next_move', 'price_check', 'quote_draft', 'call_prep', 'call_summary', 'coach', 'send_template_pick', 'schedule_followup', 'lead_timeline']));
    expect(on).not.toContain('stock_lookup');
    expect(on).not.toContain('search_blocks');
    const stock = buildAgentTools({ canDirect: false, visible, companion: true, opsStock: true }).map((t) => t.function.name);
    expect(stock).toEqual(expect.arrayContaining(['stock_lookup', 'search_blocks', 'list_ops_stock_items']));
  });

  it('tool schemas use the shared CALL_OUTCOMES list and English text', () => {
    const summary = COMPANION_TOOLS.find((t) => t.function.name === 'call_summary')!;
    const params = summary.function.parameters as { properties: Record<string, { enum?: string[] }> };
    expect(params.properties.outcome.enum).toEqual([...CALL_OUTCOMES]);
    for (const t of COMPANION_TOOLS) expect(t.function.description).toMatch(/^[\x00-\x7F\u2018-\u201D\u2026\u2192\u2264\u20B9–—·]+$/);
  });

  it('lead_dossier / get_lead keep the memory summary whole; other tools cut it', () => {
    const long = 'x'.repeat(900);
    const cut = JSON.parse(compactForModel({ id: 'l', aiMemory: { summary: long } }, 5000, 'search_leads'));
    expect(cut.memory.summary.length).toBeLessThan(600);
    const whole = JSON.parse(compactForModel({ id: 'l', aiMemory: { summary: long } }, 5000, 'lead_dossier'));
    expect(whole.memory.summary).toBe(long);
  });

  it('find_tools never offers blocked tools', () => {
    const found = searchTools('webmcp settings', [def('update_webmcp_settings', 'settings.write', false), def('get_webmcp_settings', 'settings.read', true)], new Set());
    expect(found.map((f) => f.name)).toEqual(['get_webmcp_settings']);
  });

  it('tool results are compact JSON objects', () => {
    const big = { items: Array.from({ length: 50 }, (_, i) => ({ id: i, text: 'x'.repeat(500), embedding: [1, 2] })) };
    const out = compactForModel(big, 1500);
    expect(out.length).toBeLessThanOrEqual(1500);
    expect(typeof JSON.parse(out)).toBe('object');
    expect(JSON.parse(compactForModel([1, 2]))).toEqual({ result: [1, 2] });
  });

  it('a lead\'s aiMemory reaches the model as memory.summary / commitments / objections only', () => {
    const out = JSON.parse(
      compactForModel({
        id: 'l1',
        aiMemory: {
          summary: 'Villa flooring, agreed ₹230 on call',
          commitments: ['sample by Friday', 'b', 'c', 'd'],
          objections: { price: 'competitor 95' },
          decision_makers: ['wife'],
          buying_signal_hits: [{ a: 1 }],
          summarized_call_ids: ['x'],
          budget_confidence: 0.9,
        },
      }),
    );
    expect(out.aiMemory).toBeUndefined();
    expect(out.memory.summary).toBe('Villa flooring, agreed ₹230 on call');
    expect(out.memory.commitments).toEqual(['sample by Friday', 'b', 'c']);
    expect(out.memory.objections).toEqual({ price: 'competitor 95' });
    expect(out.memory.decision_makers).toEqual(['wife']);
    expect(JSON.stringify(out)).not.toContain('buying_signal_hits');
    expect(JSON.stringify(out)).not.toContain('summarized_call_ids');
    expect(JSON.stringify(out)).not.toContain('confidence');
  });
});

describe('tidyReply', () => {
  it('turns the Options line into chips', () => {
    const out = tidyReply('Rahul replied an hour ago.\nOptions: Call now | Send WhatsApp | Next lead', []);
    expect(out.text).toBe('Rahul replied an hour ago.');
    expect(out.blocks).toEqual([{ type: 'chips', items: ['Call now', 'Send WhatsApp', 'Next lead'] }]);
  });

  it('turns markdown buttons into chips and keeps one card per lead', () => {
    const lead = { id: 'l1', name: 'Rahul', displayName: 'Rahul' };
    const out = tidyReply('Call **Rahul** now.\n\n*   [Call now]\n*   [Skip]', [
      { type: 'lead', lead },
      { type: 'lead', lead },
    ]);
    expect(out.text).toBe('Call Rahul now.');
    expect(out.blocks).toEqual([
      { type: 'lead', lead },
      { type: 'chips', items: ['Call now', 'Skip'] },
    ]);
  });
});

describe('dates for the model', () => {
  const at = new Date('2026-11-01T22:00:00Z'); // Mon 2 Nov 2026, 03:30 IST

  it('lists the coming days with their dates', () => {
    const text = nowForModel(at, 'Asia/Kolkata');
    expect(text).toContain('Today=2026-11-02');
    expect(text).toContain('Fri=2026-11-06');
  });

  it('reads follow-ups as org wall time and fixes a stale year', () => {
    expect(followupFromModel('2026-11-06T10:00', 'Asia/Kolkata', at)).toBe('2026-11-06T04:30:00.000Z');
    expect(followupFromModel('2025-11-06T10:00', 'Asia/Kolkata', at)).toBe('2026-11-06T04:30:00.000Z');
    expect(followupFromModel('soon', 'Asia/Kolkata', at)).toBeNull();
  });
});

describe('callOutcomeOf', () => {
  it('reads the phone object, the web string and the explicit field', () => {
    expect(callOutcomeOf({ detail: { outcome: 'no_answer', note: 'switched off' } })).toEqual({ outcome: 'no_answer', note: 'switched off' });
    expect(callOutcomeOf({ detail: 'interested: wants rates for 2000 sqft' })).toEqual({ outcome: 'interested', note: 'wants rates for 2000 sqft' });
    expect(callOutcomeOf({ outcome: 'busy' })).toEqual({ outcome: 'busy', note: '' });
    expect(callOutcomeOf({ detail: 'he said call later' })).toEqual({ outcome: null, note: '' });
  });
});

describe('callFollowupOf', () => {
  const now = new Date('2026-11-04T10:00:00Z');
  it('reads the picked time, "no follow-up", and ignores bad or far times', () => {
    expect(callFollowupOf({ detail: { outcome: 'interested', followupAt: '2026-11-05T05:30:00.000Z' } }, now)).toEqual({
      at: '2026-11-05T05:30:00.000Z',
      none: false,
    });
    expect(callFollowupOf({ detail: { outcome: 'not_interested', followupNone: true } }, now)).toEqual({ at: null, none: true });
    expect(callFollowupOf({ detail: { followupAt: 'soon' } }, now)).toEqual({ at: null, none: false });
    expect(callFollowupOf({ detail: { followupAt: '2026-11-01T10:00:00Z' } }, now)).toEqual({ at: null, none: false });
    expect(callFollowupOf({ detail: { followupAt: '2028-01-01T10:00:00Z' } }, now)).toEqual({ at: null, none: false });
    expect(callFollowupOf({ detail: 'busy' }, now)).toEqual({ at: null, none: false });
  });
});

describe('leadHealth', () => {
  const now = new Date('2026-11-02T10:00:00Z').getTime();
  const ago = (h: number) => new Date(now - h * 3_600_000).toISOString();
  it('tags unanswered, hot, missed follow-up, cold and skips closed leads', () => {
    expect(leadHealth({ last_sender: 'customer', last_message_at: ago(5) }, now)).toEqual({ health: 'risk', healthWhy: 'unanswered' });
    expect(leadHealth({ last_sender: 'customer', last_message_at: ago(1) }, now)).toEqual({ health: 'hot', healthWhy: 'replied' });
    expect(leadHealth({ last_sender: 'agent', last_message_at: ago(2), nfd_due_at: ago(30) }, now)).toEqual({ health: 'risk', healthWhy: 'followup_missed' });
    expect(leadHealth({ last_sender: 'agent', last_message_at: ago(400), updated_at: ago(400) }, now)).toEqual({ health: 'cold', healthWhy: 'quiet' });
    expect(leadHealth({ stage_kind: 'won', last_sender: 'customer', last_message_at: ago(5) }, now)).toEqual({});
  });
});

describe('localWhen', () => {
  it('shows the org wall time, not UTC', () => {
    expect(localWhen('2026-11-06T05:30:00.000Z', 'Asia/Kolkata')).toMatch(/Fri.*6 Nov.*11:00/);
  });
});

describe('bestWindowLabel', () => {
  it('finds the busiest two-hour window and needs 4+ messages', () => {
    expect(bestWindowLabel([{ h: 19, n: 3 }, { h: 20, n: 2 }, { h: 10, n: 1 }])).toBe('7 PM–9 PM');
    expect(bestWindowLabel([{ h: 9, n: 2 }, { h: 10, n: 2 }])).toBe('9 AM–11 AM');
    expect(bestWindowLabel([{ h: 9, n: 1 }])).toBeNull();
  });
});

describe('writtenLanguage', () => {
  it('spots Hindi, Hinglish and plain English', () => {
    expect(writtenLanguage('आज क्या करना है')).toBe('hindi');
    expect(writtenLanguage('agla lead')).toBe('hinglish');
    expect(writtenLanguage('isko white marble ke designs bhejo')).toBe('hinglish');
    expect(writtenLanguage('Show my overdue tasks')).toBeNull();
    expect(writtenLanguage('Call the Dubai buyer and log it')).toBeNull();
    expect(writtenLanguage('Blade change hua tha, kal subah tak ho jayega')).toBe('hinglish');
    expect(writtenLanguage('The blade was changed, it will be done by tomorrow morning')).toBeNull();
    expect(writtenLanguage('Send the new rates to Kalyan in the main office')).toBeNull();
  });
});

describe('rankPlaybooks', () => {
  it('matches what the customer said to the playbook trigger words', () => {
    const books = [
      { type: 'PRICE', text: 'PRICE When customer says "mehenga hai", "rate zyada hai", "itna budget nahi hai"' },
      { type: 'TIMING', text: 'TIMING When customer says "sochna hai", "sochke batata hoon", "abhi nahi"' },
    ];
    expect(rankPlaybooks('bhaiya rate zyada hai', books)[0].type).toBe('PRICE');
    expect(rankPlaybooks('main sochke batata hoon', books)[0].type).toBe('TIMING');
    expect(rankPlaybooks('hello', books)).toEqual([]);
  });
});
