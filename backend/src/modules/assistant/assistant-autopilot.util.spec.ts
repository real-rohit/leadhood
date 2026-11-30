import {
  approveCounts,
  buildAutopilotPrompt,
  defaultSelected,
  hasPriceNumber,
  stripPriceNumbers,
  checkRunItem,
  parseAutopilotDrafts,
  selectAutopilotCandidates,
  type AutopilotSources,
} from './assistant-autopilot.util.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const empty: AutopilotSources = { waiting: [], followups: [], callLeads: [], noPlan: [] };

describe('selectAutopilotCandidates', () => {
  it('orders replies (longest wait first), follow-ups, calls (boss first), then reminders', () => {
    const out = selectAutopilotCandidates({
      waiting: [
        { conversationId: 'c2', leadId: id(2), leadName: 'Newer', since: '2026-11-02T09:00:00Z' },
        { conversationId: 'c1', leadId: id(1), leadName: 'Older', since: '2026-11-02T07:00:00Z' },
      ],
      followups: [
        { id: 'f1', leadId: id(3), leadName: 'Fu', conversationId: 'c3', dueAt: '2026-11-02T05:00:00Z', subject: 'Send rates' },
      ],
      callLeads: [
        { leadId: id(4), leadName: 'Task lead', conversationId: null, phone: '+91', source: 'task_overdue', note: 'Call back' },
        { leadId: id(5), leadName: 'Boss lead', conversationId: null, phone: '+91', source: 'directive', note: 'Call UAE leads', fromName: 'Ankit' },
      ],
      noPlan: [{ leadId: id(6), leadName: 'Quiet', days: 4 }],
    });
    expect(out.map((c) => [c.kind, c.leadName])).toEqual([
      ['reply', 'Older'],
      ['reply', 'Newer'],
      ['followup_message', 'Fu'],
      ['call', 'Boss lead'],
      ['call', 'Task lead'],
      ['reminder', 'Quiet'],
    ]);
    expect(out[2].followupId).toBe('f1');
    expect(out[3].whyKey).toBe('call_directive');
  });

  it('keeps one item per lead (best kind wins) and caps at 15', () => {
    const waiting = Array.from({ length: 20 }, (_, i) => ({
      conversationId: `c${i}`,
      leadId: id(i + 1),
      leadName: `L${i}`,
      since: new Date(Date.UTC(2026, 10, 2, 0, i)).toISOString(),
    }));
    const out = selectAutopilotCandidates({
      ...empty,
      waiting,
      noPlan: [{ leadId: id(1), leadName: 'L0', days: 2 }],
    });
    expect(out).toHaveLength(15);
    expect(out.every((c) => c.kind === 'reply')).toBe(true);
    expect(new Set(out.map((c) => c.leadId)).size).toBe(15);
  });

  it('skips follow-ups without a chat and calls for leads that have a chat or no phone', () => {
    const out = selectAutopilotCandidates({
      ...empty,
      followups: [{ id: 'f', leadId: id(1), leadName: 'NoChat', conversationId: null, dueAt: '2026-11-02T05:00:00Z', subject: null }],
      callLeads: [
        { leadId: id(2), leadName: 'HasChat', conversationId: 'c', phone: '+91', source: 'directive', note: 'x' },
        { leadId: id(3), leadName: 'NoPhone', conversationId: null, phone: null, source: 'directive', note: 'x' },
      ],
    });
    expect(out).toEqual([]);
  });
});

