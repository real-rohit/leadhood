import {
  applyDetailRecipe,
  applyListRecipe,
  applyRecipe,
  cleanDetail,
  cleanPagerHint,
  datasetKeyColumns,
  detailLinksFromRows,
  detectPager,
  pageOutline,
  pagingLabel,
  postbackTarget,
  recipeListLinks,
  validateRecipe,
  type CaptureRecipe,
  type ListRecipe,
} from './capture-recipe.util.js';

const HTML = `
<html><body>
  <h1 class="title">Carrara Marble Slab</h1>
  <div class="supplier">
    <strong class="co">Stone Co Ltd</strong>
    <p class="loc">Italy</p>
    <span class="tel">Tel: +39 055 123 4567</span>
    <a class="site" href="/s/stone-co">Profile</a>
  </div>
  <table class="price"><tr><td class="p">$250 - $350 / Ton</td></tr></table>
  <ul><li><a class="more" href="/p/2#x">Next</a></li><li><a class="more" href="https://other.test/p/3">Other</a></li></ul>
</body></html>`;

const RAW = {
  key: 'example-dir',
  label: 'Example directory',
  hosts: ['www.example.com'],
  productDetect: '.supplier',
  listLinks: 'a.more',
  challenge: 'verify you are human',
  vendor: {
    company: { selector: '.co' },
    country: { selector: '.loc' },
    phone: { selector: '.tel', strip: 'Tel:' },
    profileUrl: { selector: '.site', attr: 'href' },
  },
  offering: { name: { selector: 'h1.title' }, price: { selector: '.p', regex: '(\\$[^/]+)' } },
};

describe('capture recipes', () => {
  it('accepts a good recipe and trims it', () => {
    const { recipe, errors } = validateRecipe({ ...RAW, key: ' Example-Dir ', label: '  Example   directory ' });
    expect(errors).toEqual([]);
    expect(recipe?.key).toBe('example-dir');
    expect(recipe?.label).toBe('Example directory');
  });

  it('explains what is wrong', () => {
    const bad = validateRecipe({
      key: 'x',
      hosts: ['not a host'],
      productDetect: '',
      vendor: { phone: { selector: '.tel', regex: '(a+)+$' } },
    });
    expect(bad.recipe).toBeUndefined();
    expect(bad.errors.join(' | ')).toMatch(/key:.*2 to 40/);
    expect(bad.errors.join(' | ')).toMatch(/hosts: "not a host"/);
    expect(bad.errors.join(' | ')).toMatch(/productDetect/);
    expect(bad.errors.join(' | ')).toMatch(/vendor\.phone: the regex is not a safe expression/);
    expect(bad.errors.join(' | ')).toMatch(/vendor\.company: the supplier name is required/);
    expect(validateRecipe(null).errors).toEqual(['The recipe is empty']);
    expect(validateRecipe({ ...RAW, vendor: { company: { selector: '[[[' } } }).errors.join(' ')).toMatch(/selector/);
  });

  it('reads a product page', () => {
    const recipe = validateRecipe(RAW).recipe as CaptureRecipe;
    const r = applyRecipe(HTML, 'https://www.example.com/p/1', recipe);
    expect(r.isProductPage).toBe(true);
    expect(r.vendor).toMatchObject({
      company: 'Stone Co Ltd',
      country: 'Italy',
      phone: '+39 055 123 4567',
      profileUrl: 'https://www.example.com/s/stone-co',
    });
    expect(r.offering).toMatchObject({ name: 'Carrara Marble Slab', price: '$250 - $350', url: 'https://www.example.com/p/1' });
    expect(r.missing).toEqual([]);
  });

  it('lists what it could not find', () => {
    const recipe = validateRecipe({ ...RAW, vendor: { ...RAW.vendor, company: { selector: '.gone' } } }).recipe as CaptureRecipe;
    const r = applyRecipe(HTML, 'https://www.example.com/p/1', recipe);
    expect(r.vendor).toBeNull();
    expect(r.missing).toContain('vendor.company');
    expect(applyRecipe('<html><body>nothing</body></html>', 'https://www.example.com/', recipe).isProductPage).toBe(false);
  });

  it('collects absolute product links', () => {
    const recipe = validateRecipe(RAW).recipe as CaptureRecipe;
    expect(recipeListLinks(HTML, 'https://www.example.com/list', recipe)).toEqual([
      'https://www.example.com/p/2',
      'https://other.test/p/3',
    ]);
  });

  it('outlines a page for the AI without scripts', () => {
    const o = pageOutline('<html><head><title>x</title></head><body><script>var a=1</script><div class="a b"><strong class="co">Stone Co</strong></div></body></html>');
    expect(o).toContain('strong.co: Stone Co');
    expect(o).not.toContain('var a');
  });
});

