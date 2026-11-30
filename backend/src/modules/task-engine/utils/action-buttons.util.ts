import {
  ACTION_BUTTON_PLACES,
  type ActionButtonAction,
  type ActionButtonAudience,
  type ActionButtonPlace,
  type ActionButtonPlaceId,
  type ActionValueMap,
} from '../../../core/database/schema/action_buttons.js';

/**
 * Owner buttons: checks, who sees what, and {{token}} filling. Pure helpers so
 * the service, MCP and tests share one set of rules.
 */

export const MAX_BUTTON_ACTIONS = 3;
export const MAX_BUTTONS_PER_ORG = 200;

/** Icons both the web and the app can draw (same names on both sides). */
export const ACTION_BUTTON_ICONS = [
  'plus',
  'form',
  'play',
  'bolt',
  'truck',
  'box',
  'cart',
  'check',
  'clock',
  'calendar',
  'user',
  'users',
  'bell',
  'message',
  'phone',
  'camera',
  'list',
  'chart',
  'link',
  'flag',
  'star',
  'tool',
  'money',
  'home',
] as const;

export const ACTION_BUTTON_COLORS = [
  'blue',
  'green',
  'orange',
  'red',
  'violet',
  'teal',
  'gray',
] as const;

/** Pages open_page may open (same contract as custom dashboards' ventaiq.open). */
export const ACTION_BUTTON_PAGES = [
  'leads',
  'lead',
  'tasks',
  'task',
  'chat',
  'form',
  'product',
  'records',
  'dashboard',
] as const;

/** Actions the server runs on a press; the rest the screen does itself. */
export const SERVER_ACTIONS = new Set(['quick_entry', 'give_task', 'notify']);

const ROLES = ['owner', 'admin', 'manager', 'agent'] as const;
const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;

/** What the owner sends: every field optional on a change. */
export interface ActionButtonInput {
  label?: unknown;
  icon?: unknown;
  color?: unknown;
  sortOrder?: unknown;
  places?: unknown;
  audience?: unknown;
  actions?: unknown;
  confirmText?: unknown;
  chainId?: unknown;
  active?: unknown;
}

export interface CleanButton {
  label: string;
  icon: string | null;
  color: string | null;
  sortOrder: number;
  places: ActionButtonPlace[];
  audience: ActionButtonAudience | null;
  actions: ActionButtonAction[];
  confirmText: string | null;
  chainId: string | null;
  active: boolean;
}

const str = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : '';
const idOrNull = (v: unknown): string | null => {
  const s = str(v, 64);
  return s ? s : null;
};
const ids = (v: unknown): string[] =>
  Array.isArray(v)
    ? [
        ...new Set(
          v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()),
        ),
      ]
    : [];

function valueMap(v: unknown, errors: string[], what: string): ActionValueMap {
  if (v == null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) {
    errors.push(`${what} must be an object of question key → value`);
    return {};
  }
  const out: ActionValueMap = {};
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    const key = k.trim();
    if (!key) continue;
    if (typeof raw === 'string') out[key] = raw.slice(0, 500);
    else if (typeof raw === 'number' && Number.isFinite(raw)) out[key] = raw;
    else if (typeof raw === 'boolean') out[key] = raw;
  }
  return out;
}

export function cleanAudience(raw: unknown): ActionButtonAudience | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;
  if (a.mode === 'roles') {
    const list = Array.isArray(a.roles) ? a.roles : [];
    return { mode: 'roles', roles: ROLES.filter((r) => list.includes(r)) };
  }
  if (a.mode === 'users') return { mode: 'users', userIds: ids(a.userIds) };
  if (a.mode === 'teams') return { mode: 'teams', teamIds: ids(a.teamIds) };
  return null; // 'all' or junk = everyone
}

