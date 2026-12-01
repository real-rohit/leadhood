/**
 * AI Employees v2 WS3: the pure rules of the domain-events outbox (plan §4 "Events" and
 * "Dispatcher"). No Nest, no database: the emit helper, the dispatcher and the 7-day replay all use
 * these, so the specs pin the same behaviour the workers run.
 */
import type { ActorChannel } from '../../../shared/utils/actor-context.js';
import {
  CUSTOMER_WRITTEN_EVENT_TYPES,
  DISPATCH_LIMITS,
  DOMAIN_EVENT_NEVER,
  DOMAIN_EVENT_TYPES_P2,
  isDomainEventType,
  type DomainEntity,
  type DomainEvent,
  type DomainEventCause,
  type DomainEventType,
} from '../contracts.js';

/** What an owner sees in "Wakes up when…" and what a filter may name. */
export interface EventTypeInfo {
  type: DomainEventType;
  entity: DomainEntity;
  /** P2 types are emitted today; P4 types are listed but not emitted yet. */
  emitted: boolean;
  description: string;
  /** Keys a subscription filter may use (payload keys plus leadId / entityId). */
  filterKeys: string[];
}

const INFO: Record<DomainEventType, Omit<EventTypeInfo, 'type' | 'emitted'>> = {
  'lead.created': {
    entity: 'lead',
    description:
      'A new lead was created (chat, IndiaMART, Meta ads, import or by hand).',
    filterKeys: ['source', 'channel', 'leadId'],
  },
  'task.overdue': {
    entity: 'task',
    description: 'An open task passed its due time.',
    filterKeys: ['taskType', 'priority', 'assignedToId', 'leadId'],
  },
  'lead.stage_changed': {
    entity: 'lead',
    description:
      'A lead moved to another pipeline stage (by a person, a rule, the AI or a scanner).',
    filterKeys: ['toStageId', 'fromStageId', 'toStageKind', 'source', 'leadId'],
  },
  'proforma.accepted': {
    entity: 'proforma',
    description:
      'A buyer accepted a proforma invoice (buyer link, PO upload or marked by an agent).',
    filterKeys: ['via', 'leadId'],
  },
  'whatsapp.number_disconnected': {
    entity: 'whatsapp_instance',
    description:
      'A WhatsApp number was logged out or disconnected and needs a new QR scan.',
    filterKeys: ['provider', 'loggedOut', 'entityId'],
  },
  'capture.rows_saved': {
    entity: 'capture_dataset',
    description:
      'Rows were saved to a capture data set (page capture, detail pages or import). Scraped text: the run starts tainted.',
    filterKeys: ['datasetKey', 'site', 'kind'],
  },
  'customer.replied': {
    entity: 'lead',
    description: 'A customer replied in a chat (not emitted yet: phase P4).',
    filterKeys: ['channel', 'leadId'],
  },
  'call.missed': {
    entity: 'call',
    description: 'A call was missed (not emitted yet: phase P4).',
    filterKeys: ['leadId'],
  },
  'call.ended': {
    entity: 'call',
    description: 'A call ended (not emitted yet: phase P4).',
    filterKeys: ['leadId'],
  },
  'proforma.rejected': {
    entity: 'proforma',
    description:
      'A buyer rejected a proforma invoice (not emitted yet: phase P4).',
    filterKeys: ['leadId'],
  },
  'proforma.paid': {
    entity: 'proforma',
    description: 'A proforma invoice was paid (not emitted yet: phase P4).',
    filterKeys: ['leadId'],
  },
  'followup.done': {
    entity: 'followup',
    description: 'A follow-up was done (not emitted yet: phase P4).',
    filterKeys: ['leadId'],
  },
};

export function eventTypeInfo(): EventTypeInfo[] {
  return (Object.keys(INFO) as DomainEventType[]).map((type) => ({
    type,
    emitted: (DOMAIN_EVENT_TYPES_P2 as readonly string[]).includes(type),
    ...INFO[type],
  }));
}

