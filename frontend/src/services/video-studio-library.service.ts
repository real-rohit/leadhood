import api from '@/utils/api';
import type { StudioProject } from '@/services/video-studio.service';

/**
 * Video Studio library web client: skills, reference videos / photos, a project's Brief and the
 * library limits. Mirrors backend video-studio/skills/studio-skill.types.ts,
 * references/studio-style-profile.util.ts and studio-library.util.ts (change both together).
 * Docs: docs/video-studio/skills-references-review.md
 */

// ---------------------------------------------------------------- skills

export type StudioSkillSource = 'zip' | 'markdown' | 'manual' | 'ai' | 'starter';
export const STUDIO_SKILL_ASSET_ROLES = ['logo', 'screenshot', 'end_card', 'other'] as const;
export type StudioSkillAssetRole = (typeof STUDIO_SKILL_ASSET_ROLES)[number];

export interface StudioSkillPromptTemplate {
  id: string;
  title: string;
  body: string;
  /** `[BRACKET]` slots found in the body, without brackets. */
  slots: string[];
}
export interface StudioSkillDoc {
  path: string;
  title: string;
  content: string;
}
export interface StudioSkillAsset {
  id: string;
  key: string;
  name: string;
  role: StudioSkillAssetRole;
  mime: string;
  bytes: number;
}
export interface StudioSkillLearnedRule {
  text: string;
  commentId?: string | null;
  at: string;
}
/** "Auto edit settings" of a skill (backend skills/studio-skill-auto-edit.util.ts; change both together). */
export const STUDIO_AUTO_EDIT_LEVELS = ['keep', 'clean', 'full'] as const;
export const STUDIO_AUTO_EDIT_QUALITIES = ['high', 'medium', 'fast'] as const;
export const STUDIO_AUTO_EDIT_SCENES = ['auto', 'product', 'ai_image', 'ai_video', 'none'] as const;
export const STUDIO_AUTO_EDIT_BG_REMOVALS = ['portrait', 'chroma', 'soft'] as const;
export const STUDIO_AUTO_EDIT_BG_FILLS = ['ai_from_theme', 'library', 'brand', 'blur'] as const;
export const STUDIO_AUTO_EDIT_MAX_AI_CLIPS = 6;
export interface StudioSkillAutoEdit {
  editLevel: (typeof STUDIO_AUTO_EDIT_LEVELS)[number];
  editQuality: (typeof STUDIO_AUTO_EDIT_QUALITIES)[number];
  scenes: (typeof STUDIO_AUTO_EDIT_SCENES)[number];
  aiVideo: boolean;
  maxAiVideoClips: number;
  background: {
    replace: boolean;
    removal: (typeof STUDIO_AUTO_EDIT_BG_REMOVALS)[number];
    fill: (typeof STUDIO_AUTO_EDIT_BG_FILLS)[number];
    polish: boolean;
  };
  captions: boolean;
  music: boolean;
  sfx: boolean;
  endCard: boolean;
  faceSafeOverlays: boolean;
}
/** What a skill without its own settings uses (backend DEFAULT_AUTO_EDIT). */
export const STUDIO_DEFAULT_AUTO_EDIT: StudioSkillAutoEdit = {
  editLevel: 'full',
  editQuality: 'medium',
  scenes: 'auto',
  aiVideo: false,
  maxAiVideoClips: 0,
  background: { replace: false, removal: 'portrait', fill: 'ai_from_theme', polish: false },
  captions: true,
  music: true,
  sfx: true,
  endCard: true,
  faceSafeOverlays: true,
};

export interface StudioSkillDraft {
  name: string;
  slug: string;
  description: string;
  source: StudioSkillSource;
  instructions: string;
  outputSteps: string[];
  promptTemplates: StudioSkillPromptTemplate[];
  brandRules: string[];
  qaChecklist: string[];
  varietyRules: string[];
  docs: StudioSkillDoc[];
  assets: StudioSkillAsset[];
  /** How picking this skill sets up an uploaded talking-head video; null = the defaults. */
  autoEdit?: StudioSkillAutoEdit | null;
}
export interface StudioSkill extends StudioSkillDraft {
  id: string;
  starter: boolean;
  learnedRules: StudioSkillLearnedRule[];
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}
export interface StudioSkillParseResult {
  draft: StudioSkillDraft;
  notes: string[];
}

