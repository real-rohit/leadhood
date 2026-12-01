/**
 * AI + Human Video Studio tools (docs/video-studio/plan.md §8): the AI writes the script, a person
 * records on the web or phone teleprompter, the AI cuts and adds B-roll, a person fixes the
 * timeline, then it renders and goes to posts / WhatsApp Status. Dispatched by
 * McpVideoStudioExecutor; same permission as the app (manage_marketing; org settings owner/admin).
 *
 * Hidden from tools/list and refused while the org's `videoStudio` module is off (Super Admin
 * turns it on with update_org_modules). Recording a take needs the device, so it has no tool.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';

const S = (description: string) => ({ type: 'string', description });
/** Text or null (null = Automatic). */
const NS = (description: string) => ({ type: ['string', 'null'], description });
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'number',
  description,
  ...extra,
});
const obj = (
  properties: Record<string, unknown>,
  required: string[] = [],
  description?: string,
) => ({
  type: 'object',
  properties,
  required,
  ...(description ? { description } : {}),
});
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
/** Spends AI budget or reaches an outside AI service / social account. */
const OUTSIDE = {
  openWorldHint: true,
  readOnlyHint: false,
  destructiveHint: false,
};
const DESTRUCTIVE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: true,
};

const tool = (
  name: string,
  scope: string,
  description: string,
  inputSchema: Record<string, unknown>,
  annotations: Record<string, boolean>,
): McpToolDef => ({ name, scope, description, inputSchema, annotations });

export const STUDIO_MCP_ASPECTS = ['9:16', '1:1', '16:9'];
export const STUDIO_MCP_STATUSES = [
  'draft',
  'ready_to_record',
  'recorded',
  'processing',
  'editing',
  'rendering',
  'rendered',
  'posted',
  'failed',
];
export const STUDIO_MCP_STEPS = [
  'narrate',
  'proxy',
  'transcribe',
  'pick',
  'cut',
  'grade',
  'broll',
  'generate',
  'timeline',
];
export const STUDIO_MCP_TONES = ['friendly', 'expert', 'energetic', 'calm'];
export const STUDIO_MCP_SWAP_KINDS = [
  'product_photo',
  'product_video',
  'showcase',
  'ai_image',
  'ai_video',
  'none',
];
export const STUDIO_MCP_PROVIDERS = [
  // Quality tiers (model = smart_mix | budget | good | best): what customers pick (FR-07).
  'tier',
  'flow',
  'veo',
  'fal',
  'replicate',
  'runway',
  'higgsfield',
  'heygen',
  'mock',
];
export const STUDIO_MCP_CHANNELS = [
  'facebook',
  'instagram',
  'linkedin',
  'youtube',
  'whatsapp_status',
];
export const STUDIO_MCP_PLACEMENTS = ['feed', 'reel', 'story'];
export const STUDIO_MCP_QUALITIES = ['preview', 'final'];
export const STUDIO_MCP_MODES = ['on_camera', 'faceless', 'avatar', 'custom'];
/** Ready-made ways to make a video; pure_ai and custom are mode custom. */
export const STUDIO_MCP_PRESETS = [
  'on_camera',
  'faceless',
  'avatar',
  'pure_ai',
  'custom',
];
export const STUDIO_MCP_PRESENTERS = ['camera', 'avatar', 'none'];
export const STUDIO_MCP_VOICE_SOURCES = [
  'take',
  'ai_voice',
  'veo_audio',
  'music',
  'none',
];
export const STUDIO_MCP_SCENE_SOURCES = [
  'auto',
  'product',
  'ai_video',
  'ai_image',
  'upload',
  'none',
];
/** Brainstorm ideas are made one of these ways. */
export const STUDIO_MCP_BRAINSTORM_MODES = [
  'on_camera',
  'faceless',
  'avatar',
  'pure_ai',
];

/** How a video is made: presenter, voice, scene default and default scene tool. */
const BUILD_FIELDS = {
  presenter: {
    type: 'string',
    enum: STUDIO_MCP_PRESENTERS,
    description:
      'Who is on screen: camera = the person records takes; avatar = an AI avatar; none = scenes only (no presenter)',
  },
  voice: {
    type: 'string',
    enum: STUDIO_MCP_VOICE_SOURCES,
    description:
      "What is heard: take = the person's own take (camera only); ai_voice = an AI voice-over (the Studio's Gemini voice by default, or an ElevenLabs stock voice or a member's clone; avatar and none; pick it with studio_set_project_voice); veo_audio = the AI clips' own sound (Veo native audio); music = background music only; none = silent. veo_audio / music / none need presenter none",
  },
  scenes: {
    type: 'string',
    enum: STUDIO_MCP_SCENE_SOURCES,
    description:
      'Default picture of every scene (script line): auto = the planner picks, product media first; product = product photos / videos; ai_video = an AI clip per scene; ai_image = an AI picture; upload = the person uploads clips; none = nothing. Each scene can override it with brollSlots[].kind and .tool',
  },
  sceneTool: S(
    'Default "Generate with" tool for AI clip scenes: "auto" (the planner picks) or a tool id from studio_list_generate_tools, e.g. flow:<model> (Google Flow in the member\'s Chrome, 0 Leadhood credits) or veo:<model>:text',
  ),
};
export const STUDIO_MCP_TTS_PROVIDERS = ['gemini', 'elevenlabs', 'mock'];

const VOICE_FIELDS = {
  voiceId: S(
    'Voice id from studio_list_tts_voices (a stock voice, or a member clone: then pass its studioVoiceId too)',
  ),
  provider: {
    type: 'string',
    enum: STUDIO_MCP_TTS_PROVIDERS,
    description:
      'Voice provider (default from the Studio settings; mock = dry run only)',
  },
  model: S(
    'Voice model id, e.g. eleven_multilingual_v2 or eleven_flash_v2_5 (default from the Studio settings; see ttsProviders in studio_get_config)',
  ),
  studioVoiceId: S(
    "A member's cloned voice (studioVoiceId in studio_list_tts_voices); its own voice id is used",
  ),
  stability: N('Voice stability, 0 to 1', { minimum: 0, maximum: 1 }),
  similarity: N('Closeness to the original voice, 0 to 1', {
    minimum: 0,
    maximum: 1,
  }),
  speed: N('Speaking speed, 0.7 to 1.2 (1 = normal)', {
    minimum: 0.7,
    maximum: 1.2,
  }),
};

const PROJECT_ID = S('Studio project id (from studio_list_projects)');
const VOICE_ID = S('A member voice id (id in studio_list_voices)');
const SLOT_ID = S(
  'B-roll slot id (script.brollSlots[].id in studio_get_project, e.g. "s3")',
);
const CONFIRM_COST = N(
  'The estimated cost in credits that the person agreed to, exactly as the estimate returned it (totalCredits of studio_estimate_cost, or estimateCredits of a refused call). Needed only when the estimate is above 0.',
  { minimum: 0 },
);
const IDEMPOTENCY_KEY = S(
  'Optional: one id you make for this confirmed run (e.g. a uuid). Sending the same call again with the same id (a retry) starts nothing new and charges nothing again; it returns the run already started.',
);