export const isEmittedType = (type: string): type is DomainEventType =>
  (DOMAIN_EVENT_TYPES_P2 as readonly string[]).includes(type);

export const isCustomerWritten = (type: string) =>
  (CUSTOMER_WRITTEN_EVENT_TYPES as readonly string[]).includes(type);

// ───────────────────────────── Emit ─────────────────────────────

const MAX_TEXT = 120;
const MAX_KEYS = 20;

/** Ids and small scalars only (contract): long strings, objects and text-looking values are dropped. */
export function sanitizePayload(
  payload: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload ?? {}).slice(0, MAX_KEYS)) {
    if (v === null || typeof v === 'number' || typeof v === 'boolean')
      out[k] = v;
    else if (typeof v === 'string' && v.length <= MAX_TEXT) out[k] = v;
    else if (Array.isArray(v)) {
      const items = v
        .filter(
          (x) =>
            typeof x === 'number' ||
            (typeof x === 'string' && x.length <= MAX_TEXT),
        )
        .slice(0, 50);
      if (items.length) out[k] = items;
    }
  }
  return out;
}

/** Why `emit()` writes nothing (null = write). */
export function emitSkipReason(
  event: Pick<DomainEvent, 'organizationId' | 'type'> | null | undefined,
): string | null {
  if (!event?.organizationId) return 'no_org';
  if ((DOMAIN_EVENT_NEVER as readonly string[]).includes(event.type))
    return 'never';
  if (!isDomainEventType(event.type)) return 'not_whitelisted';
  return null;
}

export interface EventRowValues {
  organizationId: string;
  type: DomainEventType;
  entity: DomainEntity;
  entityId: string | null;
  leadId: string | null;
  payload: Record<string, unknown>;
  causedByKind: string | null;
  causedByUserId: string | null;
  causedByEmployeeId: string | null;
  causedByRunId: string | null;
  depth: number;
  dedupeKey: string | null;
}

/**
 * The outbox row for one moment. The cause comes from the event, else from the request's actor
 * channel (set during an employee's step): an employee-caused moment is one hop deeper than the
 * step that caused it; a person or a schedule is depth 0.
 */
export function buildEventRow(
  event: DomainEvent,
  channel: ActorChannel | null,
): EventRowValues {
  const fromChannel: DomainEventCause | null = channel?.employeeId
    ? {
        kind: 'ai_employee',
        employeeId: channel.employeeId,
        runId: channel.runId ?? null,
      }
    : null;
  const cause: DomainEventCause | null = event.causedBy ?? fromChannel;
  const employeeId = cause?.employeeId ?? null;
  const depth =
    typeof event.depth === 'number' && Number.isFinite(event.depth)
      ? Math.max(0, Math.floor(event.depth))
      : employeeId
        ? Math.max(0, channel?.depth ?? 0) + 1
        : 0;
  return {
    organizationId: event.organizationId,
    type: event.type,
    entity: event.entity,
    entityId: event.entityId ?? null,
    leadId: event.leadId ?? null,
    payload: sanitizePayload(event.payload),
    causedByKind: cause?.kind ?? (channel?.via ? channel.via : null),
    causedByUserId: cause?.userId ?? null,
    causedByEmployeeId: employeeId,
    causedByRunId: cause?.runId ?? null,
    depth,
    dedupeKey: event.dedupeKey ? String(event.dedupeKey).slice(0, 200) : null,
  };
}

// ───────────────────────────── Subscriptions ─────────────────────────────

export type FilterValue = string | number | boolean | null;
export type SubscriptionFilter = Record<string, FilterValue | FilterValue[]>;

/** An event as the dispatcher and the replay see it. */
export interface DispatchEvent {
  id: string;
  type: string;
  entity: string;
  entityId: string | null;
  leadId: string | null;
  payload: Record<string, unknown>;
  causedByEmployeeId: string | null;
  depth: number;
  createdAt: Date;
}

export interface DispatchSubscription {
  id: string;
  employeeId: string;
  eventType: string;
  filter: Record<string, unknown>;
  debounceSec: number;
  maxWaitSec: number;
  dailyCap: number;
}

