/**
 * Video Studio saved avatars over MCP: a member keeps several avatars (a named stock presenter, a
 * selfie or a VRM model), one default each, and picks one per avatar video. Dispatched by
 * McpVideoStudioExecutor; same permission as the app (manage_marketing; a member changes their own
 * avatars, an owner / admin any). Hidden while the org's `videoStudio` or `videoStudioAvatar`
 * module is off. A selfie or VRM avatar is added only in the app (the eye and mouth points are
 * marked in the browser), so the add tool takes stock presenters only.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
const B = (description: string) => ({ type: 'boolean', description });

export const STUDIO_MCP_STOCK_AVATARS = [
  'aarav',
  'priya',
  'rohan',
  'meera',
  'kabir',
  'vikram',
];

const AVATAR_ID = S('A saved avatar id (id in studio_list_avatars)');

export const MCP_STUDIO_AVATAR_TOOLS: McpToolDef[] = [
  {
    name: 'studio_list_avatars',
    scope: 'products.read',
    description:
      "Saved avatars for Studio avatar videos: every member's ready avatars (any member may use them in a video) and the caller's own unfinished ones. Each has id, name, kind (stock = a stock presenter with stockId; photo = a member's selfie; vrm = a 3D model), member (userName), isDefault (each member keeps several, up to 20, and one is their default: an avatar video with no avatar picked opens with it), ready and canManage (the caller may rename, set as default or delete it). mine=true lists only the caller's own avatars. A photo or 3D avatar has consentId (the consent record of the person shown); canTransfer = an owner / admin may move it into their name with studio_transfer_avatar.",
    inputSchema: {
      type: 'object',
      properties: { mine: B("true = only the caller's own avatars") },
      required: [],
    },
    annotations: { openWorldHint: false, readOnlyHint: true, destructiveHint: false },
  },
  {
    name: 'studio_add_avatar',
    scope: 'products.write',
    description:
      "Save another avatar for the caller: a stock presenter (stockId) under a name, e.g. 'Aarav - sales intro'. The caller's first avatar becomes their default. A selfie or VRM avatar is added only in the app (Studio, Avatar step, Save this avatar) because its eye and mouth points are marked in the browser. Nothing is generated or spent. Show the person the name and presenter and get a yes first.",
    inputSchema: {
      type: 'object',
      properties: {
        name: S('Name of the avatar (max 120 characters)'),
        stockId: { type: 'string', enum: STUDIO_MCP_STOCK_AVATARS },
      },
      required: ['name', 'stockId'],
    },
    annotations: { openWorldHint: false, readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'studio_update_avatar',
    scope: 'products.write',
    description:
      "Rename a saved avatar and/or make it that member's default avatar (isDefault: true; only a ready avatar; the member's other avatars stay but are no longer the default). A member can change their own avatar; an owner or admin any. Show the person the change and get a yes first.",
    inputSchema: {
      type: 'object',
      properties: {
        avatarId: AVATAR_ID,
        name: S('New name (max 120 characters)'),
        isDefault: B("true = make it the member's default avatar"),
      },
      required: ['avatarId'],
    },
    annotations: { openWorldHint: false, readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'studio_delete_avatar',
    scope: 'products.write',
    description:
      "Delete a saved avatar: it leaves the list and its photo or model file is deleted (videos already made with it stay). When it was the member's default, their newest other avatar becomes the default. A member can delete their own avatar; an owner or admin any. Needs confirm=true; name the avatar and its member to the person and get a yes first.",
    inputSchema: {
      type: 'object',
      properties: { avatarId: AVATAR_ID, confirm: B('Must be true') },
      required: ['avatarId', 'confirm'],
    },
    annotations: { openWorldHint: false, readOnlyHint: false, destructiveHint: true },
  },
  {
    name: 'studio_set_project_avatar',
    scope: 'products.write',
    description:
      "Pick the avatar of an avatar video (presenter avatar): avatarId of a ready saved avatar from studio_list_avatars (any member's), or a stock presenter stockId; clear=true removes the choice (the video then opens with the member's default avatar). The Avatar step of the web app opens with this avatar; the clip itself is made there. Nothing is generated or spent. Using a colleague's photo avatar shows their face: show the person the avatar and get a yes first.",
    inputSchema: {
      type: 'object',
      properties: {
        projectId: S('Studio project id (from studio_list_projects)'),
        avatarId: AVATAR_ID,
        stockId: { type: 'string', enum: STUDIO_MCP_STOCK_AVATARS },
        clear: B('true = remove the avatar choice'),
      },
      required: ['projectId'],
    },
    annotations: { openWorldHint: false, readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'studio_list_presenters',
    scope: 'products.read',
    description:
      "Presenters for the server-made presenter clip of an avatar video: heygen.connected (the org's HeyGen Connected App is on) and heygen.looks (id, name, imageUrl, videoUrl, gender, own = the account's own avatar) for a real-looking HeyGen presenter, and studio.stockIds / studio.backgrounds for the free Studio cartoon presenter. When HeyGen is not connected, give the person connectPage (Settings → Connected Apps).",
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: { openWorldHint: true, readOnlyHint: true, destructiveHint: false },
  },
  {
    name: 'studio_make_avatar_clip',
    scope: 'products.write',
    description:
      "Make the presenter clip of an avatar video on the server, lip-synced to the project's own narration (its Studio voice reads the script): source heygen = a real-looking HeyGen presenter (lookId from studio_list_presenters; uses the org's HeyGen plan credits, so confirm=true is required; HeyGen takes a few minutes) or source studio = the free Studio cartoon presenter (stockId, optional backgroundId; rendered on the server in about 1-2x the narration length). The clip becomes the video's avatar take; then run studio_process_project: screens cover parts of the talk and the presenter shows between them (hook and call to action included). Check progress with studio_get_avatar_clip. The narration voice costs the usual small TTS amount. Show the person the presenter and the source and get a yes first.",
    inputSchema: {
      type: 'object',
      properties: {
        projectId: S('Studio project id of an avatar video (from studio_list_projects)'),
        source: { type: 'string', enum: ['heygen', 'studio'] },
        lookId: S('HeyGen look id (source heygen), from studio_list_presenters'),
        stockId: { type: 'string', enum: STUDIO_MCP_STOCK_AVATARS },
        backgroundId: {
          type: 'string',
          enum: ['studio', 'marble-white', 'marble-dark', 'warm', 'navy', 'green'],
          description: 'Background of the Studio presenter (source studio)',
        },
        confirm: B('Must be true for source heygen (it spends HeyGen credits)'),
        testSeconds: { type: 'number', enum: [5, 10], description: 'Make only a short test clip of the first 5 or 10 seconds of the script, to check voice and lips cheaply. A test never becomes the video take; studio_get_avatar_clip gives its testUrl.' },
        scenes: {
          type: 'array',
          maxItems: 20,
          description:
            'More than one avatar in the video: runs of script lines in order, each with its own presenter (lines = how many script lines that presenter says; the lines must add up to the script lines). Each scene is its own lip-sync clip (HeyGen scenes each use credits); the clips are joined under one narration. Leave out for one presenter.',
          items: {
            type: 'object',
            properties: {
              lines: { type: 'number', description: 'How many script lines this presenter says' },
              source: { type: 'string', enum: ['heygen', 'studio'] },
              lookId: S('HeyGen look id (source heygen)'),
              stockId: { type: 'string', enum: STUDIO_MCP_STOCK_AVATARS },
              backgroundId: { type: 'string', enum: ['studio', 'marble-white', 'marble-dark', 'warm', 'navy', 'green'] },
            },
            required: ['lines', 'source'],
          },
        },
      },
      required: ['projectId', 'source'],
    },
    annotations: { openWorldHint: true, readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'studio_set_avatar_voice',
    scope: 'products.write',
    description:
      "Which voice an avatar video speaks with: voiceId = a HeyGen voice: the avatar's own voice (default_voice_id of its look, the voice a digital twin was trained on; used by HeyGen by default), another avatar's voice, or any voice from get_heygen_video_options (voices), or null = the Studio AI voice. With the avatar's voice, Listen, the test clip and the full clip are spoken by HeyGen's voice (the org's own HeyGen account, its voice quota). Nothing is made now. Show the person the choice and get a yes first.",
    inputSchema: {
      type: 'object',
      properties: {
        projectId: S('Studio project id of an avatar video'),
        voiceId: { type: ['string', 'null'], description: "HeyGen voice id (the look's default_voice_id, or any voice id from get_heygen_video_options), or null for the AI voice" },
        lookId: S('HeyGen look id the voice belongs to (optional)'),
      },
      required: ['projectId'],
    },
    annotations: { openWorldHint: false, readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'studio_listen_avatar_voice',
    scope: 'products.write',
    description:
      "Listen first, before any lip-sync clip: the avatar video's script read by its voice (pronunciation fixes from the dictionary applied), as audio only. Returns url (a short-lived audio link), durationMs and the word count. Costs the usual small TTS amount, nothing else. Tell the person it costs a little and get a yes first, then play or share the link so they can hear wrong words and fix them.",
    inputSchema: {
      type: 'object',
      properties: { projectId: S('Studio project id of an avatar video') },
      required: ['projectId'],
    },
    annotations: { openWorldHint: true, readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'studio_set_own_voice',
    scope: 'products.write',
    description:
      "When the AI voice says words wrong: use the person's own recording of the script instead. audioUrl = a public https link to an MP3 / M4A / WAV / WebM / Ogg file (25 MB, 3 minutes at most). From then on studio_listen_avatar_voice, the test clip and the full clip use it and the avatar lip-syncs to it. remove=true goes back to the AI voice. Without either, it only says whether a recording is in use. Show the person what will change and get a yes first.",
    inputSchema: {
      type: 'object',
      properties: {
        projectId: S('Studio project id of an avatar video'),
        audioUrl: S('Public https link to the recording'),
        remove: { type: 'boolean', description: 'true = remove the recording and use the AI voice again' },
      },
      required: ['projectId'],
    },
    annotations: { openWorldHint: true, readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'studio_get_avatar_clip',
    scope: 'products.read',
    description:
      'Progress of the presenter clip of an avatar video: status none | queued | voicing (narration) | rendering (Studio presenter) | waiting (HeyGen is making it) | saving | done | failed, with source, lookId / stockId, durationMs and the error in plain English.',
    inputSchema: {
      type: 'object',
      properties: { projectId: S('Studio project id') },
      required: ['projectId'],
    },
    annotations: { openWorldHint: false, readOnlyHint: true, destructiveHint: false },
  },
];

export const STUDIO_AVATAR_TOOL_NAMES = new Set(
  MCP_STUDIO_AVATAR_TOOLS.map((t) => t.name),
);
