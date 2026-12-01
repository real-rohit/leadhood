/**
 * WhatsApp Status planner tools — daily statuses per Evolution number and replies to them.
 * Dispatched by McpWhatsappStatusExecutor; same service and permission (manage_marketing) as
 * Social Media → WhatsApp Status.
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
const WRITE = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

const NUMBER = S('WhatsApp number id (whatsappInstanceId from list_status_plans)');

export const MCP_WHATSAPP_STATUS_TOOLS: McpToolDef[] = [
  tool(
    'list_status_plans',
    'products.read',
    'WhatsApp Status planner: every WhatsApp Web (Evolution) number with its daily plan (on/off, times, days, time zone, material tags, photos/videos, caption mode), last-7-day posted/failed/replies, the org time zone and the Marketing Materials tags you can pick. DoubleTick / Meta numbers cannot post Status.',
    obj({}),
    READ,
  ),
  tool(
    'save_status_plan',
    'products.write',
    'Set a number\'s daily Status plan. Only fields given change. times = "HH:mm" list (max 12, at least 30 min apart; one status each), days = 0 (Sun)…6 (Sat), timezone = IANA name or null for the org zone, materialTags = only Marketing Materials with one of these tags (empty = all active), mediaTypes = ["image","video"], captionMode = none | name | description. Each slot posts the library photo/video this number posted longest ago, to all saved contacts. autoNewStock = new stock first: every product added in the last 48 hours (with a photo, in newStockCategoryIds or any category) gets a branded 9:16 video made automatically, and it takes the next slot. Confirm times and tags with the owner before switching enabled on.',
    obj(
      {
        whatsappInstanceId: NUMBER,
        enabled: B('Switch the daily plan on/off'),
        times: { type: 'array', items: { type: 'string' }, description: 'e.g. ["10:00","14:00","19:30"]' },
        days: { type: 'array', items: { type: 'number' }, description: '0 = Sunday … 6 = Saturday' },
        timezone: S('IANA time zone, e.g. Asia/Kolkata; null = organization zone'),
        materialTags: { type: 'array', items: { type: 'string' }, description: 'Marketing Materials tags to rotate through' },
        mediaTypes: { type: 'array', items: { type: 'string', enum: ['image', 'video'] } },
        captionMode: { type: 'string', enum: ['none', 'name', 'description'] },
        alsoInstagramStory: B('After each status, also post the same photo/video as an Instagram Story (photos or videos; PNG / WebP photos are converted to JPEG)'),
        alsoFacebookStory: B('After each status, also post it as a Facebook Page Story'),
        alsoReels: B('Videos also go up once as a Reel on the connected Instagram and Facebook accounts (9:16, 3–90 s)'),
        prioritizeHeygen: B('true (default) = a HeyGen avatar video made in the last 24 hours takes the next slot before the photo rotation'),
        autoNewStock: B('New stock first: products added in the last 48 hours get an auto-made video that takes the next slot (stays in the rotation afterwards)'),
        newStockCategoryIds: { type: 'array', items: { type: 'string' }, description: 'Only products in these categories (ids from list_categories); empty = every category' },
        newStockCaption: S('Caption of new-stock videos in the owner\'s words; {name}, {category} and {details} (thickness, slab count) are filled in. null = built-in English caption'),
      },
      ['whatsappInstanceId'],
    ),
    WRITE,
  ),
  tool(
    'list_status_posts',
    'products.read',
    'Statuses: upcoming=true for waiting ones (plan slots and hand-added, soonest first), else past ones (posted / failed / skipped, newest first) with reply counts and errors.',
    obj({ whatsappInstanceId: NUMBER, upcoming: B('Waiting statuses instead of past ones'), limit: N('1–200, default 50') }),
    READ,
  ),
  tool(
    'schedule_status_post',
    'products.write',
    'Add one status by hand on a number: a Marketing Materials photo/video (materialId) with an optional caption (text), or a text status (text, optional backgroundColor like #2d6a4f). scheduledAt = ISO time (no offset = org time zone); leave out to post within a minute. Max 20 statuses a day per number. Goes to all saved contacts.',
    obj(
      {
        whatsappInstanceId: NUMBER,
        materialId: S('Marketing material id (photo or video)'),
        text: S('Caption, or the text of a text status'),
        backgroundColor: S('Text status background, #RRGGBB'),
        scheduledAt: S('ISO date-time, e.g. 2026-11-04T10:00:00+05:30; without an offset it is read in the org time zone; empty = now'),
      },
      ['whatsappInstanceId'],
    ),
    WRITE,
  ),
  tool(
    'update_status_post',
    'products.write',
    'Change a waiting status: pick its photo/video (materialId; null = let the plan choose), its caption/text, or (hand-added only) its time.',
    obj(
      {
        statusPostId: S('Status id from list_status_posts'),
        materialId: S('Marketing material id, or null'),
        text: S('Caption / text, or null for the plan caption'),
        scheduledAt: S('New ISO time (hand-added statuses only); without an offset it is read in the org time zone'),
      },
      ['statusPostId'],
    ),
    WRITE,
  ),
  tool(
    'skip_status_post',
    'products.write',
    'Skip one waiting status. A plan slot stays skipped; the plan carries on with the next one.',
    obj({ statusPostId: S('Status id from list_status_posts') }, ['statusPostId']),
    WRITE,
  ),
  tool(
    'publish_status_post_now',
    'products.write',
    'Post one waiting status on WhatsApp right now instead of at its time (the web "Post now"). It goes out to every contact who sees the number\'s status; show it to the user first.',
    obj({ statusPostId: S('Status id from list_status_posts') }, ['statusPostId']),
    WRITE,
  ),
  tool(
    'list_status_replies',
    'products.read',
    'Replies customers sent to our WhatsApp Statuses, newest first: who (phone, name, lead), what they wrote, which status (material) and the conversation id to open the chat.',
    obj({ whatsappInstanceId: NUMBER, statusPostId: S('Only replies to this status'), limit: N('1–200, default 50') }),
    READ,
  ),
];
