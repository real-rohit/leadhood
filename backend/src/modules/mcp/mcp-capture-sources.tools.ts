/**
 * Capture recipes: other directory sites the Leadhood Capture extension reads without code, a test for
 * a recipe, the AI reader for pages a recipe cannot read, AI repair proposals when a site changes, AI
 * recipes written from sample pages, and data sets (rows read from list pages, with their detail pages).
 * Dispatched by McpCaptureSourcesExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const OPEN = { openWorldHint: true, readOnlyHint: true, destructiveHint: false };
// Reads the web and spends AI budget (write scope): never read-only, or dashboards would hand
// managers leads.write through it (dashboardScopesForRole takes every read-only tool's scope).
const OPEN_WRITE = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };

const RECIPE = {
  type: 'object',
  description:
    'A recipe: { key, label, hosts: ["www.example.com"], productDetect: "css selector that exists only on a product page", listLinks: "css selector of product links on a list page", challenge: "regex of an anti-bot page", vendor: { company: {selector, attr?, regex?, strip?}, contactName, title, phone, country, city, address, website, established, mainProducts, profileUrl }, offering: { name, price, minOrder, grade, sizes }, list: { rows: "css selector of each row", columns: [{ name: "company", spec: {selector (inside the row), attr?, regex?, strip?} }], next?: "css selector of the next-page link or button", pager?: "auto" (default) or "none", keyColumns: ["company", "address"] } }. Paging: without list.next Leadhood finds the pager itself (a Next link, or page numbers such as an ASP.NET GridView pager with __doPostBack links), so leave next out for page numbers; pager "none" keeps a list to one page on purpose. A product recipe needs productDetect and vendor.company. A list-only recipe (a table such as a contractor list) needs only list: the extension reads every row into a data set and clicks next page by page. detail: { linkColumn: "a list column holding the detail page address" or link: {selector inside the row, attr (default href)}, columns: [{ name, spec: {selector on the detail page, attr?, regex?, strip?} }], challenge?: "regex of an anti-bot detail page", maxPerRun?: 1 to 500 (default 100) } makes the extension open the detail page of each row and add those columns to the row; detail column names must differ from the list columns, and list + detail columns are at most 30. A recipe with listLinks, detail and no list saves each product link as a row {url, ...detail columns}. attr is text (default) or an attribute such as href.',
  additionalProperties: true,
};

export const MCP_CAPTURE_SOURCES_TOOLS: McpToolDef[] = [
  {
    name: 'list_capture_sources',
    scope: 'leads.read',
    description:
      'Directory sites the Leadhood Capture extension reads by recipe (besides its built-in StoneContact and IndiaMART readers). Managers see every recipe with its health light; other members get the active recipes the extension runs.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'save_capture_source',
    scope: 'leads.write',
    description:
      'Add or change a capture recipe for a directory site (owner, admin or manager). The recipe is checked and errors come back in plain words. Saving a changed recipe makes the extension reload it. People must also allow the site once in the extension before it reads there. Test it first with test_capture_recipe.',
    inputSchema: obj(
      { recipe: RECIPE, status: S('active (default) or off') },
      ['recipe'],
    ),
    annotations: WRITE,
  },
  {
    name: 'delete_capture_source',
    scope: 'leads.write',
    description: 'Delete a capture recipe by key (owner, admin or manager). Captured suppliers and leads stay.',
    inputSchema: obj({ key: S('Recipe key') }, ['key']),
    annotations: { openWorldHint: false, readOnlyHint: false, destructiveHint: true },
  },
  {
    name: 'test_capture_recipe',
    scope: 'leads.read',
    description:
      'Run a recipe (a saved one by key, or one you give) on a public page and show what it reads: the supplier fields, the product, what is missing, and whether it looks like a product page. For a recipe with list: the rows found, the first 5 rows, columns that found nothing, hasNext (a next page can be opened), paging (how, in words: "page numbers (auto)", "next button (auto)", "next button (from the recipe)", "none found (one page only)") and pager {kind, current, next, last}. For a recipe with detail: it also opens up to 2 detail pages (from the links of the rows, or detailUrls) and shows detail: [{url, values, emptyColumns, challenge}]. Leadhood fetches the pages itself, so it works for public pages only. Nothing is saved.',
    inputSchema: obj(
      {
        key: S('Saved recipe key'),
        recipe: RECIPE,
        url: S('A public product or list page'),
        detailUrls: { type: 'array', items: { type: 'string' }, description: 'Up to 2 detail pages to test the detail block on (default: the links of the first rows)' },
      },
      ['url'],
    ),
    annotations: OPEN,
  },
  {
    name: 'extract_capture_page',
    scope: 'leads.write',
    description:
      'The AI reader for a page the recipe or reader could not read: pass the page address and its visible text, get back the supplier details found in it (only values that are in the text). Limited to 100 pages a day. Nothing is saved; the extension saves it like any capture.',
    inputSchema: obj({ url: S('Page address'), text: S('Visible text of the page'), site: S('Site key, e.g. tradeindia') }, ['url', 'text']),
    annotations: WRITE,
  },
  {
    name: 'propose_capture_repair',
    scope: 'leads.read',
    description:
      'A site changed and a recipe stopped reading some fields: give the recipe key and a live product page. The AI proposes new selectors from the page, Leadhood tests them on that page and returns the fixed recipe with what it fixed and what still fails. Nothing is saved: show the user, then save with save_capture_source.',
    inputSchema: obj({ key: S('Recipe key'), url: S('A live product page of the site') }, ['key', 'url']),
    annotations: OPEN,
  },
  {
    name: 'propose_capture_recipe',
    scope: 'leads.write',
    description:
      'Write a capture recipe with AI from 1 or 2 sample pages (owner, admin or manager). want: product (product pages of a supplier), list (a list page read row by row into a data set) or detail (the detail pages the rows of a saved list recipe open; listRecipeKey is required). Give public pages as url / sampleUrls (Leadhood fetches them), or pages: [{url, outline}] for pages behind a login (the extension sends a text outline). fields says what to read. Leadhood checks the recipe, tests it on the fetched pages, and asks the AI once more for fields that failed. For want=list Leadhood also checks the paging: page numbers and Next links are followed automatically, list.next is filled in only when a stable Next control was found, and the answer carries paging (in words) and pager {kind}. Returns {recipe, errors, test (same shape as test_capture_recipe), paging?, pager?, emptyColumns, stillFailing, repaired, repairNote?, outlineChars}; when the repair round fails, the first proposal comes back. Nothing is saved: show the test rows and empty columns, then save with save_capture_source only after the user says yes. Counts against the 100 AI reads a day, and AI recipes alone are limited to 20 a day.',
    inputSchema: obj(
      {
        want: S('product, list or detail'),
        url: S('A public sample page'),
        sampleUrls: { type: 'array', items: { type: 'string' }, description: '1 or 2 public sample pages (2 pages at most in all)' },
        pages: {
          type: 'array',
          items: obj({ url: S('Page address'), outline: S('Text outline of the page: one line per element, tag#id.classes: text. A page-number link of an ASP.NET pager ends with [postback=Page$2]; the page number being shown ends with [current]') }, ['url', 'outline']),
          description: 'Pages behind a login, as outlines (sent by the extension)',
        },
        fields: { type: 'array', items: { type: 'string' }, description: 'What to read, e.g. company, phone, address' },
        listRecipeKey: S('Required for want=detail: the saved list or listLinks recipe whose rows open these detail pages'),
        pagerHint: {
          type: 'object',
          description:
            'want=list with outline pages: the pager the extension found in the tab. Pages Leadhood fetches are checked by Leadhood instead.',
          properties: {
            kind: { type: 'string', enum: ['next', 'numbered', 'postback', 'none'] },
            nextSelector: S('kind next: a css selector of the Next control'),
          },
          required: ['kind'],
        },
      },
      ['want'],
    ),
    annotations: OPEN_WRITE,
  },
  {
    name: 'list_capture_datasets',
    scope: 'leads.read',
    description:
      'Data sets: rows the Leadhood Capture extension read from list pages by list recipe (for example a contractor table). Shows each data set with its columns, row count, rows already imported as leads and the last page read, plus phoneStats {rows, withPhone, withoutPhone, lookedUp, notFound, imported} and suggest {nameColumn, cityColumn, phoneColumn} (the columns that look like the name, city and phone; null when none fits) for start_phone_lookup and import_capture_dataset.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'get_capture_dataset',
    scope: 'leads.read',
    description:
      'Rows of one data set (oldest first), 50 at a time (limit up to 200), with an optional search over every column. _leadId is set on rows already imported as leads; _detailAt and _detailError show when the detail page of the row was read or why it failed; waitingForDetail counts rows whose detail page is not read yet. phoneStats {rows, withPhone, withoutPhone, lookedUp, notFound, imported} counts the whole data set (withoutPhone rows can go to start_phone_lookup) and suggest {nameColumn, cityColumn, phoneColumn} names the columns that look like the name, city and phone.',
    inputSchema: obj(
      { key: S('Data set key'), search: S('Text to find in any column'), offset: { type: 'number', description: 'Rows to skip' }, limit: { type: 'number', description: '1 to 200, default 50' } },
      ['key'],
    ),
    annotations: READ,
  },
  {
    name: 'save_capture_rows',
    scope: 'leads.write',
    description:
      'Save rows read from a list page into a data set (made on first save). Used by the extension page by page; an AI can also save rows it read. The same row (same keyColumns, or the same values when none are given) is never saved twice; sameInPage counts rows of this call that matched another row of the same call. Up to 500 rows a call. detailUrls (one per row, same order, null for none) stores the detail page of each row; the answer lists needDetail: [{rowKey, url}] (up to 100 rows of this data set whose detail page is not read yet, oldest first) for save_capture_detail. Nothing is sent to anyone and no lead is made.',
    inputSchema: obj(
      {
        key: S('Data set key: the recipe key, 2 to 40 letters, numbers or dashes'),
        label: S('Name shown for the data set, e.g. CPWD contractors'),
        site: S('Website the rows came from'),
        url: S('Page the rows came from'),
        keyColumns: { type: 'array', items: { type: 'string' }, description: 'Columns that make a row unique' },
        rows: { type: 'array', items: { type: 'object', additionalProperties: { type: 'string' } }, description: 'Rows as { column: value } (column names: letters, numbers and _)' },
        detailUrls: { type: 'array', items: { type: ['string', 'null'] }, description: 'The detail page of each row, in the same order as rows (null for a row without one)' },
      },
      ['key', 'rows'],
    ),
    annotations: WRITE,
  },
  {
    name: 'save_capture_detail',
    scope: 'leads.write',
    description:
      'Save what was read on the detail pages of rows (the rowKey and url come from needDetail of save_capture_rows). values are merged into the row (a value read on the detail page replaces the old one; empty values are ignored; each value up to 1000 characters); error (up to 120 characters) records why a page could not be read. Either way the row is marked done and not opened again. Up to 50 items a call. Returns {merged, failed, notFound, stillNeeded}. Nothing is sent to anyone and no lead is made.',
    inputSchema: obj(
      {
        key: S('Data set key'),
        items: {
          type: 'array',
          items: obj(
            {
              rowKey: S('Row key from needDetail'),
              url: S('The detail page that was read'),
              values: { type: 'object', additionalProperties: { type: 'string' }, description: 'Detail columns as { column: value }' },
              error: S('Why the page could not be read (instead of values)'),
            },
            ['rowKey', 'url'],
          ),
        },
      },
      ['key', 'items'],
    ),
    annotations: WRITE,
  },
  {
    name: 'import_capture_dataset',
    scope: 'leads.write',
    description:
      'Turn the rows of a data set that have a phone into leads (owner, admin or manager), through the normal lead import: duplicates by phone are skipped, tags "Source: <data set name>" plus any you give. mapping says which column fills which lead field: { name, phone (required), email, company, city, state, product, businessType }. extraColumns are saved on the lead as extra fields. Rows without a phone and rows already imported stay in the data set. Run with dryRun=true first and show the user what would happen.',
    inputSchema: obj(
      {
        key: S('Data set key'),
        mapping: { type: 'object', additionalProperties: { type: 'string' }, description: 'Lead field → column' },
        tags: { type: 'array', items: { type: 'string' } },
        extraColumns: { type: 'array', items: { type: 'string' } },
        dryRun: { type: 'boolean', description: 'Show what would happen, save nothing' },
        limit: { type: 'number', description: 'Rows to import, up to 2000' },
      },
      ['key', 'mapping'],
    ),
    annotations: WRITE,
  },
  {
    name: 'delete_capture_dataset',
    scope: 'leads.write',
    description: 'Delete a data set and all its rows (owner, admin or manager). Leads already made from it stay.',
    inputSchema: obj({ key: S('Data set key') }, ['key']),
    annotations: { openWorldHint: false, readOnlyHint: false, destructiveHint: true },
  },
  // ── Capture schedules (Phase 4): saved recipes replayed daily into data sets ──
  {
    name: 'list_capture_schedules',
    scope: 'leads.read',
    description:
      'Capture schedules: saved recipes Leadhood replays on a timetable into data sets (kind list = list pages, detail = the detail pages a data set still waits for, lookup = phone lookup for rows without one). Each has its timetable (India time), whose browser runs it (via browser) or that Leadhood reads the public page itself (via server), the last result and the next run. Also returns the org settings (scheduleOn, quietHours, pagesPerSitePerDay). Rows never become leads on their own.',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'save_capture_schedule',
    scope: 'leads.write',
    description:
      'Create a capture schedule (no id) or change one (id; only the fields you send change). Owner, admin or manager. kind list needs recipeKey (a capture site with a list block) and urls (1–20 list pages on that site; each read up to maxPages pages through the next-page control) and saves into datasetKey (default: the recipe key); kind detail needs recipeKey (with a detail block) and datasetKey; kind lookup needs datasetKey (phones looked up in the browser). every: daily | weekdays (Monday to Saturday) | hours (with everyHours 1–24); atTime HH:MM India time (default 06:00). A run never starts in the quiet hours. userId = whose Chrome runs it (default: you). via=server (Leadhood reads a public page itself) can only be chosen on the Web capture page. Nothing runs on the timetable until the owner turns scheduleOn on. Show the schedule to the user and save after they say yes.',
    inputSchema: obj(
      {
        id: S('Schedule id to change (leave out to create)'),
        name: S('Name, e.g. "CPWD contractors daily"'),
        kind: { type: 'string', enum: ['list', 'detail', 'lookup'] },
        recipeKey: S('Capture site key (list_capture_sources)'),
        datasetKey: S('Data set key the rows go into / come from'),
        urls: { type: 'array', items: { type: 'string' }, description: 'List pages (kind list), up to 20' },
        maxPages: { type: 'number', description: 'Pages per address, 1–20 (default 5)' },
        every: { type: 'string', enum: ['daily', 'weekdays', 'hours'] },
        atTime: S('HH:MM India time'),
        everyHours: { type: 'number', description: 'With every=hours: 1–24' },
        userId: S('Member whose browser runs it (default: you)'),
        active: { type: 'boolean', description: 'false = paused' },
      },
      [],
    ),
    annotations: WRITE,
  },
  {
    name: 'pause_capture_schedule',
    scope: 'leads.write',
    description: 'Pause a capture schedule (paused=true, the default) or start it again (paused=false). Owner, admin or manager.',
    inputSchema: obj({ id: S('Schedule id'), paused: { type: 'boolean' } }, ['id']),
    annotations: WRITE,
  },
  {
    name: 'delete_capture_schedule',
    scope: 'leads.write',
    description: 'Delete a capture schedule and its run history (owner, admin or manager). The rows it saved stay in their data set. Confirm with the user first.',
    inputSchema: obj({ id: S('Schedule id') }, ['id']),
    annotations: { openWorldHint: false, readOnlyHint: false, destructiveHint: true },
  },
  {
    name: 'run_capture_schedule_now',
    scope: 'leads.write',
    description:
      'Start one run of a capture schedule now (owner, admin or manager), even while scheduleOn is off. A browser run waits for the person\'s Chrome (missed after 6 hours); a server run reads the public pages at once. Returns {runId, status}; follow it with list_capture_schedule_runs.',
    inputSchema: obj({ id: S('Schedule id') }, ['id']),
    annotations: OPEN_WRITE,
  },
  {
    name: 'list_capture_schedule_runs',
    scope: 'leads.read',
    description:
      'Runs of capture schedules, newest first: status (queued, waiting_device = no browser yet, running, done, broken = the reader stopped finding rows or columns, failed, missed = the browser was not online within 6 hours, skipped = the site\'s daily page cap was used up), pages read, rows read, rows added, already saved, detail pages merged, empty columns, and the one repair try of a broken reader.',
    inputSchema: obj({ scheduleId: S('Only this schedule'), days: { type: 'number', description: '1–60 (default 14)' }, limit: { type: 'number', description: '1–100 (default 30)' } }),
    annotations: READ,
  },
  {
    name: 'get_capture_schedule_settings',
    scope: 'leads.read',
    description: 'Capture schedule settings: scheduleOn (the org switch, default off), quietHours {from, to} (India time, default 21:00–08:00), pagesPerSitePerDay (1–500, default 60).',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_capture_schedule_settings',
    scope: 'leads.write',
    description:
      'Change the capture schedule settings (owner or admin; only the fields sent change): scheduleOn true/false, quietHours {from: "HH:MM", to: "HH:MM"}, pagesPerSitePerDay 1–500. Show the change to the user and save after they say yes.',
    inputSchema: obj({
      scheduleOn: { type: 'boolean' },
      quietHours: obj({ from: S('HH:MM'), to: S('HH:MM') }),
      pagesPerSitePerDay: { type: 'number' },
    }),
    annotations: WRITE,
  },
];
