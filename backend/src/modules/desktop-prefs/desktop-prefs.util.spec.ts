import { applyPatch, cleanSection, effectivePrefs, forOrgDefault, parseDesktopPrefs } from './desktop-prefs.util';

describe('desktop prefs util', () => {
  it('keeps only known sections and valid values', () => {
    const prefs = parseDesktopPrefs({
      enabled: true,
      look: { wallpaper: 'jade', appearance: 'neon', accent: 'ruby', extra: 1 },
      display: { textSize: 300, density: 'compact', motion: 'less' },
      dock: { pins: ['leads', 'leads', 'bad id!', 'tasks'], position: 'left', size: 'huge', autoHide: 'yes' },
      menubar: { hidden: ['clock', 'nope', 'clock'] },
      hacker: { x: 1 },
    });
    expect(prefs).toEqual({
      enabled: true,
      look: { wallpaper: 'jade', accent: 'ruby' },
      display: { textSize: 140, density: 'compact', motion: 'less' },
      dock: { pins: ['leads', 'tasks'], position: 'left' },
      menubar: { hidden: ['clock'] },
    });
  });

  it('accepts shortcuts with one main key only', () => {
    expect(
      cleanSection('shortcuts', { launchpad: ['mod', 'k'], desks: ['mod', 'shift'], agent: ['alt', 'F2'], nope: ['A'] }),
    ).toEqual({ launchpad: ['mod', 'K'], agent: ['alt', 'F2'] });
  });

  it('cleans a widget layout and drops cells of unknown widgets', () => {
    const w = cleanSection('widgets', {
      v: 1,
      items: [{ i: 'clock-1', kind: 'clock', size: 'small', settings: { tz: 'Asia/Kolkata', 'bad key': 'x' } }],
      layouts: {
        lg: [
          { i: 'clock-1', x: 2, y: 0, w: 2, h: 2 },
          { i: 'ghost', x: 0, y: 0, w: 1, h: 1 },
        ],
        md: 'x',
      },
    });
    expect(w).toEqual({
      v: 1,
      items: [{ i: 'clock-1', kind: 'clock', size: 'small', settings: { tz: 'Asia/Kolkata' } }],
      layouts: { lg: [{ i: 'clock-1', x: 2, y: 0, w: 2, h: 2 }], md: [], sm: [] },
    });
  });

  it('merges a patch one level deep, removes on null and reports changes', () => {
    const current = parseDesktopPrefs({ dock: { pins: ['leads'], position: 'bottom' }, look: { wallpaper: 'dusk' } });
    const { next, changed, removed } = applyPatch(current, {
      dock: { position: 'right' },
      look: null,
      quick: { dnd: true },
      bogus: 1,
    });
    expect(next).toEqual({ dock: { pins: ['leads'], position: 'right' }, quick: { dnd: true } });
    expect(changed.sort()).toEqual(['dock', 'quick']);
    expect(removed).toEqual(['look']);
  });

  it('reports nothing when a patch changes nothing', () => {
    const current = parseDesktopPrefs({ dock: { position: 'left' } });
    expect(applyPatch(current, { dock: { position: 'left' } }).changed).toEqual([]);
  });

  it('lays member choices over the org default, section by section', () => {
    const eff = effectivePrefs(
      parseDesktopPrefs({ enabled: true, dock: { position: 'left', size: 'large' }, look: { wallpaper: 'jade' } }),
      parseDesktopPrefs({ dock: { size: 'small' } }),
    );
    expect(eff).toEqual({ enabled: true, dock: { position: 'left', size: 'small' }, look: { wallpaper: 'jade' } });
  });

  it('never carries tour progress in the org default', () => {
    expect(forOrgDefault(parseDesktopPrefs({ onboarding: { done: true }, enabled: true }))).toEqual({ enabled: true });
  });
});
