/**
 * Digital pitch tools — one shareable sales page per client: its own HTML page (preferred) or blocks.
 * Dispatched by McpPitchExecutor (mcp-pitch.executor.ts). Hidden for organizations without the Digital pitches module.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });
const A = (items: Record<string, unknown>, description: string) => ({ type: 'array', items, description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const DESTRUCTIVE = { openWorldHint: false, readOnlyHint: false, destructiveHint: true };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const BLOCK = {
  type: 'object',
  description: 'A block: { id, type, ...fields }. Types and fields: get_pitch_guide.',
  additionalProperties: true,
};

const HTML_EDIT = {
  type: 'object',
  properties: {
    find: S('Exact text in the current HTML (must appear exactly once)'),
    replace: S('New text'),
  },
  required: ['find', 'replace'],
};

const PITCH_FIELDS = {
  title: S('Page title, e.g. "Leadhood for GD Buildtech" (default: the client name)'),
  businessType: S('Kind of business, e.g. "Structure contractor", "Marble trader", "Hospital"'),
  accent: S('Accent color #rrggbb (optional)'),
  leadId: S('Link the pitch to a lead of this workspace (optional)'),
};

export const MCP_PITCH_TOOLS: McpToolDef[] = [
  tool(
    'get_pitch_guide',
    'pitches.read',
    'READ FIRST before writing a pitch by hand (when you have the client\'s website link, create_pitch_from_website does it all). How to write the pitch as one HTML page (preferred: full design freedom, interactive, section reading analytics), the suggested outline, writing rules, and the block types for simple block pitches.',
    obj({}),
    READ,
  ),
  tool(
    'list_pitches',
    'pitches.read',
    'Digital pitches: client, business type, status (draft / live / archived), hasHtml (own HTML page) or number of blocks, opens of the public link and when it was last opened, public link. Newest first; pass nextCursor back as cursor for more.',
    obj({
      search: S('Part of the title, client name or business type'),
      status: { type: 'string', enum: ['draft', 'live', 'archived'], description: 'Only this status' },
      cursor: S('nextCursor from the previous page'),
    }),
    READ,
  ),
  tool(
    'get_pitch',
    'pitches.read',
    'One pitch with its HTML page (or blocks), status, theme, opens and public link. For how visitors read it use get_pitch_analytics.',
    obj({ pitchId: S('Id from list_pitches') }, ['pitchId']),
    READ,
  ),
  tool(
    'create_pitch',
    'pitches.write',
    'Make a new pitch page for one client (starts as a draft; the link opens only when status is "live"). Read get_pitch_guide first. Send `html` (one whole self-contained HTML page, preferred) or `blocks`.',
    obj(
      {
        clientName: S('Client company name, e.g. "G.D. Buildtech Pvt. Ltd."'),
        ...PITCH_FIELDS,
        html: S('The whole page as one self-contained HTML document (rules: get_pitch_guide). Shown instead of blocks.'),
        blocks: A(BLOCK, 'Blocks in page order (only when not sending html)'),
        status: { type: 'string', enum: ['draft', 'live'], description: 'Default draft' },
      },
      ['clientName'],
    ),
    WRITE,
  ),
  tool(
    'create_pitch_from_website',
    'pitches.write',
    'Make a draft pitch straight from the client\'s website link: Leadhood reads the home page and its about / services / contact pages, and the AI writes the whole HTML pitch page from what the site says (no invented facts). Use this instead of writing the page by hand. Costs AI credits. Starts as a draft: share the url, change details with update_pitch (htmlEdits), set status "live" only when the user says so.',
    obj(
      {
        url: S('The client\'s website, e.g. "gdbuildtech.com"'),
        clientName: S('Client company name (default: read from the site)'),
        offer: S('What to pitch (default: your own product or service)'),
        contact: S('Your contact lines for the page buttons, e.g. "WhatsApp +91 98xxxxxx, phone +91 98xxxxxx"'),
        leadId: S('Link the pitch to a lead of this workspace (optional)'),
      },
      ['url'],
    ),
    WRITE,
  ),
  tool(
    'update_pitch',
    'pitches.write',
    'Change a pitch. HTML pitch: send `html` to replace the whole page, or `htmlEdits` for small find/replace changes (e.g. a phone number) without resending the page; html=null goes back to blocks. Blocks merge by id: a block with an existing id has only the given fields changed (null removes a field); a block with a new id is added at the end. removeBlockIds drops blocks, blockOrder moves the listed ids to the front in that order, replaceBlocks=true replaces all blocks with `blocks`. status "live" opens the public link, "draft" / "archived" close it.',
    obj(
      {
        pitchId: S('Id from list_pitches'),
        clientName: S('Client company name'),
        ...PITCH_FIELDS,
        status: { type: 'string', enum: ['draft', 'live', 'archived'], description: 'live = link works' },
        html: S('New whole HTML page; null removes it (back to blocks)'),
        htmlEdits: A(HTML_EDIT, 'Small changes to the current HTML, applied in order'),
        blocks: A(BLOCK, 'Blocks to change or add'),
        removeBlockIds: A({ type: 'string' }, 'Ids of blocks to remove'),
        blockOrder: A({ type: 'string' }, 'Block ids in the new order (others keep their order after them)'),
        replaceBlocks: B('true = `blocks` replaces every block'),
      },
      ['pitchId'],
    ),
    WRITE,
  ),
  tool(
    'get_pitch_analytics',
    'pitches.read',
    'How visitors read a pitch: visits, unique visitors, reading time, scroll depth, time and reach per section (which parts the client read most), what they clicked, and the latest visits one by one. Team members signed in to Leadhood are not counted.',
    obj(
      {
        pitchId: S('Id from list_pitches'),
        days: { type: 'number', description: 'Only visits from the last N days (default: all)' },
      },
      ['pitchId'],
    ),
    READ,
  ),
  tool(
    'duplicate_pitch',
    'pitches.write',
    'Copy a pitch as a new draft with its own link and no opens, e.g. to start the next client of the same business type. Give the new client name; then change the client facts with update_pitch.',
    obj({ pitchId: S('Pitch to copy'), clientName: S('New client name (optional)') }, ['pitchId']),
    WRITE,
  ),
  tool(
    'delete_pitch',
    'pitches.delete',
    'Delete a pitch; its link stops working at once. Needs confirm=true.',
    obj({ pitchId: S('Id from list_pitches'), confirm: B('Must be true') }, ['pitchId', 'confirm']),
    DESTRUCTIVE,
  ),
];

/** How to write a pitch as its own HTML page (the preferred way). */
export const PITCH_HTML_RULES = [
  'Send one complete, self-contained HTML document (<!doctype html>, <head> with charset + viewport, inline <style> and <script>), up to 3 MB. Design it like a high-quality landing page made for this one client: strong typography, clear sections, real interactivity (calculators, clickable dashboards, tabs) in vanilla JS.',
  'It runs in a sandboxed frame: no fetch/XHR/WebSocket (blocked), no cookies or real localStorage, no access to Leadhood. Google Fonts, images and scripts from public https CDNs load fine. Put demo data inside the page.',
  'Mark each main section with data-pitch-section="<short label>" (e.g. "Problems", "Bill demo", "Pricing") and an id. Analytics measure reading time per marked section; without marks <section>/<header> elements are used.',
  'Mark the buttons and links that matter with data-pitch-track="<short label>" (e.g. "Generate bill", "WhatsApp us"); other links and buttons are counted by their text.',
  'In-page links "#id" scroll smoothly; http(s) links open in a new tab; tel:/mailto: and https://wa.me/<number> links work for the contact buttons.',
  'Must look good at phone width (most clients open the link on a phone): fluid widths, media queries, tap targets of at least 44 px, no horizontal scroll.',
  'For small changes later use update_pitch htmlEdits (find/replace) instead of resending the page.',
];

