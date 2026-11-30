/**
 * Google Flow in the member's own Chrome (Video Studio B-roll provider `flow`). Pure: no Nest, no
 * database (studio-flow.util.spec.ts). The service is studio-flow.service.ts; the extension side
 * is extensions/ventaiq-capture/agent/flow-*.js.
 *
 * Flow has no API: the Leadhood Capture extension opens flow.google.com (or the older
 * labs.google/fx/tools/flow) in the person's signed-in Chrome, types the prompt, waits and uploads
 * the MP4. It spends the person's Google AI plan credits, so every batch waits for their OK in the
 * Chrome panel, a member's Chrome makes at most `dailyCap` a day, and one job runs at a time.
 * Nothing here ever handles a Google password.
 */
import { isModuleOn } from '../../admin/org-modules.registry.js';
import { compareVersions } from '../../vendors/capture-health.util.js';
import { resolveSettings } from '../studio-settings.util.js';
import type { StudioAspect, StudioFlowSettings } from '../studio.types.js';
import { videoStudioEnabled } from '../video-studio-flags.js';

/** Super Admin module (Super Admin → Modules). On by default like the rest of Video Studio. */
export const FLOW_MODULE_KEY = 'videoStudioFlow';
/** The first Leadhood Capture build that runs Flow jobs. */
export const FLOW_MIN_EXT_VERSION = '1.10.0';

export const FLOW_JOB_KINDS = ['video', 'image'] as const;
export type FlowJobKind = (typeof FLOW_JOB_KINDS)[number];

/** text = text to video; ingredients = up to 3 photos as reference; frames = first / last frame. */
export const FLOW_MODES = ['text', 'ingredients', 'frames'] as const;
export type FlowMode = (typeof FLOW_MODES)[number];

export const FLOW_JOB_STATUSES = [
  'awaiting_confirm', // the person has not said yes in Chrome yet
  'queued', // confirmed, waits for its turn on the device
  'running', // the extension is making it
  'done',
  'failed',
  'declined', // the person said no in Chrome
  'cancelled', // stopped from the web, MCP or the B-roll (slot replaced)
  'expired', // never confirmed / never run in time
] as const;
export type FlowJobStatus = (typeof FLOW_JOB_STATUSES)[number];
export const FLOW_OPEN_STATUSES: readonly FlowJobStatus[] = ['awaiting_confirm', 'queued', 'running'];
/** Statuses that count against the day's cap (confirmed work). */
export const FLOW_COUNTED_STATUSES: readonly FlowJobStatus[] = ['queued', 'running', 'done'];

/** Why a job failed: an i18n key on the panel and the web (webStudioFlow.error.<code>). */
export const FLOW_ERROR_CODES = [
  'signed_out', // "Sign in to Flow in Chrome"
  'page_changed', // a control the playbook needs was not found
  'generation_failed', // Flow showed an error or no clip
  'policy_blocked', // Flow refused the prompt / photo
  'no_credits', // the Google AI plan has no credits left
  'timeout',
  'download_failed',
  'upload_failed',
  'stopped',
  'daily_cap',
  'declined',
  'expired',
  'not_allowed', // the person did not allow the Flow sites in Chrome
] as const;
export type FlowErrorCode = (typeof FLOW_ERROR_CODES)[number];

/** Steps the extension reports, in order (one log line each). */
export const FLOW_STEPS = [
  'open',
  'signed_in',
  'project',
  'mode',
  'model',
  'aspect',
  'refs',
  'prompt',
  'generate',
  'wait',
  'download',
  'upload',
  'thumbnail',
  'done',
] as const;
export type FlowStep = (typeof FLOW_STEPS)[number];

/** A batch that is not confirmed in 6 h expires; so does a confirmed job that never ran. */
export const FLOW_JOB_TTL_MS = 6 * 60 * 60_000;
/** One job may run this long on the device (Flow takes 1-5 min a clip) before it counts as lost. */
export const FLOW_LEASE_MS = 20 * 60_000;
/** A finished Flow clip may be this big (Flow's 1080p 8 s clips are well under it). */
export const FLOW_MAX_RESULT_BYTES = 120 * 1024 * 1024;
export const FLOW_MAX_REFS = 3;
export const FLOW_MAX_PROMPT = 2000;
export const FLOW_LOG_MAX = 60;
/** The job id the B-roll keeps on its asset row (provider `flow`). */
export const FLOW_JOB_PREFIX = 'flow:';

