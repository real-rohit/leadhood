import { dedupeStudioProject, slimStudioProject } from './mcp-studio-slim.util';

describe('Studio project slimming (MCP write replies)', () => {
  const project = {
    id: 'p1',
    script: { lines: [] },
    voice: { key: 'v.mp3', words: [{ w: 'a' }, { w: 'b' }] },
    bestTakePlan: { big: true },
    timelineMeta: { brollAssets: {}, musicMissing: 'No music track' },
    source: { skillIds: ['s'], extraAssetInfo: { big: true } },
    timeline: { aroll: [{}, {}, {}], broll: [{ id: 'b1' }], captions: { style: 'x', words: [{}, {}] } },
  };

  it('drops word lists, the plan and asset info but keeps what the AI needs', () => {
    const out = slimStudioProject(project) as Record<string, any>;
    expect(out.voice).toEqual({ key: 'v.mp3', wordCount: 2 });
    expect(out.bestTakePlan).toBeUndefined();
    expect(out.timelineMeta).toBeUndefined();
    expect(out.source).toEqual({ skillIds: ['s'] });
    expect(out.timeline.broll).toEqual([{ id: 'b1' }]);
    expect(out.timeline.captions).toEqual({ style: 'x', wordCount: 2 });
    expect(typeof out.timeline.aroll).toBe('string');
    expect(out.musicMissing).toBe('No music track');
  });

  it('leaves other replies alone and keeps get_project whole except voice words', () => {
    expect(slimStudioProject({ ok: true })).toEqual({ ok: true });
    const full = dedupeStudioProject({ project }) as Record<string, any>;
    expect(full.project.timeline.captions.words).toHaveLength(2);
    expect(full.project.voice.words).toBeUndefined();
  });
});
