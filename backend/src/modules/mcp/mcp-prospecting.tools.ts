/**
 * Prospecting (Marketing → Prospecting): people lists from Apollo with the org's own API key,
 * work emails found and checked (ZeroBounce optional), then sent to the LinkedIn queue or
 * downloaded. No tool here mails or messages anyone. API keys are saved on the web page only.
 * Dispatched by McpProspectingExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';
import { EMPLOYEE_RANGES, SENIORITIES } from '../prospecting/prospecting.util.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const LIST = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'array',
  items: { type: 'string', ...extra },
  description,
});
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const OPEN_READ = { openWorldHint: true, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const SPEND = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };
const DELETE = { openWorldHint: false, readOnlyHint: false, destructiveHint: true };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const FILTERS = {
  type: 'object',
  description: 'Who to find. Give at least one field.',
  properties: {
    titles: LIST('Job titles, e.g. ["Head of Purchase", "Director"] (similar titles are included)'),
    seniorities: LIST('Seniority', { enum: [...SENIORITIES] }),
    locations: LIST('Where the people live, e.g. ["Pune, India"]'),
    companyLocations: LIST("Where the company's head office is"),
    industries: LIST('Company industries, e.g. ["real estate", "construction"]'),
    employeeRanges: LIST('Company size ranges', { enum: [...EMPLOYEE_RANGES] }),
    keywords: S('Keywords'),
    companyDomains: LIST('Only these companies, by website, e.g. ["acme.com"]'),
  },
};
const ID = { id: S('Prospect list id') };

export const MCP_PROSPECTING_TOOLS: McpToolDef[] = [
  tool(
    'get_prospecting',
    'leads.read',
    'Prospecting settings and lists: whether the Apollo key and the email checker key are saved (never the keys), the checker (none = trust Apollo\'s own email status, zerobounce or hunter), allowRisky, ready, and every list with its status (draft / building / ready / paused / failed), people per stage (found, enriched, verified = usable email, no_email, invalid = email not usable, linkedin = sent to the LinkedIn queue, skipped = unsubscribed or blocked) and paid provider calls so far.',
    obj({}),
    READ,
  ),
  tool(
    'update_prospecting_settings',
    'settings.write',
    'Change Prospecting settings (owner or admin): verifier = none, zerobounce or hunter (Hunter\'s free plan checks about 100 emails a month: half a credit per check), allowRisky = keep catch-all addresses as usable. API keys can only be saved on the web page (Marketing → Prospecting → Settings). Show the change to the owner first.',
    obj({
      verifier: S('none, zerobounce or hunter', { enum: ['none', 'zerobounce', 'hunter'] }),
      allowRisky: B('Keep catch-all ("risky") addresses as usable'),
    }),
    WRITE,
  ),
  tool(
    'preview_prospect_list',
    'leads.read',
    'Free: how many people match the filters in Apollo, 10 of them (last names partly hidden until a list is built), and what a list of maxPeople would cost in provider credits (one Apollo enrichment per person, one email check per person when a checker is on). Show this to the owner before creating or starting a list.',
    obj({ filters: FILTERS, maxPeople: N('Most people the list may take, 1–1000, default 100') }, ['filters']),
    OPEN_READ,
  ),
  tool(
    'create_prospect_list',
    'leads.write',
    'Save a prospect list as a draft (nothing is bought yet). Start it with start_prospect_list.',
    obj(
      {
        name: S('List name, e.g. "Pune builders – purchase heads"'),
        filters: FILTERS,
        maxPeople: N('Most people the list may take, 1–1000, default 100'),
      },
      ['name', 'filters'],
    ),
    WRITE,
  ),
  tool(
    'start_prospect_list',
    'leads.write',
    "Start (or resume) building a list. This spends the org's own Apollo credits (about one per person) and email checker credits. Only people Apollo has an email for are taken. Ask the owner first, with the cost from preview_prospect_list.",
    obj(ID, ['id']),
    SPEND,
  ),
  tool('pause_prospect_list', 'leads.write', 'Pause a list that is being built. Resume with start_prospect_list.', obj(ID, ['id']), WRITE),
  tool(
    'get_prospect_list',
    'leads.read',
    'One prospect list: filters, status, people per stage, paid provider calls, and the reason it stopped (lastError).',
    obj(ID, ['id']),
    READ,
  ),
  tool(
    'list_prospects',
    'leads.read',
    "People in a prospect list: name, title, company, website, city, country, LinkedIn profile, work email, email status (valid / risky / invalid / unknown), stage, and for research lists the role match, the page they were found on, team (a company's purchase team address), opener (the personal first line for a cold email), repliedAt and leadId (they answered a cold email and became that lead).",
    obj({
      ...ID,
      stage: S('found, enriched, verified, no_email, invalid, linkedin or skipped (default all)'),
      q: S('Search name, company, title or email'),
      limit: N('1–200, default 50'),
      offset: N('Skip this many (paging)'),
    }, ['id']),
    READ,
  ),
  tool(
    'send_prospects_to_linkedin',
    'leads.write',
    'Put the people of a list who have a LinkedIn profile into the LinkedIn queue (Social Media → LinkedIn), where the AI writes connection notes and a person presses Send on LinkedIn. Each person goes once. ids = only these people. Show the owner how many first.',
    obj({ ...ID, ids: LIST('Only these prospect ids') }, ['id']),
    WRITE,
  ),
  tool(
    'export_prospect_list',
    'leads.read',
    'CSV of a list (name, title, company, website, city, country, email, email status, LinkedIn, stage). Only people with a usable email unless all=true. Ask the owner before exporting.',
    obj({ ...ID, all: B('Everyone, not only usable emails') }, ['id']),
    READ,
  ),
  tool(
    'draft_research_target',
    'leads.read',
    'AI research, step 1: from what the seller wants (goal, e.g. "We are a Singapore maker of industrial water filters; we want buyers in India") and the org\'s business profile and products, the AI drafts a target profile: country, industries, kinds of company, size, cities, buyer job titles (who decides or buys), keywords and who to leave out. Nothing is saved; show it to the owner, let them change it, then create_research_list. Uses a little AI credit. Also returns how many web searches the list would run.',
    obj({ goal: S('What the seller sells, to whom and where') }, ['goal']),
    OPEN_READ,
  ),
  tool(
    'create_research_list',
    'leads.write',
    'AI research, step 2: save a research list from the target profile (draft_research_target, edited by the owner). Nothing is searched yet; start it with start_prospect_list, which runs one web search per city × industry (Gemini with Google Search, from the org\'s AI credits) until maxCompanies are found. Ask the owner before starting.',
    obj(
      {
        name: S('List name, e.g. "India pharma plants – water filters"'),
        brief: { type: 'object', description: 'The target profile: { goal, country, industries[], companyTypes[], companySize, cities[], buyerTitles[], keywords[], exclude[] }' },
        maxCompanies: N('Most companies to find, 1–100, default 30'),
      },
      ['name', 'brief'],
    ),
    WRITE,
  ),
  tool(
    'update_research_brief',
    'leads.write',
    'Change what a research list looks for (its target profile). Not while it is searching. The next start searches from the first query again; companies already found stay.',
    obj({ ...ID, brief: { type: 'object', description: 'The full target profile' } }, ['id', 'brief']),
    WRITE,
  ),
  tool(
    'list_research_companies',
    'leads.read',
    'Companies a research list found, best fit first: name, website, city, industry, fit score 0–100, the reason, the web pages it is based on (evidence), status (found, approved, rejected, researched), and once researched the purchase email, general email and phone the website gives. Filter by status or minimum fit.',
    obj({ ...ID, status: S('found, approved, rejected or researched'), minFit: N('Only fit score at or above this') }, ['id']),
    READ,
  ),
  tool(
    'review_research_companies',
    'leads.write',
    'Approve or reject companies of a research list (status approved / rejected, or found to undo). Only approved companies are looked into for decision makers and contacts. Show the owner the companies and their reasons first.',
    obj({ ...ID, ids: LIST('Company ids'), status: S('approved, rejected or found', { enum: ['approved', 'rejected', 'found'] }) }, ['id', 'ids', 'status']),
    WRITE,
  ),
  tool(
    'find_decision_makers',
    'leads.write',
    "AI research, step 3: for every approved company of a research list not looked into yet, Leadhood reads the company's website (leadership, team, management, contact and vendor / procurement pages), the AI lists the people it names with their titles and the addresses it gives (the purchase team's purchase@ / procurement@ too); when nobody there matches the buyer titles, a web search looks for them. Up to 5 people per company, best title match first, each with the page they were found on and an email (published, or guessed from the name: Unchecked until checked). The purchase team's own address becomes a contact of its own (team=true in list_prospects), and the company's published phone is kept (list_research_companies). Runs in the background from the org's AI credits; follow with list_prospects. Ask the owner first.",
    obj(ID, ['id']),
    { openWorldHint: true, readOnlyHint: false, destructiveHint: false },
  ),
  tool(
    'write_prospect_openers',
    'leads.write',
    "AI research, step 4: for every contact of a research list without one, the AI writes a personal first line for a cold email (one or two sentences, from the company's fit reason and the pages research found; empty when nothing true and specific can be said). Cold emails use it as {{opener}}. One AI call per company from the org's AI credits; runs in the background, then read them with list_prospects (opener). Ask the owner first, and show them the lines before any email uses them.",
    obj(ID, ['id']),
    { openWorldHint: false, readOnlyHint: false, destructiveHint: false },
  ),
  tool(
    'update_prospect_opener',
    'leads.write',
    'Change or clear one contact\'s opening line ({{opener}} in a cold email). One or two plain sentences, no links. Show the owner the new line first.',
    obj({ prospectId: S('Prospect id (from list_prospects)'), opener: S('The new line, or empty to clear it') }, ['prospectId', 'opener']),
    WRITE,
  ),
  tool(
    'check_prospect_emails',
    'leads.write',
    "Check the unchecked emails of a list (stage enriched: guesses and addresses read from websites, including a company's purchase team address) with the org's email checker, ZeroBounce or Hunter, using the org's own key: one checker credit per email, emails checked in the last 90 days are reused for free. Good ones become usable (stage verified, the only ones cold email takes), the rest invalid. Runs in the background; follow with get_prospect_list. Tell the owner how many emails (counts.enriched) will be checked and ask first.",
    obj(ID, ['id']),
    SPEND,
  ),
  tool(
    'find_prospect_emails',
    'leads.write',
    "Free email finding for a list saved from LinkedIn: for everyone not tried yet, Leadhood reads the company's website (known, or guessed from the company name and accepted only when the page names the company) for published addresses, uses one with the person's name, else guesses first.last@domain when the domain has a mail server. It also keeps the company's general address (info@, sales@). Found emails are unchecked (email status unknown) unless the org has an email checker, and cold email uses only checked ones. Runs in the background; follow it with get_prospect_list.",
    obj(ID, ['id']),
    { openWorldHint: true, readOnlyHint: false, destructiveHint: false },
  ),
  tool(
    'save_linkedin_contact_info',
    'leads.write',
    "Save the email and phone a LinkedIn connection shares under Contact info (the Leadhood Capture extension calls this when the person opens it). Only people Leadhood already has are updated: their Prospecting rows get the email (usable, source linkedin) and, once they accepted in the LinkedIn queue, their lead gets the email and phone where those are empty. Nobody new is created. Answers known=false for anyone else.",
    obj(
      {
        profileUrl: S('Their LinkedIn profile link'),
        emails: LIST('Emails shown under Contact info'),
        phones: LIST('Phone numbers shown under Contact info'),
      },
      ['profileUrl'],
    ),
    WRITE,
  ),
  tool(
    'list_linkedin_prospect_lists',
    'leads.read',
    'Prospect lists filled from LinkedIn (saved from LinkedIn search pages with the Leadhood Capture extension), and how many people the signed-in user saved today against the daily limit (150).',
    obj({}),
    READ,
  ),
  tool(
    'save_linkedin_prospects',
    'leads.write',
    "Save people a person is looking at on a LinkedIn people-search page into a Prospecting list (the Leadhood Capture extension calls this; nothing is read from LinkedIn by Leadhood itself). At most 25 per call and 150 a day per person. listId = a LinkedIn list; else listName makes or reuses one. People already in the list are not added twice. They have no email yet (stage no_email) and can go to the LinkedIn queue.",
    obj(
      {
        listId: S('A LinkedIn prospect list id'),
        listName: S('Or a name for a new LinkedIn list'),
        people: {
          type: 'array',
          description: 'People from the search page: { name, headline, company, location, profileUrl }',
          items: { type: 'object' },
        },
      },
      ['people'],
    ),
    WRITE,
  ),
  tool(
    'delete_prospect_list',
    'leads.write',
    'Delete a prospect list and its people. People already sent to the LinkedIn queue stay there. Ask the owner first.',
    obj(ID, ['id']),
    DELETE,
  ),
];
