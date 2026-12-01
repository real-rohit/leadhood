import type { BgRenderInput } from './background/studio-background.util.js';

import { captionPresetIds } from './captions/captions-core.js';
/**
 * AI + Human Video Studio: shared contract for every studio file (backend). The web client mirrors
 * these in frontend/src/services/video-studio.service.ts and the phone in
 * mobile/lib/features/social/studio/studio_models.dart. Change them only together.
 * Plan: docs/video-studio/plan.md
 *
 * The edit decision list is **Timeline v1** (shared with the render engine, web editor and
 * recorders built on the vs-* branches). Times are integer milliseconds; media keys are R2 keys.
 */

import type {
  CutTransition,
  Effects,
  VoiceEnhance,
  ZoomKeyframe,
} from './render/timeline.types.js';

export type StudioAspect = '9:16' | '1:1' | '16:9';
export const STUDIO_ASPECTS: StudioAspect[] = ['9:16', '1:1', '16:9'];
export const STUDIO_ASPECT_SIZE: Record<
  StudioAspect,
  { width: number; height: number }
> = {
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '16:9': { width: 1920, height: 1080 },
};

export const STUDIO_MAX_TAKES = 3;
/** One take: up to 3 minutes, up to 400 MB (sent in 8 MB parts). */
export const STUDIO_MAX_TAKE_SECONDS = 180;
export const STUDIO_MAX_TAKE_BYTES = 400 * 1024 * 1024;
export const STUDIO_UPLOAD_PART_BYTES = 8 * 1024 * 1024;

export type StudioProjectStatus =
  | 'draft' // script being written / edited
  | 'ready_to_record' // script approved
  | 'recorded' // >= 1 take uploaded
  | 'processing' // AI edit pipeline running
  | 'editing' // timeline ready for the person
  | 'rendering'
  | 'rendered'
  | 'posted'
  | 'failed';

export type StudioTakeStatus =
  'uploading' | 'uploaded' | 'transcribing' | 'ready' | 'failed';

/** Pipeline steps run by the 'video-studio' queue, in this order. */
export type StudioStep =
  | 'narrate' // faceless: TTS narration -> one synthetic take (first step, faceless only)
  | 'proxy' // 720p H.264 proxy + probe
  | 'transcribe' // word timestamps per take
  | 'pick' // best take / best segment per line
  | 'cut' // filler + silence cut list
  | 'grade' // look + audio clean-up analysis
  | 'broll' // plan B-roll slots, pick product media, plan AI clips
  | 'generate' // AI clips via video providers / images / showcase (spend-capped, dry-run in tests)
  | 'timeline' // build the editable Timeline v1
  | 'render'; // final render -> marketing material

export const STUDIO_QUEUE = 'video-studio';
export const STUDIO_JOBS = {
  process: 'process', // { projectId, orgId, fromStep?: StudioStep }
  generateAsset: 'generate-asset', // { projectId, orgId, assetId }
  pollAsset: 'poll-asset', // { projectId, orgId, assetId } provider long-running job poll
  render: 'render', // { projectId, orgId, quality: 'preview' | 'final' }
  recoverStale: 'recover-stale',
  analyzeReference: 'analyze-reference', // { orgId, referenceId } reference video style analysis
  translate: 'translate', // { orgId, translationId } send / poll / import one video translation
  avatarClip: 'avatar-clip', // { orgId, projectId, userId } presenter clip from the narration
  avatarClipPoll: 'avatar-clip-poll', // { orgId, projectId, userId } HeyGen presenter clip check
  background: 'background', // { orgId, projectId, userId } new background: matte / AI picture / fine-tune
} as const;

/** AI operation names (registered in SERVICE_OPERATIONS + MARKETING_OPS). */
export const STUDIO_OPS = {
  script: 'video_studio_script',
  transcribe: 'video_studio_transcribe',
  pick: 'video_studio_take_pick',
  broll: 'video_studio_broll_plan',
  aiVideo: 'video_studio_ai_video', // any video provider (Veo, Kling, Runway, ...)
  image: 'video_studio_image',
  caption: 'video_studio_post_caption',
  tts: 'video_studio_tts', // faceless narration + avatar voices (ElevenLabs)
  voiceClone: 'video_studio_voice_clone', // ElevenLabs Instant Voice Clone of a member's sample
  brainstorm: 'video_studio_brainstorm', // "Brainstorm with AI" chat turn (video ideas)
  skillDraft: 'video_studio_skill_draft', // AI draft of a video skill from a plain description
  referenceWatch: 'video_studio_reference_watch', // Gemini watches a reference / render (timed notes)
  referenceProfile: 'video_studio_reference_profile', // Claude writes the style profile
  revisionPlan: 'video_studio_revision_plan', // comments → timeline edit ops
  qa: 'video_studio_qa', // QA against the skill checklists + product honesty
  translate: 'video_studio_translate', // a finished video dubbed into another language (paid path)
  assetPlace: 'video_studio_asset_place', // Claude puts the person's own pictures / clips on script lines
  agent: 'video_studio_agent', // the studio agent's chat turn (plans and calls studio tools)
  agentEdit: 'video_studio_agent_edit', // the agent rewrites / translates the script for a chat ask
  refund: 'video_studio_refund', // credits back for a failed / cancelled / stuck paid run (negative credits)
  captionScript: 'video_studio_caption_script', // caption words written in Roman / Devanagari (once per word)
  watermark: 'video_studio_watermark_removal', // the "Made by ventaiq.ai" mark taken off one video (fixed price)
} as const;

