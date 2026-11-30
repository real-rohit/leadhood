import { composerChips, humanOwned, rankNextMove, scoreQueue, todayLine } from './assistant-next.util.js';
import { fixturePack } from './assistant-pack.fixture.js';

const now = new Date('2026-11-03T10:00:00Z');
const tz = 'Asia/Kolkata';

describe('rankNextMove', () => {
  it('reply_waiting first when the customer wrote last on a human-owned chat', () => {
    const b = rankNextMove(fixturePack(), 'english', { now, tz });
    expect(b.primary.id).toBe('reply_waiting');
    expect(b.primary.kind).toBe('reply');
    expect(b.primary.sources[0]).toMatchObject({ type: 'message', state: 'excerpt' });
    expect(b.alternatives.map((a) => a.id)).toEqual(['promise_open', 'quote_waiting']);
    expect(b.botAnswersAt).toBeNull();
  });

  it('soft-paused chat → botAnswersAt line first with Reply now / Let the bot answer', () => {
    const pack = fixturePack({ card: { ...fixturePack().card, aiAutoResumeAt: '2026-11-03T10:30:00Z' } });
    const b = rankNextMove(pack, 'english', { now, tz });
    expect(b.botAnswersAt).toBe('2026-11-03T10:30:00Z');
    expect(b.primary.id).toBe('reply_now');
    expect(b.primary.why).toBe('Bot answers at 16:00 unless you reply');
    expect(b.alternatives[0].kind).toBe('let_bot');
  });

  it('AI-active chat never proposes reply; promise comes first', () => {
    const pack = fixturePack({ card: { ...fixturePack().card, aiStatus: 'active' } });
    const b = rankNextMove(pack, 'english', { now, tz });
    expect(b.primary.id).toBe('promise_open');
    expect([b.primary, ...b.alternatives].some((a) => a.id === 'reply_waiting')).toBe(false);
    expect(b.chips).not.toContain('What do I say?');
  });

  it('nothing due → "Nothing urgent — nurture" (kind wait)', () => {
    const pack = fixturePack({ commitments: [], openTasks: [], quotes: [], signals: [], lastMessages: [{ id: 'm', from: 'us', at: '2026-11-02T09:00:00.000Z', text: 'ok', kind: 'text' }] });
    const b = rankNextMove(pack, 'english', { now, tz });
    expect(b.primary).toMatchObject({ kind: 'wait', label: 'Nothing urgent — nurture' });
  });

  it('every action carries why + sources (rule 6)', () => {
    const b = rankNextMove(fixturePack(), 'hinglish', { now, tz });
    for (const a of [b.primary, ...b.alternatives]) {
      expect(a.why.length).toBeGreaterThan(3);
      expect(Array.isArray(a.sources)).toBe(true);
    }
  });

  it('humanOwned', () => {
    expect(humanOwned({ aiStatus: 'paused_by_human', aiAutoResumeAt: null })).toBe(true);
    expect(humanOwned({ aiStatus: 'active', aiAutoResumeAt: null })).toBe(false);
    expect(humanOwned({ aiStatus: 'paused_by_system', aiAutoResumeAt: '2026-11-03T10:30:00Z' })).toBe(false);
  });
});

describe('composerChips', () => {
  it('4 context chips first, Objection promoted, Template only on a capable number with a closed window', () => {
    const chips = composerChips(['objection', 'price_ask'], 'english', { templateCapable: true, windowClosed: true });
    expect(chips.slice(0, 2)).toEqual(['Objection', 'Rate']);
    expect(chips).toContain('Template');
    expect(composerChips([], 'english', { templateCapable: true, windowClosed: false })).not.toContain('Template');
    expect(composerChips([], 'english', { templateCapable: false, windowClosed: true })).not.toContain('Template');
    expect(composerChips(['stock_ask'], 'hindi', { templateCapable: false, windowClosed: false })[0]).toBe('स्टॉक');
  });
});

describe('scoreQueue / todayLine', () => {
  it('boss instructions first, then watch kinds, picks only when the queue is short', () => {
    const entries = scoreQueue(
      {
        directives: [{ fromName: 'Ankit', text: 'Call UAE leads', priority: 10, leadIds: ['a', 'b'], touchedLeadIds: ['b'], done: false }],
        watch: [
          { leadId: 'c', kind: 'quote_waiting', title: 'Quote waiting 2 d' },
          { leadId: 'd', kind: 'hot_reply', title: 'Replied' },
          { leadId: 'a', kind: 'task_due', title: 'Task' },
        ],
        picks: [{ leadId: 'e', why: 'nfd_passed', days: 2 }],
      },
      'english',
    );
    expect(entries.map((e) => e.leadId)).toEqual(['a', 'd', 'c', 'e']);
    expect(entries[0].reason).toBe('Ankit: Call UAE leads');
    expect(entries[2].signal).toBe('quote_waiting');
  });

  it('renders "First: … · … · +n"', () => {
    const entries = [
      { leadId: 'a', reason: 'quote waiting 2 d', score: 90, signal: 'quote_waiting' as const },
      { leadId: 'b', reason: 'promised today', score: 80 },
      { leadId: 'c', reason: 'overdue', score: 70 },
      { leadId: 'd', reason: 'x', score: 60 },
    ];
    const cards = new Map([
      ['a', { displayName: 'Sharma ji' }],
      ['b', { displayName: 'Verma' }],
      ['c', { displayName: 'Gupta' }],
      ['d', { displayName: 'D' }],
    ]);
    const line = todayLine(entries, cards, 'english');
    expect(line.line).toBe('First: Sharma ji (quote waiting 2 d) · Verma · Gupta · +1');
    expect(line.items).toHaveLength(3);
    expect(line.items[0].signal).toBe('quote_waiting');
  });

  it('empty queue → instruction line or the empty line', () => {
    expect(todayLine([], new Map(), 'english', { id: 'd', text: 'Call UAE leads', fromName: 'Ankit' }).line).toBe('Ankit says: Call UAE leads');
    expect(todayLine([], new Map(), 'hinglish').line).toBe('Kuch pressing nahi — koi lead chuno');
  });
});
