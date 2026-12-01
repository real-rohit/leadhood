import { applyDashboardTheme } from './dashboard-theme.util.js';
import { DASHBOARD_THEME } from './dashboard-theme.generated.js';

const t = DASHBOARD_THEME;

describe('applyDashboardTheme', () => {
  const page = `<!doctype html><html><head><style>
:root{--bg:#fbfaf6;--card:#ffffff;--line:#e3e8f6;--ink:#000}
body{background:var(--bg);font:14px system-ui,sans-serif}
.panel{background:white;border:1px solid #f1eee7;color:black}
.primary{background:#2563eb;color:white}
</style></head><body><div style="background: white; border-bottom: 1px solid #eee">x</div>
<p class="white-space">white text stays</p><script>const c="#ffffff";</script></body></html>`;

  it('makes white panels cards and faint lines the app border', () => {
    const out = applyDashboardTheme(page);
    expect(out).toContain(`--card:${t.card.toLowerCase()}`);
    expect(out).toContain(`.panel{background:${t.card}`);
    expect(out).toContain(`border:1px solid ${t.border.toLowerCase()}`);
    expect(out).toContain(`--line:${t.border.toLowerCase()}`);
    expect(out).toContain(`background: ${t.card}`);
    expect(out).toContain(`border-bottom: 1px solid ${t.border.toLowerCase()}`);
    // Words outside color values are left alone.
    expect(out).toContain('class="white-space">white text stays');
  });

  it('adds the page background and fonts once, even when saved again', () => {
    const once = applyDashboardTheme(page);
    const twice = applyDashboardTheme(once);
    expect(twice).toBe(once);
    expect(once.match(/data-ventaiq-theme/g)).toHaveLength(2);
    expect(once).toContain(`html,body{background:${t.pageBackground}}`);
    expect(once).toContain("font-family:'Inter'");
    expect(once.indexOf('data-ventaiq-theme')).toBeLessThan(
      once.indexOf('</head>'),
    );
  });

  it('keeps pages that opt out untouched', () => {
    const html = `<html><head><meta name="ventaiq-theme" content="off"></head><body style="background:white"></body></html>`;
    expect(applyDashboardTheme(html)).toBe(html);
  });

  it('gives a fragment the base block too', () => {
    const out = applyDashboardTheme('<div style="color:red">x</div>');
    expect(out.startsWith('<link')).toBe(true);
    expect(out).not.toContain('color:red');
  });
});
