'use client';

import {
  ActionIcon,
  Badge,
  Button,
  Divider,
  Group,
  MultiSelect,
  NumberInput,
  Paper,
  Rating,
  ScrollArea,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { DateInput, DateTimePicker } from '@mantine/dates';
import { TIME_PICKER_NO_KEYBOARD } from '@/utils/native-date-input';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  collectPushToSubform,
  collectRepeatableGroupFields,
  collectSubformFields,
  collectAllFieldKeys,
  collectAnswerLeaves,
  filterAssigneeMembers,
  evaluateShowIf,
  isDisplayFieldType,
  uniqueSelectData,
  lookupSelectionId,
  lookupQuickAddValue,
  formatLookupStoredValue,
  displayPushValue,
  presetPieceBlockNumber,
  parseNumericUnits,
  numericUnitAnswerKey,
  repeatFieldKey,
  gridCellKey,
  type OpsFieldDefinition,
  type OpsFileRef,
  type ShowIfEvalOpts,
} from './ops-field-types';
import {
  buildUnitCatalog,
  evaluateFormula,
  orderFormulaFields,
  replaceFormulaKeysWithLabels,
  type FormulaEval,
  type FormulaRowScope,
  type FormulaUnitCatalog,
} from './ops-formula';
import { autoFillChanges } from './ops-auto-fill';
import { consumePayloadKey } from './ops-earlier-values';
import { OpsFileAttachments } from './OpsFileAttachments';
import {
  callingCodeSelectData,
  composeOpsPhone,
  splitOpsPhone,
} from '@/utils/phone-country';
import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { OperationsService, OpsFormsService } from '@/services/operations.service';
import { TeamService } from '@/services/team.service';
import { useAuthStore } from '@/store/auth.store';
import { Z } from '@/theme/layers';
import { useT } from '@/i18n/app';

export type OpsFormValues = Record<string, unknown>;

const OTHER_OPTION = '__other__';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function currentTimeHm(): string {
  const d = new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Mantine 9 DateTimePicker value is a `YYYY-MM-DD HH:mm` string, not a Date. */
function datetimeToPickerValue(raw: unknown): string | null {
  if (raw == null || raw === '') return null;
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function datetimeFromPickerValue(raw: string | null | undefined): string {
  if (!raw) return '';
  const normalized = raw.includes('T') ? raw : raw.trim().replace(' ', 'T');
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? raw : d.toISOString();
}

type FormFlags = {
  selectOther: boolean;
  groupInherit: boolean;
  addNewLabel: boolean;
  formulaFields: boolean;
  tristateBoolean: boolean;
  datetimeFields: boolean;
};

const EMPTY_FLAGS: FormFlags = {
  selectOther: false,
  groupInherit: false,
  addNewLabel: false,
  formulaFields: false,
  tristateBoolean: false,
  datetimeFields: false,
};

const FormRuntimeContext = createContext<{
  flags: FormFlags;
  showIf?: ShowIfEvalOpts;
  formId?: string;
  exceptSubmissionId?: string;
  values: OpsFormValues;
  uniqueKeys: string[];
  uniquePeerPayloads: OpsFormValues[];
  parentFormFields: OpsFieldDefinition[];
  definedKeys: Set<string>;
  /** Live formula results by answer key (slot keys for repeat rows). */
  formulaResults?: Map<string, FormulaEval>;
}>({
  flags: EMPTY_FLAGS,
  values: {},
  uniqueKeys: [],
  uniquePeerPayloads: [],
  parentFormFields: [],
  definedKeys: new Set(),
});

interface OpsDynamicFormProps {
  fields: OpsFieldDefinition[];
  values: OpsFormValues;
  onChange: (key: string, value: unknown) => void;
  disabled?: boolean;
  memberOptions?: { value: string; label: string; role?: string }[];
  mediaContextId?: string;
  /** Standalone Operations Form (not a flow stage). */
  standaloneForm?: boolean;
  formId?: string;
  /** Editing this slip: unique checks ignore it. */
  exceptSubmissionId?: string;
  /** Other subform rows on this fill — same unique value is also a conflict. */
  uniquePeerPayloads?: OpsFormValues[];
  /** Field key → source stage label. Those controls are read-only. */
  lockedKeys?: Record<string, string>;
  /** Earlier-stage saved values. Used only when cross-stage show-if is on. */
  priorValues?: Record<string, unknown>;
  /** Tracked quantity fields to allocate when splitting. Empty when the flag is off. */
  quantitySplits?: Array<{ key: string; label: string; remaining?: number }>;
  fanOutCountKey?: string;
  /** When this form is a subform row: the parent entry's answers, for `{parent.key}`. */
  parentValues?: OpsFormValues;
}

export { repeatFieldKey };

/** Values key holding the live count for a manual-repeat group. */
function manualRepeatCountKey(groupKey: string): string {
  return `__repeat_${groupKey}`;
}

/** Count for a repeatable group: from a number field, manual counter, or inferred from saved slot keys. */
export function groupRepeatCount(field: OpsFieldDefinition, values: OpsFormValues): number {
  const cap = field.repeatMax ?? 50;
  let n = 0;
  if (field.repeatMode === 'manual') {
    n = Number(values[manualRepeatCountKey(field.key)]) || 0;
  } else if (field.repeatFromField) {
    n = Number(values[field.repeatFromField]) || 0;
  }
  n = Math.min(Math.max(n, 0), cap);
  if (n > 0) return n;
  let maxSlot = 0;
  for (const child of field.fields ?? []) {
    for (let i = 1; i <= cap; i++) {
      const key = repeatFieldKey(child.key, 'next_assignee_', i);
      const v = values[key];
      if (v !== undefined && v !== null && v !== '') maxSlot = Math.max(maxSlot, i);
    }
  }
  return maxSlot;
}

function followUpPushPairs(
  sourceField: OpsFieldDefinition | undefined,
  childField: OpsFieldDefinition | undefined,
): Array<{ sourceKey: string; childKey: string }> {
  const srcFollows = (sourceField?.fields ?? []).filter((f) => f?.key && !isDisplayFieldType(f.type));
  const childFollows = (childField?.fields ?? []).filter((f) => f?.key && !isDisplayFieldType(f.type));
  if (!srcFollows.length || !childFollows.length) return [];
  const pairs: Array<{ sourceKey: string; childKey: string }> = [];
  const used = new Set<string>();
  for (const sf of srcFollows) {
    const byKey = childFollows.find((c) => c.key === sf.key);
    if (byKey) {
      pairs.push({ sourceKey: sf.key, childKey: byKey.key });
      used.add(byKey.key);
      continue;
    }
    const byShow = childFollows.find(
      (c) =>
        !used.has(c.key) &&
        (c.type === 'text' || c.type === 'textarea') &&
        (sf.type === 'text' || sf.type === 'textarea') &&
        String(c.showIf?.value ?? '') === String(sf.showIf?.value ?? ''),
    );
    if (byShow) {
      pairs.push({ sourceKey: sf.key, childKey: byShow.key });
      used.add(byShow.key);
    }
  }
  const sTexts = srcFollows.filter((c) => c.type === 'text' || c.type === 'textarea');
  const cTexts = childFollows.filter((c) => c.type === 'text' || c.type === 'textarea');
  const n = Math.min(sTexts.length, cTexts.length);
  for (let i = 0; i < n; i++) {
    if (pairs.some((p) => p.childKey === cTexts[i].key || p.sourceKey === sTexts[i].key)) continue;
    pairs.push({ sourceKey: sTexts[i].key, childKey: cTexts[i].key });
  }
  return pairs;
}

function rootPushSourceFields(fields: OpsFieldDefinition[] | undefined): OpsFieldDefinition[] {
  const out: OpsFieldDefinition[] = [];
  for (const field of fields ?? []) {
    if (field.type === 'group' || field.type === 'subform' || field.type === 'grid') continue;
    if (isDisplayFieldType(field.type) || !field.key) continue;
    out.push(field);
  }
  return out;
}

function pushJobsForRepeatGroup(
  parentFields: OpsFieldDefinition[],
  group: OpsFieldDefinition,
): Array<{ sourceKey: string; destTemplateKey: string }> {
  const jobs: Array<{ sourceKey: string; destTemplateKey: string }> = [];
  const seen = new Set<string>();
  const add = (sourceKey: string, destTemplateKey: string) => {
    const id = `${sourceKey}=>${destTemplateKey}`;
    if (!sourceKey || !destTemplateKey || seen.has(id)) return;
    seen.add(id);
    jobs.push({ sourceKey, destTemplateKey });
  };
  for (const link of collectPushToSubform(parentFields)) {
    if (link.subformKey === group.key) add(link.sourceKey, link.childFieldKey);
  }
  for (const src of rootPushSourceFields(parentFields)) {
    const child = (group.fields ?? []).find(
      (item) =>
        item.key.toLowerCase() === src.key.toLowerCase() ||
        (item.label && src.label && item.label.trim().toLowerCase() === src.label.trim().toLowerCase()),
    );
    if (child) add(src.key, child.key);
  }
  const extras: Array<{ sourceKey: string; destTemplateKey: string }> = [];
  for (const job of jobs) {
    const sourceField = findFieldByKey(parentFields, job.sourceKey);
    const childField = (group.fields ?? []).find((item) => item.key === job.destTemplateKey);
    for (const pair of followUpPushPairs(sourceField, childField)) {
      extras.push({ sourceKey: pair.sourceKey, destTemplateKey: pair.childKey });
    }
  }
  for (const extra of extras) add(extra.sourceKey, extra.destTemplateKey);
  return jobs;
}

function slotFieldWithFollowUps(
  child: OpsFieldDefinition,
  slot: number,
  assigneePrefix: string,
): OpsFieldDefinition {
  const slotKey = repeatFieldKey(child.key, assigneePrefix, slot);
  return {
    ...child,
    key: slotKey,
    label: `${child.label} (${slot})`,
    fields: (child.fields ?? []).map((fu) => ({
      ...fu,
      key: repeatFieldKey(fu.key, assigneePrefix, slot),
      showIf: fu.showIf?.field
        ? {
            ...fu.showIf,
            field:
              fu.showIf.field === child.key ||
              fu.showIf.field.toLowerCase() === child.key.toLowerCase()
                ? slotKey
                : fu.showIf.field,
          }
        : fu.showIf,
    })),
  };
}

function inheritSourceForChild(group: OpsFieldDefinition, child: OpsFieldDefinition): string | undefined {
  if (child.inheritFromKey?.trim()) return child.inheritFromKey.trim();
  const src = group.inheritFromKey?.trim();
  if (!src) return undefined;
  if (child.key === src) return src;
  const hasNamedChild = (group.fields ?? []).some((c) => c.key === src);
  if (hasNamedChild) return undefined;
  const first = (group.fields ?? []).find((c) => c?.key && (c.type === 'select' || c.type === 'text'));
  if (first?.key === child.key) return src;
  return undefined;
}

function seedInheritedSlot(
  group: OpsFieldDefinition,
  slot: number,
  values: OpsFormValues,
  onChange: (key: string, value: unknown) => void,
  assigneePrefix = 'next_assignee_',
) {
  for (const child of group.fields ?? []) {
    const src = inheritSourceForChild(group, child);
    if (!src) continue;
    const dest = repeatFieldKey(child.key, assigneePrefix, slot);
    const cur = values[dest];
    if (cur !== undefined && cur !== null && cur !== '') continue;
    const srcVal = displayPushValue(values[src]);
    if (srcVal === undefined || srcVal === null || srcVal === '') continue;
    onChange(dest, srcVal);
  }
}

function uniqueTemplateKey(field: OpsFieldDefinition, definedKeys?: Set<string>): string {
  if (definedKeys?.has(field.key)) return field.key;
  return field.key.replace(/_\d+$/, '');
}

function uniquePayloadKeyIsSlot(
  templateKey: string,
  payloadKey: string,
  definedKeys?: Set<string>,
): boolean {
  if (payloadKey !== templateKey && definedKeys?.has(payloadKey)) return false;
  const prefix = `${templateKey}_`;
  if (!payloadKey.startsWith(prefix)) return false;
  return /^\d+$/.test(payloadKey.slice(prefix.length));
}

function findFieldByKey(
  fields: OpsFieldDefinition[] | undefined,
  key: string,
): OpsFieldDefinition | undefined {
  for (const field of fields ?? []) {
    if (field.key === key) return field;
    const inner = findFieldByKey(field.fields, key);
    if (inner) return inner;
  }
  return undefined;
}

function resolveSelectSource(
  field: OpsFieldDefinition,
  parentFormFields: OpsFieldDefinition[],
): OpsFieldDefinition | undefined {
  const definedKeys = collectAllFieldKeys(parentFormFields);
  const template = uniqueTemplateKey(field, definedKeys);
  const pushHit = collectPushToSubform(parentFormFields).find(
    (link) => link.childFieldKey === template,
  );
  if (pushHit) {
    const src = findFieldByKey(parentFormFields, pushHit.sourceKey);
    if (src?.type === 'select') return src;
  }
  for (const group of collectRepeatableGroupFields(parentFormFields)) {
    const child = (group.fields ?? []).find((item) => item.key === template);
    if (!child) continue;
    const srcKey = inheritSourceForChild(group, child);
    if (!srcKey) continue;
    const src = findFieldByKey(parentFormFields, srcKey);
    if (src?.type === 'select') return src;
  }
  if (field.type === 'select') return field;
  return undefined;
}

function liveSelectOptions(
  base: string[] | undefined,
  values: OpsFormValues,
  templateKeys: string[],
  excludeKeys: string[] = [],
  definedKeys?: Set<string>,
): string[] {
  const out: string[] = [];
  const add = (raw: unknown) => {
    const shown = displayPushValue(raw);
    if (typeof shown !== 'string') return;
    const next = shown.trim();
    if (!next || next === OTHER_OPTION) return;
    if (!out.some((opt) => opt.toLowerCase() === next.toLowerCase())) out.push(next);
  };
  for (const opt of base ?? []) add(opt);
  const skip = new Set(excludeKeys);
  for (const [key, raw] of Object.entries(values)) {
    if (skip.has(key)) continue;
    if (
      templateKeys.some(
        (t) => key === t || uniquePayloadKeyIsSlot(t, key, definedKeys),
      )
    ) {
      add(raw);
    }
  }
  return out;
}

function uniqueSlotKeyMatches(
  templateKey: string,
  payloadKey: string,
  currentKey: string,
  definedKeys?: Set<string>,
): boolean {
  const currentIsSlot = uniquePayloadKeyIsSlot(templateKey, currentKey, definedKeys);
  const otherIsSlot = uniquePayloadKeyIsSlot(templateKey, payloadKey, definedKeys);
  if (currentIsSlot) return otherIsSlot;
  return payloadKey === templateKey;
}

function normalizeUniqueClient(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return '';
  if (typeof raw === 'object') return lookupSelectionId(raw).trim().toLowerCase();
  return String(raw).trim().toLowerCase();
}

function collectUniqueTemplateKeys(
  fields: OpsFieldDefinition[] | undefined,
  out: string[] = [],
): string[] {
  for (const field of fields ?? []) {
    if (field.unique && field.type !== 'lookup' && field.key && !out.includes(field.key)) {
      out.push(field.key);
    }
    if (field.fields?.length) collectUniqueTemplateKeys(field.fields, out);
  }
  return out;
}

const FORM_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function useTypedUniqueError(
  field: OpsFieldDefinition,
  value: unknown,
  mediaContextId?: string,
) {
  const { t } = useT();
  const { formId, exceptSubmissionId, values, uniquePeerPayloads, definedKeys } =
    useContext(FormRuntimeContext);
  const resolvedFormId =
    formId || (mediaContextId && FORM_ID_RE.test(mediaContextId) ? mediaContextId : undefined);
  const template = uniqueTemplateKey(field, definedKeys);
  const uniqueOn = field.type !== 'lookup' && Boolean(field.unique);
  const [debounced, setDebounced] = useState('');
  const norm = normalizeUniqueClient(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(norm), 200);
    return () => clearTimeout(t);
  }, [norm]);
  const local =
    !!norm &&
    (Object.entries(values).some(
      ([key, other]) =>
        key !== field.key &&
        uniqueSlotKeyMatches(template, key, field.key, definedKeys) &&
        normalizeUniqueClient(other) === norm,
    ) ||
      uniquePeerPayloads.some(
        (peer) =>
          normalizeUniqueClient(peer[field.key]) === norm ||
          normalizeUniqueClient(peer[template]) === norm,
      ));
  const { data } = useQuery({
    queryKey: [
      'ops-unique-taken',
      resolvedFormId,
      template,
      debounced,
      exceptSubmissionId ?? '',
    ],
    queryFn: () =>
      OpsFormsService.checkUniqueTaken(
        resolvedFormId!,
        template,
        debounced,
        exceptSubmissionId,
      ),
    enabled: !!resolvedFormId && !!debounced && !local && uniqueOn,
    retry: false,
  });
  if (!uniqueOn || !norm) return undefined;
  if (local || data?.taken) return t('webWork.opsForm.alreadyInUse', { label: field.label });
  return undefined;
}

