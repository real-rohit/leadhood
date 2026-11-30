/**
 * Video Studio "edit a video I already have" and "translate a video" (with AI lip sync) over MCP
 * (docs/video-studio/translate.md). Same module switch and permission as the web app.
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

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const PROJECT_ID = S('Studio project id (from studio_list_projects)');
const TRANSLATE_ARGS = {
  projectId: PROJECT_ID,
  targets: A('Target languages: codes like en, hi, or names from studio_translate_languages'),
  lipSync: B('Re-sync the lips to the new words (default true; needs HeyGen connected)'),
  keepCaptions: B('Captions in the new language (default true)'),
  source: S('final (the rendered video, default) or take (the uploaded video)'),
  provider: S('heygen | elevenlabs (voice only) | mock'),
};

export const MCP_STUDIO_TRANSLATE_TOOLS: McpToolDef[] = [
  tool(
    'studio_list_library_videos',
    'products.read',
    'Finished videos already in the library that can be opened in the Studio to change or translate (title, shape, length). Free to call.',
    obj({}),
    READ,
  ),
  tool(
    'studio_import_video',
    'products.write',
    'Edit a video I already have: make a Studio project from a library video (libraryVideoId) or from a video already uploaded to a project (projectId). The video is kept as it is (one clip, captions from its words), so review comments, versions and translation work on it. Without either, an empty project is made for the person to upload into in the app.',
    obj({
      libraryVideoId: S('Library video id (from studio_list_library_videos)'),
      projectId: S('A project the video was already uploaded to'),
      title: S('Title'),
      language: S('Spoken language, e.g. hi or en'),
      aspect: S('9:16 | 1:1 | 16:9'),
    }),
    WRITE,
  ),
  tool(
    'studio_translate_languages',
    'products.read',
    'Languages a Studio video can be translated into, which ones support AI lip sync, and which providers are ready (HeyGen through Connected Apps; ElevenLabs dubbing for voice only). Free to call.',
    obj({}),
    READ,
  ),
  tool(
    'studio_translate_quote',
    'products.read',
    "The cost of translating a Studio video before anything starts: provider, lip sync or voice only, minutes, HeyGen plan minutes (0 Leadhood credits) or the paid estimate, and whether it can start. Show this to the person first.",
    obj(TRANSLATE_ARGS, ['projectId', 'targets']),
    READ,
  ),
  tool(
    'studio_translate_video',
    'products.write',
    "Translate a Studio video (e.g. Hindi to English) with AI lip sync. Call studio_translate_quote first and show the cost; then call this with confirm=true (and confirmCostCredits = the quote's totalCredits when it is paid). Each language becomes a new Studio project \"<title> (English)\" that can be reviewed and changed like any other. Poll studio_get_translation.",
    obj({ ...TRANSLATE_ARGS, confirm: B('Must be true'), confirmCostCredits: N('The paid total the person agreed to (credits)'), idempotencyKey: S('Optional: one id you make for this confirmed start; the same call again with it starts and charges nothing new') }, ['projectId', 'targets', 'confirm']),
    OUTSIDE,
  ),
  tool(
    'studio_get_translation',
    'products.read',
    'Status of one translation (queued, submitting, translating, importing, done, failed) with progress and the new project id when done; or every translation of a project with projectId.',
    obj({ translationId: S('Translation id'), projectId: PROJECT_ID }),
    READ,
  ),
];
