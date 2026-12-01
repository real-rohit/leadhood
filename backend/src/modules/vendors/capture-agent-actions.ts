import { APP_LANGUAGES } from '../../shared/i18n/app-languages.js';

/**
 * The action catalogue of the Leadhood Capture agent panel (extension 1.9.0): everything the extension
 * can do, by name, with its params, whether the person must confirm it, and whether only an owner,
 * admin or manager may run it. The chat endpoint proposes only these; the extension runs them through
 * its own message handlers and MCP tools, so the usual tool scopes and role checks still apply.
 *
 * The extension mirrors this list in extensions/ventaiq-capture/agent/actions.js; a jest spec
 * compares the two name lists (capture-agent-actions.spec.ts). Pure: no Nest, no database.
 */

export type AgentParamType = 'string' | 'number' | 'boolean' | 'strings' | 'object';

export interface AgentParam {
  type: AgentParamType;
  /** Shown as the form field label. */
  label: string;
  required?: boolean;
  /** string / strings: the values allowed. */
  enum?: readonly string[];
  /** string: longest text kept; strings: longest item. */
  max?: number;
  /** number: range (whole numbers). */
  min?: number;
  maxValue?: number;
  /** strings: most items kept. */
  maxItems?: number;
  /** Used when the value is missing (form default, and filled in before the action runs). */
  default?: string | number | boolean;
  /** object: its keys (one level). */
  keys?: Record<string, AgentParam>;
  /** Form help line. */
  help?: string;
  /** string: the value must match (after trimming). */
  pattern?: RegExp;
  /** A select whose options the panel knows: the columns of the data set in view. */
  optionsFrom?: 'dataset.columns';
}

export interface AgentAction {
  name: string;
  /** What it does, for the model (and for "only a manager can …" replies). */
  description: string;
  params: Record<string, AgentParam>;
  /** The extension always shows a confirm card before it runs. */
  confirm: boolean;
  /** Owner, admin or manager only. */
  managerOnly: boolean;
  /** Confirm card: the action changes or ends something for good, or spends money. */
  danger?: boolean;
}

const MANAGER_ROLES = new Set(['owner', 'admin', 'super_admin', 'manager']);
export const isManagerRole = (role: string | null | undefined) => MANAGER_ROLES.has(String(role ?? '').toLowerCase());

const HOST_RE = /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i;
const KEY_RE = /^[a-z0-9-]{2,40}$/;
const COLUMN_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const JOB = { jobId: { type: 'string', label: 'Job', required: true, max: 80 } } as const satisfies Record<string, AgentParam>;
// The phone lookup of this browser is known to the panel: the id is only needed to name another one.
const LOOKUP_JOB = { jobId: { type: 'string', label: 'Job', max: 80 } } as const satisfies Record<string, AgentParam>;
const OPEN = { open: { type: 'boolean', label: 'Open it in a tab' } } as const satisfies Record<string, AgentParam>;
const IMPORT_AS: AgentParam = { type: 'string', label: 'Save as', enum: ['vendor', 'lead'] };
const column = (label: string, required = false): AgentParam => ({
  type: 'string',
  label,
  required,
  max: 40,
  pattern: COLUMN_RE,
  optionsFrom: 'dataset.columns',
});

const a = (
  name: string,
  description: string,
  params: Record<string, AgentParam> = {},
  flags: { confirm?: boolean; managerOnly?: boolean; danger?: boolean } = {},
): AgentAction => ({
  name,
  description,
  params,
  confirm: flags.confirm === true,
  managerOnly: flags.managerOnly === true,
  ...(flags.danger ? { danger: true } : {}),
});

