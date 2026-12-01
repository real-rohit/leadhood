'use client';

import { lockedMap, requiredProgress } from '@/components/task-engine/worker-form';
import { useMyAccess } from '@/components/task-engine/settings/useTaskEngineRefs';
import React, { useEffect, useMemo, useState, Suspense } from 'react';
import {
  Title,
  Button,
  Group,
  Table,
  Badge,
  Loader,
  Center,
  Text,
  Card,
  Stack,
  Tabs,
  Pagination,
  Modal,
  ActionIcon,
  Tooltip,
  ThemeIcon,
  ScrollArea,
  TextInput,
  Select,
  Collapse,
  UnstyledButton,
  Alert,
} from '@mantine/core';
import {
  IconSend,
  IconRestore,
  IconPencil,
  IconArchive,
  IconHistory,
  IconEye,
  IconPlus,
  IconTrash,
  IconRocket,
  IconEdit,
  IconSearch,
  IconDownload,
  IconChevronDown,
  IconChevronRight,
} from '@tabler/icons-react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { OpsFormsService, OperationsService, type OpsFormSubmission } from '@/services/operations.service';
import { api } from '@/utils/api';
import {
  OpsDynamicForm,
  emptyValuesForFields,
  groupRepeatCount,
  repeatFieldKey,
  type OpsFormValues,
} from '@/components/operations/OpsDynamicForm';
import {
  expandGridCells,
  isDisplayFieldType,
  isNumericFieldType,
  formatLookupStoredValue,
  formatNumberWithUnit,
  describeStoredAnswer,
  formatOwnerClock,
  formatAmPmDateTime,
  readStoredAnswer,
  ensureFieldCids,
  type OpsFieldDefinition,
} from '@/components/operations/ops-field-types';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { useAuthStore } from '@/store/auth.store';
import { describeFormChanges, EVENT_LABELS, formStatusLabel } from '@/components/operations/forms-page-text';
import { useT, type AppT } from '@/i18n/app';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import { OpsFormDataHealth } from '@/components/operations/OpsFormDataHealth';

/** A group the worker repeats N times (count field or manual "+ Add"). */
function isRepeatableGroup(f: OpsFieldDefinition): boolean {
  return f.type === 'group' && (!!f.repeatFromField || f.repeatMode === 'manual');
}

function isSubformField(f: OpsFieldDefinition): boolean {
  return f.type === 'subform';
}

/** Half-filled new entry kept in this browser until it is submitted. */
const draftKey = (formId: string) => `ops-entry-draft:${formId}`;
const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function readEntryDraft(formId: string): { values: OpsFormValues; savedAt: string } | null {
  try {
    const raw = window.localStorage.getItem(draftKey(formId));
    if (!raw) return null;
    const data = JSON.parse(raw) as { values?: OpsFormValues; savedAt?: string };
    const savedMs = Date.parse(data.savedAt ?? '');
    if (
      !data.values ||
      Object.keys(data.values).length === 0 ||
      Number.isNaN(savedMs) ||
      Date.now() - savedMs > DRAFT_MAX_AGE_MS
    ) {
      window.localStorage.removeItem(draftKey(formId));
      return null;
    }
    return { values: data.values, savedAt: data.savedAt! };
  } catch {
    return null;
  }
}

function clearEntryDraft(formId: string) {
  try {
    window.localStorage.removeItem(draftKey(formId));
  } catch {
    // Storage blocked: nothing was saved either.
  }
}

/** How many times a repeatable group was filled in this payload. */
function repeatGroupCountFromPayload(
  f: OpsFieldDefinition,
  payload: Record<string, unknown>,
): number {
  return groupRepeatCount(f, payload);
}

