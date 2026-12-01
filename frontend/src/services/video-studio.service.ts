import { CAPTION_STYLE_IDS } from '@/components/video-studio/captions/core/styles';
import api from '@/utils/api';
import { studioIntentKey } from '@/components/social/studio/credits/studio-idempotency';
import type { CutTransition, Effects, VoiceEnhance, ZoomKeyframe } from '@/components/video-studio/editor/timeline.types';
export type { CutTransition, Effects, VoiceEnhance, ZoomKeyframe } from '@/components/video-studio/editor/timeline.types';

/**
 * AI + Human Video Studio web client. Mirrors backend/src/modules/video-studio/studio.types.ts
 * (change both together). Plan: docs/video-studio/plan.md
 */

export type StudioAspect = '9:16' | '1:1' | '16:9';
export const STUDIO_ASPECTS: StudioAspect[] = ['9:16', '1:1', '16:9'];
export const STUDIO_MAX_TAKES = 3;
export const STUDIO_MAX_TAKE_SECONDS = 180;
/** Every take part except the last is exactly this size (the server's partBytes; R2 needs equal parts). */
export const STUDIO_UPLOAD_PART_BYTES = 8 * 1024 * 1024;
export const STUDIO_MAX_TAKE_BYTES = 400 * 1024 * 1024;

export type StudioProjectStatus =
  | 'draft'
  | 'ready_to_record'
  | 'recorded'
  | 'processing'
  | 'editing'
  | 'rendering'
  | 'rendered'
  | 'posted'
  | 'failed';
export type StudioTakeStatus = 'uploading' | 'uploaded' | 'transcribing' | 'ready' | 'failed';
export type StudioStep =
  | 'narrate'
  | 'proxy'
  | 'transcribe'
  | 'pick'
  | 'cut'
  | 'grade'
  | 'broll'
  | 'generate'
  | 'timeline'
  | 'render';
/** Every pipeline step in run order; 'narrate' runs for faceless videos only (see studioPipelineSteps). */
export const STUDIO_STEPS: StudioStep[] = [
  'narrate',
  'proxy',
  'transcribe',
  'pick',
  'cut',
  'grade',
  'broll',
  'generate',
  'timeline',
  'render',
];

export interface StudioScriptSource {
  productIds?: string[];
  offerId?: string | null;
  postIdeaId?: string | null;
  topic?: string | null;
  brief?: string | null;
  targetSeconds?: number;
  tone?: 'friendly' | 'expert' | 'energetic' | 'calm';
  /** Video skills this project follows (review: "Turn into a rule" saves to one of them). */
  skillIds?: string[] | null;
  /** Reference videos / photos to copy the style of (at most 3). */
  referenceIds?: string[] | null;
  /** "Use my own script": the person's words (may hold `@[Name](product:<uuid>)` tokens). */
  userScript?: string | null;
  /** Free-text rules the script must follow (the Brief's notes). */
  instructions?: string | null;
  /** Extra pictures / clips for the planner (this org's storage keys, at most 10). */
  extraAssetKeys?: string[] | null;
}

export type TimelineBrollKind = 'product_photo' | 'product_video' | 'ai_video' | 'ai_image' | 'stock';
/** Script slot kinds: Timeline kinds + 'showcase' (rendered to a product clip) + 'none'. */
export type StudioBrollKind = TimelineBrollKind | 'showcase' | 'none';

export interface StudioBrollSlot {
  id: string;
  lineId: string;
  kind: StudioBrollKind;
  description: string;
  productId?: string | null;
  startPct?: number;
  endPct?: number;
  /** This scene's own "Generate with" pick (a tool id); absent = the video's scene default. */
  tool?: string | null;
  /** How a product drives this scene (@product scenes); kept only with a productId. */
  productScene?: StudioProductScene | null;
}
export type StudioProductScene = 'room' | 'texture' | 'before_after' | 'showroom';
export interface StudioScriptLine {
  id: string;
  text: string;
  role?: 'hook' | 'body' | 'cta';
  estSeconds: number;
}
export interface StudioScript {
  title: string;
  hook: string;
  lines: StudioScriptLine[];
  brollSlots: StudioBrollSlot[];
  cta: string;
  hashtags: string[];
  language: string;
  estSeconds: number;
  editedByUser?: boolean;
}

export interface StudioRecordingChecks {
  light?: number;
  lightOk?: boolean;
  noiseDb?: number;
  noiseOk?: boolean;
  faceCentered?: boolean;
  faceSizeOk?: boolean;
  teleprompter?: { speed: number; fontSize: number; mirror: boolean; voiceFollow: boolean };
}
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
  matchRatio?: number;
}
export interface StudioTakeScore {
  overall: number;
  fluency: number;
  scriptMatch: number;
  energy?: number;
  audio?: number;
  notes?: string[];
}
export interface StudioTakePlan {
  bestTakeId: string | null;
  lines: Array<{ lineId: string; takeId: string; start: number; end: number; confidence: number }>;
  reason?: string;
}

// ---------------- Timeline v1 (shared EDL; ms; media keys are R2 keys) ----------------

export type TimelineLookPreset = 'natural' | 'warm' | 'cool' | 'vivid' | 'cinematic' | 'mono' | 'auto';
export const TIMELINE_LOOK_PRESETS: TimelineLookPreset[] = ['auto', 'natural', 'warm', 'cool', 'vivid', 'cinematic', 'mono'];
export interface TimelineFaceBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Pro editor fields (same as components/video-studio/editor/timeline.types.ts). */

export interface TimelineAroll {
  id: string;
  takeKey: string;
  srcInMs: number;
  srcOutMs: number;
  atMs: number;
  faceBox?: TimelineFaceBox;
  speed?: number;
  transitionIn?: CutTransition;
  effects?: Effects;
  zoom?: ZoomKeyframe[];
}
export type TimelineTransition = 'cut' | 'fade' | 'slide' | 'zoom';
export type TimelineMotion = 'kenburns_in' | 'kenburns_out' | 'pan_left' | 'pan_right' | 'none';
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
  speed?: number;
  effects?: Effects;
  pip?: { x: number; y: number; w: number };
}
export interface TimelineCaptionWord {
  text: string;
  startMs: number;
  endMs: number;
}
export interface TimelineCaptions {
  styleId: string;
  words: TimelineCaptionWord[];
}
export type TimelineOverlayKind = 'logo' | 'lower_third' | 'cta' | 'text' | 'sticker' | 'shape';
export interface TimelineOverlay {
  kind: TimelineOverlayKind;
  atMs: number;
  durMs: number;
  props: Record<string, unknown>;
}
export interface TimelineV1 {
  version: 1;
  aspect: StudioAspect;
  fps: 30;
  look: { preset: TimelineLookPreset; intensity: number };
  effects?: Effects;
  transitions?: { default?: CutTransition };
  audio: {
    denoise: boolean;
    targetLufs: number;
    enhance?: VoiceEnhance;
    music?: { trackKey: string; volume: number; duck: boolean };
  };
  aroll: TimelineAroll[];
  broll: TimelineBroll[];
  captions?: TimelineCaptions & TimelineCaptionsExt;
  /** Optional extension (rev 4): punch-ins + SFX. */
  overlays: TimelineOverlay[];
}
export type StudioTimeline = TimelineV1;
export interface StudioTimelineMeta {
  brollAssets: Record<string, { assetId: string | null; slotId: string | null }>;
  /** Set when music was on but the organization had no music track for this edit. */
  musicMissing?: string;
}

export type StudioAssetKind = Exclude<StudioBrollKind, 'none'>;
export type StudioAssetStatus = 'planned' | 'generating' | 'ready' | 'failed' | 'skipped';

// ---------------- AI video providers ----------------

export type StudioVideoProviderId = 'flow' | 'veo' | 'fal' | 'replicate' | 'runway' | 'higgsfield' | 'heygen' | 'mock';
export interface StudioVideoModel {
  id: string;
  label: string;
  family: string;
  usdPerSecond: number;
  minSeconds: number;
  maxSeconds: number;
  aspects: StudioAspect[];
  imageToVideo: boolean;
  textToVideo: boolean;
  withAudio?: boolean;
}
export interface StudioVideoProviderInfo {
  id: StudioVideoProviderId;
  label: string;
  available: boolean;
  models: StudioVideoModel[];
}