export const CAPTURE_AGENT_ACTIONS: readonly AgentAction[] = [
  a('connect', 'Sign this browser in to Leadhood.'),
  a('disconnect', 'Sign this browser out of Leadhood.', {}, { confirm: true, danger: true }),
  a('settings.save', 'Change the capture settings: save as vendor or lead, tags for every save, a Call task, pages a day, seconds between pages, panel language.', {
    importAs: IMPORT_AS,
    tags: { type: 'string', label: 'Tags for every save', max: 200 },
    callTask: { type: 'boolean', label: 'Add a "Call" task' },
    dailyLimit: { type: 'number', label: 'Pages per day', min: 10, maxValue: 1000 },
    delaySeconds: { type: 'number', label: 'Seconds between pages', min: 8, maxValue: 60 },
    language: { type: 'string', label: 'Language', enum: [...APP_LANGUAGES] },
  }),
  a(
    'site.allow',
    'Let the extension read a website (Chrome asks the person).',
    { hosts: { type: 'strings', label: 'Websites', required: true, maxItems: 5, max: 120, pattern: HOST_RE } },
    { confirm: true },
  ),
  a(
    'recipe.teach',
    'Teach the extension to read this site with AI: a product page, a list read row by row, or the detail pages the rows open.',
    {
      want: { type: 'string', label: 'What to read', required: true, enum: ['product', 'list', 'detail'] },
      fields: { type: 'strings', label: 'Fields to read', maxItems: 30, max: 80, help: 'For example: company, phone, city' },
      listRecipeKey: { type: 'string', label: 'List recipe', max: 40, pattern: KEY_RE, help: 'Needed for detail pages: the saved list whose rows open them' },
    },
    { managerOnly: true },
  ),
  a(
    'recipe.save',
    'Save the recipe the AI proposed and allow its site.',
    { proposalId: { type: 'string', label: 'Proposal', required: true, max: 80 } },
    { confirm: true, managerOnly: true },
  ),
  a('list.capture', 'Read the list on this page into a data set, page after page ("capture all pages" = maxPages 1000).', {
    maxPages: { type: 'number', label: 'Pages to read', required: true, min: 1, maxValue: 1000, default: 50 },
  }),
  a('job.stop', 'Stop a running job.', JOB),
  a('job.pause', 'Pause a running job.', JOB),
  a('job.resume', 'Resume a paused or stuck job.', JOB),
  a('page.save', 'Save the supplier on this page.', { importAs: IMPORT_AS }),
  a('page.saveAll', 'Save every supplier listed on this page.'),
  a('page.aiRead', 'Read this page with AI when no reader understands it.'),
  a('dataset.show', 'Show the rows of a data set.', { key: { type: 'string', label: 'Data set', required: true, max: 40, pattern: KEY_RE } }),
  a(
    'lookup.start',
    'Find phone numbers for the rows of a data set that have none, by searching Google, JustDial and IndiaMART in this browser.',
    {
      datasetKey: { type: 'string', label: 'Data set', required: true, max: 40, pattern: KEY_RE },
      nameColumn: column('Column with the name', true),
      cityColumn: column('Column with the city'),
      limitRows: { type: 'number', label: 'Rows to look up', min: 1, maxValue: 100000, help: 'Leave empty for every row without a phone' },
      sources: { type: 'strings', label: 'Search on', enum: ['google', 'justdial', 'indiamart'], maxItems: 3 },
    },
    { confirm: true },
  ),
  a('lookup.pause', 'Pause the phone lookup of this browser (no jobId needed).', LOOKUP_JOB),
  a('lookup.resume', 'Resume the phone lookup of this browser (no jobId needed).', LOOKUP_JOB),
  a('lookup.cancel', 'Stop the phone lookup of this browser for good (no jobId needed).', LOOKUP_JOB, { confirm: true, danger: true }),
  a('lookup.status', 'Show the phone lookup jobs and their progress.'),
  a(
    'dataset.saveAsLeads',
    'Turn the rows of a data set that have a phone into leads.',
    {
      key: { type: 'string', label: 'Data set', required: true, max: 40, pattern: KEY_RE },
      mapping: {
        type: 'object',
        label: 'Columns',
        required: true,
        keys: {
          name: column('Name column'),
          phone: column('Phone column', true),
          email: column('Email column'),
          company: column('Company column'),
          city: column('City column'),
          state: column('State column'),
        },
      },
      tags: { type: 'strings', label: 'Tags', maxItems: 10, max: 40 },
      limit: { type: 'number', label: 'Rows to import', min: 1, maxValue: 2000 },
    },
    { confirm: true, managerOnly: true },
  ),
  a('buylead.check', 'Check the IndiaMART BuyLeads on this page with AI.'),
  a('buylead.buy', 'Buy one IndiaMART BuyLead.', { key: { type: 'string', label: 'BuyLead', required: true, max: 200 } }, { confirm: true, danger: true }),
  a('buylead.buyPicks', 'Buy the BuyLeads the AI picked on this page.', {}, { confirm: true, danger: true }),
  a('buylead.pause', 'Pause the BuyLead autopilot.'),
  a('buylead.status', 'Show the BuyLead autopilot status.'),
  ...(['start', 'add', 'next', 'skip', 'redraft', 'stop'] as const).map((verb) =>
    a(
      `comment.${verb}`,
      {
        start: 'Start commenting on Instagram or Facebook posts (the person still presses Post).',
        add: 'Add this post to the comment queue.',
        next: 'Open the next post to comment on.',
        skip: 'Skip this post.',
        redraft: 'Write a new comment draft for this post.',
        stop: 'Stop commenting.',
      }[verb],
      { platform: { type: 'string', label: 'Platform', enum: ['instagram', 'facebook'] }, ...OPEN },
    ),
  ),
  ...(['start', 'add', 'next', 'skip', 'redraft', 'stop'] as const).map((verb) =>
    a(
      `linkedin.${verb}`,
      {
        start: 'Start LinkedIn outreach (the person still presses Send).',
        add: 'Add this LinkedIn profile to the outreach list.',
        next: 'Open the next LinkedIn person.',
        skip: 'Skip this LinkedIn person.',
        redraft: 'Write a new note for this LinkedIn person.',
        stop: 'Stop LinkedIn outreach.',
      }[verb],
      OPEN,
    ),
  ),
  a('device.pair', 'Connect this browser to Browser hands.', {}, { confirm: true }),
  a('device.disconnect', 'Disconnect this browser from Browser hands.', {}, { confirm: true, danger: true }),
  a(
    'hands.start',
    'Let the helper work on this tab for a goal none of the other actions does.',
    { goal: { type: 'string', label: 'What should I do?', required: true, max: 500 } },
    { confirm: true },
  ),
  a('hands.stop', 'Stop the helper working on this tab.'),
  a('help', 'Say what the extension can do here.'),
];

