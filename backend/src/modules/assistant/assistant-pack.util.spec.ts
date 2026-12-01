import { packBrief, packMessage, packVersion, toModelText } from './assistant-pack.util.js';
import { textSignals } from './assistant-signals.util.js';
import { fixturePack } from './assistant-pack.fixture.js';

describe('packVersion', () => {
  it('changes with last_message_at, updated_at or the latest note', () => {
    const base = { lastMessageAt: '2026-11-01T00:00:00Z', leadUpdatedAt: '2026-10-01T00:00:00Z', lastNoteAt: null };
    const v = packVersion(base);
    expect(v).toHaveLength(16);
    expect(packVersion(base)).toBe(v);
    expect(packVersion({ ...base, lastMessageAt: '2026-11-02T00:00:00Z' })).not.toBe(v);
    expect(packVersion({ ...base, leadUpdatedAt: '2026-10-02T00:00:00Z' })).not.toBe(v);
    expect(packVersion({ ...base, lastNoteAt: '2026-11-01T00:00:00Z' })).not.toBe(v);
    expect(packVersion({ ...base, workAt: '2026-11-01T00:00:00Z' })).not.toBe(v);
  });
});

describe('packMessage', () => {
  const at = '2026-11-02T09:00:00.000Z';
  it('voice note with a transcript carries the transcript and price_ask fires on it', () => {
    const m = packMessage({ id: 'a', sender_type: 'customer', content: '[audio]', metadata: { mediaType: 'audio', transcript: 'bhai rate kya hai' }, created_at: at });
    expect(m).toMatchObject({ kind: 'voice', from: 'customer', text: '[voice note] bhai rate kya hai' });
    expect(textSignals([m])).toContain('price_ask');
  });
  it('voice note without a transcript', () => {
    const m = packMessage({ id: 'a', sender_type: 'customer', content: '[audio]', metadata: { mediaType: 'ptt' }, created_at: at });
    expect(m.text).toBe('[voice note, not transcribed]');
    expect(m.kind).toBe('voice');
  });
  it('photo, document, bot JSON reply, member text', () => {
    expect(packMessage({ id: 'a', sender_type: 'customer', content: 'dekho yeh', metadata: { mediaType: 'image/jpeg' }, created_at: at })).toMatchObject({ kind: 'photo', text: '[photo] dekho yeh' });
    expect(packMessage({ id: 'a', sender_type: 'customer', content: '[document]', metadata: { fileName: 'x.pdf' }, created_at: at })).toMatchObject({ kind: 'doc' });
    expect(packMessage({ id: 'a', sender_type: 'ai', content: '{"message":"Namaste","images":["u"]}', metadata: null, created_at: at })).toMatchObject({ from: 'bot', text: 'Namaste [sent 1 photo(s)]' });
    expect(packMessage({ id: 'a', sender_type: 'user', content: 'PI sent', metadata: null, created_at: at })).toMatchObject({ from: 'us', kind: 'text', text: 'PI sent' });
  });
  it('clips to 240 chars', () => {
    expect(packMessage({ id: 'a', sender_type: 'customer', content: 'x'.repeat(500), metadata: null, created_at: at }).text).toHaveLength(240);
  });
});

describe('packBrief / toModelText', () => {
  it('brief ≤ 1200 chars with the chat state, signals, promise, quote and the quoted customer line', () => {
    const b = packBrief(fixturePack());
    expect(b.length).toBeLessThanOrEqual(1200);
    expect(b).toContain('Chat: human-owned');
    expect(b).toContain('Signals: price_ask, quote_waiting, promise_open');
    expect(b).toContain('We promised: Send rate card by Monday');
    expect(b).toContain('Quote PI-12 sent');
    expect(b).toContain('Customer said (2026-11-02 09:00): "rate kya hai 18mm ka"');
  });
  it('soft-paused and bot-active chat states', () => {
    expect(packBrief(fixturePack({ card: { ...fixturePack().card, aiAutoResumeAt: '2026-11-03T10:30:00.000Z' } }))).toContain('soft-paused until 2026-11-03 10:30');
    expect(packBrief(fixturePack({ card: { ...fixturePack().card, aiStatus: 'active' } }))).toContain('Chat: bot-active');
  });
  it('model text ≤ 2800 chars, customer text quoted and labelled', () => {
    const big = fixturePack({ notes: Array.from({ length: 5 }, (_, i) => ({ at: '2026-10-29T09:00:00.000Z', byName: 'R', text: `note ${i} ${'y'.repeat(200)}` })) });
    const txt = toModelText(big);
    expect(txt.length).toBeLessThanOrEqual(2800);
    expect(txt).toContain('customer said: "rate kya hai 18mm ka"');
    expect(txt).toContain('we said: "PI sent"');
    expect(txt).toContain('Facts: Decision maker: wife');
  });
});