export const flowJobId = (id: string) => `${FLOW_JOB_PREFIX}${id}`;
export function parseFlowJobId(jobId: string | null | undefined): string | null {
  const s = String(jobId || '');
  if (!s.startsWith(FLOW_JOB_PREFIX)) return null;
  const id = s.slice(FLOW_JOB_PREFIX.length);
  return /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

// ---------------------------------------------------------------- switches

/** Studio on + module `videoStudioFlow` on + the org's Flow switch on. */
export function studioFlowUsable(orgSettings: Record<string, unknown> | null | undefined): boolean {
  if (!videoStudioEnabled(orgSettings)) return false;
  if (!isModuleOn(orgSettings ?? {}, FLOW_MODULE_KEY)) return false;
  return flowSettingsOf(orgSettings).enabled;
}

export function flowSettingsOf(orgSettings: Record<string, unknown> | null | undefined): StudioFlowSettings {
  return resolveSettings((orgSettings ?? {}).videoStudio).flow;
}

export const flowExtensionOk = (version: string | null | undefined) =>
  compareVersions(version, FLOW_MIN_EXT_VERSION) >= 0;

// ---------------------------------------------------------------- one job

export interface FlowRef {
  /** Storage key (product media or studio/) the extension gets a signed link for. */
  key: string;
  role: 'ingredient' | 'first' | 'last';
}

/**
 * The Flow mode for a clip: Frames when a first (and maybe last) frame is asked for, Ingredients
 * when there are product photos, else text to video. Pictures are always text (+ ingredients).
 */
export function flowModeFor(input: { kind?: FlowJobKind; refs?: FlowRef[]; wanted?: FlowMode | null }): FlowMode {
  const refs = input.refs ?? [];
  const frames = refs.filter((r) => r.role === 'first' || r.role === 'last');
  const ingredients = refs.filter((r) => r.role === 'ingredient');
  if (input.kind !== 'image' && (input.wanted === 'frames' || (!input.wanted && frames.length)) && frames.length)
    return 'frames';
  if (ingredients.length || (input.wanted === 'ingredients' && refs.length)) return 'ingredients';
  return 'text';
}

/** The refs a job keeps for its mode (at most 3 ingredients; one first and one last frame). */
export function refsForMode(mode: FlowMode, refs: FlowRef[]): FlowRef[] {
  const clean = refs.filter((r) => r && typeof r.key === 'string' && r.key && !r.key.includes('..'));
  if (mode === 'text') return [];
  if (mode === 'frames') {
    const first = clean.find((r) => r.role === 'first') ?? clean.find((r) => r.role === 'ingredient');
    const last = clean.find((r) => r.role === 'last');
    return [
      ...(first ? [{ key: first.key, role: 'first' as const }] : []),
      ...(last ? [{ key: last.key, role: 'last' as const }] : []),
    ];
  }
  const seen = new Set<string>();
  return clean
    .filter((r) => (seen.has(r.key) ? false : (seen.add(r.key), true)))
    .slice(0, FLOW_MAX_REFS)
    .map((r) => ({ key: r.key, role: 'ingredient' as const }));
}

/** Flow makes 16:9 and 9:16 clips; a square video gets a tall clip (the render crops it). */
export function flowAspect(aspect: StudioAspect | string | null | undefined): '16:9' | '9:16' {
  return aspect === '16:9' ? '16:9' : '9:16';
}

export function flowSeconds(seconds: unknown): 4 | 6 | 8 {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n >= 7) return 8;
  return n >= 5 ? 6 : 4;
}

export function cleanPrompt(prompt: unknown): string {
  return String(prompt ?? '')
    .replace(/[\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, FLOW_MAX_PROMPT);
}

// ---------------------------------------------------------------- the day's cap (India day)

const IST_OFFSET_MS = 330 * 60_000;

/** The start of the India day `now` is in, as a UTC instant. */
export function indiaDayStart(now = new Date()): Date {
  const local = new Date(now.getTime() + IST_OFFSET_MS);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - IST_OFFSET_MS);
}

/** How many of `asked` jobs the cap still allows today. */
export function capRoom(cap: number, usedToday: number, asked: number): number {
  const room = Math.max(0, Math.round(cap) - Math.max(0, usedToday));
  return Math.max(0, Math.min(room, asked));
}

// ---------------------------------------------------------------- log

export interface FlowLogLine {
  at: string;
  step: FlowStep | 'confirm' | 'decline' | 'queued' | 'error' | 'cancel' | 'expire' | 'note';
  text: string;
}

