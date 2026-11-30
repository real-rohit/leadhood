import type { AppT } from '@/i18n/app';
import { formatAmPmDateTime } from '@/components/operations/ops-field-types';

/** Labels and change descriptions for the Operations forms pages (kept out of page files: Next pages may only export the page). */

export const EVENT_LABELS = (t: AppT): Record<string, string> => ({
  created: t('webWork.forms.evCreated'),
  updated: t('webWork.forms.evUpdated'),
  published: t('webWork.forms.evPublished'),
  archived: t('webWork.forms.evArchived'),
  deleted: t('webWork.forms.evDeleted'),
  restored: t('webWork.forms.evRestored'),
  submission_deleted: t('webWork.forms.evSubmissionDeleted'),
  submission_edited: t('webWork.forms.evSubmissionEdited'),
  submission_removed: t('webWork.forms.evSubmissionRemoved'),
  submission_restored: t('webWork.forms.evSubmissionRestored'),
  submission_created: t('webWork.forms.evSubmissionCreated'),
  stock_item_created: t('webWork.forms.evStockItemCreated'),
  stock_item_updated: t('webWork.forms.evStockItemUpdated'),
  stock_item_deleted: t('webWork.forms.evStockItemDeleted'),
  stock_linked: t('webWork.forms.evStockLinked'),
  stock_unlinked: t('webWork.forms.evStockUnlinked'),
  stock_used: t('webWork.forms.evStockUsed'),
  stock_received: t('webWork.forms.evStockReceived'),
  widgets_updated: t('webWork.forms.evWidgetsUpdated'),
});

/** Form status (draft / published / archived) as words; unknown values as they are. */
export function formStatusLabel(status: string, t: AppT): string {
  if (status === 'draft') return t('webWork.forms.statusDraft');
  if (status === 'published') return t('webWork.forms.statusPublished');
  if (status === 'archived') return t('webWork.forms.statusArchived');
  return status;
}

/** Human-readable lines describing what changed in an 'updated' event. */
export function describeFormChanges(changes: Record<string, unknown>, t: AppT): string[] {
  const lines: string[] = [];
  const c = changes as Record<string, { from?: unknown; to?: unknown } | undefined>;
  if (c.name) lines.push(t('webWork.forms.chName', { from: String(c.name.from), to: String(c.name.to) }));
  if (c.description) lines.push(t('webWork.forms.chDescription'));
  if (c.fields) {
    const f = c.fields as {
      from?: number;
      to?: number;
      added?: string[];
      removed?: string[];
      retyped?: string[];
    };
    lines.push(t('webWork.forms.chFields', { from: f.from, to: f.to }));
    if (f.added?.length) lines.push(t('webWork.forms.chAdded', { list: f.added.join(', ') }));
    if (f.removed?.length) lines.push(t('webWork.forms.chRemoved', { list: f.removed.join(', ') }));
    if (f.retyped?.length) lines.push(t('webWork.forms.chRetyped', { list: f.retyped.join(', ') }));
  }
  if (c.audience) lines.push(t('webWork.forms.chAudience'));
  if (c.settings) {
    const s = c.settings.to as { autoTimestamp?: boolean } | undefined;
    lines.push(s?.autoTimestamp ? t('webWork.forms.chAutoTimeOn') : t('webWork.forms.chAutoTimeOff'));
  }
  return lines;
}

export function describeSubmissionChangeLines(changes: Record<string, unknown>, t: AppT): string[] {
  const lines: string[] = [];
  const fields = Array.isArray(changes.fieldsChanged)
    ? (changes.fieldsChanged as string[])
    : [];
  const from = (changes.from ?? {}) as Record<string, unknown>;
  const to = (changes.to ?? {}) as Record<string, unknown>;
  if (fields.length === 0 && changes.submissionId) {
    lines.push(t('webWork.forms.entryId', { id: String(changes.submissionId).slice(0, 8) }));
    if (changes.submittedAt) {
      lines.push(t('webWork.forms.submittedAt', { when: formatAmPmDateTime(String(changes.submittedAt)) }));
    }
  }
  const payload = changes.payload;
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
      if (value == null || value === '' || key.startsWith('__') || key.endsWith('__filter') || key.endsWith('__unit')) {
        continue;
      }
      lines.push(`${key}: ${fmtChangeVal(value, t)}`);
    }
  }
  for (const key of fields) {
    lines.push(`${key}: ${fmtChangeVal(from[key], t)} → ${fmtChangeVal(to[key], t)}`);
  }
  return lines;
}

function fmtChangeVal(value: unknown, t: AppT): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? t('app.yes') : t('app.no');
  if (Array.isArray(value)) {
    return value
      .map((item) =>
        item && typeof item === 'object' && 'fileName' in item
          ? String((item as { fileName?: string }).fileName)
          : String(item),
      )
      .join(', ');
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function audienceLabel(
  form: { audience?: { mode: string; roles?: string[]; userIds?: string[] } },
  nameById: Map<string, string>,
  t: AppT,
) {
  const a = form.audience;
  if (!a || a.mode === 'all') return t('webWork.forms.audEveryone');
  if (a.mode === 'roles') {
    return (a.roles ?? [])
      .map((r) => (r === 'agent' ? t('webWork.forms.audWorkers') : t('webWork.forms.audSupervisors')))
      .join(' + ');
  }
  const ids = a.userIds ?? [];
  if (ids.length === 0) return t('webWork.forms.audNoOne');
  const names = ids.map((id) => nameById.get(id)).filter((n): n is string => Boolean(n));
  if (names.length === 0) {
    return t(ids.length === 1 ? 'webWork.forms.audSelectedOne' : 'webWork.forms.audSelectedMany', { n: ids.length });
  }
  if (names.length <= 2) return names.join(', ');
  return t('webWork.forms.audNamesMore', { names: names.slice(0, 2).join(', '), n: names.length - 2 });
}
