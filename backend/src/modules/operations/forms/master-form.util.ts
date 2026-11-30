import type {
  OpsFieldDefinition,
  OpsFormMaster,
  OpsMasterNewName,
} from '../../../core/database/schema/operations.js';

/** Question types that can name a master item. */
export const MASTER_NAME_TYPES = new Set(['text']);

/** Key of the "Also called" question a master gets when none is chosen. */
export const DEFAULT_ALIAS_KEY = 'also_called';
const MAX_NEW_NAMES = 200;

/** The form's master setup, or null when the form is not a master. */
export function readMasterSetting(settings: unknown): OpsFormMaster | null {
  const raw = (settings as { master?: unknown } | null | undefined)?.master;
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { nameKey?: unknown; aliasKey?: unknown; newNames?: unknown };
  const nameKey = String(r.nameKey ?? '').trim();
  if (!nameKey) return null;
  const out: OpsFormMaster = { nameKey };
  const aliasKey = String(r.aliasKey ?? '').trim();
  if (aliasKey) out.aliasKey = aliasKey;
  if (Array.isArray(r.newNames)) {
    out.newNames = (r.newNames as OpsMasterNewName[])
      .filter((n) => n && typeof n.name === 'string' && n.name.trim())
      .slice(0, MAX_NEW_NAMES);
  }
  return out;
}

/**
 * A new master setup keeps what only the server writes (the new-names list) and the
 * chosen "Also called" question from the setup it replaces.
 */
export function mergeMasterSetting(
  prev: OpsFormMaster | null,
  next: OpsFormMaster | null,
): OpsFormMaster | null {
  if (!next) return null;
  const out: OpsFormMaster = { ...next };
  if (!out.aliasKey && prev?.aliasKey) out.aliasKey = prev.aliasKey;
  if (!out.newNames && prev?.newNames) out.newNames = prev.newNames;
  return out;
}

/** Add one unmatched name (or bump its count); newest first, capped. */
export function addNewName(
  list: OpsMasterNewName[] | undefined,
  name: string,
  now: Date,
  source?: string,
): OpsMasterNewName[] {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (!clean) return list ?? [];
  const key = clean.toLowerCase();
  const rest = (list ?? []).filter((n) => n.name.toLowerCase() !== key);
  const prev = (list ?? []).find((n) => n.name.toLowerCase() === key);
  const entry: OpsMasterNewName = {
    name: prev?.name ?? clean,
    count: (prev?.count ?? 0) + 1,
    lastSeenAt: now.toISOString(),
    ...(source ?? prev?.source ? { source: source ?? prev?.source } : {}),
  };
  return [entry, ...rest].slice(0, MAX_NEW_NAMES);
}

/** Drop a name from the list (compared by normalised text). */
export function removeNewName(
  list: OpsMasterNewName[] | undefined,
  matches: (name: string) => boolean,
): OpsMasterNewName[] {
  return (list ?? []).filter((n) => !matches(n.name));
}

/** Text questions at the top of the form that could name the items. */
export function masterNameCandidates(fields: OpsFieldDefinition[] | undefined) {
  return (fields ?? []).filter((f) => f.key && MASTER_NAME_TYPES.has(f.type));
}

/**
 * Checks a master setup against the form's questions and marks the name question
 * unique (one item per name, case and spaces ignored). Returns the fields to save,
 * or an English error for the owner.
 */
export function applyMasterRules(
  fields: OpsFieldDefinition[],
  master: OpsFormMaster | null,
): { fields: OpsFieldDefinition[]; error?: string } {
  if (!master) return { fields };
  const name = fields.find((f) => f.key === master.nameKey);
  if (!name) {
    return {
      fields,
      error: `A master needs its name question "${master.nameKey}" at the top level of the form`,
    };
  }
  if (!MASTER_NAME_TYPES.has(name.type)) {
    return {
      fields,
      error: `The name question "${name.label || name.key}" must be a short text question`,
    };
  }
  const aliasKey = master.aliasKey || DEFAULT_ALIAS_KEY;
  const alias = fields.find((f) => f.key === aliasKey);
  if (master.aliasKey && !alias) {
    return { fields, error: `The "Also called" question "${aliasKey}" is not in the form` };
  }
  if (master.aliasKey && alias && !['text', 'textarea'].includes(alias.type)) {
    return { fields, error: `The "Also called" question "${alias.label || alias.key}" must be a text question` };
  }
  let out = fields;
  if (!(name.unique && name.required)) {
    out = out.map((f) =>
      f.key === master.nameKey ? { ...f, unique: true, required: true } : f,
    );
  }
  // Every master gets an "Also called" question for the other spellings of an item.
  if (!alias) {
    out = [
      ...out,
      { key: DEFAULT_ALIAS_KEY, label: 'Also called (one spelling per line)', type: 'textarea' },
    ];
  }
  return { fields: out };
}
