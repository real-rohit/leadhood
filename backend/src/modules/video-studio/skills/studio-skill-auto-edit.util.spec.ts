import {
  DEFAULT_AUTO_EDIT,
  PERFECT_EDIT_AUTO_EDIT,
  autoEditBackgroundChoice,
  autoEditCameraSettings,
  autoEditOfSkills,
  backgroundVarietyKey,
  cheaperAutoEdit,
  cleanAutoEdit,
  effectiveAutoEdit,
} from './studio-skill-auto-edit.util';
import { cleanSkillDraft } from './studio-skill-parse.util';

describe('studio skill autoEdit', () => {
  it('cleans the spec block (Perfect Edit) and maps "quality" to high', () => {
    const a = cleanAutoEdit({
      editLevel: 'full',
      editQuality: 'quality',
      scenes: 'auto',
      aiVideo: false,
      maxAiVideoClips: 0,
      background: { replace: true, removal: 'portrait', fill: 'ai_from_theme', polish: true },
      captions: true,
      music: true,
      sfx: true,
      endCard: true,
      faceSafeOverlays: true,
      extra: 'dropped',
    });
    expect(a).toEqual(PERFECT_EDIT_AUTO_EDIT);
  });

  it('null / not an object = no block; bad values take the default', () => {
    expect(cleanAutoEdit(null)).toBeNull();
    expect(cleanAutoEdit('full')).toBeNull();
    const a = cleanAutoEdit({ editLevel: 'max', scenes: 'everything', maxAiVideoClips: 99, aiVideo: true });
    expect(a!.editLevel).toBe('full');
    expect(a!.scenes).toBe('auto');
    expect(a!.maxAiVideoClips).toBe(6);
  });

  it('no AI clips when aiVideo is off; soft blur forces a blur fill and no polish', () => {
    expect(cleanAutoEdit({ aiVideo: false, maxAiVideoClips: 4 })!.maxAiVideoClips).toBe(0);
    const soft = cleanAutoEdit({ background: { replace: true, removal: 'soft', fill: 'ai_from_theme', polish: true } })!;
    expect(soft.background).toEqual({ replace: true, removal: 'soft', fill: 'blur', polish: false });
    const blur = cleanAutoEdit({ background: { replace: true, removal: 'portrait', fill: 'blur' } })!;
    expect(blur.background.removal).toBe('soft');
  });

  it('a skill without a block falls back to full / auto / no background', () => {
    const a = effectiveAutoEdit(undefined);
    expect(a).toEqual(DEFAULT_AUTO_EDIT);
    expect(a.background.replace).toBe(false);
    expect(autoEditOfSkills([{ autoEdit: null }, { autoEdit: { editLevel: 'clean' } }])!.editLevel).toBe('clean');
    expect(autoEditOfSkills([{}, null])).toBeNull();
  });

  it('a skill draft keeps its block; an old row without the column has none', () => {
    expect(cleanSkillDraft({ name: 'X', autoEdit: { editLevel: 'full' } }).autoEdit?.editLevel).toBe('full');
    expect(cleanSkillDraft({ name: 'X' }).autoEdit).toBeNull();
  });

  it('full + auto: an on_camera video with sound effects and no AI clips (the root cause of the test video)', () => {
    const { mode, settings } = autoEditCameraSettings({ editLevel: 'keep', build: { preset: 'custom', keepEdit: true }, other: 1 }, PERFECT_EDIT_AUTO_EDIT);
    expect(mode).toBe('on_camera');
    expect(settings.editLevel).toBe('full');
    expect(settings.build).toBeUndefined();
    expect(settings.other).toBe(1);
    expect(settings.polish).toMatchObject({ punchIns: true, sfx: true, ctaCard: true });
    expect(settings.broll).toMatchObject({ aiVideo: false, maxAiVideoClips: 0 });
    expect(settings).toMatchObject({ captions: true, music: true, endCard: true });
  });

  it('scenes other than auto make a custom camera build; keep keeps the video as it is', () => {
    const product = autoEditCameraSettings({}, { ...DEFAULT_AUTO_EDIT, scenes: 'product' });
    expect(product.mode).toBe('custom');
    expect(product.settings.build).toMatchObject({ presenter: 'camera', voice: 'take', scenes: 'product' });
    const keep = autoEditCameraSettings({}, { ...DEFAULT_AUTO_EDIT, editLevel: 'keep' });
    expect(keep.mode).toBe('custom');
    expect(keep.settings.build).toMatchObject({ keepEdit: true, scenes: 'none' });
  });

  it('AI clips stay on only with a count', () => {
    const on = autoEditCameraSettings({ broll: { aiVideo: true } }, { ...DEFAULT_AUTO_EDIT, aiVideo: true, maxAiVideoClips: 2 });
    expect(on.settings.broll).toMatchObject({ aiVideo: true, maxAiVideoClips: 2 });
  });

  it('cheaper: no AI clips or pictures, a free backdrop instead of an AI one', () => {
    const c = cheaperAutoEdit({ ...PERFECT_EDIT_AUTO_EDIT, aiVideo: true, maxAiVideoClips: 3, scenes: 'ai_image' });
    expect(c).toMatchObject({ aiVideo: false, maxAiVideoClips: 0, scenes: 'product' });
    expect(c.background).toMatchObject({ replace: true, fill: 'library', polish: false });
  });

  it('background choice: AI from the theme prompt, a backdrop not used last time, or none', () => {
    expect(autoEditBackgroundChoice(DEFAULT_AUTO_EDIT, {})).toBeNull();
    const ai = autoEditBackgroundChoice(PERFECT_EDIT_AUTO_EDIT, { prompt: 'glass office at dusk' });
    expect(ai).toEqual({ removal: 'portrait', fill: { kind: 'ai', prompt: 'glass office at dusk' }, polish: true });
    // No prompt: a Studio backdrop, never the one the last reel used.
    const lib = autoEditBackgroundChoice(PERFECT_EDIT_AUTO_EDIT, { recent: ['library:warm_office'] });
    expect(lib!.fill).toEqual({ kind: 'library', libraryId: 'ocean' });
    const brand = autoEditBackgroundChoice({ ...PERFECT_EDIT_AUTO_EDIT, background: { ...PERFECT_EDIT_AUTO_EDIT.background, fill: 'brand' } }, { brandColor: '#112233' });
    expect(brand!.fill).toEqual({ kind: 'brand', color: '#112233' });
    const soft = autoEditBackgroundChoice({ ...DEFAULT_AUTO_EDIT, background: { replace: true, removal: 'soft', fill: 'blur', polish: false } }, {});
    expect(soft).toEqual({ removal: 'soft', fill: { kind: 'blur', blur: 0.6 } });
  });

  it('variety keys name the background', () => {
    expect(backgroundVarietyKey({ removal: 'portrait', fill: { kind: 'ai', prompt: 'beach' } })).toBe('ai:beach');
    expect(backgroundVarietyKey({ removal: 'portrait', fill: { kind: 'library', libraryId: 'ocean' } })).toBe('library:ocean');
    expect(backgroundVarietyKey(null)).toBeNull();
  });
});