/** Caption writing: as heard, Hinglish in Roman letters, or Hindi words in Devanagari. */
export type StudioCaptionScript = 'auto' | 'roman' | 'native';

export interface StudioOrgSettings {
  defaultAspect: StudioAspect;
  defaultLook: TimelineLookPreset;
  lookIntensity: number;
  targetSeconds: number;
  language: string;
  maxTakes: 1 | 2 | 3;
  teleprompter: { speed: number; fontSize: number; mirror: boolean; voiceFollow: boolean; countdown: number };
  autoCut: { fillers: boolean; silences: boolean; maxSilenceSec: number; aggressiveness: 'gentle' | 'normal' | 'tight' };
  broll: {
    productMedia: boolean;
    showcase: boolean;
    aiImages: boolean;
    aiVideo: boolean;
    videoProvider: StudioVideoProviderId;
    videoModel: string;
    maxAiVideoClips: number;
    maxAiVideoUsdPerVideo: number;
    defaultTransition: TimelineTransition;
    /** "Generate with" default: 'auto' (the AI suggests per slot) or a tool id (may be missing on an older server). */
    defaultTool?: string;
  };
  captions: boolean;
  captionStyleId: string;
  /** How Hindi / Hinglish captions are written (render time; the saved words stay as heard). */
  captionScript?: StudioCaptionScript;
  music: boolean;
  endCard: boolean;
  logo: boolean;
  autoDraftPost: boolean;
  keepRawTakesDays: number;
}
export type StudioProjectSettings = Partial<Omit<StudioOrgSettings, 'keepRawTakesDays'>>;

// ---------------- Modes, voice + TTS (faceless) ----------------

export type StudioProjectMode = 'on_camera' | 'faceless' | 'avatar' | 'custom';
export const STUDIO_PROJECT_MODES: StudioProjectMode[] = ['on_camera', 'faceless', 'avatar', 'custom'];

// ---------------- How a video is made (mirrors backend studio-build.util.ts) ----------------

export type StudioPresenter = 'camera' | 'avatar' | 'none';
export const STUDIO_PRESENTERS: StudioPresenter[] = ['camera', 'avatar', 'none'];
export type StudioVoiceSource = 'take' | 'ai_voice' | 'veo_audio' | 'music' | 'none';
export const STUDIO_VOICE_SOURCES: StudioVoiceSource[] = ['take', 'ai_voice', 'veo_audio', 'music', 'none'];
export type StudioSceneSource = 'auto' | 'product' | 'ai_video' | 'ai_image' | 'upload' | 'none';
export const STUDIO_SCENE_SOURCES: StudioSceneSource[] = ['auto', 'product', 'ai_video', 'ai_image', 'upload', 'none'];
export type StudioBuildPreset = 'on_camera' | 'faceless' | 'avatar' | 'pure_ai' | 'custom';
export const STUDIO_BUILD_PRESETS_LIST: StudioBuildPreset[] = ['on_camera', 'faceless', 'avatar', 'pure_ai', 'custom'];

export interface StudioBuild {
  preset: StudioBuildPreset;
  presenter: StudioPresenter;
  voice: StudioVoiceSource;
  scenes: StudioSceneSource;
  /** Default "Generate with" tool for AI scenes ('auto' = the planner picks). */
  sceneTool: string;
}
export type StudioBuildPatch = Partial<StudioBuild>;

/** The voices a presenter can have (same rule as the server). */
export function studioVoicesFor(presenter: StudioPresenter): StudioVoiceSource[] {
  if (presenter === 'camera') return ['take'];
  if (presenter === 'avatar') return ['ai_voice'];
  return ['ai_voice', 'veo_audio', 'music', 'none'];
}

/** A project's build: the server's resolved one, else the preset of its mode (older server). */
export function studioBuildOf(project: Pick<StudioProject, 'mode'> & { build?: StudioBuild | null }): StudioBuild {
  if (project.build) return project.build;
  const mode = project.mode ?? 'on_camera';
  if (mode === 'faceless') return { preset: 'faceless', presenter: 'none', voice: 'ai_voice', scenes: 'auto', sceneTool: 'auto' };
  if (mode === 'avatar') return { preset: 'avatar', presenter: 'avatar', voice: 'ai_voice', scenes: 'auto', sceneTool: 'auto' };
  if (mode === 'custom') return { preset: 'custom', presenter: 'none', voice: 'ai_voice', scenes: 'auto', sceneTool: 'auto' };
  return { preset: 'on_camera', presenter: 'camera', voice: 'take', scenes: 'auto', sceneTool: 'auto' };
}

/** The pipeline a build runs: camera takes, an avatar clip, or a narration track. */
export function studioPipelineMode(build: Pick<StudioBuild, 'presenter'>): 'on_camera' | 'faceless' | 'avatar' {
  if (build.presenter === 'camera') return 'on_camera';
  if (build.presenter === 'avatar') return 'avatar';
  return 'faceless';
}

/** The pipeline of a project row (old mode, or the presenter of a custom build). */
export function studioProjectPipeline(
  project: Pick<StudioProject, 'mode'> & { build?: StudioBuild | null },
): 'on_camera' | 'faceless' | 'avatar' {
  return studioPipelineMode(studioBuildOf(project));
}

/** A preset as the server lists it in /config. */
export interface StudioBuildPresetInfo extends StudioBuild {
  id: StudioBuildPreset;
  mode: StudioProjectMode;
  help: string;
}
export type StudioTtsProviderId = 'elevenlabs' | 'gemini' | 'mock';
export interface StudioTtsVoice {
  id: string;
  name: string;
  kind: 'cloned' | 'stock';
  language?: string;
  previewUrl?: string | null;
  studioVoiceId?: string | null;
  /** A member's clone: it is that member's default voice. */
  isDefault?: boolean;
  /** A member's clone: whose voice it is. */
  userId?: string | null;
}
export interface StudioTtsModel {
  id: string;
  label: string;
  usdPer1kChars: number;
  languages: string[];
}
export interface StudioTtsProviderInfo {
  id: StudioTtsProviderId;
  label: string;
  available: boolean;
  models: StudioTtsModel[];
  canClone: boolean;
}
export interface StudioProjectVoice {
  provider: StudioTtsProviderId;
  model: string;
  voiceId: string;
  studioVoiceId?: string | null;
  stability?: number;
  similarity?: number;
  speed?: number;
  narrationKey?: string | null;
  narrationMs?: number | null;
  words?: TimelineCaptionWord[];
  costUsd?: number;
  dryRun?: boolean;
  /** Fingerprint of the text + voice the narration was made from (server-written). */
  narrationHash?: string | null;
  /** When the narration was made (ISO, server-written). */
  narratedAt?: string | null;
}
export type StudioVoiceStatus = 'sample_uploaded' | 'cloning' | 'ready' | 'failed' | 'deleted';
export interface StudioFacelessSettings {
  enabled: boolean;
  ttsProvider: StudioTtsProviderId;
  ttsModel: string;
  stockVoiceId: string | null;
  preferClonedVoice: boolean;
  aiVideo: boolean;
  voiceSampleMinSeconds: number;
  voiceSampleMaxSeconds: number;
}
/** Server defaults for faceless (same as backend STUDIO_DEFAULT_FACELESS). */
export const STUDIO_DEFAULT_FACELESS: StudioFacelessSettings = {
  enabled: true,
  ttsProvider: 'elevenlabs',
  ttsModel: 'eleven_multilingual_v2',
  stockVoiceId: null,
  preferClonedVoice: true,
  aiVideo: false,
  voiceSampleMinSeconds: 60,
  voiceSampleMaxSeconds: 120,
};
export interface StudioMemberVoice {
  id: string;
  /** The member the voice belongs to (owner/admin see every member's voice). */
  userId: string;
  userName?: string | null;
  name: string;
  provider: StudioTtsProviderId;
  providerVoiceId: string | null;
  status: StudioVoiceStatus;
  sampleSeconds: string | null;
  dryRun: boolean;
  /** The member's default voice (a member keeps several, one default). */
  isDefault: boolean;
  error: string | null;
  /** When the member ticked the consent box (the consent text is stored with it). */
  consentAt: string | null;
  createdAt: string;
}
/** Mic checks the voice sampler made before the recording (stored with the voice). */
export interface StudioVoiceSampleChecks {
  noiseDb?: number;
  noiseOk?: boolean;
  peakDb?: number;
}
/** Body of `PUT /projects/:id/voice` (also `voice` of a new faceless project). */
export interface StudioProjectVoiceInput {
  voiceId: string;
  provider?: StudioTtsProviderId;
  model?: string;
  studioVoiceId?: string | null;
  stability?: number;
  similarity?: number;
  speed?: number;
}
/** Rename and / or make the default (a voice or a saved avatar). */
export interface StudioItemPatch {
  name?: string;
  isDefault?: true;
}

