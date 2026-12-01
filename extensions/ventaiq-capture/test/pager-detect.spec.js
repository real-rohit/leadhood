/**
 * @jest-environment node
 *
 * sites/pager-detect.js: the next-page control without a recipe selector. The CPWD list of active
 * contractors (an ASP.NET GridView with postback paging and a recipe that has no list.next) is the
 * case that made list capture stop after page 1; fixtures/cpwd-gridview-page1.html is its real page 1.
 */
const fs = require('fs');
const path = require('path');
const { load } = require('./helpers');
const { dom } = require('./mini-dom');

load('sites/pager-detect.js');
const P = globalThis.VentaiqPager;

// The saved recipe of the CPWD site (rows only, no list.next).
const CPWD_ROWS = "tr:has(span[id$='lblcontractorname'])";

const row = (i) => `<tr><td>${i}</td><td><span id="g_ctl${i}_lblcontractorname">Contractor ${i}</span></td><td><span id="g_ctl${i}_lblcity">Delhi</span></td></tr>`;
const link = (label, arg) => `<td><a href="javascript:__doPostBack('ctl00$Main$grid','Page$${arg}')">${label}</a></td>`;
/** A GridView as ASP.NET renders it: data rows, then a pager row with a nested table of page numbers. */
function gridview(pagerCells) {
  return `<html><body><form><table id="grid" class="grid">
    <tr><th>#</th><th>Contractor</th><th>City</th></tr>
    ${[1, 2, 3].map(row).join('')}
    <tr class="pager"><td colspan="3"><table><tr>${pagerCells}</tr></table></td></tr>
  </table></form></body></html>`;
}
const detect = (html, opts = {}) => P.detect(dom(html), { rowsSelector: CPWD_ROWS, ...opts });

describe('ASP.NET GridView page numbers (postback paging)', () => {
  it('page 1 of 1..10 with "...": presses the link "2"', () => {
    const cells = `<td><span>1</span></td>${[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => link(n, n)).join('')}${link('...', 11)}`;
    const p = detect(gridview(cells));
    expect(p).toMatchObject({ kind: 'postback', label: '2', current: 1, next: 2, last: null });
    expect(p.el.getAttribute('href')).toBe("javascript:__doPostBack('ctl00$Main$grid','Page$2')");
    expect(P.POSTBACK_RE.test(p.el.getAttribute('href'))).toBe(true);
  });

  it('a middle page presses current + 1, never an earlier number', () => {
    const cells = `${link(1, 1)}${link(2, 2)}<td><span>3</span></td>${link(4, 4)}${link(5, 5)}`;
    expect(detect(gridview(cells))).toMatchObject({ kind: 'postback', label: '4', current: 3, next: 4, last: 5 });
  });

  it('the last number of a block goes on through the "..." link (the next block)', () => {
    const cells = `${link('...', 1)}${[11, 12, 13, 14, 15, 16, 17, 18, 19].map((n) => link(n, n)).join('')}<td><span>20</span></td>${link('...', 21)}`;
    const p = detect(gridview(cells));
    expect(p).toMatchObject({ kind: 'postback', label: '...', current: 20, next: null, block: true });
    expect(p.el.getAttribute('href')).toContain("'Page$21'");
  });

  it('the last page: a pager whose current number has nothing after it', () => {
    const cells = `${link('...', 30)}${link(31, 31)}${link(32, 32)}<td><span>33</span></td>`;
    expect(detect(gridview(cells))).toMatchObject({ kind: 'last_page', current: 33 });
  });

  it('the real CPWD page 1 (a "Next" postback link in the pager row)', () => {
    const html = fs.readFileSync(path.join(__dirname, 'fixtures/cpwd-gridview-page1.html'), 'utf8');
    const doc = dom(html);
    expect(doc.querySelectorAll(CPWD_ROWS)).toHaveLength(3);
    const p = P.detect(doc, { rowsSelector: CPWD_ROWS, recipeNext: null });
    expect(p).toMatchObject({ kind: 'next', label: 'Next', postback: true });
    expect(P.POSTBACK_RE.test(p.el.getAttribute('href'))).toBe(true);
    expect(P.allowedHref(p.el.getAttribute('href'), 'https://cpwd.gov.in/Contractors/activecontractorlist.aspx')).toBe(true);
  });

  it('a page without any pager is "none" (the run then says it found no Next button)', () => {
    const html = `<html><body><table>${[1, 2, 3].map(row).join('')}</table></body></html>`;
    expect(detect(html)).toEqual({ kind: 'none' });
  });
});

