/**
 * One generic "a record changed" event for live dashboards and widgets (docs/dashboards/bridge-sdk.md).
 *
 * Producers emit RECORD_CHANGED_EVENT on the app's EventEmitter2 with a RecordChange; the realtime
 * gateway sends it as socket.io `record:changed` to: the person who changed it, the people the
 * record is assigned to, and the org staff room (owner / admin / manager). Agents therefore only
 * hear about their own records. With `audience.org` the whole org hears it (dashboard settings).
 *
 * The payload says WHAT changed (entity, id, action, a few small hints), never the record itself:
 * clients re-read it with their own permissions. Pure file: no Nest imports.
 */

/** Raw changes from code (interceptor, executor) — RecordChangeService coalesces them. */
export const RECORD_CHANGE_EVENT = 'record.change';
/** Coalesced changes ready to send (the gateway listens). */
export const RECORD_CHANGED_EVENT = 'record.changed';
/** Postgres NOTIFY channel the triggers of migration 0393 write to. */
export const RECORD_NOTIFY_CHANNEL = 'vq_record_changed';
export const RECORD_CHANGED_SOCKET_EVENT = 'record:changed';

export const RECORD_ENTITIES = [
  'lead',
  'note',
  'task',
  'followup',
  'conversation',
  'message',
  'customer',
  'product',
  'ops_entry',
  'ops_form',
  'notification',
  'escalation',
  'enquiry',
  'proforma',
  'broadcast',
  'dashboard_data',
] as const;
export type RecordEntity = (typeof RECORD_ENTITIES)[number];
export type RecordAction = 'created' | 'updated' | 'deleted';
export type RecordHint = string | number | boolean | null;

export interface RecordChange {
  organizationId: string;
  entity: RecordEntity;
  id: string | null;
  action: RecordAction;
  by: string | null;
  at?: string;
  data?: Record<string, RecordHint>;
  audience: { userIds: string[]; staff: boolean; org?: boolean };
}

/** What a client receives (socket `record:changed`). */
export interface RecordChangeWire {
  entity: RecordEntity;
  id: string | null;
  action: RecordAction;
  at: string;
  by: string | null;
  data?: Record<string, RecordHint>;
}

export function toWire(c: RecordChange): RecordChangeWire {
  return {
    entity: c.entity,
    id: c.id,
    action: c.action,
    at: c.at ?? new Date().toISOString(),
    by: c.by,
    ...(c.data && Object.keys(c.data).length ? { data: c.data } : {}),
  };
}

/** Small hints worth sending (ids and short states). Never names, phones or message text. */
const HINT_KEYS = [
  'formId',
  'leadId',
  'taskId',
  'conversationId',
  'stageId',
  'status',
  'priority',
  'collection',
] as const;

const ASSIGNEE_KEYS = [
  'assignedUserId',
  'assignedToId',
  'assigneeId',
  'assignedTo',
  'ownerId',
  'agentId',
] as const;

const ID_KEYS: Record<RecordEntity, string[]> = {
  lead: ['leadId'],
  note: ['noteId'],
  task: ['taskId'],
  followup: ['followupId', 'followUpId'],
  conversation: ['conversationId'],
  message: ['messageId'],
  customer: ['customerId'],
  product: ['productId'],
  ops_entry: ['submissionId', 'entryId'],
  ops_form: ['formId'],
  notification: ['notificationId'],
  escalation: ['escalationId', 'conversationId'],
  enquiry: ['enquiryId'],
  proforma: ['proformaId'],
  broadcast: ['broadcastId'],
  dashboard_data: ['docId'],
};

const UUIDISH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Bag = Record<string, unknown>;
const isBag = (v: unknown): v is Bag => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);