// ---------------- Saved avatars (avatar mode) ----------------

export type StudioAvatarKind = 'stock' | 'photo' | 'vrm';
export interface StudioAvatarPoint {
  x: number;
  y: number;
}
export interface StudioAvatarLandmarks {
  leftEye: StudioAvatarPoint;
  rightEye: StudioAvatarPoint;
  mouth: StudioAvatarPoint;
  mouthWidth: number;
}
export interface StudioSavedAvatar {
  id: string;
  userId: string;
  userName: string | null;
  name: string;
  kind: StudioAvatarKind;
  stockId: string | null;
  landmarks: StudioAvatarLandmarks | null;
  mimeType: string | null;
  sizeBytes: number | null;
  /** stock: always; photo / VRM: once the file is stored. */
  ready: boolean;
  /** The member's default avatar (one per member). */
  isDefault: boolean;
  /** The caller may rename, set as default or delete it. */
  canManage: boolean;
  /** API path of the photo / VRM file (fetch with auth, e.g. avatarFileBlob). */
  filePath: string | null;
  /** FR-29: consent record of the person shown (photo / 3D avatars; missing on an older server). */
  consentId?: string | null;
  consentAt?: string | null;
  /** FR-23: moved into this member's name from another member. */
  transferredFrom?: string | null;
  transferredAt?: string | null;
  /** An owner / admin may take it into their own name. */
  canTransfer?: boolean;
  createdAt: string;
}

/** FR-29: consent of a real person before an avatar / digital twin of them is made. */
export interface StudioConsent {
  id: string;
  subjectKind: 'avatar' | 'twin' | 'voice' | string;
  personName: string;
  purpose: string;
  consentedAt: string;
  recordedBy: string | null;
  recordedByName: string | null;
  hasFile: boolean;
  fileMime: string | null;
  filePath: string | null;
  revokedAt: string | null;
}

/** FR-32: one brand / pronunciation word. */
export interface StudioDictionaryEntry {
  word: string;
  say?: string;
  heard?: string[];
}

export interface StudioDictionaryView {
  entries: StudioDictionaryEntry[];
  platformEntries: StudioDictionaryEntry[];
  canEdit: boolean;
}

/** FR-33: the video ready for WhatsApp (9:16, at most 16 MB). */
export interface StudioWhatsappFile {
  url: string;
  sizeBytes: number;
  reencoded: boolean;
  waLink: string;
  fileName: string;
}
/** The avatar an avatar video uses (studio_projects.avatar). */
export type StudioProjectAvatar = { kind: 'stock'; stockId: string } | { kind: 'saved'; avatarId: string };

/** Word timings of an avatar clip (ms), as the avatar speech provider gave them. */
export interface StudioAvatarTakeWord {
  text: string;
  startMs: number;
  endMs: number;
}

/** Pipeline steps a project of this mode runs (faceless narrates first; synthetic A-roll skips proxy + transcribe). */
export function studioPipelineSteps(mode: 'on_camera' | 'faceless' | 'avatar' | StudioProjectMode | null | undefined): StudioStep[] {
  if (mode === 'faceless') return STUDIO_STEPS.filter((s) => s !== 'proxy' && s !== 'transcribe');
  if (mode === 'avatar') return STUDIO_STEPS.filter((s) => s !== 'narrate' && s !== 'proxy' && s !== 'transcribe');
  return STUDIO_STEPS.filter((s) => s !== 'narrate');
}


// ---------------- Animated captions + polish (rev 4, vs-captions) ----------------

/**
 * Caption presets of the vs-captions engine (components/video-studio/captions/core): the same
 * code draws the editor preview and the render overlay: 22 animation families × 10 colour looks.
 */
export type StudioCaptionPresetId = string;
export const STUDIO_CAPTION_PRESETS: StudioCaptionPresetId[] = CAPTION_STYLE_IDS;
export type StudioCaptionFont = 'anton' | 'montserrat' | 'poppins' | 'oswald' | 'noto';
export const STUDIO_CAPTION_FONTS: StudioCaptionFont[] = ['anton', 'montserrat', 'poppins', 'oswald', 'noto'];

/** `captions.options` of Timeline v1 (vs-captions CaptionOptions). */
export interface StudioCaptionOptions {
  font?: StudioCaptionFont;
  size?: number;
  position?: 'bottom' | 'middle' | 'top';
  speed?: number;
  stroke?: number;
  shadow?: boolean;
  uppercase?: boolean;
  maxWords?: number;
  maxLines?: number;
  colors?: Partial<Record<'text' | 'active' | 'emphasis' | 'stroke' | 'box' | 'primary' | 'accent', string>>;
  autoEmphasis?: boolean;
  polish?: { punchIn?: boolean; lowerThirds?: boolean; ctaCard?: boolean; sfx?: boolean };
}

/** Timeline v1 optional caption fields. */
export interface TimelineCaptionsExt {
  keywords?: string[];
  options?: StudioCaptionOptions;
}

/** Org polish settings (organizations.settings.videoStudio.polish). Every key has a UI control. */
export interface StudioPolishSettings {
  animatedCaptions: boolean;
  captionPreset: StudioCaptionPresetId;
  captionFont: StudioCaptionFont;
  captionSize: number;
  captionPosition: 'bottom' | 'middle' | 'top';
  captionSpeed: number;
  uppercase: boolean;
  aiKeywordEmphasis: boolean;
  autoEmphasis: boolean;
  punchIns: boolean;
  lowerThirds: boolean;
  ctaCard: boolean;
  sfx: boolean;
}

export const STUDIO_DEFAULT_POLISH: StudioPolishSettings = {
  animatedCaptions: true,
  captionPreset: 'pop',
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
  sfx: false,
};

// ---------------- API rows ----------------

