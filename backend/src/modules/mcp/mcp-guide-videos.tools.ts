/**
 * "How it works" guide videos (platform-wide tutorials per feature, platform and language).
 * Dispatched by McpGuideVideosExecutor (mcp-guide-videos.executor.ts). Everyone can list;
 * the write tools are for Leadhood Super Admins only (hidden from other connections).
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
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

const FEATURE_KEY = S(
  'Page key from the web MCP hints (e.g. video-studio, leads, inbox) for platform=web, or the app screen key (e.g. app.video-studio) for platform=app',
);
const PLATFORM = S('web (recorded on the web dashboard) or app (recorded in the phone app)');
const LANGUAGE = S(
  'One of: english, hindi, hinglish, russian, chinese, vietnamese, arabic, turkish, spanish, portuguese, french, indonesian',
);
const VIDEO_ID = S('Guide video id from list_guide_videos');
const FIELDS = {
  title: S('Short title shown in the chapter list (up to 160 characters), in the video language'),
  description: S('One or two sentences on what the video shows, in the video language'),
  chapter: S('Chapter slug: overview, create, edit, delete, share, settings, tips (or another short lower-case word)'),
  sortOrder: N('Position in the list (lower first; omit to put it last)'),
  durationSeconds: N('Video length in seconds'),
  videoKey: S('storageKey from create_guide_video_upload after the PUT succeeded'),
  videoUrl: S('Or: a direct https link to the MP4 (copied into our storage, up to 100 MB)'),
  posterKey: S('storageKey of an uploaded poster image (kind=poster)'),
  posterUrl: S('Or: a direct https link to the poster image'),
};

/** Visible to every connection. */
export const MCP_GUIDE_VIDEO_READ_TOOLS: McpToolDef[] = [
  tool(
    'list_guide_videos',
    'products.read',
    'The "How it works" tutorial videos. With featureKey: that page\'s videos on the platform in the asked language (falls back to the closest language that has videos, then English) with play links and chapters. Without featureKey: which pages have videos on the platform. Super Admins can pass all=true for every video in every language (to manage them). Free to call.',
    obj({
      featureKey: FEATURE_KEY,
      platform: PLATFORM,
      language: LANGUAGE,
      all: B('Super Admin: list every video (filter with featureKey / platform / language)'),
    }),
    READ,
  ),
];

/** Super Admin only (hidden from other connections). */
export const MCP_GUIDE_VIDEO_ADMIN_TOOLS: McpToolDef[] = [
  tool(
    'create_guide_video_upload',
    'settings.write',
    'Super Admin: a one-hour link to upload a guide video file (kind=video: MP4 / WebM / MOV, up to 500 MB) or its poster image (kind=poster: JPG / PNG / WebP). PUT the raw bytes to uploadUrl with exactly the returned contentType (the result has a ready curl command); if that fails, PUT to apiUploadUrl with Content-Type application/octet-stream (up to 140 MB). Then pass the returned storageKey to add_guide_video or update_guide_video.',
    obj(
      {
        kind: S('video (default) or poster'),
        platform: PLATFORM,
        contentType: S('video/mp4 (default), video/webm, video/quicktime, image/jpeg, image/png or image/webp'),
        sizeBytes: N('File size in bytes (optional, checked against the limit)'),
      },
      ['platform'],
    ),
    WRITE,
  ),
  tool(
    'add_guide_video',
    'settings.write',
    'Super Admin: publish a "How it works" video for one page / screen, platform and language. Members on that page see a How it works button right away. Give the file as videoKey (from create_guide_video_upload) or videoUrl. Show the person the title, page, platform and language first and get a yes; needs confirm=true.',
    obj(
      {
        featureKey: FEATURE_KEY,
        platform: PLATFORM,
        language: LANGUAGE,
        ...FIELDS,
        confirm: B('Must be true'),
      },
      ['featureKey', 'platform', 'language', 'title', 'confirm'],
    ),
    WRITE,
  ),
  tool(
    'update_guide_video',
    'settings.write',
    'Super Admin: change a guide video (title, description, chapter, order, page, language) or replace its file / poster (new videoKey / posterKey from create_guide_video_upload, or posterKey=null to remove the poster). The old file is deleted when no other video uses it. Show the change first; needs confirm=true.',
    obj(
      {
        videoId: VIDEO_ID,
        featureKey: FEATURE_KEY,
        platform: PLATFORM,
        language: LANGUAGE,
        ...FIELDS,
        confirm: B('Must be true'),
      },
      ['videoId', 'confirm'],
    ),
    WRITE,
  ),
  tool(
    'reorder_guide_videos',
    'settings.write',
    'Super Admin: set the order of a page\'s guide videos. items = video ids in the new order (or {id, sortOrder}).',
    obj({ items: { type: 'array', items: {}, description: 'Video ids in order, or {id, sortOrder} objects' } }, ['items']),
    WRITE,
  ),
  tool(
    'delete_guide_video',
    'settings.write',
    'Super Admin: delete a guide video and its file (members stop seeing it at once; cannot be undone). Show which video (title, page, platform, language) and get a yes; needs confirm=true.',
    obj({ videoId: VIDEO_ID, confirm: B('Must be true') }, ['videoId', 'confirm']),
    DESTRUCTIVE,
  ),
];

export const MCP_GUIDE_VIDEO_TOOLS: McpToolDef[] = [
  ...MCP_GUIDE_VIDEO_READ_TOOLS,
  ...MCP_GUIDE_VIDEO_ADMIN_TOOLS,
];