// A list page shaped like the CPWD enlisted-contractor table: a header row, data rows, and a pager row
// inside the same table.
const LIST_HTML = `
<html><body><table id="grid">
  <tr><th>S No</th><th>Name</th><th>Address</th><th>State</th><th>Class</th></tr>
  <tr><td>1</td><td><span id="g_ctl02_lblName">Nripendra Chandra Mandal &amp; Company</span><br><span id="g_ctl02_Label1">Change in Constitution</span></td>
      <td><span id="g_ctl02_lblAddress">Silchar, Assam 788002</span></td><td><span id="g_ctl02_lblState">ASSAM</span></td><td>I</td>
      <td><a id="g_ctl02_link2" href="https://cems.example.in/a.pdf">View Document</a></td></tr>
  <tr><td>2</td><td><span id="g_ctl03_lblName">ANS DECOR WORKSHOP PRIVATE LIMITED</span></td>
      <td><span id="g_ctl03_lblAddress">Jasola, New Delhi 110025</span></td><td><span id="g_ctl03_lblState">DELHI</span></td><td>I</td>
      <td><a id="g_ctl03_link2" href="/b.pdf">View Document</a></td></tr>
  <tr><td colspan="6"><table><tr><td><a href="javascript:__doPostBack('grid','Page$Next')">Next</a></td></tr></table></td></tr>
</table></body></html>`;

const LIST_RAW = {
  key: 'cpwd-contractors',
  label: 'CPWD contractors',
  hosts: ['cpwd.gov.in'],
  list: {
    rows: '#grid tr',
    columns: [
      { name: 'company', spec: { selector: 'span[id$=lblName]' } },
      { name: 'note', spec: { selector: 'span[id$=Label1]' } },
      { name: 'address', spec: { selector: 'span[id$=lblAddress]' } },
      { name: 'state', spec: { selector: 'span[id$=lblState]' } },
      { name: 'class', spec: { selector: 'td:nth-child(5)' } },
      { name: 'document', spec: { selector: 'a[id$=link2]', attr: 'href' } },
    ],
    next: 'a[href*="Page$Next"]',
    keyColumns: ['company', 'address'],
  },
};

