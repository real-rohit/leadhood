/**
 * Video Studio "Auto edit with a skill" over MCP (docs/video-studio/auto-edit-with-skill.md):
 * the same three calls as the web screens, start → estimate → confirm, plus options and status.
 * Same module switch and permission as the web app. Money is credits on this edge (the credits
 * edge turns confirmCostCredits into the USD the service checks; costs come back as credits).
 */
import { BadRequestException } from '@nestjs/common';
import type { StudioAutoEditService } from '../video-studio/auto-edit/studio-auto-edit.service.js';
import type { StudioActor } from '../video-studio/video-studio.service.js';
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string, extra: Record<string, unknown> = {}) => ({ type: 'number', description, ...extra });
const B = (description: string) => ({ type: 'boolean', description });

export const MCP_STUDIO_AUTO_EDIT_TOOLS: McpToolDef[] = [
  {
    name: 'studio_auto_edit',
    scope: 'products.write',
    description:
      'Auto edit with a skill: one uploaded talking-head video + one video skill → a finished reel (background, a visual per line, captions, music, sound effects, end card), with one cost approval. Actions: ' +
      'options (the skills with their auto edit settings, the last used skill, the active brand, credits left; free); ' +
      'start {skillId, note?, title?, aspect?, language?, fromProjectId?} (makes the video with the skill\'s settings; fromProjectId copies the video of another Studio project, else the person uploads it in the app at /dashboard/social/studio/auto/<projectId>; free); ' +
      'estimate {projectId, cheaper?} (hears the words and prices the AI edit + new background together, nothing is spent; ready=false while the words are heard, ask again in a minute; a brandMismatch means the video names another organization of the person: tell them before going on; cheaper=true drops AI clips and pictures and uses a free backdrop); ' +
      'confirm {projectId, confirmCostCredits} (show the person the estimate lines, totalCredits and credits left first and get a yes; runs edit → background → render as one job and never spends above the confirmed amount: if the real cost comes out higher it pauses and the stage becomes needs_confirm); ' +
      'status {projectId} (stage upload | estimate | edit | background | render | needs_confirm | done | failed, and when done what the AI did by second).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['options', 'start', 'estimate', 'confirm', 'status'], description: 'What to do' },
        projectId: S('The auto edit video id (from start)'),
        skillId: S('start: the skill (from options; a studio skill id or starter:<slug>)'),
        note: S('start: an optional one-line note for the AI, e.g. "for construction companies"'),
        title: S('start: a title for the video'),
        aspect: { type: 'string', enum: ['9:16', '1:1', '16:9'], description: 'start: the frame (default 9:16)' },
        language: S('start: the spoken language, e.g. hi or en'),
        fromProjectId: S('start: use the uploaded video of this other Studio project'),
        cheaper: B('estimate: the cheaper version (no AI clips or pictures, a free backdrop)'),
        confirmCostCredits: N('confirm: the totalCredits of the estimate the person agreed to', { minimum: 0 }),
        idempotencyKey: S('confirm: a key for this one yes (a repeat with the same key starts nothing new)'),
      },
      required: ['action'],
    },
    annotations: { openWorldHint: true, readOnlyHint: false, destructiveHint: false },
  },
];

export const STUDIO_AUTO_EDIT_TOOL_NAMES = new Set(MCP_STUDIO_AUTO_EDIT_TOOLS.map((t) => t.name));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function projectIdOf(args: Record<string, unknown>): string {
  const id = typeof args.projectId === 'string' ? args.projectId.trim() : '';
  if (!UUID.test(id)) throw new BadRequestException('projectId must be the auto edit video id (from start).');
  return id;
}

/** studio_auto_edit (confirmCostCredits arrives as confirmCostUsd: the credits edge converts it). */
export async function dispatchStudioAutoEditTool(
  svc: StudioAutoEditService,
  orgId: string,
  who: StudioActor,
  args: Record<string, unknown>,
  askForCost: <T>(notDone: string, run: () => Promise<T>) => Promise<unknown>,
): Promise<unknown> {
  // studio_auto_edit
  switch (args.action) {
    case 'options':
      return svc.options(orgId, who);
    case 'start':
      return svc.start(orgId, who, {
        skillId: args.skillId,
        note: args.note,
        title: args.title,
        aspect: args.aspect,
        language: args.language,
        fromProjectId: args.fromProjectId,
      });
    case 'estimate':
      return svc.estimate(orgId, who, projectIdOf(args), typeof args.cheaper === 'boolean' ? { cheaper: args.cheaper } : {});
    case 'confirm': {
      const projectId = projectIdOf(args);
      const c = args.confirmCostUsd ?? args.confirmCostCredits;
      if (c !== undefined && c !== null && (typeof c !== 'number' || !Number.isFinite(c) || c < 0))
        throw new BadRequestException('confirmCostCredits must be the estimated cost in credits (a number, 0 or more).');
      return askForCost('The video was not started.', () =>
        svc.confirm(orgId, who, projectId, c, typeof args.idempotencyKey === 'string' ? args.idempotencyKey : undefined),
      );
    }
    case 'status':
      return svc.status(orgId, projectIdOf(args));
    default:
      throw new BadRequestException('action must be options, start, estimate, confirm or status.');
  }
}