export interface StudioProject {
  id: string;
  title: string;
  /** The "Made by ventaiq.ai" mark: on until paid off for this video (price in USD, shown as credits). */
  watermark?: { removed: boolean; removeUsd: number; removable?: boolean };
  status: StudioProjectStatus;
  mode: StudioProjectMode;
  /** How the video is made (presenter, voice, scenes), resolved by the server. */
  build?: StudioBuild;
  /** Faceless narration voice + its generated audio (null for on-camera). */
  voice: StudioProjectVoice | null;
  /** Avatar videos: the presenter picked for this video (null = the member's default avatar). */
  avatar?: StudioProjectAvatar | null;
  aspect: StudioAspect;
  language: string;
  source: StudioScriptSource;
  script: StudioScript | null;
  settings: StudioProjectSettings;
  timeline: StudioTimeline | null;
  timelineMeta: StudioTimelineMeta;
  bestTakePlan: StudioTakePlan | null;
  step: StudioStep | null;
  progress: number;
  error: string | null;
  /** A busy video: waiting in line (#position) or running (FR-27). */
  queue?: StudioQueueState | null;
  costUsd: string;
  videoId: string | null;
  materialId: string | null;
  socialPostId: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** Made in the chat-first studio (Chitra). false = an old project (offer "Recreate"); absent on older servers. */
  agent?: boolean;
}
export interface StudioTake {
  id: string;
  projectId: string;
  takeNumber: number;
  status: StudioTakeStatus;
  mimeType: string | null;
  sizeBytes: number | null;
  durationSec: string | null;
  width: number | null;
  height: number | null;
  device: string | null;
  checks: StudioRecordingChecks;
  transcript: StudioTranscript | null;
  score: StudioTakeScore | null;
  hasProxy: boolean;
  error: string | null;
  createdAt: string;
}
export interface StudioAsset {
  id: string;
  slotId: string | null;
  kind: StudioAssetKind;
  status: StudioAssetStatus;
  productId: string | null;
  prompt: string | null;
  durationSec: string | null;
  estimatedCostUsd: string;
  costUsd: string;
  dryRun: boolean;
  previewUrl: string | null;
  provider: StudioVideoProviderId | null;
  model: string | null;
  error: string | null;
}
/** Google Flow in the member's own Chrome (organizations.settings.videoStudio.flow). */
export interface StudioFlowSettings {
  enabled: boolean;
  dailyCap: number;
  preferWhenOnline: boolean;
  fallbackToVeo: boolean;
  thumbnails: boolean;
}
export const STUDIO_DEFAULT_FLOW: StudioFlowSettings = {
  enabled: true,
  dailyCap: 10,
  preferWhenOnline: true,
  fallbackToVeo: false,
  thumbnails: false,
};
/** The AI model of each Studio job (organizations.settings.videoStudio.models); null = Automatic. */
export const STUDIO_MODEL_JOBS = ['script', 'planning', 'timings', 'image'] as const;
export type StudioModelJob = (typeof STUDIO_MODEL_JOBS)[number];
export type StudioAiModels = Record<StudioModelJob, string | null>;
export const STUDIO_DEFAULT_MODELS: StudioAiModels = { script: null, planning: null, timings: null, image: null };
/** One model a job can use, with the price of one typical job (USD; shown as credits only). */
export interface StudioModelOption {
  value: string;
  label: string;
  provider: string;
  usd: number;
  /** false = not on the key's live model list (retired / unknown): Automatic fallback answers instead. */
  live: boolean;
}
export type StudioModelUnit = 'script' | 'video' | 'minute' | 'image';
export interface StudioModelJobInfo {
  job: StudioModelJob;
  unit: StudioModelUnit;
  pick: string | null;
  /** What Automatic runs on today (the first live model of its fallback list). */
  auto: { model: string; usd: number };
  options: StudioModelOption[];
}
export interface StudioModelOptions {
  jobs: StudioModelJobInfo[];
  voice: { unit: StudioModelUnit; provider: string; model: string; options: StudioModelOption[] };
  geminiKey: boolean;
  deadModels: string[];
}
/** Org settings as the server resolves them: the base keys plus faceless, polish and flow. */
export interface StudioResolvedSettings extends StudioOrgSettings {
  faceless: StudioFacelessSettings;
  polish: StudioPolishSettings;
  /** Missing on an older server. */
  flow?: StudioFlowSettings;
  /** Missing on an older server. */
  models?: StudioAiModels;
}
/** A settings change: only the keys sent change (faceless / polish / flow merge key by key). */
export type StudioSettingsPatch = Partial<StudioOrgSettings> & {
  faceless?: Partial<StudioFacelessSettings>;
  polish?: Partial<StudioPolishSettings>;
  flow?: Partial<StudioFlowSettings>;
  models?: Partial<StudioAiModels>;
};

export type StudioFlowJobStatus = 'awaiting_confirm' | 'queued' | 'running' | 'done' | 'failed' | 'declined' | 'cancelled' | 'expired';
export interface StudioFlowLogLine {
  at: string;
  step: string;
  text: string;
}
export interface StudioFlowJob {
  id: string;
  batchId: string;
  projectId: string | null;
  assetId: string | null;
  kind: 'video' | 'image';
  mode: 'text' | 'ingredients' | 'frames';
  model: string;
  aspect: string;
  seconds: number;
  prompt: string;
  photos: number;
  status: StudioFlowJobStatus;
  step: string | null;
  error: string | null;
  errorCode: string | null;
  hasResult: boolean;
  log: StudioFlowLogLine[];
  createdAt: string;
  confirmedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  expiresAt: string;
}
/** `GET /video-studio/flow/status`: the switches, the caller's Chrome, today's count and recent jobs. */
export interface StudioFlowStatus {
  moduleOn: boolean;
  usable: boolean;
  settings: StudioFlowSettings;
  minExtVersion: string;
  device: { id: string; name: string; online: boolean; extVersion: string; extensionOk: boolean; lastSeenAt: string | null } | null;
  usedToday: number;
  dailyCap: number;
  leftToday: number;
  waitingForOk: number;
  running: number;
  jobs: StudioFlowJob[];
  notice: string;
}
export interface StudioConfig {
  enabled: boolean;
  settings: StudioResolvedSettings;
  canEditSettings: boolean;
  dryRun: boolean;
  videoProviders: StudioVideoProviderInfo[];
  /** TTS providers for faceless narration (may be missing on an older server). */
  ttsProviders?: StudioTtsProviderInfo[];
  /** Super Admin module videoStudioFlow is on (missing on an older server). */
  flowModule?: boolean;
  /** Super Admin module studioV2: older screens show quality tiers (missing on an older server). */
  studioV2?: boolean;
  /** Ready-made ways to make a video (missing on an older server). */
  buildPresets?: StudioBuildPresetInfo[];
}
// ---------------- "Generate with" (one B-roll slot) ----------------

export type StudioToolGroup = 'own' | 'veo' | 'ai_video' | 'external' | 'ai_image' | 'import';
export const STUDIO_TOOL_GROUPS: StudioToolGroup[] = ['own', 'veo', 'ai_video', 'external', 'ai_image', 'import'];
export type StudioToolCostKind = 'free' | 'credits' | 'own_plan';
export type StudioToolSpeed = 'instant' | 'fast' | 'medium' | 'slow';
export type StudioVeoMode = 'text' | 'ingredients' | 'frames' | 'extend';
/** What a tool needs (the server sends codes; the screen translates them). */
export type StudioToolNeed =
  | 'product_photo'
  | 'reference_images'
  | 'first_frame'
  | 'last_frame'
  | 'veo_clip'
  | 'gemini_key'
  | 'api_key'
  | 'connected_app'
  | 'chrome_extension'
  | 'file';
export const STUDIO_TOOL_NEEDS: StudioToolNeed[] = [
  'product_photo',
  'reference_images',
  'first_frame',
  'last_frame',
  'veo_clip',
  'gemini_key',
  'api_key',
  'connected_app',
  'chrome_extension',
  'file',
];
export const STUDIO_TOOL_AUTO = 'auto';
export const STUDIO_TOOL_OWN_MEDIA = 'own_media';
export const STUDIO_TOOL_IMPORT = 'import_file';
export const STUDIO_TOOL_AI_IMAGE = 'ai_image';
/** Largest file "Import a video file" takes (the server's body limit). */
export const STUDIO_IMPORT_MAX_BYTES = 140 * 1024 * 1024;
/** Most reference photos Veo "Ingredients to video" takes. */
export const STUDIO_VEO_MAX_REFERENCES = 3;

export interface StudioGenerateTool {
  /** own_media | import_file | ai_image | veo:<model>:<mode> | <provider>:<model> */
  id: string;
  group: StudioToolGroup;
  label: string;
  description: string;
  provider?: string;
  model?: string;
  mode?: StudioVeoMode;
  costKind: StudioToolCostKind;
  usd: number | null;
  credits: number | null;
  seconds: number | null;
  speed: StudioToolSpeed;
  maxSeconds: number | null;
  aspects: StudioAspect[];
  needs: string[];
  withAudio?: boolean;
  available: boolean;
  unavailableReason: string | null;
}
export interface StudioToolSuggestion {
  slotId: string;
  toolId: string;
  reason: string;
}
export interface StudioToolsResult {
  aspect: StudioAspect;
  seconds: number;
  dryRun: boolean;
  /** Org / project default: 'auto' or a tool id. */
  defaultTool: string;
  creditsPerUsd: number;
  tools: StudioGenerateTool[];
  slots: Array<{
    slotId: string;
    kind: string;
    currentToolId: string | null;
    suggestion: StudioToolSuggestion;
    tools?: StudioGenerateTool[];
  }>;
}
export interface StudioToolQuote {
  toolId: string;
  label: string;
  available: boolean;
  unavailableReason: string | null;
  costKind: StudioToolCostKind;
  usd: number | null;
  credits: number | null;
  seconds: number | null;
  /** Send this as confirmCostUsd to go ahead (0 = free). */
  confirmCostUsd: number;
}
export interface StudioVeoInputs {
  referenceUrls?: string[];
  firstFrameUrl?: string;
  lastFrameUrl?: string;
  extendFromAssetId?: string;
}
export interface StudioGenerateWithInput {
  tool: string;
  prompt?: string;
  productId?: string;
  mediaUrl?: string;
  mediaKind?: 'photo' | 'video';
  veo?: StudioVeoInputs;
  confirmCostUsd?: number;
}

