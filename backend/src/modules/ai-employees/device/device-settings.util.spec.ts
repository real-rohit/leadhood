import {
  BrowserHandsSettingsError,
  DEFAULT_BROWSER_HANDS_SETTINGS,
  applyBrowserHandsPatch,
  dayInZone,
  inQuietHours,
  normalizeBrowserHandsSettings,
  roleMayUseBrowserHands,
} from './device-settings.util.js';

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof BrowserHandsSettingsError ? e.code : 'other';
  }
  return null;
};

describe('device-settings.util', () => {
  it('everything is off by default', () => {
    const s = normalizeBrowserHandsSettings(undefined);
    expect(s).toEqual(DEFAULT_BROWSER_HANDS_SETTINGS);
    expect(s.enabled).toBe(false);
    expect(s.lookup.enabled).toBe(false);
    expect(s.employees.enabled).toBe(false);
  });

  it('a patch changes only the keys it sends', () => {
    const saved = applyBrowserHandsPatch(undefined, { enabled: true, visionPerDay: 40 }, { web: true });
    const next = applyBrowserHandsPatch(saved, { who: 'all' }, { web: false });
    expect(next).toMatchObject({ enabled: true, visionPerDay: 40, who: 'all' });
    const lookup = applyBrowserHandsPatch(next, { lookup: { quietHours: { from: '22:00' } } }, { web: true });
    expect(lookup.lookup.quietHours).toEqual({ from: '22:00', to: '08:00' });
  });

  it('allowedOrigins only on the web page; employees only after P4; bad values refused', () => {
    expect(codeOf(() => applyBrowserHandsPatch(undefined, { allowedOrigins: ['https://a.example.com'] }, { web: false }))).toBe('allowed_origins_web_only');
    expect(codeOf(() => applyBrowserHandsPatch(undefined, { allowedOrigins: ['https://a.example.com'] }, { web: true }))).toBeNull();
    expect(codeOf(() => applyBrowserHandsPatch(undefined, { employees: { enabled: true } }, { web: true }))).toBe('employees_locked');
    expect(codeOf(() => applyBrowserHandsPatch(undefined, { who: 'everyone' }, { web: true }))).toBe('bad_value');
    expect(codeOf(() => applyBrowserHandsPatch(undefined, { screenshots: 'none' }, { web: true }))).toBe('bad_value');
  });

  it('site lists: MCP adds and removes, the web page may replace the whole list', () => {
    const one = applyBrowserHandsPatch(undefined, { blockedOrigins: ['https://a.example.com'] }, { web: false });
    const two = applyBrowserHandsPatch(one, { blockedOrigins: ['https://b.example.com'] }, { web: false });
    expect(two.blockedOrigins).toEqual(expect.arrayContaining(['https://a.example.com', 'https://b.example.com']));
    const less = applyBrowserHandsPatch(two, { blockedOrigins: { remove: ['https://a.example.com'] } }, { web: false });
    expect(less.blockedOrigins).not.toContain('https://a.example.com');
    const replaced = applyBrowserHandsPatch(two, { blockedOrigins: ['https://c.example.com'] }, { web: true, replaceLists: true });
    expect(replaced.blockedOrigins).toEqual(['https://c.example.com']);
  });

  it('who: owner / admin always; managers; all', () => {
    expect(roleMayUseBrowserHands('owner_admin', 'admin')).toBe(true);
    expect(roleMayUseBrowserHands('owner_admin', 'agent')).toBe(false);
    expect(roleMayUseBrowserHands('managers', 'manager')).toBe(true);
    expect(roleMayUseBrowserHands('managers', 'agent')).toBe(false);
    expect(roleMayUseBrowserHands('all', 'agent')).toBe(true);
    expect(roleMayUseBrowserHands('all', '')).toBe(false);
  });

  it('quiet hours wrap midnight in the org time zone; the org day for caps', () => {
    const q = { from: '21:00', to: '08:00' };
    expect(inQuietHours(new Date('2026-11-10T17:00:00Z'), q)).toBe(true); // 22:30 IST
    expect(inQuietHours(new Date('2026-11-10T06:30:00Z'), q)).toBe(false); // 12:00 IST
    expect(inQuietHours(new Date('2026-11-10T06:30:00Z'), { from: '09:00', to: '09:00' })).toBe(false);
    expect(dayInZone(new Date('2026-11-10T20:00:00Z'))).toBe('2026-11-11'); // 01:30 IST next day
  });
});
