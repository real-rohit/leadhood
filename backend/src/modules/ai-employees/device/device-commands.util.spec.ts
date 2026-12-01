import {
  existingCommandAction,
  lateResultAnswer,
  mayRelease,
  outcomeOf,
  redactArgs,
  resultHashOf,
  stripSecrets,
  trimRecipeResult,
  trimResult,
} from './device-commands.util.js';
import { cmdTimeoutFor } from './device.constants.js';

describe('device-commands.util (idempotency rules)', () => {
  it('an existing idem key: done/failed → stored result, queued/leased → wait, dead → lost', () => {
    expect(existingCommandAction('done')).toBe('return_stored');
    expect(existingCommandAction('failed')).toBe('return_stored');
    expect(existingCommandAction('queued')).toBe('wait');
    expect(existingCommandAction('leased')).toBe('wait');
    expect(existingCommandAction('cancelled')).toBe('lost');
    expect(existingCommandAction('expired')).toBe('lost');
    expect(existingCommandAction('lost')).toBe('lost');
  });

  it('a re-post with the same answer is a duplicate (200); a different one or a late one is 409', () => {
    const h = resultHashOf({ ok: true, data: { a: 1, b: [2] } });
    expect(resultHashOf({ ok: true, data: { b: [2], a: 1 } })).toBe(h);
    expect(lateResultAnswer({ status: 'done', resultHash: h }, h)).toEqual({ http: 200, duplicate: true });
    expect(lateResultAnswer({ status: 'done', resultHash: h }, resultHashOf({ ok: false, error: 'failed' }))).toEqual({ http: 409, state: 'done' });
    expect(lateResultAnswer({ status: 'cancelled', resultHash: null }, h)).toEqual({ http: 409, state: 'cancelled' });
    expect(lateResultAnswer({ status: 'expired', resultHash: null }, h)).toEqual({ http: 409, state: 'expired' });
    expect(lateResultAnswer(null, h)).toEqual({ http: 404 });
  });

  it('only probes and T0 tools are leased again after lost, once; T1+ never', () => {
    expect(mayRelease({ kind: 'probe', tool: 'browser_read_page', attempts: 1 })).toBe(true);
    expect(mayRelease({ kind: 'tool', tool: 'browser_read_page', attempts: 1 })).toBe(true);
    expect(mayRelease({ kind: 'tool', tool: 'browser_read_page', attempts: 2 })).toBe(false);
    expect(mayRelease({ kind: 'tool', tool: 'browser_click', attempts: 1 })).toBe(false);
    expect(mayRelease({ kind: 'tool', tool: 'browser_type', attempts: 1 })).toBe(false);
    expect(mayRelease({ kind: 'tool', tool: 'browser_run_recipe', attempts: 1 })).toBe(false);
    expect(mayRelease({ kind: 'control', tool: null, attempts: 1 })).toBe(false);
    expect(mayRelease({ kind: 'schedule', tool: 'run_recipe', attempts: 1 })).toBe(true);
    expect(mayRelease({ kind: 'schedule', tool: 'run_recipe', attempts: 2 })).toBe(false);
  });

  it('commandOutcome for the engine effectExists port', () => {
    expect(outcomeOf(null)).toEqual({ status: 'none' });
    expect(outcomeOf({ status: 'done', result: { x: 1 } })).toEqual({ status: 'done', result: { x: 1 } });
    expect(outcomeOf({ status: 'leased', result: null })).toEqual({ status: 'lost' });
    expect(outcomeOf({ status: 'lost', result: null })).toEqual({ status: 'lost' });
    expect(outcomeOf({ status: 'queued', result: null })).toEqual({ status: 'none' });
    expect(outcomeOf({ status: 'failed', result: null })).toEqual({ status: 'none' });
  });

  it('secrets are stripped and long typed text truncated on the row', () => {
    const args = redactArgs({ text: `key sk-ant-api03-abcdefghijklmnop ${'x'.repeat(300)}`, password: 'hunter2', ref: 'r1' });
    expect(String(args.text)).toContain('[removed]');
    expect(String(args.text)).not.toContain('sk-ant-');
    expect(String(args.text).length).toBeLessThanOrEqual(201);
    expect(args.password).toBeUndefined();
    expect(args.ref).toBe('r1');
    expect(stripSecrets({ a: ['AIzaSyA1234567890123456789012345'] })).toEqual({ a: ['[removed]'] });
  });

  it('results over 64 KB are trimmed to a marker', () => {
    const big = { text: 'y'.repeat(70_000) };
    const out = trimResult(big) as { _trimmed?: boolean; bytes?: number };
    expect(out._trimmed).toBe(true);
    expect(out.bytes).toBeGreaterThan(65_536);
    expect(trimResult({ ok: 1 })).toEqual({ ok: 1 });
  });

  it('trimRecipeResult keeps recipe rows past 64 KB and drops whole pages only over the recipe cap', () => {
    const page = (n: number) => ({ url: `https://x.test/${n}`, rows: Array.from({ length: 200 }, (_, i) => ({ name: `Firm ${n}-${i}`, note: 'x'.repeat(400) })) });
    const mid = trimRecipeResult({ data: { pages: [page(1), page(2)] }, origin: 'https://x.test' }) as { data: { pages: unknown[] } };
    expect(mid.data.pages).toHaveLength(2);
    // 5 pages × 600 rows × ~1 KB ≈ 3 MB: over the 2 MB recipe cap.
    const bigPage = (n: number) => ({ url: `https://x.test/${n}`, rows: Array.from({ length: 600 }, (_, i) => ({ name: `Firm ${n}-${i}`, note: 'x'.repeat(1000) })) });
    const huge = trimRecipeResult({ data: { pages: [1, 2, 3, 4, 5].map(bigPage) } }) as {
      data: { pages: unknown[]; truncatedPages: number };
    };
    expect(huge.data.pages.length).toBeGreaterThan(0);
    expect(huge.data.pages.length + huge.data.truncatedPages).toBe(5);
  });

  it('command timeouts', () => {
    expect(cmdTimeoutFor('browser_click')).toBe(30_000);
    expect(cmdTimeoutFor('browser_click', 90_000)).toBe(30_000);
    expect(cmdTimeoutFor('browser_open_tab', 90_000)).toBe(60_000);
    expect(cmdTimeoutFor('browser_wait_for', 45_000)).toBe(45_000);
    expect(cmdTimeoutFor('browser_run_recipe', 500_000)).toBe(120_000);
    // No timeout asked: recipes and new tabs get their whole cap, not 30 s.
    expect(cmdTimeoutFor('browser_run_recipe')).toBe(120_000);
    expect(cmdTimeoutFor('browser_open_tab')).toBe(60_000);
    expect(cmdTimeoutFor('browser_wait_for')).toBe(30_000);
  });
});