function collectAnswerFields(fields: OpsFieldDefinition[]): OpsFieldDefinition[] {
  const out: OpsFieldDefinition[] = [];
  const walk = (list: OpsFieldDefinition[]) => {
    for (const f of list ?? []) {
      if (isRepeatableGroup(f) || isSubformField(f)) {
        out.push(f); // one column; cell shows a per-item summary
        continue;
      }
      if (f.type === 'group') {
        walk(f.fields ?? []);
        continue;
      }
      if (isDisplayFieldType(f.type)) continue;
      if (f.type === 'grid') {
        out.push(...expandGridCells(f)); // one column per cell
        continue;
      }
      out.push(f);
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(fields);
  return out;
}

/** Compact per-item summary for a repeatable group cell: "B1: 10, 20 | B2: 12, 22". */
function formatRepeatGroupCell(
  group: OpsFieldDefinition,
  payload: Record<string, unknown>,
  snapshot: OpsFieldDefinition[] | null | undefined,
  t: AppT,
): string {
  let count = repeatGroupCountFromPayload(group, payload);
  if (count <= 0 && group.cid && snapshot?.length) {
    const walk = (list?: OpsFieldDefinition[]): OpsFieldDefinition | undefined => {
      for (const item of list ?? []) {
        if (item.cid === group.cid) return item;
        const nested = walk(item.fields);
        if (nested) return nested;
      }
      return undefined;
    };
    const previous = walk(snapshot);
    if (previous?.repeatFromField) {
      count = Number(payload[previous.repeatFromField]) || 0;
    }
  }
  if (count <= 0) return '—';
  const label = group.repeatItemLabel?.trim() || t('webWork.forms.item');
  const children = (group.fields ?? []).filter((c) => !isDisplayFieldType(c.type));
  const parts: string[] = [];
  for (let slot = 1; slot <= count; slot++) {
    const vals = children.map((child) => {
      const templates = [child.key];
      if (child.cid && snapshot?.length) {
        const walkCid = (list?: OpsFieldDefinition[]): OpsFieldDefinition | undefined => {
          for (const item of list ?? []) {
            if (item.cid === child.cid) return item;
            const nested = walkCid(item.fields);
            if (nested) return nested;
          }
          return undefined;
        };
        const previous = walkCid(snapshot);
        if (previous?.key && previous.key !== child.key) templates.push(previous.key);
      }
      let slotKey = repeatFieldKey(child.key, 'next_assignee_', slot);
      for (const template of templates) {
        const candidate = repeatFieldKey(template, 'next_assignee_', slot);
        const answer = payload[candidate];
        const filter = payload[`${candidate}__filter`];
        if ((answer != null && answer !== '') || (filter != null && filter !== '')) {
          slotKey = candidate;
          break;
        }
      }
      const text = isNumericFieldType(child.type)
        ? formatNumberWithUnit(payload[slotKey], payload[`${slotKey}__unit`], child.unit)
        : describeStoredAnswer(payload[slotKey]) || '—';
      return text === '—' ? null : `${child.label || child.key}: ${text}`;
    }).filter(Boolean);
    if (vals.length) parts.push(`${label} ${slot} — ${vals.join(', ')}`);
  }
  return parts.length ? parts.join('\n') : t('webWork.forms.itemCount', { n: count, label: label.toLowerCase() });
}

function formatSubformCell(value: unknown, t: AppT): string {
  if (!Array.isArray(value) || value.length === 0) return '—';
  return value
    .map((item, i) => {
      const rec =
        item && typeof item === 'object' && !Array.isArray(item)
          ? ((item as { payload?: Record<string, unknown> }).payload &&
            typeof (item as { payload?: unknown }).payload === 'object'
              ? {
                  ...((item as { payload: Record<string, unknown> }).payload),
                  submissionId: (item as { submissionId?: string }).submissionId,
                }
              : (item as Record<string, unknown>))
          : {};
      const bits = Object.entries(rec)
        .filter(([k, v]) => k !== 'submissionId' && v !== undefined && v !== null && v !== '')
        .slice(0, 4)
        .map(([k, v]) => `${k}: ${formatCell(v, t)}`);
      const id =
        typeof rec.submissionId === 'string' ? rec.submissionId.slice(0, 8) : '';
      return `${i + 1}. ${bits.join(', ') || '—'}${id ? ` (${id}…)` : ''}`;
    })
    .join('\n');
}

function formatCell(value: unknown, t: AppT): string {
  const pulled = formatLookupStoredValue(value, t);
  if (pulled) return pulled;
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
  return formatOwnerClock(value) ?? String(value);
}

function describeSubmissionChangeLines(changes: Record<string, unknown>, t: AppT): string[] {
  const lines: string[] = [];
  const fields = Array.isArray(changes.fieldsChanged)
    ? (changes.fieldsChanged as string[])
    : [];
  const from = (changes.from ?? {}) as Record<string, unknown>;
  const to = (changes.to ?? {}) as Record<string, unknown>;
  for (const key of fields) {
    lines.push(`${key}: ${formatCell(from[key], t)} → ${formatCell(to[key], t)}`);
  }
  if (changes.submissionId && fields.length === 0) {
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
      const text = formatCell(value, t);
      if (text === '—') continue;
      lines.push(`${key}: ${text}`);
    }
  }
  return lines;
}

/**
 * Names a saved answer key from the entry's form snapshot. A repeat slot
 * (`key_2`, or a `__n__` / `__slot__` template) reads "Label (2)".
 */
function answerKeyLabeler(fields: OpsFieldDefinition[] | null | undefined) {
  const labels = new Map<string, string>();
  const templates: { re: RegExp; label: string }[] = [];
  const walk = (list?: OpsFieldDefinition[]) => {
    for (const f of list ?? []) {
      if (f.key) {
        const label = (f.label ?? '').trim() || f.key;
        labels.set(f.key, label);
        if (/__n__|__slot__/.test(f.key)) {
          const pattern = f.key
            .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            .replace(/__n__|__slot__/, '(\\d+)');
          templates.push({ re: new RegExp(`^${pattern}$`), label });
        }
      }
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(fields ?? undefined);
  const named = (key: string): string => {
    const exact = labels.get(key);
    if (exact) return exact;
    for (const tpl of templates) {
      const m = key.match(tpl.re);
      if (m) return `${tpl.label} (${m[1]})`;
    }
    const slot = key.match(/^(.+?)_?(\d+)$/);
    if (slot) {
      const base = labels.get(slot[1]) ?? labels.get(`${slot[1]}_`);
      if (base) return `${base} (${slot[2]})`;
    }
    return key;
  };
  return (key: string): string => {
    if (key.endsWith('__unit')) return named(key.slice(0, -'__unit'.length));
    return named(key);
  };
}

/** Internal keys that are not answers (browse filters, hidden bookkeeping). */
function isInternalAnswerKey(key: string): boolean {
  return key.startsWith('__') || key.endsWith('__filter');
}

/** Edit mode: earlier versions of this entry, newest first, with "Label: old → new" per changed answer. */
function SubmissionVersionsPanel({
  formId,
  submissionId,
  fields,
}: {
  formId: string;
  submissionId: string;
  fields: OpsFieldDefinition[] | null | undefined;
}) {
  const { t } = useT();
  const [opened, setOpened] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ['ops-form-submission-versions', formId, submissionId],
    queryFn: () => OpsFormsService.listSubmissionVersions(formId, submissionId),
    retry: false,
  });
  const labelOf = useMemo(() => answerKeyLabeler(fields), [fields]);
  const status = (error as { status?: number; response?: { status?: number } } | null)?.status
    ?? (error as { response?: { status?: number } } | null)?.response?.status;
  const failed = !!error && status !== 404;
  const versions = data?.data ?? [];

  return (
    <Card withBorder p="md">
      <UnstyledButton onClick={() => setOpened((o) => !o)} w="100%">
        <Group justify="space-between" wrap="nowrap">
          <Group gap="xs" wrap="nowrap">
            <IconHistory size={16} />
            <Text fw={600} size="sm">
              {t('webWork.forms.versionsTitle')}
            </Text>
            {versions.length > 0 && (
              <Badge size="sm" variant="light" color="neutral">
                {versions.length}
              </Badge>
            )}
          </Group>
          {opened ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
        </Group>
      </UnstyledButton>
      <Collapse expanded={opened}>
        <Stack gap="sm" mt="sm">
          {isLoading ? (
            <Loader size="sm" />
          ) : failed ? (
            <Text size="sm" c="dimmed">
              {t('webWork.forms.versionsLoadFailed')}
            </Text>
          ) : versions.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t('webWork.forms.versionsEmpty')}
            </Text>
          ) : (
            versions.map((v, i) => {
              // What replaced this version: the next newer version, or the answers saved now.
              const newer = (i === 0 ? data?.current.payload : versions[i - 1].payload) ?? {};
              const older = v.payload ?? {};
              const keys = (
                v.fieldsChanged?.length
                  ? v.fieldsChanged
                  : Array.from(new Set([...Object.keys(older), ...Object.keys(newer)]))
              ).filter(
                (key) =>
                  !isInternalAnswerKey(key) &&
                  JSON.stringify(older[key] ?? null) !== JSON.stringify(newer[key] ?? null),
              );
              return (
                <Stack key={v.version} gap={2}>
                  <Text size="sm" fw={500}>
                    {t('webWork.forms.versionLine', {
                      n: v.version,
                      name: v.replacedByName || t('app.unknown'),
                      when: formatAmPmDateTime(v.replacedAt),
                    })}
                  </Text>
                  {keys.length === 0 ? (
                    <Text size="xs" c="dimmed">
                      {t('webWork.forms.versionNoAnswerChange')}
                    </Text>
                  ) : (
                    keys.map((key) => (
                      <Text key={key} size="xs" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>
                        {labelOf(key)}: {formatCell(older[key], t)} → {formatCell(newer[key], t)}
                      </Text>
                    ))
                  )}
                </Stack>
              );
            })
          )}
        </Stack>
      </Collapse>
    </Card>
  );
}

