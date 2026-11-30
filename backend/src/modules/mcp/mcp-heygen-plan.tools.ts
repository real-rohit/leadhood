/**
 * HeyGen auto video plan tools — the plan that writes avatar video scripts on set days (from new
 * products, a tag, the owner's topics or live offers, with the owner's own instructions) and
 * the drafts waiting for approval. Dispatched by McpHeygenPlanExecutor; same permission
 * (manage_marketing) as the web page, and approving needs the HeyGen "who can make videos".
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

export const MCP_HEYGEN_PLAN_TOOLS: McpToolDef[] = [
  tool(
    'get_heygen_video_plan',
    'products.read',
    'The HeyGen auto video plan: enabled, days (0 = Sunday … 6), time HH:mm, timezone (null = org), videosPerRun, topicSource (new_products | tag | topics | offers), tag, topics, avatar lookId / voiceId, language, seconds, aspect, titlePrefix, the owner\'s instructions, approvalMode (always approve), monthlyMaxVideos, lastRunAt, lastRunError (why the last run wrote fewer drafts), nextRunAt and this month\'s count (usage.madeThisMonth, usage.pending).',
    obj({}),
    READ,
  ),
  tool(
    'update_heygen_video_plan',
    'products.write',
    'Change the HeyGen auto video plan — send only what changes. days [0-6], time "HH:mm", timezone (IANA, null = org), videosPerRun 1-3, topicSource new_products (newest products without a video) | tag (products whose category, name or photo tag matches `tag`) | topics (the owner\'s `topics`, in turn) | offers (live offers from Social Media → AI planner), lookId / voiceId (from get_heygen_video_options; voiceId null = the avatar\'s voice), language hinglish | hindi | english, seconds 15 | 30 | 60, aspect 9:16 | 16:9 | 1:1, titlePrefix, instructions (the owner\'s own style rules for the script writer, max 2000 characters; facts are never invented), monthlyMaxVideos 1-60. Every draft waits for an owner or admin to approve it (approvalMode is always approve; auto is refused). Switching on needs an avatar.',
    obj({
      enabled: B('Plan on or off'),
      days: { type: 'array', items: { type: 'number' }, description: 'Weekdays 0 (Sunday) to 6' },
      time: S('Time of day, HH:mm (24-hour)'),
      timezone: S('IANA time zone; null = the organization\'s'),
      videosPerRun: N('Drafts per run, 1 to 3'),
      topicSource: { type: 'string', enum: ['new_products', 'tag', 'topics', 'offers'] },
      tag: S('Tag word for topicSource tag'),
      topics: { type: 'array', items: { type: 'string' }, description: 'Topics for topicSource topics (replaces the list)' },
      lookId: S('Avatar look id'),
      voiceId: S('Voice id (null = the avatar\'s own voice)'),
      language: { type: 'string', enum: ['hinglish', 'hindi', 'english'] },
      seconds: { type: 'number', enum: [15, 30, 60] },
      aspect: { type: 'string', enum: ['9:16', '16:9', '1:1'] },
      titlePrefix: S('Put before every video title (optional)'),
      instructions: S('Owner\'s instructions for the script writer (max 2000 characters)'),
      approvalMode: { type: 'string', enum: ['approve'] },
      monthlyMaxVideos: N('Most videos the plan makes per month, 1 to 60'),
    }),
    WRITE,
  ),
  tool(
    'list_heygen_video_drafts',
    'products.read',
    'Drafts written by the HeyGen auto plan, newest first: topic, title, script, estimatedSeconds, unverifiedNumbers (numbers not found in the Leadhood data — check before approving), status (pending | approved | rejected | made | failed), error, and the made video\'s status and materialId.',
    obj({
      status: { type: 'string', enum: ['pending', 'approved', 'rejected', 'made', 'failed'] },
      limit: N('Max rows (default 50, max 200)'),
    }),
    READ,
  ),
  tool(
    'approve_heygen_video_draft',
    'products.write',
    'Approve a pending (or failed) auto plan draft and make the HeyGen video with the plan\'s avatar, voice and aspect. Optional edited title / script. Uses HeyGen plan credits: always call with dryRun=true first and confirm the estimated minutes with the owner, then call again with dryRun=false. Only an owner or admin can approve or reject (dryRun works for anyone with marketing access). Needs the HeyGen "who can make videos" setting.',
    obj(
      {
        draftId: S('Draft id from list_heygen_video_drafts'),
        title: S('Edited title (optional)'),
        script: S('Edited script (optional, max 5000 characters)'),
        dryRun: B('true = only check access, length and limits; nothing is made'),
      },
      ['draftId', 'dryRun'],
    ),
    WRITE,
  ),
  tool(
    'reject_heygen_video_draft',
    'products.write',
    'Reject a pending (or failed) auto plan draft; nothing is made and that topic is not picked again by new_products / offers.',
    obj({ draftId: S('Draft id from list_heygen_video_drafts') }, ['draftId']),
    WRITE,
  ),
  tool(
    'run_heygen_video_plan_now',
    'products.write',
    'Write the auto plan\'s next drafts now, whatever the day and time (AI scripts only, counts toward the marketing AI budget; nothing is made on HeyGen until a draft is approved). Respects monthlyMaxVideos and stops when 9 drafts are waiting. Returns the new drafts and a note when fewer were written.',
    obj({}),
    WRITE,
  ),
];