// ---------------- Script ----------------

export interface StudioScriptSource {
  productIds?: string[];
  offerId?: string | null;
  postIdeaId?: string | null;
  topic?: string | null;
  /** Free text from the person ("talk about new Italian marble arrivals"). */
  brief?: string | null;
  targetSeconds?: number; // default 45
  tone?: 'friendly' | 'expert' | 'energetic' | 'calm';
  /** Free-text rules the script must follow (a morning brief plan's instructions). */
  instructions?: string | null;
  /** Set only by the morning brief runner: which plan and org-local day made this draft. */
  daily?: StudioDailySource | null;
  /** Set only by the morning brief runner: what the draft is about ("product:<id>"), for rotation. */
  subject?: string | null;
  /** Video skills picked for this video (uuid or `starter:<slug>`, at most 3). */
  skillIds?: string[];
  /**
   * The person picked (or cleared) the skill on this video themselves. Without it, a video uses
   * the skill of its creator's last video that had one (VideoStudioService.applyDefaultSkill).
   */
  skillsChosen?: boolean;
  /** Reference videos to copy the style of (at most 3). */
  referenceIds?: string[];
  /** "Use my own script": the person's pasted words (no AI script). */
  userScript?: string | null;
  /** Extra pictures / clips for the planner (this org's storage keys, at most 40). */
  extraAssetKeys?: string[];
  /** What each extra file is (by storage key): photo or video, a note, size, length. */
  extraAssetInfo?: Record<string, StudioExtraAssetInfo>;
}

/** One of the person's own pictures / clips added to the brief (source.extraAssetInfo). */
export interface StudioExtraAssetInfo {
  kind: 'image' | 'video';
  /** What it shows, in the person's words (the AI reads it). */
  note?: string | null;
  fileName?: string | null;
  width?: number | null;
  height?: number | null;
  /** Length of a video, in seconds. */
  durationSec?: number | null;
}

/** A part of a picture or frame, as shares of its width and height (0..1). */
export interface StudioFocusBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A point on a picture or frame, as shares of its width and height (0..1). */
export interface StudioPoint {
  x: number;
  y: number;
}

/** `studio_projects.source.daily` of a morning brief draft. */
export interface StudioDailySource {
  planId: string;
  date: string; // 'YYYY-MM-DD', org local
}

/** Timeline v1 B-roll kinds. */
export type TimelineBrollKind =
  'product_photo' | 'product_video' | 'ai_video' | 'ai_image' | 'stock';

/** Script slot kinds: Timeline kinds + 'showcase' (rendered to a product_video clip) + 'none'. */
export type StudioBrollKind = TimelineBrollKind | 'showcase' | 'none';

export interface StudioBrollSlot {
  id: string; // stable, e.g. "s3"
  lineId: string; // the line it sits over
  kind: StudioBrollKind;
  /** What the AI wants to show (also the AI video / image prompt seed). */
  description: string;
  productId?: string | null;
  /** Fraction of the line covered: 0..1 start/end. */
  startPct?: number;
  endPct?: number;
  /**
   * "Generate with" pick for this scene (a studio tool id: own_media, ai_image, import_file,
   * veo:<model>:<mode>, flow:<model>, <provider>:<model>). Absent: the project's scene default.
   */
  tool?: string | null;
  /** How a product drives this scene (@product scenes): in a room, texture close-up, before/after, showroom. */
  productScene?: StudioProductScene | null;
  /** The person's own picture / clip for this scene (a brief extra asset's storage key). */
  assetKey?: string | null;
  /** The part of that picture / clip to show large (the rest is a blurred backdrop). */
  focus?: StudioFocusBox | null;
  /** Where a cursor moves to and clicks (on the whole picture), for app and screen shots. */
  pointer?: StudioPoint | null;
}

export const PRODUCT_SCENES = [
  'room',
  'texture',
  'before_after',
  'showroom',
] as const;
export type StudioProductScene = (typeof PRODUCT_SCENES)[number];

export interface StudioScriptLine {
  id: string; // stable, e.g. "l1"
  text: string; // one teleprompter line (short, < ~14 words)
  role?: 'hook' | 'body' | 'cta';
  estSeconds: number;
}