const EVENT_ICONS: Record<string, React.ReactNode> = {
  created: <IconPlus size={14} />,
  updated: <IconEdit size={14} />,
  published: <IconRocket size={14} />,
  archived: <IconArchive size={14} />,
  deleted: <IconTrash size={14} />,
  restored: <IconHistory size={14} />,
  submission_deleted: <IconTrash size={14} />,
  submission_edited: <IconEdit size={14} />,
  submission_removed: <IconTrash size={14} />,
  submission_restored: <IconHistory size={14} />,
};

function isSlipEdited(sub: OpsFormSubmission): boolean {
  if (!sub.updatedAt) return false;
  return new Date(sub.updatedAt).getTime() - new Date(sub.createdAt).getTime() > 1500;
}

function FormDetailInner() {
  const params = useParams();
  const router = useRouter();
  const { t } = useT();
  const eventLabels = EVENT_LABELS(t);
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const formId = params.id as string;
  const fillMode = searchParams.get('mode') === 'fill';
  const editId = searchParams.get('edit');
  const isDeletedView = searchParams.get('readonly') === 'deleted';
  const [tab, setTab] = useState<string | null>('submissions');
  useMcpHintsTab(tab);

  const { hasPermission } = usePermissions();
  const canManage = hasPermission(Permission.MANAGE_OPERATIONS);
  // Making / changing this form is the owner's permission "forms" (Task Engine → Permissions).
  const canEditForms = useMyAccess().can('forms');
  const myRole = useAuthStore((s) => s.userProfile?.role);
  const canViewAllRecords =
    canManage || myRole === 'manager' || myRole === 'admin' || myRole === 'owner';
  const myUserId = useAuthStore((s) => s.userProfile?.id);
  const isSuperAdmin = useAuthStore((s) => !!s.userProfile?.isSuperAdmin);
  // Same rule as the API: owner / admin / manager / super admin edit any entry, others only their own.
  const canEditAnyEntry =
    isSuperAdmin ||
    myRole === 'owner' ||
    myRole === 'admin' ||
    myRole === 'manager' ||
    myRole === 'super_admin';
  const [exporting, setExporting] = useState(false);

  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [searchField, setSearchField] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [values, setValues] = useState<OpsFormValues>({});
  const [submitting, setSubmitting] = useState(false);
  const [valuesReady, setValuesReady] = useState(false);
  /** When the restored draft was saved; shows the "answers are back" bar. */
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);
  /** Set once the user changes an answer, so opening a form never writes a draft. */
  const [draftDirty, setDraftDirty] = useState(false);
  const [priorQ, setPriorQ] = useState('');
  const [priorNeedle, setPriorNeedle] = useState('');
  const [viewSub, setViewSub] = useState<OpsFormSubmission | null>(null);
  const [deleteSub, setDeleteSub] = useState<OpsFormSubmission | null>(null);
  const [deletingSub, setDeletingSub] = useState(false);

  React.useEffect(() => {
    setValuesReady(false);
  }, [formId, fillMode, editId]);

  React.useEffect(() => {
    setSearchInput('');
    setSearchQ('');
    setSearchField(null);
    setSortBy('createdAt');
    setSortDir('desc');
    setPage(1);
  }, [formId]);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      const next = searchInput.trim();
      setSearchQ((prev) => {
        if (prev !== next) setPage(1);
        return next;
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const { data: flowFlags } = useQuery({
    queryKey: ['ops-flow-flags'],
    queryFn: () => OperationsService.flowFlags(),
    retry: false,
  });
  const emptyOpts = { tristateBoolean: flowFlags?.tristateBoolean === true };

  const { data: form, isLoading } = useQuery({
    queryKey: ['ops-form', formId, isDeletedView],
    queryFn: () => OpsFormsService.getForm(formId, isDeletedView),
  });

  const answerFields = useMemo(
    () => collectAnswerFields(form?.fields ?? []),
    [form],
  );
  const searchChoices = useMemo(
    () => [
      // Also finds answers to questions since removed or renamed (old slips keep them).
      { value: '__all', label: t('webWork.forms.searchAll') },
      { value: 'submittedBy', label: t('webWork.forms.submittedBy') },
      ...answerFields
        .filter((field) => field.key && !['heading', 'description', 'divider', 'group', 'subform'].includes(field.type))
        .map((field) => ({ value: field.key, label: field.label || field.key })),
    ],
    [answerFields, t],
  );
  const activeSearchField = searchField && searchChoices.some((c) => c.value === searchField)
    ? searchField
    : searchChoices[0]?.value ?? null;

  const { data: submissions } = useQuery({
    queryKey: ['ops-form-submissions', formId, page, searchQ, activeSearchField, sortBy, sortDir],
    queryFn: () =>
      OpsFormsService.listSubmissions(formId, page, 25, {
        sortBy,
        sortDir,
        ...(searchQ && activeSearchField ? { filters: { [activeSearchField]: searchQ } } : {}),
      }),
    enabled: !fillMode && !!form,
  });

  const toggleSort = (key: string) => {
    setPage(1);
    if (sortBy === key) {
      setSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortBy(key);
    setSortDir(key === 'createdAt' ? 'desc' : 'asc');
  };
  const sortMark = (key: string) => (sortBy === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : '');

  useEffect(() => {
    const timer = window.setTimeout(() => setPriorNeedle(priorQ.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [priorQ]);

  const priorKey = form?.settings?.priorEntryKey || '';
  const selectedStockItem = String(values.item ?? '');
  useEffect(() => {
    if (!form?.settings?.stockReceipt || !selectedStockItem) return;
    const itemField = (form.fields ?? []).find((field) => field.key === 'item');
    const spec = itemField?.optionUnits?.[selectedStockItem] || '';
    const unit = spec.split(/[,|;]/).map((part) => part.trim()).find(Boolean);
    if (!unit) return;
    setValues((prev) => (prev.qty__unit === unit ? prev : { ...prev, qty__unit: unit }));
  }, [form, selectedStockItem]);
  const { data: priorHits } = useQuery({
    queryKey: ['ops-form-prior', formId, priorNeedle],
    queryFn: () => OpsFormsService.searchPriorEntries(formId, priorNeedle),
    enabled: fillMode && !!priorKey && priorNeedle.length >= 2,
  });

  const { data: events } = useQuery({
    queryKey: ['ops-form-events', formId],
    queryFn: () => OpsFormsService.listEvents(formId),
    enabled: canManage && !fillMode,
  });

  const { data: flags } = useQuery({
    queryKey: ['ops-forms-flags'],
    queryFn: () => OpsFormsService.getFlags(),
  });

  const { data: orgMembers } = useQuery({
    queryKey: ['organization-members-directory'],
    queryFn: () =>
      api.get<{ id: string; name?: string }[]>('/organizations/members'),
    staleTime: 60_000,
    retry: false,
  });
  const memberOptions = (orgMembers ?? [])
    .filter((m) => m.id)
    .map((m) => ({ value: m.id, label: (m.name || m.id).trim() || m.id }));

  const [fillSessionId, setFillSessionId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!fillMode || !formId || editId || !flags?.health) return;
    let cancelled = false;
    OpsFormsService.openFillSession(formId)
      .then((res) => {
        if (!cancelled) setFillSessionId(res.sessionId);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [fillMode, formId, editId, flags?.health]);

  const { data: editingSub, isLoading: loadingEdit, isError: editLoadError } = useQuery({
    queryKey: ['ops-form-submission', formId, editId],
    queryFn: () => OpsFormsService.getSubmission(formId, editId!),
    enabled: fillMode && !!editId,
  });

  // Fill cids once: a fresh random cid on every render remounts each input and drops the cursor.
  const editSnapshot = editingSub?.formSnapshot;
  const editSnapshotFields = React.useMemo(
    () => (editSnapshot?.length ? ensureFieldCids(editSnapshot) : null),
    [editSnapshot],
  );

  React.useEffect(() => {
    if (!form || valuesReady) return;
    if (fillMode && editId) {
      if (!editingSub) return;
      const fields = editingSub.formSnapshot?.length
        ? ensureFieldCids(editingSub.formSnapshot)
        : (form.fields ?? []);
      setValues({ ...emptyValuesForFields(fields, emptyOpts), ...editingSub.payload });
      setValuesReady(true);
      return;
    }
    const empty = emptyValuesForFields(form.fields ?? [], emptyOpts);
    const draft = fillMode ? readEntryDraft(formId) : null;
    // ?prefill={"order":"<id>"}: opened from a record, so its link question is filled.
    let prefill: Record<string, unknown> = {};
    try {
      const raw = searchParams.get('prefill');
      if (fillMode && raw) prefill = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      prefill = {};
    }
    setValues({ ...empty, ...(draft?.values ?? {}), ...prefill });
    setDraftSavedAt(draft?.savedAt ?? null);
    setDraftDirty(false);
    setValuesReady(true);
  }, [form, valuesReady, fillMode, editId, editingSub]);

  // Only new entries keep a draft; an edit starts from the saved entry.
  React.useEffect(() => {
    if (!fillMode || editId || !valuesReady || !draftDirty) return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          draftKey(formId),
          JSON.stringify({ savedAt: new Date().toISOString(), values }),
        );
      } catch {
        // Storage full or blocked: the form still works, just without a draft.
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [values, fillMode, editId, valuesReady, draftDirty, formId]);

  if (isLoading || !form || (fillMode && editId && loadingEdit && !editingSub)) {
    return (
      <Center h={300}>
        <Loader />
      </Center>
    );
  }

  if (fillMode && editId && (editLoadError || (!loadingEdit && !editingSub))) {
    return (
      <Center h={300}>
        <Text c="dimmed">{t('webWork.forms.entryNotFound')}</Text>
      </Center>
    );
  }

  const fillFields = (() => {
    const base = fillMode && editId && editSnapshotFields ? editSnapshotFields : form.fields;
    if (!form.settings?.stockReceipt || !selectedStockItem) return base;
    const itemField = (form.fields ?? []).find((field) => field.key === 'item');
    const spec = itemField?.optionUnits?.[selectedStockItem];
    if (!spec) return base;
    return base.map((field) => (field.key === 'qty' ? { ...field, unit: spec } : field));
  })();

  // ?locked=a,b: answers from the record / task the worker came from stay read-only.
  const lockedList =
    fillMode && !editId
      ? (searchParams.get('locked') ?? '')
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean)
      : [];
  const lockedFromLink = lockedMap(lockedList, t('webWork.forms.lockedSource'));
  const fillProgress = fillMode ? requiredProgress(fillFields ?? [], values, lockedList) : { filled: 0, total: 0 };
  const fillLeft = fillProgress.total - fillProgress.filled;

  const handleSubmit = async () => {
    setSubmitting(true);
    try {
      if (editId) {
        await OpsFormsService.updateSubmission(formId, editId, values);
        notifications.show({
          title: t('app.saved'),
          message: t('webWork.forms.entryUpdated'),
          color: 'success',
        });
      } else {
        await OpsFormsService.submitForm(formId, values, fillSessionId ?? undefined);
        setDraftDirty(false);
        clearEntryDraft(formId);
        notifications.show({ title: t('webWork.forms.submitted'), message: t('webWork.forms.formSubmitted'), color: 'success' });
      }
      await queryClient.invalidateQueries({ queryKey: ['ops-form-submissions', formId] });
      await queryClient.invalidateQueries({ queryKey: ['ops-form-events', formId] });
      await queryClient.invalidateQueries({ queryKey: ['ops-forms'] });
      await queryClient.invalidateQueries({ queryKey: ['ops-lookup-options'] });
      await queryClient.invalidateQueries({ queryKey: ['ops-forms-summary'] });
      router.push(`/dashboard/operations/forms/${formId}`);
    } catch (err: any) {
      notifications.show({
        title: t('app.failed'),
        message: err?.message || t('webWork.forms.submitFailed'),
        color: 'danger',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      const { csv, filename } = await OpsFormsService.exportSubmissions(formId);
      const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'form-submissions.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notifications.show({
        title: t('webWork.forms.exported'),
        message: t('webWork.forms.exportStarted'),
        color: 'primary',
      });
    } catch (err: any) {
      notifications.show({
        title: t('webWork.forms.exportFailed'),
        message: err?.message || t('webWork.forms.exportFailedMsg'),
        color: 'danger',
      });
    } finally {
      setExporting(false);
    }
  };

  const handleArchive = async () => {
    await OpsFormsService.archiveForm(formId);
    notifications.show({ title: t('webWork.forms.archived'), message: t('webWork.forms.evArchived'), color: 'neutral' });
    await queryClient.invalidateQueries({ queryKey: ['ops-form', formId] });
    router.push('/dashboard/operations/forms');
  };

  const handleRestoreForm = async () => {
    try {
      await OpsFormsService.restoreForm(formId);
      notifications.show({
        title: t('webWork.forms.restored'),
        message: t('webWork.forms.formRestoredMsg'),
        color: 'success',
      });
      await queryClient.invalidateQueries({ queryKey: ['ops-forms'] });
      await queryClient.invalidateQueries({ queryKey: ['ops-forms-deleted'] });
      router.push('/dashboard/operations/forms');
    } catch (err: any) {
      notifications.show({
        title: t('app.failed'),
        message: err?.message || t('webWork.forms.restoreFailed'),
        color: 'danger',
      });
    }
  };

  const handleRestoreSubmission = async (submissionId: string) => {
    try {
      await OpsFormsService.restoreSubmission(formId, submissionId);
      notifications.show({
        title: t('webWork.forms.restored'),
        message: t('webWork.forms.entryRestoredMsg'),
        color: 'success',
      });
      await queryClient.invalidateQueries({ queryKey: ['ops-form-submissions', formId] });
      await queryClient.invalidateQueries({ queryKey: ['ops-form-events', formId] });
      await queryClient.invalidateQueries({ queryKey: ['ops-forms-activity'] });
    } catch (err: any) {
      notifications.show({
        title: t('app.failed'),
        message: err?.message || t('webWork.forms.restoreFailed'),
        color: 'danger',
      });
    }
  };

  const handleDeleteSubmission = async () => {
    if (!deleteSub) return;
    setDeletingSub(true);
    try {
      await OpsFormsService.deleteSubmission(formId, deleteSub.id);
      notifications.show({
        title: t('webWork.forms.removed'),
        message: t('webWork.forms.entryRemovedMsg'),
        color: 'success',
      });
      setDeleteSub(null);
      await queryClient.invalidateQueries({ queryKey: ['ops-form-submissions', formId] });
      await queryClient.invalidateQueries({ queryKey: ['ops-form-events', formId] });
      await queryClient.invalidateQueries({ queryKey: ['ops-form-analytics'] });
      await queryClient.invalidateQueries({ queryKey: ['ops-forms'] });
      await queryClient.invalidateQueries({ queryKey: ['ops-forms-summary'] });
    } catch (err: any) {
      notifications.show({
        title: t('app.failed'),
        message: err?.message || t('webWork.forms.deleteFailed'),
        color: 'danger',
      });
    } finally {
      setDeletingSub(false);
    }
  };

  if (fillMode) {
    return (
      <Stack gap="lg" maw={720}>
        <Group justify="space-between">
          <div>
            <Title order={2}>{form.name}</Title>
            {form.description && (
              <Text c="dimmed" size="sm">
                {form.description}
              </Text>
            )}
          </div>
          <Badge color="success" variant="light">
            {editId ? t('webWork.forms.editEntry') : formStatusLabel(form.status, t)}
          </Badge>
        </Group>
        {priorKey && (
          <Card withBorder p="md">
            <TextInput
              label={t('webWork.forms.priorEntry')}
              placeholder={t('webWork.forms.min2Chars')}
              value={priorQ}
              onChange={(e) => setPriorQ(e.currentTarget.value)}
            />
            {priorNeedle.length >= 2 && (
              <Stack gap={4} mt="sm">
                {(priorHits ?? []).length === 0 ? (
                  <Text size="xs" c="dimmed">
                    {t('webWork.forms.noMatch')}
                  </Text>
                ) : (
                  (priorHits ?? []).map((hit) => (
                    <Text key={hit.id} size="sm">
                      {hit.line || '—'}
                    </Text>
                  ))
                )}
              </Stack>
            )}
          </Card>
        )}
        {draftSavedAt && !editId && (
          <Alert color="info" variant="light" icon={<IconRestore size={18} />}>
            <Group justify="space-between" wrap="nowrap" gap="sm">
              <Text size="sm">
                {t('webWork.forms.draftRestored', { date: formatAmPmDateTime(draftSavedAt) })}
              </Text>
              <Button
                size="xs"
                variant="subtle"
                disabled={submitting}
                onClick={() => {
                  clearEntryDraft(formId);
                  setDraftDirty(false);
                  setDraftSavedAt(null);
                  setValues(emptyValuesForFields(form.fields ?? [], emptyOpts));
                }}
              >
                {t('webWork.forms.draftStartFresh')}
              </Button>
            </Group>
          </Alert>
        )}
        <Card withBorder p="lg">
          {valuesReady && (
            <>
              {fillProgress.total > 0 && (
                <Text size="sm" fw={700} mb="sm" c={fillLeft <= 0 ? 'success' : undefined}>
                  {t('webWork.forms.fillThese', { filled: fillProgress.filled, total: fillProgress.total })}
                </Text>
              )}
              <OpsDynamicForm
                fields={fillFields}
                values={values}
                onChange={(key, value) => {
                  setDraftDirty(true);
                  setValues((prev) => ({ ...prev, [key]: value }));
                }}
                mediaContextId={formId}
                formId={formId}
                exceptSubmissionId={editId ?? undefined}
                memberOptions={memberOptions}
                lockedKeys={lockedFromLink}
              />
            </>
          )}
          <Group justify="space-between" mt="lg" wrap="nowrap" gap="xl">
            <Button variant="subtle" color="neutral" onClick={() => router.back()}>
              {t('app.cancel')}
            </Button>
            <Button
              leftSection={<IconSend size={16} />}
              loading={submitting}
              onClick={handleSubmit}
              disabled={fillLeft > 0}
            >
              {fillLeft > 0
                ? t('webWork.forms.fillMore', { n: fillLeft })
                : editId
                  ? t('webWork.forms.saveChanges')
                  : t('app.submit')}
            </Button>
          </Group>
        </Card>
        {editId && (
          <SubmissionVersionsPanel
            formId={formId}
            submissionId={editId}
            fields={editingSub?.formSnapshot?.length ? editingSub.formSnapshot : form.fields}
          />
        )}
      </Stack>
    );
  }

  const totalPages = submissions ? Math.max(1, Math.ceil(submissions.total / 25)) : 1;

  return (
    <Stack gap="lg">
      <Group justify="space-between">
        <div>
          <Title order={2}>{form.name}</Title>
          {form.description && (
            <Text c="dimmed" size="sm">
              {form.description}
            </Text>
          )}
          <Text size="xs" c="dimmed" mt={4}>
            {t('webWork.forms.createdAt', { when: formatAmPmDateTime(form.createdAt) })}
            {form.publishedAt && ` · ${t('webWork.forms.publishedAt', { when: formatAmPmDateTime(form.publishedAt) })}`}
          </Text>
        </div>
        <Group>
          {isDeletedView && canEditForms && (
            <Button size="sm" variant="light" onClick={handleRestoreForm}>
              {t('webWork.forms.restore')}
            </Button>
          )}
          {isDeletedView && (
            <Badge color="danger" variant="filled">
              {t('webWork.forms.tabDeleted')}
            </Badge>
          )}
          <Badge color={form.status === 'published' ? 'success' : 'neutral'} variant="light">
            {formStatusLabel(form.status, t)}
          </Badge>
          {!isDeletedView && canViewAllRecords && (
            <Button
              size="sm"
              variant="light"
              leftSection={<IconDownload size={14} />}
              loading={exporting}
              onClick={handleExportExcel}
            >
              {t('webWork.forms.exportExcel')}
            </Button>
          )}
          {!isDeletedView && form.status === 'published' && (
            <Button
              size="sm"
              onClick={() => router.push(`/dashboard/operations/forms/${formId}?mode=fill`)}
            >
              {t('webWork.forms.fillForm')}
            </Button>
          )}
          {!isDeletedView && canEditForms && form.status !== 'archived' && (
            <>
              <Button
                size="sm"
                variant="default"
                leftSection={<IconPencil size={14} />}
                onClick={() => router.push(`/dashboard/operations/forms/builder?id=${formId}`)}
              >
                {t('app.edit')}
              </Button>
              <Button
                size="sm"
                variant="light"
                color="danger"
                leftSection={<IconArchive size={14} />}
                onClick={handleArchive}
              >
                {t('webWork.forms.archive')}
              </Button>
            </>
          )}
        </Group>
      </Group>

      {canViewAllRecords && !fillMode && !isDeletedView && (
        <OpsFormDataHealth formId={formId} open={searchParams.get('health') === '1'} />
      )}

      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          <Tabs.Tab value="submissions">
            {t('webWork.forms.submissionsCount', { n: submissions?.total ?? 0 })}
          </Tabs.Tab>
          {canManage && (
            <Tabs.Tab value="history" leftSection={<IconHistory size={14} />}>
              {t('webWork.forms.editHistory')}
            </Tabs.Tab>
          )}
        </Tabs.List>

        <Tabs.Panel value="submissions" pt="md">
          {canViewAllRecords && (
            <Group justify="flex-end" mb="sm">
              <Button
                size="xs"
                variant="light"
                leftSection={<IconDownload size={14} />}
                loading={exporting}
                onClick={handleExportExcel}
              >
                {t('webWork.forms.exportExcel')}
              </Button>
            </Group>
          )}
          <Group mb="sm" align="flex-end" wrap="wrap">
            <Select
              label={t('webWork.forms.searchIn')}
              data={searchChoices}
              value={activeSearchField}
              onChange={(value) => {
                setSearchField(value);
                setPage(1);
              }}
              searchable
              allowDeselect={false}
              w={220}
              disabled={!searchChoices.length}
            />
            <TextInput
              label={t('app.search')}
              placeholder={t('webWork.forms.searchColumnHint')}
              leftSection={<IconSearch size={16} />}
              value={searchInput}
              onChange={(e) => setSearchInput(e.currentTarget.value)}
              disabled={!activeSearchField}
              style={{ flex: 1, minWidth: 220 }}
            />
          </Group>
          <Card withBorder p="0">
            <Table.ScrollContainer minWidth={700}>
            <Table striped highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>#</Table.Th>
                  <Table.Th style={{ cursor: 'pointer' }} onClick={() => toggleSort('submittedBy')}>
                    {t('webWork.forms.submittedBy')}{sortMark('submittedBy')}
                  </Table.Th>
                  <Table.Th style={{ cursor: 'pointer' }} onClick={() => toggleSort('createdAt')}>
                    {t('webWork.forms.timestamp')}{sortMark('createdAt')}
                  </Table.Th>
                  {answerFields.map((f) => (
                    <Table.Th key={f.key} style={{ cursor: 'pointer' }} onClick={() => toggleSort(f.key)}>
                      {(f.label || f.key) + sortMark(f.key)}
                    </Table.Th>
                  ))}
                  <Table.Th w={40} />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {(submissions?.data ?? []).map((sub, idx) => (
                  <Table.Tr key={sub.id}>
                    <Table.Td>{(page - 1) * 25 + idx + 1}</Table.Td>
                    <Table.Td>
                      <Text size="sm">{sub.submitterName || t('app.unknown')}</Text>
                      <Text size="xs" c="dimmed">{sub.submitterEmail}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{formatAmPmDateTime(sub.createdAt)}</Text>
                      {isSlipEdited(sub) && (
                        <Badge size="xs" variant="light" mt={4}>
                          {t('webWork.forms.edited')}
                        </Badge>
                      )}
                    </Table.Td>
                    {answerFields.map((f) => (
                      <Table.Td key={f.key} style={{ maxWidth: 420, whiteSpace: 'pre-wrap' }}>
                        {isRepeatableGroup(f) ? (
                          <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
                            {formatRepeatGroupCell(f, sub.payload, sub.formSnapshot, t)}
                          </Text>
                        ) : isSubformField(f) ? (
                          <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
                            {formatSubformCell(sub.payload[f.key], t)}
                          </Text>
                        ) : (
                          (() => {
                            const stored = readStoredAnswer(f, sub.payload, sub.formSnapshot);
                            return isNumericFieldType(f.type)
                              ? formatNumberWithUnit(stored.value, stored.unitValue, f.unit)
                              : formatCell(stored.value, t);
                          })()
                        )}
                      </Table.Td>
                    ))}
                    <Table.Td>
                      <Group gap={4} wrap="nowrap">
                        <Tooltip label={t('webWork.forms.viewSnapshot')}>
                          <ActionIcon variant="subtle" onClick={() => setViewSub(sub)}>
                            <IconEye size={16} />
                          </ActionIcon>
                        </Tooltip>
                        {(canEditAnyEntry || sub.submittedBy === myUserId) && (
                          <Tooltip label={t('app.edit')}>
                            <ActionIcon
                              variant="subtle"
                              onClick={() =>
                                router.push(
                                  `/dashboard/operations/forms/${formId}?mode=fill&edit=${sub.id}`,
                                )
                              }
                            >
                              <IconPencil size={16} />
                            </ActionIcon>
                          </Tooltip>
                        )}
                        {canManage && (
                          <Tooltip label={t('webWork.forms.removeFromList')}>
                            <ActionIcon variant="subtle" color="danger" onClick={() => setDeleteSub(sub)}>
                              <IconTrash size={16} />
                            </ActionIcon>
                          </Tooltip>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
                {(submissions?.data ?? []).length === 0 && (
                  <Table.Tr>
                    <Table.Td colSpan={4 + answerFields.length}>
                      <Center py="xl">
                        <Text c="dimmed">
                          {searchQ ? t('webWork.forms.noSearchEntry') : t('webWork.forms.noSubmissions')}
                        </Text>
                      </Center>
                    </Table.Td>
                  </Table.Tr>
                )}
              </Table.Tbody>
            </Table>
            </Table.ScrollContainer>
          </Card>
          {totalPages > 1 && (
            <Group justify="center" mt="md">
              <Pagination total={totalPages} value={page} onChange={setPage} />
            </Group>
          )}
        </Tabs.Panel>

        {canManage && (
          <Tabs.Panel value="history" pt="md">
            <Card withBorder p="lg">
              <Stack gap="sm">
                {(events ?? []).map((ev) => (
                  <Group key={ev.id} gap="sm" wrap="nowrap" align="flex-start">
                    <ThemeIcon size={24} radius="xl" variant="light" color={ev.event === 'deleted' ? 'danger' : 'info'}>
                      {EVENT_ICONS[ev.event] ?? <IconHistory size={14} />}
                    </ThemeIcon>
                    <div>
                      <Text size="sm" fw={500}>
                        {eventLabels[ev.event] ?? ev.event}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {ev.actorName || t('webWork.forms.system')} · {formatAmPmDateTime(ev.createdAt)}
                      </Text>
                      {ev.event === 'updated' &&
                        describeFormChanges(ev.changes ?? {}, t).map((line, i) => (
                          <Text key={i} size="xs" mt={2}>
                            • {line}
                          </Text>
                        ))}
                      {(ev.event === 'submission_edited' ||
                        ev.event === 'submission_removed' ||
                        ev.event === 'submission_restored' ||
                        ev.event === 'submission_deleted') &&
                        describeSubmissionChangeLines(ev.changes ?? {}, t).map((line, i) => (
                          <Text key={i} size="xs" mt={2}>
                            • {line}
                          </Text>
                        ))}
                      {ev.event === 'submission_removed' && typeof ev.changes?.submissionId === 'string' && (
                        <Button
                          size="xs"
                          variant="light"
                          mt={6}
                          onClick={() => handleRestoreSubmission(String(ev.changes.submissionId))}
                        >
                          {t('webWork.forms.restoreToList')}
                        </Button>
                      )}
                      {ev.event === 'deleted' && (
                        <Text size="xs" mt={2}>
                          {t('webWork.forms.submissionsKept', { n: String(ev.changes?.submissionsCount ?? '—') })}
                        </Text>
                      )}
                    </div>
                  </Group>
                ))}
                {(events ?? []).length === 0 && (
                  <Text c="dimmed" size="sm">
                    {t('webWork.forms.noHistory')}
                  </Text>
                )}
              </Stack>
            </Card>
          </Tabs.Panel>
        )}
      </Tabs>

      <Modal
        opened={!!viewSub}
        onClose={() => setViewSub(null)}
        title={
          viewSub ? (
            <div>
              <Text fw={600}>{t('webWork.forms.submissionBy', { name: viewSub.submitterName || t('app.unknown') })}</Text>
              <Text size="xs" c="dimmed">
                {formatAmPmDateTime(viewSub.createdAt)} · {t('webWork.forms.originalSnapshot')}
              </Text>
            </div>
          ) : (
            t('webWork.forms.submission')
          )
        }
        size="lg"
        styles={{ body: { maxHeight: '70vh', overflow: 'auto' } }}
      >
        {viewSub && (
          <ScrollArea.Autosize mah="70vh">
            <OpsDynamicForm
              fields={ensureFieldCids(viewSub.formSnapshot ?? [])}
              values={viewSub.payload}
              onChange={() => undefined}
              disabled
              mediaContextId={formId}
            />
          </ScrollArea.Autosize>
        )}
      </Modal>

      <Modal
        opened={!!deleteSub}
        onClose={() => setDeleteSub(null)}
        title={t('webWork.forms.hideEntryQ')}
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            <strong>{deleteSub?.submitterName || t('app.unknown')}</strong> —{' '}
            {t('webWork.forms.hideEntryBody', { when: deleteSub ? formatAmPmDateTime(deleteSub.createdAt) : '' })}
          </Text>
          <Group justify="flex-end">
            <Button variant="subtle" onClick={() => setDeleteSub(null)}>
              {t('app.cancel')}
            </Button>
            <Button color="danger" loading={deletingSub} onClick={handleDeleteSubmission}>
              {t('app.remove')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

export default function FormDetailPage() {
  return (
    <Suspense
      fallback={
        <Center h={300}>
          <Loader />
        </Center>
      }
    >
      <FormDetailInner />
    </Suspense>
  );
}