/** Select value for an entry the worker typed because the list did not have it. */
const QUICK_ADD_PREFIX = '__quick_add__:';

/** Lookup to Leadhood's own records (vendors, customers, stock items). */
function RecordLookupControl({
  field,
  label,
  description,
  value,
  onChange,
  disabled,
}: {
  field: OpsFieldDefinition;
  label: React.ReactNode;
  description?: React.ReactNode;
  value: unknown;
  onChange: (key: string, value: unknown) => void;
  disabled?: boolean;
}) {
  const { t } = useT();
  const kind = field.referenceKind as 'vendor' | 'lead' | 'stock_item';
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const { data } = useQuery({
    queryKey: ['ops-record-lookup', kind, debounced],
    queryFn: () => OpsFormsService.listRecordLookupOptions(kind, debounced),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const current = lookupSelectionId(value);
  const storedLabel = String(displayPushValue(value) ?? '');
  const options = (data?.data ?? []).map((o) => ({ value: o.id, label: o.label }));
  if (current && !options.some((o) => o.value === current)) {
    options.unshift({ value: current, label: storedLabel && storedLabel !== current ? storedLabel : current });
  }
  return (
    <Select
      label={label}
      description={description}
      placeholder={t(`webWork.opsForm.lookupSource.${kind}Pick`)}
      data={options}
      value={current || null}
      onChange={(v) => onChange(field.key, v ?? '')}
      searchable
      searchValue={search}
      onSearchChange={setSearch}
      filter={({ options: list }) => list}
      clearable={!field.required}
      required={field.required}
      disabled={disabled}
      nothingFoundMessage={t('webWork.opsForm.noMatches')}
    />
  );
}

function LookupControl({
  field,
  value,
  onChange,
  disabled,
  locked = false,
}: {
  field: OpsFieldDefinition;
  value: unknown;
  onChange: (key: string, value: unknown) => void;
  disabled?: boolean;
  /** Filled by the system: no filter, count, size boxes or pick hint. */
  locked?: boolean;
}) {
  const { t } = useT();
  const refId = field.referenceFormId;
  const { data: flags, isFetched: flagsFetched, isError: flagsError } = useQuery({
    queryKey: ['ops-forms-flags'],
    queryFn: () => OpsFormsService.getFlags(),
    staleTime: 60_000,
    retry: false,
  });
  const runtime = useContext(FormRuntimeContext);
  const pullOn = flags?.lookup === true && flags?.lookupAnswerPull === true;
  const labelKey = pullOn ? field.pullAnswerFromKey : undefined;
  const fillSources = Object.values(field.lookupFillMap ?? {}).map((k) => k.trim()).filter(Boolean);
  const extraLabelKeys = [
    ...new Set([...(pullOn ? field.lookupLabelKeys ?? [] : []), ...fillSources]),
  ];
  const extraKey = extraLabelKeys.join(',');
  const hideUsed = field.unique === true && !!runtime.formId;
  const myRole = useAuthStore((s) => s.userProfile?.role);
  const canQuickAdd =
    field.lookupQuickAdd?.managersOnly !== true ||
    ['owner', 'admin', 'manager', 'super_admin'].includes(String(myRole ?? ''));
  const quickAddOn =
    field.lookupQuickAdd?.enabled === true && !!field.pullAnswerFromKey && canQuickAdd;
  const searchOn = field.lookupSearch === true || quickAddOn;
  const filterKey = field.lookupFilterKey?.trim() || '';
  const sizeKeys = (field.lookupSizeKeys ?? []).map((k) => k.trim()).filter(Boolean);
  const showCount = field.lookupShowCount === true && !locked;
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filterValue, setFilterValue] = useState('');
  const [sizeMinText, setSizeMinText] = useState<Record<string, string>>({});
  const [debouncedSizeMins, setDebouncedSizeMins] = useState<{ key: string; min: number }[]>([]);
  const [pinned, setPinned] = useState<{
    id: string;
    label: string;
    shownAnswers: { key: string; label: string; value: string }[];
  } | null>(null);
  useEffect(() => {
    const saved = String(runtime.values?.[`${field.key}__filter`] ?? '').trim();
    if (saved) setFilterValue(saved);
  }, [field.key, runtime.values?.[`${field.key}__filter`]]);
  useEffect(() => {
    if (!searchOn) {
      setDebouncedSearch('');
      return;
    }
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search, searchOn]);
  useEffect(() => {
    const next = sizeKeys
      .map((key) => {
        const min = Number(String(sizeMinText[key] ?? '').trim());
        return Number.isFinite(min) && min > 0 ? { key, min } : null;
      })
      .filter((item): item is { key: string; min: number } => !!item);
    const t = setTimeout(() => setDebouncedSizeMins(next), 250);
    return () => clearTimeout(t);
  }, [sizeKeys.join(','), JSON.stringify(sizeMinText)]);
  const { data: refForm } = useQuery({
    queryKey: ['ops-form', refId],
    queryFn: () => OpsFormsService.getForm(refId!),
    enabled: !!refId && (!!filterKey || sizeKeys.length > 0),
    staleTime: 60_000,
    retry: false,
  });
  const { data: filterValues } = useQuery({
    queryKey: ['ops-lookup-filter-values', refId, filterKey],
    queryFn: () => OpsFormsService.listLookupFilterValues(refId!, filterKey),
    enabled: !!refId && !!filterKey && (flagsFetched || flagsError),
    staleTime: 15_000,
    retry: false,
  });
  const browseExtra = {
    ...(pullOn || fillSources.length
      ? { labelKey, extraLabelKeys: extraLabelKeys.length ? extraLabelKeys : undefined }
      : {}),
    ...(hideUsed
      ? {
          usedOnFormId: runtime.formId,
          usedFieldKey: uniqueTemplateKey(field, runtime.definedKeys),
          exceptSubmissionId: runtime.exceptSubmissionId,
        }
      : {}),
    ...(filterKey ? { filterKey, filterValue: filterValue || undefined } : {}),
    ...(debouncedSizeMins.length ? { sizeMins: debouncedSizeMins } : {}),
  };
  const searchViaApi = searchOn && !filterKey;
  const { data, isError } = useQuery({
    queryKey: [
      'ops-lookup-options',
      refId,
      pullOn ? (labelKey ?? '') : 'legacy',
      extraKey,
      hideUsed ? runtime.formId : '',
      hideUsed ? uniqueTemplateKey(field, runtime.definedKeys) : '',
      hideUsed ? (runtime.exceptSubmissionId ?? '') : '',
      searchViaApi ? debouncedSearch : '',
      filterKey,
      filterValue,
      JSON.stringify(debouncedSizeMins),
    ],
    queryFn: () =>
      OpsFormsService.listLookupOptions(refId!, searchViaApi ? debouncedSearch : '', browseExtra),
    enabled: !!refId && (flagsFetched || flagsError),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const stored = formatLookupStoredValue(value, t);
  const current = lookupSelectionId(value);
  const { data: selectedLookup } = useQuery({
    queryKey: [
      'ops-lookup-selected',
      refId,
      current,
      pullOn ? (labelKey ?? '') : 'legacy',
      extraKey,
    ],
    queryFn: () =>
      OpsFormsService.listLookupOptions(refId!, current, {
        ...(pullOn ? { labelKey, extraLabelKeys } : {}),
      }),
    enabled: !!refId && !!current && (flagsFetched || flagsError),
    retry: false,
    staleTime: 30_000,
  });
  useEffect(() => {
    if (!current) {
      setPinned(null);
      return;
    }
    const row =
      (data?.data ?? []).find((item) => item.id === current) ||
      (selectedLookup?.data ?? []).find((item) => item.id === current);
    if (!row) return;
    setPinned({
      id: row.id,
      label: row.label,
      shownAnswers: row.shownAnswers ?? [],
    });
    // A split lookup filled with only the entry's id (a task's own block, a
    // record link) gets the block number the worker sees, saved the way a pick
    // saves it, so its pieces become "<block no>-A", never blank or "<id>-A".
    if (field.lookupSpawnPieces) {
      const shown = String(displayPushValue(value) ?? '').trim();
      const label = String(row.label ?? '').trim();
      const isId = (s: string) => /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(s);
      if ((!shown || isId(shown)) && label && !isId(label)) {
        onChange(field.key, { submissionId: row.id, value: label, pullStatus: 'ok' });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, data, selectedLookup]);
  const shownAnswers =
    (pinned?.id === current ? pinned.shownAnswers : undefined) ??
    (data?.data ?? []).find((row) => row.id === current)?.shownAnswers ??
    [];
  const extraPreview =
    extraLabelKeys?.length && shownAnswers.length ? (
      <SimpleGrid cols={{ base: 1, sm: Math.min(shownAnswers.length, 3) }} spacing="xs">
        {shownAnswers.map((item) => (
          <Paper key={item.key} withBorder p="xs" radius="md">
            <Text size="xs" c="dimmed">
              {item.label}
            </Text>
            <Text size="sm" fw={500}>
              {item.value || '—'}
            </Text>
          </Paper>
        ))}
      </SimpleGrid>
    ) : null;
  const refLabels: Record<string, string> = {};
  const walkLabels = (list?: OpsFieldDefinition[]) => {
    for (const item of list ?? []) {
      if (item.key) refLabels[item.key] = item.label?.trim() || item.key;
      walkLabels(item.fields);
    }
  };
  walkLabels(refForm?.fields);
  const needsFilterFirst = Boolean(filterKey && !filterValue && !locked);
  const matchingTotal = data?.total ?? (data?.data ?? []).length;
  if (!refId) {
    return (
      <Text size="sm" c="dimmed">
        {t('webWork.opsForm.noLookupForm')}
      </Text>
    );
  }
  if (disabled && stored) {
    return (
      <Stack gap={8}>
        <Text size="sm" fw={500}>
          {field.unit ? `${field.label} (${field.unit})` : field.label}
        </Text>
        <Text size="sm">{stored}</Text>
        {extraPreview}
      </Stack>
    );
  }
  if (isError) {
    return (
      <Stack gap={4}>
        <Text size="sm" c="dimmed">
          {t('webWork.opsForm.lookupLoadFailed')}
        </Text>
        {stored ? (
          <Text size="sm" c="warning">
            {stored}
          </Text>
        ) : null}
      </Stack>
    );
  }
  const options = [...(data?.data ?? [])]
    .sort((a, b) => {
      const tb = Date.parse(String(b.createdAt ?? '')) || 0;
      const ta = Date.parse(String(a.createdAt ?? '')) || 0;
      return tb - ta;
    })
    .filter((row) => {
      if (!hideUsed) return true;
      if (row.id === current) return true;
      const takenHere = Object.entries(runtime.values).some(
        ([key, other]) =>
          key !== field.key &&
          uniqueSlotKeyMatches(
            uniqueTemplateKey(field, runtime.definedKeys),
            key,
            field.key,
            runtime.definedKeys,
          ) &&
          lookupSelectionId(other).toLowerCase() === row.id.toLowerCase(),
      );
      return !takenHere;
    })
    .map((row) => ({ value: row.id, label: row.label }));
  if (current && pinned?.id === current && !options.some((o) => o.value === current)) {
    options.push({ value: pinned.id, label: pinned.label });
  }
  const pickedNew = lookupQuickAddValue(value);
  const typed = search.trim().replace(/\s+/g, ' ');
  const typedKey = typed.toLowerCase();
  // Offer "add" only when no listed entry carries the typed text as a whole word.
  const typedListed = (data?.data ?? []).some((row) =>
    row.label
      .toLowerCase()
      .split(/[\s—·,|]+/)
      .includes(typedKey),
  );
  const quickTexts = quickAddOn
    ? [...new Set([pickedNew, typed && !typedListed && !needsFilterFirst ? typed : ''].filter(Boolean))]
    : [];
  const quickLabel = (text: string) =>
    text === pickedNew
      ? t('webWork.opsForm.quickAddPicked', { text })
      : t('webWork.opsForm.quickAddOffer', { text });
  for (const text of quickTexts) {
    options.push({ value: `${QUICK_ADD_PREFIX}${text}`, label: quickLabel(text) });
  }
  const withCurrent = uniqueSelectData(options);
  return (
    <Stack gap={8}>
      {filterKey && !locked ? (
        <Select
          label={refLabels[filterKey] || filterKey}
          description={t('webWork.opsForm.filterFirstHint')}
          data={(filterValues?.values ?? []).map((row) => ({
            value: row.value,
            label: showCount ? `${row.value} (${row.count})` : row.value,
          }))}
          value={filterValue || null}
          onChange={(v) => {
            const next = v ?? '';
            setFilterValue(next);
            setPinned(null);
            if (searchOn) setSearch('');
            onChange(`${field.key}__filter`, next);
            if (current) onChange(field.key, '');
          }}
          disabled={disabled}
          searchable
          clearable
        />
      ) : null}
      {sizeKeys.length && !locked ? (
        <SimpleGrid cols={{ base: 1, sm: Math.min(sizeKeys.length, 3) }} spacing="xs">
          {sizeKeys.map((key) => (
            <NumberInput
              key={key}
              label={t('webWork.opsForm.minSize', { label: refLabels[key] || key })}
              description={t('webWork.opsForm.minSizeHint')}
              value={sizeMinText[key] === '' || sizeMinText[key] == null ? '' : Number(sizeMinText[key])}
              onChange={(v) =>
                setSizeMinText((prev) => ({
                  ...prev,
                  [key]: v === '' || v == null ? '' : String(v),
                }))
              }
              min={0}
              disabled={disabled}
              hideControls
            />
          ))}
        </SimpleGrid>
      ) : null}
      {showCount ? (
        <Text size="sm" fw={500}>
          {needsFilterFirst
            ? t('webWork.opsForm.countAfterFilter')
            : t(matchingTotal === 1 ? 'webWork.opsForm.matchingOne' : 'webWork.opsForm.matchingMany', {
                n: matchingTotal,
              })}
        </Text>
      ) : null}
      <Select
        label={field.unit ? `${field.label} (${field.unit})` : field.label}
        description={
          locked
            ? undefined
            : field.helpText ||
          (needsFilterFirst
            ? t('webWork.opsForm.pickFilterAbove')
            : searchOn
              ? t('webWork.opsForm.typeToSearch')
              : t('webWork.opsForm.pickEntry'))
        }
        data={needsFilterFirst ? [] : withCurrent}
        value={pickedNew ? `${QUICK_ADD_PREFIX}${pickedNew}` : current || null}
        onChange={(v) => {
          const id = v ?? '';
          if (id.startsWith(QUICK_ADD_PREFIX)) {
            const text = id.slice(QUICK_ADD_PREFIX.length);
            setPinned(null);
            setSearch(text);
            onChange(field.key, { newValue: text });
            return;
          }
          const row = (data?.data ?? []).find((item) => item.id === id);
          if (row) {
            setPinned({
              id: row.id,
              label: row.label,
              shownAnswers: row.shownAnswers ?? [],
            });
            if (searchOn) setSearch(row.label);
            for (const [dest, src] of Object.entries(field.lookupFillMap ?? {})) {
              const hit = (row.shownAnswers ?? []).find((item) => item.key === src);
              if (dest && hit) onChange(dest, hit.value);
            }
            if (field.lookupSpawnPieces || field.lookupRetireOnSubmit) {
              onChange(field.key, {
                submissionId: row.id,
                value: row.label,
                pullStatus: 'ok',
              });
              return;
            }
          } else if (!id) {
            setPinned(null);
            if (searchOn) setSearch('');
          }
          onChange(field.key, id);
        }}
        required={field.required}
        disabled={disabled || needsFilterFirst}
        searchable={searchOn}
        nothingFoundMessage={searchOn ? t('webWork.opsForm.noEntryFound') : undefined}
        onSearchChange={
          searchOn
            ? (q) => {
                if (current && q.trim().toLowerCase() === current.toLowerCase()) return;
                if (q.startsWith('➕ ')) return;
                if (pinned?.id === current && q.trim() === pinned.label) return;
                setSearch(q);
              }
            : undefined
        }
        searchValue={searchOn ? search : undefined}
        clearable
      />
      {extraPreview}
      {pickedNew ? (
        <Text size="xs" c="info">
          {t('webWork.opsForm.quickAddNew', { text: pickedNew })}
        </Text>
      ) : null}
      {stored ? (
        <Text size="xs" c={value && typeof value === 'object' && (value as { pullStatus?: string }).pullStatus === 'ok' ? 'dimmed' : 'warning'}>
          {stored}
        </Text>
      ) : null}
    </Stack>
  );
}

function HelpMedia({
  files,
}: {
  files?: OpsFileRef[];
}) {
  if (!files?.length) return null;
  return (
    <OpsFileAttachments
      files={files}
      onChange={() => undefined}
      disabled
    />
  );
}

function CreatableSelectControl({
  field,
  source,
  value,
  onChange,
  disabled,
  label,
  description,
  uniqueError,
  values,
  allowOther,
}: {
  field: OpsFieldDefinition;
  source: OpsFieldDefinition;
  value: unknown;
  onChange: (key: string, value: unknown) => void;
  disabled?: boolean;
  label: string;
  description?: string;
  uniqueError?: string;
  values: OpsFormValues;
  allowOther: boolean;
}) {
  const { t } = useT();
  const { definedKeys } = useContext(FormRuntimeContext);
  const [otherOpen, setOtherOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const catalog = [...(source.options ?? []), ...(field.options ?? [])].filter(
    (opt, i, arr) =>
      Boolean(opt?.trim()) &&
      arr.findIndex((x) => x.trim().toLowerCase() === opt.trim().toLowerCase()) === i,
  );
  const options = liveSelectOptions(
    catalog,
    values,
    [source.key, uniqueTemplateKey(field, definedKeys)].filter(Boolean),
    otherOpen ? [field.key] : [],
    definedKeys,
  );
  const current = typeof value === 'string'
    ? value
    : typeof displayPushValue(value) === 'string'
      ? String(displayPushValue(value))
      : '';
  const knownInCatalog = catalog.some(
    (opt) => opt.trim().toLowerCase() === current.trim().toLowerCase(),
  );
  const showOtherText = allowOther && (otherOpen || (current !== '' && !knownInCatalog));
  const selectValue = showOtherText ? OTHER_OPTION : current || null;
  const otherText = otherOpen ? draft : knownInCatalog ? '' : current;
  return (
    <Stack gap={6}>
      <Select
        label={label}
        description={description}
        data={uniqueSelectData([
          ...options.map((o) => ({ value: o, label: o })),
          ...(allowOther ? [{ value: OTHER_OPTION, label: t('webWork.opsForm.addNewOption') }] : []),
        ])}
        value={selectValue}
        onChange={(v) => {
          if (v === OTHER_OPTION) {
            setOtherOpen(true);
            setDraft(knownInCatalog ? '' : current);
            if (knownInCatalog || !current) onChange(field.key, '');
            return;
          }
          setOtherOpen(false);
          setDraft('');
          onChange(field.key, v ?? '');
        }}
        required={field.required}
        disabled={disabled}
        searchable
        error={uniqueError}
      />
      {showOtherText ? (
        <TextInput
          label={t('webWork.opsForm.newOption')}
          description={t('webWork.opsForm.newOptionHint')}
          value={otherText}
          onChange={(e) => {
            const next = e.currentTarget.value;
            setDraft(next);
            setOtherOpen(true);
            onChange(field.key, next);
          }}
          disabled={disabled}
          placeholder={t('webWork.opsForm.newOptionPlaceholder')}
        />
      ) : null}
    </Stack>
  );
}

function FieldControl({
  field,
  value,
  onChange,
  disabled,
  memberOptions = [],
  mediaContextId = 'draft',
  values,
  locked = false,
}: {
  field: OpsFieldDefinition;
  value: unknown;
  onChange: (key: string, value: unknown) => void;
  disabled?: boolean;
  memberOptions?: { value: string; label: string; role?: string }[];
  mediaContextId?: string;
  values?: OpsFormValues;
  /** Filled by the system (read-only): a lookup shows only its chosen entry. */
  locked?: boolean;
}) {
  const unitChoices = parseNumericUnits(field.unit);
  const unitSelectable = unitChoices.length >= 1;
  const unitKey = numericUnitAnswerKey(field.key);
  const selectedUnit = unitSelectable
    ? String(values?.[unitKey] ?? unitChoices[0] ?? '')
    : '';
  const label =
    !unitSelectable && field.unit
      ? `${field.label} (${field.unit})`
      : field.label;
  const description = field.helpText?.trim() || undefined;
  const { t } = useT();
  const {
    flags,
    parentFormFields,
    values: ctxValues,
    formulaResults,
  } = useContext(FormRuntimeContext);
  const formulaValues = values ?? ctxValues;
  const uniqueError = useTypedUniqueError(field, value, mediaContextId);
  const selectSource = resolveSelectSource(field, parentFormFields);
  const asCreatableSelect =
    field.type === 'select' ||
    (field.type === 'text' && selectSource?.type === 'select');
  if (asCreatableSelect && (selectSource || field.type === 'select')) {
    const source = selectSource ?? field;
    const allowOther =
      flags.selectOther &&
      (field.allowAddOption === true || source.allowAddOption === true);
    return (
      <CreatableSelectControl
        field={field}
        source={source}
        value={value}
        onChange={onChange}
        disabled={disabled}
        label={label}
        description={description}
        uniqueError={uniqueError}
        values={formulaValues}
        allowOther={allowOther}
      />
    );
  }

  switch (field.type) {
    case 'boolean': {
      if (flags.tristateBoolean) {
        const current = value === true ? 'yes' : value === false ? 'no' : 'unset';
        return (
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {field.label}
            </Text>
            {description ? (
              <Text size="xs" c="dimmed">
                {description}
              </Text>
            ) : null}
            <SegmentedControl
              value={current}
              onChange={(v) =>
                onChange(field.key, v === 'yes' ? true : v === 'no' ? false : null)
              }
              data={[
                { value: 'yes', label: t('app.yes') },
                { value: 'no', label: t('app.no') },
                { value: 'unset', label: t('webWork.opsForm.notSet') },
              ]}
              disabled={disabled}
            />
          </Stack>
        );
      }
      return (
        <Switch
          label={field.label}
          description={description}
          checked={Boolean(value)}
          onChange={(e) => onChange(field.key, e.currentTarget.checked)}
          disabled={disabled}
        />
      );
    }
    case 'number':
    case 'integer': {
      const limitsApply =
        !unitSelectable || !selectedUnit || selectedUnit === unitChoices[0];
      const numberInput = (
        <NumberInput
          label={label}
          description={unitSelectable ? undefined : description}
          value={value === undefined || value === null || value === '' ? '' : Number(value)}
          onChange={(v) => {
            onChange(field.key, v);
            if (unitSelectable && v !== '' && v != null && !String(values?.[unitKey] ?? '').trim()) {
              onChange(unitKey, unitChoices[0]);
            }
          }}
          // Limits are in the first unit; another picked unit is only a label.
          min={limitsApply ? field.min : undefined}
          max={limitsApply ? field.max : undefined}
          decimalScale={field.type === 'integer' ? 0 : 2}
          required={field.required}
          disabled={disabled}
          error={uniqueError}
          style={unitSelectable ? { flex: 1, minWidth: 140 } : undefined}
        />
      );
      if (!unitSelectable) return numberInput;
      return (
        <Stack gap={4}>
          {description ? (
            <Text size="xs" c="dimmed">
              {description}
            </Text>
          ) : null}
          <Group align="flex-end" wrap="nowrap" gap="xs">
            {numberInput}
            <Select
              label={t('webWork.opsForm.unit')}
              data={unitChoices}
              value={unitChoices.includes(selectedUnit) ? selectedUnit : unitChoices[0]}
              onChange={(v) => onChange(unitKey, v || unitChoices[0])}
              disabled={disabled}
              allowDeselect={false}
              w={140}
              required={field.required}
            />
          </Group>
        </Stack>
      );
    }
    case 'phone': {
      const raw = String(value ?? '');
      if (field.phoneCountrySelect === true) {
        const { code, national } = splitOpsPhone(raw);
        const showError =
          national !== '' &&
          (code === '91' ? national.length !== 10 : national.length < 4 || national.length > 14);
        const countryOptions = callingCodeSelectData();
        const countryData = uniqueSelectData(
          countryOptions.map((o) => ({ value: o.value, label: `+${o.value}` })),
        );
        const countryNameByCode = Object.fromEntries(
          countryOptions.map((o) => [o.value, o.label]),
        );
        return (
          <Stack gap={6}>
            <Text size="sm" fw={500}>
              {label}
              {field.required ? ' *' : ''}
            </Text>
            {description ? (
              <Text size="xs" c="dimmed">
                {description}
              </Text>
            ) : (
              <Text size="xs" c="dimmed">
                {t('webWork.opsForm.phoneCountryHint')}
              </Text>
            )}
            <Group align="flex-start" wrap="nowrap" gap="xs" w="100%">
              <Select
                w={108}
                miw={108}
                maw={108}
                searchable
                data={countryData}
                value={countryData.some((o) => o.value === code) ? code : '91'}
                onChange={(v) => onChange(field.key, composeOpsPhone(v || '91', national))}
                disabled={disabled}
                allowDeselect={false}
                comboboxProps={{ width: 280, withinPortal: true, position: 'bottom-start' }}
                filter={({ options, search }) => {
                  const q = search.trim().toLowerCase();
                  if (!q) return options;
                  return options.filter((opt) => {
                    if ('group' in opt) return true;
                    const full = String(countryNameByCode[opt.value] ?? '').toLowerCase();
                    return (
                      String(opt.label).toLowerCase().includes(q) ||
                      full.includes(q) ||
                      String(opt.value).includes(q.replace(/^\+/, ''))
                    );
                  });
                }}
                renderOption={({ option }) => countryNameByCode[option.value] || option.label}
                styles={{
                  input: {
                    paddingInline: 8,
                    textAlign: 'center',
                  },
                }}
              />
              <TextInput
                style={{ flex: '1 1 auto', minWidth: 0 }}
                value={national}
                onChange={(e) =>
                  onChange(
                    field.key,
                    composeOpsPhone(code, e.currentTarget.value.replace(/\D/g, '')),
                  )
                }
                placeholder={code === '91' ? '9876543210' : t('webWork.opsForm.mobileNumber')}
                required={field.required}
                disabled={disabled}
                error={
                  showError
                    ? code === '91'
                      ? t('webWork.opsForm.exactly10Digits')
                      : t('webWork.opsForm.validMobile')
                    : uniqueError
                }
              />
            </Group>
          </Stack>
        );
      }
      const digits = raw.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
      const showError = raw !== '' && digits.length !== 10;
      return (
        <TextInput
          label={label}
          description={description ?? t('webWork.opsForm.tenDigitMobile')}
          value={raw}
          onChange={(e) => onChange(field.key, e.currentTarget.value.replace(/[^\d+\s-]/g, ''))}
          placeholder="9876543210"
          required={field.required}
          disabled={disabled}
          error={showError ? t('webWork.opsForm.exactly10Digits') : uniqueError}
          leftSection={<Text size="sm" c="dimmed">+91</Text>}
        />
      );
    }
    case 'assignee': {
      const selected = String(value ?? '');
      const filtered = uniqueSelectData(
        filterAssigneeMembers(memberOptions, field, selected || undefined),
      );
      return (
        <Select
          label={label}
          description={description || t('webWork.opsForm.assigneeHint')}
          data={filtered}
          value={selected || null}
          onChange={(v) => onChange(field.key, v ?? '')}
          required={field.required}
          disabled={disabled}
          searchable
          placeholder={
            filtered.length ? t('webWork.opsForm.chooseWorker') : t('webWork.opsForm.noMembers')
          }
        />
      );
    }
    case 'multiselect':
      return (
        <MultiSelect
          label={label}
          description={description}
          data={uniqueSelectData((field.options ?? []).map((o) => ({ value: o, label: o })))}
          value={Array.isArray(value) ? (value as string[]) : []}
          onChange={(v) => onChange(field.key, v)}
          disabled={disabled}
        />
      );
    case 'date':
      return (
        <DateInput
          label={label}
          description={description}
          value={value ? new Date(String(value)) : null}
          onChange={(d) => onChange(field.key, d ? String(d).slice(0, 10) : '')}
          required={field.required}
          disabled={disabled}
          error={uniqueError}
          readOnly={false}
          inputMode="none"
          popoverProps={{ withinPortal: true }}
        />
      );
    case 'time':
      return (
        <TextInput
          type="time"
          label={label}
          description={description}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(field.key, e.currentTarget.value)}
          required={field.required}
          disabled={disabled}
          error={uniqueError}
        />
      );
    case 'rating':
      return (
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {label}
          </Text>
          {description ? (
            <Text size="xs" c="dimmed">
              {description}
            </Text>
          ) : null}
          <Rating
            count={field.max && field.max >= 2 ? Math.min(field.max, 10) : 5}
            value={typeof value === 'number' ? value : Number(value) || 0}
            onChange={(v) => onChange(field.key, v)}
            readOnly={disabled}
          />
        </Stack>
      );
    case 'location': {
      const loc = value && typeof value === 'object' ? (value as { lat?: number; lng?: number }) : null;
      return (
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {label}
          </Text>
          {description ? (
            <Text size="xs" c="dimmed">
              {description}
            </Text>
          ) : null}
          <Group gap="xs">
            <Button
              size="xs"
              variant="light"
              disabled={disabled}
              onClick={() => {
                if (typeof navigator === 'undefined' || !navigator.geolocation) return;
                navigator.geolocation.getCurrentPosition(
                  (pos) =>
                    onChange(field.key, {
                      lat: Number(pos.coords.latitude.toFixed(6)),
                      lng: Number(pos.coords.longitude.toFixed(6)),
                      accuracy: Math.round(pos.coords.accuracy),
                    }),
                  () => undefined,
                  { enableHighAccuracy: true, timeout: 15000 },
                );
              }}
            >
              {t('webWork.opsForm.location.take')}
            </Button>
            {loc?.lat !== undefined && loc?.lng !== undefined ? (
              <Text size="xs" c="dimmed">
                {loc.lat}, {loc.lng}
              </Text>
            ) : null}
          </Group>
        </Stack>
      );
    }
    case 'datetime': {
      const pickerValue = datetimeToPickerValue(value);
      return (
        <DateTimePicker
          label={label}
          description={description || t('webWork.opsForm.datetimeHint')}
          value={pickerValue}
          valueFormat="DD MMM YYYY hh:mm A"
          defaultTimeValue={currentTimeHm()}
          dropdownType="modal"
          timePickerProps={{
            ...TIME_PICKER_NO_KEYBOARD,
            format: '12h',
            popoverProps: { withinPortal: true, zIndex: Z.floating + 1 },
          }}
          popoverProps={{ withinPortal: true }}
          submitButtonProps={{ 'aria-label': t('webWork.opsForm.saveDateTime') }}
          clearable={!field.required}
          onChange={(d) => onChange(field.key, datetimeFromPickerValue(d))}
          required={field.required}
          disabled={disabled}
          error={uniqueError}
        />
      );
    }
    case 'formula': {
      if (!flags.formulaFields) {
        return (
          <TextInput
            label={label}
            description={description}
            value={(value as string) ?? ''}
            onChange={(e) => onChange(field.key, e.currentTarget.value)}
            placeholder={field.placeholder}
            required={field.required}
            disabled={disabled}
          />
        );
      }
      const result =
        formulaResults?.get(field.key) ?? evaluateFormula(field.expression ?? '', formulaValues);
      const labelByKey = new Map(
        collectAnswerLeaves(parentFormFields ?? []).map((f) => [f.key, f.label || f.key]),
      );
      const status = result.ok
        ? t('webWork.opsForm.autoCalculated')
        : replaceFormulaKeysWithLabels(result.reason, labelByKey);
      const formulaInput = (
        <TextInput
          label={unitChoices.length === 1 ? `${field.label} (${unitChoices[0]})` : label}
          description={description || status}
          value={result.ok ? String(result.value) : status}
          readOnly
          disabled
          style={unitChoices.length > 1 ? { flex: 1, minWidth: 140 } : undefined}
        />
      );
      if (unitChoices.length <= 1) return formulaInput;
      return (
        <Group align="flex-end" wrap="nowrap" gap="xs">
          {formulaInput}
          <Select
            label={t('webWork.opsForm.unit')}
            data={unitChoices}
            value={unitChoices.includes(selectedUnit) ? selectedUnit : unitChoices[0]}
            onChange={(v) => onChange(unitKey, v || unitChoices[0])}
            disabled={disabled}
            allowDeselect={false}
            w={140}
          />
        </Group>
      );
    }
    case 'textarea':
      return (
        <Textarea
          label={label}
          description={description}
          value={(value as string) ?? ''}
          onChange={(e) => onChange(field.key, e.currentTarget.value)}
          required={field.required}
          disabled={disabled}
          minRows={3}
          error={uniqueError}
        />
      );
    case 'autonumber':
    case 'rollup': {
      const shown = displayPushValue(value);
      return (
        <TextInput
          label={label}
          description={
            description ||
            t(field.type === 'autonumber' ? 'webWork.opsForm.autoNumberHint' : 'webWork.opsForm.rollupHint')
          }
          value={shown == null || shown === '' ? '' : String(shown)}
          placeholder={t(field.type === 'autonumber' ? 'webWork.opsForm.autoNumberPending' : 'webWork.opsForm.rollupPending')}
          readOnly
          disabled
        />
      );
    }
    case 'lookup':
      if (field.referenceKind && field.referenceKind !== 'form') {
        return (
          <RecordLookupControl
            field={field}
            label={label}
            description={description}
            value={value}
            onChange={onChange}
            disabled={disabled}
          />
        );
      }
      return (
        <LookupControl
          field={field}
          value={value}
          onChange={onChange}
          disabled={disabled || locked}
          locked={locked}
        />
      );
    case 'file': {
      const files = Array.isArray(value) ? (value as OpsFileRef[]) : [];
      return (
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {label}
            {field.required ? ' *' : ''}
          </Text>
          {description ? (
            <Text size="xs" c="dimmed">
              {description}
            </Text>
          ) : null}
          <OpsFileAttachments
            files={files}
            onChange={(next) => onChange(field.key, next)}
            disabled={disabled}
            accept={field.accept}
            maxFiles={field.maxFiles ?? 3}
            contextId={mediaContextId}
            addLabel={t('webWork.opsForm.upload')}
          />
        </Stack>
      );
    }
    default:
      return (
        <TextInput
          label={label}
          description={description}
          value={(value as string) ?? ''}
          onChange={(e) => onChange(field.key, e.currentTarget.value)}
          placeholder={field.placeholder}
          required={field.required}
          disabled={disabled}
          error={uniqueError}
        />
      );
  }
}

/** Grid question: rows down the side, columns across, one small answer per cell. */
function GridControl({
  field,
  values,
  onChange,
  disabled,
  mediaContextId,
  depth = 0,
}: {
  field: OpsFieldDefinition;
  values: OpsFormValues;
  onChange: (key: string, value: unknown) => void;
  disabled?: boolean;
  mediaContextId?: string;
  depth?: number;
}) {
  const rows = field.gridRows ?? [];
  const columns = field.gridColumns ?? [];
  return (
    <Stack gap={4} ml={depth ? depth * 8 : 0}>
      <Text size="sm" fw={500}>
        {field.label}
        {field.required ? <Text span c="danger"> *</Text> : null}
      </Text>
      {field.helpText ? (
        <Text size="xs" c="dimmed">
          {field.helpText}
        </Text>
      ) : null}
      <HelpMedia files={field.helpMedia} />
      <ScrollArea type="auto">
        <Table withTableBorder withColumnBorders verticalSpacing={4} miw={160 + columns.length * 150}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th />
              {columns.map((col) => {
                const units = parseNumericUnits(col.unit);
                return (
                  <Table.Th key={col.key}>
                    {col.label}
                    {units.length === 1 ? ` (${units[0]})` : ''}
                    {field.required && col.required ? <Text span c="danger"> *</Text> : null}
                  </Table.Th>
                );
              })}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((row) => (
              <Table.Tr key={row.key}>
                <Table.Td fw={500}>{row.label}</Table.Td>
                {columns.map((col) => {
                  const key = gridCellKey(field.key, row.key, col.key);
                  // The header carries the label and a single unit; a unit list keeps its picker.
                  const cell: OpsFieldDefinition = {
                    ...col,
                    key,
                    label: '',
                    helpText: undefined,
                    unit: parseNumericUnits(col.unit).length > 1 ? col.unit : undefined,
                    required: Boolean(field.required && col.required),
                  };
                  return (
                    <Table.Td key={col.key}>
                      <FieldControl
                        field={cell}
                        value={values[key]}
                        values={values}
                        onChange={onChange}
                        disabled={disabled}
                        mediaContextId={mediaContextId}
                      />
                    </Table.Td>
                  );
                })}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
    </Stack>
  );
}

function DisplayBlock({ field }: { field: OpsFieldDefinition }) {
  let block = null;
  if (field.type === 'heading') {
    block = (
      <Title order={4} mt="xs">
        {field.label}
      </Title>
    );
  } else if (field.type === 'description') {
    block = (
      <Text size="sm" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>
        {field.label}
      </Text>
    );
  } else if (field.type === 'divider') {
    block = <Divider my="sm" label={field.label || undefined} labelPosition="center" />;
  }
  return (
    <Stack gap={6}>
      {block}
      <HelpMedia files={field.type === 'divider' ? undefined : field.helpMedia} />
    </Stack>
  );
}

function subformRowValues(item: unknown): Record<string, unknown> {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return {};
  const rec = item as Record<string, unknown>;
  if (rec.payload && typeof rec.payload === 'object' && !Array.isArray(rec.payload)) {
    return {
      ...(rec.payload as Record<string, unknown>),
      ...(typeof rec.submissionId === 'string' ? { submissionId: rec.submissionId } : {}),
    };
  }
  return rec;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const empty = (v: unknown) => v === undefined || v === null || v === '';
  if (empty(a) && empty(b)) return true;
  return String(a) === String(b);
}

function SubformRepeater({
  field,
  values,
  onChange,
  disabled,
  memberOptions = [],
  mediaContextId = 'draft',
  lockedKeys = {},
}: {
  field: OpsFieldDefinition;
  values: OpsFormValues;
  onChange: (key: string, value: unknown) => void;
  disabled?: boolean;
  memberOptions?: { value: string; label: string; role?: string }[];
  mediaContextId?: string;
  lockedKeys?: Record<string, string>;
}) {
  const { t } = useT();
  const cap = field.repeatMax ?? 50;
  const itemLabel = field.repeatItemLabel?.trim() || t('webWork.opsForm.defaultEntry');
  const stored = Array.isArray(values[field.key]) ? (values[field.key] as unknown[]) : [];
  const rows = stored.map(subformRowValues);
  const countFromField =
    field.repeatMode === 'count_field' && field.repeatFromField
      ? Math.min(Math.max(Number(values[field.repeatFromField]) || 0, 0), cap)
      : null;
  const count =
    countFromField != null ? countFromField : Math.min(Math.max(rows.length, 0), cap);
  const displayRows = Array.from({ length: count }, (_, i) => rows[i] ?? {});

  const { parentFormFields } = useContext(FormRuntimeContext);
  const pushes = useMemo(
    () => collectPushToSubform(parentFormFields).filter((link) => link.subformKey === field.key),
    [parentFormFields, field.key],
  );
  const overrides = useRef<Record<number, Set<string>>>({});
  const seededEdit = useRef(false);

  const { data: child, isLoading, isError } = useQuery({
    queryKey: ['ops-form', field.referenceFormId, 'subform'],
    queryFn: () => OpsFormsService.getForm(field.referenceFormId!),
    enabled: !!field.referenceFormId,
  });

  const setRows = (next: Record<string, unknown>[]) => onChange(field.key, next);

  const parentSig = pushes.map((link) => String(values[link.sourceKey] ?? '')).join('|');

  useEffect(() => {
    if (!pushes.length || seededEdit.current || !displayRows.some((row) => Object.keys(row).length)) {
      return;
    }
    seededEdit.current = true;
    displayRows.forEach((row, i) => {
      for (const link of pushes) {
        const cur = row[link.childFieldKey];
        const src = displayPushValue(values[link.sourceKey]);
        if (cur !== undefined && cur !== '' && !valuesEqual(cur, src)) {
          overrides.current[i] = overrides.current[i] ?? new Set();
          overrides.current[i].add(link.childFieldKey);
        }
      }
    });
  }, [pushes, displayRows, values]);

  useEffect(() => {
    if (disabled || !pushes.length) return;
    let changed = false;
    const next = displayRows.map((row, i) => {
      const skip = overrides.current[i] ?? new Set<string>();
      let r = row;
      for (const link of pushes) {
        if (skip.has(link.childFieldKey)) continue;
        const src = displayPushValue(values[link.sourceKey]);
        if (valuesEqual(r[link.childFieldKey], src)) continue;
        r = { ...r, [link.childFieldKey]: src ?? '' };
        changed = true;
      }
      return r;
    });
    if (changed) setRows(next);
    // Parent quality change should rewrite non-overridden rows only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parentSig, count, disabled]);

  return (
    <Stack gap="md">
      <Title order={5}>{field.label}</Title>
      {field.helpText ? (
        <Text size="xs" c="dimmed">
          {field.helpText}
        </Text>
      ) : null}
      {!field.referenceFormId ? (
        <Text size="sm" c="warning">
          {t('webWork.opsForm.chooseSubform')}
        </Text>
      ) : isLoading ? (
        <Text size="sm" c="dimmed">
          {t('webWork.opsForm.loadingItemForm', { item: itemLabel.toLowerCase() })}
        </Text>
      ) : isError || !child ? (
        <Text size="sm" c="danger">
          {t('webWork.opsForm.refFormLoadFailed')}
        </Text>
      ) : (
        <>
          {displayRows.map((row, idx) => (
            <Paper key={`${field.key}-${idx}-${String(row.submissionId ?? '')}`} withBorder p="md" radius="md">
              <Group justify="space-between" mb="sm">
                <Text size="sm" fw={600}>
                  {count > 0
                    ? t('webWork.opsForm.itemNofM', { item: itemLabel, n: idx + 1, total: count })
                    : t('webWork.opsForm.itemN', { item: itemLabel, n: idx + 1 })}
                </Text>
                {countFromField == null && !disabled && idx === displayRows.length - 1 && (
                  <ActionIcon
                    variant="subtle"
                    color="danger"
                    aria-label={t('webWork.opsForm.removeItem', { item: itemLabel, n: idx + 1 })}
                    onClick={() => setRows(displayRows.slice(0, -1))}
                  >
                    <IconTrash size={16} />
                  </ActionIcon>
                )}
              </Group>
              <OpsDynamicForm
                fields={ensureChildFields(child.fields)}
                values={row}
                onChange={(key, value) => {
                  if (pushes.some((link) => link.childFieldKey === key)) {
                    overrides.current[idx] = overrides.current[idx] ?? new Set();
                    overrides.current[idx].add(key);
                  }
                  const next = displayRows.map((r, i) => (i === idx ? { ...r, [key]: value } : r));
                  setRows(next);
                }}
                disabled={disabled}
                memberOptions={memberOptions}
                mediaContextId={mediaContextId}
                lockedKeys={lockedKeys}
                formId={field.referenceFormId}
                exceptSubmissionId={
                  typeof row.submissionId === 'string' ? row.submissionId : undefined
                }
                uniquePeerPayloads={displayRows.filter((_, i) => i !== idx)}
                parentValues={values}
              />
            </Paper>
          ))}
          {countFromField == null && !disabled && count < cap && (
            <Button
              variant="light"
              leftSection={<IconPlus size={16} />}
              onClick={() => {
                const seed = emptyValuesForFields(ensureChildFields(child.fields));
                for (const link of pushes) {
                  seed[link.childFieldKey] = displayPushValue(values[link.sourceKey]) ?? '';
                }
                setRows([...displayRows, seed]);
              }}
              style={{ alignSelf: 'flex-start' }}
            >
              {t('webWork.opsForm.addItem', { item: itemLabel })}
            </Button>
          )}
          {countFromField === 0 ? (
            <Text size="xs" c="dimmed">
              {t('webWork.opsForm.countFirst', {
                field: field.repeatFromField,
                item: itemLabel.toLowerCase(),
              })}
            </Text>
          ) : null}
        </>
      )}
    </Stack>
  );
}

function ensureChildFields(fields: OpsFieldDefinition[] | undefined): OpsFieldDefinition[] {
  return (fields ?? []).filter((f) => f.type !== 'subform');
}

function RepeatGroupRepeater({
  field,
  values,
  onChange,
  disabled,
  depth = 0,
  memberOptions = [],
  assigneePrefix = 'next_assignee_',
  mediaContextId = 'draft',
  lockedKeys = {},
}: {
  field: OpsFieldDefinition;
  values: OpsFormValues;
  onChange: (key: string, value: unknown) => void;
  disabled?: boolean;
  depth?: number;
  memberOptions?: { value: string; label: string; role?: string }[];
  assigneePrefix?: string;
  mediaContextId?: string;
  lockedKeys?: Record<string, string>;
}) {
  const { t } = useT();
  const { flags, parentFormFields, showIf } = useContext(FormRuntimeContext);
  const count = groupRepeatCount(field, values);
  const itemLabel = field.repeatItemLabel?.trim() || t('webWork.opsForm.defaultItem');
  const isManual = field.repeatMode === 'manual';
  const cap = field.repeatMax ?? 50;
  const prevCount = useRef(count);
  const overrides = useRef<Record<number, Set<string>>>({});

  // Follow-up answers sit in the same slot, so a removed row must clear them too.
  const slotKeys = (slot: number) =>
    (field.fields ?? []).flatMap((child) => [
      repeatFieldKey(child.key, assigneePrefix, slot),
      ...(child.fields ?? []).map((fu) => repeatFieldKey(fu.key, assigneePrefix, slot)),
    ]);

  const jobs = useMemo(
    () => pushJobsForRepeatGroup(parentFormFields, field),
    [parentFormFields, field],
  );
  const parentSig = jobs.map((job) => String(displayPushValue(values[job.sourceKey]) ?? '')).join('|');
  const spawnLookups = (parentFormFields ?? []).filter(
    (item) =>
      item.type === 'lookup' &&
      item.lookupSpawnPieces &&
      item.lookupSpawnGroupKey === field.key &&
      item.lookupSpawnNumberKey,
  );
  const spawnOpen =
    spawnLookups.length > 0 &&
    spawnLookups.some((lu) => !lu.lookupSplitIf?.field || evaluateShowIf(lu.lookupSplitIf, values, showIf));
  const spawnClosed = spawnLookups.length > 0 && !spawnOpen;

  const applyJobs = (fromSlot: number, toSlot: number, onlyEmpty: boolean) => {
    for (let slot = fromSlot; slot <= toSlot; slot++) {
      const skip = overrides.current[slot] ?? new Set<string>();
      for (const job of jobs) {
        if (skip.has(job.destTemplateKey)) continue;
        const dest = repeatFieldKey(job.destTemplateKey, assigneePrefix, slot);
        const src = displayPushValue(values[job.sourceKey]);
        if (src === undefined || src === null || src === '') continue;
        const cur = values[dest];
        if (onlyEmpty && cur !== undefined && cur !== null && cur !== '') continue;
        if (valuesEqual(cur, src)) continue;
        onChange(dest, src);
      }
    }
  };

  useEffect(() => {
    if (disabled) {
      prevCount.current = count;
      return;
    }
    if (count < prevCount.current) {
      for (let slot = count + 1; slot <= prevCount.current; slot++) {
        for (const dest of slotKeys(slot)) onChange(dest, '');
      }
    }
    if (count > prevCount.current) {
      if (flags.groupInherit) {
        for (let slot = prevCount.current + 1; slot <= count; slot++) {
          seedInheritedSlot(field, slot, values, onChange, assigneePrefix);
        }
      }
      applyJobs(prevCount.current + 1, count, true);
    }
    prevCount.current = count;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, flags.groupInherit, disabled, parentSig]);

  useEffect(() => {
    if (disabled || !jobs.length || count <= 0) return;
    applyJobs(1, count, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parentSig, count, disabled, jobs.length]);

  const spawnSig = spawnLookups
    .map((lu) => String(displayPushValue(values[lu.key]) ?? ''))
    .join('|');
  const spawnPresets = useRef<Record<number, string>>({});
  useEffect(() => {
    if (disabled || !spawnOpen || !spawnLookups.length || count <= 0) return;
    for (const lu of spawnLookups) {
      const parentNo = String(displayPushValue(values[lu.key]) ?? '').trim();
      if (!parentNo || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(parentNo)) continue;
      const numberKey = lu.lookupSpawnNumberKey;
      if (!numberKey) continue;
      for (let slot = 1; slot <= count; slot++) {
        const dest = repeatFieldKey(numberKey, assigneePrefix, slot);
        const next = presetPieceBlockNumber(parentNo, slot);
        const cur = values[dest];
        const prev = spawnPresets.current[slot];
        const untouched = cur === undefined || cur === '' || cur === prev;
        if (untouched && next && String(cur ?? '') !== next) onChange(dest, next);
        spawnPresets.current[slot] = next;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spawnSig, count, disabled, spawnLookups.length]);

  if (spawnClosed) return null;
  if (count <= 0 && !isManual) return null;

  const removeLast = () => {
    for (const k of slotKeys(count)) onChange(k, '');
    onChange(manualRepeatCountKey(field.key), count - 1);
  };

  const onSlotChange = (key: string, value: unknown) => {
    const filled = value !== undefined && value !== null && value !== '';
    if (filled) {
      for (const job of jobs) {
        for (let slot = 1; slot <= count; slot++) {
          if (repeatFieldKey(job.destTemplateKey, assigneePrefix, slot) === key) {
            overrides.current[slot] = overrides.current[slot] ?? new Set();
            overrides.current[slot].add(job.destTemplateKey);
          }
        }
      }
    }
    onChange(key, value);
  };

  return (
    <Stack gap="md" ml={depth ? depth * 8 : 0}>
      <Title order={5}>{field.label}</Title>
      {field.helpText ? (
        <Text size="xs" c="dimmed">
          {field.helpText}
        </Text>
      ) : null}
      <HelpMedia files={field.helpMedia} />
      {Array.from({ length: count }, (_, idx) => {
        const slot = idx + 1;
        return (
          <Paper key={`${field.key}-${slot}`} withBorder p="md" radius="md">
            <Group justify="space-between" mb="sm">
              <Text size="sm" fw={600}>
                {t('webWork.opsForm.itemNofM', { item: itemLabel, n: slot, total: count })}
              </Text>
              {isManual && !disabled && slot === count && (
                <ActionIcon
                  variant="subtle"
                  color="danger"
                  aria-label={t('webWork.opsForm.removeItem', { item: itemLabel, n: slot })}
                  onClick={removeLast}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              )}
            </Group>
            <Stack gap="sm">
              {(field.fields ?? []).map((child) => {
                const slotField = slotFieldWithFollowUps(child, slot, assigneePrefix);
                return (
                  <FieldNode
                    key={slotField.cid || slotField.key}
                    field={slotField}
                    values={values}
                    onChange={onSlotChange}
                    disabled={disabled}
                    memberOptions={memberOptions}
                    assigneePrefix={assigneePrefix}
                    mediaContextId={mediaContextId}
                    lockedKeys={lockedKeys}
                  />
                );
              })}
            </Stack>
          </Paper>
        );
      })}
      {isManual && !disabled && count < cap && (
        <Button
          variant="light"
          leftSection={<IconPlus size={16} />}
          onClick={() => onChange(manualRepeatCountKey(field.key), count + 1)}
          style={{ alignSelf: 'flex-start' }}
        >
          {t('webWork.opsForm.addItem', { item: itemLabel })}
        </Button>
      )}
    </Stack>
  );
}

function FieldNode({
  field,
  values,
  onChange,
  disabled,
  depth = 0,
  memberOptions = [],
  assigneePrefix = 'next_assignee_',
  mediaContextId = 'draft',
  lockedKeys = {},
}: {
  field: OpsFieldDefinition;
  values: OpsFormValues;
  onChange: (key: string, value: unknown) => void;
  disabled?: boolean;
  depth?: number;
  memberOptions?: { value: string; label: string; role?: string }[];
  assigneePrefix?: string;
  mediaContextId?: string;
  lockedKeys?: Record<string, string>;
}) {
  const { t } = useT();
  const { showIf } = useContext(FormRuntimeContext);
  if (!evaluateShowIf(field.showIf, values, showIf)) return null;

  if (isDisplayFieldType(field.type)) {
    return (
      <Stack gap={0} ml={depth ? depth * 8 : 0}>
        <DisplayBlock field={field} />
      </Stack>
    );
  }

  if (field.type === 'subform') {
    return (
      <SubformRepeater
        field={field}
        values={values}
        onChange={onChange}
        disabled={disabled}
        memberOptions={memberOptions}
        mediaContextId={mediaContextId}
        lockedKeys={lockedKeys}
      />
    );
  }

  if (field.type === 'grid') {
    return (
      <GridControl
        field={field}
        values={values}
        onChange={onChange}
        disabled={disabled}
        mediaContextId={mediaContextId}
        depth={depth}
      />
    );
  }

  if (field.type === 'group' && (field.repeatFromField || field.repeatMode === 'manual')) {
    return (
      <RepeatGroupRepeater
        field={field}
        values={values}
        onChange={onChange}
        disabled={disabled}
        depth={depth}
        memberOptions={memberOptions}
        assigneePrefix={assigneePrefix}
        mediaContextId={mediaContextId}
        lockedKeys={lockedKeys}
      />
    );
  }

  if (field.type === 'group') {
    return (
      <Paper withBorder p="md" radius="md" ml={depth ? depth * 8 : 0}>
        <Title order={5} mb="xs">
          {field.label}
        </Title>
        {field.helpText ? (
          <Text size="xs" c="dimmed" mb="sm">
            {field.helpText}
          </Text>
        ) : null}
        <HelpMedia files={field.helpMedia} />
        {(field.fields ?? []).length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webWork.opsForm.noSubFields')}
          </Text>
        ) : (
          <Stack gap="sm">
            {(field.fields ?? []).map((child) => (
              <FieldNode
                key={child.cid || child.key}
                field={child}
                values={values}
                onChange={onChange}
                disabled={disabled}
                depth={depth + 1}
                memberOptions={memberOptions}
                assigneePrefix={assigneePrefix}
                mediaContextId={mediaContextId}
                lockedKeys={lockedKeys}
              />
            ))}
          </Stack>
        )}
      </Paper>
    );
  }

  const followUps = (field.fields ?? []).filter((f) => evaluateShowIf(f.showIf, values, showIf));
  const contextSource = lockedKeys[field.key];
  const locked = Boolean(contextSource);

  return (
    <Stack gap="sm" ml={depth ? depth * 8 : 0}>
      {locked ? (
        <Badge size="xs" variant="light" color="neutral" w="fit-content">
          {t('webWork.opsForm.fromSource', { source: contextSource })}
        </Badge>
      ) : null}
      <FieldControl
        field={field}
        value={values[field.key]}
        values={values}
        onChange={onChange}
        disabled={disabled || locked}
        memberOptions={memberOptions}
        mediaContextId={mediaContextId}
        locked={locked}
      />
      <HelpMedia files={field.helpMedia} />
      {followUps.length > 0 && (
        <Paper withBorder p="sm" radius="sm" bg="transparent">
          <Text size="xs" c="dimmed" mb="xs" tt="uppercase" fw={600}>
            {t('webWork.opsForm.followUp')}
          </Text>
          <Stack gap="sm">
            {followUps.map((child) => (
              <FieldNode
                key={child.cid || child.key}
                field={child}
                values={values}
                onChange={onChange}
                disabled={disabled}
                depth={depth + 1}
                memberOptions={memberOptions}
                assigneePrefix={assigneePrefix}
                mediaContextId={mediaContextId}
                lockedKeys={lockedKeys}
              />
            ))}
          </Stack>
        </Paper>
      )}
    </Stack>
  );
}

type FormulaPlanEntry = { key: string; expression: string; row?: FormulaRowScope };

function formHasFormula(fields: OpsFieldDefinition[] | undefined): boolean {
  return (fields ?? []).some(
    (f) => (f.type === 'formula' && Boolean(f.expression?.trim())) || formHasFormula(f.fields),
  );
}

function isRepeatGroup(field: OpsFieldDefinition): boolean {
  return field.type === 'group' && Boolean(field.key) && Boolean(field.repeatFromField || field.repeatMode === 'manual');
}

function recordUnits(field: OpsFieldDefinition, out: Record<string, string>, prefix = '') {
  if (!field.key || !field.unit?.trim()) return;
  if (field.type !== 'number' && field.type !== 'integer' && field.type !== 'formula') return;
  out[`${prefix}${field.key}`] = field.unit;
}

/** Formula fields in evaluation scope: top-level ones once, repeat-group ones once per row. */
function collectFormulaPlan(fields: OpsFieldDefinition[], values: OpsFormValues) {
  const entries: FormulaPlanEntry[] = [];
  const repeats: Record<string, number> = {};
  const unitsByKey: Record<string, string> = {};
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      if (!f || isDisplayFieldType(f.type) || f.type === 'subform') continue;
      if (isRepeatGroup(f)) {
        const count = groupRepeatCount(f, values);
        repeats[f.key] = count;
        const members = (f.fields ?? []).flatMap((c) => [c, ...(c.fields ?? [])]).filter((c) => c?.key);
        const keys = members.map((c) => c.key);
        for (const c of members) {
          recordUnits(c, unitsByKey);
          if (c.type !== 'formula' || !c.expression?.trim()) continue;
          for (let slot = 1; slot <= count; slot++) {
            entries.push({
              key: repeatFieldKey(c.key, 'next_assignee_', slot),
              expression: c.expression,
              row: { group: f.key, index: slot, keys },
            });
          }
        }
        continue;
      }
      if (f.type === 'group') {
        walk(f.fields);
        continue;
      }
      recordUnits(f, unitsByKey);
      if (f.type === 'formula' && f.key && f.expression?.trim()) {
        entries.push({ key: f.key, expression: f.expression });
      }
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(fields);
  let ordered = entries;
  try {
    ordered = orderFormulaFields(entries);
  } catch {
    // A cycle: keep the declared order; the cycle members show "cannot calculate".
  }
  return { entries: ordered, repeats, unitsByKey };
}

function computeFormulaPreview(
  fields: OpsFieldDefinition[],
  values: OpsFormValues,
  ctx: {
    catalog?: FormulaUnitCatalog;
    parent?: OpsFormValues;
    childFieldsByFormId?: Map<string, OpsFieldDefinition[]>;
  },
): { values: OpsFormValues; results: Map<string, FormulaEval> } {
  const plan = collectFormulaPlan(fields, values);
  const subforms = collectSubformFields(fields).filter(
    (f) => f.referenceFormId && ctx.childFieldsByFormId?.has(f.referenceFormId),
  );
  const unitsByKey = { ...plan.unitsByKey };
  for (const sf of subforms) {
    for (const c of collectAnswerLeaves(ctx.childFieldsByFormId!.get(sf.referenceFormId!)!)) {
      recordUnits(c, unitsByKey, `${sf.key}.`);
    }
  }
  const catalog = ctx.catalog && Object.keys(ctx.catalog).length ? ctx.catalog : undefined;
  // Child rows can read {parent.*} that sums the rows, so settle in a few passes.
  const passes = subforms.length ? 3 : 1;
  let computed: OpsFormValues = { ...values };
  let results = new Map<string, FormulaEval>();
  for (let pass = 0; pass < passes; pass++) {
    const prev = computed;
    const lists: Record<string, unknown[]> = {};
    for (const f of collectSubformFields(fields)) {
      const rows = Array.isArray(values[f.key]) ? (values[f.key] as unknown[]) : [];
      const childFields = f.referenceFormId ? ctx.childFieldsByFormId?.get(f.referenceFormId) : undefined;
      lists[f.key] = childFields
        ? rows.map((r) => computeFormulaPreview(childFields, subformRowValues(r), { catalog, parent: prev }).values)
        : rows;
    }
    computed = { ...values };
    results = new Map();
    for (const e of plan.entries) {
      const res = evaluateFormula(e.expression, computed, {
        unitsByKey,
        catalog,
        row: e.row,
        parent: ctx.parent,
        lists,
        repeats: plan.repeats,
      });
      results.set(e.key, res);
      if (res.ok) computed[e.key] = res.value;
    }
  }
  return { values: computed, results };
}

export function OpsDynamicForm({
  fields,
  values,
  onChange,
  disabled,
  memberOptions = [],
  mediaContextId = 'draft',
  standaloneForm = false,
  formId,
  exceptSubmissionId,
  uniquePeerPayloads = [],
  lockedKeys = {},
  priorValues,
  quantitySplits,
  fanOutCountKey,
  parentValues,
}: OpsDynamicFormProps) {
  const { t } = useT();
  const outer = useContext(FormRuntimeContext);
  const parentFormFields = outer.parentFormFields.length ? outer.parentFormFields : fields;
  const needsTeam =
    memberOptions.length === 0 &&
    collectAnswerLeaves(parentFormFields).some((f) => f.type === 'assignee');
  const { data: team } = useQuery({
    queryKey: ['team-users'],
    queryFn: () => TeamService.listUsers(),
    enabled: needsTeam,
    staleTime: 30_000,
  });
  const resolvedMembers = memberOptions.length
    ? memberOptions
    : (team ?? [])
        .filter((u) => u.status !== 'suspended')
        .map((u) => ({
          value: u.id,
          label: `${u.name || u.email}${u.role ? ` (${u.role})` : ''}`,
          role: u.role,
        }));
  const { data: flowFlags } = useQuery({
    queryKey: ['ops-flow-flags'],
    queryFn: () => OperationsService.flowFlags(),
    retry: false,
    staleTime: 30_000,
  });
  const { data: formFlags } = useQuery({
    queryKey: ['ops-forms-flags'],
    queryFn: () => OpsFormsService.getFlags(),
    enabled: Boolean(formId) || standaloneForm,
    retry: false,
    staleTime: 30_000,
  });
  const useFormExtras = Boolean(formId) || standaloneForm;
  const flags: FormFlags = useFormExtras
    ? {
        selectOther: formFlags?.creatableSelect === true,
        groupInherit: formFlags?.groupInherit === true,
        addNewLabel: formFlags?.creatableSelect === true,
        formulaFields: flowFlags?.formulaFields === true,
        tristateBoolean: flowFlags?.tristateBoolean === true,
        datetimeFields: flowFlags?.datetimeFields === true,
      }
    : {
        selectOther: flowFlags?.selectOther === true,
        groupInherit: false,
        addNewLabel: false,
        formulaFields: flowFlags?.formulaFields === true,
        tristateBoolean: flowFlags?.tristateBoolean === true,
        datetimeFields: flowFlags?.datetimeFields === true,
      };
  const showIf: ShowIfEvalOpts | undefined =
    flowFlags?.crossStageShowif || flowFlags?.tristateBoolean
      ? {
          ...(flowFlags?.crossStageShowif ? { priorValues: priorValues ?? {} } : {}),
          ...(flowFlags?.tristateBoolean ? { distinguishUnsetBoolean: true } : {}),
        }
      : undefined;

  const uniqueKeys = useMemo(() => collectUniqueTemplateKeys(fields), [fields]);
  const definedKeys = useMemo(() => collectAllFieldKeys(parentFormFields), [parentFormFields]);

  const hasFormulas = useMemo(
    () => flags.formulaFields && formHasFormula(fields),
    [fields, flags.formulaFields],
  );
  const { data: unitList } = useQuery({
    queryKey: ['ops-units'],
    queryFn: () => OpsFormsService.listUnits(),
    enabled: hasFormulas,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const unitCatalog = useMemo(() => buildUnitCatalog(unitList), [unitList]);
  const subformFormIds = useMemo(
    () =>
      hasFormulas
        ? [
            ...new Set(
              collectSubformFields(fields)
                .map((f) => f.referenceFormId)
                .filter((id): id is string => Boolean(id)),
            ),
          ]
        : [],
    [fields, hasFormulas],
  );
  const subformQueries = useQueries({
    queries: subformFormIds.map((id) => ({
      queryKey: ['ops-form', id, 'subform'],
      queryFn: () => OpsFormsService.getForm(id),
      staleTime: 30_000,
    })),
  });
  const subformFieldsSig = subformQueries.map((q) => q.dataUpdatedAt).join('|');
  const childFieldsByFormId = useMemo(() => {
    const out = new Map<string, OpsFieldDefinition[]>();
    subformQueries.forEach((q, i) => {
      if (q.data?.fields) out.set(subformFormIds[i], ensureChildFields(q.data.fields));
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subformFieldsSig, subformFormIds]);

  // Several changes in one tick (answer + its unit) build on each other until the parent re-renders.
  const pendingValues = useRef<OpsFormValues | null>(null);
  useEffect(() => {
    pendingValues.current = null;
  }, [values]);

  const formulaPreview = useMemo(() => {
    if (!hasFormulas) return { values, results: undefined };
    return computeFormulaPreview(fields, values, {
      catalog: unitCatalog,
      parent: parentValues,
      childFieldsByFormId,
    });
  }, [hasFormulas, fields, values, unitCatalog, parentValues, childFieldsByFormId]);
  const effectiveFormulaValues = formulaPreview.values;

  if (!fields?.length && !(quantitySplits?.length && fanOutCountKey)) return null;

  const guardedChange = (key: string, value: unknown) => {
    if (lockedKeys[key]) return;
    const base = pendingValues.current ?? values;
    const fills = autoFillChanges(fields, base, key, value).filter(([k]) => !lockedKeys[k]);
    pendingValues.current = { ...base, [key]: value, ...Object.fromEntries(fills) };
    onChange(key, value);
    for (const [k, v] of fills) onChange(k, v);
  };

  const splitCount = fanOutCountKey
    ? Math.min(Math.max(Number(values[fanOutCountKey]) || 0, 0), 50)
    : 0;


  return (
    <FormRuntimeContext.Provider
      value={{
        flags,
        showIf,
        formId,
        exceptSubmissionId,
        values: effectiveFormulaValues,
        uniqueKeys,
        uniquePeerPayloads,
        parentFormFields,
        definedKeys,
        formulaResults: formulaPreview.results,
      }}
    >
      <Stack gap="md">
        {fields.map((field) => (
          <FieldNode
            key={field.cid || field.key}
            field={field}
            values={effectiveFormulaValues}
            onChange={guardedChange}
            disabled={disabled}
            memberOptions={resolvedMembers}
            mediaContextId={mediaContextId}
            lockedKeys={lockedKeys}
          />
        ))}
        {quantitySplits && quantitySplits.length > 0 && splitCount > 0
          ? quantitySplits.map((row) => (
              <Stack key={row.key} gap="xs">
                <Text size="sm" fw={600}>
                  {t('webWork.opsForm.howMuchTakes', { label: row.label })}
                </Text>
                {row.remaining !== undefined ? (
                  <Text size="xs" c="dimmed">
                    {t('webWork.opsForm.remaining', { n: row.remaining })}
                  </Text>
                ) : null}
                {Array.from({ length: splitCount }, (_, idx) => {
                  const slot = idx + 1;
                  const key = consumePayloadKey(row.key, slot);
                  return (
                    <NumberInput
                      key={key}
                      label={t('webWork.opsForm.itemSlot', { n: slot })}
                      value={
                        values[key] === undefined || values[key] === null || values[key] === ''
                          ? ''
                          : Number(values[key])
                      }
                      onChange={(v) => guardedChange(key, v)}
                      min={0}
                      disabled={disabled}
                      decimalScale={2}
                    />
                  );
                })}
              </Stack>
            ))
          : null}
      </Stack>
    </FormRuntimeContext.Provider>
  );
}

export function emptyValuesForFields(
  fields: OpsFieldDefinition[],
  opts?: { tristateBoolean?: boolean },
): OpsFormValues {
  const out: OpsFormValues = {};
  const seed = (list: OpsFieldDefinition[]) => {
    for (const f of list ?? []) {
      if (f.type === 'group') {
        seed(f.fields ?? []);
        continue;
      }
      if (f.type === 'subform') {
        if (!(f.key in out)) out[f.key] = [];
        continue;
      }
      if (isDisplayFieldType(f.type)) continue;
      if (f.type === 'boolean') {
        if (!opts?.tristateBoolean) out[f.key] = false;
      } else if (f.type === 'multiselect' || f.type === 'file') out[f.key] = [];
      else if (f.type === 'formula') {
        if (!(f.key in out)) out[f.key] = '';
      } else if (!(f.key in out)) out[f.key] = '';
      if (f.fields?.length) seed(f.fields);
    }
  };
  seed(fields);
  return out;
}