export interface StudioScript {
  title: string;
  hook: string;
  lines: StudioScriptLine[];
  brollSlots: StudioBrollSlot[];
  cta: string;
  /** Short end card button text (a few words, script language) written with the script. */
  ctaButton?: string;
  hashtags: string[];
  language: string; // 'en' default
  estSeconds: number;
  editedByUser?: boolean;
  /**
   * Set when the AI wrote the scenes for "Full edit" (not the person): the edit quality and the
   * skills they were written with, and a fingerprint of the scenes. A later quality or skill pick
   * writes them again while they are unchanged (studio-auto-scenes.util.ts).
   */
  autoScenes?: {
    quality: string | null;
    skillIds: string[];
    slotsKey: string;
    instructions?: string | null;
    /** The analysed reference videos the scenes followed (a newly analysed one rewrites them). */
    referenceIds?: string[];
  };
  /**
   * On-screen title cards the AI wrote with the "Full edit" scenes: a short headline over a key
   * line (small kicker above it). The timeline shows each as an animated card with its whoosh.
   * Absent = written before cards existed; [] = the AI wrote none.
   */
  titleCards?: StudioTitleCard[];
  /**
   * Words or short phrases of the speech the AI picked to light up in the captions (with them come
   * the pop sounds and the small zooms), written with the "Full edit" scenes.
   */
  emphasisWords?: string[];
  /**
   * Sticky notes the AI wrote with the scenes (owner 2026-11-20: reference-style edits, e.g. the
   * worries "Production hogi?" / "Payment aayegi?" stuck on screen one by one). Absent = written
   * before notes existed.
   */
  stickyNotes?: StudioStickyNote[];
}

/** One sticky note on screen while its line is said (several on one line pop in one by one). */
export interface StudioStickyNote {
  lineId: string;
  /** 1–4 words. */
  text: string;
  /** Small label on top (one or two words), optional. */
  tag?: string;
  color: 'yellow' | 'green' | 'pink' | 'blue';
}

/** One on-screen title card, shown from the start of its line. */
export interface StudioTitleCard {
  lineId: string;
  /** 1–4 words: the big text. */
  title: string;
  /** Optional small line above the title (a few words). */
  kicker?: string;
}

// ---------------- Recording ----------------

export interface StudioRecordingChecks {
  light?: number; // 0..1 average luma of the face area
  lightOk?: boolean;
  noiseDb?: number; // dBFS of background noise before speaking
  noiseOk?: boolean;
  faceCentered?: boolean;
  faceSizeOk?: boolean;
  /** Normalised face box at record start (0..1), used for crop/reframe. */
  faceBox?: TimelineFaceBox;
  teleprompter?: {
    speed: number;
    fontSize: number;
    mirror: boolean;
    voiceFollow: boolean;
  };
}

/** Word in a take's transcript (seconds in the take, as AiCoreService returns). */
export interface StudioWord {
  w: string;
  start: number;
  end: number;
  filler?: boolean;
}

export interface StudioTranscript {
  words: StudioWord[];
  text: string;
  language?: string;
  model?: string;
  matchRatio?: number; // share of script words heard (0..1)
}

export interface StudioTakeScore {
  overall: number; // 0..100
  fluency: number;
  scriptMatch: number;
  energy?: number;
  audio?: number;
  notes?: string[];
}

/** Which take (and which part of it) to use for each script line (seconds in the take). */
export interface StudioTakePlan {
  bestTakeId: string | null;
  lines: Array<{
    lineId: string;
    takeId: string;
    start: number;
    end: number;
    confidence: number;
  }>;
  reason?: string;
}

// ---------------- Timeline v1 (shared EDL) ----------------

export type TimelineLookPreset =
  'natural' | 'warm' | 'cool' | 'vivid' | 'cinematic' | 'mono' | 'auto';
export const TIMELINE_LOOK_PRESETS: TimelineLookPreset[] = [
  'auto',
  'natural',
  'warm',
  'cool',
  'vivid',
  'cinematic',
  'mono',
];

export interface TimelineFaceBox {
  x: number; // 0..1, left
  y: number; // 0..1, top
  w: number;
  h: number;
}

export interface TimelineAroll {
  id: string;
  /** R2 key of the take (raw or proxy). */
  takeKey: string;
  srcInMs: number;
  srcOutMs: number;
  /** Position on the output timeline. */
  atMs: number;
  faceBox?: TimelineFaceBox;
  /** Play speed 0.25..4 (the clip lasts (srcOut - srcIn) / speed). */
  speed?: number;
  /** Transition from the clip before into this one (absent = the timeline default). */
  transitionIn?: CutTransition;
  effects?: Effects;
  /** Keyframed zoom / punch-ins, tMs from the clip start. */
  zoom?: ZoomKeyframe[];
}

export type TimelineTransition = 'cut' | 'fade' | 'slide' | 'zoom';
export type TimelineMotion =
  'kenburns_in' | 'kenburns_out' | 'pan_left' | 'pan_right' | 'none';