export interface StudioProjectDetail {
  project: StudioProject;
  takes: StudioTake[];
  assets: StudioAsset[];
  /** Open problems as error cards (the studio agent reads the same list); missing on an older server. */
  issues?: StudioIssue[];
}

/** Error card codes (backend studio-issues.util.ts; change both together). */
export type StudioIssueCode =
  | 'STT_EMPTY_TRANSCRIPT'
  | 'STT_LANG_MISMATCH'
  | 'STT_PROVIDER_ERROR'
  | 'TAKE_LANDSCAPE'
  | 'TAKE_LOW_AUDIO'
  | 'NO_TAKES'
  | 'BROLL_PROVIDER_TIMEOUT'
  | 'AI_CAP_REACHED'
  | 'LOW_BALANCE'
  | 'AVATAR_NOT_READY'
  | 'VOICE_NOT_CONNECTED'
  | 'FLOW_OFFLINE'
  | 'FLOW_DAILY_CAP'
  | 'RENDER_FAILED'
  | 'POST_TOKEN_EXPIRED'
  | 'STEP_FAILED';
export type StudioIssueStep = 'record' | 'voice' | 'avatar' | 'cost' | 'ai_edit' | 'post';
export interface StudioIssue {
  code: StudioIssueCode;
  step: StudioIssueStep;
  severity: 'error' | 'warning';
  takeId?: string;
  takeNumber?: number;
  slotId?: string;
  assetId?: string;
  message?: string | null;
  detail: Record<string, string | number | boolean | null>;
}
export interface StudioCostEstimate {
  provider: StudioVideoProviderId;
  model: string;
  aiVideoUsd: number;
  imageUsd: number;
  /** Narration cost (faceless; 0 for other modes). Included in totalUsd. */
  ttsUsd?: number;
  /** Characters the narration speaks. */
  ttsChars?: number;
  totalUsd: number;
  aiVideoClips: number;
  aiImages: number;
  capUsd: number;
  withinCap: boolean;
  notes: string[];
}
/** Server answer of `GET /video-studio/uploads/:uploadId` (StudioUploadStatus in the backend). */
export interface StudioUploadStatus {
  status: string;
  totalBytes: number;
  receivedBytes: number;
  partBytes: number;
  partCount: number;
  receivedParts: number[];
  missingParts: number[];
}
export interface StudioStartTakeResult {
  take: StudioTake;
  uploadId: string;
  partBytes: number;
}
export type StudioHandoffChannel = 'facebook' | 'instagram' | 'whatsapp_status';
export interface StudioHandoffInput {
  channels: StudioHandoffChannel[];
  placement?: 'feed' | 'reel' | 'story';
  caption?: string;
  scheduleAt?: string | null;
  /** Send it now instead of leaving a draft (an owner/admin's post goes out at once). */
  publishNow?: boolean;
}
export interface StudioHandoffResult {
  socialPostId: string | null;
  statusPostIds: string[];
  caption: string;
  placement?: 'feed' | 'reel' | 'story' | null;
  statusScheduledAt?: string | null;
  /** Things that were skipped, in plain words (e.g. no Instagram account connected). */
  notes?: string[];
  /** With publishNow: "scheduled" (goes out within a minute) or "pending_approval". */
  socialPostStatus?: string | null;
  /** With publishNow: Status entries sent at once. */
  statusPostedNow?: number;
}
export interface StudioProjectUpdatedEvent {
  projectId: string;
  status: StudioProjectStatus;
  step: StudioStep | null;
  progress: number;
  error?: string | null;
  /** The edit step, or the render phase: preparing | rendering | saving. */
  stage?: string | null;
  /** Present when the place in line changed (null = no longer waiting). */
  queue?: StudioQueueState | null;
}

/** Where a busy video is in the studio queue: queued with its place (1 = next), or running. */
export interface StudioQueueState {
  state: 'queued' | 'running';
  position: number | null;
  runId: string | null;
}

/** One confirmed paid run of a video (estimate vs actual, refund). */
export interface StudioRunCharge {
  id: string;
  kind: 'process' | 'render' | 'clip' | 'translation';
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  estimateCredits: number;
  actualCredits: number | null;
  refundedCredits: number;
  errorCode: string | null;
  createdAt: string;
  finishedAt: string | null;
  refundedAt: string | null;
}

/** The header credits meter (GET /video-studio/projects/:id/credits). */
export interface StudioCreditsInfo {
  studioV2: boolean;
  creditsOn: boolean;
  balance: number | null;
  exhausted: boolean;
  estimate: {
    totalCredits: number;
    withinCap: boolean;
    lines: Array<{ item: 'ai_video' | 'ai_image' | 'voice'; count: number; credits: number }>;
  } | null;
  expiring: Array<{ credits: number; expiresAt: string }>;
  runs: StudioRunCharge[];
}

/** Super Admin → Video Studio analytics. */
export interface StudioAnalytics {
  days: number;
  funnel: Array<{ stage: 'created' | 'script' | 'confirmed' | 'rendered' | 'shared'; projects: number }>;
  timeToFirstVideo: { p50Ms: number | null; p90Ms: number | null; samples: number };
  failuresByCode: Array<{ errorCode: string; count: number }>;
  estimateVsActual: { runs: number; estimateCredits: number; actualCredits: number; gapPct: number | null; p50GapPct: number | null };
  refunds: { count: number; credits: number };
}
export const STUDIO_SOCKET_EVENT = 'studio:project:updated';

// `api` already unwraps the response body (see utils/api.ts) and takes query params as its 2nd GET argument.
const B = '/video-studio';

// ---- New background (green screen / AI portrait cut-out / soft blur) ----
export type StudioBgRemoval = 'chroma' | 'portrait' | 'soft';
export type StudioBgFillKind = 'blur' | 'color' | 'brand' | 'image' | 'video' | 'library' | 'ai';
export interface StudioBgChroma {
  color: string;
  similarity: number;
  spill: number;
}
export interface StudioBgFill {
  kind: StudioBgFillKind;
  color?: string;
  mediaKey?: string;
  libraryId?: string;
  blur?: number;
  prompt?: string;
}
export interface StudioBgChoice {
  removal: StudioBgRemoval;
  chroma?: StudioBgChroma;
  fill: StudioBgFill;
  polish?: boolean;
  auto?: boolean;
}
export interface StudioBgCurrent extends StudioBgChoice {
  status: 'ready' | 'working' | 'failed';
  error?: string | null;
  mattes: number;
  costUsd?: number;
  updatedAt?: string;
}
export interface StudioBgOptions {
  projectId: string;
  hasTimeline: boolean;
  seconds: number;
  dryRun: boolean;
  prices: {
    removal: { chromaUsd: number; portraitUsd: number; softUsd: number };
    fill: Record<`${StudioBgFillKind}Usd`, number>;
    polishUsd: number;
    autoUsd: number;
    mattingSeconds: number;
  };
  library: { id: string; label: string; from: string; to: string }[];
  brandColor: string | null;
  current: StudioBgCurrent | null;
}
export interface StudioBgQuote {
  lines: { item: 'matting' | 'ai_background' | 'polish' | 'auto_pick'; usd: number; seconds?: number }[];
  totalUsd: number;
  dryRun: boolean;
}
export interface StudioBgPreview {
  frame: string | null;
  preview: string | null;
  keyColor: string | null;
  looksLikeScreen: boolean;
}

/** Edit quality ids (the person sees translated words, never model names). */
export type StudioEditQuality = 'high' | 'medium' | 'fast';
export interface StudioEditQualities {
  defaultQuality: StudioEditQuality;
  qualities: Array<{ id: StudioEditQuality; aiVideo: boolean }>;
}

