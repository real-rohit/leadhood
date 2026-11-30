import { editLevelAvatarSettings, editLevelOf, editLevelProject } from './studio-edit-level.util';
import { isKeepEdit } from './translate/studio-keep-edit.util';

describe('studio edit level', () => {
  it('keep makes a kept-edit project', () => {
    const out = editLevelProject({ music: true }, 'keep');
    expect(out.mode).toBe('custom');
    expect(isKeepEdit({ mode: out.mode, settings: out.settings })).toBe(true);
    expect(out.settings.music).toBe(true);
    expect(editLevelOf(out.settings)).toBe('keep');
  });

  it('clean and full are on-camera edits; only full plays sound effects', () => {
    const kept = editLevelProject({}, 'keep').settings;
    const clean = editLevelProject(kept, 'clean');
    expect(clean.mode).toBe('on_camera');
    expect(clean.settings.build).toBeUndefined();
    expect(isKeepEdit({ mode: clean.mode, settings: clean.settings })).toBe(false);
    expect(clean.settings.polish).toEqual({ punchIns: true, sfx: false });
    const full = editLevelProject({ polish: { captionPreset: 'bounce' } }, 'full');
    expect(full.settings.polish).toEqual({ captionPreset: 'bounce', punchIns: true, sfx: true });
  });

  it('an avatar video keeps its build; only the polish follows the level', () => {
    const build = { preset: 'avatar', presenter: 'avatar' };
    const keep = editLevelAvatarSettings({ build }, 'keep');
    expect(keep.build).toEqual(build);
    expect(keep.polish).toEqual({ punchIns: false, sfx: false });
    expect(editLevelAvatarSettings({}, 'full').polish).toEqual({ punchIns: true, sfx: true });
  });

  it('reads nothing from bad settings', () => {
    expect(editLevelOf(null)).toBeNull();
    expect(editLevelOf({ editLevel: 'huge' })).toBeNull();
  });
});