export interface TimelineBroll {
  id: string;
  kind: TimelineBrollKind;
  mediaKey: string;
  atMs: number;
  durMs: number;
  layout: 'full' | 'pip';
  motion?: TimelineMotion;
  transition: TimelineTransition;
  prompt?: string;
  /** Volume 0..1 of the clip's own sound (Veo native audio). Absent / 0: the clip plays muted. */
  audio?: number;
  /** The part shown large over a blurred backdrop (the person's own files), shares 0..1. */
  focus?: StudioFocusBox;
  /** A cursor glides here and clicks (shares of the whole picture). */
  pointer?: StudioPoint;
  /** Play speed of a video clip 0.25..4. */
  speed?: number;
  effects?: Effects;
  /** Own picture-in-picture box (layout pip): shares, x/y top-left. */
  pip?: { x: number; y: number; w: number };
}

export interface TimelineCaptionWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface TimelineCaptions {
  /** e.g. 'bold_pop' | 'clean_line' | 'karaoke' (existing caption styles). */
  styleId: string;
  words: TimelineCaptionWord[];
}

export type TimelineOverlayKind =
  | 'logo'
  | 'lower_third'
  | 'cta'
  | 'text'
  /** props: {emoji | mediaKey, x, y, size, rotation, animation} */
  | 'sticker'
  /** props: {shape, x, y, w, h, color, opacity, rotation, filled} */
  | 'shape';

export interface TimelineOverlay {
  /** Stable id (`ov_<n>`) the review loop points at; older timelines get one on load. Renderers ignore it. */
  id?: string;
  kind: TimelineOverlayKind;
  atMs: number;
  durMs: number;
  /** logo: {mediaKey, position, corner}; lower_third: {title, subtitle}; cta: {title, subtitle, button}; text: {text, position}. */
  props: Record<string, unknown>;
}

export interface TimelineV1 {
  version: 1;
  aspect: StudioAspect;
  fps: 30;
  look: { preset: TimelineLookPreset; intensity: number /* 0..1 */ };
  /** Whole-video picture effects (on top of the look). */
  effects?: Effects;
  /** Default transition at every A-roll cut. */
  transitions?: { default?: CutTransition };
  audio: {
    denoise: boolean;
    targetLufs: number; // default -14
    /** Voice clean-up (level, EQ, de-ess, compression, pitch); on by default for recorded voices. */
    enhance?: VoiceEnhance;
    music?: { trackKey: string; volume: number /* 0..1 */; duck: boolean };
  };
  aroll: TimelineAroll[];
  broll: TimelineBroll[];
  captions?: TimelineCaptions & TimelineCaptionsExt;
  /** Optional extension (rev 4): punch-ins + SFX. */
  overlays: TimelineOverlay[];
  /** New background behind the speaker; put on by the render from timelineMeta.background. */
  background?: BgRenderInput;
}
/** The studio's timeline is Timeline v1. */
export type StudioTimeline = TimelineV1;

/** Studio-side link between Timeline B-roll ids and their asset rows (studio_projects.timeline is pure v1). */
export interface StudioTimelineMeta {
  brollAssets: Record<
    string,
    { assetId: string | null; slotId: string | null }
  >;
}

// ---------------- Assets (B-roll files) ----------------

export type StudioAssetKind = Exclude<StudioBrollKind, 'none'>;
export type StudioAssetStatus =
  'planned' | 'generating' | 'ready' | 'failed' | 'skipped';

// ---------------- AI video providers ----------------

export type StudioVideoProviderId =
  | 'veo' // Google Gemini API (org Gemini key)
  | 'fal' // aggregator: Kling, Luma, Seedance, MiniMax Hailuo, Wan, ...
  | 'replicate' // aggregator
  | 'runway'
  | 'higgsfield' // Higgsfield API (Seedance and more), its own API balance
  | 'heygen' // via Connected Apps (OAuth MCP only)
  | 'flow' // Google Flow in the member's own Chrome (Leadhood Capture), their Google AI plan credits
  | 'tier' // Leadhood quality tier (Smart Mix, Low price, Good, Best): routes to the engines a Super Admin set
  | 'mock'; // dry run / tests

export interface StudioVideoModel {
  id: string; // provider model id, e.g. 'veo-3.1-fast-generate-preview', 'fal-ai/kling-video/v2.1/standard'
  label: string; // e.g. 'Kling 2.1 Standard'
  family: string; // 'veo' | 'kling' | 'luma' | 'seedance' | 'hailuo' | 'wan' | 'runway' | 'heygen'
  usdPerSecond: number; // estimate, verify on the provider's pricing page
  minSeconds: number;
  maxSeconds: number;
  aspects: StudioAspect[];
  imageToVideo: boolean;
  textToVideo: boolean;
  withAudio?: boolean;
  /** Veo 3.1 creative modes this model runs ('text' | 'ingredients' | 'frames' | 'extend'). */
  modes?: string[];
  /** Clip lengths the model accepts (absent: any whole second from min to max). */
  secondsOptions?: number[];
}

export interface StudioVideoProviderInfo {
  id: StudioVideoProviderId;
  label: string;
  /** Key / connection present for this org (read via the AI key service, never org settings directly). */
  available: boolean;
  models: StudioVideoModel[];
}

