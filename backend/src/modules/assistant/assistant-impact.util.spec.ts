import {
  beforeAfterWindows,
  calledTool,
  chatTools,
  impactRange,
  median,
  perDay,
  summarizeActions,
  type ChatRowDigest,
} from './assistant-impact.util.js';

const row = (over: Partial<ChatRowDigest>): ChatRowDigest => ({
  user_id: 'u1',
  created_at: '2026-11-02T01:00:00Z',
  toolCalls: [],
  userTexts: [],
  confirms: [],
  doneOk: [],
  ...over,
});

describe('assistant impact helpers', () => {
  it('accepts only 7 or 30 days', () => {
    expect(impactRange('30')).toBe(30);
    expect(impactRange(7)).toBe(7);
    expect(impactRange('90')).toBe(7);
    expect(impactRange(undefined)).toBe(7);
  });

  it('sums tools into kinds, most used first', () => {
    const a = summarizeActions(
      new Map([
        ['log_lead_call', 2],
        ['ui_products_sent', 1],
        ['send_product_message', 3],
        ['complete_task', 1],
        ['create_followup', 1],
        ['search_leads', 4],
      ]),
    );
    expect(a).toMatchObject({ callsLogged: 2, productsSent: 4, tasksCompleted: 1, followupsCreated: 1, messagesSent: 0, total: 12 });
    expect(a.byTool[0]).toEqual({ tool: 'search_leads', count: 4 });
  });

  it('reads run_tool as the tool it ran and skips find_tools', () => {
    expect(calledTool({ name: 'run_tool', arguments: '{"name":"list_members","args":{}}' })).toBe('list_members');
    expect(calledTool({ name: 'run_tool', arguments: 'not json' })).toBeNull();
    expect(calledTool({ name: 'find_tools', arguments: '{}' })).toBeNull();
    expect(calledTool({ name: 'next_lead' })).toBe('next_lead');
  });

  it('counts a held action once, when the member confirms and it works', () => {
    const summary = 'Create follow-up for Demo Tester';
    const rows = [
      row({
        toolCalls: [{ name: 'search_leads' }, { name: 'create_followup', arguments: '{}' }],
        confirms: [{ type: 'confirm', tool: 'create_followup', summary }],
      }),
      row({ userTexts: [`[Member tapped Confirm: ${summary}]`], doneOk: [true] }),
      // Same tap from another member's card, failed: not counted.
      row({ user_id: 'u2', userTexts: [`[Member tapped Confirm: ${summary}]`], doneOk: [false] }),
    ];
    expect(chatTools(rows, () => true)).toEqual([
      ['u1', 'search_leads'],
      ['u1', 'create_followup'],
    ]);
  });

  it('uses the chat log only before the audit log named the agent; app sends always count', () => {
    const rows = [
      row({
        toolCalls: [{ name: 'send_message' }],
        userTexts: [
          '[Event: products_sent to Demo (leadId=x)]',
          '[Event: call with Demo (leadId=x) ended — outcome No answer. Saved, follow-up 2026-11-03T05:30:00.000Z.]',
        ],
      }),
    ];
    expect(chatTools(rows, () => false)).toEqual([['u1', 'ui_products_sent']]);
    expect(chatTools(rows, () => true)).toEqual([
      ['u1', 'ui_products_sent'],
      ['u1', 'log_lead_call'],
      ['u1', 'create_followup'],
      ['u1', 'send_message'],
    ]);
  });

  it('median and per-day rates', () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(perDay(7, 7)).toBe(1);
    expect(perDay(1, 3)).toBe(0.33);
    expect(perDay(5, 0)).toBe(0);
  });

  it('before window stops at the join date; after is at least a day', () => {
    const on = new Date('2026-11-02T03:00:00Z');
    const now = new Date('2026-11-02T09:00:00Z');
    expect(beforeAfterWindows(on, now, 7)).toMatchObject({ beforeDays: 7, afterDays: 1 });
    const joined = new Date('2026-10-30T03:00:00Z');
    const w = beforeAfterWindows(on, now, 7, joined);
    expect(w.beforeStart).toEqual(joined);
    expect(w.beforeDays).toBe(3);
    // Joined after switch-on (re-invited): no before window.
    expect(beforeAfterWindows(on, now, 7, new Date('2026-11-02T05:00:00Z')).beforeDays).toBe(0);
  });
});