const SOURCE = obj(
  {
    topic: S('What the video is about (short)'),
    brief: S(
      'The person\'s own words on what to say, e.g. "talk about the new Italian marble arrivals" (max 2000 characters)',
    ),
    productIds: {
      type: 'array',
      items: { type: 'string' },
      maxItems: 5,
      description: 'Products to talk about and show (ids from search_products)',
    },
    offerId: S('A live offer to mention (id from list_marketing_offers)'),
    postIdeaId: S('A post idea to build on (id from social_get_post_ideas)'),
    targetSeconds: N(
      'Target length in seconds (15 to 120; default from the Studio settings)',
      {
        minimum: 15,
        maximum: 120,
      },
    ),
    tone: { type: 'string', enum: STUDIO_MCP_TONES },
  },
  [],
  'What the script is written from. Give at least a topic, a brief or a product.',
);

const SCRIPT = obj(
  {
    title: S('Video title'),
    hook: S('Opening line'),
    lines: {
      type: 'array',
      description:
        'Teleprompter lines in order. Keep the id of a line that stays; a new line gets a new id (e.g. "l9"). Short lines, about 14 words at most.',
      items: obj(
        {
          id: S('Stable line id, e.g. "l1"'),
          text: S('What the person says'),
          role: { type: 'string', enum: ['hook', 'body', 'cta'] },
          estSeconds: N('Estimated seconds to say it'),
        },
        ['id', 'text'],
      ),
    },
    brollSlots: {
      type: 'array',
      description:
        'What is shown over which line. kind none = keep the person on screen.',
      items: obj(
        {
          id: S('Stable slot id, e.g. "s1"'),
          lineId: S('The line it sits over'),
          kind: {
            type: 'string',
            enum: [
              'product_photo',
              'product_video',
              'ai_video',
              'ai_image',
              'stock',
              'showcase',
              'none',
            ],
          },
          description: S(
            'What to show (also the AI image / video prompt seed)',
          ),
          productId: S('Product whose photos or video are used'),
          tool: S(
            'This scene\'s own "Generate with" pick (a tool id from studio_list_generate_tools: own_media, ai_image, import_file, flow:<model>, veo:<model>:<mode>, <provider>:<model>). It sets the scene\'s kind; leave it out for the project default',
          ),
          startPct: N('Where it starts in the line, 0 to 1', {
            minimum: 0,
            maximum: 1,
          }),
          endPct: N('Where it ends in the line, 0 to 1', {
            minimum: 0,
            maximum: 1,
          }),
        },
        ['id', 'lineId', 'kind'],
      ),
    },
    cta: S('Closing call to action'),
    ctaButton: S(
      'End card button text: 1 to 3 words, at most 24 characters (e.g. "Try it free")',
    ),
    hashtags: { type: 'array', items: { type: 'string' }, maxItems: 30 },
    language: S('Script language code, e.g. en, hi, hinglish'),
  },
  ['lines'],
  'The whole script as it should be saved (read it with studio_get_project, change it, send it all back).',
);

const SETTINGS = obj(
  {
    defaultAspect: { type: 'string', enum: STUDIO_MCP_ASPECTS },
    defaultLook: {
      type: 'string',
      enum: ['auto', 'natural', 'warm', 'cool', 'vivid', 'cinematic', 'mono'],
    },
    lookIntensity: N('Colour look strength, 0 to 1', {
      minimum: 0,
      maximum: 1,
    }),
    targetSeconds: N('Default script length in seconds', {
      minimum: 15,
      maximum: 120,
    }),
    language: S('Default script language code, e.g. en, hi, hinglish'),
    maxTakes: { type: 'integer', enum: [1, 2, 3] },
    teleprompter: obj({
      speed: N('Scroll speed multiplier'),
      fontSize: N('Font size in px'),
      mirror: B('Mirror the text'),
      voiceFollow: B('Scroll with the voice'),
      countdown: N('Countdown seconds before recording'),
    }),
    autoCut: obj({
      fillers: B('Cut filler words'),
      silences: B('Cut long silences'),
      maxSilenceSec: N('Longest silence kept, in seconds'),
      aggressiveness: { type: 'string', enum: ['gentle', 'normal', 'tight'] },
    }),
    broll: obj({
      productMedia: B("Use the org's product photos and videos"),
      showcase: B('Make product showcase clips'),
      aiImages: B('Allow AI images (small AI cost each)'),
      aiVideo: B('Allow AI video clips (paid per second; off by default)'),
      videoProvider: {
        type: 'string',
        enum: STUDIO_MCP_PROVIDERS,
        description:
          'AI video provider (from studio_list_video_providers; must be available)',
      },
      videoModel: S(
        'AI video model id of that provider (from studio_list_video_providers)',
      ),
      maxAiVideoClips: N('Most AI video clips in one video'),
      maxAiVideoCreditsPerVideo: N(
        'Most credits spent on AI video clips in one video',
      ),
      defaultTransition: {
        type: 'string',
        enum: ['cut', 'fade', 'slide', 'zoom'],
      },
    }),
    captions: B('Burn in captions'),
    captionStyleId: S('Caption style id'),
    captionScript: {
      type: 'string',
      enum: ['auto', 'roman', 'native'],
      description:
        'How Hindi / Hinglish captions are written: auto (as heard, default), roman (Hinglish in Roman letters: "aur asli kaam") or native (Hindi words in Devanagari, English words stay Roman)',
    },
    music: B('Add background music'),
    endCard: B('Add the end card'),
    logo: B('Show the logo'),
    autoDraftPost: B('Make a social post draft after the final render'),
    keepRawTakesDays: N('Days the raw takes are kept before clean-up'),
    models: obj({
      script: NS('Model id for writing scripts and post captions (claude-…, gemini-… or gpt-…), or null for Automatic (recommended)'),
      planning: NS('Model id for planning: take pick, B-roll plan, edits and QA, or null for Automatic'),
      timings: NS('Gemini model id that hears the words of takes and narration (caption timings), or null for Automatic'),
      image: NS('Gemini image model id for AI images (gemini-…image…), or null for Automatic'),
    }),
    faceless: {
      type: 'object',
      description:
        'Faceless (voice-over) defaults: enabled, ttsProvider, ttsModel, stockVoiceId, preferClonedVoice, aiVideo, voiceSampleMinSeconds, voiceSampleMaxSeconds',
    },
    polish: {
      type: 'object',
      description:
        'Caption animation and polish: animatedCaptions, captionOptions { presetId, fontFamily, fontSizePct, fontWeight, position, safeArea, textColor, highlightColor, strokeColor, strokeWidth, shadow, uppercase, maxWordsPerLine, speed }, aiKeywordEmphasis, emojiEmphasis, brollTransitions, punchIns, lowerThirds, endCard, sfxOnTransitions, sfxVolume',
    },
  },
  [],
  'Only the keys to change (nested keys too); everything not sent stays as saved.',
);