const isScalar = (v: unknown): v is FilterValue =>
  v === null || ['string', 'number', 'boolean'].includes(typeof v);

/** Checks a filter an owner or MCP sent; throws a readable English message. */
export function normalizeFilter(
  type: DomainEventType,
  raw: unknown,
): SubscriptionFilter {
  if (raw == null || raw === '') return {};
  if (typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('filter must be an object, e.g. {"toStageKind": "won"}');
  const allowed = new Set(INFO[type].filterKeys);
  const out: SubscriptionFilter = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowed.has(k))
      throw new Error(
        `filter key "${k}" is not known for ${type}; use ${[...allowed].join(', ')}`,
      );
    if (Array.isArray(v)) {
      if (!v.length || v.length > 50 || !v.every(isScalar))
        throw new Error(`filter "${k}" must list 1 to 50 plain values`);
      out[k] = v;
    } else if (isScalar(v)) out[k] = v;
    else
      throw new Error(
        `filter "${k}" must be a plain value or a list of values`,
      );
  }
  return out;
}

function fieldOf(event: DispatchEvent, key: string): unknown {
  if (key === 'leadId') return event.leadId;
  if (key === 'entityId') return event.entityId;
  return event.payload?.[key];
}

/** Every filter key must match: a plain value is equality, a list is "one of". Empty filter = all. */
export function matchesFilter(
  filter: Record<string, unknown> | null | undefined,
  event: DispatchEvent,
): boolean {
  for (const [k, want] of Object.entries(filter ?? {})) {
    const got = fieldOf(event, k);
    const list = Array.isArray(want) ? want : [want];
    if (
      !list.some(
        (w) =>
          w === got ||
          (w != null &&
            isScalar(got) &&
            got != null &&
            String(w) === String(got)),
      )
    )
      return false;
  }
  return true;
}

/** Debounce key: events about the same lead (else the same entity) merge into one trigger. */
export const entityKeyOf = (
  e: Pick<DispatchEvent, 'leadId' | 'entity' | 'entityId' | 'id'>,
) => (e.leadId ? `lead:${e.leadId}` : `${e.entity}:${e.entityId ?? e.id}`);

/** Trailing debounce: `min(now + debounce, first_at + max_wait)`. */
export function nextFireAt(
  now: Date,
  firstAt: Date,
  debounceSec: number,
  maxWaitSec: number,
): Date {
  return new Date(
    Math.min(
      now.getTime() + debounceSec * 1000,
      firstAt.getTime() + maxWaitSec * 1000,
    ),
  );
}

export type DeliveryOutcome = 'self' | 'depth' | 'no_match' | 'deliver';

/**
 * Loop guard per (event, subscription): an employee never wakes on an event it caused; an event at
 * DISPATCH_LIMITS.dropDepth or deeper is dropped (and journaled by the dispatcher).
 */
export function deliveryOutcome(
  event: DispatchEvent,
  sub: DispatchSubscription,
): DeliveryOutcome {
  if (sub.eventType !== event.type) return 'no_match';
  if (!matchesFilter(sub.filter, event)) return 'no_match';
  if (event.causedByEmployeeId && event.causedByEmployeeId === sub.employeeId)
    return 'self';
  if (event.depth >= DISPATCH_LIMITS.dropDepth) return 'depth';
  return 'deliver';
}

/** A subscription needs this many triggers in the last hour before the storm guard looks at it. */
export const STORM_FLOOR_PER_HOUR = 10;

/** Auto-pause: firing above 3× its 7-day hourly average (and at least STORM_FLOOR_PER_HOUR). */
export function isStorm(
  lastHourTriggers: number,
  priorTriggers7d: number,
): boolean {
  const avgPerHour = priorTriggers7d / (7 * 24 - 1);
  return (
    lastHourTriggers >=
    Math.max(
      STORM_FLOOR_PER_HOUR,
      Math.ceil(DISPATCH_LIMITS.stormFactor * avgPerHour),
    )
  );
}