export function cleanPlaces(raw: unknown, errors: string[]): ActionButtonPlace[] {
  if (!Array.isArray(raw)) {
    errors.push('places must be a list, e.g. [{"place":"tasks"}]');
    return [];
  }
  const out: ActionButtonPlace[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const p = (typeof item === 'string' ? { place: item } : item) as Record<string, unknown> | null;
    const place = p && typeof p.place === 'string' ? (p.place.trim() as ActionButtonPlaceId) : null;
    if (!place || !ACTION_BUTTON_PLACES.includes(place)) {
      errors.push(`Unknown place "${String(p?.place ?? item)}" (use ${ACTION_BUTTON_PLACES.join(', ')})`);
      continue;
    }
    const chainId = place === 'records' || place === 'task' ? idOrNull(p!.chainId) : null;
    const stepKey = place === 'task' ? idOrNull(p!.stepKey) : null;
    const key = `${place}|${chainId ?? ''}|${stepKey ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ place, ...(chainId ? { chainId } : {}), ...(stepKey ? { stepKey } : {}) });
  }
  if (!out.length && !errors.length) errors.push('Give at least one place');
  return out;
}

export function cleanActions(raw: unknown, errors: string[]): ActionButtonAction[] {
  if (!Array.isArray(raw) || !raw.length) {
    errors.push('actions must be a list with 1 to 3 actions');
    return [];
  }
  if (raw.length > MAX_BUTTON_ACTIONS)
    errors.push(`At most ${MAX_BUTTON_ACTIONS} actions per button`);
  const out: ActionButtonAction[] = [];
  raw.slice(0, MAX_BUTTON_ACTIONS).forEach((item, i) => {
    const a = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const at = `actions[${i}]`;
    switch (a.type) {
      case 'open_form': {
        const formId = idOrNull(a.formId);
        if (!formId) errors.push(`${at}: open_form needs formId`);
        const show = ['none', 'today', 'week', 'all'].includes(a.showEntries as string)
          ? (a.showEntries as 'none' | 'today' | 'week' | 'all')
          : 'none';
        out.push({
          type: 'open_form',
          formId: formId ?? '',
          prefill: valueMap(a.prefill, errors, `${at}.prefill`),
          showEntries: show,
          entriesScope: a.entriesScope === 'all' ? 'all' : 'own',
          canStart: a.canStart === undefined ? true : a.canStart !== false,
        });
        if (a.canStart === false && show === 'none')
          errors.push(`${at}: with canStart false, showEntries must be today, week or all`);
        break;
      }
      case 'start_chain': {
        const chainId = idOrNull(a.chainId);
        if (!chainId) errors.push(`${at}: start_chain needs chainId`);
        out.push({
          type: 'start_chain',
          chainId: chainId ?? '',
          prefill: valueMap(a.prefill, errors, `${at}.prefill`),
        });
        break;
      }
      case 'quick_entry': {
        const formId = idOrNull(a.formId);
        if (!formId) errors.push(`${at}: quick_entry needs formId`);
        out.push({
          type: 'quick_entry',
          formId: formId ?? '',
          answers: valueMap(a.answers, errors, `${at}.answers`),
        });
        break;
      }
      case 'open_page': {
        const page = str(a.page, 32);
        if (!(ACTION_BUTTON_PAGES as readonly string[]).includes(page))
          errors.push(`${at}: page must be one of ${ACTION_BUTTON_PAGES.join(', ')}`);
        out.push({
          type: 'open_page',
          page,
          filters: valueMap(a.filters, errors, `${at}.filters`),
        });
        break;
      }
      case 'open_link': {
        const url = str(a.url, 500);
        if (!/^https:\/\/[^\s]+$/i.test(url)) errors.push(`${at}: open_link needs an https:// url`);
        out.push({ type: 'open_link', url });
        break;
      }
      case 'give_task': {
        const title = str(a.title, 200);
        if (!title) errors.push(`${at}: give_task needs a title`);
        const hours = typeof a.dueInHours === 'number' && a.dueInHours > 0 ? Math.min(a.dueInHours, 24 * 90) : 24;
        out.push({
          type: 'give_task',
          title,
          description: str(a.description, 2000) || null,
          assigneeId: idOrNull(a.assigneeId),
          dueInHours: hours,
          priority: (PRIORITIES as readonly string[]).includes(a.priority as string)
            ? (a.priority as (typeof PRIORITIES)[number])
            : 'medium',
        });
        break;
      }
      case 'notify': {
        const text = str(a.text, 1000);
        if (!text) errors.push(`${at}: notify needs text`);
        const userIds = ids(a.userIds);
        const groupId = idOrNull(a.whatsappGroupId);
        if (!userIds.length && !groupId)
          errors.push(`${at}: notify needs userIds or whatsappGroupId`);
        const channels = (Array.isArray(a.channels) ? a.channels : ['inapp']).filter(
          (c): c is 'inapp' | 'whatsapp' => c === 'inapp' || c === 'whatsapp',
        );
        out.push({
          type: 'notify',
          text,
          userIds,
          channels: channels.length ? channels : ['inapp'],
          whatsappGroupId: groupId,
        });
        break;
      }
      default:
        errors.push(
          `${at}: unknown type "${String(a.type)}" (use open_form, start_chain, quick_entry, open_page, open_link, give_task, notify)`,
        );
    }
  });
  return out;
}

/**
 * A full button from the owner's input, on top of the saved one for a change.
 * Errors list every problem at once, so the AI can fix them in one go.
 */