describe('list recipes', () => {
  it('accepts a list-only recipe without a product page or vendor', () => {
    const { recipe, errors } = validateRecipe(LIST_RAW);
    expect(errors).toEqual([]);
    expect(recipe?.list?.columns).toHaveLength(6);
    expect(recipe?.productDetect).toBe('');
  });

  it('still asks a product recipe for productDetect and vendor.company', () => {
    const { errors } = validateRecipe({ key: 'x-dir', hosts: ['www.x.com'], vendor: {} });
    expect(errors.join(' ')).toContain('productDetect');
  });

  it('rejects bad column names, duplicates and unknown key columns', () => {
    const { errors } = validateRecipe({
      ...LIST_RAW,
      list: { rows: 'tr', columns: [{ name: '1bad', spec: { selector: 'td' } }, { name: 'a', spec: { selector: 'td' } }, { name: 'a', spec: { selector: 'td' } }], keyColumns: ['zz'] },
    });
    expect(errors.join(' ')).toContain('"1bad" is not a column name');
    expect(errors.join(' ')).toContain('"a" is given twice');
    expect(errors.join(' ')).toContain('"zz" is not one of the columns');
  });

  it('reads each data row, skips header and pager rows, and finds the next-page control', () => {
    const { recipe } = validateRecipe(LIST_RAW);
    const read = applyListRecipe(LIST_HTML, 'https://cpwd.gov.in/Contractors/activecontractorlist.aspx', recipe!.list!);
    expect(read.rows).toHaveLength(2);
    expect(read.rows[0]).toMatchObject({
      company: 'Nripendra Chandra Mandal & Company',
      note: 'Change in Constitution',
      state: 'ASSAM',
      class: 'I',
      document: 'https://cems.example.in/a.pdf',
    });
    expect(read.rows[1].document).toBe('https://cpwd.gov.in/b.pdf');
    expect(read.rows[1].note).toBeUndefined();
    expect(read.hasNext).toBe(true);
    expect(read.emptyColumns).toEqual([]);
  });
});

// A list whose rows link to detail pages: one relative link with a #fragment, one on another site,
// one on the same site without www., and one row without a link.
const LINKS_HTML = `
<html><body><table id="t">
  <tr><th>Firm</th><th></th></tr>
  <tr><td class="n">A Co</td><td><a class="d" href="/firm/1#top">Open</a></td></tr>
  <tr><td class="n">B Co</td><td><a class="d" href="https://other.test/firm/2">Open</a></td></tr>
  <tr><td class="n">C Co</td><td><a class="d" href="https://example.com/firm/3?x=1">Open</a></td></tr>
  <tr><td class="n">D Co</td><td></td></tr>
</table></body></html>`;
const LINKS_BASE = 'https://www.example.com/list';

const DETAIL_HTML = `
<html><body>
  <h1 class="firm">A Co</h1>
  <div class="contact"><span class="ph">Phone: 98100 12345</span><a class="mail" href="mailto:a@co.in">a@co.in</a></div>
  <p class="gst"></p>
</body></html>`;

const LIST_WITH_PAGE: ListRecipe = {
  rows: '#t tr',
  columns: [
    { name: 'name', spec: { selector: 'td.n' } },
    { name: 'page', spec: { selector: 'a.d', attr: 'href' } },
  ],
  keyColumns: ['name'],
};
const DETAIL_COLS = [
  { name: 'phone', spec: { selector: '.ph', strip: 'Phone:' } },
  { name: 'email', spec: { selector: 'a.mail' } },
  { name: 'gst', spec: { selector: '.gst' } },
];