export const MCP_VIDEO_STUDIO_TOOLS: McpToolDef[] = [
  tool(
    'studio_list_caption_styles',
    'products.read',
    'The caption style catalog of Video Studio: 22 animation families (word pop, karaoke, bounce, typewriter, glitch, 3D flip, wave, underline sweep, outline pop and more) in 10 colour looks (classic, sunset, electric, lime, candy, gold, mint, coral, mono, paper) = 220 styles. A style id is the family (pop) or family__look (pop__sunset). Filter with family and/or look. Use an id as captions.styleId in studio_update_timeline, or as polish.captionPreset in studio_update_settings. The web picker shows a live preview of each. Free to call.',
    obj({ family: S('Animation family id, e.g. glitch'), look: S('Colour look id, e.g. sunset') }),
    READ,
  ),
  tool(
    'studio_get_config',
    'products.read',
    'AI + Human Video Studio: whether it is on for this organization, the org defaults (aspect, look, script length, teleprompter, auto-cut, B-roll sources, AI video provider / model and its per-video caps, captions, music, end card, faceless and polish), whether this member may change them (owner/admin), whether an AI video provider is ready, and whether the server is in dry-run mode (no paid AI). Start here.',
    obj({}),
    READ,
  ),
  tool(
    'studio_list_ai_models',
    'products.read',
    'The AI model of each Video Studio job (script writing, planning, word timings, AI images, and the narration voice): the models this organization can pick now, the saved pick (null = Automatic), what Automatic runs on today, and the estimated credits of one typical job per model (a script, planning one video, one minute of recording, one image, one minute of narration). Automatic is recommended: when Google retires a model, the next live model takes over by itself (a pick falls back the same way). Change a pick with studio_update_settings { settings: { models: { <job>: <model id or null> } } }; the voice is faceless.ttsModel. Free to call.',
    obj({}),
    READ,
  ),
  tool(
    'studio_update_settings',
    'products.write',
    'Change the Video Studio defaults for the organization (same as Social Media → Studio → Settings; owner/admin only). Send only the keys that change inside settings; nothing else is touched. Turning on broll.aiVideo or raising broll.maxAiVideoClips / broll.maxAiVideoCreditsPerVideo lets later videos spend AI credits on AI clips, and broll.videoProvider / videoModel must come from studio_list_video_providers. Read studio_get_config, show the person exactly what will change and get a yes before calling.',
    obj({ settings: SETTINGS }, ['settings']),
    WRITE,
  ),
  tool(
    'studio_list_projects',
    'products.read',
    'Video Studio projects, newest first: id, title, status (draft → ready_to_record → recorded → processing → editing → rendering → rendered → posted, or failed), current step and progress, aspect, and the finished video when there is one. Filter with status.',
    obj({ status: { type: 'string', enum: STUDIO_MCP_STATUSES } }),
    READ,
  ),
  tool(
    'studio_create_project',
    'products.write',
    "Start a new Studio video (a draft; nothing is recorded, generated or posted). source says what the video is about: topic, brief, productIds (from search_products), offerId, postIdeaId, targetSeconds, tone. aspect 9:16 (Reels / Status, default), 1:1 or 16:9. mode is fixed once the project is made: on_camera (default) = a person records takes on the web or phone; faceless = no camera, an AI voice (a stock voice or a member's own cloned voice) reads the script over the product photos of the org (AI clips only when the faceless settings allow them), cheaper than heavy AI video; avatar = an avatar presenter speaks the script (the clip is made in the Avatar step of the web app). preset pure_ai = no presenter, an AI clip for every scene (Google Flow in the member's Chrome is free in Leadhood credits; Veo and other providers spend credits only when AI clips are on), with an AI voice; build changes the presenter, voice (AI voice, Veo native audio, music only, none) or scene default (custom). For faceless / pure_ai / an AI voice, voice picks the voice now (else it can be set later with studio_set_project_voice, or the Studio defaults are used). Next: studio_write_script.",
    obj(
      {
        title: S(
          'Project title (optional; the script title is used otherwise)',
        ),
        aspect: { type: 'string', enum: STUDIO_MCP_ASPECTS },
        mode: {
          type: 'string',
          enum: STUDIO_MCP_MODES,
          description:
            'on_camera (default) = a person records takes; faceless = AI voice-over with B-roll only; avatar = an avatar speaks; custom = the build choices decide. Prefer preset',
        },
        preset: {
          type: 'string',
          enum: STUDIO_MCP_PRESETS,
          description:
            'A ready-made start (wins over mode): on_camera, faceless, avatar, pure_ai (no presenter, an AI clip for every scene, AI voice) or custom',
        },
        build: obj(
          BUILD_FIELDS,
          [],
          'Custom choices laid over the preset (presenter, voice, scenes, sceneTool); any change from an old preset makes the video custom',
        ),
        voice: obj(
          VOICE_FIELDS,
          [],
          'Faceless / avatar only: the voice (same fields as studio_set_project_voice)',
        ),
        language: S(
          'Script language code, e.g. en, hi, hinglish (default from the Studio settings)',
        ),
        source: SOURCE,
      },
      ['source'],
    ),
    WRITE,
  ),
  tool(
    'studio_get_project',
    'products.read',
    'One Studio project in full: the script (lines and B-roll slots), status / step / progress and any error, the takes the person recorded (status, length, score, speech-to-text record in checks.stt; recording itself happens only on the web or phone), issues (the error cards the screen shows: code, step, take or scene, message and developer detail; tell the person exactly these), the B-roll assets (kind, status, provider, cost, dry-run) and the Timeline v1 edit (A-roll cuts, B-roll, captions, look, audio, overlays; times in milliseconds).',
    obj({ projectId: PROJECT_ID }, ['projectId']),
    READ,
  ),
  tool(
    'studio_get_activity',
    'products.read',
    'Live feed of a Studio video that is being made (the page the app opens after "Make my video"): every step of the AI edit and the render in order (key = the step or render phase, its time in seconds, done / running / failed), the pictures and clips it made or picked with a thumbnail link, the new background, the music, then done or failed with the error. Also the skill(s) the video is made with (skills: id, name), the overall %, the stage and the seconds since the start. Use it to tell the person what is happening now and how long each part took.',
    obj({ projectId: PROJECT_ID }, ['projectId']),
    READ,
  ),
  tool(
    'studio_write_script',
    'products.write',
    "AI writes the teleprompter script for a project from the org's real data (products, offers, the brief): a hook, short lines, a call to action, hashtags and where B-roll goes. It replaces the current script, so ask first when the person has edited it. Never invents prices or offers. Uses the Video Studio script AI model and counts toward the marketing AI budget (a small text call). Give source to change what it is written from; omit it to reuse the project's source. Show the script to the person; they approve and record it in the app.",
    obj({ projectId: PROJECT_ID, source: SOURCE }, ['projectId']),
    OUTSIDE,
  ),
  tool(
    'studio_update_project',
    'products.write',
    'Rename a Studio video, change its shape (aspect 9:16 for Reels / Status, 1:1, or 16:9 for YouTube / landscape) or the language it is spoken in (en, hi, hinglish: speech-to-text, captions and the AI voice follow it; a saved Hinglish script switches an English project by itself), or how its Hindi / Hinglish captions are written (captionScript: auto = as heard, roman = Hinglish in Roman letters, native = Hindi words in Devanagari; same words and timing, the next render shows it, a few credits once for new words). For captions in another language, translate the video with studio_translate_video. Changing the aspect re-frames the existing edit (captions and scenes follow); render it again afterwards. After a language change of a recorded video, run the AI edit again from the transcribe step. Show the person the change and get a yes.',
    obj(
      {
        projectId: PROJECT_ID,
        title: S('New title'),
        aspect: { type: 'string', enum: STUDIO_MCP_ASPECTS },
        language: S('Language the video is spoken in: en, hi or hinglish'),
        captionScript: {
          type: 'string',
          enum: ['auto', 'roman', 'native'],
          description:
            'Caption writing of this video: auto (as heard), roman (Hinglish in Roman letters) or native (Hindi in Devanagari)',
        },
      },
      ['projectId'],
    ),
    WRITE,
  ),
  tool(
    'studio_keep_take',
    'products.write',
    'Keep a recorded take as it is although its error card warns about it ("Keep anyway"): what = landscape (a sideways take in a 9:16 video; the sides are cut off in the reel) or low_audio (very quiet sound). The card (TAKE_LANDSCAPE / TAKE_LOW_AUDIO in issues of studio_get_project) stops showing. Tell the person what the warning means and get a yes first; recording again is usually better.',
    obj(
      {
        takeId: S('Take id (takes[].id in studio_get_project)'),
        what: { type: 'string', enum: ['landscape', 'low_audio'] },
      },
      ['takeId', 'what'],
    ),
    WRITE,
  ),
  tool(
    'studio_update_script',
    'products.write',
    "Edit a project's script by hand, and optionally approve it. script is the whole script (read it with studio_get_project, change it, send it all back; keep the ids of lines and slots that stay). approve=true marks it ready to record. Show the person the changed lines first and get a yes. Changing the script after takes were recorded means the AI edit must run again.",
    obj(
      {
        projectId: PROJECT_ID,
        script: SCRIPT,
        approve: B(
          'true = the script is final and the project is ready to record',
        ),
      },
      ['projectId'],
    ),
    WRITE,
  ),
  tool(
    'studio_estimate_cost',
    'products.read',
    'What the AI edit of a project would cost before anything is made: the AI video provider and model, how many AI clips and AI images are planned, their cost in credits (aiVideoCredits, imageCredits), for faceless videos the narration voice cost (ttsCredits for ttsChars characters) and the total (totalCredits), the per-video cap (capCredits, withinCap) and notes. In dry-run mode (see studio_get_config) nothing is really spent. Free to call. Always call this and show the person the total before studio_process_project or studio_regenerate_broll.',
    obj({ projectId: PROJECT_ID }, ['projectId']),
    READ,
  ),
  tool(
    'studio_list_video_providers',
    'products.read',
    'The AI clip quality tiers for Studio B-roll, as provider tier with one model per tier: smart_mix (Smart Mix), budget (Low price), good (Good quality), best (Best quality). Each says whether this organization can use it now and its price per second, clip lengths and aspects. Leadhood runs each clip on the engines a Super Admin set for that tier and switches to another engine of the same tier when one fails; the person pays the tier price. Use provider tier and the tier id as the model in studio_update_settings and studio_regenerate_broll. Prices are estimates; the exact amount comes from studio_estimate_cost.',
    obj({}),
    READ,
  ),
  tool(
    'studio_process_project',
    'products.write',
    'Run the AI edit on a project. on_camera needs at least one recorded take; faceless needs only the script (step narrate first makes the AI voice narration, a small TTS cost per 1,000 characters shown as ttsCredits in studio_estimate_cost; it is skipped when the script and voice did not change); avatar needs the avatar clip made in the web app. Steps: proxy, transcription, best-take pick, filler and silence cuts, colour and audio clean-up, B-roll plan, AI clips / images, and the editable timeline. It runs in the background for a few minutes; follow it with studio_get_project. It spends AI credits, and AI video clips cost credits per second. First call studio_estimate_cost, show the person the plan and the total, and get a yes. When the estimate is above 0, pass confirmCostCredits = that totalCredits; with a missing or lower number nothing starts and the answer carries needsCostConfirm and estimateCredits, and so is anything over the per-video cap or the org spend caps. fromStep re-runs from one step (e.g. broll) instead of from the start.',
    obj(
      {
        projectId: PROJECT_ID,
        fromStep: { type: 'string', enum: STUDIO_MCP_STEPS },
        confirmCostCredits: CONFIRM_COST,
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      ['projectId'],
    ),
    OUTSIDE,
  ),
  tool(
    'studio_update_timeline',
    'products.write',
    "Save changes to a project's edit (Timeline v1), same as the web timeline editor. timeline is the whole timeline: read it with studio_get_project, change what is needed (trim or reorder A-roll, move or remove B-roll, caption words or style, look, music, overlays) and send it all back; times are whole milliseconds and media keys must be ones already in the project. It replaces the saved edit and does not render. Tell the person what will change and get a yes; then studio_render_project.",
    obj(
      {
        projectId: PROJECT_ID,
        timeline: {
          type: 'object',
          description:
            'Timeline v1: { version: 1, aspect, fps: 30, look { preset, intensity }, audio { denoise, targetLufs, music? }, aroll[], broll[], captions?, overlays[] }',
        },
      },
      ['projectId', 'timeline'],
    ),
    WRITE,
  ),
  tool(
    'studio_get_edit_options',
    'products.read',
    'What the Video Studio editor can do beyond cutting: cut transitions (crossfade, dip to black / white, push, wipe, circle, zoom, whip pan, blur, pixels, clock wipe), picture effects and their ranges, speed, zoom keyframes, voice enhancement presets (and what each switches on), sticker animations and shapes. Read before studio_set_transitions, studio_set_effects, studio_set_clip_motion, studio_set_voice_enhance or studio_add_graphic.',
    obj({}),
    READ,
  ),
  tool(
    'studio_set_transitions',
    'products.write',
    "Transitions at the cuts between a project's talking clips (rendered with ffmpeg, timing of the video unchanged). default = the transition at every cut ({ type, durMs? }) or null for hard cuts; cuts = [{ clipId, type, durMs? }] sets the cut INTO that clip (clip ids from studio_get_project timeline.aroll; type 'default' removes the clip's own, 'cut' forces a hard cut); applyToAll = true clears every clip's own so the default plays everywhere. Saves the edit, does not render. Show the person the change and get a yes; then studio_render_project.",
    obj(
      {
        projectId: PROJECT_ID,
        default: {
          type: ['object', 'null'],
          description:
            '{ type: one of studio_get_edit_options transitions, durMs?: 100..2000 } or null',
        },
        cuts: {
          type: 'array',
          items: obj(
            {
              clipId: S('Talking clip id (the clip after the cut)'),
              type: S('Transition type or default'),
              durMs: N('100..2000 ms'),
            },
            ['clipId', 'type'],
          ),
        },
        applyToAll: B(
          "Clear the clips' own transitions so the default plays at every cut",
        ),
      },
      ['projectId'],
    ),
    WRITE,
  ),
  tool(
    'studio_set_effects',
    'products.write',
    'Picture effects for the whole video (scope video), one talking clip (scope aroll + itemId) or one B-roll scene (scope broll + itemId). effects = { brightness, contrast, saturation, temperature (-1..1), fade, blur, sharpen, vignette, grain (0..1), mono, look? (a colour look just for that clip) } or null to clear. Saves the edit, does not render. Show the person the change and get a yes.',
    obj(
      {
        projectId: PROJECT_ID,
        scope: { type: 'string', enum: ['video', 'aroll', 'broll'] },
        itemId: S(
          'Clip or scene id (timeline.aroll[].id / timeline.broll[].id); not for scope video',
        ),
        effects: {
          type: ['object', 'null'],
          description: 'The effects (see studio_get_edit_options) or null',
        },
      },
      ['projectId', 'scope', 'effects'],
    ),
    WRITE,
  ),
  tool(
    'studio_set_clip_motion',
    'products.write',
    'Speed, zoom and picture-in-picture of one item. Talking clip (scope aroll): speed 0.25..4 (null = normal; later clips move and the caption words follow), zoom = keyframes [{ tMs from the clip start, scale 1..3, x?, y? }] or null, punchInAtMs = a video time inside the clip for a quick punch-in (punchInScale, default 1.25). B-roll scene (scope broll): speed for a video scene, pip = { x, y, w } (shares of the frame) or null for the default place. Saves the edit, does not render. Show the person the change and get a yes.',
    obj(
      {
        projectId: PROJECT_ID,
        scope: { type: 'string', enum: ['aroll', 'broll'] },
        itemId: S('timeline.aroll[].id or timeline.broll[].id'),
        speed: {
          type: ['number', 'null'],
          description: '0.25..4, null = normal',
        },
        zoom: {
          type: ['array', 'null'],
          items: { type: 'object' },
          description: 'Zoom keyframes or null',
        },
        punchInAtMs: N('Video time (ms) for a punch-in, inside the clip'),
        punchInScale: N('Punch-in zoom, 1.05..3 (default 1.25)'),
        pip: {
          type: ['object', 'null'],
          description: '{ x, y, w } 0..1 (B-roll only) or null',
        },
      },
      ['projectId', 'scope', 'itemId'],
    ),
    WRITE,
  ),
  tool(
    'studio_set_voice_enhance',
    'products.write',
    "Voice enhancement of the talking track: makes a quiet or rough recording clear (even level, noise removal, softer 's', warmer / clearer tone, compression, optional pitch shift). preset: off, clear, warm, podcast, radio or custom; the other fields fine-tune it (level, deess: true/false; denoise, clarity, compress 0..1; warmth -1..1; pitch -4..4 semitones). On by default ('clear') for recorded voices. Saves the edit, does not render. Show the person the change and get a yes.",
    obj(
      {
        projectId: PROJECT_ID,
        preset: {
          type: 'string',
          enum: ['off', 'clear', 'warm', 'podcast', 'radio', 'custom'],
        },
        level: B('Lift quiet words'),
        denoise: N('Extra noise removal 0..1'),
        deess: B('Soften harsh s sounds'),
        warmth: N('-1 bright … 1 warm'),
        clarity: N('Presence 0..1'),
        compress: N('Even out loud and soft 0..1'),
        pitch: N('Semitones -4..4'),
      },
      ['projectId', 'preset'],
    ),
    WRITE,
  ),
  tool(
    'studio_add_graphic',
    'products.write',
    "Adds a sticker or a shape on top of the video. kind sticker: props { emoji (one emoji) or mediaKey (a picture already in the project), x, y (centre, shares of the frame), size (share of the width, default 0.22), rotation (degrees), animation: none / pop / fade / bounce / spin }. kind shape: props { shape: rect / rounded / circle / line / arrow, x, y, w, h (shares, x/y = top-left), color '#RRGGBB', opacity 0..1, rotation, filled }. atMs / durMs in whole milliseconds. Saves the edit, does not render. Show the person the change and get a yes.",
    obj(
      {
        projectId: PROJECT_ID,
        kind: { type: 'string', enum: ['sticker', 'shape'] },
        atMs: N('Start (ms)'),
        durMs: N('Length (ms), at least 200'),
        props: obj({}, [], 'Sticker or shape settings'),
      },
      ['projectId', 'kind', 'atMs', 'props'],
    ),
    WRITE,
  ),
  tool(
    'studio_swap_broll',
    'products.write',
    "Put something else in one B-roll slot without paying for a new AI clip: kind product_photo / product_video / showcase with productId (the org's own media), or assetId = an asset this project already has, or kind none to show the person instead. For a new AI clip or image use studio_regenerate_broll. Show the person which slot changes and to what, and get a yes.",
    obj(
      {
        projectId: PROJECT_ID,
        slotId: SLOT_ID,
        kind: { type: 'string', enum: STUDIO_MCP_SWAP_KINDS },
        productId: S('Product whose media is used (from search_products)'),
        assetId: S(
          'An existing asset of this project (assets[].id in studio_get_project)',
        ),
        prompt: S('What to show (kept as the slot description)'),
      },
      ['projectId', 'slotId', 'kind'],
    ),
    WRITE,
  ),
  tool(
    'studio_regenerate_broll',
    'products.write',
    "Make one B-roll slot again with AI: a new AI image or a new AI video clip from prompt (omit = the slot's own description). provider and model pick the AI video model for this clip (from studio_list_video_providers; omit = the Studio settings). An AI video clip costs credits per second. Call first WITHOUT confirmCostCredits: nothing is made and the answer carries needsCostConfirm and estimateCredits. Show it to the person, get a yes, then call again with confirmCostCredits = that amount. Refused over the per-video cap or the org spend caps. The clip arrives in a few minutes; check studio_get_project.",
    obj(
      {
        projectId: PROJECT_ID,
        slotId: SLOT_ID,
        prompt: S('What the clip or image should show (max 1000 characters)'),
        provider: { type: 'string', enum: STUDIO_MCP_PROVIDERS },
        model: S('Model id of that provider'),
        confirmCostCredits: CONFIRM_COST,
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      ['projectId', 'slotId'],
    ),
    OUTSIDE,
  ),
  tool(
    'studio_list_generate_tools',
    'products.read',
    "The \"Generate with\" picker of the Video Studio: every tool that can fill a B-roll slot, with id, label, group (own media, Veo 3.1, other AI video providers, external such as Google Flow in the person's Chrome, AI picture with Nano Banana, import a file), costKind (free, credits, own_plan = billed by the person's own plan), credits for one clip, seconds, speed, maxSeconds, aspects, needs and, when greyed out, unavailableReason. Veo 3.1 tools are one per model (Lite, Fast, Quality) and mode: text, ingredients (up to 3 reference photos, by default the product's own photos), frames (first and last frame) and extend (continue a Veo clip of this video, about 7 s). With projectId: the project's shape and, per slot, the tool in use (currentToolId) and the AI suggestion (the cheapest that fits); with slotId too: the tools for that one slot. Free to call.",
    obj({
      projectId: S(
        'Studio project id (optional: without it the org defaults are used)',
      ),
      slotId: S('One B-roll slot of that project (optional)'),
      aspect: { type: 'string', enum: STUDIO_MCP_ASPECTS },
      seconds: N('Clip length to price (default 8)', {
        minimum: 1,
        maximum: 30,
      }),
    }),
    READ,
  ),
  tool(
    'studio_generate_broll',
    'products.write',
    "Fill one B-roll slot with the tool the person picked (a tool id from studio_list_generate_tools): own_media (the product's own photo or video, free), ai_image (Nano Banana picture), veo:<model>:<mode> or <provider>:<model> (an AI clip). Paid tools: call first WITHOUT confirmCostCredits; nothing changes and the answer carries needsCostConfirm and estimateCredits. Show the tool, the cost and what the slot will show, get a yes, then call again with confirmCostCredits = that amount. veo.referenceUrls (ingredients, up to 3 product photo links), veo.firstFrameUrl / veo.lastFrameUrl (frames) and veo.extendFromAssetId (extend) are optional. A file upload cannot go through MCP: the person uses Import a video file in the editor. The clip arrives in a few minutes; check studio_get_project.",
    obj(
      {
        projectId: PROJECT_ID,
        slotId: SLOT_ID,
        tool: S('Tool id from studio_list_generate_tools'),
        prompt: S('What the clip or picture should show (max 1000 characters)'),
        productId: S(
          'Own media / AI tools: the product (from search_products)',
        ),
        mediaUrl: S('Own media: one exact photo or video link of that product'),
        mediaKind: { type: 'string', enum: ['photo', 'video'] },
        veo: obj({
          referenceUrls: {
            type: 'array',
            items: { type: 'string' },
            maxItems: 3,
          },
          firstFrameUrl: S('Frames: the first picture'),
          lastFrameUrl: S('Frames: the last picture'),
          extendFromAssetId: S(
            'Extend: a Veo clip of this project (assets[].id)',
          ),
        }),
        confirmCostCredits: CONFIRM_COST,
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      ['projectId', 'slotId', 'tool'],
    ),
    OUTSIDE,
  ),
  tool(
    'studio_render_project',
    'products.write',
    'Render a project\'s timeline to a video in the background. quality preview = a quick 480p check; final (default) = the 1080p video, saved to Marketing Materials and the Videos tab. No AI spend, a few minutes of server time. Nothing is posted (when the "draft a post after render" setting is on, a final render also leaves an unpublished post draft). Ask the person before a final render; follow progress with studio_get_project.',
    obj(
      {
        projectId: PROJECT_ID,
        quality: { type: 'string', enum: STUDIO_MCP_QUALITIES },
        idempotencyKey: IDEMPOTENCY_KEY,
      },
      ['projectId'],
    ),
    WRITE,
  ),
  tool(
    'studio_handoff_project',
    'products.write',
    'Send a rendered Studio video on its way. channels facebook / instagram / linkedin / youtube make a social post DRAFT with the video (nothing is public until someone submits it with social_submit_post or in the app); whatsapp_status schedules it as a WhatsApp Status that contacts will see. placement feed / reel / story for Facebook and Instagram. caption is the post text (omit = AI writes one from the script). scheduleAt is the time for the post or Status. publishNow true sends it at once instead of leaving a draft: the post is submitted (an owner/admin\'s goes out within a minute; anyone else\'s waits for approval when the org asks for it) and the Status is posted now; scheduleAt is then ignored. Show the person the channels, placement, caption and time (or that it goes out now), and get a clear yes before calling.',
    obj(
      {
        projectId: PROJECT_ID,
        channels: {
          type: 'array',
          items: { type: 'string', enum: STUDIO_MCP_CHANNELS },
          minItems: 1,
        },
        placement: { type: 'string', enum: STUDIO_MCP_PLACEMENTS },
        caption: S('Post text (max 2200 characters)'),
        scheduleAt: S(
          'When it should go out (ISO date-time); omit = no time set',
        ),
        publishNow: {
          type: 'boolean',
          description: 'true = send it now instead of making a draft',
        },
      },
      ['projectId', 'channels'],
    ),
    OUTSIDE,
  ),
  tool(
    'studio_list_voices',
    'products.read',
    "Members' cloned voices for faceless Studio videos: name, member (owner/admin see every member's voice, others only their own), provider, status (sample_uploaded → cloning → ready, or failed with error), isDefault (each member keeps several voices, up to 10, and one is their default: a video with no voice picked uses it), sample length and when consent was given. A voice is recorded and cloned only in the app (Studio, My voice, Add another voice), on the member's own device with the consent box ticked; there is no tool for that.",
    obj({}),
    READ,
  ),
  tool(
    'studio_list_tts_voices',
    'products.read',
    "Voices a faceless video can be read with: the org members' ready clones first (kind cloned, with studioVoiceId), then the provider's stock voices (kind stock). provider defaults to the Studio settings. Use an id here in studio_set_project_voice.",
    obj({
      provider: { type: 'string', enum: STUDIO_MCP_TTS_PROVIDERS },
    }),
    READ,
  ),
  tool(
    'studio_set_project_build',
    'products.write',
    "Change how a project's video is made (same as the Build card on the project's Script step): preset (on_camera, faceless, avatar, pure_ai, custom) and/or presenter, voice, scenes and sceneTool. Keys not sent stay. An old preset with nothing changed keeps its mode; any other choice makes the video custom. The presenter cannot change once the video has takes of another kind (recorded takes, a narration or an avatar clip). Nothing is generated or spent now; run studio_estimate_cost before the next studio_process_project. Show the person the change and get a yes first.",
    obj(
      {
        projectId: PROJECT_ID,
        preset: { type: 'string', enum: STUDIO_MCP_PRESETS },
        ...BUILD_FIELDS,
      },
      ['projectId'],
    ),
    WRITE,
  ),
  tool(
    'studio_remove_watermark',
    'products.write',
    'Every Studio video carries a small "Made by ventaiq.ai" mark until it is removed for that video. This charges the fixed price (studio_get_project shows watermark.removeUsd; call without confirmCostUsd to get the price back as an error) and makes the final video again without the mark; a failed render gives the credits back. The AI-made label stays (it is the law). Show the person the credits and get a clear yes first.',
    obj({ projectId: PROJECT_ID, confirmCostUsd: { type: 'number', description: 'The price the person agreed to (USD, from watermark.removeUsd)' }, idempotencyKey: IDEMPOTENCY_KEY }, ['projectId']),
    WRITE,
  ),
  tool(
    'studio_listen_video',
    'products.write',
    "\"A video I already have\": after the person's own video is uploaded to a camera project, hear it and write the script from what was said (the words become the captions). Only the reading and hearing run; no edit starts and nothing is charged as an edit. Poll studio_get_project until status is recorded, show the person the lines to check, then studio_set_edit_level. Ask the person before you call it again on a video whose words they already fixed.",
    obj({ projectId: PROJECT_ID }, ['projectId']),
    WRITE,
  ),
  tool(
    'studio_set_edit_level',
    'products.write',
    "\"A video I already have\": how much the AI edits the uploaded video, or an avatar video once its avatar clip is made (for an avatar video the presenter stays; keep = captions only, clean = zooms, full = AI scenes and sound effects). keep = the video as it is with captions from its words (lowest cost); clean = fillers and long pauses cut, captions, zooms and music, no AI scenes (low cost); full = clean plus AI scenes over some lines and sound effects (more credits; the AI picks the scenes now). Needs the words first (studio_listen_video). Nothing is generated or spent now: run studio_estimate_cost and show it before studio_process_project. Show the person the levels and get a yes first.",
    obj({ projectId: PROJECT_ID, level: { type: 'string', enum: ['keep', 'clean', 'full'] } }, ['projectId', 'level']),
    WRITE,
  ),
  tool(
    'studio_set_edit_quality',
    'products.write',
    "How well the AI edits a video: high (High quality: the best AI writes and plans the edit and makes cinematic scenes, costs more credits), medium (Medium quality: a strong edit with good scenes) or fast (Fast & low cost: a quick, simple edit with captions, cuts and pictures, no AI video scenes unless Leadhood set some). Leadhood chooses the AI models behind each quality; never name models to the person. Call with no quality to list the qualities that are on and the default. Nothing is generated or spent now: run studio_estimate_cost and show it before studio_process_project. Show the person the qualities and get a yes first.",
    obj({ projectId: PROJECT_ID, quality: { type: 'string', enum: ['high', 'medium', 'fast'] } }, ['projectId']),
    WRITE,
  ),
  tool(
    'studio_set_project_voice',
    'products.write',
    "Pick the voice of a faceless or avatar project: voiceId from studio_list_tts_voices (with studioVoiceId for a member's clone; a member can have several clones, isDefault marks each member's default), optional provider, model, stability, similarity and speed. A project with no voice picked uses the creator's default clone (when the Studio prefers cloned voices), else the stock default. Nothing is generated now; the next studio_process_project makes the narration with it. Using a colleague's cloned voice speaks in their name: show the person the voice and get a yes first.",
    obj({ projectId: PROJECT_ID, ...VOICE_FIELDS }, ['projectId', 'voiceId']),
    WRITE,
  ),
  tool(
    'studio_delete_voice',
    'products.write',
    "Delete a member's cloned voice: it is removed at the voice provider (ElevenLabs), its recorded sample is deleted and it can no longer narrate videos (videos already rendered stay). A member can delete their own voice; an owner or admin any. Needs confirm=true; name the voice and its member to the person and get a yes first.",
    obj({ voiceId: VOICE_ID, confirm: B('Must be true') }, [
      'voiceId',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'studio_update_voice',
    'products.write',
    "Rename a member's cloned voice and/or make it that member's default voice (isDefault: true; only a ready voice; the member's other voices stay but are no longer the default). The new name is Leadhood's label only. A member can change their own voice; an owner or admin any. Nothing is generated or spent. Show the person the change and get a yes first.",
    obj(
      {
        voiceId: VOICE_ID,
        name: S('New name (max 120 characters)'),
        isDefault: B("true = make it the member's default voice"),
      },
      ['voiceId'],
    ),
    WRITE,
  ),
  tool(
    'studio_delete_project',
    'products.write',
    'Delete a Studio project: it leaves the list and its takes and B-roll files are cleaned up later. A finished video already saved to Marketing Materials, and posts made from it, stay. Needs confirm=true; name the project to the person and get a yes first.',
    obj({ projectId: PROJECT_ID, confirm: B('Must be true') }, [
      'projectId',
      'confirm',
    ]),
    DESTRUCTIVE,
  ),
  tool(
    'studio_brainstorm',
    'products.write',
    "Brainstorm video ideas with the Studio AI (same as Social Media → Studio → New video → Brainstorm with AI). messages is the whole chat so far, oldest first (role user or assistant, at most 20, 2000 characters each; nothing is stored, so send it all again on each turn). Optional productIds, offerId (a live offer), mode, targetSeconds and language steer it. Answers a reply and up to 4 ideas (id, title, hook, angle, outline, brief, productIds, targetSeconds, mode) from the org's real products and offers; it never invents prices. A small AI text call that counts toward the marketing AI budget; nothing is saved. To make a video from an idea, show it to the person and get a yes, then studio_create_project with source { topic: title, brief, productIds, targetSeconds } and the idea's mode as preset, then studio_write_script.",
    obj(
      {
        messages: {
          type: 'array',
          maxItems: 20,
          description: 'The chat so far, oldest first',
          items: obj(
            {
              role: { type: 'string', enum: ['user', 'assistant'] },
              text: S('The message (max 2000 characters)'),
            },
            ['role', 'text'],
          ),
        },
        productIds: {
          type: 'array',
          items: { type: 'string' },
          maxItems: 5,
          description:
            'Products the ideas should be about (ids from search_products)',
        },
        offerId: S('A live offer to build on (id from list_marketing_offers)'),
        mode: {
          type: 'string',
          enum: STUDIO_MCP_BRAINSTORM_MODES,
          description:
            'How every idea is made; leave out to let the AI pick per idea (pure_ai = AI clips only)',
        },
        targetSeconds: N('Video length in seconds (15 to 120)', {
          minimum: 15,
          maximum: 120,
        }),
        language: S('Language code, e.g. en, hi, hinglish'),
      },
      ['messages'],
    ),
    OUTSIDE,
  ),
  tool(
    'studio_list_brief_plans',
    'products.read',
    "Morning brief plans of the Video Studio: each plan makes draft videos with ready AI scripts every morning for its people. Owner/admin see every plan; a member sees the plans that include them. Each plan: id, name, enabled, recipients (userIds, teamIds, workGroupIds) and the members they resolve to, time (org local) and days, count per person, mode, instructions, focus, tone, language, targetSeconds, aspect, notify, canEdit and nextRunAt. Also today's date and the org timezone.",
    obj({}),
    READ,
  ),
  tool(
    'studio_save_brief_plan',
    'products.write',
    'Create a morning brief plan (omit planId) or change one (planId; only the sent keys change). A member can make and edit only a plan whose only recipient is themself; owner/admin can give a plan to any members (list_members), teams (list_teams) and work groups (list_work_groups). Each recipient gets their own drafts every chosen day after time; nothing is recorded or posted, the person reviews each draft. Every draft costs a small AI script call from the marketing AI budget (count × people × days). Show the person the whole plan (who gets it, when, how many) and get a yes before saving.',
    obj(
      {
        planId: S(
          'The plan to change (id from studio_list_brief_plans); omit to create one',
        ),
        plan: obj(
          {
            name: S(
              'Plan name, up to 80 characters, e.g. "Showroom team daily"',
            ),
            enabled: B('Run it (default true)'),
            recipients: obj(
              {
                userIds: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Member user ids',
                },
                teamIds: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Team ids (each member gets drafts)',
                },
                workGroupIds: {
                  type: 'array',
                  items: { type: 'string' },
                  description:
                    "Work group ids (the people who do the group's work)",
                },
              },
              [],
              'Who gets it; a member can only name themself. Default: the caller',
            ),
            time: S('Org local time HH:mm, default 08:00'),
            days: {
              type: 'array',
              items: { type: 'integer', minimum: 0, maximum: 6 },
              description:
                'Weekdays it runs, 0 = Sunday … 6 = Saturday (default every day)',
            },
            count: N('Scripts per person per morning, 1 to 5 (default 2)', {
              minimum: 1,
              maximum: 5,
            }),
            mode: {
              type: 'string',
              enum: ['on_camera', 'faceless', 'avatar', 'mixed'],
              description: 'mixed alternates on_camera and faceless',
            },
            instructions: S(
              "What the AI follows for every script: goals, topics, style, audience, platform, do / don't (max 2000 characters)",
            ),
            focus: obj(
              {
                productIds: { type: 'array', items: { type: 'string' } },
                categoryIds: { type: 'array', items: { type: 'string' } },
                offerIds: { type: 'array', items: { type: 'string' } },
                useIdeas: B(
                  'Use the social post ideas (what customers keep asking)',
                ),
                useNewStock: B('Use products added in the last 30 days'),
              },
              [],
              'What the scripts are about; all empty = the AI picks from every product, live offer and idea',
            ),
            tone: {
              type: 'string',
              enum: ['friendly', 'expert', 'energetic', 'calm', 'brand'],
              description: 'brand = the brand tone (default)',
            },
            language: { type: 'string', enum: ['en', 'hi', 'hinglish'] },
            targetSeconds: N('Length in seconds, 15 to 120', {
              minimum: 15,
              maximum: 120,
            }),
            aspect: { type: 'string', enum: STUDIO_MCP_ASPECTS },
            notify: B(
              'Notify each person when their drafts are ready (default true)',
            ),
          },
          [],
          'The plan keys to set',
        ),
      },
      ['plan'],
    ),
    WRITE,
  ),
  tool(
    'studio_delete_brief_plan',
    'products.write',
    'Delete a morning brief plan: no more drafts are made from it. Drafts it already made stay as normal Studio projects. A member can delete only their own plan; owner/admin any. Needs confirm=true; name the plan and who gets it to the person and get a yes first.',
    obj(
      {
        planId: S('Plan id (from studio_list_brief_plans)'),
        confirm: B('Must be true'),
      },
      ['planId', 'confirm'],
    ),
    DESTRUCTIVE,
  ),
  tool(
    'studio_run_brief_plan',
    'products.write',
    "Make today's morning drafts of a plan now instead of waiting for its time: for every recipient (owner/admin, or the member of their own plan), or one userId. Only the drafts still missing for today are made; each is a new Studio project in draft with an AI script (a small AI text call each, from the marketing AI budget; free in dry-run mode). Nothing is recorded or posted. Needs confirm=true: tell the person how many scripts for whom and get a yes first.",
    obj(
      {
        planId: S('Plan id (from studio_list_brief_plans)'),
        userId: S(
          'Only this recipient (a member user id); omit = everyone the plan reaches',
        ),
        confirm: B('Must be true'),
      },
      ['planId', 'confirm'],
    ),
    OUTSIDE,
  ),
  tool(
    'studio_get_morning_brief',
    'products.read',
    "The caller's morning brief: today's draft videos from all the brief plans that include them, each with the plan name, title, hook, status, mode, length and any error; plus their plans and when the next brief comes. Open one with studio_get_project, fix lines with studio_update_script, approve it, or delete it with studio_delete_project.",
    obj({}),
    READ,
  ),
  tool(
    'studio_flow_status',
    'products.read',
    "Google Flow for Video Studio B-roll: clips made in Google Flow (Veo 3.1) by the caller's own signed-in Chrome through the Leadhood Capture extension, with their own Google AI plan credits (0 Leadhood credits). Shows whether Flow is on (Super Admin module videoStudioFlow + the org's Flow switch in studio_get_config settings.flow), the caller's Chrome (connected, online, extension version), how many Flow jobs they made today against the daily cap, jobs waiting for their OK in Chrome, and the latest jobs with the visible log of what the extension did. Change the Flow settings with studio_update_settings (settings.flow: enabled, dailyCap, preferWhenOnline, fallbackToVeo, thumbnails). Free to call.",
    obj({}),
    READ,
  ),
  tool(
    'studio_flow_jobs',
    'products.read',
    "The caller's Google Flow jobs (all=true: the whole organization, owner/admin only), newest first: video or picture, mode (text / ingredients with up to 3 product photos / frames), model, prompt, status (awaiting_confirm = waiting for the person's OK in Chrome, queued, running, done, failed, declined, cancelled, expired), the error and the step log. Jobs are made from the B-roll (studio_regenerate_broll with provider flow, or the AI edit when Flow is the Studio provider); each batch is confirmed by the person in their Chrome panel, never by an AI.",
    obj({
      all: B('true = every member (owner/admin only)'),
      limit: N('How many (1-100, default 30)'),
    }),
    READ,
  ),
  tool(
    'studio_flow_cancel_job',
    'products.write',
    "Stop a Google Flow job that has not finished (waiting for the OK, queued or running): the extension stops it in Chrome and the B-roll slot gets its product photo. The caller's own jobs; an owner/admin may stop anyone's. Show the person which job and get a yes first; needs confirm=true.",
    obj(
      {
        jobId: S('Flow job id (from studio_flow_jobs)'),
        confirm: B('Must be true'),
      },
      ['jobId', 'confirm'],
    ),
    WRITE,
  ),
  tool(
    'studio_import_flow_clip',
    'products.write',
    "Import from Flow: put a clip the person already made and downloaded from Google Flow (or any MP4 / WebM / MOV, up to 200 MB) into a Studio video's B-roll at 0 cost. Give fileUrl (a public https link) or fileData (base64). slotId puts it on that B-roll slot of the timeline at once (it replaces what the slot shows); without slotId it waits in the video's B-roll library for studio_swap_broll with assetId. Works without the extension. Show the person the video and slot first and get a yes; needs confirm=true.",
    obj(
      {
        projectId: PROJECT_ID,
        fileUrl: S('Public https link to the video file'),
        fileData: S('The video as base64 (instead of fileUrl)'),
        mimeType: S('video/mp4 (default), video/webm or video/quicktime'),
        slotId: S(
          'B-roll slot to place it on (from studio_get_project); omit = library only',
        ),
        prompt: S('What the clip shows (kept as its description)'),
        confirm: B('Must be true'),
      },
      ['projectId', 'confirm'],
    ),
    WRITE,
  ),
];
