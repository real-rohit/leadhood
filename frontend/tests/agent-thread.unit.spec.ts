/**
 * Pure unit tests for the AI Agent thread (spec §4.6, functional part). No browser, no server:
 * `npx playwright test tests/agent-thread.unit.spec.ts` (owner decision: no vitest).
 */
import { expect, test } from '@playwright/test';
import { SseParser } from '../src/components/assistant/thread/sse';
import {
  appendNew,
  emptyLiveTurn,
  liveTurnReducer,
  mergeServerMessages,
  savedStepsOf,
  settleTurn,
  toolSteps,
  upsertStep,
  visibleBlocks,
  waitLevel,
  type ThreadMessage,
} from '../src/components/assistant/thread/useThread';

const msg = (id: string, role: 'user' | 'assistant', extra: Partial<ThreadMessage> = {}): ThreadMessage => ({
  id,
  role,
  text: id,
  blocks: [],
  createdAt: '2026-11-03T10:00:00.000Z',
  ...extra,
});

test.describe('SSE parser', () => {
  test('frames cut across chunks, comments skipped, CRLF accepted', () => {
    const p = new SseParser();
    expect(p.push(': open\n\nevent: step\ndata: {"id":"a"')).toEqual([]);
    const frames = p.push('}\n\r\nevent: text\r\ndata: {"delta":"Hi"}\r\n\r\n');
    expect(frames).toEqual([
      { event: 'step', data: '{"id":"a"}' },
      { event: 'text', data: '{"delta":"Hi"}' },
    ]);
  });
});

test.describe('live turn', () => {
  test('steps merge by id and clear a stale status', () => {
    let s = emptyLiveTurn();
    s = liveTurnReducer(s, { type: 'step', step: { id: 't1', tool: 'search_leads', label: 'Searching', status: 'running' } });
    s = liveTurnReducer(s, { type: 'status', text: 'Still on it — Searching' });
    expect(s.status).toBe('Still on it — Searching');
    s = liveTurnReducer(s, { type: 'step', step: { id: 't1', tool: 'search_leads', label: 'Searching', status: 'done', detail: '2 found' } });
    expect(s.steps).toHaveLength(1);
    expect(s.steps[0].status).toBe('done');
    expect(s.status).toBeNull();
  });

  test('blocks show before any text; text deltas append', () => {
    let s = emptyLiveTurn();
    s = liveTurnReducer(s, { type: 'blocks', blocks: [{ type: 'done', ok: true, text: 'Sent' }] });
    expect(s.blocks).toHaveLength(1);
    expect(s.text).toBe('');
    s = liveTurnReducer(s, { type: 'text', delta: 'Two ' });
    s = liveTurnReducer(s, { type: 'text', delta: 'leads.' });
    expect(s.text).toBe('Two leads.');
    s = liveTurnReducer(s, { type: 'stopping' });
    expect(s.stopping).toBe(true);
    expect(liveTurnReducer(s, { type: 'reset' })).toEqual(emptyLiveTurn());
  });

  test('wait ladder', () => {
    expect(waitLevel(500)).toBe('quiet');
    expect(waitLevel(1000)).toBe('working');
    expect(waitLevel(3001)).toBe('status');
    expect(waitLevel(12_000)).toBe('slow');
  });

  test('upsertStep keeps order', () => {
    const a = { id: 'a', tool: 'think', label: 'x', status: 'running' as const };
    const b = { id: 'b', tool: 'x', label: 'y', status: 'running' as const };
    expect(upsertStep(upsertStep([a], b), { ...a, status: 'done' }).map((s) => `${s.id}:${s.status}`)).toEqual(['a:done', 'b:running']);
  });
});

test.describe('saved steps', () => {
  const steps = [
    { id: 'think-0', tool: 'think', label: 'Thinking…', status: 'done' as const },
    { id: 'tool-0-0', tool: 'search_leads', label: 'Searching leads…', status: 'done' as const, detail: '2 found' },
  ];

  test('from the steps block, hidden from the inline blocks', () => {
    const m = msg('r', 'assistant', { blocks: [{ type: 'done', ok: true, text: 'x' }, { type: 'steps', steps, tookMs: 4200 }] });
    expect(savedStepsOf(m)).toEqual({ steps, tookMs: 4200 });
    expect(visibleBlocks(m.blocks).map((b) => b.type)).toEqual(['done']);
    expect(toolSteps(steps).map((s) => s.id)).toEqual(['tool-0-0']);
  });

  test('message.steps wins; none → null', () => {
    expect(savedStepsOf(msg('r', 'assistant', { steps }))).toEqual({ steps, tookMs: null });
    expect(savedStepsOf(msg('r', 'assistant'))).toBeNull();
  });
});

test.describe('thread merges', () => {
  test('a turn replaces the optimistic message and appends the reply fresh', () => {
    const prev = [msg('a', 'assistant'), msg('local-1', 'user', { pending: true })];
    const out = settleTurn(prev, 'local-1', [msg('u1', 'user'), msg('r1', 'assistant')], 'blob:x');
    expect(out.map((m) => m.id)).toEqual(['a', 'u1', 'r1']);
    expect(out[1].imageUrl).toBe('blob:x');
    expect(out[2].fresh).toBe(true);
  });

  test('a refetch merges by id and adds new rows before pending ones', () => {
    const prev = [msg('a', 'assistant', { fresh: true }), msg('local-2', 'user', { pending: true })];
    const out = mergeServerMessages(prev, [msg('a', 'assistant', { text: 'server' }), msg('b', 'assistant')]);
    expect(out.map((m) => m.id)).toEqual(['a', 'b', 'local-2']);
    expect(out[0].text).toBe('server');
    expect(out[0].fresh).toBe(true);
    expect(mergeServerMessages(prev, [])).toBe(prev);
  });

  test('appendNew skips known ids', () => {
    const prev = [msg('a', 'assistant')];
    expect(appendNew(prev, [msg('a', 'assistant')])).toBe(prev);
    expect(appendNew(prev, [msg('b', 'assistant')])[1].fresh).toBe(true);
  });
});