describe('detail recipes', () => {
  it('accepts a detail block with a link column, or a link inside the row (href by default)', () => {
    const a = cleanDetail({ linkColumn: 'page', columns: DETAIL_COLS, maxPerRun: 50, challenge: 'are you human' }, LIST_WITH_PAGE);
    expect(a.errors).toEqual([]);
    expect(a.detail).toMatchObject({ linkColumn: 'page', maxPerRun: 50, challenge: 'are you human' });
    expect(a.detail?.columns.map((c) => c.name)).toEqual(['phone', 'email', 'gst']);
    const b = cleanDetail({ link: { selector: 'a.d' }, columns: DETAIL_COLS }, LIST_WITH_PAGE);
    expect(b.errors).toEqual([]);
    expect(b.detail?.link).toEqual({ selector: 'a.d', attr: 'href' });
  });

  it('rejects a clashing name, an unknown link column, a missing link, too many columns and risky expressions', () => {
    const clash = cleanDetail({ linkColumn: 'page', columns: [{ name: 'name', spec: { selector: 'h1' } }] }, LIST_WITH_PAGE);
    expect(clash.detail).toBeUndefined();
    expect(clash.errors.join(' ')).toContain('"name" is already a list column');
    expect(cleanDetail({ linkColumn: 'zz', columns: DETAIL_COLS }, LIST_WITH_PAGE).errors.join(' ')).toContain('"zz" is not one of the list columns');
    expect(cleanDetail({ columns: DETAIL_COLS }, LIST_WITH_PAGE).errors.join(' ')).toContain('needs linkColumn');
    const many = Array.from({ length: 29 }, (_, i) => ({ name: `c${i}`, spec: { selector: 'p' } }));
    expect(cleanDetail({ linkColumn: 'page', columns: many }, LIST_WITH_PAGE).errors.join(' ')).toContain('at most 30');
    const risky = cleanDetail(
      { linkColumn: 'page', columns: [{ name: 'phone', spec: { selector: '.ph', regex: '(a+)+$' } }], challenge: '(x+)+' },
      LIST_WITH_PAGE,
    );
    expect(risky.errors.join(' | ')).toMatch(/detail\.columns\.phone: the regex is not a safe expression/);
    expect(risky.errors.join(' | ')).toMatch(/detail\.challenge: not a safe expression/);
    expect(cleanDetail({ linkColumn: 'page', columns: DETAIL_COLS, maxPerRun: 0 }, LIST_WITH_PAGE).errors.join(' ')).toContain('maxPerRun');
    expect(cleanDetail(null).errors[0]).toContain('detail');
  });

  it('takes a links-only recipe with detail as a data set recipe keyed by url', () => {
    const { recipe, errors } = validateRecipe({ key: 'links-dir', hosts: ['www.example.com'], listLinks: 'a.d', detail: { columns: DETAIL_COLS } });
    expect(errors).toEqual([]);
    expect(recipe?.productDetect).toBe('');
    expect(recipe?.detail?.columns).toHaveLength(3);
    expect(datasetKeyColumns(recipe!)).toEqual(['url']);
    expect(validateRecipe({ key: 'links-dir', hosts: ['www.example.com'], listLinks: 'a.d', detail: { columns: [{ name: 'url', spec: { selector: 'h1' } }] } }).errors.join(' ')).toContain(
      '"url" is already a list column',
    );
    expect(validateRecipe({ key: 'no-rows', hosts: ['www.example.com'], productDetect: '.x', vendor: { company: { selector: '.co' } }, detail: { columns: DETAIL_COLS } }).errors.join(' ')).toContain(
      'a detail block needs list',
    );
    const withList = validateRecipe({ key: 'firms', hosts: ['www.example.com'], list: LIST_WITH_PAGE, detail: { linkColumn: 'page', columns: DETAIL_COLS } });
    expect(withList.errors).toEqual([]);
    expect(datasetKeyColumns(withList.recipe!)).toEqual(['name']);
  });

  it('reads a detail page and lists the columns it could not find', () => {
    const d = cleanDetail({ linkColumn: 'page', columns: DETAIL_COLS, challenge: 'verify you are human' }, LIST_WITH_PAGE).detail!;
    const read = applyDetailRecipe(DETAIL_HTML, 'https://www.example.com/firm/1', d);
    expect(read.values).toEqual({ phone: '98100 12345', email: 'a@co.in' });
    expect(read.emptyColumns).toEqual(['gst']);
    expect(read.challenge).toBe(false);
    expect(applyDetailRecipe('<html><body>Please verify you are human</body></html>', 'https://www.example.com/firm/1', d).challenge).toBe(true);
  });

  it('finds each row detail link: relative made absolute, other host dropped, hash removed', () => {
    const rows = applyListRecipe(LINKS_HTML, LINKS_BASE, LIST_WITH_PAGE).rows;
    expect(rows).toHaveLength(4);
    const byColumn = detailLinksFromRows(rows, LIST_WITH_PAGE, { linkColumn: 'page', columns: DETAIL_COLS }, LINKS_BASE);
    expect(byColumn).toEqual([
      { rowIndex: 0, url: 'https://www.example.com/firm/1' },
      { rowIndex: 2, url: 'https://example.com/firm/3?x=1' },
    ]);
    // The same links read by a selector inside each row element.
    const nameOnly: ListRecipe = { ...LIST_WITH_PAGE, columns: [LIST_WITH_PAGE.columns[0]] };
    const nameRows = applyListRecipe(LINKS_HTML, LINKS_BASE, nameOnly).rows;
    expect(detailLinksFromRows(nameRows, nameOnly, { link: { selector: 'a.d', attr: 'href' }, columns: DETAIL_COLS }, LINKS_BASE, LINKS_HTML)).toEqual(byColumn);
    // A column with a relative address as text, and a script link.
    expect(
      detailLinksFromRows([{ u: '/firm/9#a' }, { u: 'javascript:void(0)' }], { rows: 'tr', columns: [{ name: 'u', spec: { selector: 'td' } }] }, { linkColumn: 'u', columns: DETAIL_COLS }, LINKS_BASE),
    ).toEqual([{ rowIndex: 0, url: 'https://www.example.com/firm/9' }]);
  });
});

