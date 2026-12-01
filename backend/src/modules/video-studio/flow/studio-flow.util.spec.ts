import {
  appendLog,
  batchCard,
  capRoom,
  cleanErrorCode,
  cleanProgress,
  flowAspect,
  flowExtensionOk,
  flowJobId,
  flowModeFor,
  flowSeconds,
  indiaDayStart,
  parseFlowJobId,
  refsForMode,
  studioFlowUsable,
  FLOW_LOG_MAX,
} from './studio-flow.util.js';

const ID = '11111111-1111-4111-8111-111111111111';

describe('studio-flow.util', () => {
  it('is off by default in Leadhood, on with the Studio switches, and off with the module or the org switch', () => {
    expect(studioFlowUsable({})).toBe(false);
    expect(studioFlowUsable({ enabledModules: { videoStudio: true, videoStudioFlow: true } })).toBe(true);
    expect(studioFlowUsable({ enabledModules: { videoStudioFlow: false } })).toBe(false);
    expect(studioFlowUsable({ enabledModules: { videoStudio: false } })).toBe(false);
    expect(studioFlowUsable({ videoStudio: { flow: { enabled: false } } })).toBe(false);
  });

  it('needs extension 1.10.0 or newer', () => {
    expect(flowExtensionOk('1.9.0')).toBe(false);
    expect(flowExtensionOk('1.10.0')).toBe(true);
    expect(flowExtensionOk('2.0.1')).toBe(true);
    expect(flowExtensionOk(null)).toBe(false);
  });

  it('picks the Flow mode from the photos', () => {
    const ing = [{ key: 'products/o/a.jpg', role: 'ingredient' as const }];
    expect(flowModeFor({ refs: [] })).toBe('text');
    expect(flowModeFor({ refs: ing })).toBe('ingredients');
    expect(flowModeFor({ refs: [{ key: 'k', role: 'first' }] })).toBe('frames');
    expect(flowModeFor({ refs: ing, wanted: 'text' })).toBe('ingredients');
    expect(flowModeFor({ refs: [], wanted: 'frames' })).toBe('text');
    // Pictures never use frames.
    expect(flowModeFor({ kind: 'image', refs: [{ key: 'k', role: 'first' }] })).toBe('text');
  });

  it('keeps at most 3 ingredients, one first and one last frame, and no odd keys', () => {
    const many = ['a', 'b', 'b', 'c', 'd'].map((k) => ({ key: `products/o/${k}.jpg`, role: 'ingredient' as const }));
    expect(refsForMode('ingredients', many).map((r) => r.key)).toEqual([
      'products/o/a.jpg',
      'products/o/b.jpg',
      'products/o/c.jpg',
    ]);
    expect(refsForMode('ingredients', [{ key: '../etc/passwd', role: 'ingredient' }])).toEqual([]);
    expect(refsForMode('text', many)).toEqual([]);
    expect(
      refsForMode('frames', [
        { key: 'x', role: 'ingredient' },
        { key: 'y', role: 'last' },
      ]),
    ).toEqual([
      { key: 'x', role: 'first' },
      { key: 'y', role: 'last' },
    ]);
  });

  it('maps shapes and lengths to what Flow makes', () => {
    expect(flowAspect('16:9')).toBe('16:9');
    expect(flowAspect('1:1')).toBe('9:16');
    expect(flowSeconds(3)).toBe(4);
    expect(flowSeconds(6)).toBe(6);
    expect(flowSeconds(10)).toBe(8);
    expect(flowSeconds(undefined)).toBe(8);
  });

  it('counts the day in India time', () => {
    // 00:10 IST on 12 Nov = 18:40 UTC on 11 Nov.
    expect(indiaDayStart(new Date('2026-11-11T18:40:00Z')).toISOString()).toBe('2026-11-11T18:30:00.000Z');
    expect(indiaDayStart(new Date('2026-11-11T18:20:00Z')).toISOString()).toBe('2026-11-10T18:30:00.000Z');
    expect(capRoom(10, 8, 5)).toBe(2);
    expect(capRoom(10, 12, 5)).toBe(0);
    expect(capRoom(10, 0, 3)).toBe(3);
  });

  it('keeps a short visible log and cleans what the extension sends', () => {
    let log: unknown = [];
    for (let i = 0; i < FLOW_LOG_MAX + 5; i++) log = appendLog(log, { step: 'wait', text: `line ${i}` });
    expect((log as unknown[]).length).toBe(FLOW_LOG_MAX);
    expect(cleanProgress({ step: 'prompt', text: ' Typed   the prompt ' })).toEqual({ step: 'prompt', text: 'Typed the prompt' });
    expect(cleanProgress({ step: 'rm -rf', text: 'x' })).toEqual({ step: 'note', text: 'x' });
    expect(cleanProgress({ step: 'wait' })).toBeNull();
    expect(cleanErrorCode('signed_out')).toBe('signed_out');
    expect(cleanErrorCode('drop table')).toBe('generation_failed');
  });

  it('round-trips the B-roll job id', () => {
    expect(parseFlowJobId(flowJobId(ID))).toBe(ID);
    expect(parseFlowJobId('operations/123')).toBeNull();
    expect(parseFlowJobId('flow:nope')).toBeNull();
  });

  it('builds the confirm card without storage keys', () => {
    const at = new Date('2026-11-11T10:00:00Z');
    const job = {
      id: ID,
      batchId: 'b1',
      projectId: 'p1',
      assetId: null,
      kind: 'video',
      mode: 'ingredients',
      model: 'flow-veo-3.1-fast',
      aspect: '9:16',
      seconds: 8,
      prompt: 'x'.repeat(300),
      refs: [{ key: 'products/o/a.jpg', role: 'ingredient' }],
      status: 'awaiting_confirm',
      step: null,
      log: [],
      error: null,
      errorCode: null,
      resultKey: null,
      createdAt: at,
      confirmedAt: null,
      startedAt: null,
      finishedAt: null,
      expiresAt: at,
    };
    const card = batchCard([job, { ...job, kind: 'image' }], { p1: 'Diwali offer' });
    expect(card).toMatchObject({ batchId: 'b1', projectTitle: 'Diwali offer', count: 2, videos: 1, images: 1 });
    expect(card.items[0].prompt.length).toBeLessThanOrEqual(160);
    expect(card.items[0].photos).toBe(1);
    expect(JSON.stringify(card)).not.toContain('products/o/a.jpg');
  });
});