// ---------------- Settings ----------------

/** Org-wide defaults: organizations.settings.videoStudio. Every key has a UI control. */
export interface StudioOrgSettings {
  defaultAspect: StudioAspect;
  defaultLook: TimelineLookPreset;
  lookIntensity: number; // 0..1, default 0.6
  targetSeconds: number; // 15..120, default 45
  language: string; // default 'en'
  maxTakes: 1 | 2 | 3; // default 3
  teleprompter: {
    speed: number;
    fontSize: number;
    mirror: boolean;
    voiceFollow: boolean;
    countdown: number;
  };
  autoCut: {
    fillers: boolean;
    silences: boolean;
    maxSilenceSec: number;
    aggressiveness: 'gentle' | 'normal' | 'tight';
  };
  broll: {
    productMedia: boolean;
    showcase: boolean;
    aiImages: boolean;
    aiVideo: boolean; // off by default (costly)
    videoProvider: StudioVideoProviderId; // default 'veo'
    videoModel: string; // default 'veo-3.1-fast-generate-preview'
    /** "Generate with" default for B-roll slots: 'auto' (planner suggests) or a tool id. */
    defaultTool: string;
    maxAiVideoClips: number; // per video, default 2
    maxAiVideoUsdPerVideo: number; // default 1.5
    defaultTransition: TimelineTransition; // default 'fade'
  };
  captions: boolean;
  captionStyleId: string; // default 'bold_pop'
  /**
   * How Hindi / Hinglish captions are written: 'auto' = as heard (the Hinglish script rule),
   * 'roman' = Roman letters ("aur asli kaam"), 'native' = Hindi words in Devanagari. Applied at
   * render time; the saved caption words never change.
   */
  captionScript: StudioCaptionScript; // default 'auto'
  music: boolean;
  endCard: boolean;
  logo: boolean;
  autoDraftPost: boolean; // make a social post draft after render
  keepRawTakesDays: number; // default 30, cleanup cron
}

export const STUDIO_DEFAULT_SETTINGS: StudioOrgSettings = {
  defaultAspect: '9:16',
  defaultLook: 'auto',
  lookIntensity: 0.6,
  targetSeconds: 45,
  language: 'en',
  maxTakes: 3,
  teleprompter: {
    speed: 1,
    fontSize: 36,
    mirror: false,
    voiceFollow: true,
    countdown: 3,
  },
  autoCut: {
    fillers: true,
    silences: true,
    maxSilenceSec: 0.6,
    aggressiveness: 'normal',
  },
  broll: {
    productMedia: true,
    showcase: true,
    aiImages: true,
    aiVideo: false,
    // No saved pick: the Smart Mix quality tier (routed through the tier engines, FR-07 / FR-22).
    videoProvider: 'tier',
    videoModel: 'smart_mix',
    defaultTool: 'auto',
    maxAiVideoClips: 2,
    maxAiVideoUsdPerVideo: 1.5,
    defaultTransition: 'fade',
  },
  captions: true,
  captionStyleId: 'bold_pop',
  captionScript: 'auto',
  music: true,
  endCard: true,
  logo: true,
  autoDraftPost: true,
  keepRawTakesDays: 30,
};

/** Writing of Hindi / Hinglish captions (settings.captionScript). */
export const STUDIO_CAPTION_SCRIPTS = ['auto', 'roman', 'native'] as const;
export type StudioCaptionScript = (typeof STUDIO_CAPTION_SCRIPTS)[number];

/** Per-project overrides (studio_projects.settings). */
export type StudioProjectSettings = Partial<
  Omit<StudioOrgSettings, 'keepRawTakesDays'>
>;

/**
 * Gemini model that times caption words in Studio (narration and takes). A Pro model: the cheap
 * Flash model gave late or crammed word times. (gemini-2.5-pro was retired by Google: 404 for
 * new keys, so every take failed at "Listen to the takes".) Env VIDEO_STUDIO_TIMING_MODEL overrides it.
 */
export function studioTimingModel(): string {
  return process.env.VIDEO_STUDIO_TIMING_MODEL?.trim() || 'gemini-3.1-pro-preview';
}

/** Dry-run: no paid media call (any video provider / image). Env VIDEO_STUDIO_AI_DRY_RUN=true (tests, local). */
export function studioAiDryRun(): boolean {
  return (
    String(process.env.VIDEO_STUDIO_AI_DRY_RUN ?? '').toLowerCase() === 'true'
  );
}

// ---------------- Modes, voice + TTS (faceless) ----------------

/**
 * on_camera: person records takes. faceless: TTS narration + B-roll only. avatar: vs-avatar
 * branch makes the A-roll. custom: the choices in studio_projects.settings.build (presenter,
 * voice, scenes) decide; the "Pure AI" preset is a custom project (studio-build.util.ts).
 */
export type StudioProjectMode = 'on_camera' | 'faceless' | 'avatar' | 'custom';
export const STUDIO_PROJECT_MODES: StudioProjectMode[] = [
  'on_camera',
  'faceless',
  'avatar',
  'custom',
];