/* ───────────── Paging: detectPager, list.pager, outline marks ───────────── */

const gridRow = (i: number) =>
  `<tr><td><span id="ctl00_gv_ctl0${i}_lblcontractorname">Firm ${i}</span></td><td><span id="ctl00_gv_ctl0${i}_lblcity">Delhi</span></td></tr>`;
const post = (n: string, label: string) => `<td><a href="javascript:__doPostBack('ctl00$ContentPlaceHolder1$gv','Page$${n}')">${label}</a></td>`;
/** An ASP.NET GridView like the CPWD contractor list: rows, then a pager row of postback links. */
const gridView = (pager: string) => `
<html><body><form>
<table id="gv" class="grid">
  <tr><th>Name</th><th>City</th></tr>
  ${gridRow(1)}${gridRow(2)}${gridRow(3)}
  <tr class="pgr"><td colspan="2"><table><tr>${pager}</tr></table></td></tr>
</table></form></body></html>`;
const CPWD_ROWS = "tr:has(span[id$='lblcontractorname'])";
const CPWD_LIST: ListRecipe = {
  rows: CPWD_ROWS,
  columns: [
    { name: 'contractor', spec: { selector: "span[id$='lblcontractorname']" } },
    { name: 'city', spec: { selector: "span[id$='lblcity']" } },
  ],
};

