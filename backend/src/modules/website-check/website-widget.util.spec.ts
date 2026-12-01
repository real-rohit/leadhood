import type { WebsiteReport } from './website-check.util.js';
import { extractPage } from './page-extract.util.js';
import {
  WIDGET_SRC,
  watchChanges,
  watchMessage,
  widgetScript,
} from './website-widget.util.js';

const config = {
  whatsapp: 'https://api.test/api/r/AB12CD',
  endpoint: 'https://api.test/api/embed/abcdefghijklmnopqrstuvwx/enquiry',
  position: 'right' as const,
  buttonText: null,
  language: 'english' as const,
  preview: false,
};

const report = (
  pages: {
    url: string;
    status?: number;
    title?: string;
    description?: string;
  }[],
  score = 80,
  widget = true,
): WebsiteReport => ({
  url: 'https://stone.test/',
  finalUrl: 'https://stone.test/',
  checkedAt: '2026-10-26T00:00:00Z',
  score,
  pagesChecked: pages.length,
  stoppedEarly: false,
  speed: null,
  findings: [],
  widget,
  pages: pages.map((p) => ({
    url: p.url,
    status: p.status ?? 200,
    title: p.title ?? 'A title',
    words: 300,
    description: p.description ?? 'A description',
  })),
  competitors: [],
});

describe('website button and form (G7.5)', () => {
  it('builds the script with its settings, safely', () => {
    const js = widgetScript({
      ...config,
      buttonText: '</script><script>alert(1)</script>',
    });
    expect(js).not.toContain('</script>');
    expect(js).toContain('\\u003c/script>');
    expect(js).toContain('"whatsapp":"https://api.test/api/r/AB12CD"');
    expect(js).toContain('attachShadow');
    expect(js).not.toMatch(/innerHTML/);
    // Hindi labels, and no form when it is switched off.
    const hindi = widgetScript({
      ...config,
      language: 'hindi',
      endpoint: null,
    });
    expect(hindi).toContain('WhatsApp पर बात करें');
    expect(hindi).toContain('"endpoint":null');
  });

  it('is spotted on a page by the website check', () => {
    const html = (src: string) =>
      `<html><head><script src="${src}" async></script></head><body><p>Hi</p></body></html>`;
    expect(
      extractPage(
        html('https://api.ventaiq.si/api/embed/abcdefghijklmnopqrstuvwx.js'),
        'https://stone.test/',
        200,
      ).widget,
    ).toBe(true);
    expect(
      extractPage(html('https://cdn.test/other.js'), 'https://stone.test/', 200)
        .widget,
    ).toBe(false);
    expect(WIDGET_SRC.exec('/api/embed/short.js')).toBeNull();
  });
});

describe('weekly re-check (G7.5)', () => {
  const home = { url: 'https://stone.test/' };
  const about = { url: 'https://stone.test/about' };

  it('says when the site is down', () => {
    expect(watchChanges(report([home]), null, true)).toEqual([
      { id: 'site_down' },
    ]);
    expect(
      watchChanges(report([home]), report([{ ...home, status: 503 }]), true),
    ).toEqual([{ id: 'site_down' }]);
  });

  it('reports only what got worse since last week', () => {
    const before = report(
      [home, about, { url: 'https://stone.test/old', status: 404 }],
      82,
    );
    const now = report(
      [
        home,
        { ...about, title: '', description: '' },
        { url: 'https://stone.test/old', status: 404 }, // already broken: not news
        { url: 'https://stone.test/granite', status: 500 },
      ],
      70,
      false,
    );
    const changes = watchChanges(before, now, true);
    expect(changes).toEqual([
      { id: 'score_drop', params: { from: 82, to: 70 } },
      { id: 'new_broken', examples: ['https://stone.test/granite'] },
      { id: 'lost_title', examples: ['https://stone.test/about'] },
      { id: 'lost_description', examples: ['https://stone.test/about'] },
      { id: 'widget_missing' },
    ]);
    expect(watchMessage(changes)).toBe(
      'The website score fell from 82 to 70. New broken pages: /granite. Pages lost their Google title: /about. Pages lost their search description: /about. The Leadhood WhatsApp button is no longer on your website.',
    );
  });

  it('stays quiet when nothing got worse, and without a previous week to compare', () => {
    expect(
      watchChanges(report([home, about]), report([home, about], 78), true),
    ).toEqual([]);
    // The button was never installed: its absence is not news.
    expect(
      watchChanges(report([home], 80, false), report([home], 80, false), false),
    ).toEqual([]);
    expect(
      watchChanges(
        null,
        report([home, { url: 'https://stone.test/x', status: 404 }]),
        false,
      ),
    ).toEqual([]);
  });
});
