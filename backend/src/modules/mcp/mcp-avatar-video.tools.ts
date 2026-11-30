/**
 * Video Studio avatar videos over MCP: a stock presenter speaks a script with lip sync, rendered on the
 * org's own server (headless Chromium + ffmpeg, CPU, free) into an MP4 A-roll take with a Timeline v1.
 * Dispatched by McpAvatarVideoExecutor; same permission (manage_marketing) as the web page; needs the
 * Super Admin module videoStudioAvatar.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const READ = {
  openWorldHint: false,
  readOnlyHint: true,
  destructiveHint: false,
};
const WRITE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: false,
};

export const MCP_AVATAR_VIDEO_TOOLS: McpToolDef[] = [
  {
    name: 'get_avatar_video_options',
    scope: 'products.read',
    description:
      'Avatar videos (Video Studio): whether the module is on for this organization, the voice provider and its voices, the stock presenters (avatarId), backgrounds (backgroundId), aspects, qualities and the daily limit. Call before create_avatar_video.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
  {
    name: 'create_avatar_video',
    scope: 'products.write',
    description:
      "Make a presenter video without filming: a stock avatar speaks `script` with lip sync, blinks, head motion and gestures. Rendered on the org's own server (free, no paid avatar API), about 1-2x the video length; returns an id right away. avatarId aarav | priya | rohan | meera | kabir | vikram, backgroundId studio | marble-white | marble-dark | warm | navy | green, aspect 9:16 | 1:1 | 16:9, quality hd | fullhd, voiceId: one of the free sample voices from get_avatar_video_options (a sample hum, no words; paid ElevenLabs voices are refused here because their cost must be confirmed by a person in the web Avatar step). The MP4 lands in storage as an A-roll take with a Timeline v1 (captions from the words) for the Video Studio editor; nothing is posted. Show the script and settings to the user and make it only after they say yes. Check progress with get_avatar_video.",
    inputSchema: {
      type: 'object',
      properties: {
        script: S(
          'What the presenter says (max 3000 characters; short sentences sound best)',
        ),
        avatarId: S('Stock presenter id (default aarav)'),
        backgroundId: S('Background preset id (default studio)'),
        aspect: {
          type: 'string',
          enum: ['9:16', '1:1', '16:9'],
          description: 'Default 9:16',
        },
        quality: {
          type: 'string',
          enum: ['hd', 'fullhd'],
          description: 'hd = 720p (default), fullhd = 1080p',
        },
        voiceId: S(
          'A free sample voice id from get_avatar_video_options (paid voices are refused here)',
        ),
      },
      required: ['script'],
    },
    annotations: WRITE,
  },
  {
    name: 'get_avatar_video',
    scope: 'products.read',
    description:
      'One avatar video by id: status (queued | rendering | done | failed), error, durationMs, the MP4 url and takeKey, and the Timeline v1 (aroll with takeKey, captions) to open in the Video Studio editor. Kept for 14 days.',
    inputSchema: {
      type: 'object',
      properties: {
        id: S('Avatar video id from create_avatar_video or list_avatar_videos'),
      },
      required: ['id'],
    },
    annotations: READ,
  },
  {
    name: 'list_avatar_videos',
    scope: 'products.read',
    description:
      "The organization's latest avatar videos (up to 30, newest first): id, status, avatar, background, aspect, script start, url when done, error when failed.",
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: READ,
  },
];
