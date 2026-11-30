/**
 * Video Studio review loop over MCP (docs/video-studio/skills-references-review.md §4): comments
 * pinned to a time range, "apply comments" (dry run first), versions, QA and the critic. Same
 * module switch and permission (manage_marketing) as the web app; hidden while the module is off.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const A = (description: string) => ({ type: 'array', items: { type: 'string' }, description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const OUTSIDE = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };
const DESTRUCTIVE = { openWorldHint: false, readOnlyHint: false, destructiveHint: true };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const PROJECT_ID = S('Studio project id (from studio_list_projects)');
const VERSION_ID = S('Version id (from studio_list_versions)');

export const MCP_STUDIO_REVIEW_TOOLS: McpToolDef[] = [
  tool(
    'studio_list_comments',
    'products.read',
    'Review comments of a Studio video, each pinned to a time range (and maybe a point on the frame, a track or a clip), with replies, open / resolved and the version it was fixed in. Free to call.',
    obj({ projectId: PROJECT_ID }, ['projectId']),
    READ,
  ),
  tool(
    'studio_add_comment',
    'products.write',
    'Add a review comment to a Studio video ("make this scene a 3D cutaway", "music too loud here"): startMs / endMs on the timeline, optional x / y (0..1 point on the frame), track (aroll | broll | captions | overlays | voice | music), clipId, or parentId to reply. Products can be named as @[Name](product:<id>). Changes nothing in the video until studio_apply_comments.',
    obj(
      {
        projectId: PROJECT_ID,
        body: S('The comment'),
        startMs: N('Start on the timeline in ms'),
        endMs: N('End on the timeline in ms'),
        x: N('Point on the frame, 0..1 from the left'),
        y: N('Point on the frame, 0..1 from the top'),
        track: S('aroll | broll | captions | overlays | voice | music'),
        clipId: S('Timeline clip id'),
        parentId: S('Comment id to reply to'),
      },
      ['projectId', 'body'],
    ),
    WRITE,
  ),
  tool(
    'studio_resolve_comment',
    'products.write',
    'Mark a review comment resolved, or open it again (status open), or change its text (only the author, an owner or an admin).',
    obj({ commentId: S('Comment id'), status: S('resolved | open'), body: S('New text (optional)') }, ['commentId']),
    WRITE,
  ),
  tool(
    'studio_delete_comment',
    'products.write',
    'Delete a review comment and its replies (author, owner or admin). Show it and get a yes; needs confirm=true.',
    obj({ commentId: S('Comment id'), confirm: B('Must be true') }, ['commentId', 'confirm']),
    DESTRUCTIVE,
  ),
  tool(
    'studio_apply_comments',
    'products.write',
    "Turn a Studio video's open comments into timeline edits and a new version. ALWAYS call with dryRun=true first (the default): it returns the planned changes (trim, split, remove, move, reorder, regenerate or replace a scene with a new prompt / tool / @product, caption text or style, overlay move or remove, music, colour look, notes for what cannot be done) with the cost of each scene to make again (Google Flow 0 credits). Show the plan and cost to the person. Then call again with dryRun=false, confirm=true, the exact ops from the plan and confirmCostCredits = the plan's confirmCostCredits when it costs money. Only changed scenes are made again; a new version (v2, v3 …) is saved and its comments resolved.",
    obj(
      {
        projectId: PROJECT_ID,
        dryRun: B('true (default) = plan only, nothing changes or is spent'),
        commentIds: A('Only these comments (default: all open ones)'),
        ops: { type: 'array', items: { type: 'object' }, description: 'Apply: the ops from the dry-run plan. Dry run: optional changes to price instead of the comments (the fixOps of studio_run_qa)' },
        confirmCostCredits: N('The plan cost the person agreed to, in credits (apply only)'),
        note: S('A note for the new version'),
        confirm: B('Must be true to apply'),
      },
      ['projectId'],
    ),
    OUTSIDE,
  ),
  tool(
    'studio_list_versions',
    'products.read',
    'Versions of a Studio video (v1, v2 …): number, note, the changes and comments of each, preview link, which one is approved, and whether the current edit has unsaved changes. Free to call.',
    obj({ projectId: PROJECT_ID }, ['projectId']),
    READ,
  ),
  tool(
    'studio_save_version',
    'products.write',
    'Save the current edit of a Studio video as a new version (a snapshot to come back to).',
    obj({ projectId: PROJECT_ID, note: S('A note (optional)') }, ['projectId']),
    WRITE,
  ),
  tool(
    'studio_compare_versions',
    'products.read',
    'What changed between two versions of a Studio video (by version number).',
    obj({ projectId: PROJECT_ID, a: N('First version number'), b: N('Second version number') }, ['projectId', 'a', 'b']),
    READ,
  ),
  tool(
    'studio_restore_version',
    'products.write',
    'Bring an old version back as the current edit (saved as a new version "Restored from vN"; nothing is lost). Show which one and get a yes; needs confirm=true.',
    obj({ versionId: VERSION_ID, confirm: B('Must be true') }, ['versionId', 'confirm']),
    WRITE,
  ),
  tool(
    'studio_approve_version',
    'products.write',
    'Mark a version of a Studio video Approved (the person is happy with it). Its look, captions, music and prompts are remembered so the next video with the same skills looks different. Only a person approves: get a clear yes; needs confirm=true.',
    obj({ versionId: VERSION_ID, confirm: B('Must be true') }, ['versionId', 'confirm']),
    WRITE,
  ),
  tool(
    'studio_run_qa',
    'products.write',
    "QA check of a Studio video before posting: the picked skills' checklists and brand rules, plain checks (hook, captions, end card, length) and a product-honesty check (product scenes vs the real product photos). Returns ticks / crosses with notes and 'fix all' ops for studio_apply_comments. Uses a little AI budget.",
    obj({ projectId: PROJECT_ID }, ['projectId']),
    OUTSIDE,
  ),
  tool(
    'studio_run_critic',
    'products.write',
    'After comments were applied and a preview rendered: AI watches the new preview and says for each applied comment whether it looks fixed, for the person to confirm. Uses a little AI budget.',
    obj({ projectId: PROJECT_ID }, ['projectId']),
    OUTSIDE,
  ),
];
