/**
 * HeyGen avatar video tools — talking-avatar videos on the org's HeyGen account through
 * Settings → Connected Apps (plan credits, never an API key). Dispatched by
 * McpHeygenVideosExecutor; same permission (manage_marketing) and HeyGen "who can make videos".
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });
const STYLES = ['bold_pop', 'clean_line', 'karaoke'];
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

export const MCP_HEYGEN_VIDEO_TOOLS: McpToolDef[] = [
  tool(
    'get_heygen_video_options',
    'products.read',
    'HeyGen avatar videos: the org\'s own avatars (digital twin / photo avatars, own=true) and HeyGen stock avatars, voices (own clones first), remaining HeyGen credits and this month\'s minutes vs the monthly limit. HeyGen must be connected in Settings → Connected Apps.',
    obj({ refresh: B('Read fresh from HeyGen instead of the 5-minute cache') }),
    READ,
  ),
  tool(
    'create_heygen_video',
    'products.write',
    'Make a talking-avatar video on HeyGen: the avatar (lookId from get_heygen_video_options) says the script in the chosen voice (voiceId; empty = the avatar\'s default voice). aspect 9:16 (Reels/Status), 16:9 or 1:1. Uses HeyGen plan credits. Always call with dryRun=true first and confirm the estimated minutes with the owner, then call again with dryRun=false. The finished MP4 lands in Marketing Materials (tag heygen) in a few minutes.',
    obj(
      {
        lookId: S('Avatar look id'),
        voiceId: S('Voice id (optional)'),
        script: S('Exact words the avatar says (max 5000 characters)'),
        aspect: { type: 'string', enum: ['9:16', '16:9', '1:1'] },
        title: S('Video title (optional)'),
        dryRun: B('true = only check length and monthly limit; nothing is made'),
      },
      ['lookId', 'script', 'dryRun'],
    ),
    WRITE,
  ),
  tool(
    'create_heygen_digital_twin',
    'products.write',
    'Make a HeyGen avatar of a real person (digital twin: their face, gestures and voice) from one continuous video of only them talking to the camera: HeyGen takes 15 seconds to 10 minutes, about 2 minutes trains best, at least 720p (1080p best), face in frame the whole time, quiet room, no music. The person must also record HeyGen\'s consent statement on the consent link. videoUrl must be a public https link to the video (in the app the owner can upload it instead: Studio → My avatars → Add an avatar → Video). Owner/admin only; uses one of the HeyGen plan\'s avatar slots. consent=true confirms the person in the video agreed, and consentId (from studio_record_consent: the name of the person, the purpose and a photo / video / voice note of them agreeing) is required. Returns consentUrl: the person in the video must open it within 24 hours and agree, or the twin cannot make videos. Training takes a few hours; the ready avatar then shows in get_heygen_video_options (own=true). Show the owner the name and that it uses a HeyGen avatar slot, and get a clear yes first.',
    obj(
      {
        name: S('Avatar name, e.g. "Ankit showroom"'),
        videoUrl: S('Public https link to the video of the person talking'),
        consent: B('true = the person in the video agreed to be made into an avatar'),
        consentId: S('Consent record id from studio_record_consent'),
      },
      ['name', 'videoUrl', 'consent', 'consentId'],
    ),
    WRITE,
  ),
  tool(
    'list_heygen_digital_twins',
    'products.read',
    'HeyGen digital twins started from Leadhood in the last 60 days: name, when, and the consent link the person in the video must open (it works for 24 hours). Ready twins are listed as own avatars in get_heygen_video_options.',
    obj({}),
    READ,
  ),
  tool(
    'create_heygen_photo_avatar',
    'products.write',
    'Make a real-looking HeyGen photo avatar (HeyGen animates the face and lip-syncs it to any script) from ONE photo of a real person: a clear, front-facing JPEG or PNG portrait, whole head in frame, one person, even light, neutral face, no sunglasses or hat over the forehead, at least 512 px on the shorter side (1000 px+ is sharp). imageUrl must be a public https link to the photo (in the app: Studio → My avatars → Add an avatar → Photo). Owner/admin only; uses one of the HeyGen plan\'s avatar slots. HeyGen keeps no consent record for photo avatars, so consent=true and consentId (from studio_record_consent) are required. The avatar belongs to this organization only. Training takes a few minutes: follow it with list_heygen_photo_avatars; the ready avatar then shows in get_heygen_video_options and studio_list_presenters (own=true). Show the owner the name and photo and get a clear yes first.',
    obj(
      {
        name: S('Avatar name, e.g. "Ankit photo"'),
        imageUrl: S('Public https link to the portrait photo (JPEG or PNG)'),
        consent: B('true = the person in the photo agreed to be made into an avatar'),
        consentId: S('Consent record id from studio_record_consent'),
      },
      ['name', 'imageUrl', 'consent', 'consentId'],
    ),
    WRITE,
  ),
  tool(
    'list_heygen_photo_avatars',
    'products.read',
    'HeyGen photo avatars started from Leadhood in the last 60 days: name, look id, training status (processing | completed | failed, with the reason) and preview image. Ready ones are also listed as own avatars in get_heygen_video_options.',
    obj({}),
    READ,
  ),
  tool(
    'write_heygen_video_script',
    'products.write',
    'AI-written spoken script for a HeyGen avatar video, from the org\'s real data: a product (productId from search_products) and/or the owner\'s idea. language hinglish (default) | hindi | english, seconds 15 | 30 (default) | 60, mentionPrice (default false). Never invents prices or offers; unverifiedNumbers lists any number not found in the data. Runs on the Video scripts AI model (Settings → AI), counts toward the marketing AI budget. Nothing is made on HeyGen — show the script to the owner, then create_heygen_video.',
    obj({
      productId: S('Product id (optional if idea is given)'),
      idea: S('What the video should say, in the owner\'s words (optional if productId is given)'),
      language: { type: 'string', enum: ['hinglish', 'hindi', 'english'] },
      seconds: { type: 'number', enum: [15, 30, 60] },
      mentionPrice: B('Allow the product price in the script'),
      instructions: S('Owner\'s style rules for this script (max 2000 characters), e.g. start with Namaste, never say prices'),
    }),
    WRITE,
  ),
  tool(
    'list_heygen_videos',
    'products.read',
    'Recent HeyGen avatar videos: status (rendering / done / failed), title, length, error, and materialId of the saved video in Marketing Materials. Captioned copies (add_heygen_video_captions) are listed too, with captions = true and sourceVideoId = the HeyGen video they were made from.',
    obj({}),
    READ,
  ),
  tool(
    'add_heygen_video_captions',
    'products.write',
    'Add animated, word-timed captions to a finished HeyGen avatar video (videoId from list_heygen_videos; up to 90 seconds). Free: no HeyGen credits, only a tiny AI audio call (about 1 credit) and 2-3 minutes of server time. Makes a NEW video "<title> (captions)" in Marketing Materials; the original stays. Missing style / position / showLogo come from get_video_caption_settings. text = fix the words shown (default: the script). Returns { id, status: queued }; check progress and the result with list_heygen_videos or template_video_list. Respects the monthly caption limit. New HeyGen videos get captions automatically when automatic captions are on.',
    obj(
      {
        videoId: S('HeyGen video id (the finished one, not a caption copy)'),
        style: { type: 'string', enum: STYLES, description: 'bold_pop = 2-3 words at a time, spoken word pops in the brand colour; clean_line = one line in a dark pill; karaoke = whole sentence, spoken word highlighted' },
        position: { type: 'string', enum: ['bottom', 'middle'] },
        showLogo: B('Show the business logo in the corner'),
        text: S('Caption text if the script needs fixing (max 5000 characters)'),
      },
      ['videoId'],
    ),
    WRITE,
  ),
  tool(
    'get_video_caption_settings',
    'products.read',
    'Animated captions on HeyGen videos: the org\'s defaults (automatic captions on/off, style, position, logo on/off and corner, optional monthly limit) and how many captioned videos were finished this month.',
    obj({}),
    READ,
  ),
  tool(
    'update_video_caption_settings',
    'products.write',
    'Change the caption defaults (same as the Captions tab in Social Media → Videos; owner/admin only). Only the fields given change. monthlyLimit null = no limit, otherwise 1 to 500 captioned videos per month. Show the owner what will change first, then call.',
    obj({
      autoCaptions: B('Add captions automatically to every new HeyGen video'),
      style: { type: 'string', enum: STYLES },
      position: { type: 'string', enum: ['bottom', 'middle'] },
      showLogo: B('Show the logo by default'),
      logoCorner: { type: 'string', enum: ['top_right', 'top_left'] },
      monthlyLimit: { type: ['integer', 'null'], minimum: 1, maximum: 500, description: 'Max captioned videos per month; null removes the limit' },
    }),
    WRITE,
  ),
];
