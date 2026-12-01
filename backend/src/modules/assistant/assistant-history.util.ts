/**
 * Pure helpers for the Brain History timeline (addendum B3): tool → kind mapping, outcome
 * mapping and the undo state matrix. The service around them runs the UNION ALL query.
 */
import type { AssistantLanguage, HistoryItem, HistoryKind, HistoryOutcome } from './assistant.types.js';
import { tr } from '../task-engine/i18n/translate.js';

export const UNDO_WINDOW_MS = 24 * 3600_000;

const TOOL_KIND: Record<string, HistoryKind> = {
  send_message: 'message_sent',
  complete_task: 'task_done',
  create_followup: 'followup_created',
  log_lead_call: 'call_logged',
  update_lead: 'lead_updated',
  update_lead_stage: 'lead_updated',
  add_lead_note: 'note_added',
  send_whatsapp_template: 'template_sent',
  create_proforma: 'proforma',
  send_proforma: 'proforma',
  send_product_message: 'products_sent',
};

const READ_PREFIXES = ['get_', 'list_', 'search_', 'describe_', 'preview_', 'check_', 'find_', 'query_', 'export_', 'read_', 'ai_filter_'];

/** Reads are not actions; everything else maps to a kind (unknown writes → other). */
export function historyKindForTool(toolName: string): HistoryKind | null {
  const name = (toolName || '').toLowerCase();
  if (TOOL_KIND[name]) return TOOL_KIND[name];
  if (READ_PREFIXES.some((p) => name.startsWith(p))) return null;
  if (name === 'remember' || name === 'forget' || name === 'my_briefing' || name === 'open_camera') return null;
  return 'other';
}

const SENT_KINDS = new Set<HistoryKind>(['message_sent', 'template_sent', 'proforma', 'products_sent']);

export function auditOutcome(kind: HistoryKind, success: boolean): HistoryOutcome {
  if (!success) return 'failed';
  return SENT_KINDS.has(kind) ? 'sent' : 'done';
}

export function blockOutcome(type: string, resolved: string | null | undefined): HistoryOutcome {
  if (type === 'confirm' || type === 'quote') {
    if (resolved === 'confirmed' || resolved === 'partial') return 'done';
    if (resolved === 'cancelled') return 'declined';
    if (resolved === 'failed') return 'failed';
    return 'proposed';
  }
  return 'proposed';
}

export function suggestionOutcome(result: string | null | undefined): HistoryOutcome {
  if (result === 'acted' || result === 'edited') return 'done';
  if (result === 'dismissed' || result === 'fewer') return 'declined';
  return 'proposed';
}

export const HISTORY_KINDS: readonly HistoryKind[] = [
  'message_sent', 'task_done', 'followup_created', 'call_logged', 'lead_updated', 'note_added', 'template_sent', 'proforma', 'products_sent',
  'confirm', 'draft', 'autopilot', 'quote', 'directive', 'suggestion',
  'memory_added', 'memory_edited', 'memory_deleted', 'memory_restored', 'memory_evicted', 'setting_changed', 'schedule_toggled', 'undo', 'other',
];

export function isHistoryKind(v: unknown): v is HistoryKind {
  return typeof v === 'string' && (HISTORY_KINDS as readonly string[]).includes(v);
}

const TITLE_KEY: Partial<Record<HistoryKind, string>> = {
  setting_changed: 'assistant.brain.history.settingChanged',
  schedule_toggled: 'assistant.brain.history.scheduleToggled',
};

export function historyTitle(kind: HistoryKind, lang: AssistantLanguage): string {
  const key = TITLE_KEY[kind] ?? `assistant.brain.history.${kind}`;
  return tr(lang, key as Parameters<typeof tr>[1]);
}

export type UndoContext = {
  now: Date;
  lang: AssistantLanguage;
  /** Any enabled routing rule listens to stage_changed, or Meta CAPI is on (informational since WS-M undo writes). */
  routingOrCapi: boolean;
  /** The row was already undone (Redis `assistant:undone:<id>`). */
  undone: boolean;
};

export type UndoSource = { source: string; rowId: string; kind: HistoryKind; at: Date; payload: Record<string, unknown> };

/** The undo matrix (B3 + owner decision 6). */
export function undoStateFor(src: UndoSource, ctx: UndoContext): HistoryItem['undo'] {
  const ref = { kind: src.kind, id: `${src.source}:${src.rowId}` };
  const no = (key: Parameters<typeof tr>[1]) => ({ able: false, reason: tr(ctx.lang, key), ref });
  if (ctx.undone) return no('assistant.brain.undo.done');
  switch (src.kind) {
    case 'message_sent':
    case 'template_sent':
    case 'proforma':
    case 'products_sent':
      return no('assistant.brain.undo.sent');
    case 'task_done':
      break;
    case 'lead_updated': {
      // A stage undo is written with source 'undo' (WS-M): routing and Meta CAPI skip it.
      const args = (src.payload.arguments || {}) as Record<string, unknown>;
      if (!args.stageId && !args.stage) return null;
      break;
    }
    case 'followup_created':
    case 'note_added':
    case 'memory_added':
    case 'memory_edited':
    case 'memory_deleted':
    case 'memory_restored':
    case 'memory_evicted':
      break;
    default:
      return null;
  }
  if (src.payload.success === false) return null;
  if (ctx.now.getTime() - src.at.getTime() > UNDO_WINDOW_MS) return no('assistant.brain.undo.tooOld');
  return { able: true, reason: null, ref };
}

/** Cursor = "<iso>|<id>": rows strictly older than the ISO time (ids break ties client-side only). */
export function parseCursor(raw: string | null | undefined): { at: Date; id: string } | null {
  if (!raw) return null;
  const [iso, id = ''] = String(raw).split('|');
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : { at, id };
}

export function makeCursor(item: Pick<HistoryItem, 'at' | 'id'>): string {
  return `${item.at}|${item.id}`;
}

/** English CSV (≤ 5,000 rows). */
export function historyCsv(items: HistoryItem[]): string {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['At', 'Kind', 'Title', 'Detail', 'Lead', 'Outcome', 'Undo'];
  const rows = items.map((i) => [i.at, i.kind, i.title, i.detail ?? '', i.leadName ?? i.leadId ?? '', i.outcome, i.undo ? (i.undo.able ? 'yes' : i.undo.reason || 'no') : ''].map(esc).join(','));
  return [head.join(','), ...rows].join('\n');
}