/** Entity of an MCP tool from its name (null = not a record a dashboard follows). */
export function entityForTool(name: string): RecordEntity | null {
  const n = name.toLowerCase();
  if (n === 'add_lead_note') return 'note';
  if (n.includes('ops_form_submission') || n === 'submit_ops_form' || n === 'submit_task_form' || n === 'fix_ops_form_data')
    return 'ops_entry';
  if (n.includes('ops_form')) return 'ops_form';
  if (n.includes('followup') || n.includes('follow_up')) return 'followup';
  if (n.includes('proforma')) return 'proforma';
  if (n.includes('escalation')) return 'escalation';
  if (n.includes('enquir')) return 'enquiry';
  if (n.includes('notification')) return 'notification';
  if (n.includes('customer') && !n.includes('customer_type')) return 'customer';
  if (/(^|_)products?($|_)/.test(n) && !n.includes('search')) return 'product';
  if (n.includes('conversation')) return 'conversation';
  if (n.includes('broadcast')) return 'broadcast';
  if (/(^|_)tasks?($|_)/.test(n)) return 'task';
  if (/(^|_)leads?($|_)/.test(n) && !n.includes('filter_preset') && !n.includes('lead_stage')) return 'lead';
  return null;
}

export function actionForTool(name: string): RecordAction {
  if (/^(create|add|log|submit|import|raise)_/.test(name)) return 'created';
  if (/^(delete|remove)_/.test(name)) return 'deleted';
  return 'updated';
}

function pickId(entity: RecordEntity, args: Bag, result: unknown): string | null {
  const keys = ID_KEYS[entity];
  if (isBag(result)) {
    for (const k of keys) if (str(result[k])) return str(result[k]);
    if (str(result.id)) return str(result.id);
    for (const nested of [result[entity], result.record, result.submission, result.item]) {
      if (isBag(nested) && str(nested.id)) return str(nested.id);
    }
  }
  for (const k of keys) if (str(args[k])) return str(args[k]);
  return null;
}

function collectHints(...bags: unknown[]): Record<string, RecordHint> {
  const out: Record<string, RecordHint> = {};
  for (const b of bags) {
    if (!isBag(b)) continue;
    for (const k of HINT_KEYS) {
      const v = b[k];
      if (out[k] !== undefined) continue;
      if (typeof v === 'string' && v.length <= 80) out[k] = v;
      else if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    }
  }
  return out;
}

/** People a record is assigned to, read from a tool / API result and its args. */
export function assigneesOf(...bags: unknown[]): string[] {
  const ids = new Set<string>();
  const visit = (b: unknown, depth: number) => {
    if (!isBag(b) || depth > 1) return;
    for (const k of ASSIGNEE_KEYS) {
      const v = str(b[k]);
      if (v && UUIDISH.test(v)) ids.add(v);
    }
    for (const v of Object.values(b)) if (isBag(v)) visit(v, depth + 1);
  };
  bags.forEach((b) => visit(b, 0));
  return [...ids];
}

/** The change a successful MCP write makes, or null for reads and tools no dashboard follows. */
export function recordChangeFromTool(input: {
  organizationId: string;
  userId: string | null;
  name: string;
  readOnly: boolean;
  args: Bag;
  result: unknown;
}): RecordChange | null {
  if (input.readOnly) return null;
  const entity = entityForTool(input.name);
  if (!entity) return null;
  const action = actionForTool(input.name);
  const id = pickId(entity, input.args, input.result);
  const data = collectHints(input.args, input.result);
  if (entity === 'note' && !data.leadId && str(input.args.leadId)) data.leadId = str(input.args.leadId);
  const userIds = new Set(assigneesOf(input.result, input.args));
  if (input.userId) userIds.add(input.userId);
  return {
    organizationId: input.organizationId,
    entity,
    id,
    action,
    by: input.userId,
    data,
    audience: { userIds: [...userIds], staff: true },
  };
}

/** A route the app writes through: path (no /api, no query) → entity. Order matters. */
type RouteRule = {
  re: RegExp;
  entity: RecordEntity;
  /** Which capture group is the record id (0 = none). */
  idGroup?: number;
  /** Capture group → hint key. */
  hints?: Record<string, number>;
  action?: RecordAction;
  org?: boolean;
};

