import type { StudioSkillAutoEdit } from './studio-skill-auto-edit.util.js';

/**
 * Video skills: one type of video (docs/video-studio/skills-references-review.md §1).
 * Stored in studio_skills; starters live in studio-skill-starters.ts.
 */

export const STUDIO_SKILL_SOURCES = [
  'zip',
  'markdown',
  'manual',
  'ai',
  'starter',
] as const;
export type StudioSkillSource = (typeof STUDIO_SKILL_SOURCES)[number];

export const STUDIO_SKILL_ASSET_ROLES = [
  'logo',
  'screenshot',
  'end_card',
  'other',
] as const;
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

/** The editable parts of a skill (what parse returns and save takes). */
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
  /** How an "Auto edit with a skill" (and a pick of this skill) sets up the video; null = defaults. */
  autoEdit: StudioSkillAutoEdit | null;
}

export interface StudioSkillView extends StudioSkillDraft {
  id: string;
  starter: boolean;
  learnedRules: StudioSkillLearnedRule[];
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

/** Hard limits of one skill's text parts (the size limits per plan are in studio-library.util.ts). */
export const SKILL_LIMITS = {
  nameChars: 120,
  descriptionChars: 1000,
  instructionsChars: 20_000,
  listItems: 30,
  listItemChars: 500,
  templates: 20,
  templateChars: 4000,
  docs: 12,
  docChars: 20_000,
  assets: 20,
  zipEntries: 60,
  textFileBytes: 200 * 1024,
  imageBytes: 5 * 1024 * 1024,
  totalUnpackedBytes: 25 * 1024 * 1024,
} as const;

export const STARTER_SKILL_PREFIX = 'starter:';
