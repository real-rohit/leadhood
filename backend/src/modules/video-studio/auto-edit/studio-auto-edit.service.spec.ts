import { StudioAutoEditService } from './studio-auto-edit.service';
import { PERFECT_EDIT_AUTO_EDIT } from '../skills/studio-skill-auto-edit.util';

const ORG = '11111111-1111-4111-8111-111111111111';
const PID = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';
const SKILL = '44444444-4444-4444-8444-444444444444';

/** A project row kept in memory; saveState's transaction reads and writes its timelineMeta. */
function setup(over: { meta?: Record<string, unknown>; bgQuoteUsd?: number; editUsd?: number; bgEstimateUsd?: number } = {}) {
  const row: Record<string, any> = {
    id: PID,
    title: 'My video',
    status: 'recorded',
    step: null,
    progress: 0,
    aspect: '9:16',
    script: { lines: [{ text: 'Hello' }], brollSlots: [{ id: 's1' }] },
    source: { skillIds: [SKILL] },
    settings: { editLevel: 'full' },
    timeline: { broll: [], overlays: [] },
    timelineMeta: over.meta ?? { autoEdit: { skillId: SKILL, stage: 'estimate', by: USER, appliedKey: 'full|full' } },
    costUsd: '0',
  };
  const tx = {
    select: () => ({ from: () => ({ where: () => ({ for: () => ({ limit: async () => [{ timelineMeta: row.timelineMeta }] }) }) }) }),
    update: () => ({ set: (v: any) => ({ where: async () => { row.timelineMeta = v.timelineMeta; } }) }),
  };
  const db = {
    transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    select: () => ({ from: () => ({ leftJoin: () => ({ where: () => ({ limit: async () => [{ id: ORG, slug: 'stone', companyName: 'Stone eXpert' }] }) }), innerJoin: () => ({ leftJoin: () => ({ where: () => ({ limit: () => ({ then: async () => [] }) }) }) }) }) }),
  };
  const studio = {
    assertEnabled: jest.fn(async () => ({})),
    findProject: jest.fn(async () => row),
    takesOf: jest.fn(async () => [{ storageKey: 'k', status: 'ready', device: 'upload', transcript: { words: [] }, durationSec: '28' }]),
    estimate: jest.fn(async () => ({ aiVideoUsd: 0, imageUsd: over.editUsd ?? 0.2, ttsUsd: 0, ttsChars: 0, totalUsd: over.editUsd ?? 0.2, aiVideoClips: 0, aiImages: 5, capUsd: 2, withinCap: true, notes: [] })),
    setEditLevel: jest.fn(),
    applyAutoEdit: jest.fn(async (_o: string, r: unknown) => r),
    setState: jest.fn(),
    listen: jest.fn(),
    process: jest.fn(async () => ({})),
    render: jest.fn(async () => ({})),
    emitCurrent: jest.fn(async () => undefined),
    lastUsedSkillIds: jest.fn(async () => []),
  };
  const backgrounds = {
    brandColorOf: jest.fn(async () => null),
    quoteForAutoEdit: jest.fn(async () => ({ lines: [{ item: 'matting', usd: over.bgEstimateUsd ?? 0.3, seconds: 28 }], totalUsd: over.bgEstimateUsd ?? 0.3, dryRun: true })),
    quote: jest.fn(async () => ({ lines: [], totalUsd: over.bgQuoteUsd ?? 0.25, dryRun: true })),
    themePrompt: jest.fn(async () => 'glass office at dusk, indigo accents'),
    apply: jest.fn(async () => ({ started: true })),
  };
  const skills = { get: jest.fn(async () => ({ id: SKILL, name: 'Perfect Edit', instructions: '| Industry | Background |', docs: [], autoEdit: PERFECT_EDIT_AUTO_EDIT })) };
  const guidance = { variety: jest.fn(async () => ({ [SKILL]: [{ background: 'ai:beach at noon' }] })), recordVariety: jest.fn(async () => undefined) };
  const ai = { creditStatus: jest.fn(async () => ({ enabled: true, exempt: false, billedBy: 'platform', balance: { left: 336 }, creditsPerUsd: 100, resetsAt: '2026-12-01T00:00:00Z', upsell: 'none' })) };
  const notifications = { createNotification: jest.fn(async () => ({})) };
  const svc = new StudioAutoEditService(
    { db } as never,
    studio as never,
    backgrounds as never,
    skills as never,
    guidance as never,
    ai as never,
    notifications as never,
  );
  return { svc, row, studio, backgrounds, guidance, notifications };
}

