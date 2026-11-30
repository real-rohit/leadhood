jest.mock('../ai/services/ai-core.service.js', () => ({ AiCoreService: class AiCoreService {} }));
jest.mock('../../core/database/database.service.js', () => ({ DatabaseService: class DatabaseService {} }));
jest.mock('./capture-health.service.js', () => ({ CaptureHealthService: class CaptureHealthService {} }));

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CaptureSourcesService, applyRepairFixes, fieldsFromErrors } from './capture-sources.service.js';
import type { CaptureRecipe } from './capture-recipe.util.js';

const LIST_PAGE = `
<html><body><table id="grid">
  <tr><th>Name</th><th>City</th></tr>
  <tr class="r"><td class="nm">A Co</td><td class="ct">Delhi</td><td><a class="go" href="/firm/1">Open</a></td></tr>
  <tr class="r"><td class="nm">B Co</td><td class="ct">Pune</td><td><a class="go" href="/firm/2">Open</a></td></tr>
</table><a class="next" href="?p=2">Next</a></body></html>`;

const DETAIL_PAGE = `<html><body><h1 class="firm">A Co</h1><span class="ph">Phone: 98100 12345</span></body></html>`;

const GOOD_LIST = {
  key: 'example-list',
  label: 'Example list',
  list: {
    rows: 'tr.r',
    columns: [
      { name: 'company', selector: 'td.nm' },
      { name: 'city', selector: 'td.ct' },
    ],
    keyColumns: ['company'],
    next: 'a.next',
  },
};
const BAD_LIST = {
  ...GOOD_LIST,
  list: { ...GOOD_LIST.list, columns: [{ name: 'company', selector: 'td.gone' }, GOOD_LIST.list.columns[1]] },
};

function setup(answers: unknown[], opts: { used?: number; recipes?: number; page?: string } = {}) {
  const calls: string[] = [];
  const prompts: string[] = [];
  const ai = {
    generateStructured: jest.fn(async (_org: string, op: string, prompt: string) => {
      calls.push(`ai:${op}`);
      prompts.push(prompt);
      return answers.shift();
    }),
  };
  const inserted: Array<Record<string, unknown>> = [];
  const db = {
    select: () => ({
      from: () => ({
        where: async () => {
          calls.push('cap');
          return [{ n: opts.used ?? 0, recipes: opts.recipes ?? 0 }];
        },
      }),
    }),
    insert: () => ({
      values: async (v: Record<string, unknown>) => {
        calls.push('count');
        inserted.push(v);
      },
    }),
  };
  const svc = new CaptureSourcesService({ db } as never, { get: () => ai } as never, {} as never);
  const s = svc as unknown as { fetchPage: unknown; recipeFor: unknown };
  s.fetchPage = jest.fn(async (u: string) => {
    calls.push('fetch');
    return { finalUrl: u, body: opts.page ?? LIST_PAGE, status: 200 };
  });
  return { svc, s, ai, calls, prompts, inserted };
}