/** Who is on screen: the person's camera take, an AI avatar, or nobody (scenes only). */
export type StudioPresenter = 'camera' | 'avatar' | 'none';
export const STUDIO_PRESENTERS: StudioPresenter[] = [
  'camera',
  'avatar',
  'none',
];

/**
 * What is heard: the person's own take, an AI voice (ElevenLabs clone or stock voice), the AI
 * clips' own sound (Veo native audio), background music only, or nothing.
 */
export type StudioVoiceSource =
  'take' | 'ai_voice' | 'veo_audio' | 'music' | 'none';
export const STUDIO_VOICE_SOURCES: StudioVoiceSource[] = [
  'take',
  'ai_voice',
  'veo_audio',
  'music',
  'none',
];

/**
 * The default picture of a scene (script line): auto (the planner picks, product media first),
 * product media, an AI clip, an AI picture, a clip the person uploads, or nothing.
 */
export type StudioSceneSource =
  'auto' | 'product' | 'ai_video' | 'ai_image' | 'upload' | 'none';
export const STUDIO_SCENE_SOURCES: StudioSceneSource[] = [
  'auto',
  'product',
  'ai_video',
  'ai_image',
  'upload',
  'none',
];

/** The ready-made starting points. Old modes are presets; pure_ai and custom are mode 'custom'. */
export type StudioBuildPreset =
  'on_camera' | 'faceless' | 'avatar' | 'pure_ai' | 'custom';
export const STUDIO_BUILD_PRESETS_LIST: StudioBuildPreset[] = [
  'on_camera',
  'faceless',
  'avatar',
  'pure_ai',
  'custom',
];

/** How one video is made (studio_projects.settings.build for mode 'custom'). Every key has a UI control. */
export interface StudioBuild {
  preset: StudioBuildPreset;
  presenter: StudioPresenter;
  voice: StudioVoiceSource;
  /** Default picture of every scene; each scene can override it in the script editor. */
  scenes: StudioSceneSource;
  /** Default "Generate with" tool for AI scenes ('auto' = the planner picks). */
  sceneTool: string;
}

/** 'tier': the Leadhood voice tiers (basic | natural | premium | own) routed to the engines behind them. */
export type StudioTtsProviderId = 'elevenlabs' | 'gemini' | 'tier' | 'mock';

export interface StudioTtsVoice {
  id: string; // provider voice id
  name: string;
  kind: 'cloned' | 'stock';
  language?: string;
  previewUrl?: string | null;
  /** studio_voices.id when it is a member's clone. */
  studioVoiceId?: string | null;
  /** A member's clone: it is that member's default voice. */
  isDefault?: boolean;
  /** A member's clone: whose voice it is. */
  userId?: string | null;
}

export interface StudioTtsModel {
  id: string; // e.g. 'eleven_multilingual_v2', 'eleven_flash_v2_5'
  label: string;
  usdPer1kChars: number; // estimate, verify on ElevenLabs pricing
  languages: string[];
}

export interface StudioTtsProviderInfo {
  id: StudioTtsProviderId;
  label: string;
  available: boolean; // key present (read via the AI key service)
  models: StudioTtsModel[];
  canClone: boolean;
}

/** studio_projects.voice for faceless projects. */
export interface StudioProjectVoice {
  provider: StudioTtsProviderId;
  model: string;
  voiceId: string; // provider voice id
  studioVoiceId?: string | null;
  stability?: number; // 0..1
  similarity?: number; // 0..1
  speed?: number; // 0.7..1.2
  /** Generated narration (studio/ key) + its word timings (ms), filled by the 'narrate' step. */
  narrationKey?: string | null;
  narrationMs?: number | null;
  words?: TimelineCaptionWord[];
  costUsd?: number;
  dryRun?: boolean;
  /** Fingerprint of the text + voice the narration was made from (a re-run with the same skips TTS). */
  narrationHash?: string | null;
  /** When the narration was made (ISO). */
  narratedAt?: string | null;
  /** Earlier narration files, kept until a new timeline no longer needs them. */
  previousKeys?: string[];
}

export type StudioVoiceStatus =
  'sample_uploaded' | 'cloning' | 'ready' | 'failed' | 'deleted';

/** A member's cloned voice as the apps see it (studio_voices row without the sample key). */
export interface StudioMemberVoice {
  id: string;
  userId: string;
  userName?: string | null;
  name: string;
  provider: StudioTtsProviderId;
  providerVoiceId: string | null;
  status: StudioVoiceStatus;
  sampleSeconds: string | null;
  dryRun: boolean;
  /** The member's default voice (one per member). */
  isDefault: boolean;
  error: string | null;
  consentAt: string | Date | null;
  createdAt: string | Date;
}

