/**
 * The problems of one Studio project as error cards: one list, read from the saved project,
 * takes and AI scenes, that the screen shows (StudioErrorCard on the web) and the studio agent
 * reads (its project brief), so both always say the same thing (bug B8).
 *
 * Each issue is a fixed code; the web turns the code into the card (title, what happened, likely
 * why, 1-click fixes). `detail` is the collapsed "developer detail" (step, ids, provider, level).
 */
import { languageFamily, detectScriptLanguage } from './studio-language.util.js';
import { STUDIO_SYNTHETIC_TAKE_DEVICES } from './studio.types.js';

export const STUDIO_ISSUE_CODES = [
  'STT_EMPTY_TRANSCRIPT',
  'STT_LANG_MISMATCH',
  'STT_PROVIDER_ERROR',
  'TAKE_LANDSCAPE',
  'TAKE_LOW_AUDIO',
  'NO_TAKES',
  'BROLL_PROVIDER_TIMEOUT',
  'AI_CAP_REACHED',
  'LOW_BALANCE',
  'AVATAR_NOT_READY',
  'VOICE_NOT_CONNECTED',
  'FLOW_OFFLINE',
  'FLOW_DAILY_CAP',
  'RENDER_FAILED',
  'POST_TOKEN_EXPIRED',
  'STEP_FAILED',
] as const;
export type StudioIssueCode = (typeof STUDIO_ISSUE_CODES)[number];

/** Where the card shows (the step of the step-by-step flow). */
export type StudioIssueStep = 'record' | 'voice' | 'avatar' | 'cost' | 'ai_edit' | 'post';

export interface StudioIssue {
  code: StudioIssueCode;
  step: StudioIssueStep;
  severity: 'error' | 'warning';
  takeId?: string;
  takeNumber?: number;
  slotId?: string;
  assetId?: string;
  /** The saved message (English), for the agent and the developer detail. */
  message?: string | null;
  detail: Record<string, string | number | boolean | null>;
}

/** What a person can mark on a take: "Keep anyway" for a warning. */
export type StudioTakeKeep = 'landscape' | 'low_audio';

/** The speech-to-text record saved on a take (checks.stt, bug B3). */
export interface StudioSttRecord {
  at: string;
  provider: string;
  model: string | null;
  language: string | null;
  meanDb: number | null;
  maxDb: number | null;
  words: number;
  ok: boolean;
  error: string | null;
  ms: number;
}

/** Audio quieter than this (mean volume, dBFS) is too low for the AI to hear well. */
export const STUDIO_LOW_AUDIO_DB = -42;