const actor = { userId: USER, role: 'owner' };

describe('StudioAutoEditService', () => {
  it('estimate: the AI edit and the background in one total, with credits left and after', async () => {
    const { svc } = setup();
    const est = await svc.estimate(ORG, actor, PID);
    if (!est.ready) throw new Error('not ready');
    expect(est.totalUsd).toBe(0.5);
    expect(est.lines.map((l) => l.item)).toEqual(['background_cutout', 'ai_images', 'ai_video', 'free_parts']);
    expect(est).toMatchObject({ creditsLeft: 336, enough: true, background: { replace: true } });
  });

  it('confirm below the estimate starts nothing', async () => {
    const { svc, studio } = setup();
    await expect(svc.confirm(ORG, actor, PID, 0.1)).rejects.toMatchObject({ estimateUsd: 0.5 });
    expect(studio.process).not.toHaveBeenCalled();
  });

  it('confirm runs the AI edit with its share only and keeps the rest for the background', async () => {
    const { svc, studio, row } = setup();
    await svc.confirm(ORG, actor, PID, 0.5, 'k1');
    expect(studio.process).toHaveBeenCalledWith(ORG, actor, PID, { confirmCostUsd: 0.2, idempotencyKey: 'k1' });
    expect(row.timelineMeta.autoEdit).toMatchObject({ stage: 'edit', confirmedUsd: 0.5, editUsd: 0.2, backgroundUsd: 0.3 });
  });

  it('after the edit: a background from the skill theme, never last reel\'s, within the budget', async () => {
    const { svc, backgrounds } = setup({ meta: { autoEdit: { skillId: SKILL, stage: 'edit', by: USER, confirmedUsd: 0.5, editUsd: 0.2 } } });
    await svc.afterEdit(ORG, PID);
    expect((backgrounds.themePrompt.mock.calls[0] as unknown[])[3]).toMatchObject({ avoid: ['beach at noon'] });
    expect(backgrounds.apply).toHaveBeenCalledWith(ORG, USER, PID, { removal: 'portrait', fill: { kind: 'ai', prompt: 'glass office at dusk, indigo accents' }, polish: true }, 0.25);
  });

  it('after the edit: a background above the yes pauses and asks, nothing spent', async () => {
    const { svc, backgrounds, row, notifications, studio } = setup({ bgQuoteUsd: 0.45, meta: { autoEdit: { skillId: SKILL, stage: 'edit', by: USER, confirmedUsd: 0.5, editUsd: 0.2 } } });
    await svc.afterEdit(ORG, PID);
    expect(backgrounds.apply).not.toHaveBeenCalled();
    expect(studio.render).not.toHaveBeenCalled();
    expect(row.timelineMeta.autoEdit.stage).toBe('needs_confirm');
    expect(notifications.createNotification).toHaveBeenCalled();
  });

  it('a failed background falls back to a free soft blur, then renders', async () => {
    const { svc, backgrounds, studio, row } = setup({ meta: { autoEdit: { skillId: SKILL, stage: 'background', by: USER } } });
    await svc.afterBackground(ORG, PID, 'failed');
    expect(backgrounds.apply).toHaveBeenCalledWith(ORG, USER, PID, { removal: 'soft', fill: { kind: 'blur', blur: 0.6 } }, 0);
    expect(studio.render).toHaveBeenCalled();
    expect(row.timelineMeta.autoEdit.notes).toContain('background_soft_fallback');
  });

  it('after the final render: done, the background saved for variety, the person told', async () => {
    const { svc, guidance, notifications, row } = setup({
      meta: { autoEdit: { skillId: SKILL, stage: 'render', by: USER, background: { removal: 'portrait', fill: { kind: 'ai', prompt: 'glass office' } } } },
    });
    await svc.afterRender(ORG, PID, true);
    expect(row.timelineMeta.autoEdit.stage).toBe('done');
    expect(guidance.recordVariety).toHaveBeenCalledWith(ORG, [SKILL], PID, null, { background: 'ai:glass office', music: null });
    expect((notifications.createNotification.mock.calls[0] as unknown[])[2]).toBe('Your video is ready');
  });
});
