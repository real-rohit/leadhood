/**
 * Social account + template video tools — LinkedIn / YouTube / Facebook / Instagram connections
 * (Social Media → Settings) and the template videos of the marketing library.
 * Dispatched by McpSocialAccountsExecutor; same permission (manage_marketing) and the same
 * owner/admin checks as the web pages. Connecting an account needs a browser sign-in, so it is
 * not here: the owner connects in Social Media → Settings.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';
import { VIDEO_ASPECTS, VIDEO_LOOKS, VIDEO_TEMPLATES } from '../videos/video-plan.util.js';

const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const B = (description: string) => ({ type: 'boolean', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const READ = { openWorldHint: false, readOnlyHint: true, destructiveHint: false };
const LIVE_READ = { openWorldHint: true, readOnlyHint: true, destructiveHint: false };
const WRITE = { openWorldHint: true, readOnlyHint: false, destructiveHint: false };
const DESTRUCTIVE = { openWorldHint: true, readOnlyHint: false, destructiveHint: true };

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

export const MCP_SOCIAL_ACCOUNT_TOOLS: McpToolDef[] = [
  tool(
    'social_list_accounts',
    'products.read',
    'Connected LinkedIn and YouTube accounts (connected or expired) plus, per provider, whether Connect is set up (the org\'s own app or Leadhood\'s, company pages / personal profile, YouTube privacy and daily upload limit). Secrets are never returned. Connecting an account needs a browser sign-in: tell the owner to use Social Media → Settings.',
    obj({}),
    READ,
  ),
  tool(
    'social_get_meta_status',
    'products.read',
    'Whether Facebook + Instagram login is available on this server (Meta app configured, public app id, Graph version, login scopes). Connecting Pages and Instagram needs the Meta login popup: tell the owner to use Social Media → Settings.',
    obj({}),
    READ,
  ),
  tool(
    'social_get_setup_status',
    'settings.read',
    'Owner checklist for social media: which keys are set (never their values), connected Facebook Pages / Instagram / LinkedIn / YouTube accounts and whether Meta events (comments, messages) are arriving. Fix missing items in Social Media → Settings.',
    obj({}),
    READ,
  ),
  tool(
    'social_check_meta_live',
    'settings.read',
    'Owner/admin only: asks Meta about each connected Facebook Page and Instagram account right now (token still valid, granted permissions, webhook fields). Changes nothing.',
    obj({}),
    LIVE_READ,
  ),
  tool(
    'social_save_oauth_app',
    'settings.write',
    'Owner/admin only: save the org\'s own LinkedIn or Google (YouTube) app keys from the developer console. The keys are checked with the provider first. clientSecret is write-only (never returned); leave it out to keep the saved one for the same clientId. A new clientId expires accounts connected with the old app, so they must reconnect. For linkedin always give both linkedinPersonal and linkedinPages (true or false), at least one true. Confirm with the owner first.',
    obj(
      {
        provider: { type: 'string', enum: ['linkedin', 'youtube'], description: 'linkedin or youtube (Google)' },
        clientId: S('Client ID from the developer console (max 255 characters)'),
        clientSecret: S('Client Secret (max 512 characters); optional when the clientId is unchanged'),
        linkedinPersonal: B('LinkedIn only: the app has Share on LinkedIn (post as a person)'),
        linkedinPages: B('LinkedIn only: the app has Community Management (post as a company page)'),
      },
      ['provider', 'clientId'],
    ),
    WRITE,
  ),
  tool(
    'social_remove_oauth_app',
    'settings.write',
    'Owner/admin only: delete the org\'s own LinkedIn or Google (YouTube) app keys. Accounts connected through that app are marked expired and must reconnect. Confirm with the owner first, then call with confirm=true.',
    obj(
      {
        provider: { type: 'string', enum: ['linkedin', 'youtube'] },
        confirm: B('Must be true'),
      },
      ['provider', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'social_disconnect_account',
    'settings.write',
    'Owner/admin only: disconnect a LinkedIn or YouTube account (accountId from social_list_accounts). Its tokens are removed and scheduled posts to it stop until it is connected again in Social Media → Settings. Confirm with the owner first, then call with confirm=true.',
    obj(
      {
        accountId: S('Social account id (UUID)'),
        confirm: B('Must be true'),
      },
      ['accountId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'social_disconnect_meta_account',
    'settings.write',
    'Owner/admin only: remove a connected Facebook Page (channel facebook, id from list_messenger_instances) or Instagram account (channel instagram, id from list_instagram_instances). Its messages, comments and posting stop until it is connected again in Social Media → Settings. For Instagram this permanently deletes the account\'s saved daily insights and synced posts; reconnecting starts with no history. Tell the owner this and confirm first, then call with confirm=true.',
    obj(
      {
        channel: { type: 'string', enum: ['facebook', 'instagram'] },
        id: S('Connected Page / Instagram account id (UUID)'),
        confirm: B('Must be true'),
      },
      ['channel', 'id', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'get_meta_connection',
    'settings.read',
    'The org\'s one Meta connection (Social Media → Settings → Connect Meta): status (not_connected / connected / expiring / invalid), needsReconnect, days left, granted and missing permissions, the business, and the chosen assets with names (Pages, Instagram accounts, ad accounts, WhatsApp accounts + numbers, catalogs, datasets). Tokens are never returned. Connecting or reconnecting needs the Meta sign-in popup: tell the owner to use Social Media → Settings → Connect Meta.',
    obj({}),
    READ,
  ),
  tool(
    'check_meta_connection',
    'settings.read',
    'Owner/admin only: asks Meta right now whether the saved Meta sign-in still works and saves the answer (status, expiry, permissions). Changes nothing at Meta. Returns the same shape as get_meta_connection.',
    obj({}),
    LIVE_READ,
  ),
  tool(
    'update_meta_connection_assets',
    'settings.write',
    'Owner/admin only: change which assets the Meta connection uses, among those the last sign-in found. adAccounts / catalogs / datasets are full lists of ids to use (the first ad account is the one Meta Ads syncs, the first catalog is the product catalog, the first dataset fills an empty Conversions API dataset); leave a list out to keep it. removePages / removeWhatsappAccounts take ids off the connection (their inbox channels stay in their own settings). A new Page, Instagram account or WhatsApp number needs the sign-in again in Social Media → Settings. Show the owner the change first.',
    obj({
      adAccounts: { type: 'array', items: { type: 'string' }, description: 'Ad account ids (act_…) to use; first = main' },
      catalogs: { type: 'array', items: { type: 'string' }, description: 'Catalog ids to use; first = main' },
      datasets: { type: 'array', items: { type: 'string' }, description: 'Dataset (pixel) ids to use; first = main' },
      removePages: { type: 'array', items: { type: 'string' }, description: 'Page ids to take off the connection' },
      removeWhatsappAccounts: { type: 'array', items: { type: 'string' }, description: 'WhatsApp account (WABA) ids to take off the connection' },
    }),
    WRITE,
  ),
  tool(
    'disconnect_meta_connection',
    'settings.write',
    'Owner/admin only: forget the org\'s Meta sign-in. Its token is deleted; ads sync, lead forms, catalog and Conversions API stop unless a token is saved in Meta Ads settings, and Pages / WhatsApp numbers fall back to their own saved tokens. Nothing is removed at Meta and inbox channels stay listed. Tell the owner this and confirm first, then call with confirm=true.',
    obj({ confirm: B('Must be true') }, ['confirm']),
    DESTRUCTIVE,
  ),
  tool(
    'template_video_list',
    'products.read',
    'The last 50 videos (template videos and HeyGen avatar videos): template, aspect, options, status (queued / rendering / done / failed), error, length, and the finished file\'s link in Marketing Materials.',
    obj({}),
    READ,
  ),
  tool(
    'template_video_create',
    'products.write',
    'Render a short marketing video from a template with the org\'s own products, photos and brand: template (template_video_templates lists each one\'s inputs: product_spotlight, new_arrivals, testimonial, offer, showcase, catalogue, before_after), aspect 9:16 | 1:1 | 4:5 | 16:9, and optional options (productIds from search_products, materialIds from list_marketing_materials, headline, text, ctaText, secondsPerScene 2–5, look marble_luxe | bold_pop | clean_white | earth_stone | showroom_night | my_brand (ready-made design: colours, style and transition; unset = the org\'s Video design setting picks one, rotating by default), style bold | elegant | minimal and transition wipe | slide | zoom | fade | mix, showPrice, showLogo, outro end card; unset booleans = true). Animated (HyperFrames) on the org\'s own server, free. Queued and rendered in the background (up to 30 a day); the MP4 lands in Marketing Materials. Nothing is posted. Check progress with template_video_list.',
    obj(
      {
        template: { type: 'string', enum: [...VIDEO_TEMPLATES] },
        aspect: { type: 'string', enum: [...VIDEO_ASPECTS] },
        options: obj({
          productIds: { type: 'array', items: { type: 'string' }, description: 'Product ids (UUIDs), up to 10' },
          materialIds: { type: 'array', items: { type: 'string' }, description: 'Marketing material ids (UUIDs), up to 10' },
          headline: S('Headline (max 120 characters)'),
          text: S('Body text (max 200 characters)'),
          ctaText: S('Call to action (max 40 characters)'),
          secondsPerScene: N('Seconds per scene, 2 to 5'),
          look: { type: 'string', enum: [...VIDEO_LOOKS], description: "Ready-made design; unset = the org's Video design setting" },
        }),
      },
      ['template', 'aspect'],
    ),
    WRITE,
  ),
  tool(
    'get_video_music',
    'products.read',
    'Product video music (Social Media → Videos → Video design → Music): on/off, volume (0.05–1), the org\'s tracks (name, looks each suits, seconds, source upload/openverse/freesound, license, creator, page), the mood searches, and whether a Freesound key is saved. Every new product video gets a track for its look, looped and faded.',
    obj({}),
    READ,
  ),
  tool(
    'search_video_music',
    'products.read',
    'Search free CC0 / public-domain music (Openverse; Freesound too when its key is saved) for product videos, e.g. "elegant piano", "upbeat background music", "indian sitar". Returns title, creator, license, seconds, previewUrl, pageUrl. Add one with add_video_music_track.',
    obj({ query: S('What to search for') }, ['query']),
    READ,
  ),
  tool(
    'add_video_music_track',
    'products.write',
    'Owner/admin: add a CC0 / public-domain track from search_video_music to the org\'s video music (fetched once and kept). looks = which looks it suits (empty = any). Or starter=true to add one matching track per look in one go.',
    obj({
      starter: B('Add one track per look instead of a single track'),
      previewUrl: S('previewUrl from search_video_music'),
      title: S('Track title'),
      creator: S('Creator'),
      license: S('cc0 or pdm'),
      pageUrl: S('Track page'),
      source: S('openverse or freesound'),
      looks: { type: 'array', items: { type: 'string' }, description: 'Look ids the track suits' },
    }),
    WRITE,
  ),
  tool(
    'update_video_music',
    'products.write',
    'Owner/admin: music on/off, volume 0.05–1, a track\'s looks (trackLooks { trackId: [look ids] }), or remove a track (removeTrackId). Fields left out stay.',
    obj({
      enabled: B('Music in new product videos'),
      volume: N('0.05–1'),
      trackLooks: { type: 'object', description: '{ trackId: [look ids] }', additionalProperties: true },
      removeTrackId: S('Track id to remove'),
    }),
    WRITE,
  ),
  tool(
    'get_video_design_settings',
    'products.read',
    'Product video design (looks): which ready-made looks the org uses (marble_luxe, bold_pop, clean_white, earth_stone, showroom_night, my_brand), mode smart (default: offer / new stock → bold_pop, Italian marble → marble_luxe, granite → earth_stone, catalogue → clean_white, review / project → showroom_night; no match → next in rotation), rotate (each automatic video takes the next look) or single (always singleLook), the "My brand" colours, and every look\'s colours (swatches). Same as Social Media → Videos → Video design.',
    obj({}),
    READ,
  ),
  tool(
    'update_video_design_settings',
    'products.write',
    'Change the product video design. Owner/admin. Only the fields you send change. looks: list of look ids to use (at least one); mode: smart | rotate | single; singleLook: the look for every video when mode is single; brandBg1 / brandBg2 / brandAccent: "My brand" colours as #rrggbb (null = website brand colours, toned down); logoCardColor (#rrggbb, default #ffffff) and logoCardTransparency 0–100 (default 100 = no card behind the logo, the logo as it is).',
    obj({
      looks: { type: 'array', items: { type: 'string', enum: [...VIDEO_LOOKS] } },
      mode: { type: 'string', enum: ['smart', 'rotate', 'single'] },
      singleLook: { type: ['string', 'null'], enum: [...VIDEO_LOOKS, null] },
      brandBg1: { type: ['string', 'null'] },
      brandBg2: { type: ['string', 'null'] },
      brandAccent: { type: ['string', 'null'] },
      logoCardColor: { type: 'string', description: 'Card colour behind the logo, #rrggbb' },
      logoCardTransparency: { type: 'number', description: '0–100, 100 = no card (default)' },
      ctaWhatsappNumber: { type: ['string', 'null'], description: 'WhatsApp number on the video end card, with country code (null = owner\'s connected number, then the website\'s)' },
    }),
    WRITE,
  ),
  tool(
    'template_video_templates',
    'products.read',
    'The template video kinds and what each needs: inputs (products, photos, headline, text, ctaText, secondsPerScene, showPrice), how many products/photos, where content comes from when nothing is picked, allowed aspects, styles and transitions. Call before template_video_create.',
    obj({}),
    READ,
  ),
  tool(
    'template_video_preview',
    'products.read',
    'Plan a template video without making it: returns its length, size and the scenes (kind, title, start, seconds) so you can check it with the owner before template_video_create. Same arguments as template_video_create. Free, nothing is queued.',
    obj(
      {
        template: { type: 'string', enum: [...VIDEO_TEMPLATES] },
        aspect: { type: 'string', enum: [...VIDEO_ASPECTS] },
        options: { type: 'object', description: 'Same options as template_video_create' },
      },
      ['template', 'aspect'],
    ),
    READ,
  ),
  tool(
    'template_video_regenerate',
    'products.write',
    'Make a template video again with today\'s settings (look, logo, music, CTA WhatsApp number): videoId for one video, or all=true with confirm=true for every older finished product video still in the library (as far as today\'s video limit allows; owner/admin). When a remake is done the old file leaves automatic picks (Status, posts); the old record stays. Confirm with the owner first.',
    obj({ videoId: S('Video id (UUID) from template_video_list'), all: B('Remake every older product video'), confirm: B('Must be true with all') }),
    WRITE,
  ),
  tool(
    'template_video_retry',
    'products.write',
    'Render a failed template video again (videoId from template_video_list). HeyGen avatar videos can\'t be retried here; make a new one with create_heygen_video.',
    obj({ videoId: S('Video id (UUID)') }, ['videoId']),
    WRITE,
  ),
  tool(
    'template_video_delete',
    'products.write',
    'Delete a template video record (videoId from template_video_list). HeyGen avatar videos stay on record for the monthly limit; remove their file from Marketing Materials instead. Confirm with the owner first, then call with confirm=true.',
    obj(
      {
        videoId: S('Video id (UUID)'),
        confirm: B('Must be true'),
      },
      ['videoId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
];