export const CAPTURE_AGENT_ACTION_NAMES: readonly string[] = CAPTURE_AGENT_ACTIONS.map((x) => x.name);
const BY_NAME = new Map(CAPTURE_AGENT_ACTIONS.map((x) => [x.name, x]));
export const agentAction = (name: string): AgentAction | undefined => BY_NAME.get(name);

export type ActionCheck =
  | {
      ok: true;
      action: AgentAction;
      /** Checked params: known keys only, trimmed, in range, defaults filled in. */
      params: Record<string, unknown>;
    }
  | {
      ok: false;
      /** unknown: no such action. not_offered: not in the names the panel sent. role: owner / admin / manager only. params: a required value is missing or a value is not valid. */
      reason: 'unknown' | 'not_offered' | 'role' | 'params';
      message: string;
      action?: AgentAction;
      /** reason params: what was valid (for a form's defaults) and the fields still needed. */
      params?: Record<string, unknown>;
      missing?: string[];
    };

const text = (v: unknown, max: number) =>
  typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** One value against its spec: the clean value, or undefined when it is missing or not valid. */
function cleanParam(spec: AgentParam, raw: unknown): unknown {
  if (raw === undefined || raw === null || raw === '') return undefined;
  switch (spec.type) {
    case 'string': {
      const v = text(Array.isArray(raw) ? raw.join(', ') : raw, spec.max ?? 200);
      if (!v) return undefined;
      if (spec.enum) {
        const hit = spec.enum.find((e) => e === v.toLowerCase());
        return hit;
      }
      if (spec.pattern && !spec.pattern.test(v)) return undefined;
      return v;
    }
    case 'number': {
      const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/,/g, '').trim());
      if (!Number.isFinite(n)) return undefined;
      const whole = Math.round(n);
      if (spec.min !== undefined && whole < spec.min) return undefined;
      if (spec.maxValue !== undefined && whole > spec.maxValue) return undefined;
      return whole;
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return raw;
      const v = String(raw).trim().toLowerCase();
      if (['true', 'yes', 'on', '1'].includes(v)) return true;
      if (['false', 'no', 'off', '0'].includes(v)) return false;
      return undefined;
    }
    case 'strings': {
      const list = (Array.isArray(raw) ? raw : String(raw).split(','))
        .map((x) => text(x, spec.max ?? 80))
        .map((x) => (spec.enum ? (spec.enum.find((e) => e === x.toLowerCase()) ?? '') : x))
        .filter((x) => x && (!spec.pattern || spec.pattern.test(x)));
      const unique = [...new Set(list)].slice(0, spec.maxItems ?? 20);
      return unique.length ? unique : undefined;
    }
    case 'object': {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
      const out: Record<string, unknown> = {};
      for (const [k, s] of Object.entries(spec.keys ?? {})) {
        const v = cleanParam(s, (raw as Record<string, unknown>)[k]);
        if (v !== undefined) out[k] = v;
      }
      return Object.keys(out).length ? out : undefined;
    }
  }
}