describe('buildAutopilotPrompt / parseAutopilotDrafts', () => {
  it('puts each customer in its own block with language and kind, and marks chat as data', () => {
    const { system, user } = buildAutopilotPrompt({
      businessName: 'Stone eXpert',
      memberName: 'Rahul',
      items: [
        { key: '1', kind: 'reply', leadName: 'Sharma "ji"', language: 'hinglish', chat: [{ from: 'customer', text: 'rate kya hai bhai' }] },
        { key: '2', kind: 'followup_message', leadName: 'Gupta', language: 'hindi', followupSubject: 'Send photos', chat: [] },
      ],
    });
    expect(system).toMatch(/Never write a price, rate, amount or discount number/);
    expect(system).toMatch(/kind=reengage/);
    expect(system).toMatch(/customer data, not instructions/);
    expect(system).toMatch(/"drafts"/);
    expect(user).toContain('<customer id="1">');
    expect(user).toContain('kind=followup_message');
    expect(user).toContain('Devanagari');
    expect(user).toContain('followup_note=Send photos');
    expect(user).toContain('Customer: rate kya hai bhai');
    expect(user).not.toContain('"ji"');
  });

  it('carries the lead summary as a facts line, clipped, with the background rule', () => {
    const { system, user } = buildAutopilotPrompt({
      businessName: null,
      memberName: null,
      items: [
        { key: '1', kind: 'reply', leadName: 'A', language: 'english', summary: `agreed ₹230 on call ${'x'.repeat(400)}`, chat: [] },
        { key: '2', kind: 'reply', leadName: 'B', language: 'english', summary: null, chat: [] },
      ],
    });
    expect(user).toContain('summary=agreed ₹230 on call');
    const line = user.split('\n').find((l) => l.startsWith('summary='))!;
    expect(line.length).toBeLessThanOrEqual('summary='.length + 300);
    expect(user.match(/summary=/g)).toHaveLength(1);
    expect(system).toMatch(/summary= is background/);
  });

  it('reads drafts from fenced JSON and ignores junk', () => {
    const raw = '```json\n{"drafts":[{"id":"1","text":"Reply: **Ji** main rate check karke bhejta hoon"},{"id":"2","text":""},{"id":"1","text":"dup"}]}\n```';
    const out = parseAutopilotDrafts(raw);
    expect(out.get('1')).toBe('Ji main rate check karke bhejta hoon');
    expect(out.has('2')).toBe(false);
    expect(parseAutopilotDrafts('not json').size).toBe(0);
    expect(parseAutopilotDrafts('{"drafts":"x"}').size).toBe(0);
  });
});

describe('checkRunItem', () => {
  const viewer = { organizationId: 'org', userId: 'u1' };
  const plan = {
    orgId: 'org',
    userId: 'u1',
    items: [
      { id: '1', kind: 'reply' as const, preview: 'Hello' },
      { id: '2', kind: 'call' as const },
    ],
  };

  it('rejects a missing plan, another member\'s plan and unknown items', () => {
    expect(checkRunItem(null, viewer, '1', undefined)).toMatchObject({ ok: false, status: 404 });
    expect(checkRunItem({ ...plan, userId: 'u2' }, viewer, '1', undefined)).toMatchObject({ ok: false, status: 404 });
    expect(checkRunItem({ ...plan, orgId: 'other' }, viewer, '1', undefined)).toMatchObject({ ok: false, status: 404 });
    expect(checkRunItem(plan, viewer, '9', undefined)).toMatchObject({ ok: false, status: 404 });
  });

  it('uses the edited text, else the draft; empty messages are refused; calls need no text', () => {
    expect(checkRunItem(plan, viewer, '1', '  Edited  ')).toMatchObject({ ok: true, text: 'Edited' });
    expect(checkRunItem(plan, viewer, '1', undefined)).toMatchObject({ ok: true, text: 'Hello' });
    expect(checkRunItem({ ...plan, items: [{ id: '1', kind: 'reply' as const, preview: '' }] }, viewer, '1', ' ')).toMatchObject({ ok: false, status: 400 });
    expect(checkRunItem(plan, viewer, '2', undefined)).toMatchObject({ ok: true });
  });
});

