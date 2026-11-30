import { cleanPitchBeacon, summarizePitchSessions } from './pitch-analytics.js';
import { applyHtmlEdits } from '../mcp/mcp-pitch.executor.js';

const SID = '6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f';

describe('pitch analytics', () => {
  it('cleans a beacon and rejects bad ids', () => {
    expect(cleanPitchBeacon({ sessionId: 'x', visitorId: 'abcdefgh' })).toBeNull();
    const b = cleanPitchBeacon({
      sessionId: SID,
      visitorId: 'v_abc12345',
      device: 'toaster',
      activeMs: -5,
      maxScroll: 140,
      sections: { problems: { label: '  Problems ', ms: 5000, o: 2 }, bad: 'x' },
      clicks: [{ label: 'WhatsApp us', section: 'cta', t: 900 }, { label: '' }],
    })!;
    expect(b.device).toBeNull();
    expect(b.activeMs).toBe(0);
    expect(b.maxScroll).toBe(100);
    expect(b.sections).toEqual({ problems: { label: 'Problems', ms: 5000, o: 2 } });
    expect(b.clicks).toEqual([{ label: 'WhatsApp us', section: 'cta', t: 900 }]);
  });

  it('sums visits per section and click', () => {
    const at = new Date('2026-11-02T10:00:00Z');
    const row = (id: string, visitorId: string, sections: Record<string, { label: string; ms: number; o: number }>, clicks: { label: string; section: string | null; t: number }[]) => ({
      id, visitorId, device: 'mobile', referrer: null, activeMs: Object.values(sections).reduce((n, s) => n + s.ms, 0),
      maxScroll: 50, sections, clicks, startedAt: at, lastSeenAt: at,
    });
    const s = summarizePitchSessions([
      row('a', 'v1', { hero: { label: 'Hero', ms: 4000, o: 0 }, demo: { label: 'Bill demo', ms: 60000, o: 3 } }, [
        { label: 'Generate', section: 'demo', t: 1 },
        { label: 'Generate', section: 'demo', t: 2 },
      ]),
      row('b', 'v1', { hero: { label: 'Hero', ms: 1000, o: 0 } }, []),
    ]);
    expect(s.totals).toMatchObject({ visits: 2, visitors: 1, avgScroll: 50 });
    expect(s.sections.map((x) => [x.label, x.reached, x.reachedPct])).toEqual([['Hero', 1, 50], ['Bill demo', 1, 50]]);
    expect(s.clicks[0]).toMatchObject({ label: 'Generate', count: 2, visits: 1, sectionLabel: 'Bill demo' });
    expect(s.visits[0].topSection).toBe('Bill demo');
    expect(s.visits[1].topSection).toBeNull();
  });

  it('applies html find/replace edits once', () => {
    expect(applyHtmlEdits('<a>[PHONE]</a>', [{ find: '[PHONE]', replace: '+91 98' }])).toBe('<a>+91 98</a>');
    expect(() => applyHtmlEdits('x x', [{ find: 'x', replace: 'y' }])).toThrow(/more than once/);
    expect(() => applyHtmlEdits('x', [{ find: 'z', replace: 'y' }])).toThrow(/not found/);
  });
});
