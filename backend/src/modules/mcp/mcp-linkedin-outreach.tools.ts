/**
 * LinkedIn outreach (Social Media → LinkedIn): builders' owners and purchase heads to connect with,
 * with AI connection notes and first messages. A person always presses LinkedIn's own Send button;
 * no tool here sends anything on LinkedIn. Dispatched by McpLinkedinOutreachExecutor.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const AI_WRITE = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };

const tool = (
  name: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
  scope = annotations.readOnlyHint ? 'products.read' : 'products.write',
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const PERSON = {
  name: S('Full name'),
  profileUrl: S('LinkedIn profile link (linkedin.com/in/…), if known'),
  title: S('Job title, e.g. "Director" or "Head of Purchase"'),
  company: S('Company (builder / developer)'),
  city: S('City'),
  project: S('One of their projects (e.g. from RERA), so the note can name it'),
  notes: S('Anything else useful for the AI (website, RERA number…)'),
  source: S('rera, credai, import, apollo or manual', {
    enum: ['rera', 'credai', 'import', 'apollo', 'manual'],
  }),
};

export const MCP_LINKEDIN_OUTREACH_TOOLS: McpToolDef[] = [
  tool(
    'get_linkedin_outreach',
    'LinkedIn outreach overview: settings (daily and weekly limit per person, pause between profiles, accepted → lead on/off, notes for the AI), how many people wait / were sent a request / accepted / were messaged / skipped, requests sent today per person, this week, the acceptance rate over 30 days and leads created.',
    obj({}),
    READ,
  ),
  tool(
    'update_linkedin_outreach_settings',
    'Change LinkedIn outreach settings (owner or admin). Only the fields you give change. dailyLimit = connection requests one person may send a day (5–30, default 20). weeklyLimit = per person in 7 days (10–100, default 100; LinkedIn restricts accounts above about 100 a week). pauseSeconds = wait after each request before the next profile opens (20–600). createLeads = an accepted connection becomes a lead tagged "Source: LinkedIn". guidance = notes for the AI writing notes and messages. Show the change to the owner first.',
    obj({
      dailyLimit: N('Requests per person per day, 5–30'),
      weeklyLimit: N('Requests per person per 7 days, 10–100'),
      pauseSeconds: N('Seconds between profiles, 20–600'),
      createLeads: B('Accepted connection → lead tagged "Source: LinkedIn"'),
      guidance: S('Notes for the AI, e.g. "we supply Makrana marble for lobbies; never mention price"'),
    }),
    WRITE,
  ),
  tool(
    'list_linkedin_queue',
    'People in the LinkedIn queue: name, title, company, city, project, source, profile link (or a LinkedIn search link when the profile is not known yet), the AI notes, status (new / claimed / sent / accepted / messaged / skipped), the note and message sent, who sent it, and the lead id once accepted.',
    obj({
      status: S('new, claimed, sent, accepted, messaged or skipped (default all)'),
      q: S('Search name, company, city or title'),
      limit: N('1–200, default 50'),
    }),
    READ,
  ),
  tool(
    'import_linkedin_people',
    'Add many people to the LinkedIn queue (max 500 per call), e.g. builders from a RERA or CREDAI list or an Apollo export. Each row needs a name and a company or a LinkedIn profile link; column names are matched loosely (name / first name + last name, title / designation, company / builder, city / location, project, linkedin url). People already queued (same profile, or same name at the same company) only get their empty fields filled. Show the owner how many rows you will add first.',
    obj(
      {
        rows: {
          type: 'array',
          items: { type: 'object', properties: PERSON },
          description: 'People to add',
        },
        source: S('Where the list came from: rera, credai, import or apollo (default import)', {
          enum: ['rera', 'credai', 'import', 'apollo'],
        }),
      },
      ['rows'],
    ),
    WRITE,
  ),
  tool(
    'add_linkedin_person',
    'Add one person to the LinkedIn queue. Says so when they are already queued.',
    obj(PERSON, ['name']),
    WRITE,
  ),
  tool(
    'get_linkedin_person',
    'Is this LinkedIn profile in the queue? Give its link; returns the queued person (status, notes, messages) or null.',
    obj({ profileUrl: S('LinkedIn profile link') }, ['profileUrl']),
    READ,
  ),
  tool(
    'next_linkedin_person',
    'Take the next person to connect with for the signed-in user, with 2 AI connection notes (max 300 characters). Stops at the daily or weekly limit (reason=limit / weekly_limit) or when the queue is empty (reason=empty). openUrl is their profile, or a LinkedIn search when the profile is not known (then call set_linkedin_profile). The user sends the request on LinkedIn themselves, then mark_linkedin_person result=sent.',
    obj({}),
    AI_WRITE,
  ),
  tool(
    'claim_linkedin_person',
    'Take one queued person by id (instead of the next one), with AI connection notes.',
    obj({ id: S('Queue item id') }, ['id']),
    AI_WRITE,
  ),
  tool(
    'redraft_linkedin_note',
    'Write 2 new AI connection notes for one queued person.',
    obj({ id: S('Queue item id') }, ['id']),
    AI_WRITE,
  ),
  tool(
    'set_linkedin_profile',
    "Save the LinkedIn profile link of a queued person who had none (found through a LinkedIn search).",
    obj({ id: S('Queue item id'), url: S('Their LinkedIn profile link') }, ['id', 'url']),
    WRITE,
  ),
  tool(
    'draft_linkedin_message',
    'Write 2 AI first messages for a person who accepted the connection request (saved on the person).',
    obj({ id: S('Queue item id') }, ['id']),
    AI_WRITE,
  ),
  tool(
    'mark_linkedin_person',
    'Record what happened: result=sent (the user pressed Send on LinkedIn; text = the note sent, empty if sent without a note), skipped, accepted (they accepted; with the setting on this makes a lead tagged "Source: LinkedIn", assigned to whoever sent the request), or messaged (text = the first message sent). Never mark sent or messaged unless the user really did it on LinkedIn.',
    obj(
      {
        id: S('Queue item id'),
        result: S('sent, skipped, accepted or messaged', {
          enum: ['sent', 'skipped', 'accepted', 'messaged'],
        }),
        text: S('The note (sent) or message (messaged) as sent'),
      },
      ['id', 'result'],
    ),
    WRITE,
  ),
  tool(
    'mark_linkedin_accepted',
    'Mark as accepted every queued person whose request went out and whose profile link is in this list (e.g. links from LinkedIn → My Network → Connections). Makes their leads when the setting is on.',
    obj(
      {
        profileUrls: {
          type: 'array',
          items: { type: 'string' },
          description: 'LinkedIn profile links of people who are now connections',
        },
      },
      ['profileUrls'],
    ),
    WRITE,
  ),
];