export const videoStudioService = {
  config: () => api.get<StudioConfig>(`${B}/config`),
  updateSettings: (patch: StudioSettingsPatch) => api.put<StudioResolvedSettings>(`${B}/settings`, patch),

  listProjects: (status?: StudioProjectStatus) =>
    api.get<StudioProject[]>(`${B}/projects`, status ? { status } : undefined),
  createProject: (input: {
    title?: string;
    aspect?: StudioAspect;
    /** Script language code (en, hi, hinglish); unset = the Studio settings. */
    language?: string;
    source: StudioScriptSource;
    mode?: StudioProjectMode;
    preset?: StudioBuildPreset;
    build?: StudioBuildPatch;
    voice?: StudioProjectVoiceInput;
  }) =>
    api.post<StudioProject>(`${B}/projects`, input),
  /** How the video is made: a preset and/or presenter, voice, scenes, sceneTool. */
  setProjectBuild: (id: string, patch: StudioBuildPatch) => api.put<StudioProject>(`${B}/projects/${id}/build`, patch),
  getProject: (id: string) => api.get<StudioProjectDetail>(`${B}/projects/${id}`),
  /** Live "what the AI is doing" feed (steps, clips, background, %, time). */
  getActivity: (id: string) => api.get<StudioActivity>(`${B}/projects/${id}/activity`),
  updateProject: (
    id: string,
    patch: { title?: string; aspect?: StudioAspect; language?: string; settings?: StudioProjectSettings; script?: StudioScript },
  ) => api.patch<StudioProject>(`${B}/projects/${id}`, patch),
  deleteProject: (id: string) => api.delete(`${B}/projects/${id}`),

  generateScript: (id: string, source?: StudioScriptSource) =>
    api.post<StudioProject>(`${B}/projects/${id}/script/generate`, { source }, { timeout: 120000 }),
  rewriteLine: (id: string, lineId: string, instruction: string) =>
    api
      .post<StudioScriptLine>(`${B}/projects/${id}/script/rewrite-line`, { lineId, instruction }, { timeout: 60000 }),
  approveScript: (id: string) => api.post<StudioProject>(`${B}/projects/${id}/script/approve`),
  /** Takes the "Made by ventaiq.ai" mark off this video (paid; makes the final video again). */
  removeWatermark: (id: string, input: { confirmCostUsd: number; idempotencyKey?: string }) =>
    api.post<StudioProject>(`${B}/projects/${id}/remove-watermark`, input),
  /** "A video I already have": hear the uploaded video; its words become the script. */
  listen: (id: string) => api.post<StudioProject>(`${B}/projects/${id}/listen`),
  /** "A video I already have": how much the AI edits it. */
  setEditLevel: (id: string, level: 'keep' | 'clean' | 'full') => api.post<StudioProject>(`${B}/projects/${id}/edit-level`, { level }),
  /** How well the AI edits: High quality / Medium quality / Fast & low cost (models are set by Leadhood). */
  editQualities: () => api.get<StudioEditQualities>(`${B}/edit-qualities`),
  setEditQuality: (id: string, quality: StudioEditQuality) => api.post<StudioProject>(`${B}/projects/${id}/edit-quality`, { quality }),

  startTake: (
    id: string,
    input: { mimeType: string; totalBytes: number; device: 'web' | 'android' | 'ios'; checks: StudioRecordingChecks },
  ) => api.post<StudioStartTakeResult>(`${B}/projects/${id}/takes`, input),
  uploadPart: (uploadId: string, partNumber: number, body: Blob, onProgress?: (loaded: number) => void) =>
    api
      .put<{ receivedBytes: number }>(`${B}/uploads/${uploadId}/parts/${partNumber}`, body, {
        headers: { 'Content-Type': 'application/octet-stream' },
        timeout: 0,
        onUploadProgress: (e: { loaded: number }) => onProgress?.(e.loaded),
      }),
  /** Resume info for a take upload (which parts the server already holds). */
  uploadStatus: (uploadId: string) => api.get<StudioUploadStatus>(`${B}/uploads/${uploadId}`),
  /** Cancels an unfinished take upload and frees its take slot. */
  abortUpload: (uploadId: string) => api.delete(`${B}/uploads/${uploadId}`),
  completeUpload: (uploadId: string) => api.post<StudioTake>(`${B}/uploads/${uploadId}/complete`),
  deleteTake: (takeId: string) => api.delete(`${B}/takes/${takeId}`),
  /** "Keep anyway" on a take warning (sideways video, quiet sound). */
  keepTake: (takeId: string, what: 'landscape' | 'low_audio') => api.post<StudioTake>(`${B}/takes/${takeId}/keep`, { what }),
  takeUrl: (takeId: string) => api.get<{ url: string }>(`${B}/takes/${takeId}/url`).then((r) => r.url),

  estimate: (id: string) => api.get<StudioCostEstimate>(`${B}/projects/${id}/estimate`),
  /** One idempotency key per confirmed start: a double click is one run and one charge. */
  process: (id: string, input: { fromStep?: StudioStep; confirmCostUsd?: number } = {}) =>
    api.post<StudioProject>(`${B}/projects/${id}/process`, {
      ...input,
      idempotencyKey: studioIntentKey(`process:${id}:${input.fromStep ?? ''}:${input.confirmCostUsd ?? 0}`),
    }),
  /** Header meter: this video's estimate, the balance, packs that expire soon, its runs. */
  credits: (id: string) => api.get<StudioCreditsInfo>(`${B}/projects/${id}/credits`),
  /** Cancel a run still waiting in line (credits back in full). */
  cancelQueued: (id: string) => api.post<StudioProject>(`${B}/projects/${id}/cancel`, {}),
  /** Product analytics from the screens (never blocks the screen). */
  trackEvent: (event: 'step_opened' | 'step_done' | 'whatsapp_share', input: { projectId?: string; step?: string; props?: Record<string, unknown> } = {}) =>
    api.post<void>(`${B}/events`, { event, ...input }).catch(() => undefined),
  /** Super Admin: funnel, time to first video, failures, estimate vs actual. */
  analytics: (days = 30) => api.get<StudioAnalytics>('/admin/studio-analytics', { days }),
  saveTimeline: (id: string, timeline: StudioTimeline) =>
    api.put<StudioProject>(`${B}/projects/${id}/timeline`, { timeline }),
  swapBroll: (
    id: string,
    slotId: string,
    input: { kind: StudioBrollKind; productId?: string; assetId?: string; prompt?: string },
  ) => api.post<StudioAsset>(`${B}/projects/${id}/broll/${slotId}/swap`, input),
  regenerateBroll: (
    id: string,
    slotId: string,
    input: { prompt?: string; provider?: StudioVideoProviderId; model?: string; confirmCostUsd?: number } = {},
  ) =>
    api.post<StudioAsset>(`${B}/projects/${id}/broll/${slotId}/regenerate`, {
      ...input,
      ...(input.confirmCostUsd ? { idempotencyKey: studioIntentKey(`regen:${id}:${slotId}:${input.confirmCostUsd}`) } : {}),
    }),
  assetUrl: (assetId: string) => api.get<{ url: string }>(`${B}/assets/${assetId}/url`).then((r) => r.url),
  /** Settings → AI models: models per Studio job, what Automatic uses, price of one typical job. */
  modelOptions: () => api.get<StudioModelOptions>(`${B}/model-options`),
  /** Every "Generate with" option: org defaults (no project), a project's slots, or one slot. */
  generateTools: (query: { projectId?: string; slotId?: string; aspect?: StudioAspect; seconds?: number } = {}) =>
    api.get<StudioToolsResult>(`${B}/generate-tools`, query),
  /** What one tool would cost on one slot; nothing is made. */
  quoteTool: (id: string, slotId: string, tool: string) =>
    api.get<StudioToolQuote>(`${B}/projects/${id}/broll/${slotId}/quote`, { tool }),
  /** Fills one slot with the picked tool. A paid tool needs confirmCostUsd (else a 400 with the estimate). */
  generateWith: (id: string, slotId: string, input: StudioGenerateWithInput) =>
    api.post<StudioAsset | null>(
      `${B}/projects/${id}/broll/${slotId}/generate-with`,
      {
        ...input,
        ...(input.confirmCostUsd ? { idempotencyKey: studioIntentKey(`with:${id}:${slotId}:${input.tool}:${input.confirmCostUsd}`) } : {}),
      },
      { timeout: 120000 },
    ),
  /** Puts a video file (raw bytes, at most 140 MB) on one slot. Free. */
  importBroll: (id: string, slotId: string, file: Blob, mimeType: string, onProgress?: (fraction: number) => void) =>
    api.put<StudioAsset>(`${B}/projects/${id}/broll/${slotId}/import`, file, {
      headers: { 'Content-Type': 'application/octet-stream' },
      params: { mimeType },
      timeout: 600000,
      onUploadProgress: (e: { loaded: number; total?: number }) =>
        onProgress?.(Math.min(1, e.loaded / (e.total || file.size || 1))),
    }),

  /** Background options with the price of each (USD, shown as credits), backdrops, current one. */
  backgroundOptions: (id: string) => api.get<StudioBgOptions>(`${B}/projects/${id}/background`),
  backgroundQuote: (id: string, choice: StudioBgChoice) =>
    api.post<StudioBgQuote>(`${B}/projects/${id}/background/quote`, { choice }),
  /** A still as filmed (+ how the choice looks) and the guessed key colour. Free. */
  backgroundPreview: (id: string, choice?: StudioBgChoice) =>
    api.post<StudioBgPreview>(`${B}/projects/${id}/background/preview`, choice ? { choice } : {}, { timeout: 120000 }),
  /** A paid choice needs confirmCostUsd ≥ the quote (else a 400 with the estimate). */
  setBackground: (id: string, choice: StudioBgChoice, confirmCostUsd?: number) =>
    api.post<{ background: StudioBgCurrent | null; started: boolean }>(`${B}/projects/${id}/background`, {
      choice,
      ...(confirmCostUsd !== undefined ? { confirmCostUsd } : {}),
    }),
  removeBackground: (id: string) => api.delete<{ removed: true }>(`${B}/projects/${id}/background`),
  /** A picture or clip for the background (raw bytes); its key goes in fill.mediaKey. */
  uploadBackground: (id: string, file: Blob, mimeType: string, onProgress?: (fraction: number) => void) =>
    api.put<{ mediaKey: string; kind: 'image' | 'video' }>(`${B}/projects/${id}/background/upload`, file, {
      headers: { 'Content-Type': 'application/octet-stream' },
      params: { mimeType },
      timeout: 600000,
      onUploadProgress: (e: { loaded: number; total?: number }) =>
        onProgress?.(Math.min(1, e.loaded / (e.total || file.size || 1))),
    }),

  render: (id: string, quality: 'preview' | 'final' = 'final') =>
    api.post<StudioProject>(`${B}/projects/${id}/render`, { quality, idempotencyKey: studioIntentKey(`render:${id}:${quality}`) }),
  /** Signed link for any studio R2 key the org owns (Timeline mediaKey / takeKey) — the editor's mediaResolver. */
  mediaUrl: (id: string, key: string) =>
    api.get<{ url: string }>(`${B}/projects/${id}/media-url`, { key }).then((r) => r.url),
  videoProviders: () => api.get<StudioVideoProviderInfo[]>(`${B}/video-providers`),
  handoff: (id: string, input: StudioHandoffInput) =>
    api.post<StudioHandoffResult>(`${B}/projects/${id}/handoff`, input),

  // ---- Faceless voice + TTS ----
  ttsProviders: () => api.get<StudioTtsProviderInfo[]>(`${B}/tts-providers`),
  /** Stock voices of the provider plus the org members' ready clones (`kind: 'cloned'`). */
  ttsVoices: (provider?: StudioTtsProviderId) =>
    api.get<StudioTtsVoice[]>(`${B}/tts-voices`, provider ? { provider } : undefined),
  /** A short sample of a stock voice that has none of its own (made once on the server). */
  ttsVoiceSample: (provider: StudioTtsProviderId, voiceId: string) =>
    api.get<{ url: string }>(`${B}/tts-voices/${encodeURIComponent(provider)}/${encodeURIComponent(voiceId)}/sample`),
  /** The caller's own voices; owner/admin get every member's. */
  listVoices: () => api.get<StudioMemberVoice[]>(`${B}/voices`),
  createVoice: (input: {
    name: string;
    consent: true;
    consentText: string;
    durationSec: number;
    checks?: StudioVoiceSampleChecks;
  }) => api.post<StudioMemberVoice>(`${B}/voices`, input),
  /** Raw sample bytes (≤ 25 MB); answers after the clone ran (`ready` or `failed`). */
  uploadVoiceSample: (id: string, body: Blob, mimeType: string, onProgress?: (fraction: number) => void) =>
    api.put<StudioMemberVoice>(`${B}/voices/${id}/sample`, body, {
      headers: { 'Content-Type': 'application/octet-stream' },
      params: { mimeType },
      timeout: 180000,
      onUploadProgress: (e: { loaded: number; total?: number }) =>
        onProgress?.(Math.min(1, e.loaded / (e.total || body.size || 1))),
    }),
  /** Rename a voice and / or make it the member's default. */
  updateVoice: (id: string, patch: StudioItemPatch) => api.patch<StudioMemberVoice>(`${B}/voices/${id}`, patch),
  deleteVoice: (id: string) => api.delete<{ deleted: true }>(`${B}/voices/${id}`),
  setProjectVoice: (id: string, input: StudioProjectVoiceInput) =>
    api.put<StudioProject>(`${B}/projects/${id}/voice`, input),

  // ---- Google Flow (the member's own Chrome) ----
  flowStatus: () => api.get<StudioFlowStatus>(`${B}/flow/status`),
  flowJobs: (all = false) => api.get<StudioFlowJob[]>(`${B}/flow/jobs`, all ? { all: 'true' } : undefined),
  cancelFlowJob: (jobId: string) => api.post<{ id: string; status: StudioFlowJobStatus; error: string | null }>(`${B}/flow/jobs/${jobId}/cancel`),
  /** "Import from Flow": a downloaded clip (raw bytes) into the video's B-roll; with slotId it takes that slot. */
  importFlowClip: (id: string, file: Blob, opts: { slotId?: string | null; prompt?: string } = {}, onProgress?: (fraction: number) => void) =>
    api.put<StudioAsset>(`${B}/projects/${id}/broll/import-flow`, file, {
      headers: { 'Content-Type': 'application/octet-stream' },
      params: { mimeType: file.type || 'video/mp4', ...(opts.slotId ? { slotId: opts.slotId } : {}), ...(opts.prompt ? { prompt: opts.prompt } : {}) },
      timeout: 600000,
      onUploadProgress: (e: { loaded: number; total?: number }) => onProgress?.(Math.min(1, e.loaded / (e.total || file.size || 1))),
    }),

  // ---- Avatar ----
  /** The org's saved avatars (every member's ready ones; the caller's own first, default on top). */
  listAvatars: (opts: { mine?: boolean } = {}) =>
    api.get<StudioSavedAvatar[]>(`${B}/avatars`, opts.mine ? { mine: 'true' } : undefined),
  /** FR-23 "Take it in my name" (owner / admin); the consent record goes with it. */
  transferAvatar: (id: string, toUserId?: string) =>
    api.post<StudioSavedAvatar>(`${B}/avatars/${id}/transfer`, toUserId ? { toUserId } : {}),
  /** FR-29 consent records. */
  listConsents: () => api.get<StudioConsent[]>(`${B}/consents`),
  createConsent: (input: { personName: string; purpose: string; subjectKind?: 'avatar' | 'twin' | 'voice' }) =>
    api.post<StudioConsent>(`${B}/consents`, input),
  uploadConsentFile: (id: string, body: Blob, mimeType: string) =>
    api.put<StudioConsent>(`${B}/consents/${id}/file`, body, {
      headers: { 'Content-Type': 'application/octet-stream' },
      params: { mimeType },
      timeout: 180000,
    }),
  /** FR-32 brand / pronunciation words. */
  getDictionary: () => api.get<StudioDictionaryView>(`${B}/dictionary`),
  saveDictionary: (entries: StudioDictionaryEntry[]) => api.put<StudioDictionaryView>(`${B}/dictionary`, { entries }),
  /** FR-32 "Fix a word" in one video's captions (remembered in the brand words for owner / admin). */
  /** The caption writing in force and each caption word that changes in it (editor preview). */
  captionScript: (id: string) =>
    api.get<{ script: StudioCaptionScript; words: Record<string, string> }>(`${B}/projects/${id}/caption-script`),
  fixCaptionWord: (id: string, input: { from: string; to: string; remember?: boolean }) =>
    api.post<{ changed: number; remembered: boolean }>(`${B}/projects/${id}/captions/fix-word`, input),
  /** FR-33 the video ready for WhatsApp / Status (made once; can take a minute). */
  whatsappFile: (id: string) =>
    api.post<StudioWhatsappFile>(`${B}/projects/${id}/whatsapp`, {}, { timeout: 600000 }),
  shareLog: (id: string, method: 'web_share' | 'wa_link' | 'download') =>
    api.post<{ logged: true }>(`${B}/projects/${id}/share-log`, { method }),
  /** A stock avatar is ready at once; a photo / VRM one then needs uploadAvatarFile. */
  createAvatar: (input: {
    name: string;
    kind: StudioAvatarKind;
    stockId?: string;
    landmarks?: StudioAvatarLandmarks;
    consent?: boolean;
    /** FR-29: required for photo / VRM avatars (createConsent + uploadConsentFile first). */
    consentId?: string;
  }) => api.post<StudioSavedAvatar>(`${B}/avatars`, input),
  uploadAvatarFile: (id: string, body: Blob, mimeType: string) =>
    api.put<StudioSavedAvatar>(`${B}/avatars/${id}/file`, body, {
      headers: { 'Content-Type': 'application/octet-stream' },
      params: { mimeType },
      timeout: 180000,
    }),
  /** The avatar's photo / VRM file (private: fetched with the session, shown as an object URL). */
  avatarFileBlob: (id: string) => api.get<Blob>(`${B}/avatars/${id}/file`, undefined, { responseType: 'blob' }),
  updateAvatar: (id: string, patch: StudioItemPatch) => api.patch<StudioSavedAvatar>(`${B}/avatars/${id}`, patch),
  deleteAvatar: (id: string) => api.delete<{ deleted: true }>(`${B}/avatars/${id}`),
  /** The avatar of an avatar video; null clears it (the member's default is used). */
  setProjectAvatar: (id: string, avatar: { stockId: string } | { avatarId: string } | null) =>
    api.put<StudioProject>(`${B}/projects/${id}/avatar`, avatar ?? { stockId: null, avatarId: null }),
  /** Registers the uploaded avatar clip (`POST /video-studio/avatar/takes` key) as the project's take. */
  registerAvatarTake: (id: string, input: { takeKey: string; durationMs: number; words: StudioAvatarTakeWord[] }) =>
    api.post<StudioTake>(`${B}/projects/${id}/takes/avatar`, input),
  /** HeyGen presenters (when the org connected HeyGen) and the free Studio presenters. */
  listPresenters: () => api.get<StudioPresenters>(`${B}/presenters`),
  /** Progress of the presenter clip made on the server from the narration. */
  getAvatarClip: (id: string) => api.get<StudioAvatarClipStatus>(`${B}/projects/${id}/avatar-clip`),
  /** Makes the presenter clip on the server (HeyGen needs confirm: true: it uses HeyGen credits). */
  makeAvatarClip: (id: string, input: StudioAvatarClipRequest) =>
    api.post<StudioAvatarClipStatus>(`${B}/projects/${id}/avatar-clip`, input),
  /** The avatar's own HeyGen voice for this video (null = the AI voice). */
  getAvatarVoice: (id: string) =>
    api.get<{ avatarVoice: { voiceId: string; lookId: string | null } | null }>(`${B}/projects/${id}/avatar-clip/avatar-voice`),
  setAvatarVoice: (id: string, input: { voiceId: string | null; lookId?: string }) =>
    api.put<{ avatarVoice: { voiceId: string; lookId: string | null } | null }>(`${B}/projects/${id}/avatar-clip/avatar-voice`, input),
  /** Listen first: the script in the video's voice, audio only (small voice cost). */
  listenAvatarVoice: (id: string) =>
    api.post<{ url: string; durationMs: number; words: number }>(`${B}/projects/${id}/avatar-clip/listen`),
  /** The person's own recording of the script (used instead of the AI voice), or null. */
  getOwnVoice: (id: string) => api.get<{ ownVoice: StudioOwnVoice | null }>(`${B}/projects/${id}/avatar-clip/own-voice`),
  /** Raw audio bytes (≤ 25 MB): the avatar lip-syncs to this recording from now on. */
  uploadOwnVoice: (id: string, body: Blob, mimeType: string, onProgress?: (fraction: number) => void) =>
    api.put<{ ownVoice: StudioOwnVoice | null }>(`${B}/projects/${id}/avatar-clip/own-voice`, body, {
      headers: { 'Content-Type': 'application/octet-stream' },
      params: { mimeType },
      timeout: 300000,
      onUploadProgress: (e: { loaded: number; total?: number }) => onProgress?.(Math.min(1, e.loaded / (e.total || body.size || 1))),
    }),
  /** Back to the AI voice. */
  removeOwnVoice: (id: string) => api.delete<{ ownVoice: null }>(`${B}/projects/${id}/avatar-clip/own-voice`),
};

