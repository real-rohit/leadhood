import type { AppKey } from '@/i18n/app';
import type {
  StudioBgChoice,
  StudioBgCurrent,
  StudioBgFillKind,
  StudioBgRemoval,
} from '@/services/video-studio.service';

export const BG_REMOVALS: StudioBgRemoval[] = ['chroma', 'portrait', 'soft'];
export const BG_FILLS: StudioBgFillKind[] = ['blur', 'color', 'brand', 'image', 'library', 'ai'];

/** Fills that work with a cut-out (same rules as the server). */
export function bgFillAllowed(removal: StudioBgRemoval, fill: StudioBgFillKind): boolean {
  if (removal === 'soft') return fill === 'blur';
  if (removal === 'chroma') return fill !== 'blur';
  return true;
}

/** The i18n key of what is still missing in a choice, or null when it can be sent. */
export function bgChoiceProblem(c: StudioBgChoice): AppKey | null {
  if (c.auto) return null;
  if (!bgFillAllowed(c.removal, c.fill.kind)) return 'webStudioBackground.problem.mix';
  if ((c.fill.kind === 'image' || c.fill.kind === 'video') && !c.fill.mediaKey) return 'webStudioBackground.problem.upload';
  if (c.fill.kind === 'ai' && (c.fill.prompt ?? '').trim().length < 3) return 'webStudioBackground.problem.prompt';
  if (c.fill.kind === 'color' && !/^#[0-9a-f]{6}$/i.test(c.fill.color ?? '')) return 'webStudioBackground.problem.color';
  return null;
}

/** Where the picker starts: the current background, else a green screen on a backdrop. */
export function defaultBgChoice(current: StudioBgCurrent | null): StudioBgChoice {
  if (current) {
    const { removal, chroma, fill, polish, auto } = current;
    return { removal, ...(chroma ? { chroma } : {}), fill: { ...fill }, ...(polish ? { polish } : {}), ...(auto ? { auto } : {}) };
  }
  return {
    removal: 'soft',
    fill: { kind: 'blur', blur: 0.6 },
  };
}

/** The background job's failure sentences (stored English) → their translated keys. */
const JOB_ERRORS: Record<string, AppKey> = {
  'The AI person cut-out did not start. Try again.': 'webStudioBackground.jobError.notStarted',
  'The AI person cut-out failed. Try again or use a green screen.': 'webStudioBackground.jobError.failed',
  'The AI person cut-out finished without a result.': 'webStudioBackground.jobError.noResult',
  'The AI person cut-out is not set up yet. Use a green screen or soft blur for now.': 'webStudioBackground.jobError.notSetUp',
  'The AI person cut-out service is not available right now.': 'webStudioBackground.jobError.unavailable',
  'The AI person cut-out was lost. Try again.': 'webStudioBackground.jobError.lost',
  'The person cut-out took too long and was stopped.': 'webStudioBackground.jobError.tooLong',
  'The recording could not be loaded.': 'webStudioBackground.jobError.noRecording',
  'The recording could not be shared with the cut-out service.': 'webStudioBackground.jobError.notShared',
  'The recording does not belong to this organization.': 'webStudioBackground.jobError.notOwned',
  'The new background could not be made. Try again.': 'webStudioBackground.jobError.generic',
};

/** The i18n key of a stored job error (unknown text → the generic one). */
export function bgJobErrorKey(error: string): AppKey {
  return JOB_ERRORS[error.trim()] ?? 'webStudioBackground.jobError.generic';
}

/* eslint-disable no-restricted-syntax -- video pixel colours (key colour of a green / blue screen, background swatches), not UI styling */
export const BG_KEY_DEFAULT = '#00ff00';
export const BG_KEY_SWATCHES = ['#00ff00', '#00b140', '#0047ff'];
export const BG_COLOR_DEFAULT = '#f1f5f9';
export const BG_COLOR_SWATCHES = ['#ffffff', '#f1f5f9', '#1e293b', '#0f172a', '#2563eb', '#16a34a', '#f59e0b', '#be123c'];
/* eslint-enable no-restricted-syntax */