export function cleanButton(
  input: ActionButtonInput,
  current?: CleanButton | null,
): { button: CleanButton; errors: string[] } {
  const errors: string[] = [];
  const has = (k: keyof ActionButtonInput) => input[k] !== undefined;
  const label = has('label') ? str(input.label, 40) : (current?.label ?? '');
  if (!label) errors.push('label is required (up to 40 letters)');
  let icon = has('icon') ? str(input.icon, 32) || null : (current?.icon ?? null);
  if (icon && !(ACTION_BUTTON_ICONS as readonly string[]).includes(icon)) {
    errors.push(`Unknown icon "${icon}" (use ${ACTION_BUTTON_ICONS.join(', ')})`);
    icon = null;
  }
  let color = has('color') ? str(input.color, 16) || null : (current?.color ?? null);
  if (color && !(ACTION_BUTTON_COLORS as readonly string[]).includes(color)) {
    errors.push(`Unknown color "${color}" (use ${ACTION_BUTTON_COLORS.join(', ')})`);
    color = null;
  }
  const sortOrder = has('sortOrder')
    ? Number.isFinite(Number(input.sortOrder))
      ? Math.round(Number(input.sortOrder))
      : 0
    : (current?.sortOrder ?? 0);
  const places = has('places') ? cleanPlaces(input.places, errors) : (current?.places ?? []);
  if (!has('places') && !current) errors.push('places is required, e.g. [{"place":"tasks"}]');
  const audience = has('audience') ? cleanAudience(input.audience) : (current?.audience ?? null);
  const actions = has('actions') ? cleanActions(input.actions, errors) : (current?.actions ?? []);
  if (!has('actions') && !current) errors.push('actions is required');
  const confirmText = has('confirmText')
    ? str(input.confirmText, 200) || null
    : (current?.confirmText ?? null);
  const chainId = has('chainId') ? idOrNull(input.chainId) : (current?.chainId ?? null);
  const active = has('active') ? input.active !== false : (current?.active ?? true);
  return {
    button: { label, icon, color, sortOrder, places, audience, actions, confirmText, chainId, active },
    errors,
  };
}

/** Is this person in the button's audience? teamIds come from the caller's teams. */
export function buttonAudienceCovers(
  audience: ActionButtonAudience | null | undefined,
  person: { userId: string; role: string | null; teamIds: string[] },
): boolean {
  if (!audience) return true;
  switch (audience.mode) {
    case 'roles': {
      const role = person.role === 'super_admin' ? 'owner' : person.role;
      return !!role && (audience.roles as string[]).includes(role);
    }
    case 'users':
      return audience.userIds.includes(person.userId);
    case 'teams':
      return audience.teamIds.some((t) => person.teamIds.includes(t));
    default:
      return true;
  }
}

/** Does the button sit on this screen (and this chain / step, when it says one)? */
export function buttonOnPlace(
  places: ActionButtonPlace[],
  place: ActionButtonPlaceId,
  ctx: { chainId?: string | null; stepKey?: string | null },
): boolean {
  return places.some(
    (p) =>
      p.place === place &&
      (!p.chainId || p.chainId === ctx.chainId) &&
      (!p.stepKey || p.stepKey === ctx.stepKey),
  );
}

/** Values a press can fill into {{tokens}}. Keys are dotted: record.marka, lead.name. */
export type TokenValues = Record<string, string>;

const TOKEN_RE = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

/** Fill {{tokens}}; an unknown token becomes empty. A value that is only one token keeps that value. */
export function fillTokens(value: string, tokens: TokenValues): string {
  return value.replace(TOKEN_RE, (_, key: string) => tokens[key] ?? '');
}

export function fillValueMap(map: ActionValueMap | undefined, tokens: TokenValues): ActionValueMap {
  const out: ActionValueMap = {};
  for (const [k, v] of Object.entries(map ?? {})) {
    if (typeof v !== 'string') {
      out[k] = v;
      continue;
    }
    const filled = fillTokens(v, tokens);
    if (filled !== '') out[k] = filled;
  }
  return out;
}

/** Context a token can point at: the open record, task, step, lead, chat or entry. */
const CONTEXT_TOKEN_RE = /^(record|task|step|lead|chat|entry)\./;

/**
 * Keys whose value comes from where the button was pressed (a record, task, lead…):
 * the worker's form locks them. Plain defaults and today / me stay editable.
 */
export function contextLockedKeys(map: ActionValueMap | undefined, filled: ActionValueMap): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(map ?? {})) {
    if (typeof v !== 'string' || !(k in filled)) continue;
    for (const m of v.matchAll(TOKEN_RE)) {
      if (CONTEXT_TOKEN_RE.test(m[1])) {
        out.push(k);
        break;
      }
    }
  }
  return out;
}

/** Tokens a value map uses that this press cannot fill (to warn the owner in preview). */
export function unknownTokens(map: ActionValueMap | undefined, tokens: TokenValues): string[] {
  const out = new Set<string>();
  for (const v of Object.values(map ?? {})) {
    if (typeof v !== 'string') continue;
    for (const m of v.matchAll(TOKEN_RE)) if (tokens[m[1]] === undefined) out.add(m[1]);
  }
  return [...out];
}

/** The tokens every press has: today, now, me. */
export function baseTokens(me: { id: string; name: string }, now: Date, timeZone: string): TokenValues {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return {
    today: `${get('year')}-${get('month')}-${get('day')}`,
    now: `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`,
    time: `${hour}:${get('minute')}`,
    me: me.id,
    'me.name': me.name,
  };
}

/** Tokens from a payload (record.<key> / lead.<key>), plain values only. */
export function payloadTokens(prefix: string, payload: Record<string, unknown> | null | undefined): TokenValues {
  const out: TokenValues = {};
  for (const [k, v] of Object.entries(payload ?? {})) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
      out[`${prefix}.${k}`] = String(v);
  }
  return out;
}

/** The action types a button runs on the server when pressed. */
export function serverActions(actions: ActionButtonAction[]): ActionButtonAction[] {
  return actions.filter((a) => SERVER_ACTIONS.has(a.type));
}