/**
 * Checks an action the model (or a chip) named: it must exist, be one of the names the panel offered,
 * be allowed for the role, and its params must fit the catalogue. Keys the catalogue does not know
 * are dropped; a value out of range or of the wrong kind counts as missing.
 */
export function validateAction(name: unknown, params: unknown, allowed: readonly string[], role: string | null | undefined): ActionCheck {
  const action = BY_NAME.get(text(name, 40));
  if (!action) return { ok: false, reason: 'unknown', message: 'That is not something the extension can do.' };
  if (!allowed.includes(action.name)) return { ok: false, reason: 'not_offered', message: 'That is not available on this page.', action };
  if (action.managerOnly && !isManagerRole(role)) {
    return { ok: false, reason: 'role', message: 'Only an owner, admin or manager can do this. Ask one of them.', action };
  }
  const raw: Record<string, unknown> = { ...((params && typeof params === 'object' && !Array.isArray(params) ? params : {}) as Record<string, unknown>) };
  // A form sends the keys of an object param flat ("mapping.phone"): fold them back.
  for (const [k, v] of Object.entries(raw)) {
    const [head, sub, more] = k.split('.');
    if (!sub || more !== undefined || action.params[head]?.type !== 'object') continue;
    const cur = raw[head] && typeof raw[head] === 'object' && !Array.isArray(raw[head]) ? (raw[head] as Record<string, unknown>) : {};
    raw[head] = { ...cur, [sub]: v };
  }
  const out: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const [key, spec] of Object.entries(action.params)) {
    let v = cleanParam(spec, raw[key]);
    if (v === undefined && spec.default !== undefined && raw[key] === undefined) v = spec.default;
    if (v !== undefined) out[key] = v;
    if (spec.type === 'object') {
      for (const [k, s] of Object.entries(spec.keys ?? {})) {
        if (s.required && (v as Record<string, unknown> | undefined)?.[k] === undefined) missing.push(`${key}.${k}`);
      }
    } else if (spec.required && v === undefined) missing.push(key);
  }
  if (missing.length) {
    return { ok: false, reason: 'params', message: `Needed: ${missing.join(', ')}.`, action, params: out, missing };
  }
  return { ok: true, action, params: out };
}