export interface StudioOwnVoice {
  durationMs: number;
  uploadedAt: string;
  url: string | null;
}

export interface StudioHeygenLook {
  id: string;
  name: string;
  imageUrl: string | null;
  videoUrl: string | null;
  gender: string | null;
  own: boolean;
  /** The avatar's own HeyGen voice (a digital twin's trained voice). */
  voiceId?: string | null;
}

export interface StudioPresenters {
  heygen: { connected: boolean; platform?: boolean; looks: StudioHeygenLook[]; error: string | null };
  studio: { stockIds: string[]; backgrounds: string[] };
  connectPage: string;
}

export type StudioAvatarClipSource = 'heygen' | 'studio';

export interface StudioAvatarClipRequest {
  source: StudioAvatarClipSource;
  lookId?: string;
  stockId?: string;
  backgroundId?: string;
  confirm?: boolean;
  /** 5 or 10: a short test clip of the script start (never the video take). */
  testSeconds?: 5 | 10;
  /**
   * More than one avatar (the HeyGen way): runs of script lines, in order, each with its presenter.
   * Their line counts add up to the script's lines. Left out = the one presenter above says it all.
   */
  scenes?: Array<{ lines: number; source: StudioAvatarClipSource; lookId?: string; stockId?: string; backgroundId?: string }>;
}