/** Hard limits of one skill's parts (backend SKILL_LIMITS). */
export const STUDIO_SKILL_LIMITS = {
  nameChars: 120,
  descriptionChars: 1000,
  instructionsChars: 20_000,
  listItems: 30,
  listItemChars: 500,
  templates: 20,
  templateChars: 4000,
} as const;
/** Skills and references one video can use (backend MAX_PROJECT_SKILLS / references). */
export const STUDIO_MAX_PROJECT_SKILLS = 3;
export const STUDIO_MAX_PROJECT_REFERENCES = 3;
export const STUDIO_MAX_EXTRA_ASSETS = 10;

/** `[BRACKET]` slots of a template body, in order, without duplicates (backend parser rule). */
export function templateSlots(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(/\[([A-Z0-9][A-Z0-9 _/&'-]{0,40})\]/g)) {
    const slot = m[1].trim();
    if (slot && !out.includes(slot)) out.push(slot);
  }
  return out;
}

export function emptySkillDraft(): StudioSkillDraft {
  return {
    name: '',
    slug: '',
    description: '',
    source: 'manual',
    instructions: '',
    outputSteps: [],
    promptTemplates: [],
    brandRules: [],
    qaChecklist: [],
    varietyRules: [],
    docs: [],
    assets: [],
    autoEdit: null,
  };
}

// ---------------------------------------------------------------- references

export type StudioPacingLabel = 'slow' | 'medium' | 'fast';
export type StudioEnergy = 'low' | 'medium' | 'high';
export interface StudioStyleBeat {
  label: string;
  startSec: number;
  endSec: number;
  description: string;
}
export interface StudioStyleProfile {
  version: 1;
  source: 'stats' | 'gemini' | 'gemini_claude' | 'claude_frames';
  durationSec: number;
  aspect: '9:16' | '1:1' | '16:9' | 'other';
  pacing: {
    label: StudioPacingLabel | string;
    avgShotSec: number;
    medianShotSec: number;
    cutsPer10s: number;
    hookCutsIn3s: number;
    beatSynced: boolean;
  };
  hook: { type: string; description: string };
  structure: StudioStyleBeat[];
  captions: {
    position: 'top' | 'middle' | 'bottom' | 'none';
    wordsPerLine: number | null;
    colours: string[];
    animation: string;
    casing: 'upper' | 'normal' | 'mixed';
  };
  transitions: string[];
  brollShare: number | null;
  textCards: { used: boolean; style: string };
  music: { energy: StudioEnergy | null; bpm: number | null; mood: string };
  sound: { loudnessLufs: number | null; silenceShare: number };
  cta: { type: string; atSec: number | null };
  cameraMoves: string[];
  look: { grade: string; palette: string[] };
  rules: string[];
  warnings: string[];
  neverCopy: string;
}
export type StudioReferenceStatus = 'uploaded' | 'queued' | 'analyzing' | 'ready' | 'failed';
export interface StudioReference {
  id: string;
  title: string;
  /** Video or photo reference (missing on an older server: read from mimeType). */
  kind?: 'video' | 'photo';
  source: 'upload' | 'link' | string;
  sourceUrl: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  durationSec: number | null;
  status: StudioReferenceStatus | string;
  error: string | null;
  stats: unknown;
  profile: StudioStyleProfile | null;
  createdBy: string | null;
  analyzedAt: string | null;
  createdAt: string | null;
  /** Signed link (GET one reference only). */
  url?: string | null;
}
export const studioReferenceIsPhoto = (r: Pick<StudioReference, 'mimeType' | 'kind'>) =>
  r.kind ? r.kind === 'photo' : (r.mimeType ?? '').startsWith('image/');
export const STUDIO_REFERENCE_VIDEO_MIMES = ['video/mp4', 'video/quicktime', 'video/webm'];
export const STUDIO_REFERENCE_PHOTO_MIMES = ['image/png', 'image/jpeg', 'image/webp'];

// ---------------------------------------------------------------- limits

export interface StudioLibrarySettings {
  maxSkills: number;
  maxSkillZipMb: number;
  maxReferences: number;
  maxReferenceMb: number;
  maxReferenceSeconds: number;
}
export const STUDIO_LIBRARY_KEYS: (keyof StudioLibrarySettings)[] = [
  'maxSkills',
  'maxSkillZipMb',
  'maxReferences',
  'maxReferenceMb',
  'maxReferenceSeconds',
];
/** Lowest value each limit takes (backend studio-settings.util.ts). */
export const STUDIO_LIBRARY_MIN: StudioLibrarySettings = {
  maxSkills: 1,
  maxSkillZipMb: 1,
  maxReferences: 1,
  maxReferenceMb: 5,
  maxReferenceSeconds: 10,
};
/** The server's raw upload body limit (main.ts octet-stream parser), in MB. */
export const STUDIO_UPLOAD_BODY_MB = 140;
export interface StudioLibraryLimits extends StudioLibrarySettings {
  plan: string;
  planCaps: StudioLibrarySettings;
}

// ---------------------------------------------------------------- brief + @product

/** The Brief fields of `studio_projects.source` (sent to `PUT projects/:id/brief`; null clears one). */
export interface StudioBrief {
  skillIds?: string[] | null;
  referenceIds?: string[] | null;
  userScript?: string | null;
  instructions?: string | null;
  extraAssetKeys?: string[] | null;
}

export interface StudioMention {
  id: string;
  name: string;
}
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const TOKEN = new RegExp(`@\\[([^\\]\\n]{1,120})\\]\\(product:(${UUID})\\)`, 'gi');

/** `@[Alaska Granite](product:<uuid>)`: the token the server reads (studio-guidance.util.ts). */
export const productToken = (m: StudioMention) => `@[${m.name.replace(/[\]\n]/g, ' ').trim()}](product:${m.id})`;

/** Stored text → what the box shows ("@Alaska Granite") and the products it names. */
export function fromTokens(text: string | null | undefined): { text: string; mentions: StudioMention[] } {
  const mentions: StudioMention[] = [];
  const shown = String(text ?? '').replace(TOKEN, (_m, name: string, id: string) => {
    if (!mentions.some((x) => x.id === id)) mentions.push({ id, name });
    return `@${name}`;
  });
  return { text: shown, mentions };
}

/** What the box shows → stored text: each "@Name" of a picked product becomes its token. */
export function toTokens(text: string, mentions: StudioMention[]): string {
  let out = text;
  // Longest names first, so "@Alaska White Granite" wins over "@Alaska White".
  for (const m of [...mentions].sort((a, b) => b.name.length - a.name.length)) {
    out = out.split(`@${m.name}`).join(`\u0000${m.id}\u0000`);
  }
  for (const m of mentions) out = out.split(`\u0000${m.id}\u0000`).join(productToken(m));
  return out;
}

/** The picked products still named in the text. */
export const mentionsInText = (text: string, mentions: StudioMention[]) =>
  mentions.filter((m) => text.includes(`@${m.name}`));

// ---------------------------------------------------------------- API

// `api` unwraps the response body (see utils/api.ts).
const B = '/video-studio';
const RAW = { headers: { 'Content-Type': 'application/octet-stream' }, timeout: 600000 };

export const studioLibraryService = {
  listSkills: () => api.get<{ skills: StudioSkill[]; limits: StudioLibraryLimits }>(`${B}/skills`),
  getSkill: (id: string) => api.get<StudioSkill>(`${B}/skills/${encodeURIComponent(id)}`),
  /** Reads a zip / SKILL.md / text file into a draft to review. Nothing is saved. */
  parseSkill: (file: File) =>
    api.put<StudioSkillParseResult>(`${B}/skills/parse`, file, { ...RAW, params: { fileName: file.name } }),
  draftSkillWithAi: (description: string) =>
    api.post<StudioSkillParseResult>(`${B}/skills/draft-ai`, { description }, { timeout: 120000 }),
  createSkill: (draft: StudioSkillDraft) => api.post<StudioSkill>(`${B}/skills`, draft),
  updateSkill: (id: string, draft: Partial<StudioSkillDraft>) => api.patch<StudioSkill>(`${B}/skills/${id}`, draft),
  deleteSkill: (id: string) => api.delete(`${B}/skills/${id}`),
  copySkill: (id: string) => api.post<StudioSkill>(`${B}/skills/${encodeURIComponent(id)}/copy`),
  addSkillRule: (id: string, text: string, commentId?: string) =>
    api.post<StudioSkill>(`${B}/skills/${id}/rules`, { text, commentId }),
  skillAssetUrl: (id: string, assetId: string) =>
    api.get<{ url: string }>(`${B}/skills/${encodeURIComponent(id)}/assets/${assetId}/url`).then((r) => r.url),

  listReferences: () => api.get<{ references: StudioReference[]; limits: StudioLibraryLimits }>(`${B}/references`),
  getReference: (id: string) => api.get<StudioReference>(`${B}/references/${id}`),
  uploadReference: (file: File, title: string, onProgress?: (fraction: number) => void) =>
    api.put<StudioReference>(`${B}/references/upload`, file, {
      ...RAW,
      params: { title },
      onUploadProgress: (e: { loaded: number; total?: number }) =>
        onProgress?.(Math.min(1, e.loaded / (e.total || file.size || 1))),
    }),
  addReferenceLink: (url: string, title: string) =>
    api.post<StudioReference>(`${B}/references/link`, { url, title }, { timeout: 600000 }),
  analyzeReference: (id: string) => api.post<StudioReference>(`${B}/references/${id}/analyze`),
  renameReference: (id: string, title: string) => api.patch<StudioReference>(`${B}/references/${id}`, { title }),
  deleteReference: (id: string) => api.delete(`${B}/references/${id}`),

  setBrief: (projectId: string, brief: StudioBrief) => api.put<StudioProject>(`${B}/projects/${projectId}/brief`, brief),
  listProjectAssets: (projectId: string) =>
    api.get<{ assets: StudioProjectAsset[]; max: number }>(`${B}/projects/${projectId}/assets`),
  uploadProjectAsset: (projectId: string, file: File, note: string, onProgress?: (fraction: number) => void) =>
    api.put<StudioProjectAsset>(`${B}/projects/${projectId}/assets/upload`, file, {
      ...RAW,
      params: { fileName: file.name, note: note || undefined },
      onUploadProgress: (e: { loaded: number; total?: number }) =>
        onProgress?.(Math.min(1, e.loaded / (e.total || file.size || 1))),
    }),
  addProjectAssetLink: (projectId: string, url: string, note: string) =>
    api.post<StudioProjectAsset>(`${B}/projects/${projectId}/assets/link`, { url, note: note || undefined }, { timeout: 600000 }),
  setProjectAssetNote: (projectId: string, key: string, note: string) =>
    api.patch<StudioProject>(`${B}/projects/${projectId}/assets/note`, { key, note }),
  removeProjectAsset: (projectId: string, key: string) =>
    api.post<StudioProject>(`${B}/projects/${projectId}/assets/remove`, { key }),
  placeProjectAssets: (projectId: string) =>
    api.post<StudioProject>(`${B}/projects/${projectId}/assets/place`, undefined, { timeout: 180000 }),
  updateLibraryLimits: (library: Partial<StudioLibrarySettings>) => api.put(`${B}/settings`, { library }),
};

/** One of a video's own pictures / clips (brief extra assets). */
export interface StudioProjectAsset {
  key: string;
  kind: 'image' | 'video';
  note?: string | null;
  fileName?: string | null;
  width?: number | null;
  height?: number | null;
  durationSec?: number | null;
  url?: string | null;
  /** Scenes it is on, with the part shown and the click point (shares 0..1). */
  scenes?: Array<{
    slotId: string;
    lineId: string;
    focus: { x: number; y: number; w: number; h: number } | null;
    pointer: { x: number; y: number } | null;
  }>;
}

export const STUDIO_ASSET_PHOTO_MIMES = ['image/png', 'image/jpeg', 'image/webp'];
export const STUDIO_ASSET_VIDEO_MIMES = ['video/mp4', 'video/quicktime', 'video/webm'];
export const STUDIO_ASSET_PHOTO_MAX_MB = 15;
export const STUDIO_ASSET_VIDEO_MAX_MB = 140;
export const studioProjectAssetsKey = (projectId: string) => ['video-studio', 'project-assets', projectId] as const;

export const STUDIO_SKILLS_KEY = ['video-studio', 'skills'] as const;
export const STUDIO_REFERENCES_KEY = ['video-studio', 'references'] as const;