/* ───────────── Cards the panel shows (shapes in docs/extension/agent-panel-v2.md §2) ───────────── */

export interface FormField {
  name: string;
  type: 'text' | 'number' | 'select' | 'multiselect' | 'checkbox' | 'tags';
  label: string;
  required?: boolean;
  default?: unknown;
  min?: number;
  max?: number;
  options?: Array<{ value: string; label: string }>;
  help?: string;
}

export interface FormCard {
  id: string;
  title: string;
  action: string;
  fields: FormField[];
  submit: string;
  cancel: string;
}

export interface ConfirmCard {
  id: string;
  title: string;
  action: string;
  params: Record<string, unknown>;
  lines: string[];
  danger: boolean;
  confirm: string;
  cancel: string;
}

const cardId = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Fixed English titles (the panel may translate by action name: extPanel.card.title.<action>). */
const TITLES: Record<string, string> = {
  connect: 'Connect to Leadhood',
  disconnect: 'Disconnect from Leadhood',
  'settings.save': 'Capture settings',
  'site.allow': 'Allow this site',
  'recipe.teach': 'Teach this site',
  'recipe.save': 'Save this recipe',
  'list.capture': 'Capture this list',
  'dataset.show': 'Show data set',
  'lookup.start': 'Find phone numbers',
  'lookup.cancel': 'Stop the phone lookup',
  'dataset.saveAsLeads': 'Save rows as leads',
  'buylead.buy': 'Buy this BuyLead',
  'buylead.buyPicks': 'Buy the AI picks',
  'device.pair': 'Connect this browser',
  'device.disconnect': 'Disconnect this browser',
  'hands.start': 'Let the helper work on this tab',
};
export const actionTitle = (action: AgentAction) => TITLES[action.name] ?? titleCase(action.description.replace(/\.$/, ''));

function fieldOf(name: string, spec: AgentParam, value: unknown, columns: string[]): FormField {
  const base = {
    name,
    label: spec.label,
    ...(spec.required ? { required: true } : {}),
    ...(value !== undefined ? { default: value } : spec.default !== undefined ? { default: spec.default } : {}),
    ...(spec.help ? { help: spec.help } : {}),
  };
  const options = spec.enum
    ? spec.enum.map((v) => ({ value: v, label: titleCase(v) }))
    : spec.optionsFrom === 'dataset.columns' && columns.length
      ? columns.map((v) => ({ value: v, label: v }))
      : null;
  switch (spec.type) {
    case 'number':
      return { ...base, type: 'number', ...(spec.min !== undefined ? { min: spec.min } : {}), ...(spec.maxValue !== undefined ? { max: spec.maxValue } : {}) };
    case 'boolean':
      return { ...base, type: 'checkbox' };
    case 'strings':
      return options ? { ...base, type: 'multiselect', options } : { ...base, type: 'tags' };
    default:
      return options ? { ...base, type: 'select', options } : { ...base, type: 'text' };
  }
}

/**
 * The form card for an action: one field per param (the keys of an object param become fields named
 * "mapping.phone"), with the values already known as defaults. columns = the data set's columns, for
 * the column selects.
 */
export function formFor(action: AgentAction, known: Record<string, unknown> = {}, columns: string[] = []): FormCard {
  const fields: FormField[] = [];
  for (const [key, spec] of Object.entries(action.params)) {
    if (spec.type === 'object') {
      const obj = (known[key] && typeof known[key] === 'object' ? known[key] : {}) as Record<string, unknown>;
      for (const [k, s] of Object.entries(spec.keys ?? {})) fields.push(fieldOf(`${key}.${k}`, s, obj[k], columns));
    } else fields.push(fieldOf(key, spec, known[key], columns));
  }
  // Required fields first, in catalogue order.
  fields.sort((x, y) => Number(!!y.required) - Number(!!x.required));
  return { id: cardId('f'), title: actionTitle(action), action: action.name, fields, submit: action.confirm ? 'Continue' : 'Start', cancel: 'Cancel' };
}

