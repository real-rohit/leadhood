/**
 * Pure parts of the setup helpers: validation, progress from done-checks, what the next move is,
 * the browser-task goal for desktop playbooks, and the secret rules. No Nest, no DB.
 */
import {
  HUMAN_ONLY_REASONS,
  type Playbook,
  type PlaybookRunState,
  type PlaybookStep,
  type StepStatus,
} from './playbook.types.js';

/** Read tools a check may call (T0); a check never changes anything. */
export const CHECK_TOOLS = new Set([
  'get_ai_model_settings',
  'get_whatsapp_connect_status',
  'list_instagram_instances',
  'social_list_accounts',
  'list_members',
  'get_billing_status',
]);

/** The only tool a desktop playbook starts; it lives in the WS8 browser-hands module. */
export const BROWSER_TASK_TOOL = 'request_browser_task';
export const BROWSER_TASK_STATUS_TOOL = 'get_browser_task';

/** Hand-over reasons, in words for the person and the browser helper. */
export const HAND_OVER_TEXT: Record<string, string> = {
  sign_in: 'Sign in yourself; Leadhood never types passwords.',
  pay: 'Only you can pay.',
  otp: 'Type the code or upload the documents yourself.',
  captcha: 'Solve the check yourself.',
  scan_qr: 'Scan the code with the phone yourself.',
  consent: 'Read and allow it yourself.',
};

export type NextMove =
  | 'hand_over' // a person must do it (humanOnly)
  | 'run_action' // a server tool call (maybe an owner hold)
  | 'browser_task' // the WS8 browser helper does it
  | 'confirm'; // the person says it is done (no check)

export function nextMoveFor(step: PlaybookStep): NextMove {
  if (step.humanOnly) return 'hand_over';
  if (step.kind === 'action') return 'run_action';
  if (step.kind === 'browser') return 'browser_task';
  return 'confirm';
}

export function roleMayRun(playbook: Playbook, role: string): boolean {
  return (playbook.roles as readonly string[]).includes(role);
}

/** Fields a step takes from the AI (MCP): never a secret. */
export function aiFieldKeys(step: PlaybookStep): string[] {
  return (step.fields ?? [])
    .filter((f) => f.kind !== 'secret')
    .map((f) => f.key);
}

export function secretFieldKeys(step: PlaybookStep): string[] {
  return (step.fields ?? [])
    .filter((f) => f.kind === 'secret')
    .map((f) => f.key);
}

/**
 * Keep only the inputs a step declares. A secret is accepted only from a person (the page or app
 * button), never from an AI caller.
 */
export function stepInput(
  step: PlaybookStep,
  raw: Record<string, unknown> | null | undefined,
  fromPerson: boolean,
): { input: Record<string, unknown>; refusedSecrets: string[] } {
  const input: Record<string, unknown> = {};
  const refusedSecrets: string[] = [];
  const src = raw && typeof raw === 'object' ? raw : {};
  for (const f of step.fields ?? []) {
    if (!(f.key in src)) continue;
    if (f.kind === 'secret' && !fromPerson) {
      refusedSecrets.push(f.key);
      continue;
    }
    const v = src[f.key];
    if (f.kind === 'members') {
      input[f.key] = Array.isArray(v) ? v.slice(0, 20) : [];
    } else if (typeof v === 'string') {
      input[f.key] = f.maxLength ? v.slice(0, f.maxLength) : v.slice(0, 4000);
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      input[f.key] = String(v);
    }
  }
  return { input, refusedSecrets };
}

export function missingRequired(
  step: PlaybookStep,
  input: Record<string, unknown>,
): string[] {
  return (step.fields ?? [])
    .filter((f) => f.required)
    .filter((f) => {
      const v = input[f.key];
      return f.kind === 'members'
        ? !Array.isArray(v) || !v.length
        : typeof v !== 'string' || !v.trim();
    })
    .map((f) => f.key);
}

export interface StepProgress {
  id: string;
  status: StepStatus;
  /** true / false when the check ran, null when the step has none or it could not run. */
  check: boolean | null;
}

export interface Progress {
  steps: StepProgress[];
  currentStepId: string | null;
  /** The final check passed and no step is left (optional steps after the last pass may be skipped). */
  done: boolean;
}

/**
 * Resume rule (v2 plan, "Stuck and broken" → Resume): every step up to the last one whose check
 * passed counts as done; after it, a step is done when its check passes or the person marked it.
 */
export function computeProgress(
  playbook: Playbook,
  checks: Record<string, boolean | null | undefined>,
  marked: PlaybookRunState['marked'] = {},
  finalPassed: boolean | null = null,
): Progress {
  const steps = playbook.steps;
  let lastPassed = -1;
  steps.forEach((s, i) => {
    if (checks[s.id] === true) lastPassed = i;
  });
  const out: StepProgress[] = steps.map((s, i) => {
    const check = checks[s.id] ?? null;
    const m = marked?.[s.id];
    let status: StepStatus = 'todo';
    if (i <= lastPassed || check === true || m === 'done') status = 'done';
    else if (m === 'skipped' && s.optional) status = 'skipped';
    return { id: s.id, status, check };
  });
  const current = out.find((s) => s.status === 'todo');
  if (current) current.status = 'current';
  const finalOk = playbook.finalCheck ? finalPassed === true : true;
  return {
    steps: out,
    currentStepId: current?.id ?? null,
    done: finalOk && !current,
  };
}

