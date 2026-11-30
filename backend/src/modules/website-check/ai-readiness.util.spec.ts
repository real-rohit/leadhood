import {
  aiReadiness,
  firewallBlocked,
  robotsAllows,
} from './ai-readiness.util.js';

describe('G12.5 AI readiness of a website', () => {
  it('reads robots.txt for each crawler: its own group wins over *', () => {
    const robots = [
      'User-agent: *',
      'Disallow: /admin',
      '',
      'User-agent: GPTBot',
      'User-agent: CCBot',
      'Disallow: /',
      '',
      'User-agent: PerplexityBot',
      'Disallow: /',
      'Allow: /blog/',
    ].join('\n');
    expect(robotsAllows(robots, 'Googlebot')).toBe(true);
    expect(robotsAllows(robots, 'Googlebot', '/admin/x')).toBe(false);
    expect(robotsAllows(robots, 'GPTBot')).toBe(false);
    expect(robotsAllows(robots, 'ccbot')).toBe(false);
    // Its own group: everything blocked except /blog/ (the longer rule wins).
    expect(robotsAllows(robots, 'PerplexityBot')).toBe(false);
    expect(robotsAllows(robots, 'PerplexityBot', '/blog/granite')).toBe(true);
    // Its own group replaces *, so * rules don't apply to it.
    expect(robotsAllows(robots, 'GPTBot', '/blog/')).toBe(false);
    // No robots.txt, or an empty Disallow: everything allowed.
    expect(robotsAllows(null, 'OAI-SearchBot')).toBe(true);
    expect(robotsAllows('User-agent: *\nDisallow:', 'OAI-SearchBot')).toBe(
      true,
    );
    // A blanket block keeps everyone out.
    expect(robotsAllows('User-agent: *\nDisallow: /', 'Bingbot')).toBe(false);
  });

  it('spots a firewall that turns AI crawlers away', () => {
    expect(firewallBlocked({ status: 200 }, { status: 403, body: '' })).toBe(
      true,
    );
    expect(
      firewallBlocked(
        { status: 200 },
        {
          status: 200,
          body: '<title>Just a moment...</title><script src="/cdn-cgi/challenge-platform/x">',
        },
      ),
    ).toBe(true);
    expect(
      firewallBlocked({ status: 200 }, { status: 200, body: '<h1>Shop</h1>' }),
    ).toBe(false);
    // The site is down for everyone: not a firewall.
    expect(firewallBlocked({ status: 503 }, { status: 503, body: '' })).toBe(
      false,
    );
    expect(firewallBlocked({ status: 200 }, null)).toBe(false);
  });

  it('scores the site and lists the fixes, worst first', () => {
    const ready = aiReadiness({
      robotsText: 'User-agent: GPTBot\nDisallow: /',
      firewall: [{ agent: 'OAI-SearchBot', status: 200, blocked: false }],
      llmsTxt: true,
      schemaTypes: [['Organization', 'WebSite'], ['FAQPage'], ['BlogPosting']],
      llms: '# x',
    });
    expect(ready.fixes).toEqual([]);
    expect(ready.score).toBe(100);
    expect(ready.llms).toBeNull();
    // Blocking training only is fine; search crawlers stay allowed.
    expect(ready.training.find((t) => t.agent === 'GPTBot')?.allowed).toBe(
      false,
    );
    expect(ready.bots.every((b) => b.allowed)).toBe(true);

    const blocked = aiReadiness({
      robotsText: 'User-agent: *\nDisallow: /',
      firewall: [{ agent: 'PerplexityBot', status: 403, blocked: true }],
      llmsTxt: false,
      schemaTypes: [[]],
      llms: '# Stone Expert',
    });
    expect(blocked.fixes).toEqual([
      'robots_blocks_search',
      'firewall_blocks',
      'no_business_schema',
      'no_llms_txt',
      'no_faq_schema',
      'no_article_schema',
    ]);
    expect(blocked.score).toBe(0);
    expect(blocked.llms).toBe('# Stone Expert');
  });
});