export function appendLog(log: unknown, line: Omit<FlowLogLine, 'at'> & { at?: string }, now = new Date()): FlowLogLine[] {
  const list = (Array.isArray(log) ? log : []).filter(
    (l): l is FlowLogLine => !!l && typeof l === 'object' && typeof (l as FlowLogLine).text === 'string',
  );
  const text = String(line.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  return [...list, { at: line.at ?? now.toISOString(), step: line.step, text }].slice(-FLOW_LOG_MAX);
}

/** A progress post from the extension, cleaned (unknown steps become notes, codes are checked). */
export function cleanProgress(body: unknown): { step: FlowLogLine['step']; text: string } | null {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const text = String(b.text ?? b.message ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const step = (FLOW_STEPS as readonly string[]).includes(String(b.step)) ? (String(b.step) as FlowStep) : 'note';
  if (!text) return null;
  return { step, text };
}

export function cleanErrorCode(code: unknown): FlowErrorCode {
  return (FLOW_ERROR_CODES as readonly string[]).includes(String(code)) ? (String(code) as FlowErrorCode) : 'generation_failed';
}

/** The plain English line for an error code (also the job's error when the extension sends none). */
export const FLOW_ERROR_TEXT: Record<FlowErrorCode, string> = {
  signed_out: 'Sign in to Flow in Chrome, then try again.',
  page_changed: 'The Flow page has changed and Leadhood could not find a control it needs. Update the Leadhood Capture extension.',
  generation_failed: 'Google Flow did not make the clip.',
  policy_blocked: 'Google Flow refused this prompt or photo.',
  no_credits: 'Your Google AI plan has no Flow credits left.',
  timeout: 'Google Flow took too long.',
  download_failed: 'The finished clip could not be downloaded from Flow.',
  upload_failed: 'The finished clip could not be sent to Leadhood.',
  stopped: 'Stopped.',
  daily_cap: "Today's Google Flow limit for your Chrome is reached.",
  declined: 'You said no in Chrome.',
  expired: 'Nobody confirmed this in Chrome in time.',
  not_allowed: 'Allow Google Flow in the Leadhood Capture panel first.',
};

// ---------------------------------------------------------------- views

export interface FlowJobLike {
  id: string;
  batchId: string;
  projectId: string | null;
  assetId: string | null;
  kind: string;
  mode: string;
  model: string;
  aspect: string;
  seconds: number;
  prompt: string;
  refs: unknown;
  status: string;
  step: string | null;
  log: unknown;
  error: string | null;
  errorCode: string | null;
  resultKey: string | null;
  createdAt: Date;
  confirmedAt: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  expiresAt: Date;
}

export function refsOf(job: Pick<FlowJobLike, 'refs'>): FlowRef[] {
  return (Array.isArray(job.refs) ? job.refs : []).filter(
    (r): r is FlowRef => !!r && typeof r === 'object' && typeof (r as FlowRef).key === 'string',
  );
}

/** One batch for the Chrome panel's confirm card (prompts shortened, no storage keys). */
export function batchCard(jobs: FlowJobLike[], projectTitles: Record<string, string> = {}) {
  const first = jobs[0];
  return {
    batchId: first?.batchId ?? '',
    projectId: first?.projectId ?? null,
    projectTitle: first?.projectId ? (projectTitles[first.projectId] ?? null) : null,
    count: jobs.length,
    videos: jobs.filter((j) => j.kind === 'video').length,
    images: jobs.filter((j) => j.kind === 'image').length,
    items: jobs.slice(0, 12).map((j) => ({
      id: j.id,
      kind: j.kind,
      mode: j.mode,
      model: j.model,
      aspect: j.aspect,
      seconds: j.seconds,
      prompt: j.prompt.length > 160 ? `${j.prompt.slice(0, 157)}…` : j.prompt,
      photos: refsOf(j).length,
    })),
    expiresAt: first?.expiresAt.toISOString() ?? null,
  };
}

/** The web / MCP view of a job (storage keys stay on the server). */
export function webJobView(j: FlowJobLike) {
  return {
    id: j.id,
    batchId: j.batchId,
    projectId: j.projectId,
    assetId: j.assetId,
    kind: j.kind,
    mode: j.mode,
    model: j.model,
    aspect: j.aspect,
    seconds: j.seconds,
    prompt: j.prompt,
    photos: refsOf(j).length,
    status: j.status,
    step: j.step,
    error: j.error,
    errorCode: j.errorCode,
    hasResult: !!j.resultKey,
    log: (Array.isArray(j.log) ? j.log : []) as FlowLogLine[],
    createdAt: j.createdAt.toISOString(),
    confirmedAt: j.confirmedAt?.toISOString() ?? null,
    startedAt: j.startedAt?.toISOString() ?? null,
    finishedAt: j.finishedAt?.toISOString() ?? null,
    expiresAt: j.expiresAt.toISOString(),
  };
}