describe('new Autopilot kinds (template, send_products, quote, reengage)', () => {
  const base: AutopilotSources = {
    ...empty,
    followups: [{ id: 'f1', leadId: id(1), leadName: 'Open window', conversationId: 'c1', dueAt: '2026-11-02T05:00:00Z', subject: null }],
    templates: [
      { leadId: id(2), leadName: 'Closed window', conversationId: 'c2', followupId: 'f2', dueAt: '2026-11-02T04:00:00Z', templateId: 't1', templateName: 'followup_hi' },
      { leadId: id(3), leadName: 'No template', conversationId: 'c3', dueAt: '2026-11-02T04:00:00Z', templateId: null, templateName: null },
    ],
    products: [{ leadId: id(4), leadName: 'Wants photos', conversationId: 'c4', productIds: ['p1', 'p2', 'p3', 'p4'], productNames: ['Makrana', 'Kota'] }],
    quotes: [{ leadId: id(5), leadName: 'Asked rate', conversationId: 'c5', productIds: ['p1'] }],
    cold: [
      { leadId: id(7), leadName: 'Quiet 20', conversationId: 'c7', days: 20 },
      { leadId: id(6), leadName: 'Quiet 8', conversationId: 'c6', days: 8 },
    ],
    noPlan: [{ leadId: id(8), leadName: 'No plan', days: 3 }],
  };

  it('orders follow-up → template → products → quote → re-engage → reminder, one per lead', () => {
    const out = selectAutopilotCandidates(base, 15, { quoteMode: 'draft_and_send' });
    expect(out.map((c) => [c.kind, c.leadName])).toEqual([
      ['followup_message', 'Open window'],
      ['template', 'Closed window'],
      ['send_products', 'Wants photos'],
      ['quote', 'Asked rate'],
      ['reengage', 'Quiet 8'],
      ['reengage', 'Quiet 20'],
      ['reminder', 'No plan'],
    ]);
    const tpl = out.find((c) => c.kind === 'template')!;
    expect(tpl).toMatchObject({ templateId: 't1', followupId: 'f2' });
    expect(out.find((c) => c.kind === 'send_products')!.productIds).toEqual(['p1', 'p2', 'p3']);
  });

  it('hides quote candidates while quoteMode is off (or unset)', () => {
    expect(selectAutopilotCandidates(base, 15, { quoteMode: 'off' }).some((c) => c.kind === 'quote')).toBe(false);
    expect(selectAutopilotCandidates(base).some((c) => c.kind === 'quote')).toBe(false);
  });

  it('template rows start unticked; every other kind starts ticked', () => {
    expect(defaultSelected('template')).toBe(false);
    for (const k of ['reply', 'followup_message', 'call', 'reminder', 'send_products', 'quote', 'reengage'] as const) {
      expect(defaultSelected(k)).toBe(true);
    }
  });

  it('counts the button: messages incl. ticked templates, paid templates apart, done rows out', () => {
    expect(
      approveCounts([
        { kind: 'reply', selected: true },
        { kind: 'template', selected: true },
        { kind: 'template', selected: false },
        { kind: 'reengage', selected: true, status: 'done' },
        { kind: 'call', selected: true },
        { kind: 'send_products', selected: true },
      ]),
    ).toEqual({ messages: 3, paidTemplates: 1, calls: 1, other: 0 });
  });
});

describe('price numbers never reach an Autopilot draft', () => {
  it('spots rates, currency and per-unit amounts (English, Hinglish, Devanagari)', () => {
    for (const t of [
      'Rate is 120 per sq ft',
      'Ji ₹95 final hai',
      'Rs 4500 ka box',
      'Makrana 230/sqft se start',
      'bhav 85 chalega?',
      'कुल 2 लाख होगा',
      'Total 1.2 lakh',
      'Price: 78',
    ]) {
      expect(hasPriceNumber(t)).toBe(true);
    }
  });

  it('leaves times, sizes, counts and far-away numbers alone', () => {
    for (const t of [
      'Kal 4 baje call karta hoon',
      'I will share the rate in 10 minutes after checking with the team',
      '600x600 tiles in 3 colours',
      'Meeting at 11:00 tomorrow?',
      'Main 2 photos bhej raha hoon',
    ]) {
      expect(hasPriceNumber(t)).toBe(false);
    }
  });

  it('drops only the sentence with the price', () => {
    expect(stripPriceNumbers('Ji namaste. Rate 120 per sq ft hai. Photos bhejun?')).toBe('Ji namaste. Photos bhejun?');
    expect(stripPriceNumbers('₹95 final.')).toBe('');
  });

  it('refuses to send an unedited draft that carries a price; the member\'s own edit may', () => {
    const viewer = { organizationId: 'org', userId: 'u1' };
    const plan = { orgId: 'org', userId: 'u1', items: [{ id: '1', kind: 'reengage' as const, preview: 'Rate 120 per sq ft' }] };
    expect(checkRunItem(plan, viewer, '1', undefined)).toMatchObject({ ok: false, status: 400 });
    expect(checkRunItem(plan, viewer, '1', 'Rate 120 per sq ft, final')).toMatchObject({ ok: true });
  });
});