export interface StudioAvatarClipStatus {
  status: 'none' | 'queued' | 'voicing' | 'rendering' | 'waiting' | 'saving' | 'done' | 'failed';
  source?: StudioAvatarClipSource;
  lookId?: string | null;
  stockId?: string | null;
  backgroundId?: string | null;
  durationMs?: number | null;
  /** Set when the last clip made was a short test. */
  testSeconds?: number | null;
  /** The last test clip (a short-lived link). */
  testUrl?: string | null;
  error?: string | null;
  /** A fresh HeyGen consent link when the avatar still needs the consent of the person in it. */
  consentUrl?: string | null;
  startedAt?: string;
  updatedAt?: string;
}

/** One line of the live feed of a video being made (`GET …/projects/:id/activity`). */
export interface StudioActivityItem {
  id: string;
  kind: 'step' | 'background' | 'clip' | 'picture' | 'music' | 'done' | 'failed';
  key: string;
  at: string;
  durationSec: number | null;
  state: 'done' | 'running' | 'failed';
  pct: number | null;
  thumbUrl: string | null;
  media: 'image' | 'video' | null;
  note: string | null;
}

export interface StudioActivity {
  projectId: string;
  status: string;
  step: string | null;
  progress: number;
  stage: string | null;
  startedAt: string | null;
  elapsedSec: number | null;
  /** The skill(s) the video is made with (picked, or the default recipe). */
  skills?: Array<{ id: string; name: string; starter?: boolean }>;
  items: StudioActivityItem[];
}