/** Start of the India day (the org day of Stone eXpert and the pilot), for the daily cap. */
export function istDayStart(now: Date): Date {
  const ist = 5.5 * 3600_000;
  const d = new Date(now.getTime() + ist);
  d.setUTCHours(0, 0, 0, 0);
  return new Date(d.getTime() - ist);
}
const istDayKey = (t: Date) =>
  new Date(t.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

/** The instruction a woken run gets: the owner's per-trigger text plus ids of what happened. */
export function runInstruction(
  sub: { eventType: string; instruction: string },
  events: Array<{
    type: string;
    leadId: string | null;
    entityId: string | null;
    payload: Record<string, unknown>;
  }>,
): string {
  const lines = events.slice(0, 10).map((e) => {
    const bits = Object.entries(e.payload ?? {})
      .slice(0, 8)
      .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('|') : String(v)}`);
    return `- ${e.type}${e.leadId ? ` lead ${e.leadId}` : e.entityId ? ` ${e.entityId}` : ''}${bits.length ? ` (${bits.join(', ')})` : ''}`;
  });
  const more = events.length > 10 ? `\n- …and ${events.length - 10} more` : '';
  const what =
    sub.instruction.trim() ||
    `Handle this ${sub.eventType} event as your job says.`;
  return `${what}\n\nWoken by ${events.length} event${events.length === 1 ? '' : 's'}:\n${lines.join('\n')}${more}`;
}

// ───────────────────────────── Replay (7-day dry run) ─────────────────────────────

export const REPLAY_DAYS = 7;
export const REPLAY_MAX_SAMPLES = 30;
export const REPLAY_MAX_EVENTS = 5000;
/** The replay is a pure simulation (no model calls), so it never spends the $0.50 allowance. */
export const REPLAY_BUDGET_USD = 0.5;

export interface ReplaySample {
  fireAt: string;
  entityKey: string;
  leadId: string | null;
  eventIds: string[];
}

export interface ReplayReport {
  v: 1;
  subscriptionId: string;
  eventType: string;
  from: string;
  to: string;
  eventsSeen: number;
  matched: number;
  skippedFilter: number;
  skippedSelf: number;
  droppedDepth: number;
  /** Runs this subscription would have started (after debounce and caps). */
  wouldRun: number;
  /** Events merged into another event's run by the debounce. */
  merged: number;
  cappedDaily: number;
  cappedHourly: number;
  maxRunsInAnHour: number;
  perDay: Array<{ day: string; events: number; runs: number }>;
  samples: ReplaySample[];
  costUsd: number;
  /** True when more than REPLAY_MAX_EVENTS events were in the window (only the newest were used). */
  truncated: boolean;
  /** Plain hints for the owner, e.g. "no events in 7 days". */
  notes: string[];
}

/**
 * Replays past events through the same rules the dispatcher runs: filter, loop guard, trailing
 * debounce per entity, daily cap per subscription and the hourly cap per employee (this
 * subscription's runs only). Events must be of the subscription's type; any order.
 */
export function simulateReplay(
  sub: DispatchSubscription,
  rawEvents: DispatchEvent[],
  window: { from: Date; to: Date; truncated?: boolean },
): ReplayReport {
  const events = [...rawEvents].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  );
  const report: ReplayReport = {
    v: 1,
    subscriptionId: sub.id,
    eventType: sub.eventType,
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    eventsSeen: events.length,
    matched: 0,
    skippedFilter: 0,
    skippedSelf: 0,
    droppedDepth: 0,
    wouldRun: 0,
    merged: 0,
    cappedDaily: 0,
    cappedHourly: 0,
    maxRunsInAnHour: 0,
    perDay: [],
    samples: [],
    costUsd: 0,
    truncated: !!window.truncated,
    notes: [],
  };
  const days = new Map<string, { events: number; runs: number }>();
  const day = (t: Date) => {
    const k = istDayKey(t);
    if (!days.has(k)) days.set(k, { events: 0, runs: 0 });
    return days.get(k)!;
  };
  const triggersPerDay = new Map<string, number>();
  const pending = new Map<
    string,
    { firstAt: Date; fireAt: Date; leadId: string | null; eventIds: string[] }
  >();
  const runTimes: number[] = [];

  const fire = (key: string) => {
    const p = pending.get(key)!;
    pending.delete(key);
    const t = p.fireAt.getTime();
    const lastHour = runTimes.filter((x) => x > t - 3600_000).length;
    if (lastHour >= DISPATCH_LIMITS.runsPerHourPerEmployee) {
      report.cappedHourly++;
      return;
    }
    runTimes.push(t);
    report.maxRunsInAnHour = Math.max(report.maxRunsInAnHour, lastHour + 1);
    report.wouldRun++;
    day(p.fireAt).runs++;
    if (report.samples.length < REPLAY_MAX_SAMPLES)
      report.samples.push({
        fireAt: p.fireAt.toISOString(),
        entityKey: key,
        leadId: p.leadId,
        eventIds: p.eventIds.slice(0, 20),
      });
  };
  const flushDue = (now: Date) => {
    for (const [key, p] of [...pending.entries()].sort(
      (a, b) => a[1].fireAt.getTime() - b[1].fireAt.getTime(),
    ))
      if (p.fireAt.getTime() <= now.getTime()) fire(key);
  };

  for (const e of events) {
    flushDue(e.createdAt);
    day(e.createdAt).events++;
    const outcome = deliveryOutcome(e, sub);
    if (outcome === 'no_match') {
      report.skippedFilter++;
      continue;
    }
    if (outcome === 'self') {
      report.skippedSelf++;
      continue;
    }
    if (outcome === 'depth') {
      report.droppedDepth++;
      continue;
    }
    report.matched++;
    const key = entityKeyOf(e);
    const open = pending.get(key);
    if (open) {
      open.eventIds.push(e.id);
      open.fireAt = nextFireAt(
        e.createdAt,
        open.firstAt,
        sub.debounceSec,
        sub.maxWaitSec,
      );
      report.merged++;
      continue;
    }
    const dk = istDayKey(e.createdAt);
    const n = triggersPerDay.get(dk) ?? 0;
    if (n >= sub.dailyCap) {
      report.cappedDaily++;
      continue;
    }
    triggersPerDay.set(dk, n + 1);
    pending.set(key, {
      firstAt: e.createdAt,
      fireAt: nextFireAt(
        e.createdAt,
        e.createdAt,
        sub.debounceSec,
        sub.maxWaitSec,
      ),
      leadId: e.leadId,
      eventIds: [e.id],
    });
  }
  flushDue(new Date(8.64e15));

  report.perDay = [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([d, v]) => ({ day: d, ...v }));
  if (!events.length)
    report.notes.push(
      'No events of this type in the last 7 days. Events are recorded only while AI Employees v2 is on.',
    );
  else if (!report.matched)
    report.notes.push(
      'No event matched the filter: this subscription would not have woken the employee.',
    );
  if (report.cappedDaily)
    report.notes.push(
      `The daily cap (${sub.dailyCap}) would have skipped ${report.cappedDaily} events.`,
    );
  if (report.cappedHourly)
    report.notes.push(
      `The hourly cap (${DISPATCH_LIMITS.runsPerHourPerEmployee} runs) would have skipped ${report.cappedHourly} runs.`,
    );
  if (report.truncated)
    report.notes.push(
      `More than ${REPLAY_MAX_EVENTS} events: only the newest were replayed.`,
    );
  return report;
}

/** Who moved a stage through `LeadsService.update`, read from its write options. */
export function stageMoveSourceOf(
  options?: {
    source?: string;
    stageChangeMetadata?: Record<string, unknown>;
  } | null,
): 'person' | 'progression_rule' | 'proforma' | 'form' | 'undo' {
  if (options?.source === 'undo') return 'undo';
  const m = options?.stageChangeMetadata ?? {};
  if (m.source === 'auto_progression' || m.ruleId) return 'progression_rule';
  if (m.proformaId) return 'proforma';
  if (m.source === 'ops_form') return 'form';
  return 'person';
}