/** A voice sample is at most 25 MB (2 minutes of WebM / M4A is far less). */
export const STUDIO_VOICE_SAMPLE_MAX_BYTES = 25 * 1024 * 1024;
/** Sample formats the voice sampler may send (`?mimeType=`). */
export const STUDIO_VOICE_SAMPLE_MIME_TYPES = [
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
] as const;

/** Synthetic takes (faceless narration, avatar clip): no proxy, no transcription, no auto-cut. */
export const STUDIO_SYNTHETIC_TAKE_DEVICES = ['tts', 'avatar'] as const;

/**
 * Google Flow through the member's own Chrome (organizations.settings.videoStudio.flow). Every key
 * has a UI control (Studio → Settings → Google Flow card). The Super Admin module `videoStudioFlow`
 * must be on as well.
 */
export interface StudioFlowSettings {
  /** The org lets members make B-roll in Google Flow with their own Google AI plan. */
  enabled: boolean;
  /** Flow clips + pictures one member's Chrome makes per day (India day). */
  dailyCap: number;
  /** The B-roll planner uses Flow when the member's Chrome is online, whatever provider is saved. */
  preferWhenOnline: boolean;
  /** When Flow cannot make a clip, use the paid Veo API instead (only if the person picks this). */
  fallbackToVeo: boolean;
  /** Also make a thumbnail picture in Flow (Nano Banana) for each finished video. */
  thumbnails: boolean;
}

export const STUDIO_DEFAULT_FLOW: StudioFlowSettings = {
  enabled: true,
  dailyCap: 10,
  preferWhenOnline: true,
  fallbackToVeo: false,
  thumbnails: false,
};

/**
 * Skill and reference video limits (organizations.settings.videoStudio.library). Each value is
 * capped by the org's plan (studio-library.util.ts); every key has a UI control.
 */
export interface StudioLibrarySettings {
  maxSkills: number;
  maxSkillZipMb: number;
  maxReferences: number;
  maxReferenceMb: number;
  maxReferenceSeconds: number;
}

export const STUDIO_DEFAULT_LIBRARY: StudioLibrarySettings = {
  maxSkills: 100,
  maxSkillZipMb: 25,
  maxReferences: 60,
  maxReferenceMb: 140,
  maxReferenceSeconds: 180,
};

/** Org defaults for faceless (organizations.settings.videoStudio.faceless). Every key has a UI control. */
export interface StudioFacelessSettings {
  enabled: boolean; // default true (only matters when the studio module is on)
  ttsProvider: StudioTtsProviderId; // default 'gemini' (the cheaper voice; ElevenLabs for clones)
  ttsModel: string; // default 'gemini-2.5-flash-preview-tts'
  stockVoiceId: string | null; // default stock voice when the member has no clone
  preferClonedVoice: boolean; // default true
  /** Faceless B-roll defaults to org product media + Ken Burns; AI clips optional. */
  aiVideo: boolean; // default false
  voiceSampleMinSeconds: number; // default 60
  voiceSampleMaxSeconds: number; // default 120
}

export const STUDIO_DEFAULT_FACELESS: StudioFacelessSettings = {
  enabled: true,
  // No saved pick: the Basic voice tier (routed through the voice tier engines).
  ttsProvider: 'tier',
  ttsModel: 'basic',
  stockVoiceId: null,
  preferClonedVoice: true,
  aiVideo: false,
  voiceSampleMinSeconds: 60,
  voiceSampleMaxSeconds: 120,
};

// ---------------- Animated captions + polish (rev 4, vs-captions) ----------------

/**
 * Caption presets of the vs-captions engine (frontend/src/components/video-studio/captions/core).
 * The SAME code draws the editor preview and the final render overlay (headless HyperFrames);
 * the ASS captions of the ffmpeg engine are only a fallback. Old ids (bold_pop, clean_line) still
 * work there as aliases. The catalog is 22 animation families × 10 colour looks (`pop`,
 * `pop__sunset`, …), read from the caption bundle itself so the list never drifts.
 */
export type StudioCaptionPresetId = string;
export const STUDIO_CAPTION_PRESETS: StudioCaptionPresetId[] = captionPresetIds();

export type StudioCaptionFont =
  'anton' | 'montserrat' | 'poppins' | 'oswald' | 'noto';
export const STUDIO_CAPTION_FONTS: StudioCaptionFont[] = [
  'anton',
  'montserrat',
  'poppins',
  'oswald',
  'noto',
];

/** `captions.options` of Timeline v1 (vs-captions CaptionOptions); every field optional. */
export interface StudioCaptionOptions {
  font?: StudioCaptionFont;
  /** Font size multiplier 0.6..1.6. */
  size?: number;
  position?: 'bottom' | 'middle' | 'top';
  /** Animation speed multiplier 0.5..2. */
  speed?: number;
  /** Outline multiplier 0..2. */
  stroke?: number;
  shadow?: boolean;
  uppercase?: boolean;
  maxWords?: number;
  maxLines?: number;
  colors?: Partial<
    Record<
      'text' | 'active' | 'emphasis' | 'stroke' | 'box' | 'primary' | 'accent',
      string
    >
  >;
  /** Numbers and prices lit up even when not in keywords. */
  autoEmphasis?: boolean;
  polish?: {
    punchIn?: boolean;
    lowerThirds?: boolean;
    ctaCard?: boolean;
    sfx?: boolean;
  };
}