interface IssueTake {
  id: string;
  takeNumber: number;
  status: string;
  error?: string | null;
  width?: number | null;
  height?: number | null;
  device?: string | null;
  checks?: unknown;
  transcript?: unknown;
}
interface IssueAsset {
  id: string;
  slotId?: string | null;
  kind?: string | null;
  status: string;
  error?: string | null;
  provider?: string | null;
  model?: string | null;
}
export interface StudioIssuesInput {
  project: {
    status: string;
    step?: string | null;
    error?: string | null;
    aspect?: string | null;
    language?: string | null;
    script?: unknown;
    /** on_camera | faceless | avatar | keep_edit */
    pipeline: string;
  };
  takes: IssueTake[];
  assets: IssueAsset[];
  /** The social post made from this video, when there is one. */
  post?: { status?: string | null; error?: string | null } | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function sttRecordOf(checks: unknown): StudioSttRecord | null {
  const stt = isObj(checks) ? checks.stt : null;
  return isObj(stt) ? (stt as unknown as StudioSttRecord) : null;
}

export function takeKeeps(checks: unknown): StudioTakeKeep[] {
  const keep = isObj(checks) ? checks.keep : null;
  return Array.isArray(keep) ? (keep.filter((k) => k === 'landscape' || k === 'low_audio') as StudioTakeKeep[]) : [];
}

const PROVIDER_ERROR = /\b(4\d\d|5\d\d)\b|timeout|timed out|aborted|quota|rate limit|overloaded|unavailable|not found|no longer|api key|network|fetch failed|ECONN|model/i;
const CAP = /spend cap|spending cap|ai limit|over the (ai )?cap|cap of|per video/i;
const BALANCE = /credit|balance|top ?up|recharge/i;
const FLOW_CAP = /today'?s google flow limit|daily_cap|daily cap/i;
const FLOW_OFF = /sign in to flow|chrome|capture extension|ventaiq capture|flow_off|no_device|not switched on|allow google flow/i;
const AVATAR = /avatar/i;
const VOICE_KEY = /elevenlabs|voice provider|connect .*voice|voice .*not connected/i;
const TOKEN = /token|expired|reconnect|re-connect|permission|unauthori[sz]ed|session has been invalidated|oauth/i;

const isSynthetic = (t: IssueTake) => (STUDIO_SYNTHETIC_TAKE_DEVICES as readonly string[]).includes(String(t.device ?? ''));

/** True when the take was turned on its side for the project (landscape in 9:16 or the other way). */
export function takeWrongWay(aspect: string | null | undefined, width?: number | null, height?: number | null): boolean {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (!w || !h) return false;
  if (aspect === '9:16') return w > h * 1.05;
  if (aspect === '16:9') return h > w * 1.05;
  return false;
}

/** Every open problem of the project, most important first. */
export function studioIssues(input: StudioIssuesInput): StudioIssue[] {
  const { project } = input;
  const out: StudioIssue[] = [];
  const lang = languageFamily(project.language);
  const scriptLang = detectScriptLanguage(project.script as never);
  const cameraTakes = input.takes.filter((t) => !isSynthetic(t));

  // ---- takes: unheard words, wrong way round, too quiet
  for (const t of cameraTakes) {
    const stt = sttRecordOf(t.checks);
    const keeps = takeKeeps(t.checks);
    const base = {
      take: t.takeNumber,
      takeId: t.id,
      language: project.language ?? null,
      aspect: project.aspect ?? null,
      size: t.width && t.height ? `${t.width}x${t.height}` : null,
      audioDb: stt?.meanDb ?? null,
      sttProvider: stt?.provider ?? null,
      sttModel: stt?.model ?? null,
      sttError: stt?.error ?? null,
      sttLogged: !!stt,
    };
    if (t.status === 'failed') {
      const sttErr = stt?.error || t.error || '';
      let code: StudioIssueCode = 'STT_EMPTY_TRANSCRIPT';
      if (stt && !stt.ok && stt.error && PROVIDER_ERROR.test(stt.error)) code = 'STT_PROVIDER_ERROR';
      else if (scriptLang && scriptLang !== lang && ['en', 'hi', 'hinglish'].includes(lang)) code = 'STT_LANG_MISMATCH';
      out.push({
        code,
        step: 'ai_edit',
        severity: 'error',
        takeId: t.id,
        takeNumber: t.takeNumber,
        message: t.error ?? null,
        detail: { ...base, step: 'transcribe', scriptLanguage: scriptLang, error: sttErr || null },
      });
    }
    if (takeWrongWay(project.aspect, t.width, t.height) && !keeps.includes('landscape')) {
      out.push({ code: 'TAKE_LANDSCAPE', step: 'record', severity: 'warning', takeId: t.id, takeNumber: t.takeNumber, detail: { ...base, step: 'record' } });
    }
    if (stt && typeof stt.meanDb === 'number' && stt.meanDb < STUDIO_LOW_AUDIO_DB && !keeps.includes('low_audio')) {
      out.push({ code: 'TAKE_LOW_AUDIO', step: 'record', severity: 'warning', takeId: t.id, takeNumber: t.takeNumber, detail: { ...base, step: 'record', limitDb: STUDIO_LOW_AUDIO_DB } });
    }
  }

  // ---- an on-camera video that has no take at all
  const waitingForTakes = ['ready_to_record', 'recorded', 'processing', 'failed'].includes(project.status);
  if (project.pipeline === 'on_camera' && waitingForTakes && !cameraTakes.length) {
    out.push({ code: 'NO_TAKES', step: 'record', severity: project.status === 'failed' ? 'error' : 'warning', message: project.error ?? null, detail: { step: 'record', status: project.status } });
  }

  // ---- AI scenes that could not be made (a slot filled by a fallback is fine)
  const readySlots = new Set(input.assets.filter((a) => a.status === 'ready' || a.status === 'generating' || a.status === 'planned').map((a) => a.slotId ?? ''));
  const seen = new Set<StudioIssueCode>();
  for (const a of input.assets) {
    if (a.status !== 'failed' || !a.error || /replaced by a new/i.test(a.error)) continue;
    if (a.slotId && readySlots.has(a.slotId)) continue;
    const e = a.error;
    const code: StudioIssueCode = FLOW_CAP.test(e)
      ? 'FLOW_DAILY_CAP'
      : a.provider === 'flow' && FLOW_OFF.test(e)
        ? 'FLOW_OFFLINE'
        : CAP.test(e)
          ? 'AI_CAP_REACHED'
          : BALANCE.test(e) && !/flow/i.test(e)
            ? 'LOW_BALANCE'
            : 'BROLL_PROVIDER_TIMEOUT';
    if (seen.has(code)) continue; // one card per kind; the detail names the first scene
    seen.add(code);
    out.push({
      code,
      step: code === 'AI_CAP_REACHED' || code === 'LOW_BALANCE' ? 'cost' : 'ai_edit',
      severity: 'error',
      slotId: a.slotId ?? undefined,
      assetId: a.id,
      message: e,
      detail: { step: 'broll', slot: a.slotId ?? null, kind: a.kind ?? null, provider: a.provider ?? null, model: a.model ?? null, assetId: a.id, error: e, creditsSpent: 0 },
    });
  }

  // ---- the project's own failure (only when no take / scene card already explains it)
  if (project.status === 'failed' && project.error) {
    const e = project.error;
    const explained = out.some((i) => i.severity === 'error');
    let code: StudioIssueCode | null = null;
    if (project.step === 'render') code = 'RENDER_FAILED';
    else if (CAP.test(e)) code = 'AI_CAP_REACHED';
    else if (BALANCE.test(e)) code = 'LOW_BALANCE';
    else if (VOICE_KEY.test(e)) code = 'VOICE_NOT_CONNECTED';
    else if (project.pipeline === 'avatar' && AVATAR.test(e)) code = 'AVATAR_NOT_READY';
    else if (!explained) code = project.step === 'transcribe' ? 'STT_EMPTY_TRANSCRIPT' : 'STEP_FAILED';
    if (code && !out.some((i) => i.code === code)) {
      out.push({
        code,
        step: code === 'AI_CAP_REACHED' || code === 'LOW_BALANCE' ? 'cost' : code === 'VOICE_NOT_CONNECTED' ? 'voice' : code === 'AVATAR_NOT_READY' ? 'avatar' : 'ai_edit',
        severity: 'error',
        message: e,
        detail: { step: project.step ?? null, status: project.status, language: project.language ?? null, error: e },
      });
    }
  }

  // ---- the post could not go out because the channel's sign-in ran out
  const post = input.post;
  if (post && post.status === 'failed' && post.error && TOKEN.test(post.error)) {
    out.push({ code: 'POST_TOKEN_EXPIRED', step: 'post', severity: 'error', message: post.error, detail: { step: 'post', error: post.error } });
  }

  const rank = (i: StudioIssue) => (i.severity === 'error' ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b));
}

/** Short English lines for the studio agent (the same cards the screen shows). */
export function studioIssueLines(issues: StudioIssue[]): string[] {
  return issues.map((i) => {
    const where = i.takeNumber ? ` (take ${i.takeNumber})` : i.slotId ? ` (scene ${i.slotId})` : '';
    return `${i.code}${where}: ${i.message ?? i.code}`;
  });
}