const ID = '([0-9a-fA-F-]{36})';
const ROUTES: RouteRule[] = [
  { re: new RegExp(`^leads/${ID}/notes(?:/|$)`), entity: 'note', hints: { leadId: 1 }, action: 'created' },
  { re: new RegExp(`^leads/${ID}/enquiries(?:/${ID})?`), entity: 'enquiry', idGroup: 2, hints: { leadId: 1 } },
  { re: new RegExp(`^leads/${ID}(?:/|$)`), entity: 'lead', idGroup: 1 },
  { re: /^leads\/(?:bulk-reassign|import-jobs\/[^/]+\/commit|import)$/, entity: 'lead', action: 'updated' },
  { re: /^leads$/, entity: 'lead' },
  { re: new RegExp(`^operations/forms/${ID}/submissions/${ID}(?:/(restore))?`), entity: 'ops_entry', idGroup: 2, hints: { formId: 1 } },
  { re: new RegExp(`^operations/forms/${ID}/submit$`), entity: 'ops_entry', hints: { formId: 1 }, action: 'created' },
  { re: new RegExp(`^operations/forms/${ID}(?:/(?:publish|archive|restore))?$`), entity: 'ops_form', idGroup: 1 },
  { re: new RegExp(`^tasks/${ID}(?:/|$)`), entity: 'task', idGroup: 1 },
  { re: /^tasks$/, entity: 'task' },
  { re: new RegExp(`^v1/followups/${ID}(?:/|$)`), entity: 'followup', idGroup: 1 },
  { re: /^v1\/followups$/, entity: 'followup' },
  { re: new RegExp(`^customers/${ID}(?:/|$)`), entity: 'customer', idGroup: 1 },
  { re: /^customers$/, entity: 'customer' },
  { re: new RegExp(`^products/${ID}(?:/|$)`), entity: 'product', idGroup: 1 },
  { re: /^products$/, entity: 'product' },
  { re: new RegExp(`^proformas/${ID}(?:/|$)`), entity: 'proforma', idGroup: 1 },
  { re: /^proformas$/, entity: 'proforma' },
  { re: new RegExp(`^inbox/conversations/${ID}(?:/|$)`), entity: 'conversation', idGroup: 1, hints: { conversationId: 1 } },
  { re: new RegExp(`^enquiries/${ID}(?:/|$)`), entity: 'enquiry', idGroup: 1 },
  { re: new RegExp(`^admin/escalations/${ID}(?:/|$)`), entity: 'escalation', idGroup: 1, hints: { conversationId: 1 } },
  { re: new RegExp(`^notifications/${ID}(?:/|$)`), entity: 'notification', idGroup: 1 },
  { re: new RegExp(`^custom-dashboards/${ID}/data/([^/]+)/([^/]+)$`), entity: 'dashboard_data', idGroup: 3, hints: { dashboardId: 1, collection: 2 }, org: true },
];