/** Facts from the panel a confirm card may show (counts come only from the panel's own state). */
export interface ConfirmFacts {
  rowsWithoutPhone?: number | null;
  datasetRows?: number | null;
  host?: string | null;
}

/** The confirm card for an action, with lines written here (never by the model). */
export function confirmFor(action: AgentAction, params: Record<string, unknown>, facts: ConfirmFacts = {}): ConfirmCard {
  let title = actionTitle(action);
  let confirm = 'Yes';
  const lines: string[] = [];
  switch (action.name) {
    case 'lookup.start': {
      const limit = typeof params.limitRows === 'number' ? params.limitRows : null;
      const rows = facts.rowsWithoutPhone && limit ? Math.min(limit, facts.rowsWithoutPhone) : (limit ?? facts.rowsWithoutPhone ?? null);
      if (rows) title = `Find phone numbers for ${rows} rows`;
      lines.push(
        'Searches Google, JustDial and IndiaMART in this browser, read-only. Nothing is clicked or typed.',
        'Slow on purpose: about 30 rows an hour, and quiet at night. It continues by itself the next morning.',
        'Chrome must stay open. A pinned tab "Leadhood lookup" does the searches.',
      );
      confirm = 'Start';
      break;
    }
    case 'dataset.saveAsLeads':
      lines.push(
        'Rows with a phone number become leads. Rows without one stay in the data set.',
        'A phone number that is already a lead is skipped.',
        'You see the counts first; nothing is saved until you confirm them.',
      );
      confirm = 'Check the counts';
      break;
    case 'lookup.cancel':
      lines.push('The lookup stops for good. Numbers already found stay in the data set.');
      confirm = 'Stop it';
      break;
    case 'recipe.save':
      lines.push('The recipe is saved for your whole team.', 'Chrome asks you once to allow the site.');
      confirm = 'Save recipe';
      break;
    case 'site.allow': {
      const hosts = Array.isArray(params.hosts) ? (params.hosts as string[]) : [];
      if (hosts.length) title = `Allow ${hosts.join(', ')}`;
      lines.push('Chrome asks you to let Leadhood Capture read this site.', 'It reads only when you start a capture there.');
      confirm = 'Allow';
      break;
    }
    case 'disconnect':
      lines.push('This browser signs out of Leadhood. Running captures stop.', 'Saved data stays in Leadhood.');
      confirm = 'Disconnect';
      break;
    case 'device.pair':
      lines.push('This browser connects to Browser hands, so the helper and the phone lookup can work in it.', 'You approve every session yourself.');
      confirm = 'Connect';
      break;
    case 'device.disconnect':
      lines.push('Browser hands and phone lookups stop working in this browser until you connect again.');
      confirm = 'Disconnect';
      break;
    case 'buylead.buy':
      lines.push('This spends IndiaMART credits from your account.', 'The lead is saved in Leadhood after the buy.');
      confirm = 'Buy';
      break;
    case 'buylead.buyPicks':
      lines.push('Buys the BuyLeads the AI marked on this page, one by one.', 'Each buy spends IndiaMART credits from your account.');
      confirm = 'Buy the picks';
      break;
    case 'hands.start': {
      const goal = text(params.goal, 500);
      if (goal) lines.push(`Goal: ${goal}`);
      lines.push('The helper works on this tab while the panel is open.', 'It asks you before it sends, submits, buys or deletes anything.');
      confirm = 'Start';
      break;
    }
    default:
      lines.push(action.description);
  }
  return { id: cardId('c'), title, action: action.name, params, lines, danger: action.danger === true, confirm, cancel: 'Not now' };
}
