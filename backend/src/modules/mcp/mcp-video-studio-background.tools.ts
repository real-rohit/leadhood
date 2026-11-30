/**
 * Video Studio "new background" over MCP: green screen, AI portrait cut-out or soft blur; a blur,
 * colour, brand colour, uploaded picture / clip, Studio backdrop or AI picture behind the
 * speaker; AI fine-tune; fully AI. Same module switch and permission as the web app.
 */
import { BadRequestException } from '@nestjs/common';
import type { StudioBackgroundService } from '../video-studio/background/studio-background.service.js';
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string, extra: Record<string, unknown> = {}) => ({ type: 'number', description, ...extra });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required });
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: false, readOnlyHint: false, destructiveHint: false };
const OUTSIDE = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const PROJECT_ID = S('Studio project id (from studio_list_projects)');

const CHOICE = obj(
  {
    removal: {
      type: 'string',
      enum: ['chroma', 'portrait', 'soft'],
      description:
        'How the person is cut out: chroma = green / blue screen keyed out (free); portrait = AI person cut-out from any selfie video, no green screen needed (credits per second); soft = nothing removed, everything around the person is blurred (free).',
    },
    chroma: obj({
      color: S('Key colour of the screen, #rrggbb (keyColor from studio_preview_background; default #00ff00)'),
      similarity: N('How much of the colour range counts as background, 0.01–0.6 (default 0.18)'),
      spill: N('Green / blue spill removed from the edges, 0–1 (default 0.6)'),
    }),
    fill: obj(
      {
        kind: {
          type: 'string',
          enum: ['blur', 'color', 'brand', 'image', 'video', 'library', 'ai'],
          description:
            'The new background: blur (portrait or soft only), color, brand (the brand colour from the video design settings), image / video (an uploaded file, mediaKey), library (a Studio backdrop, libraryId), ai (an AI picture from prompt, credits).',
        },
        color: S('color: #rrggbb'),
        mediaKey: S('image / video: the storageKey of a file uploaded to the project (studio_create_asset_upload_link)'),
        libraryId: S('library: a backdrop id from studio_background_options'),
        blur: N('blur: strength 0–1 (default 0.6)'),
        prompt: S('ai: what the picture shows, e.g. "a bright marble showroom"'),
      },
      ['kind'],
    ),
    polish: B('AI fine-tune after the cut-out: matches the light, colour and edges to the new background (credits)'),
    auto: B('Fully AI: the AI picks the background from the video and does the cut-out, the picture and the fine-tune (removal and fill are then not needed)'),
  },
  ['removal'],
);

export const MCP_STUDIO_BACKGROUND_TOOLS: McpToolDef[] = [
  tool(
    'studio_background_options',
    'products.read',
    'The new-background options for a selfie / talking-head video with the price of each in credits before anything is picked: removal (chroma green screen 0, portrait AI cut-out per second of video, soft blur 0), fill (blur, color, brand, image, video, library 0; ai picture), polish (AI fine-tune), auto (fully AI total), the Studio backdrops (library ids), the brand colour and the current background (status ready / working / failed). Free to call.',
    obj({ projectId: PROJECT_ID }, ['projectId']),
    READ,
  ),
  tool(
    'studio_quote_background',
    'products.read',
    'The exact cost in credits of one background choice now (totalCredits and one line per paid part: matting, ai_background, polish, auto_pick). Parts already made for this video (same takes, same AI picture, same fine-tune) cost 0. Free to call. Show it to the person before studio_set_background.',
    obj({ projectId: PROJECT_ID, choice: CHOICE }, ['projectId', 'choice']),
    READ,
  ),
  tool(
    'studio_preview_background',
    'products.read',
    'A still of the video as filmed, the guessed key colour of a green / blue screen behind the speaker (keyColor, looksLikeScreen) and, with a choice, a still of how it will look (free, nothing is saved or charged). Images come back only with includeImages = true (as data: URLs).',
    obj({ projectId: PROJECT_ID, choice: CHOICE, includeImages: B('Return the stills as data: URLs (large)') }, ['projectId']),
    READ,
  ),
  tool(
    'studio_set_background',
    'products.write',
    'Put a new background behind the speaker of a recorded video (after the AI edit). Free choices (green screen, soft blur, colour, brand colour, uploaded picture / clip, backdrop) are ready at once; paid ones (portrait AI cut-out, AI picture, AI fine-tune, fully AI) run in the background for a few minutes, follow them with studio_background_options (current.status). First call studio_quote_background, show the person the total and get a yes; when it is above 0 pass confirmCostCredits = that totalCredits, otherwise nothing starts and the answer carries needsCostConfirm and estimateCredits. Never charged above the confirmed amount. Render the video again (studio_render_project) to see it.',
    obj(
      {
        projectId: PROJECT_ID,
        choice: CHOICE,
        confirmCostCredits: N('The totalCredits of studio_quote_background the person agreed to (needed when above 0)', { minimum: 0 }),
      },
      ['projectId', 'choice'],
    ),
    OUTSIDE,
  ),
  tool(
    'studio_remove_background',
    'products.write',
    'Take the new background off a video: it renders as filmed again (made cut-outs are kept and reused for free later). Show the person first and get a yes.',
    obj({ projectId: PROJECT_ID }, ['projectId']),
    WRITE,
  ),
];

export const STUDIO_BACKGROUND_TOOL_NAMES = new Set(MCP_STUDIO_BACKGROUND_TOOLS.map((t) => t.name));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function projectIdOf(args: Record<string, unknown>): string {
  const id = typeof args.projectId === 'string' ? args.projectId.trim() : '';
  if (!UUID.test(id)) throw new BadRequestException('projectId must be a Studio project id');
  return id;
}

function confirmOf(v: unknown): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0)
    throw new BadRequestException('confirmCostCredits must be the estimated cost in credits (a number, 0 or more).');
  return v;
}

/** The background tools (confirmCostCredits arrives as confirmCostUsd: the credits edge converts it). */
export async function dispatchStudioBackgroundTool(
  svc: StudioBackgroundService,
  orgId: string,
  userId: string | null,
  name: string,
  args: Record<string, unknown>,
  askForCost: <T>(notDone: string, run: () => Promise<T>) => Promise<unknown>,
): Promise<unknown> {
  const projectId = projectIdOf(args);
  switch (name) {
    case 'studio_background_options':
      return svc.options(orgId, projectId);
    case 'studio_quote_background':
      return svc.quote(orgId, projectId, args.choice);
    case 'studio_preview_background': {
      const out = await svc.preview(orgId, projectId, args.choice ?? undefined);
      return args.includeImages === true ? out : { ...out, frame: undefined, preview: undefined };
    }
    case 'studio_set_background':
      return askForCost('The background was not changed.', () =>
        svc.apply(orgId, userId, projectId, args.choice, confirmOf(args.confirmCostUsd ?? args.confirmCostCredits)),
      );
    case 'studio_remove_background':
      return svc.remove(orgId, projectId);
    default:
      throw new BadRequestException(`Unknown tool ${name}`);
  }
}