/** The change a successful app write (HTTP) makes, or null when no live view follows that route. */
export function recordChangeFromHttp(input: {
  organizationId: string;
  userId: string | null;
  method: string;
  path: string;
  body: unknown;
  response: unknown;
}): RecordChange | null {
  const method = input.method.toUpperCase();
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return null;
  const path = input.path.split('?')[0].replace(/^\/+/, '').replace(/^api\//, '').replace(/\/+$/, '');
  for (const rule of ROUTES) {
    const m = rule.re.exec(path);
    if (!m) continue;
    let id = rule.idGroup ? (m[rule.idGroup] ?? null) : null;
    const data: Record<string, RecordHint> = collectHints(input.body, input.response);
    for (const [k, g] of Object.entries(rule.hints ?? {})) if (m[g]) data[k] = m[g];
    let action: RecordAction =
      rule.action ?? (method === 'DELETE' ? 'deleted' : !id && method === 'POST' ? 'created' : 'updated');
    if (rule.entity === 'ops_entry' && m[3] === 'restore') action = 'updated';
    if (!id && isBag(input.response) && str(input.response.id)) id = str(input.response.id);
    const userIds = new Set(assigneesOf(input.response, input.body));
    if (input.userId) userIds.add(input.userId);
    return {
      organizationId: input.organizationId,
      entity: rule.entity,
      id,
      action,
      by: input.userId,
      data,
      audience: { userIds: [...userIds], staff: true, ...(rule.org ? { org: true } : {}) },
    };
  }
  return null;
}

const NOTIFY_ENTITY: Record<string, RecordEntity> = {
  lead: 'lead',
  note: 'note',
  conversation: 'conversation',
  message: 'message',
  task: 'task',
  followup: 'followup',
  ops_entry: 'ops_entry',
  customer: 'customer',
  proforma: 'proforma',
  broadcast: 'broadcast',
};

/** A trigger's NOTIFY payload (migration 0393) → change. Null when it is not one of ours. */
export function recordChangeFromNotify(raw: string): RecordChange | null {
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  const entity = NOTIFY_ENTITY[String(p.e)];
  const org = str(p.org);
  if (!entity || !org) return null;
  const op = String(p.op);
  const action: RecordAction = op === 'i' ? 'created' : op === 'd' || op === 'x' ? 'deleted' : 'updated';
  const data: Record<string, RecordHint> = {};
  if (str(p.l)) data.leadId = str(p.l);
  if (str(p.c)) data.conversationId = str(p.c);
  if (str(p.f)) data.formId = str(p.f);
  if (str(p.s)) data.status = String(p.s).slice(0, 40);
  const a = str(p.a);
  return {
    organizationId: org,
    entity,
    id: str(p.id),
    action,
    by: null,
    data,
    audience: { userIds: a ? [a] : [], staff: true },
  };
}

const ACTION_RANK: Record<RecordAction, number> = { updated: 0, created: 1, deleted: 2 };

/**
 * One change per record: created + updated → created, anything + deleted → deleted; who did it,
 * hints and audiences are merged. Order of first appearance is kept.
 */
export function coalesceChanges(changes: RecordChange[]): RecordChange[] {
  const out = new Map<string, RecordChange>();
  for (const c of changes) {
    const key = `${c.organizationId}|${c.entity}|${c.id ?? `*${out.size}`}`;
    const prev = out.get(key);
    if (!prev) {
      out.set(key, { ...c, data: { ...(c.data ?? {}) }, audience: { ...c.audience, userIds: [...c.audience.userIds] } });
      continue;
    }
    if (ACTION_RANK[c.action] > ACTION_RANK[prev.action]) prev.action = c.action;
    prev.by = prev.by ?? c.by;
    prev.data = { ...(c.data ?? {}), ...prev.data };
    prev.audience = {
      userIds: [...new Set([...prev.audience.userIds, ...c.audience.userIds])],
      staff: prev.audience.staff || c.audience.staff,
      ...(prev.audience.org || c.audience.org ? { org: true } : {}),
    };
    if (c.at && (!prev.at || c.at > prev.at)) prev.at = c.at;
  }
  return [...out.values()];
}

/** More changes than this for one entity in one window → one "many changed" event (id null). */
export const RECORD_BURST_MAX = 40;

/** Folds a burst (an import, a bulk reassign) into one event per org + entity: clients reload. */
export function splitBursts(changes: RecordChange[]): RecordChange[] {
  const groups = new Map<string, RecordChange[]>();
  for (const c of changes) {
    const k = `${c.organizationId}|${c.entity}`;
    const g = groups.get(k);
    if (g) g.push(c);
    else groups.set(k, [c]);
  }
  const out: RecordChange[] = [];
  for (const g of groups.values()) {
    if (g.length <= RECORD_BURST_MAX) {
      out.push(...g);
      continue;
    }
    const first = g[0];
    out.push({
      organizationId: first.organizationId,
      entity: first.entity,
      id: null,
      action: 'updated',
      by: g.every((c) => c.by === first.by) ? first.by : null,
      data: { count: g.length },
      audience: {
        userIds: [...new Set(g.flatMap((c) => c.audience.userIds))].slice(0, 500),
        staff: g.some((c) => c.audience.staff),
        ...(g.some((c) => c.audience.org) ? { org: true } : {}),
      },
    });
  }
  return out;
}
