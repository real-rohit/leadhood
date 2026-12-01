/**
 * G9.6: Leadhood's own Search Console covers every site under the sites root domain. Its rows are
 * split by site (the subdomain of each page) so each business gets its own numbers.
 */

export interface ApiRow {
  keys: string[];
  clicks: number;
  impressions: number;
  position: number;
}

export interface SplitRow {
  date: string;
  kind: 'page' | 'query' | 'pq';
  key: string;
  clicks: number;
  impressions: number;
  position: number;
}

/** "https://stone.ventaiq.site/blog/x" → "stone"; null for other hosts and deeper subdomains. */
export function subdomainOf(pageUrl: string, root: string): string | null {
  let host: string;
  try {
    host = new URL(pageUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  const suffix = `.${root.toLowerCase().replace(/^\.+/, '')}`;
  if (!host.endsWith(suffix)) return null;
  const sub = host.slice(0, -suffix.length);
  return sub && !sub.includes('.') ? sub : null;
}

/**
 * Per site: page rows (date, page), page+search rows (date, page, query) and search totals per
 * day (summed from the page+search rows, position weighted by impressions). Searches Google keeps
 * private are not in page+search rows, so search totals can be lower than the page totals.
 */
export function splitBySite(
  pages: ApiRow[],
  pageQueries: ApiRow[],
  root: string,
): Map<string, SplitRow[]> {
  const out = new Map<string, SplitRow[]>();
  const add = (sub: string, row: SplitRow) => {
    const list = out.get(sub);
    if (list) list.push(row);
    else out.set(sub, [row]);
  };
  for (const r of pages) {
    const [date, page] = r.keys;
    const sub = subdomainOf(page, root);
    if (!sub) continue;
    add(sub, {
      date,
      kind: 'page',
      key: page.slice(0, 1000),
      clicks: Math.round(r.clicks),
      impressions: Math.round(r.impressions),
      position: r.position,
    });
  }
  const totals = new Map<
    string,
    {
      sub: string;
      date: string;
      query: string;
      clicks: number;
      impressions: number;
      weighted: number;
    }
  >();
  for (const r of pageQueries) {
    const [date, page, query] = r.keys;
    const sub = subdomainOf(page, root);
    if (!sub) continue;
    add(sub, {
      date,
      kind: 'pq',
      key: `${query}\t${page}`.slice(0, 1000),
      clicks: Math.round(r.clicks),
      impressions: Math.round(r.impressions),
      position: r.position,
    });
    const k = `${sub}\n${date}\n${query}`;
    const t = totals.get(k) ?? {
      sub,
      date,
      query,
      clicks: 0,
      impressions: 0,
      weighted: 0,
    };
    t.clicks += r.clicks;
    t.impressions += r.impressions;
    t.weighted += r.position * r.impressions;
    totals.set(k, t);
  }
  for (const t of totals.values()) {
    add(t.sub, {
      date: t.date,
      kind: 'query',
      key: t.query.slice(0, 1000),
      clicks: Math.round(t.clicks),
      impressions: Math.round(t.impressions),
      position: t.impressions ? t.weighted / t.impressions : 0,
    });
  }
  return out;
}