describe('propose_capture_recipe', () => {
  it('proposes, validates, tests, and repairs once the fields that failed', async () => {
    const { svc, calls, prompts, inserted } = setup([BAD_LIST, { fixes: [{ field: 'list.company', selector: 'td.nm' }] }]);
    const out = await svc.propose('org', 'user', 'owner', { want: 'list', url: 'https://www.example.com/list', fields: ['company', 'city'] });
    expect(calls).toEqual(['fetch', 'cap', 'count', 'ai:capture_recipe_propose', 'ai:capture_recipe_propose']);
    expect(prompts[0]).toContain('WANT: list');
    expect(prompts[0]).toContain('READ THESE: company, city');
    expect(prompts[0]).toContain('td.nm: A Co');
    expect(prompts[1]).toContain('FIELDS THAT FAILED');
    expect(prompts[1]).toContain('list.company');
    expect(out.repaired).toBe(true);
    expect(out.errors).toEqual([]);
    expect(out.stillFailing).toEqual([]);
    const recipe = out.recipe as unknown as CaptureRecipe;
    expect(recipe.key).toBe('example-list');
    expect(recipe.hosts).toEqual(['www.example.com']);
    expect(recipe.list?.columns[0]).toEqual({ name: 'company', spec: { selector: 'td.nm' } });
    expect((out.test as unknown as { list: { rowsFound: number; hasNext: boolean } }).list).toMatchObject({ rowsFound: 2, hasNext: true });
    expect(out.outlineChars).toBeGreaterThan(0);
    expect(inserted[0]).toMatchObject({ kind: 'ai_recipe', organizationId: 'org', userId: 'user', url: 'https://www.example.com/list' });
  });

  it('asks the AI only once when the first recipe reads fine', async () => {
    const { svc, ai } = setup([GOOD_LIST]);
    const out = await svc.propose('org', 'user', 'manager', { want: 'list', url: 'https://www.example.com/list' });
    expect(ai.generateStructured).toHaveBeenCalledTimes(1);
    expect(out.repaired).toBe(false);
    expect(out.emptyColumns).toEqual([]);
  });

  it('repairs at most once, and says what still fails', async () => {
    const { svc, ai } = setup([BAD_LIST, { fixes: [{ field: 'list.company', selector: 'td.still-gone' }] }]);
    const out = await svc.propose('org', 'user', 'admin', { want: 'list', url: 'https://www.example.com/list' });
    expect(ai.generateStructured).toHaveBeenCalledTimes(2);
    expect(out.stillFailing).toContain('list.rows');
    expect(out.stillFailing).toContain('list.company');
  });

  it('counts against the daily AI cap and stops at 100 without calling the AI', async () => {
    const { svc, ai, inserted } = setup([GOOD_LIST], { used: 100 });
    await expect(svc.propose('org', 'user', 'owner', { want: 'list', url: 'https://www.example.com/list' })).rejects.toBeInstanceOf(BadRequestException);
    expect(ai.generateStructured).not.toHaveBeenCalled();
    expect(inserted).toEqual([]);
  });

  it('stops at 20 AI recipes a day inside the shared cap', async () => {
    const { svc, ai, inserted } = setup([GOOD_LIST], { used: 25, recipes: 20 });
    await expect(svc.propose('org', 'user', 'owner', { want: 'list', url: 'https://www.example.com/list' })).rejects.toThrow('20 a day');
    expect(ai.generateStructured).not.toHaveBeenCalled();
    expect(inserted).toEqual([]);
  });

  it('keeps the first proposal when the repair round fails', async () => {
    const { svc, ai } = setup([BAD_LIST]);
    ai.generateStructured.mockImplementationOnce(async () => BAD_LIST).mockImplementationOnce(async () => {
      throw new Error('provider down');
    });
    const out = await svc.propose('org', 'user', 'owner', { want: 'list', url: 'https://www.example.com/list' });
    expect(ai.generateStructured).toHaveBeenCalledTimes(2);
    expect(out.repaired).toBe(false);
    expect((out.recipe as unknown as CaptureRecipe).key).toBe('example-list');
    expect(out.stillFailing).toContain('list.company');
    expect(out.repairNote).toBeTruthy();
  });

  it('is for an owner, admin or manager, and checks its input', async () => {
    const { svc, ai } = setup([GOOD_LIST]);
    await expect(svc.propose('org', 'user', 'agent', { want: 'list', url: 'https://www.example.com/list' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.propose('org', 'user', 'owner', { want: 'table', url: 'https://www.example.com/list' })).rejects.toThrow('want');
    await expect(svc.propose('org', 'user', 'owner', { want: 'list' })).rejects.toThrow('Give url');
    await expect(
      svc.propose('org', 'user', 'owner', { want: 'list', url: 'https://www.example.com/a', sampleUrls: ['https://www.example.com/b', 'https://www.example.com/c'] }),
    ).rejects.toThrow('at most 2');
    await expect(svc.propose('org', 'user', 'owner', { want: 'detail', url: 'https://www.example.com/firm/1' })).rejects.toThrow('listRecipeKey');
    expect(ai.generateStructured).not.toHaveBeenCalled();
  });

  it('takes outlines sent by the extension and does not test them on the server', async () => {
    const { svc, calls } = setup([GOOD_LIST]);
    const outline = 'tr.r: \ntd.nm: A Co\ntd.ct: Delhi\ntd.nm: B Co\ntd.ct: Pune\na.next: Next';
    const out = await svc.propose('org', 'user', 'owner', { want: 'list', pages: [{ url: 'https://portal.example.com/list', outline }] });
    expect(calls).toEqual(['cap', 'count', 'ai:capture_recipe_propose']);
    expect((out.recipe as unknown as CaptureRecipe).hosts).toEqual(['portal.example.com']);
    expect(out.test).toMatchObject({ note: expect.stringContaining('not tested') });
  });

  it('adds a detail block to a saved list recipe and tests it on the detail pages', async () => {
    const base: CaptureRecipe = {
      key: 'firms',
      label: 'Firms',
      hosts: ['www.example.com'],
      productDetect: '',
      vendor: {},
      list: {
        rows: 'tr.r',
        columns: [
          { name: 'company', spec: { selector: 'td.nm' } },
          { name: 'page', spec: { selector: 'a.go', attr: 'href' } },
        ],
        keyColumns: ['company'],
      },
    };
    const { svc, s, prompts } = setup([{ key: 'x', label: 'x', detail: { columns: [{ name: 'phone', selector: '.ph', strip: 'Phone:' }] } }], {
      page: DETAIL_PAGE,
    });
    s.recipeFor = jest.fn(async () => base);
    const out = await svc.propose('org', 'user', 'owner', { want: 'detail', url: 'https://www.example.com/firm/1', listRecipeKey: 'firms' });
    expect(prompts[0]).toContain('LIST RECIPE COLUMNS');
    const recipe = out.recipe as unknown as CaptureRecipe;
    expect(recipe.key).toBe('firms');
    expect(recipe.detail).toMatchObject({ linkColumn: 'page', columns: [{ name: 'phone', spec: { selector: '.ph', strip: 'Phone:' } }] });
    expect(out.test).toMatchObject({ detail: [{ url: 'https://www.example.com/firm/1', values: { phone: '98100 12345' }, emptyColumns: [] }] });
    expect(out.repaired).toBe(false);
  });
});

describe('repair helpers', () => {
  it('maps validation errors to the fields a repair may fix', () => {
    expect(
      fieldsFromErrors([
        'list.columns.company: the selector is empty, too long or not valid',
        'vendor.company: the supplier name is required',
        'productDetect: a selector that exists only on a product page is needed',
        'detail.linkColumn: "zz" is not one of the list columns',
        'key: use 2 to 40 letters, numbers or dashes',
      ]),
    ).toEqual(['list.company', 'vendor.company', 'productDetect']);
  });

  it('puts fixes only into the fields that failed', () => {
    const fixed = applyRepairFixes(
      { list: { rows: 'tr', columns: [{ name: 'company', spec: { selector: 'td.x' } }] } },
      [
        { field: 'list.company', selector: 'td.nm' },
        { field: 'list.rows', selector: 'tr.r' },
        { field: 'vendor.phone', selector: '.ph' },
      ],
      ['list.company', 'list.rows'],
    );
    expect(fixed).toEqual({ list: { rows: 'tr.r', columns: [{ name: 'company', spec: { selector: 'td.nm' } }] } });
  });
});

describe('propose_capture_recipe: paging', () => {
  const NO_NEXT = { ...GOOD_LIST, list: { rows: GOOD_LIST.list.rows, columns: GOOD_LIST.list.columns, keyColumns: ['company'] } };
  const GRID_PAGE = `
<html><body><table id="grid">
  <tr><th>Name</th><th>City</th></tr>
  <tr class="r"><td class="nm">A Co</td><td class="ct">Delhi</td></tr>
  <tr class="r"><td class="nm">B Co</td><td class="ct">Pune</td></tr>
  <tr class="pgr"><td colspan="2"><table><tr><td><span>1</span></td><td><a href="javascript:__doPostBack('ctl00$gv','Page$2')">2</a></td></tr></table></td></tr>
</table></body></html>`;

  it('page numbers (ASP.NET GridView): list.next stays out and the test says paging is automatic', async () => {
    const { svc, prompts } = setup([NO_NEXT], { page: GRID_PAGE });
    const out = (await svc.propose('org', 'user', 'owner', { want: 'list', url: 'https://www.example.com/list' })) as unknown as {
      recipe: CaptureRecipe;
      paging: string;
      pager: { kind: string; current: number; next: number };
      test: { list: { hasNext: boolean; paging: string; rowsFound: number } };
    };
    expect(out.recipe.list?.next).toBeUndefined();
    expect(out.paging).toBe('page numbers (auto)');
    expect(out.pager).toMatchObject({ kind: 'postback', current: 1, next: 2 });
    expect(out.test.list).toMatchObject({ rowsFound: 2, hasNext: true, paging: 'page numbers (auto)' });
    // The AI sees the pager in the outline instead of a bare "2".
    expect(prompts[0]).toContain('a: 2 [postback=Page$2]');
    expect(prompts[0]).toContain('span: 1 [current]');
  });

  it('a Next link the AI left out is filled in from the fetched page', async () => {
    const { svc } = setup([NO_NEXT]);
    const out = (await svc.propose('org', 'user', 'owner', { want: 'list', url: 'https://www.example.com/list' })) as unknown as {
      recipe: CaptureRecipe;
      paging: string;
      errors: string[];
    };
    expect(out.recipe.list?.next).toBe('a.next');
    expect(out.paging).toBe('next button (from the recipe)');
    expect(out.errors).toEqual([]);
  });

  it('outline-only pages use the pager hint from the extension', async () => {
    const outline = 'table#grid: \ntr.r: \ntd.nm: A Co\ntd.ct: Delhi\ntd.nm: B Co\ntd.ct: Pune\na#more: More results';
    const page = { url: 'https://www.example.com/private', outline };
    const withNext = setup([NO_NEXT]);
    const a = (await withNext.svc.propose('org', 'user', 'owner', { want: 'list', pages: [page], pagerHint: { kind: 'next', nextSelector: 'a#more' } })) as unknown as {
      recipe: CaptureRecipe;
      paging: string;
    };
    expect(a.recipe.list?.next).toBe('a#more');
    expect(a.paging).toBe('next button (from the recipe)');

    const numbered = setup([NO_NEXT]);
    const b = (await numbered.svc.propose('org', 'user', 'owner', { want: 'list', pages: [page], pagerHint: { kind: 'postback', nextSelector: 'a.p2' } })) as unknown as {
      recipe: CaptureRecipe;
      paging: string;
    };
    expect(b.recipe.list?.next).toBeUndefined();
    expect(b.paging).toBe('page numbers (auto)');

    const bad = setup([NO_NEXT]);
    const c = (await bad.svc.propose('org', 'user', 'owner', { want: 'list', pages: [page], pagerHint: { kind: 'next', nextSelector: 'a[[' } })) as unknown as {
      recipe: CaptureRecipe;
      paging: string;
    };
    expect(c.recipe.list?.next).toBeUndefined();
    expect(c.paging).toBe('next button (auto)');
  });

  it('never replaces a list.next the AI gave', async () => {
    const { svc } = setup([{ ...GOOD_LIST, list: { ...GOOD_LIST.list, next: 'a.next' } }]);
    const out = (await svc.propose('org', 'user', 'owner', { want: 'list', url: 'https://www.example.com/list' })) as unknown as { recipe: CaptureRecipe; paging: string };
    expect(out.recipe.list?.next).toBe('a.next');
    expect(out.paging).toBe('next button (from the recipe)');
  });
});