export const PITCH_GUIDE_RULES = [
  'Write every text in plain, simple English (short sentences, no jargon). In blocks there is no HTML or markdown: texts are shown as they are; a blank line starts a new paragraph.',
  'Speak to one client and their business type: use their words, their roles and their daily problems. Facts about the client (years, projects, clients) come only from their public website or what the user told you; never invent them.',
  'Demo numbers in calculator / dashboard blocks are examples: say so in the block note (e.g. "Demo data: in the pilot you will see your own numbers").',
  'Keep one honest block (type "list") on what the client must do for it to work: setup, daily habit, cost.',
  'Blocks: give each block a short stable id (e.g. "problems", "demo-bill") and a nav label for the main ones (≤ 5 in the menu); links between blocks use "#<blockId>".',
  'End with a contact section: the contact person, WhatsApp and phone.',
  'After the client has opened it, check get_pitch_analytics to see which sections they read and what they clicked, and use it for the follow-up.',
  'Make it as a draft, share get_pitch\'s url with the user to check, and set status "live" only when the user says so.',
];

export const PITCH_SUGGESTED_OUTLINE = [
  'Hero — prepared for <client>, the main promise in one line, 3-4 facts about the client, buttons to the demo',
  '"We understand your business" — how their money is made and where it leaks',
  'Problems — 4-6 problems businesses of this type face, each linking to the section that solves it',
  'Interactive demo — a calculator or clickable dashboard for the one thing they care about most',
  'Solution table — problem / what Leadhood does / result',
  'Your team — who does what, and what each person gets back',
  'One day with Leadhood — a timeline of their day',
  'Gain vs loss — loss today vs gain with Leadhood',
  'What it needs from you — honest: setup, daily habit, cost',
  '30-day pilot — week by week',
  'Contact — person, WhatsApp, phone',
];