/**
 * The job text for the WS8 browser helper (request_browser_task goal, ≤500 chars): what to do, the
 * steps by id, and the hard rules. Page text stays data; the helper hands over on every human step.
 */
export function desktopGoal(playbook: Playbook): string {
  const steps = playbook.steps
    .filter((s) => s.kind === 'browser' || s.humanOnly)
    .map(
      (s, i) =>
        `${i + 1}) ${s.title}${s.humanOnly ? ' [hand over]' : s.approveEach ? ' [approve each]' : ''}`,
    )
    .join(' ');
  const rule = playbook.guideOnly
    ? 'Guide only: use browser_highlight and short notes; never click or type.'
    : 'Ask before every click; hand over for sign-in, 2FA, documents and payment; never type secrets.';
  const text = `[setup:${playbook.key}] ${playbook.title}. ${rule} ${steps}`;
  return text.length > 500 ? `${text.slice(0, 497)}...` : text;
}

/** Problems with a playbook definition (playbooks.spec.ts runs this on every playbook). */
export function validatePlaybook(
  p: Playbook,
  mcpToolNames: Set<string>,
): string[] {
  const errors: string[] = [];
  const err = (m: string) => errors.push(`${p.key}: ${m}`);
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(p.key)) err('bad key');
  if (!p.steps.length) err('no steps');
  if (!p.roles.length) err('no roles');
  const ids = new Set<string>();
  const usesBrowser = p.steps.some((s) => s.kind === 'browser');
  if (usesBrowser && p.surface !== 'desktop')
    err('a browser step needs surface desktop');
  for (const s of p.steps) {
    if (ids.has(s.id)) err(`duplicate step ${s.id}`);
    ids.add(s.id);
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(s.id)) err(`bad step id ${s.id}`);
    if (s.humanOnly && !HUMAN_ONLY_REASONS.includes(s.humanOnly))
      err(`${s.id}: unknown humanOnly`);
    if (s.humanOnly && s.kind !== 'human')
      err(`${s.id}: humanOnly step must be kind human`);
    if (s.kind === 'action' && !s.action)
      err(`${s.id}: action step without action`);
    if (s.kind !== 'action' && s.action)
      err(`${s.id}: only action steps run tools`);
    if (s.approveEach && s.kind !== 'browser')
      err(`${s.id}: approveEach is for browser steps`);
    if (p.guideOnly && s.approveEach)
      err(`${s.id}: guide-only playbooks never click`);
    if (s.check && !CHECK_TOOLS.has(s.check.tool))
      err(`${s.id}: check tool ${s.check.tool} is not a read check`);
    if (s.check && !mcpToolNames.has(s.check.tool))
      err(`${s.id}: unknown check tool ${s.check.tool}`);
    if (s.show && !mcpToolNames.has(s.show.tool))
      err(`${s.id}: unknown show tool ${s.show.tool}`);
    if (s.secret) {
      const f = (s.fields ?? []).find((x) => x.key === s.secret!.field);
      if (!f || f.kind !== 'secret')
        err(`${s.id}: secret field ${s.secret.field} must be a secret field`);
      if (!s.action) err(`${s.id}: a secret step must save it with an action`);
    }
    for (const f of s.fields ?? []) {
      if (f.kind === 'secret' && !s.secret)
        err(`${s.id}: secret field ${f.key} without secret.saveAs`);
    }
    if (s.action) {
      // Build the calls with sample input to see which tools they use.
      const sample = sampleInput(s);
      for (const call of s.action.calls({
        collected: { joinedUserIds: ['u1'] },
        input: sample,
      })) {
        if (!mcpToolNames.has(call.tool))
          err(`${s.id}: unknown tool ${call.tool}`);
        if (call.tool === BROWSER_TASK_TOOL)
          err(`${s.id}: browser tasks are started by the engine`);
        const args = call.args({ collected: {}, input: sample });
        if (
          s.secret &&
          args &&
          !JSON.stringify(args).includes(String(sample[s.secret.field]))
        ) {
          err(
            `${s.id}: the secret field ${s.secret.field} must reach the save tool`,
          );
        }
      }
    }
  }
  if (p.finalCheck) {
    if (!CHECK_TOOLS.has(p.finalCheck.tool))
      err(`final check ${p.finalCheck.tool} is not a read check`);
    if (!mcpToolNames.has(p.finalCheck.tool))
      err(`unknown final check tool ${p.finalCheck.tool}`);
  } else if (!p.guideOnly)
    err('only guide-only playbooks may have no final check');
  return errors;
}

function sampleInput(step: PlaybookStep): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const f of step.fields ?? []) {
    if (f.kind === 'members')
      input[f.key] = [{ email: 'sample@example.com', role: 'agent' }];
    else if (f.kind === 'select') input[f.key] = f.options?.[0] ?? 'x';
    else input[f.key] = `sample_${f.key}_123456`;
  }
  return input;
}

export { HUMAN_ONLY_REASONS };