describe('detectPager', () => {
  it('follows ASP.NET GridView page numbers (postback) without a list.next selector', () => {
    const html = gridView(`<td><span>1</span></td>${post('2', '2')}${post('3', '3')}`);
    expect(detectPager(html, CPWD_ROWS)).toEqual({ kind: 'postback', current: 1, next: 2, last: 3, label: '2' });
    // The saved cpwd-contractors recipe has no list.next: the run must not end after page 1.
    const read = applyListRecipe(html, 'https://cpwd.gov.in/Contractors/activecontractorlist.aspx', CPWD_LIST);
    expect(read.rows).toHaveLength(3);
    expect(read.hasNext).toBe(true);
    expect(pagingLabel(read.pager, CPWD_LIST)).toBe('page numbers (auto)');
  });

  it('moves on from the middle of a block, and to the next block through "..."', () => {
    const mid = gridView(`${post('1', '1')}<td><span>2</span></td>${post('3', '3')}${post('11', '...')}`);
    expect(detectPager(mid, CPWD_ROWS)).toMatchObject({ kind: 'postback', current: 2, next: 3, last: null });
    const edge = gridView(`${post('1', '...')}${post('9', '9')}<td><span>10</span></td>${post('11', '...')}`);
    expect(detectPager(edge, CPWD_ROWS)).toMatchObject({ kind: 'postback', current: 10, next: 11, last: null, label: '...' });
  });

  it('says last_page when the page shown is the last number', () => {
    const html = gridView(`${post('1', '1')}${post('2', '2')}<td><span>3</span></td>`);
    expect(detectPager(html, CPWD_ROWS)).toEqual({ kind: 'last_page', current: 3, last: 3 });
    expect(applyListRecipe(html, 'https://cpwd.gov.in/x.aspx', CPWD_LIST).hasNext).toBe(false);
  });

  it('prefers the recipe selector, then an explicit Next control', () => {
    const html = `<html><body><ul id="rows"><li class="r">A</li><li class="r">B</li></ul>
      <a class="nx" rel="next" href="/list?page=2">More</a><a id="go" href="/list?page=2">Next</a></body></html>`;
    expect(detectPager(html, 'li.r', 'a#go')).toMatchObject({ kind: 'recipe', label: 'Next' });
    expect(detectPager(html, 'li.r')).toMatchObject({ kind: 'next', nextSelector: 'a[rel~="next"]' });
    const symbol = `<html><body><div class="r">A</div><button id="n" type="button">»</button></body></html>`;
    expect(detectPager(symbol, 'div.r')).toMatchObject({ kind: 'next', label: '»', nextSelector: '#n' });
    const input = `<html><body><div class="r">A</div><input type="submit" value="Next Page" class="btn next-btn"></body></html>`;
    expect(detectPager(input, 'div.r')).toMatchObject({ kind: 'next', nextSelector: 'input.btn.next-btn' });
  });

  it('never takes a row link, a slider arrow or a calendar arrow for the pager', () => {
    const grid = `<table id="g"><tr class="r"><td>A</td><td><a href="/a">»</a></td></tr><tr class="r"><td>B</td><td><a href="/b" title="Move to next stage">Go</a></td></tr>
      <tr><td colspan="2"><table><tr><td><span>1</span></td><td><a href="javascript:__doPostBack('g','Page$2')">2</a></td></tr></table></td></tr></table>`;
    // A carousel before the grid, with the text "Next" and a title that holds the word.
    const carousel = `<div id="c" class="carousel"><a class="carousel-control-next" href="#c" data-slide="next"><span class="sr-only">Next</span></a></div><button title="Next month" class="cal">›</button>`;
    expect(detectPager(`<html><body>${carousel}${grid}</body></html>`, 'tr.r')).toMatchObject({ kind: 'postback', current: 1, next: 2 });
    // A Next control that is not part of the pager (a news ticker) loses to the page numbers of the grid.
    const ticker = `<div class="news"><a id="tick" href="#">Next</a></div>`;
    expect(detectPager(`<html><body>${ticker}${grid}</body></html>`, 'tr.r')).toMatchObject({ kind: 'postback', next: 2 });
    // Without page numbers nothing is left: no pager, and no selector for list.next.
    const rowsOnly = `<table><tr class="r"><td>A</td><td><a href="/a">»</a></td></tr><tr class="r"><td>B</td><td><a href="/b">»</a></td></tr></table>`;
    expect(detectPager(`<html><body>${carousel}${rowsOnly}</body></html>`, 'tr.r')).toEqual({ kind: 'none' });
  });

  it('skips a disabled Next and reports the last page', () => {
    for (const next of [
      '<a class="next disabled" href="#">Next</a>',
      '<button disabled>Next</button>',
      '<a aria-disabled="true" href="#">Next</a>',
      '<a>Next</a>',
      '<li class="disabled"><a href="#">Next</a></li>',
    ]) {
      expect(detectPager(`<html><body><div class="r">A</div><ul class="pg">${next}</ul></body></html>`, 'div.r')).toEqual({ kind: 'last_page' });
    }
  });

  it('reads a numbered pager (bootstrap pagination) and its current page', () => {
    const html = `<html><body><table><tr class="r"><td>1</td><td>A</td></tr><tr class="r"><td>2</td><td>B</td></tr></table>
      <ul class="pagination"><li><a href="?p=1">1</a></li><li class="active"><a href="?p=2">2</a></li><li><a href="?p=3">3</a></li><li><a href="?p=4">4</a></li></ul></body></html>`;
    expect(detectPager(html, 'tr.r')).toEqual({ kind: 'numbered', current: 2, next: 3, last: 4, label: '3' });
  });

  it('finds nothing on a single page, and does not take a column of numbers for a pager', () => {
    const html = `<html><body><table><tr class="r"><td>1</td><td>A</td></tr><tr class="r"><td>2</td><td>B</td></tr><tr><td colspan="2">Total 2</td></tr></table></body></html>`;
    expect(detectPager(html, 'tr.r')).toEqual({ kind: 'none' });
    expect(pagingLabel({ kind: 'none' })).toBe('none found (one page only)');
  });

  it('reads only real paging addresses as postback targets', () => {
    expect(postbackTarget("javascript:__doPostBack('ctl00$gv','Page$12')")).toBe('Page$12');
    expect(postbackTarget("javascript:__doPostBack('ctl00$gv','Page$Next');")).toBe('Page$Next');
    expect(postbackTarget("javascript:__doPostBack('ctl00$gv','Delete$3')")).toBeNull();
    expect(postbackTarget("javascript:alert(1);__doPostBack('a','Page$2')")).toBeNull();
    expect(postbackTarget('/list?page=2')).toBeNull();
  });
});