describe('explicit Next controls', () => {
  const page = (pager) => `<html><body><table>${[1, 2, 3].map(row).join('')}</table>${pager}</body></html>`;

  it('rel=next', () => {
    const p = detect(page('<nav><a href="/list?page=1">1</a><a rel="next" href="/list?page=2">More</a></nav>'));
    expect(p).toMatchObject({ kind: 'next', nextSelector: 'a[rel~="next"]' });
  });

  it.each([['Next'], ['next page'], ['›'], ['»'], ['Next »'], ['अगला'], ['Aage']])('a link that says %s', (label) => {
    expect(detect(page(`<div class="pager"><a href="?p=0">Prev</a> <a href="?p=2">${label}</a></div>`))).toMatchObject({ kind: 'next' });
  });

  it('an input button and an aria-label', () => {
    expect(detect(page('<input type="submit" value="Next">'))).toMatchObject({ kind: 'next', label: 'Next' });
    expect(detect(page('<button aria-label="Next page"><i class="icon"></i></button>'))).toMatchObject({ kind: 'next' });
  });

  it('a disabled Next is the last page', () => {
    expect(detect(page('<a class="next disabled" href="#">Next</a>'))).toEqual({ kind: 'last_page' });
    expect(detect(page('<button disabled>Next</button>'))).toEqual({ kind: 'last_page' });
    expect(detect(page('<ul><li class="disabled"><a href="#">Next</a></li></ul>'))).toEqual({ kind: 'last_page' });
    expect(detect(page('<a>Next</a>'))).toEqual({ kind: 'last_page' });
  });

  it('a carousel arrow labelled "Next slide" is not a pager', () => {
    expect(detect(page('<button aria-label="Next slide">x</button>'))).toEqual({ kind: 'none' });
    expect(detect(page('<button title="Next month" class="cal">›</button>'))).toEqual({ kind: 'none' });
  });

  it('a Bootstrap carousel arrow with the text "Next" loses to the GridView page numbers', () => {
    const carousel = '<div id="c" class="carousel slide"><a class="carousel-control-next" href="#c" role="button" data-slide="next"><span class="sr-only">Next</span></a></div>';
    const cells = `<td><span>1</span></td>${link(2, 2)}${link(3, 3)}`;
    const html = gridview(cells).replace('<form>', `${carousel}<form>`);
    expect(detect(html)).toMatchObject({ kind: 'postback', label: '2', current: 1, next: 2 });
    // A Next that is not part of the pager (a news ticker) loses to the page numbers too.
    expect(detect(gridview(cells).replace('<form>', '<div class="news"><a href="#">Next</a></div><form>'))).toMatchObject({ kind: 'postback', next: 2 });
    // Without page numbers the carousel arrow is still not a pager.
    expect(detect(`<html><body>${carousel}<table>${[1, 2, 3].map(row).join('')}</table></body></html>`)).toEqual({ kind: 'none' });
  });

  it('an arrow link or a "next stage" button inside any data row is not the pager', () => {
    const arrowRow = (i) => `<tr><td><span id="g_ctl${i}_lblcontractorname">C ${i}</span></td><td><a href="/c/${i}">»</a></td><td><button title="Move to next stage">Go</button></td></tr>`;
    const html = `<html><body><table>${[1, 2, 3].map(arrowRow).join('')}</table></body></html>`;
    expect(detect(html)).toEqual({ kind: 'none' });
    // With a real Next after the table, that one is pressed.
    const p = detect(html.replace('</table>', '</table><div class="pager"><a href="?p=2">Next</a></div>'));
    expect(p).toMatchObject({ kind: 'next' });
    expect(p.el.getAttribute('href')).toBe('?p=2');
  });
});

describe('page numbers outside a GridView', () => {
  const rows = `<table>${[1, 2, 3].map(row).join('')}</table>`;

  it('a Bootstrap pagination: the active item is current', () => {
    const html = `<html><body>${rows}<ul class="pagination"><li><a href="?page=1">1</a></li><li class="active"><a href="?page=2">2</a></li><li><a href="?page=3">3</a></li></ul></body></html>`;
    const p = detect(html);
    expect(p).toMatchObject({ kind: 'numbered', label: '3', current: 2, next: 3, last: 3 });
    expect(p.el.getAttribute('href')).toBe('?page=3');
  });

  it('aria-current marks the page; on the last number it is the last page', () => {
    const html = `<html><body>${rows}<nav aria-label="Pagination"><a href="?p=1">1</a><a href="?p=2">2</a><a href="?p=3" aria-current="page">3</a></nav></body></html>`;
    expect(detect(html)).toMatchObject({ kind: 'last_page', current: 3 });
  });
});

describe('the recipe and what may be pressed', () => {
  const page = '<html><body><table><tr><td><span id="x_lblcontractorname">A</span></td></tr></table><a id="lnkNext" href="/p/2">Go on</a></body></html>';

  it("the recipe's own list.next comes first", () => {
    expect(detect(page, { recipeNext: '#lnkNext' })).toMatchObject({ kind: 'recipe', label: 'Go on', nextSelector: '#lnkNext' });
  });

  it('a recipe selector that matches nothing falls back to the page, and says so when nothing is found', () => {
    expect(detect(page, { recipeNext: '#gone' })).toEqual({ kind: 'none', recipeNextMissing: true });
  });

  it("list.pager 'none' is a single page on purpose", () => {
    expect(detect(page, { recipeNext: '#lnkNext', pager: 'none' })).toMatchObject({ kind: 'none', single: true });
  });

  it('only a GridView page link is a javascript: link that may be pressed', () => {
    const url = 'https://cpwd.gov.in/Contractors/activecontractorlist.aspx';
    expect(P.allowedHref("javascript:__doPostBack('ctl00$ContentPlaceHolder1$grid','Page$2')", url)).toBe(true);
    expect(P.allowedHref("javascript:__doPostBack('ctl00$grid','Page$Next');", url)).toBe(true);
    expect(P.allowedHref("javascript:__doPostBack('ctl00$grid','Delete$2')", url)).toBe(false);
    expect(P.allowedHref("javascript:__doPostBack('ctl00$grid','Page$2');alert(1)", url)).toBe(false);
    expect(P.allowedHref('javascript:void(0)', url)).toBe(false);
    expect(P.allowedHref('/Contractors/list.aspx?page=2', url)).toBe(true);
    expect(P.allowedHref('https://evil.example/list?page=2', url)).toBe(false);
    expect(P.allowedHref('', url)).toBe(true);
  });

  it('describe() keeps the facts and drops the element', () => {
    const d = P.describe(detect(gridview(`<td><span>1</span></td>${link(2, 2)}`)));
    expect(d).toEqual({ kind: 'postback', label: '2', current: 1, next: 2, last: 2 });
  });
});