/** Timeline v1 optional caption fields (renderers that do not know them ignore them). */
export interface TimelineCaptionsExt {
  /** Words / phrases to emphasise: product names the AI picked. */
  keywords?: string[];
  options?: StudioCaptionOptions;
}

/** Org polish settings (organizations.settings.videoStudio.polish). Every key has a UI control. */
export interface StudioPolishSettings {
  /** Animated captions overlay (vs-captions). Off = simple burned-in captions. */
  animatedCaptions: boolean;
  captionPreset: StudioCaptionPresetId;
  captionFont: StudioCaptionFont;
  /** 0.6..1.6 */
  captionSize: number;
  captionPosition: 'bottom' | 'middle' | 'top';
  /** 0.5..2 */
  captionSpeed: number;
  uppercase: boolean;
  /** Product names in the script are lit up in the captions. */
  aiKeywordEmphasis: boolean;
  /** Numbers and prices lit up. */
  autoEmphasis: boolean;
  /** Small zooms on emphasised words. */
  punchIns: boolean;
  /** Animated lower third (name, title). */
  lowerThirds: boolean;
  /** Animated end card + logo sting. */
  ctaCard: boolean;
  /** Whoosh / pop sounds (CC0, bundled). */
  sfx: boolean;
}

export const STUDIO_DEFAULT_POLISH: StudioPolishSettings = {
  animatedCaptions: true,
  captionPreset: 'bounce',
  captionFont: 'montserrat',
  captionSize: 1,
  captionPosition: 'bottom',
  captionSpeed: 1,
  uppercase: false,
  aiKeywordEmphasis: true,
  autoEmphasis: true,
  punchIns: true,
  lowerThirds: true,
  ctaCard: true,
  // On by default (owner 2026-11-19: edited videos had no sound effects); off in Studio settings.
  sfx: true,
};

/** `captions.options` for a timeline from the polish settings. */
export function captionOptionsFromPolish(
  p: StudioPolishSettings,
): StudioCaptionOptions {
  return {
    font: p.captionFont,
    size: p.captionSize,
    position: p.captionPosition,
    speed: p.captionSpeed,
    uppercase: p.uppercase,
    autoEmphasis: p.autoEmphasis,
    polish: {
      punchIn: p.punchIns,
      lowerThirds: p.lowerThirds,
      ctaCard: p.ctaCard,
      sfx: p.sfx,
    },
  };
}

// ---------------- Morning brief plans (docs/video-studio/scripts-wave.md §1) ----------------

/** `mixed` alternates on_camera and faceless drafts; `pure_ai` makes Pure AI drafts. */
export type StudioBriefPlanMode =
  Exclude<StudioProjectMode, 'custom'> | 'pure_ai' | 'mixed';
export const STUDIO_BRIEF_PLAN_MODES: StudioBriefPlanMode[] = [
  'on_camera',
  'faceless',
  'avatar',
  'pure_ai',
  'mixed',
];
export type StudioBriefTone = NonNullable<StudioScriptSource['tone']>;
export const STUDIO_BRIEF_TONES: StudioBriefTone[] = [
  'friendly',
  'expert',
  'energetic',
  'calm',
];
export const STUDIO_BRIEF_LANGUAGES = ['en', 'hi', 'hinglish'] as const;
export type StudioBriefLanguage = (typeof STUDIO_BRIEF_LANGUAGES)[number];

export interface StudioBriefPlanRecipients {
  userIds: string[];
  /** work_teams ids: every member of the team gets their own drafts. */
  teamIds: string[];
  /** work_groups ids: the people who do the group's work (step assignees, checklist doers). */
  workGroupIds: string[];
}

export interface StudioBriefPlanFocus {
  productIds: string[];
  categoryIds: string[];
  offerIds: string[];
  /** The social post ideas (what customers keep asking). */
  useIdeas: boolean;
  /** Products added in the last 30 days. */
  useNewStock: boolean;
}

/** One plan in organizations.settings.videoStudio.briefPlans. Every key has a UI control. */
export interface StudioBriefPlan {
  id: string;
  name: string;
  enabled: boolean;
  recipients: StudioBriefPlanRecipients;
  time: string; // 'HH:mm', org local
  days: number[]; // 0 = Sunday … 6 = Saturday
  count: number; // 1..5 scripts per person per morning
  mode: StudioBriefPlanMode;
  instructions: string; // ≤ 2000, the AI follows it
  focus: StudioBriefPlanFocus;
  tone: StudioBriefTone | null; // null = the brand tone
  language: StudioBriefLanguage;
  targetSeconds: number; // 15..120
  aspect: StudioAspect;
  notify: boolean;
  createdBy: string | null;
  createdAt: string; // ISO
  updatedAt: string; // ISO
}