describe('list.pager and the pager hint', () => {
  const base = { key: 'one-page', label: 'One page', hosts: ['www.example.com'], vendor: {}, list: { rows: 'tr.r', columns: [{ name: 'company', selector: 'td' }] } };

  it('accepts pager auto / none and refuses anything else', () => {
    expect(validateRecipe({ ...base, list: { ...base.list, pager: 'none' } }).recipe?.list?.pager).toBe('none');
    expect(validateRecipe({ ...base, list: { ...base.list, pager: 'auto' } }).recipe?.list?.pager).toBe('auto');
    expect(validateRecipe(base).recipe?.list?.pager).toBeUndefined();
    expect(validateRecipe({ ...base, list: { ...base.list, pager: 'always' } }).errors.join(' ')).toContain('list.pager');
  });

  it('pager none keeps a list to one page even when page numbers are there', () => {
    const html = gridView(`<td><span>1</span></td>${post('2', '2')}`);
    const read = applyListRecipe(html, 'https://cpwd.gov.in/x.aspx', { ...CPWD_LIST, pager: 'none' });
    expect(read.hasNext).toBe(false);
    expect(pagingLabel(read.pager, { pager: 'none' })).toBe('off (one page only)');
  });

  it('cleans the hint the extension sends', () => {
    expect(cleanPagerHint({ kind: 'next', nextSelector: 'a.next' })).toEqual({ kind: 'next', nextSelector: 'a.next' });
    expect(cleanPagerHint({ kind: 'postback', nextSelector: 'a[[' })).toEqual({ kind: 'postback' });
    expect(cleanPagerHint({ kind: 'click-everything' })).toBeNull();
    expect(cleanPagerHint('next')).toBeNull();
  });
});

describe('pageOutline pager facts', () => {
  it('keeps page-number links with [postback=…] and marks the page shown with [current]', () => {
    const out = pageOutline(gridView(`<td><span>1</span></td>${post('2', '2')}${post('11', '...')}`));
    expect(out).toContain('span: 1 [current]');
    expect(out).toContain('a: 2 [postback=Page$2]');
    expect(out).toContain('a: ... [postback=Page$11]');
    expect(out).not.toContain('javascript:');
    // Rows are unchanged, and a one-character cell that is not a pager item is still left out.
    expect(out).toContain('span#ctl00_gv_ctl01_lblcontractorname: Firm 1');
    expect(pageOutline('<html><body><p>Hello there</p><td>7</td><a href="/x">›</a></body></html>')).toBe('p: Hello there\na: ›');
  });
});
