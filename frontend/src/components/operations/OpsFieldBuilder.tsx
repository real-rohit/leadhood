'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { OperationsService, OpsFormsService } from '@/services/operations.service';
import { TeamService } from '@/services/team.service';
import {
  ActionIcon,
  Box,
  Button,
  Checkbox,
  Collapse,
  Divider,
  Group,
  MultiSelect,
  NumberInput,
  Paper,
  Radio,
  Select,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { IconChevronDown, IconChevronUp, IconPlus, IconTrash } from '@tabler/icons-react';
import { FormulaExpressionEditor } from './FormulaExpressionEditor';
import {
  collectAllFieldKeys,
  collectPushTargets,
  collectRepeatableGroupFields,
  fieldSupportsPushToSubform,
  fieldSupportsUnique,
  GRID_COLUMN_TYPES,
  gridPartKey,
  isAutoManagedFieldKey,
  isDisplayFieldType,
  isFolderStage,
  isNumericFieldType,
  newCid,
  uniqueFieldKey,
  uniqueSelectData,
  uniqueStrings,
  type OpsFieldDefinition,
  type OpsFieldType,
  type OpsShowIfOp,
  type OpsStageAssignmentMode,
  type OpsStageDefinition,
  type OpsStageTransition,
} from './ops-field-types';
import { OpsFileAttachments } from './OpsFileAttachments';
import { useT, type AppT } from '@/i18n/app';

type FieldTypeOption = { value: OpsFieldType; label: string; description: string };

const fieldTypes = (t: AppT): FieldTypeOption[] => [
  { value: 'text', label: t('webWork.opsForm.type.text'), description: t('webWork.opsForm.type.textDesc') },
  { value: 'number', label: t('webWork.opsForm.type.number'), description: t('webWork.opsForm.type.numberDesc') },
  { value: 'integer', label: t('webWork.opsForm.type.integer'), description: t('webWork.opsForm.type.integerDesc') },
  { value: 'phone', label: t('webWork.opsForm.type.phone'), description: t('webWork.opsForm.type.phoneDesc') },
  { value: 'boolean', label: t('webWork.opsForm.type.boolean'), description: t('webWork.opsForm.type.booleanDesc') },
  { value: 'date', label: t('webWork.opsForm.type.date'), description: t('webWork.opsForm.type.dateDesc') },
  { value: 'select', label: t('webWork.opsForm.type.select'), description: t('webWork.opsForm.type.selectDesc') },
  { value: 'multiselect', label: t('webWork.opsForm.type.multiselect'), description: t('webWork.opsForm.type.multiselectDesc') },
  { value: 'textarea', label: t('webWork.opsForm.type.textarea'), description: t('webWork.opsForm.type.textareaDesc') },
  { value: 'group', label: t('webWork.opsForm.type.group'), description: t('webWork.opsForm.type.groupDesc') },
  { value: 'heading', label: t('webWork.opsForm.type.heading'), description: t('webWork.opsForm.type.headingDesc') },
  { value: 'description', label: t('webWork.opsForm.type.description'), description: t('webWork.opsForm.type.descriptionDesc') },
  { value: 'divider', label: t('webWork.opsForm.type.divider'), description: t('webWork.opsForm.type.dividerDesc') },
  { value: 'assignee', label: t('webWork.opsForm.type.assignee'), description: t('webWork.opsForm.type.assigneeDesc') },
  { value: 'file', label: t('webWork.opsForm.type.file'), description: t('webWork.opsForm.type.fileDesc') },
  { value: 'grid', label: t('webWork.opsForm.type.grid'), description: t('webWork.opsForm.type.gridDesc') },
  { value: 'autonumber', label: t('webWork.opsForm.type.autonumber'), description: t('webWork.opsForm.type.autonumberDesc') },
  { value: 'rollup', label: t('webWork.opsForm.type.rollup'), description: t('webWork.opsForm.type.rollupDesc') },
  { value: 'time', label: t('webWork.opsForm.type.time'), description: t('webWork.opsForm.type.timeDesc') },
  { value: 'rating', label: t('webWork.opsForm.type.rating'), description: t('webWork.opsForm.type.ratingDesc') },
  { value: 'location', label: t('webWork.opsForm.type.location'), description: t('webWork.opsForm.type.locationDesc') },
];

const extraTypeOption = (t: AppT, value: 'datetime' | 'formula' | 'lookup' | 'subform'): FieldTypeOption => ({
  value,
  label: t(`webWork.opsForm.type.${value}`),
  description: t(`webWork.opsForm.type.${value}Desc`),
});

function fieldTypeDescription(value: string, t: AppT): string | undefined {
  if (value === 'datetime' || value === 'formula' || value === 'lookup' || value === 'subform') {
    return extraTypeOption(t, value).description;
  }
  return fieldTypes(t).find((ft) => ft.value === value)?.description;
}

function renderFieldTypeOption(t: AppT) {
  return function FieldTypeOption({ option }: { option: { value: string; label: string } }) {
    const desc = fieldTypeDescription(option.value, t);
    return (
      <Stack gap={2} py={4}>
        <Text size="sm" lh={1.2}>
          {option.label}
        </Text>
        {desc ? (
          <Text size="xs" c="dimmed" lh={1.3}>
            {desc}
          </Text>
        ) : null}
      </Stack>
    );
  };
}

function UnitPicker({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled?: boolean;
  onChange: (unit: string) => void;
}) {
  const { t } = useT();
  const units = useQuery({
    queryKey: ['ops-units'],
    queryFn: () => OpsFormsService.listUnits(),
  });
  const selected = value
    .split(/[,|;]/)
    .map((part) => part.trim())
    .filter(Boolean);
  const data = (units.data ?? []).map((unit) => ({
    value: unit.label,
    label: `${unit.label} · ${unit.family}`,
  }));
  return (
    <MultiSelect
      label={t('webWork.opsForm.unit')}
      description={t('webWork.opsForm.unitHint')}
      data={data}
      value={selected}
      onChange={(next) => onChange(next.join(', '))}
      disabled={disabled}
      searchable
      placeholder="kg, gram"
    />
  );
}

function fieldHasConfiguredExtras(field: OpsFieldDefinition): boolean {
  if (field.unique) return true;
  if (field.lookupSearch) return true;
  if (field.lookupFilterKey) return true;
  if (field.lookupShowCount) return true;
  if ((field.lookupSizeKeys?.length ?? 0) > 0) return true;
  if (field.lookupRetireOnSubmit || field.lookupSpawnPieces) return true;
  if (field.lookupSplitIf?.field) return true;
  if (field.lookupFillMap && Object.keys(field.lookupFillMap).length) return true;
  if (field.lookupQuickAdd?.enabled) return true;
  if (field.pushToSubform?.subformKey) return true;
  if ((field.type === 'number' || field.type === 'integer' || field.type === 'formula') && field.unit?.trim()) {
    return true;
  }
  if (field.helpText?.trim()) return true;
  if (field.aiHint?.trim() || (field.aliases?.length ?? 0) > 0 || field.example?.trim()) return true;
  if (field.defaultValue !== undefined && field.defaultValue !== '') return true;
  if (field.optionAliases && Object.keys(field.optionAliases).length) return true;
  if ((field.helpMedia?.length ?? 0) > 0) return true;
  if (field.showIf?.field) return true;
  if ((field.fields?.length ?? 0) > 0) return true;
  if (field.repeatMode || field.repeatFromField) return true;
  if (field.inheritFromKey) return true;
  return false;
}

const showIfOps = (t: AppT): { value: OpsShowIfOp; label: string }[] => [
  { value: 'eq', label: t('webWork.opsForm.op.eq') },
  { value: 'neq', label: t('webWork.opsForm.op.neq') },
  { value: 'in', label: t('webWork.opsForm.op.in') },
  { value: 'truthy', label: t('webWork.opsForm.op.truthy') },
  { value: 'falsy', label: t('webWork.opsForm.op.falsy') },
];

const assignmentModes = (t: AppT): { value: OpsStageAssignmentMode; label: string }[] => [
  { value: 'department_pool', label: t('webWork.opsForm.assign.pool') },
  { value: 'fixed_user', label: t('webWork.opsForm.assign.fixed') },
  { value: 'record_owner', label: t('webWork.opsForm.assign.owner') },
  { value: 'keep_assignee', label: t('webWork.opsForm.assign.keep') },
];

/** Grid setup: the fixed rows (comma list) and the columns (small questions). */
function GridSetup({
  field,
  onChange,
  disabled,
}: {
  field: OpsFieldDefinition;
  onChange: (patch: Partial<OpsFieldDefinition>) => void;
  disabled?: boolean;
}) {
  const { t } = useT();
  const rows = field.gridRows ?? [];
  const columns = field.gridColumns ?? [];
  const [rowDraft, setRowDraft] = useState<string | null>(null);
  const rowText = rowDraft ?? rows.map((r) => r.label).join(', ');

  // A row keeps its key while its label stays, so saved answers still match it.
  const saveRows = (text: string) => {
    const used = new Set<string>();
    const next = uniqueStrings(text.split(',').map((s) => s.trim())).map((label) => {
      const same = rows.find((r) => r.label === label && !used.has(r.key));
      if (same) {
        used.add(same.key);
        return same;
      }
      return { key: '', label };
    });
    onChange({
      gridRows: next.map((r) => (r.key ? r : { key: gridPartKey(r.label, used, 'row'), label: r.label })),
    });
  };

  const setColumn = (index: number, patch: Partial<OpsFieldDefinition>) => {
    const next = columns.map((c, i) => {
      if (i !== index) return c;
      const merged = { ...c, ...patch };
      if (patch.label !== undefined && isAutoManagedFieldKey(c.key, c.label)) {
        const used = new Set(columns.filter((_, j) => j !== index).map((x) => x.key));
        merged.key = gridPartKey(patch.label, used, 'col');
      }
      return merged;
    });
    onChange({ gridColumns: next });
  };

  const addColumn = () => {
    const used = new Set(columns.map((c) => c.key));
    const label = t('webWork.opsForm.gridNewColumn', { n: columns.length + 1 });
    onChange({
      gridColumns: [...columns, { cid: newCid(), key: gridPartKey(label, used, 'col'), label, type: 'text' }],
    });
  };

  return (
    <Stack gap="xs" mt="xs">
      <Textarea
        label={t('webWork.opsForm.gridRows')}
        description={t('webWork.opsForm.gridRowsHint')}
        value={rowText}
        minRows={2}
        autosize
        disabled={disabled}
        onFocus={() => setRowDraft(rows.map((r) => r.label).join(', '))}
        onChange={(e) => setRowDraft(e.currentTarget.value)}
        onBlur={() => {
          saveRows(rowDraft ?? rowText);
          setRowDraft(null);
        }}
      />
      <Text size="sm" fw={500}>
        {t('webWork.opsForm.gridColumns')}
      </Text>
      {columns.map((col, ci) => (
        <Paper key={col.cid || col.key} withBorder p="xs" radius="sm">
          <Group align="flex-end" gap="xs" wrap="wrap">
            <TextInput
              label={t('webWork.opsForm.gridColumnName')}
              value={col.label}
              onChange={(e) => setColumn(ci, { label: e.currentTarget.value })}
              disabled={disabled}
              style={{ flex: 2, minWidth: 140 }}
            />
            <Select
              label={t('webWork.opsForm.type')}
              data={GRID_COLUMN_TYPES.map((value) => ({ value, label: t(`webWork.opsForm.type.${value}`) }))}
              value={col.type}
              onChange={(v) => v && setColumn(ci, { type: v as OpsFieldType })}
              disabled={disabled}
              allowDeselect={false}
              style={{ flex: 1, minWidth: 120 }}
            />
            <Checkbox
              label={t('app.required')}
              checked={Boolean(col.required)}
              onChange={(e) => setColumn(ci, { required: e.currentTarget.checked })}
              disabled={disabled}
              mb={8}
            />
            <ActionIcon
              variant="subtle"
              color="danger"
              aria-label={t('app.remove')}
              disabled={disabled}
              onClick={() => onChange({ gridColumns: columns.filter((_, i) => i !== ci) })}
              mb={4}
            >
              <IconTrash size={16} />
            </ActionIcon>
          </Group>
          {col.type === 'select' ? (
            <OptionsCommaInput
              options={col.options}
              onChange={(options) => setColumn(ci, { options })}
              disabled={disabled}
            />
          ) : null}
        </Paper>
      ))}
      <Button
        variant="light"
        size="xs"
        leftSection={<IconPlus size={14} />}
        onClick={addColumn}
        disabled={disabled || columns.length >= 12}
        w="fit-content"
      >
        {t('webWork.opsForm.gridAddColumn')}
      </Button>
      <Text size="xs" c="dimmed">
        {t('webWork.opsForm.gridFormulaHint', { key: field.key || 'grid' })}
      </Text>
    </Stack>
  );
}

function OptionsCommaInput({
  options,
  onChange,
  disabled,
}: {
  options?: string[];
  onChange: (options: string[]) => void;
  disabled?: boolean;
}) {
  const { t } = useT();
  const cleaned = uniqueStrings(options ?? []);
  const [draft, setDraft] = useState<string | null>(null);
  const display = draft ?? cleaned.join(', ');

  return (
    <Textarea
      label={t('webWork.opsForm.optionsComma')}
      description={t('webWork.opsForm.optionsCommaHint')}
      value={display}
      minRows={2}
      autosize
      disabled={disabled}
      style={{ flex: 2, minWidth: 200 }}
      onFocus={() => setDraft(cleaned.join(', '))}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={() => {
        const next = uniqueStrings((draft ?? display).split(',').map((s) => s.trim()));
        onChange(next);
        setDraft(null);
      }}
    />
  );
}

interface OpsFieldBuilderProps {
  stages: OpsStageDefinition[];
  onChange: (stages: OpsStageDefinition[]) => void;
  readOnly?: boolean;
  /** Optional org members for fixed-user assignment. */
  memberOptions?: { value: string; label: string }[];
  /** Used as storage path segment for helpMedia uploads. */
  mediaContextId?: string;
}

function defaultShowIfForParent(parent: OpsFieldDefinition) {
  if (parent.type === 'boolean') {
    return { field: parent.key, op: 'truthy' as const };
  }
  if (parent.type === 'select' || parent.type === 'multiselect') {
    const first = parent.options?.[0];
    return first
      ? { field: parent.key, op: 'eq' as const, value: first }
      : { field: parent.key, op: 'truthy' as const };
  }
  return { field: parent.key, op: 'truthy' as const };
}

export function blankField(
  usedKeys: Set<string>,
  partial?: Partial<OpsFieldDefinition>,
): OpsFieldDefinition {
  const label = partial?.label ?? 'New field';
  const key =
    partial?.key && !usedKeys.has(partial.key)
      ? partial.key
      : uniqueFieldKey(partial?.key || label, usedKeys);
  const { key: _ignored, ...rest } = partial ?? {};
  return {
    cid: newCid('f'),
    type: 'text',
    required: false,
    fields: [],
    label,
    ...rest,
    key,
  };
}

function nestDepth(
  stage: OpsStageDefinition,
  byId: Map<string, OpsStageDefinition>,
): number {
  let d = 0;
  let cur = stage.parentStageId;
  const seen = new Set<string>();
  while (cur && byId.has(cur) && !seen.has(cur)) {
    seen.add(cur);
    d += 1;
    cur = byId.get(cur)?.parentStageId;
  }
  return d;
}

function collectDescendantIds(
  stageId: string,
  stages: OpsStageDefinition[],
): Set<string> {
  const out = new Set<string>();
  const walk = (id: string) => {
    for (const s of stages) {
      if (s.parentStageId === id && !out.has(s.id)) {
        out.add(s.id);
        walk(s.id);
      }
    }
  };
  walk(stageId);
  return out;
}

/** Number questions another number question may auto-fill from. */
function autoFillSourceOptions(fields: OpsFieldDefinition[], selfKey: string) {
  const out: { value: string; label: string }[] = [];
  const walk = (list: OpsFieldDefinition[]) => {
    for (const f of list ?? []) {
      if ((f.type === 'number' || f.type === 'integer') && f.key && f.key !== selfKey && !f.autoFill) {
        out.push({ value: f.key, label: `${f.label || f.key} (${f.key})` });
      }
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(fields);
  return uniqueSelectData(out);
}

export function numericAnswerFieldOptions(fields: OpsFieldDefinition[]) {
  const out: { value: string; label: string }[] = [];
  const walk = (list: OpsFieldDefinition[]) => {
    for (const f of list ?? []) {
      if (f.type === 'group') {
        walk(f.fields ?? []);
        continue;
      }
      if (isDisplayFieldType(f.type)) continue;
      if ((f.type === 'integer' || f.type === 'number' || f.type === 'formula' || f.type === 'rollup') && f.key) {
        out.push({ value: f.key, label: `${f.label || f.key} (${f.key})` });
      }
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(fields);
  return uniqueSelectData(out);
}

export function answerFieldOptions(fields: OpsFieldDefinition[]) {
  const out: { value: string; label: string }[] = [];
  const walk = (list: OpsFieldDefinition[]) => {
    for (const f of list ?? []) {
      if (f.type === 'group') {
        walk(f.fields ?? []);
        continue;
      }
      if (isDisplayFieldType(f.type)) continue;
      if (f.key) {
        out.push({ value: f.key, label: `${f.label || f.key} (${f.key})` });
      }
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(fields);
  return uniqueSelectData(out);
}

export function parentLevelInheritOptions(fields: OpsFieldDefinition[], exceptKey?: string) {
  return uniqueSelectData(
    (fields ?? [])
      .filter(
        (f) =>
          Boolean(f.key) &&
          f.key !== exceptKey &&
          (f.type === 'select' || f.type === 'text'),
      )
      .map((f) => ({ value: f.key, label: `${f.label || f.key} (${f.key})` })),
  );
}

export function OpsFieldBuilder({
  stages,
  onChange,
  readOnly,
  memberOptions = [],
  mediaContextId = 'draft',
}: OpsFieldBuilderProps) {
  const { t } = useT();
  const { data: flowFlags } = useQuery({
    queryKey: ['ops-flow-flags'],
    queryFn: () => OperationsService.flowFlags(),
    retry: false,
    staleTime: 30_000,
  });
  const loopbackOn = flowFlags?.loopbackRouting === true;
  const formulaOn = flowFlags?.formulaFields === true;
  const remainingOn = false;
  const selectOtherOn = flowFlags?.selectOther === true;
  const datetimeOn = flowFlags?.datetimeFields === true;
  const fieldCardBg = 'neutral.0';
  const sorted = [...stages].sort((a, b) => a.order - b.order);
  const byId = new Map(sorted.map((s) => [s.id, s]));

  const commit = (next: OpsStageDefinition[]) => onChange(next);

  const updateStage = (index: number, patch: Partial<OpsStageDefinition>) => {
    commit(sorted.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  };

  const updateStageById = (id: string, patch: Partial<OpsStageDefinition>) => {
    commit(sorted.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const addStage = () => {
    const order = sorted.length + 1;
    commit([
      ...sorted,
      {
        cid: newCid('s'),
        id: `stage_${order}`,
        label: `Stage ${order}`,
        order,
        department: '',
        fields: [],
        parentStageId: null,
        transitions: [],
        assignment: { mode: 'department_pool' },
      },
    ]);
  };

  const removeStage = (index: number) => {
    const removed = sorted[index];
    commit(
      sorted
        .filter((_, i) => i !== index)
        .map((s, i) => ({
          ...s,
          order: i + 1,
          parentStageId:
            s.parentStageId === removed.id ? null : s.parentStageId ?? null,
          transitions: (s.transitions ?? []).filter(
            (tr) => tr.toStageId !== removed.id,
          ),
        })),
    );
  };

  const setStageFields = (stageIndex: number, fields: OpsFieldDefinition[]) => {
    updateStage(stageIndex, { fields });
  };

  const nestOptionsFor = (stage: OpsStageDefinition) => {
    const blocked = collectDescendantIds(stage.id, sorted);
    blocked.add(stage.id);
    return uniqueSelectData(
      sorted
        .filter((s) => !blocked.has(s.id))
        .map((s) => ({
          value: s.id,
          label: isFolderStage(s, sorted)
            ? t('webWork.opsForm.folderSuffix', { label: s.label || s.id })
            : s.label || s.id,
        })),
    );
  };

  return (
    <Stack gap="lg">
      {sorted.map((stage, si) => {
        const usedKeys = collectAllFieldKeys(stage.fields ?? []);
        const depth = nestDepth(stage, byId);
        const folder = isFolderStage(stage, sorted);
        const stageTargets = uniqueSelectData(
          sorted
            .filter((s) => s.id !== stage.id)
            .map((s) => ({ value: s.id, label: s.label || s.id })),
        );

        return (
          <Paper
            key={stage.cid || `stage-idx-${si}`}
            withBorder
            p="md"
            radius="md"
            ml={depth * 16}
            style={
              depth
                ? {
                    borderLeftWidth: 3,
                    borderLeftColor: 'var(--mantine-color-primary-5)',
                  }
                : undefined
            }
          >
            <Group justify="space-between" mb="sm">
              <Group gap="xs">
                <Title order={5}>
                  {folder
                    ? t('webWork.opsForm.folderN', { n: stage.order })
                    : t('webWork.opsForm.stageN', { n: stage.order })}
                  {depth > 0 ? t('webWork.opsForm.nested') : ''}
                </Title>
                {folder ? (
                  <Text size="xs" c="dimmed">
                    {t('webWork.opsForm.folderHint')}
                  </Text>
                ) : null}
              </Group>
              {!readOnly && (
                <ActionIcon
                  color="danger"
                  variant="subtle"
                  aria-label={t('webWork.opsForm.removeStage')}
                  onClick={() => removeStage(si)}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              )}
            </Group>
            <Group grow mb="md" align="flex-end">
              <TextInput
                label={t('webWork.opsForm.stageId')}
                value={stage.id}
                onChange={(e) => {
                  const nextId = e.currentTarget.value.replace(/\s/g, '_');
                  const prevId = stage.id;
                  commit(
                    sorted.map((s, i) => {
                      if (i === si) return { ...s, id: nextId };
                      return {
                        ...s,
                        parentStageId:
                          s.parentStageId === prevId ? nextId : s.parentStageId,
                        transitions: (s.transitions ?? []).map((tr) =>
                          tr.toStageId === prevId ? { ...tr, toStageId: nextId } : tr,
                        ),
                      };
                    }),
                  );
                }}
                disabled={readOnly}
              />
              <TextInput
                label={t('webWork.opsForm.label')}
                value={stage.label}
                onChange={(e) => updateStage(si, { label: e.currentTarget.value })}
                disabled={readOnly}
              />
              <TextInput
                label={t('webWork.opsForm.department')}
                value={stage.department ?? ''}
                onChange={(e) => updateStage(si, { department: e.currentTarget.value })}
                disabled={readOnly}
              />
              <Select
                label={t('webWork.opsForm.nestUnder')}
                placeholder={t('webWork.opsForm.topLevel')}
                clearable
                data={nestOptionsFor(stage)}
                value={
                  stage.parentStageId && byId.has(stage.parentStageId)
                    ? stage.parentStageId
                    : null
                }
                onChange={(v) =>
                  updateStage(si, { parentStageId: v || null })
                }
                disabled={readOnly}
              />
            </Group>

            <Paper withBorder p="sm" radius="sm" mb="md" bg="transparent">
              <Text size="sm" fw={600} mb="xs">
                {t('webWork.opsForm.assignmentTitle')}
              </Text>
              <Group grow align="flex-end">
                <Select
                  label={t('webWork.opsForm.mode')}
                  data={assignmentModes(t)}
                  value={stage.assignment?.mode ?? 'department_pool'}
                  onChange={(v) =>
                    updateStage(si, {
                      assignment: {
                        mode: (v as OpsStageAssignmentMode) ?? 'department_pool',
                        fixedUserId: stage.assignment?.fixedUserId,
                      },
                    })
                  }
                  disabled={readOnly}
                />
                {(stage.assignment?.mode ?? 'department_pool') === 'fixed_user' && (
                  memberOptions.length > 0 ? (
                    <Select
                      label={t('webWork.opsForm.assign.fixed')}
                      searchable
                      data={memberOptions}
                      value={stage.assignment?.fixedUserId ?? null}
                      onChange={(v) =>
                        updateStage(si, {
                          assignment: {
                            mode: 'fixed_user',
                            fixedUserId: v || undefined,
                          },
                        })
                      }
                      disabled={readOnly}
                    />
                  ) : (
                    <TextInput
                      label={t('webWork.opsForm.fixedUserId')}
                      placeholder={t('webWork.opsForm.userUuid')}
                      value={stage.assignment?.fixedUserId ?? ''}
                      onChange={(e) =>
                        updateStage(si, {
                          assignment: {
                            mode: 'fixed_user',
                            fixedUserId: e.currentTarget.value.trim() || undefined,
                          },
                        })
                      }
                      disabled={readOnly}
                    />
                  )
                )}
                <NumberInput
                  label={t('webWork.opsForm.slaHours')}
                  description={t('webWork.opsForm.slaHoursHint')}
                  value={stage.slaHours ?? ''}
                  onChange={(v) =>
                    updateStage(si, {
                      slaHours:
                        typeof v === 'number' && !Number.isNaN(v) ? v : undefined,
                    })
                  }
                  disabled={readOnly}
                  min={0}
                />
                <Select
                  label={t('webWork.opsForm.escalateSla')}
                  clearable
                  data={[
                    { value: 'owner', label: t('webWork.opsForm.esc.owner') },
                    { value: 'managers', label: t('webWork.opsForm.esc.managers') },
                    { value: 'user', label: t('webWork.opsForm.esc.user') },
                  ]}
                  value={stage.escalateTo?.mode ?? null}
                  onChange={(v) =>
                    updateStage(si, {
                      escalateTo: v
                        ? {
                            mode: v as 'owner' | 'managers' | 'user',
                            userId: stage.escalateTo?.userId,
                          }
                        : undefined,
                    })
                  }
                  disabled={readOnly}
                />
                {stage.escalateTo?.mode === 'user' && (
                  memberOptions.length ? (
                    <Select
                      label={t('webWork.opsForm.escalateUser')}
                      searchable
                      data={memberOptions}
                      value={stage.escalateTo.userId ?? null}
                      onChange={(v) =>
                        updateStage(si, {
                          escalateTo: {
                            mode: 'user',
                            userId: v || undefined,
                          },
                        })
                      }
                      disabled={readOnly}
                    />
                  ) : (
                    <TextInput
                      label={t('webWork.opsForm.escalateUserId')}
                      value={stage.escalateTo.userId ?? ''}
                      onChange={(e) =>
                        updateStage(si, {
                          escalateTo: {
                            mode: 'user',
                            userId: e.currentTarget.value.trim() || undefined,
                          },
                        })
                      }
                      disabled={readOnly}
                    />
                  )
                )}
              </Group>
            </Paper>

            <Paper withBorder p="sm" radius="sm" mb="md" bg="transparent">
              <Switch
                label={t('webWork.opsForm.mergeBack')}
                description={t('webWork.opsForm.mergeBackHint')}
                checked={Boolean(stage.mergeBack?.waitForSiblings)}
                onChange={(e) =>
                  updateStage(si, {
                    mergeBack: e.currentTarget.checked
                      ? { waitForSiblings: true }
                      : undefined,
                  })
                }
                disabled={readOnly}
                mb="sm"
              />
            </Paper>

            <Paper withBorder p="sm" radius="sm" mb="md" bg="transparent">
              <Text size="sm" fw={600} mb="xs">
                {t('webWork.opsForm.fanOutTitle')}
              </Text>
              <Text size="xs" c="dimmed" mb="sm">
                {t('webWork.opsForm.fanOutHint')}
              </Text>
              <Group align="flex-end" grow>
                <Select
                  label={t('webWork.opsForm.countField')}
                  placeholder={t('webWork.opsForm.countFieldPlaceholder')}
                  clearable
                  data={answerFieldOptions(stage.fields ?? []).filter((o) =>
                    (stage.fields ?? []).some(
                      (f) => f.key === o.value && (f.type === 'integer' || f.type === 'number'),
                    ),
                  )}
                  value={stage.fanOut?.countFieldKey ?? null}
                  onChange={(v) =>
                    updateStage(si, {
                      fanOut: v
                        ? {
                            countFieldKey: v,
                            assigneeFieldPrefix:
                              stage.fanOut?.assigneeFieldPrefix ?? 'next_assignee_',
                          }
                        : undefined,
                    })
                  }
                  disabled={readOnly}
                />
                <TextInput
                  label={t('webWork.opsForm.assigneePrefix')}
                  description={t('webWork.opsForm.assigneePrefixHint')}
                  value={stage.fanOut?.assigneeFieldPrefix ?? 'next_assignee_'}
                  onChange={(e) =>
                    updateStage(si, {
                      fanOut: stage.fanOut?.countFieldKey
                        ? {
                            countFieldKey: stage.fanOut.countFieldKey,
                            assigneeFieldPrefix: e.currentTarget.value.trim() || 'next_assignee_',
                          }
                        : undefined,
                    })
                  }
                  disabled={readOnly || !stage.fanOut?.countFieldKey}
                />
                {!readOnly && (
                  <Button
                    variant="light"
                    color="primary"
                    onClick={() => {
                      const used = collectAllFieldKeys(stage.fields ?? []);
                      const countKey = stage.fanOut?.countFieldKey || 'item_count';
                      const prefix = stage.fanOut?.assigneeFieldPrefix || 'next_assignee_';
                      const fields = [...(stage.fields ?? [])];
                      if (!fields.some((f) => f.key === countKey)) {
                        fields.unshift(
                          blankField(used, {
                            key: countKey,
                            label: 'How many items?',
                            type: 'integer',
                            required: true,
                            min: 1,
                            max: 50,
                            helpText: 'Each item becomes a separate job for the next step.',
                          }),
                        );
                      }
                      const groupKey = 'item_assignees';
                      if (!fields.some((f) => f.key === groupKey)) {
                        fields.push({
                          cid: newCid('f'),
                          key: groupKey,
                          label: 'Assign a person per item',
                          type: 'group',
                          repeatFromField: countKey,
                          fields: [
                            blankField(used, {
                              key: `${prefix}__n__`,
                              label: 'Person for this item',
                              type: 'assignee',
                              required: true,
                            }),
                          ],
                        });
                      }
                      updateStage(si, {
                        fields,
                        fanOut: {
                          countFieldKey: countKey,
                          assigneeFieldPrefix: prefix,
                        },
                      });
                    }}
                  >
                    {t('webWork.opsForm.addSplitTemplate')}
                  </Button>
                )}
              </Group>
            </Paper>

            <Paper withBorder p="sm" radius="sm" mb="md" bg="transparent">
              <Text size="sm" fw={600} mb="xs">
                {t('webWork.opsForm.nextSteps')}
              </Text>
              <Text size="xs" c="dimmed" mb="sm">
                {t('webWork.opsForm.nextStepsHint')}
              </Text>
              <TransitionEditor
                transitions={stage.transitions ?? []}
                stageTargets={stageTargets}
                answerOptions={answerFieldOptions(stage.fields ?? [])}
                fields={stage.fields ?? []}
                readOnly={readOnly}
                allowLoopBack={loopbackOn}
                onChange={(transitions) => updateStageById(stage.id, { transitions })}
              />
            </Paper>

            <Text size="sm" fw={600} mb="xs">
              {t('webWork.opsForm.questionsLayout')}
            </Text>
            <Text size="xs" c="dimmed" mb="sm">
              {t('webWork.opsForm.questionsLayoutHint')}
            </Text>
            <FieldListEditor
              fields={stage.fields ?? []}
              dependencyOptions={answerFieldOptions(stage.fields ?? [])}
              numericFieldOptions={numericAnswerFieldOptions(stage.fields ?? [])}
              onChange={(fields) => setStageFields(si, fields)}
              readOnly={readOnly}
              bg={fieldCardBg}
              usedKeys={usedKeys}
              mediaContextId={mediaContextId}
              formulaOn={formulaOn}
              remainingOn={remainingOn}
              selectOtherOn={selectOtherOn}
              datetimeOn={datetimeOn}
            />
            {!readOnly && (
              <Group mt="sm" gap="xs">
                <Button
                  variant="light"
                  size="xs"
                  leftSection={<IconPlus size={14} />}
                  onClick={() => {
                    const keys = collectAllFieldKeys(stage.fields ?? []);
                    setStageFields(si, [...(stage.fields ?? []), blankField(keys)]);
                  }}
                >
                  {t('webWork.opsForm.addField')}
                </Button>
                <Button
                  variant="light"
                  size="xs"
                  leftSection={<IconPlus size={14} />}
                  onClick={() => {
                    const keys = collectAllFieldKeys(stage.fields ?? []);
                    setStageFields(si, [
                      ...(stage.fields ?? []),
                      blankField(keys, { type: 'heading', label: 'Section heading' }),
                    ]);
                  }}
                >
                  {t('webWork.opsForm.type.heading')}
                </Button>
                <Button
                  variant="light"
                  size="xs"
                  leftSection={<IconPlus size={14} />}
                  onClick={() => {
                    const keys = collectAllFieldKeys(stage.fields ?? []);
                    setStageFields(si, [
                      ...(stage.fields ?? []),
                      blankField(keys, {
                        type: 'description',
                        label: 'Help text for workers',
                      }),
                    ]);
                  }}
                >
                  {t('webWork.opsForm.type.description')}
                </Button>
                <Button
                  variant="light"
                  size="xs"
                  leftSection={<IconPlus size={14} />}
                  onClick={() => {
                    const keys = collectAllFieldKeys(stage.fields ?? []);
                    setStageFields(si, [
                      ...(stage.fields ?? []),
                      blankField(keys, { type: 'divider', label: '' }),
                    ]);
                  }}
                >
                  {t('webWork.opsForm.type.divider')}
                </Button>
                <Button
                  variant="light"
                  size="xs"
                  leftSection={<IconPlus size={14} />}
                  onClick={() => {
                    const keys = collectAllFieldKeys(stage.fields ?? []);
                    const group = blankField(keys, {
                      type: 'group',
                      label: 'New question group',
                    });
                    const child = blankField(keys, { label: 'Sub-field' });
                    setStageFields(si, [
                      ...(stage.fields ?? []),
                      { ...group, fields: [child] },
                    ]);
                  }}
                >
                  {t('webWork.opsForm.addQuestionGroup')}
                </Button>
              </Group>
            )}
          </Paper>
        );
      })}

      {!readOnly && (
        <Button variant="default" leftSection={<IconPlus size={16} />} onClick={addStage}>
          {t('webWork.opsForm.addStage')}
        </Button>
      )}
    </Stack>
  );
}

function TransitionEditor({
  transitions,
  stageTargets,
  answerOptions,
  fields,
  readOnly,
  allowLoopBack = false,
  onChange,
}: {
  transitions: OpsStageTransition[];
  stageTargets: { value: string; label: string }[];
  answerOptions: { value: string; label: string }[];
  fields: OpsFieldDefinition[];
  readOnly?: boolean;
  allowLoopBack?: boolean;
  onChange: (transitions: OpsStageTransition[]) => void;
}) {
  const { t } = useT();
  const updateAt = (index: number, patch: Partial<OpsStageTransition>) => {
    onChange(transitions.map((tr, i) => (i === index ? { ...tr, ...patch } : tr)));
  };

  return (
    <Stack gap="sm">
      {transitions.map((edge, ei) => {
        const hasWhen = Boolean(edge.when?.field);
        return (
          <Paper key={edge.id || `t-${ei}`} withBorder p="xs" radius="sm">
            <Group align="flex-end" wrap="wrap">
              <Select
                label={t('webWork.opsForm.goToStage')}
                data={stageTargets}
                value={edge.toStageId || null}
                onChange={(v) => updateAt(ei, { toStageId: v ?? '' })}
                disabled={readOnly}
                style={{ minWidth: 180 }}
              />
              <TextInput
                label={t('webWork.opsForm.edgeLabel')}
                placeholder={t('app.optional')}
                value={edge.label ?? ''}
                onChange={(e) => updateAt(ei, { label: e.currentTarget.value })}
                disabled={readOnly}
                style={{ minWidth: 120 }}
              />
              <Select
                label={t('webWork.opsForm.whenField')}
                placeholder={t('webWork.opsForm.defaultNoCondition')}
                clearable
                data={answerOptions}
                value={edge.when?.field ?? null}
                onChange={(v) =>
                  updateAt(ei, {
                    when: v
                      ? {
                          field: v,
                          op: edge.when?.op ?? 'eq',
                          value: edge.when?.value ?? '',
                        }
                      : undefined,
                  })
                }
                disabled={readOnly}
                style={{ minWidth: 160 }}
              />
              {hasWhen && (
                <>
                  <Select
                    label={t('webWork.opsForm.condition')}
                    data={showIfOps(t)}
                    value={edge.when?.op ?? 'eq'}
                    onChange={(v) =>
                      updateAt(ei, {
                        when: {
                          field: edge.when!.field,
                          op: (v as OpsShowIfOp) ?? 'eq',
                          value: edge.when?.value ?? '',
                        },
                      })
                    }
                    disabled={readOnly}
                    style={{ width: 140 }}
                  />
                  {(edge.when?.op ?? 'eq') !== 'truthy' &&
                    (edge.when?.op ?? 'eq') !== 'falsy' && (
                      <WhatIfValueInput
                        field={{
                          key: '_edge',
                          label: '',
                          type: 'text',
                          showIf: edge.when,
                        }}
                        siblingFields={fields}
                        readOnly={readOnly}
                        onChange={(value) =>
                          updateAt(ei, {
                            when: {
                              field: edge.when!.field,
                              op: edge.when?.op ?? 'eq',
                              value,
                            },
                          })
                        }
                      />
                    )}
                </>
              )}
              {!readOnly && (
                <ActionIcon
                  color="danger"
                  variant="subtle"
                  aria-label={t('webWork.opsForm.removeNextStep')}
                  onClick={() => onChange(transitions.filter((_, i) => i !== ei))}
                  mb={4}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              )}
            </Group>
            {!hasWhen && (
              <Text size="xs" c="dimmed" mt={4}>
                {t('webWork.opsForm.defaultEdgeHint')}
              </Text>
            )}
            {allowLoopBack && (
              <Switch
                mt="xs"
                label={t('webWork.opsForm.allowLoopBack')}
                checked={edge.loopBack === true}
                disabled={readOnly}
                onChange={(e) => updateAt(ei, { loopBack: e.currentTarget.checked })}
              />
            )}
          </Paper>
        );
      })}
      {!readOnly && (
        <Button
          variant="subtle"
          size="xs"
          leftSection={<IconPlus size={14} />}
          disabled={stageTargets.length === 0}
          onClick={() =>
            onChange([
              ...transitions,
              {
                id: newCid('t'),
                toStageId: stageTargets[0]?.value ?? '',
                label: '',
              },
            ])
          }
        >
          {t('webWork.opsForm.addNextStep')}
        </Button>
      )}
    </Stack>
  );
}

function collectFillDestFields(
  fields: OpsFieldDefinition[] | undefined,
  skipKey: string,
): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const item of list ?? []) {
      if (item.key === skipKey) continue;
      if (item.type === 'group' || item.type === 'subform') {
        walk(item.fields);
        continue;
      }
      if (isDisplayFieldType(item.type) || item.type === 'lookup') continue;
      if (item.key) {
        out.push({
          value: item.key,
          label: `${item.label?.trim() || item.key} (${item.type})`,
        });
      }
      walk(item.fields);
    }
  };
  walk(fields);
  return uniqueSelectData(out);
}

function referenceQuestionOptions(fields: OpsFieldDefinition[] | undefined) {
  const out: { value: string; label: string }[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined, prefix: string) => {
    for (const field of list ?? []) {
      const label = field.label?.trim() || field.key;
      const here = prefix ? `${prefix} / ${label}` : label;
      if (!isDisplayFieldType(field.type) && field.key) {
        out.push({ value: field.key, label: `${here} (${field.type})` });
      }
      if (field.fields?.length) walk(field.fields, field.type === 'group' ? here : prefix);
    }
  };
  walk(fields, '');
  return uniqueSelectData(out);
}

function LookupAnswerPullSettings({
  field,
  siblingFields,
  readOnly,
  onChange,
}: {
  field: OpsFieldDefinition;
  siblingFields: OpsFieldDefinition[];
  readOnly?: boolean;
  onChange: (patch: Partial<OpsFieldDefinition>) => void;
}) {
  const { t } = useT();
  const { data, isError } = useQuery({
    queryKey: ['ops-form', field.referenceFormId, 'lookup-pull'],
    queryFn: () => OpsFormsService.getForm(field.referenceFormId!),
    enabled: !!field.referenceFormId,
    retry: false,
  });
  const questions = referenceQuestionOptions(data?.fields);
  const destFields = collectFillDestFields(siblingFields, field.key);
  const fillMap = field.lookupFillMap ?? {};
  const fillDests = Object.keys(fillMap);
  const quickAdd = field.lookupQuickAdd ?? {};
  const quickMap = quickAdd.fieldMap ?? {};
  const quickSources = Object.keys(quickMap);
  const repeatGroups = collectRepeatableGroupFields(siblingFields);
  const groups = repeatGroups.map((item) => ({
    value: item.key,
    label: item.label?.trim() || item.key,
  }));
  const spawnGroup =
    repeatGroups.find((item) => item.key === field.lookupSpawnGroupKey) || repeatGroups[0];
  const pieceFields = (spawnGroup?.fields ?? [])
    .filter((item) => item.key && !isDisplayFieldType(item.type))
    .map((item) => ({
      value: item.key,
      label: `${item.label?.trim() || item.key} (${item.type})`,
    }));
  const pullMissing =
    !!field.pullAnswerFromKey &&
    !questions.some((option) => option.value === field.pullAnswerFromKey);
  return (
    <Stack gap={6} mt="xs">
      <Switch
        label={t('webWork.opsForm.allowSearch')}
        description={t('webWork.opsForm.allowSearchHint')}
        checked={field.lookupSearch === true}
        onChange={(e) =>
          onChange({ lookupSearch: e.currentTarget.checked ? true : undefined })
        }
        disabled={readOnly}
      />
      {field.referenceFormId ? (
        <>
          <Select
            label={t('webWork.opsForm.pullAnswer')}
            description={t('webWork.opsForm.pullAnswerHint')}
            placeholder={t('webWork.opsForm.pickQuestion')}
            data={
              pullMissing
                ? uniqueSelectData([
                    {
                      value: field.pullAnswerFromKey!,
                      label: t('webWork.opsForm.missingOnRef', { key: field.pullAnswerFromKey }),
                    },
                    ...questions,
                  ])
                : questions
            }
            value={field.pullAnswerFromKey ?? null}
            onChange={(v) => {
              const pull = v ?? undefined;
              onChange({
                pullAnswerFromKey: pull,
                lookupLabelKeys: (field.lookupLabelKeys ?? []).filter((k) => k !== pull),
              });
            }}
            disabled={readOnly || isError}
            searchable
            clearable
          />
          <MultiSelect
            label={t('webWork.opsForm.showAnswersAfter')}
            description={t('webWork.opsForm.showAnswersAfterHint')}
            placeholder={t('webWork.opsForm.sizePlaceholderHwl')}
            data={questions.filter((q) => q.value !== field.pullAnswerFromKey)}
            value={field.lookupLabelKeys ?? []}
            onChange={(keys) =>
              onChange({
                lookupLabelKeys: keys.filter((k) => k && k !== field.pullAnswerFromKey),
              })
            }
            disabled={readOnly || isError || !questions.length}
            searchable
            clearable
          />
          <Divider
            label={t('webWork.opsForm.howStaffBrowse')}
            labelPosition="left"
            mt="sm"
          />
          <Text size="xs" c="dimmed">
            {t('webWork.opsForm.eachSettingSeparate')}
          </Text>
          <Paper withBorder p="sm" radius="md">
            <Switch
              label={t('webWork.opsForm.filterBySource')}
              description={t('webWork.opsForm.filterBySourceHint')}
              checked={Boolean(field.lookupFilterKey)}
              onChange={(e) =>
                onChange({
                  lookupFilterKey: e.currentTarget.checked
                    ? (field.lookupFilterKey || questions[0]?.value)
                    : undefined,
                })
              }
              disabled={readOnly || isError || !questions.length}
            />
            {field.lookupFilterKey ? (
              <Select
                mt="sm"
                label={t('webWork.opsForm.filterQuestion')}
                description={t('webWork.opsForm.filterQuestionHint')}
                data={
                  questions.some((q) => q.value === field.lookupFilterKey)
                    ? questions
                    : uniqueSelectData([
                        {
                          value: field.lookupFilterKey,
                          label: t('webWork.opsForm.missingOnRef', { key: field.lookupFilterKey }),
                        },
                        ...questions,
                      ])
                }
                value={field.lookupFilterKey}
                onChange={(v) => onChange({ lookupFilterKey: v || undefined })}
                disabled={readOnly || isError}
                searchable
              />
            ) : null}
          </Paper>
          <Paper withBorder p="sm" radius="md">
            <Switch
              label={t('webWork.opsForm.showCount')}
              description={t('webWork.opsForm.showCountHint')}
              checked={field.lookupShowCount === true}
              onChange={(e) =>
                onChange({ lookupShowCount: e.currentTarget.checked ? true : undefined })
              }
              disabled={readOnly}
            />
          </Paper>
          <Paper withBorder p="sm" radius="md">
            <MultiSelect
              label={t('webWork.opsForm.minimumSize')}
              description={t('webWork.opsForm.minimumSizeHint')}
              placeholder={t('webWork.opsForm.sizePlaceholderLwh')}
              data={questions}
              value={field.lookupSizeKeys ?? []}
              onChange={(keys) =>
                onChange({
                  lookupSizeKeys: keys.filter(Boolean).length ? keys.filter(Boolean) : undefined,
                })
              }
              disabled={readOnly || isError || !questions.length}
              searchable
              clearable
            />
          </Paper>
          <Paper withBorder p="sm" radius="md">
            <Text size="sm" fw={600}>
              {t('webWork.opsForm.copyAnswers')}
            </Text>
            <Text size="xs" c="dimmed" mb="xs">
              {t('webWork.opsForm.copyAnswersHint')}
            </Text>
            <MultiSelect
              label={t('webWork.opsForm.questionsOnThisForm')}
              placeholder={t('webWork.opsForm.statusCategoryPlaceholder')}
              data={destFields}
              value={fillDests}
              onChange={(keys) => {
                const next: Record<string, string> = {};
                for (const key of keys) {
                  next[key] = fillMap[key] || questions[0]?.value || '';
                  if (!next[key]) delete next[key];
                }
                onChange({ lookupFillMap: Object.keys(next).length ? next : undefined });
              }}
              disabled={readOnly || !destFields.length}
              searchable
              clearable
            />
            {!destFields.length ? (
              <Text size="xs" c="warning" mt={6}>
                {t('webWork.opsForm.addOtherQuestionsFirst')}
              </Text>
            ) : null}
            {fillDests.map((dest) => (
              <Select
                key={dest}
                mt="xs"
                label={t('webWork.opsForm.fromOtherForm', {
                  label: destFields.find((d) => d.value === dest)?.label || dest,
                })}
                data={questions}
                value={fillMap[dest] || null}
                onChange={(v) =>
                  onChange({
                    lookupFillMap: { ...fillMap, [dest]: v || '' },
                  })
                }
                disabled={readOnly || isError}
                searchable
              />
            ))}
          </Paper>
          <Paper withBorder p="sm" radius="md">
            <Switch
              label={t('webWork.opsForm.allowQuickAdd')}
              description={t('webWork.opsForm.allowQuickAddHint')}
              checked={quickAdd.enabled === true}
              onChange={(e) =>
                onChange({
                  lookupQuickAdd: e.currentTarget.checked
                    ? { ...quickAdd, enabled: true }
                    : undefined,
                })
              }
              disabled={readOnly}
            />
            {quickAdd.enabled && !field.pullAnswerFromKey ? (
              <Text size="xs" c="warning" mt="xs">
                {t('webWork.opsForm.quickAddNeedsPull')}
              </Text>
            ) : null}
            {quickAdd.enabled ? (
              <Stack gap={8} mt="sm">
                <Switch
                  label={t('webWork.opsForm.managersOnly')}
                  description={t('webWork.opsForm.managersOnlyHint')}
                  checked={quickAdd.managersOnly === true}
                  onChange={(e) =>
                    onChange({
                      lookupQuickAdd: {
                        ...quickAdd,
                        managersOnly: e.currentTarget.checked ? true : undefined,
                      },
                    })
                  }
                  disabled={readOnly}
                />
                <MultiSelect
                  label={t('webWork.opsForm.alsoSendAnswers')}
                  description={t('webWork.opsForm.alsoSendAnswersHint')}
                  placeholder={t('webWork.opsForm.qualityDatePlaceholder')}
                  data={destFields}
                  value={quickSources}
                  onChange={(keys) => {
                    const next: Record<string, string> = {};
                    for (const key of keys) next[key] = quickMap[key] ?? '';
                    onChange({
                      lookupQuickAdd: {
                        ...quickAdd,
                        fieldMap: Object.keys(next).length ? next : undefined,
                      },
                    });
                  }}
                  disabled={readOnly || !destFields.length}
                  searchable
                  clearable
                />
                {quickSources.map((src) => (
                  <Select
                    key={src}
                    label={t('webWork.opsForm.toOtherForm', {
                      label: destFields.find((d) => d.value === src)?.label || src,
                    })}
                    placeholder={t('webWork.opsForm.whichQuestionOther')}
                    data={questions.filter((q) => q.value !== field.pullAnswerFromKey)}
                    value={quickMap[src] || null}
                    error={quickMap[src] ? undefined : t('webWork.opsForm.pickWhereAnswerGoes')}
                    onChange={(v) => {
                      const next = { ...quickMap, [src]: v ?? '' };
                      onChange({
                        lookupQuickAdd: {
                          ...quickAdd,
                          fieldMap: Object.keys(next).length ? next : undefined,
                        },
                      });
                    }}
                    disabled={readOnly || isError}
                    searchable
                    clearable
                  />
                ))}
              </Stack>
            ) : null}
          </Paper>
          <Divider label={t('webWork.opsForm.afterSubmit')} labelPosition="left" mt="sm" />
          <Paper withBorder p="sm" radius="md">
            <Switch
              label={t('webWork.opsForm.retireOnSubmit')}
              description={t('webWork.opsForm.retireOnSubmitHint')}
              checked={field.lookupRetireOnSubmit === true}
              onChange={(e) =>
                onChange({
                  lookupRetireOnSubmit: e.currentTarget.checked ? true : undefined,
                  lookupSplitIf:
                    e.currentTarget.checked || field.lookupSpawnPieces
                      ? field.lookupSplitIf
                      : undefined,
                })
              }
              disabled={readOnly}
            />
          </Paper>
          <Paper withBorder p="sm" radius="md">
            <Switch
              label={t('webWork.opsForm.spawnPieces')}
              description={t('webWork.opsForm.spawnPiecesHint')}
              checked={field.lookupSpawnPieces === true}
              onChange={(e) => {
                if (!e.currentTarget.checked) {
                  onChange({
                    lookupSpawnPieces: undefined,
                    lookupSpawnGroupKey: undefined,
                    lookupSpawnNumberKey: undefined,
                    lookupSpawnFieldMap: undefined,
                    lookupSplitIf: field.lookupRetireOnSubmit
                      ? field.lookupSplitIf
                      : undefined,
                  });
                  return;
                }
                const group = spawnGroup;
                const textChild = (group?.fields ?? []).find((item) => item.type === 'text');
                const map: Record<string, string> = {};
                const sizeTargets = field.lookupSizeKeys ?? [];
                const nums = (group?.fields ?? []).filter(
                  (item) => item.type === 'number' || item.type === 'integer',
                );
                nums.forEach((item, i) => {
                  if (sizeTargets[i]) map[item.key] = sizeTargets[i];
                });
                onChange({
                  lookupSpawnPieces: true,
                  lookupSpawnGroupKey: group?.key,
                  lookupSpawnNumberKey: textChild?.key,
                  lookupSpawnFieldMap: Object.keys(map).length ? map : undefined,
                  lookupRetireOnSubmit: true,
                });
              }}
              disabled={readOnly}
            />
            {!groups.length ? (
              <Text size="xs" c="warning" mt="xs">
                {t('webWork.opsForm.spawnNeedsGroup')}
              </Text>
            ) : null}
            {field.lookupSpawnPieces ? (
              <Stack gap={8} mt="sm">
                <Select
                  label={t('webWork.opsForm.lineGroup')}
                  data={groups}
                  value={field.lookupSpawnGroupKey ?? spawnGroup?.key ?? null}
                  onChange={(v) => onChange({ lookupSpawnGroupKey: v || undefined })}
                  disabled={readOnly}
                />
                <Select
                  label={t('webWork.opsForm.newItemNumber')}
                  description={t('webWork.opsForm.newItemNumberHint')}
                  data={pieceFields.filter((item) => {
                    const child = (spawnGroup?.fields ?? []).find((f) => f.key === item.value);
                    return child?.type === 'text';
                  })}
                  value={field.lookupSpawnNumberKey ?? null}
                  onChange={(v) => onChange({ lookupSpawnNumberKey: v || undefined })}
                  disabled={readOnly}
                />
                {(spawnGroup?.fields ?? [])
                  .filter(
                    (item) =>
                      item.key &&
                      item.key !== field.lookupSpawnNumberKey &&
                      (item.type === 'number' || item.type === 'integer' || item.type === 'text'),
                  )
                  .map((item) => (
                    <Select
                      key={item.key}
                      label={t('webWork.opsForm.toFieldOtherForm', { label: item.label || item.key })}
                      placeholder={t('webWork.opsForm.whichQuestionOtherNoQ')}
                      data={questions}
                      value={field.lookupSpawnFieldMap?.[item.key] ?? null}
                      onChange={(v) => {
                        const next = { ...(field.lookupSpawnFieldMap ?? {}) };
                        if (v) next[item.key] = v;
                        else delete next[item.key];
                        onChange({
                          lookupSpawnFieldMap: Object.keys(next).length ? next : undefined,
                        });
                      }}
                      disabled={readOnly || isError}
                      clearable
                      searchable
                    />
                  ))}
              </Stack>
            ) : null}
          </Paper>
          {field.lookupRetireOnSubmit || field.lookupSpawnPieces ? (
            <Paper withBorder p="sm" radius="md">
              <Text size="sm" fw={600} mb={4}>
                {t('webWork.opsForm.whenRun')}
              </Text>
              <Text size="xs" c="dimmed" mb="xs">
                {t('webWork.opsForm.whenRunHint')}
              </Text>
              <Group align="flex-end" wrap="wrap">
                <Select
                  label={t('webWork.opsForm.dependsOn')}
                  placeholder={t('webWork.opsForm.alwaysNoCondition')}
                  clearable
                  searchable
                  data={uniqueSelectData(
                    siblingFields
                      .flatMap(function walk(f: OpsFieldDefinition): OpsFieldDefinition[] {
                        if (f.type === 'group') return (f.fields ?? []).flatMap(walk);
                        return [f];
                      })
                      .filter(
                        (f) =>
                          f.key &&
                          f.key !== field.key &&
                          !isDisplayFieldType(f.type) &&
                          f.type !== 'subform' &&
                          f.type !== 'lookup',
                      )
                      .map((f) => ({
                        value: f.key,
                        label: `${f.label?.trim() || f.key} (${f.type})`,
                      })),
                  )}
                  value={field.lookupSplitIf?.field ?? null}
                  onChange={(v) =>
                    onChange({
                      lookupSplitIf: v
                        ? {
                            field: v,
                            op: field.lookupSplitIf?.op ?? 'eq',
                            value: field.lookupSplitIf?.value ?? '',
                          }
                        : undefined,
                    })
                  }
                  disabled={readOnly}
                  style={{ minWidth: 200 }}
                />
                {field.lookupSplitIf?.field ? (
                  <>
                    <Select
                      label={t('webWork.opsForm.condition')}
                      data={showIfOps(t)}
                      value={field.lookupSplitIf.op ?? 'eq'}
                      onChange={(v) =>
                        onChange({
                          lookupSplitIf: {
                            ...field.lookupSplitIf!,
                            field: field.lookupSplitIf!.field,
                            op: (v as OpsShowIfOp) ?? 'eq',
                          },
                        })
                      }
                      disabled={readOnly}
                      style={{ width: 160 }}
                    />
                    {(field.lookupSplitIf.op ?? 'eq') !== 'truthy' &&
                    (field.lookupSplitIf.op ?? 'eq') !== 'falsy' ? (
                      <WhatIfValueInput
                        field={{ ...field, showIf: field.lookupSplitIf }}
                        siblingFields={siblingFields}
                        readOnly={readOnly}
                        onChange={(value) =>
                          onChange({
                            lookupSplitIf: {
                              ...field.lookupSplitIf!,
                              field: field.lookupSplitIf!.field,
                              value,
                            },
                          })
                        }
                      />
                    ) : null}
                  </>
                ) : null}
              </Group>
            </Paper>
          ) : null}
          {isError ? (
            <Text size="xs" c="warning">
              {t('webWork.opsForm.refFormMissing')}
            </Text>
          ) : null}
          {pullMissing && !isError ? (
            <Text size="xs" c="warning">
              {t('webWork.opsForm.pullQuestionMissing')}
            </Text>
          ) : null}
        </>
      ) : null}
    </Stack>
  );
}

function PushToSubformSettings({
  field,
  formFields,
  readOnly,
  onChange,
}: {
  field: OpsFieldDefinition;
  formFields: OpsFieldDefinition[];
  readOnly?: boolean;
  onChange: (patch: Partial<OpsFieldDefinition>) => void;
}) {
  const { t } = useT();
  const targets = collectPushTargets(formFields).filter((item) => item.key !== field.key);
  const selectedTarget = targets.find((item) => item.key === field.pushToSubform?.subformKey);
  const isGroupTarget = selectedTarget?.type === 'group';
  const { data, isError } = useQuery({
    queryKey: ['ops-form', selectedTarget?.referenceFormId, 'push-to-subform'],
    queryFn: () => OpsFormsService.getForm(selectedTarget!.referenceFormId!),
    enabled: !!selectedTarget?.referenceFormId && selectedTarget?.type === 'subform',
    retry: false,
  });
  const childQuestions = referenceQuestionOptions(
    isGroupTarget ? selectedTarget?.fields : data?.fields,
  ).filter((option) => option.value !== field.key);
  const childMissing =
    !!field.pushToSubform?.childFieldKey &&
    !childQuestions.some((option) => option.value === field.pushToSubform?.childFieldKey);
  const enabled = !!field.pushToSubform?.subformKey;
  return (
    <Stack gap={6}>
      <Switch
        label={t('webWork.opsForm.copyIntoLine')}
        description={t('webWork.opsForm.copyIntoLineHint')}
        checked={enabled}
        onChange={(e) => {
          if (!e.currentTarget.checked) {
            onChange({ pushToSubform: undefined });
            return;
          }
          onChange({
            pushToSubform: {
              subformKey: targets[0]?.key ?? '',
              childFieldKey: field.pushToSubform?.childFieldKey ?? '',
            },
          });
        }}
        disabled={readOnly || !targets.length}
      />
      {!targets.length ? (
        <Text size="xs" c="dimmed">
          {t('webWork.opsForm.addRepeatFirst')}
        </Text>
      ) : null}
      {enabled ? (
        <>
          <Select
            label={t('webWork.opsForm.lineGroupOrForm')}
            data={uniqueSelectData(
              targets.map((item) => ({
                value: item.key,
                label:
                  item.type === 'group'
                    ? t('webWork.opsForm.groupSuffix', { label: item.label || item.key })
                    : t('webWork.opsForm.subformSuffix', { label: item.label || item.key }),
              })),
            )}
            value={field.pushToSubform?.subformKey || null}
            onChange={(v) =>
              onChange({
                pushToSubform: v
                  ? { subformKey: v, childFieldKey: '' }
                  : undefined,
              })
            }
            disabled={readOnly}
            searchable
          />
          <Select
            label={t('webWork.opsForm.childField')}
            description={t('webWork.opsForm.childFieldHint')}
            placeholder={t('webWork.opsForm.pickQuestion')}
            data={
              childMissing && field.pushToSubform?.childFieldKey
                ? uniqueSelectData([
                    {
                      value: field.pushToSubform.childFieldKey,
                      label: t('webWork.opsForm.missingSuffix', { key: field.pushToSubform.childFieldKey }),
                    },
                    ...childQuestions,
                  ])
                : childQuestions
            }
            value={field.pushToSubform?.childFieldKey || null}
            onChange={(v) =>
              onChange({
                pushToSubform: field.pushToSubform?.subformKey
                  ? {
                      subformKey: field.pushToSubform.subformKey,
                      childFieldKey: v ?? '',
                    }
                  : undefined,
              })
            }
            disabled={readOnly || (!isGroupTarget && (isError || !selectedTarget))}
            searchable
          />
        </>
      ) : null}
    </Stack>
  );
}

export function FieldListEditor({
  fields,
  dependencyOptions,
  onChange,
  readOnly,
  bg,
  usedKeys,
  parent,
  depth = 0,
  numericFieldOptions,
  enableRepeatUI = false,
  enableReorder = false,
  numberPrefix = '',
  mediaContextId = 'draft',
  allowLookup = false,
  lookupFormOptions = [],
  allowSubform = false,
  allowLookupAnswerPull = false,
  formulaOn = false,
  remainingOn = false,
  selectOtherOn = false,
  groupInheritOn = false,
  datetimeOn = false,
  allowVisibleTo = false,
  formFields,
  allowLeadLink = false,
}: {
  fields: OpsFieldDefinition[];
  dependencyOptions: { value: string; label: string }[];
  onChange: (fields: OpsFieldDefinition[]) => void;
  readOnly?: boolean;
  bg: string;
  usedKeys: Set<string>;
  parent?: OpsFieldDefinition;
  depth?: number;
  /** integer/number fields of the whole form — drives repeatable-group count. */
  numericFieldOptions?: { value: string; label: string }[];
  /** Show the "Repeatable section" editor on groups (standalone Forms builder only). */
  enableRepeatUI?: boolean;
  /** Number + up/down — standalone Forms builder only, not stage fields. */
  enableReorder?: boolean;
  /** Hierarchical label prefix, e.g. "2." for children of field 2. */
  numberPrefix?: string;
  mediaContextId?: string;
  allowLookup?: boolean;
  lookupFormOptions?: { value: string; label: string }[];
  /** Standalone Forms: embed another form as repeatable rows. */
  allowSubform?: boolean;
  /** Standalone Forms only. Off hides answer-pull builder controls. */
  allowLookupAnswerPull?: boolean;
  formulaOn?: boolean;
  remainingOn?: boolean;
  selectOtherOn?: boolean;
  groupInheritOn?: boolean;
  datetimeOn?: boolean;
  /** Standalone Forms: per-question "who sees this" picker. */
  allowVisibleTo?: boolean;
  /** Whole form fields — used to pick a sibling subform for Push to subform. */
  formFields?: OpsFieldDefinition[];
  /** Standalone Forms, top level: phone questions get "Link to lead". */
  allowLeadLink?: boolean;
}) {
  const { t } = useT();
  const rootFields = formFields ?? fields;
  const [moreOpen, setMoreOpen] = useState<Record<string, boolean>>({});
  const { data: team } = useQuery({
    queryKey: ['team-users'],
    queryFn: () => TeamService.listUsers(),
    staleTime: 30_000,
  });
  const workerOptions = (team ?? [])
    .filter((u) => u.status !== 'suspended')
    .map((u) => ({
      value: u.id,
      label: `${u.name || u.email}${u.role ? ` (${u.role})` : ''}`,
    }));

  const updateAt = (index: number, patch: Partial<OpsFieldDefinition>) => {
    onChange(fields.map((f, i) => (i === index ? { ...f, ...patch } : f)));
  };

  const removeAt = (index: number) => {
    onChange(fields.filter((_, i) => i !== index));
  };

  const moveAt = (index: number, direction: -1 | 1) => {
    const next = index + direction;
    if (next < 0 || next >= fields.length) return;
    const copy = [...fields];
    const [item] = copy.splice(index, 1);
    copy.splice(next, 0, item);
    onChange(copy);
  };

  const renameLabel = (index: number, label: string) => {
    updateAt(index, { label });
  };

  const optionsForField = (field: OpsFieldDefinition) => {
    if (parent?.key) {
      return uniqueSelectData([
        {
          value: parent.key,
          label: t('webWork.opsForm.parentSuffix', { label: parent.label || parent.key }),
        },
      ]);
    }
    return uniqueSelectData(
      dependencyOptions.filter((o) => o.value !== field.key),
    );
  };

  return (
    <Stack gap="sm">
      {fields.map((field, fi) => {
        const showIfData = optionsForField(field);
        const isDisplay = isDisplayFieldType(field.type);
        const rowId = field.cid || `field-idx-${depth}-${fi}`;
        const extrasOpen = !!moreOpen[rowId];
        const showMorePanel =
          !isDisplay || field.type === 'heading' || field.type === 'description';
        const typeData = [
          ...fieldTypes(t),
          ...(datetimeOn || field.type === 'datetime' ? [extraTypeOption(t, 'datetime')] : []),
          ...(formulaOn || field.type === 'formula' ? [extraTypeOption(t, 'formula')] : []),
          ...(allowLookup || field.type === 'lookup' ? [extraTypeOption(t, 'lookup')] : []),
          ...(allowSubform || field.type === 'subform' ? [extraTypeOption(t, 'subform')] : []),
        ];

        return (
          <Paper
            key={rowId}
            withBorder
            p="sm"
            radius="sm"
            bg={bg}
            ml={depth ? 12 : 0}
          >
            <Group align="flex-end" wrap="wrap" mb="xs" gap="sm">
              {enableReorder && (
                <Text size="sm" fw={700} c="dimmed" mb={4} style={{ minWidth: 28 }}>
                  {numberPrefix}
                  {fi + 1}
                </Text>
              )}
              <Box
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: 'grid',
                  gap: 8,
                  alignItems: 'end',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 168px), 1fr))',
                }}
              >
                <TextInput
                  label={
                    field.type === 'heading'
                      ? t('webWork.opsForm.headingText')
                      : field.type === 'description'
                        ? t('webWork.opsForm.descriptionText')
                        : field.type === 'divider'
                          ? t('webWork.opsForm.dividerLabel')
                          : t('webWork.opsForm.labelQuestion')
                  }
                  value={field.label}
                  onChange={(e) => renameLabel(fi, e.currentTarget.value)}
                  disabled={readOnly}
                />
                <Select
                  label={t('webWork.opsForm.type')}
                  data={typeData}
                  value={field.type}
                  onChange={(v) => {
                    const type = (v as OpsFieldType) ?? 'text';
                    if (type === 'subform') {
                      updateAt(fi, {
                        type,
                        repeatMode: field.repeatMode === 'count_field' ? 'count_field' : 'manual',
                        fields: [],
                        unique: undefined,
                        pushToSubform: undefined,
                      });
                      return;
                    }
                    updateAt(fi, {
                      type,
                      unique: fieldSupportsUnique(type) ? field.unique : undefined,
                      pushToSubform: fieldSupportsPushToSubform(type)
                        ? field.pushToSubform
                        : undefined,
                      phoneCountrySelect: type === 'phone' ? field.phoneCountrySelect : undefined,
      linkToLead: type === 'phone' ? field.linkToLead : undefined,
                      assigneeMode: type === 'assignee' ? field.assigneeMode : undefined,
                      assigneeRoles: type === 'assignee' ? field.assigneeRoles : undefined,
                      assigneeUserIds: type === 'assignee' ? field.assigneeUserIds : undefined,
                    });
                  }}
                  disabled={readOnly}
                  renderOption={renderFieldTypeOption(t)}
                  maxDropdownHeight={360}
                />
                {!isDisplay && field.type !== 'group' && (
                  <Select
                    label={t('app.required')}
                    data={[
                      { value: 'yes', label: t('app.yes') },
                      { value: 'no', label: t('app.no') },
                    ]}
                    value={field.required ? 'yes' : 'no'}
                    onChange={(v) => updateAt(fi, { required: v === 'yes' })}
                    disabled={readOnly}
                  />
                )}
                {!isDisplay && fieldSupportsUnique(field.type) && (
                  <Select
                    label={t('webWork.opsForm.unique')}
                    description={
                      field.type === 'lookup'
                        ? t('webWork.opsForm.uniqueLookupHint')
                        : t('webWork.opsForm.uniqueHint')
                    }
                    data={[
                      { value: 'yes', label: t('app.yes') },
                      { value: 'no', label: t('app.no') },
                    ]}
                    value={field.unique ? 'yes' : 'no'}
                    onChange={(v) => updateAt(fi, { unique: v === 'yes' ? true : undefined })}
                    disabled={readOnly}
                  />
                )}
                {allowVisibleTo && (
                  <Select
                    label={t('webWork.opsForm.whoCanSee')}
                    data={[
                      { value: 'all', label: t('webWork.opsForm.everyone') },
                      { value: 'users', label: t('webWork.opsForm.specificMembers') },
                    ]}
                    value={field.visibleTo?.mode === 'users' ? 'users' : 'all'}
                    onChange={(v) =>
                      updateAt(fi, {
                        visibleTo:
                          v === 'users'
                            ? { mode: 'users', userIds: field.visibleTo?.userIds ?? [] }
                            : undefined,
                      })
                    }
                    disabled={readOnly}
                  />
                )}
              </Box>
              {enableReorder && !readOnly && (
                <Group gap={2} wrap="nowrap" mb={4}>
                  <ActionIcon
                    variant="subtle"
                    aria-label={t('webWork.opsForm.moveUp')}
                    disabled={fi === 0}
                    onClick={() => moveAt(fi, -1)}
                  >
                    <IconChevronUp size={16} />
                  </ActionIcon>
                  <ActionIcon
                    variant="subtle"
                    aria-label={t('webWork.opsForm.moveDown')}
                    disabled={fi === fields.length - 1}
                    onClick={() => moveAt(fi, 1)}
                  >
                    <IconChevronDown size={16} />
                  </ActionIcon>
                </Group>
              )}
              {!readOnly && (
                <ActionIcon
                  color="danger"
                  variant="subtle"
                  aria-label={t('webWork.opsForm.removeField')}
                  onClick={() => removeAt(fi)}
                  mb={4}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              )}
            </Group>

            {allowVisibleTo && field.visibleTo?.mode === 'users' && (
              <MultiSelect
                mb="xs"
                label={t('webWork.opsForm.onlyThesePeople')}
                description={t('webWork.opsForm.onlyThesePeopleHint')}
                placeholder={t('webWork.opsForm.selectMembers')}
                data={uniqueSelectData(workerOptions)}
                value={field.visibleTo.userIds ?? []}
                onChange={(ids) => updateAt(fi, { visibleTo: { mode: 'users', userIds: ids } })}
                error={
                  (field.visibleTo.userIds ?? []).length === 0
                    ? t('webWork.opsForm.noMemberSelected')
                    : undefined
                }
                searchable
                disabled={readOnly}
              />
            )}

            {field.type === 'grid' && (
              <GridSetup field={field} onChange={(patch) => updateAt(fi, patch)} disabled={readOnly} />
            )}
            {(field.type === 'select' || field.type === 'multiselect') && (
              <div style={{ marginTop: 8 }}>
                <OptionsCommaInput
                  options={field.options}
                  onChange={(options) => updateAt(fi, { options })}
                  disabled={readOnly}
                />
              </div>
            )}
            {field.type === 'autonumber' && (
              <Group gap="sm" mt="xs" wrap="wrap">
                <TextInput
                  label={t('webWork.opsForm.autoNumberPrefix')}
                  placeholder="ORD-"
                  value={field.autoNumber?.prefix ?? ''}
                  onChange={(e) =>
                    updateAt(fi, { autoNumber: { ...field.autoNumber, prefix: e.currentTarget.value } })
                  }
                  disabled={readOnly}
                  w={140}
                />
                <NumberInput
                  label={t('webWork.opsForm.autoNumberPad')}
                  min={1}
                  max={12}
                  value={field.autoNumber?.pad ?? 4}
                  onChange={(v) =>
                    updateAt(fi, { autoNumber: { ...field.autoNumber, pad: Number(v) || 4 } })
                  }
                  disabled={readOnly}
                  w={120}
                />
                <NumberInput
                  label={t('webWork.opsForm.autoNumberStart')}
                  min={1}
                  value={field.autoNumber?.start ?? 1}
                  onChange={(v) =>
                    updateAt(fi, { autoNumber: { ...field.autoNumber, start: Number(v) || 1 } })
                  }
                  disabled={readOnly}
                  w={120}
                />
              </Group>
            )}
            {field.type === 'rollup' && (
              <RollupSetup
                field={field}
                formOptions={lookupFormOptions}
                readOnly={readOnly}
                onChange={(patch) => updateAt(fi, patch)}
              />
            )}
            {field.type === 'lookup' && (
              <Select
                label={t('webWork.opsForm.lookupSource')}
                data={[
                  { value: 'form', label: t('webWork.opsForm.lookupSource.form') },
                  { value: 'vendor', label: t('webWork.opsForm.lookupSource.vendor') },
                  { value: 'lead', label: t('webWork.opsForm.lookupSource.lead') },
                  { value: 'stock_item', label: t('webWork.opsForm.lookupSource.stock_item') },
                ]}
                value={field.referenceKind ?? 'form'}
                onChange={(v) =>
                  updateAt(fi, {
                    referenceKind: !v || v === 'form' ? undefined : (v as OpsFieldDefinition['referenceKind']),
                    ...(v && v !== 'form' ? { referenceFormId: undefined, pullAnswerFromKey: undefined } : {}),
                  })
                }
                disabled={readOnly}
                allowDeselect={false}
                mt="xs"
              />
            )}
            {field.type === 'lookup' && (!field.referenceKind || field.referenceKind === 'form') && (
              <>
                <Select
                  label={t('webWork.opsForm.referenceForm')}
                  placeholder={t('webWork.opsForm.pickForm')}
                  data={uniqueSelectData(lookupFormOptions)}
                  value={field.referenceFormId ?? null}
                  onChange={(v) =>
                    updateAt(fi, {
                      referenceFormId: v ?? undefined,
                      pullAnswerFromKey: undefined,
                    })
                  }
                  disabled={readOnly}
                  searchable
                  mt="xs"
                />
                {allowLookupAnswerPull ? (
                  <LookupAnswerPullSettings
                    field={field}
                    siblingFields={rootFields}
                    readOnly={readOnly}
                    onChange={(patch) => updateAt(fi, patch)}
                  />
                ) : null}
              </>
            )}
            {field.type === 'subform' && (
              <Select
                label={t('webWork.opsForm.formToEmbed')}
                description={t('webWork.opsForm.formToEmbedHint')}
                placeholder={t('webWork.opsForm.pickForm')}
                data={uniqueSelectData(lookupFormOptions)}
                value={field.referenceFormId ?? null}
                onChange={(v) => updateAt(fi, { referenceFormId: v ?? undefined })}
                disabled={readOnly}
                searchable
                mt="xs"
              />
            )}
            {formulaOn && field.type === 'formula' && (
              <FormulaExpressionEditor
                value={field.expression ?? ''}
                onChange={(expression) => updateAt(fi, { expression })}
                numberFields={numericAnswerFieldOptions(rootFields).filter(
                  (o) => o.value !== field.key,
                )}
                formFields={rootFields}
                selfKey={field.key}
                readOnly={readOnly}
              />
            )}
            {remainingOn && (field.type === 'number' || field.type === 'integer') && (
              <Switch
                mt="xs"
                label={t('webWork.opsForm.trackRemaining')}
                checked={field.trackRemaining === true}
                disabled={readOnly}
                onChange={(e) => updateAt(fi, { trackRemaining: e.currentTarget.checked })}
              />
            )}
            {field.type === 'assignee' && (
              <Stack gap={6} mt="xs">
                <Text size="sm" fw={500}>
                  {t('webWork.opsForm.whoInDropdown')}
                </Text>
                <Radio.Group
                  value={
                    field.assigneeMode === 'roles' || field.assigneeMode === 'users'
                      ? field.assigneeMode
                      : field.assigneeUserIds
                        ? 'users'
                        : field.assigneeRoles?.length
                          ? 'roles'
                          : 'all'
                  }
                  onChange={(v) => {
                    if (v === 'all') {
                      updateAt(fi, {
                        assigneeMode: 'all',
                        assigneeRoles: undefined,
                        assigneeUserIds: undefined,
                      });
                      return;
                    }
                    if (v === 'roles') {
                      updateAt(fi, {
                        assigneeMode: 'roles',
                        assigneeRoles: field.assigneeRoles?.length
                          ? field.assigneeRoles
                          : ['agent'],
                        assigneeUserIds: undefined,
                      });
                      return;
                    }
                    updateAt(fi, {
                      assigneeMode: 'users',
                      assigneeRoles: undefined,
                      assigneeUserIds: field.assigneeUserIds ?? [],
                    });
                  }}
                >
                  <Stack gap={6}>
                    <Radio value="all" label={t('webWork.opsForm.wholeTeam')} disabled={readOnly} />
                    <Radio value="roles" label={t('webWork.opsForm.byRole')} disabled={readOnly} />
                    <Radio value="users" label={t('webWork.opsForm.specificMembers')} disabled={readOnly} />
                  </Stack>
                </Radio.Group>
                {(field.assigneeMode === 'roles' ||
                  (!field.assigneeMode && !!field.assigneeRoles?.length)) && (
                  <Group pl="sm">
                    <Checkbox
                      label={t('webWork.opsForm.workers')}
                      checked={(field.assigneeRoles ?? ['agent']).includes('agent')}
                      disabled={readOnly}
                      onChange={(e) => {
                        const on = e.currentTarget.checked;
                        const prev: ('agent' | 'manager')[] = field.assigneeRoles ?? ['agent'];
                        const next: ('agent' | 'manager')[] = on
                          ? [...prev.filter((r) => r !== 'agent'), 'agent']
                          : prev.filter((r) => r !== 'agent');
                        updateAt(fi, {
                          assigneeRoles: next.length ? next : ['agent'],
                        });
                      }}
                    />
                    <Checkbox
                      label={t('webWork.opsForm.supervisors')}
                      checked={(field.assigneeRoles ?? []).includes('manager')}
                      disabled={readOnly}
                      onChange={(e) => {
                        const on = e.currentTarget.checked;
                        const prev: ('agent' | 'manager')[] = field.assigneeRoles ?? ['agent'];
                        const next: ('agent' | 'manager')[] = on
                          ? [...prev.filter((r) => r !== 'manager'), 'manager']
                          : prev.filter((r) => r !== 'manager');
                        updateAt(fi, {
                          assigneeRoles: next.length ? next : ['manager'],
                        });
                      }}
                    />
                  </Group>
                )}
                {(field.assigneeMode === 'users' ||
                  (!field.assigneeMode && field.assigneeUserIds)) && (
                  <MultiSelect
                    placeholder={t('webWork.opsForm.selectWorkersMembers')}
                    data={uniqueSelectData(workerOptions)}
                    value={field.assigneeUserIds ?? []}
                    onChange={(ids) => updateAt(fi, { assigneeUserIds: ids })}
                    searchable
                    disabled={readOnly}
                  />
                )}
              </Stack>
            )}
            {field.type === 'phone' && (
              <Switch
                mt="xs"
                label={t('webWork.opsForm.pickCountry')}
                description={t('webWork.opsForm.pickCountryHint')}
                checked={field.phoneCountrySelect === true}
                disabled={readOnly}
                onChange={(e) =>
                  updateAt(fi, { phoneCountrySelect: e.currentTarget.checked || undefined })
                }
              />
            )}
            {field.type === 'phone' && allowLeadLink && !parent && (
              <Switch
                mt="xs"
                label={t('webWork.opsForm.linkToLead')}
                description={t('webWork.opsForm.linkToLeadHint')}
                checked={field.linkToLead === true}
                disabled={readOnly}
                onChange={(e) => {
                  const on = e.currentTarget.checked;
                  // One linked phone per form: switching this on unlinks the others.
                  onChange(
                    fields.map((f, i) =>
                      i === fi
                        ? { ...f, linkToLead: on || undefined }
                        : on && f.linkToLead
                          ? { ...f, linkToLead: undefined }
                          : f,
                    ),
                  );
                }}
              />
            )}
            {selectOtherOn && field.type === 'select' && (
              <Switch
                mt="xs"
                label={t('webWork.opsForm.allowAddOption')}
                checked={field.allowAddOption === true}
                disabled={readOnly}
                onChange={(e) => updateAt(fi, { allowAddOption: e.currentTarget.checked })}
              />
            )}
            {groupInheritOn && field.type === 'group' && (
              <Select
                mt="xs"
                label={t('webWork.opsForm.inheritFrom')}
                description={t('webWork.opsForm.inheritFromHint')}
                placeholder={t('webWork.opsForm.parentFieldOptional')}
                clearable
                data={parentLevelInheritOptions(rootFields, field.key)}
                value={field.inheritFromKey ?? null}
                onChange={(v) => updateAt(fi, { inheritFromKey: v || undefined })}
                disabled={readOnly}
                searchable
              />
            )}
            {field.type === 'file' && (
              <Group mb="xs" mt="xs" wrap="wrap">
                <Select
                  label={t('webWork.opsForm.workerCanUpload')}
                  data={[
                    { value: 'image', label: t('webWork.opsForm.photosOnly') },
                    { value: 'video', label: t('webWork.opsForm.videosOnly') },
                    { value: 'audio', label: t('webWork.opsForm.audioOnly') },
                    { value: 'any', label: t('webWork.opsForm.anyFile') },
                  ]}
                  value={field.accept ?? 'any'}
                  onChange={(v) =>
                    updateAt(fi, {
                      accept: (v as 'image' | 'video' | 'audio' | 'any') || 'any',
                    })
                  }
                  disabled={readOnly}
                  style={{ width: 180 }}
                />
                <NumberInput
                  label={t('webWork.opsForm.maxFiles')}
                  value={field.maxFiles ?? 3}
                  onChange={(v) =>
                    updateAt(fi, {
                      maxFiles: Math.min(Math.max(Number(v) || 3, 1), 10),
                    })
                  }
                  min={1}
                  max={10}
                  disabled={readOnly}
                  style={{ width: 110 }}
                />
              </Group>
            )}

            {showMorePanel && (
              <>
                <Button
                  variant="subtle"
                  color="neutral"
                  size="xs"
                  mt="xs"
                  rightSection={
                    extrasOpen ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />
                  }
                  onClick={() =>
                    setMoreOpen((prev) => ({ ...prev, [rowId]: !prev[rowId] }))
                  }
                >
                  {extrasOpen
                    ? t('webWork.opsForm.hideOptions')
                    : fieldHasConfiguredExtras(field)
                      ? t('webWork.opsForm.moreOptionsConfigured')
                      : t('webWork.opsForm.moreOptions')}
                </Button>
                <Collapse expanded={extrasOpen} keepMounted>
                  <Stack gap="xs" mt="xs">
            {!isDisplay && (
              <TextInput
                label={t('webWork.opsForm.fieldKey')}
                description={t('webWork.opsForm.fieldKeyHint')}
                value={field.key}
                readOnly
                disabled
              />
            )}
            {(field.type === 'number' || field.type === 'integer' || field.type === 'formula') && (
              <UnitPicker
                value={field.unit ?? ''}
                disabled={readOnly}
                onChange={(unit) => updateAt(fi, { unit })}
              />
            )}
            {(field.type === 'number' || field.type === 'integer') && (
              <Group grow align="flex-start">
                <Select
                  label={t('webWork.opsForm.autoFillFrom')}
                  description={t('webWork.opsForm.autoFillFromHint')}
                  placeholder={t('webWork.opsForm.autoFillOff')}
                  data={autoFillSourceOptions(rootFields, field.key)}
                  value={field.autoFill?.fromKey ?? null}
                  onChange={(fromKey) =>
                    updateAt(fi, {
                      autoFill: fromKey
                        ? { fromKey, percent: field.autoFill?.percent ?? 100 }
                        : undefined,
                    })
                  }
                  clearable
                  searchable
                  disabled={readOnly}
                />
                {field.autoFill && (
                  <NumberInput
                    label={t('webWork.opsForm.autoFillPercent')}
                    value={field.autoFill.percent}
                    onChange={(v) =>
                      updateAt(fi, {
                        autoFill: { fromKey: field.autoFill!.fromKey, percent: Number(v) || 0 },
                      })
                    }
                    min={0.01}
                    max={1000}
                    decimalScale={2}
                    suffix="%"
                    required
                    disabled={readOnly}
                  />
                )}
              </Group>
            )}
            {(field.type === 'number' || field.type === 'integer') && (
              <TextInput
                label={t('webWork.opsForm.emptyFormula')}
                description={t('webWork.opsForm.emptyFormulaHint')}
                placeholder="ROUND({length} * {height} * {total_pieces} / 144, 2)"
                value={field.emptyFormula ?? ''}
                onChange={(e) => updateAt(fi, { emptyFormula: e.currentTarget.value || undefined })}
                disabled={readOnly}
              />
            )}
            {!isDisplay && field.type !== 'group' && (
              <Textarea
                label={t('webWork.opsForm.helpText')}
                description={t('webWork.opsForm.helpTextHint')}
                value={field.helpText ?? ''}
                onChange={(e) =>
                  updateAt(fi, { helpText: e.currentTarget.value || undefined })
                }
                disabled={readOnly}
                minRows={1}
              />
            )}
            {!isDisplay && field.type !== 'group' && (
              <Paper withBorder p="xs" radius="sm">
                <Stack gap="xs">
                  <Text size="xs" fw={600}>
                    {t('webWork.opsForm.ai.title')}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {t('webWork.opsForm.ai.intro')}
                  </Text>
                  <Textarea
                    label={t('webWork.opsForm.ai.hint')}
                    description={t('webWork.opsForm.ai.hintHelp')}
                    value={field.aiHint ?? ''}
                    onChange={(e) => updateAt(fi, { aiHint: e.currentTarget.value || undefined })}
                    disabled={readOnly}
                    minRows={1}
                    maxLength={500}
                  />
                  <TagsInput
                    label={t('webWork.opsForm.ai.aliases')}
                    description={t('webWork.opsForm.ai.aliasesHelp')}
                    value={field.aliases ?? []}
                    onChange={(v) => updateAt(fi, { aliases: v.length ? v.slice(0, 30) : undefined })}
                    disabled={readOnly}
                    clearable
                  />
                  <Group grow align="flex-start">
                    <TextInput
                      label={t('webWork.opsForm.ai.example')}
                      value={field.example ?? ''}
                      onChange={(e) => updateAt(fi, { example: e.currentTarget.value || undefined })}
                      disabled={readOnly}
                    />
                    <TextInput
                      label={t('webWork.opsForm.ai.default')}
                      description={t('webWork.opsForm.ai.defaultHelp')}
                      value={field.defaultValue === undefined ? '' : String(field.defaultValue)}
                      onChange={(e) => updateAt(fi, { defaultValue: e.currentTarget.value || undefined })}
                      disabled={readOnly}
                    />
                  </Group>
                  {(field.type === 'select' || field.type === 'multiselect') &&
                    (field.options ?? []).filter(Boolean).map((opt) => (
                      <TagsInput
                        key={opt}
                        label={t('webWork.opsForm.ai.optionAliases', { option: opt })}
                        value={field.optionAliases?.[opt] ?? []}
                        onChange={(v) => {
                          const next = { ...(field.optionAliases ?? {}) };
                          if (v.length) next[opt] = v.slice(0, 30);
                          else delete next[opt];
                          updateAt(fi, { optionAliases: Object.keys(next).length ? next : undefined });
                        }}
                        disabled={readOnly}
                        clearable
                      />
                    ))}
                </Stack>
              </Paper>
            )}
            {field.type !== 'divider' && (
              <Stack gap={4}>
                <Text size="xs" fw={600}>
                  {t('webWork.opsForm.exampleFiles')}
                </Text>
                <OpsFileAttachments
                  files={field.helpMedia ?? []}
                  onChange={(helpMedia) =>
                    updateAt(fi, { helpMedia: helpMedia.length ? helpMedia : undefined })
                  }
                  disabled={readOnly}
                  accept="any"
                  maxFiles={6}
                  contextId={mediaContextId}
                  addLabel={t('webWork.opsForm.attachExample')}
                />
              </Stack>
            )}
            {!isDisplay &&
              fieldSupportsPushToSubform(field.type) &&
              (allowSubform || enableRepeatUI) && (
              <PushToSubformSettings
                field={field}
                formFields={rootFields}
                readOnly={readOnly}
                onChange={(patch) => updateAt(fi, patch)}
              />
            )}
            {!isDisplay && (
              <Paper withBorder p="xs" radius="sm" bg="transparent">

                <Text size="xs" fw={600} mb={6}>
                  {parent
                    ? t('webWork.opsForm.whatIfFollowUp')
                    : t('webWork.opsForm.whatIfShowOnly')}
                </Text>
                {showIfData.length === 0 && !parent ? (
                  <Text size="xs" c="dimmed">
                    {t('webWork.opsForm.addQuestionFirst')}
                  </Text>
                ) : (
                  <Group align="flex-end" wrap="wrap">
                    <Select
                      label={t('webWork.opsForm.dependsOn')}
                      placeholder={parent ? t('webWork.opsForm.parentQuestion') : t('webWork.opsForm.alwaysShow')}
                      clearable={!parent}
                      data={showIfData}
                      value={
                        field.showIf?.field &&
                        showIfData.some((o) => o.value === field.showIf?.field)
                          ? field.showIf.field
                          : parent?.key ?? null
                      }
                      onChange={(v) =>
                        updateAt(fi, {
                          showIf: v
                            ? {
                                field: v,
                                op: field.showIf?.op ?? (parent ? 'truthy' : 'eq'),
                                value: field.showIf?.value ?? '',
                              }
                            : undefined,
                        })
                      }
                      disabled={readOnly || showIfData.length === 0}
                      style={{ minWidth: 180 }}
                    />
                    {(field.showIf?.field || parent?.key) && (
                      <>
                        <Select
                          label={t('webWork.opsForm.condition')}
                          data={showIfOps(t)}
                          value={field.showIf?.op ?? 'truthy'}
                          onChange={(v) =>
                            updateAt(fi, {
                              showIf: {
                                field: field.showIf?.field || parent!.key,
                                op: (v as OpsShowIfOp) ?? 'truthy',
                                value: field.showIf?.value ?? '',
                              },
                            })
                          }
                          disabled={readOnly}
                          style={{ width: 160 }}
                        />
                        {(field.showIf?.op ?? 'truthy') !== 'truthy' &&
                          (field.showIf?.op ?? 'truthy') !== 'falsy' && (
                            <WhatIfValueInput
                              field={field}
                              parent={parent}
                              siblingFields={fields}
                              readOnly={readOnly}
                              onChange={(value) =>
                                updateAt(fi, {
                                  showIf: {
                                    field: field.showIf?.field || parent!.key,
                                    op: field.showIf?.op ?? 'eq',
                                    value,
                                  },
                                })
                              }
                            />
                          )}
                      </>
                    )}
                  </Group>
                )}
                {parent && (
                  <Text size="xs" c="dimmed" mt={6}>
                    {t('webWork.opsForm.followUpBelongs', { label: parent.label })}
                  </Text>
                )}
              </Paper>
            )}

            {(field.type === 'group' || field.type === 'subform') && enableRepeatUI && (() => {
              const mode =
                field.repeatMode ?? (field.repeatFromField ? 'count_field' : 'no');
              return (
              <Paper withBorder p="xs" radius="sm" mb="xs" bg="transparent">
                <Text size="xs" fw={600} mb={6}>
                  {t('webWork.opsForm.repeatableSection')}
                </Text>
                <Group align="flex-end" wrap="wrap">
                  <Select
                    label={t('webWork.opsForm.canRepeat')}
                    data={
                      field.type === 'subform'
                        ? [
                            { value: 'count_field', label: t('webWork.opsForm.repeatCount') },
                            { value: 'manual', label: t('webWork.opsForm.repeatManual') },
                          ]
                        : [
                            { value: 'no', label: t('app.no') },
                            { value: 'count_field', label: t('webWork.opsForm.repeatCount') },
                            { value: 'manual', label: t('webWork.opsForm.repeatManual') },
                          ]
                    }
                    value={field.type === 'subform' && mode === 'no' ? 'manual' : mode}
                    onChange={(v) => {
                      if (v === 'manual') {
                        updateAt(fi, { repeatMode: 'manual', repeatFromField: undefined });
                      } else if (v === 'count_field') {
                        updateAt(fi, {
                          repeatMode: 'count_field',
                          repeatFromField:
                            field.repeatFromField || numericFieldOptions?.[0]?.value,
                        });
                      } else {
                        updateAt(fi, { repeatMode: undefined, repeatFromField: undefined });
                      }
                    }}
                    disabled={readOnly}
                    style={{ minWidth: 220 }}
                  />
                  {mode === 'count_field' && (
                    <Select
                      label={t('webWork.opsForm.countField')}
                      description={t('webWork.opsForm.countFieldHint')}
                      data={numericFieldOptions ?? []}
                      value={field.repeatFromField ?? null}
                      onChange={(v) => updateAt(fi, { repeatFromField: v ?? undefined })}
                      disabled={readOnly || (numericFieldOptions ?? []).length === 0}
                      style={{ minWidth: 200 }}
                    />
                  )}
                  {mode !== 'no' && (
                    <>
                      <TextInput
                        label={t('webWork.opsForm.itemLabel')}
                        description={t('webWork.opsForm.itemLabelHint')}
                        placeholder={t('webWork.opsForm.defaultItem')}
                        value={field.repeatItemLabel ?? ''}
                        onChange={(e) =>
                          updateAt(fi, { repeatItemLabel: e.currentTarget.value || undefined })
                        }
                        disabled={readOnly}
                        style={{ width: 140 }}
                      />
                      <NumberInput
                        label={t('webWork.opsForm.max')}
                        value={field.repeatMax ?? 50}
                        onChange={(v) =>
                          updateAt(fi, { repeatMax: Number(v) > 0 ? Number(v) : 50 })
                        }
                        min={1}
                        max={200}
                        disabled={readOnly}
                        style={{ width: 90 }}
                      />
                    </>
                  )}
                </Group>
                {mode === 'count_field' && (numericFieldOptions ?? []).length === 0 && (
                  <Text size="xs" c="warning" mt={6}>
                    {t('webWork.opsForm.addNumberFirst')}
                  </Text>
                )}
              </Paper>
              );
            })()}

            {!isDisplay &&
              field.type !== 'subform' &&
              (field.type === 'group' || (field.fields?.length ?? 0) > 0 || !readOnly) && (
                <Stack gap={6} mt="xs">
                  <Text size="xs" fw={600}>
                    {field.type === 'group'
                      ? t('webWork.opsForm.subFieldsInGroup')
                      : t('webWork.opsForm.followUpSubFields')}
                  </Text>
                  <FieldListEditor
                    fields={field.fields ?? []}
                    dependencyOptions={uniqueSelectData([
                      ...(field.type !== 'group' &&
                      field.key &&
                      !isDisplayFieldType(field.type)
                        ? [
                            {
                              value: field.key,
                              label: t('webWork.opsForm.parentSuffix', { label: field.label || field.key }),
                            },
                          ]
                        : []),
                      ...dependencyOptions,
                    ])}
                    onChange={(children) => updateAt(fi, { fields: children })}
                    readOnly={readOnly}
                    bg={bg}
                    usedKeys={usedKeys}
                    parent={field.type === 'group' ? parent : field}
                    depth={depth + 1}
                    numericFieldOptions={numericFieldOptions}
                    enableRepeatUI={enableRepeatUI}
                    enableReorder={enableReorder}
                    numberPrefix={`${numberPrefix}${fi + 1}.`}
                    mediaContextId={mediaContextId}
                    allowLookup={allowLookup}
                    lookupFormOptions={lookupFormOptions}
                    allowSubform={allowSubform}
                    allowLookupAnswerPull={allowLookupAnswerPull}
                    formulaOn={formulaOn}
                    remainingOn={remainingOn}
                    selectOtherOn={selectOtherOn}
                    groupInheritOn={groupInheritOn}
                    datetimeOn={datetimeOn}
                    allowVisibleTo={allowVisibleTo}
                    formFields={rootFields}
                  />
                  {!readOnly && (
                    <Button
                      variant="subtle"
                      size="compact-xs"
                      leftSection={<IconPlus size={12} />}
                      onClick={() => {
                        const keys = new Set(usedKeys);
                        const followParent = field.type === 'group' ? parent : field;
                        const child = blankField(keys, {
                          label: 'Follow-up field',
                          showIf: followParent
                            ? defaultShowIfForParent(followParent)
                            : undefined,
                        });
                        for (const k of keys) usedKeys.add(k);
                        updateAt(fi, {
                          fields: [...(field.fields ?? []), child],
                        });
                      }}
                    >
                      {t('webWork.opsForm.addSubField')}
                    </Button>
                  )}
                </Stack>
              )}
                  </Stack>
                </Collapse>
              </>
            )}
          </Paper>
        );
      })}
    </Stack>
  );
}

function WhatIfValueInput({
  field,
  parent,
  siblingFields,
  readOnly,
  onChange,
}: {
  field: OpsFieldDefinition;
  parent?: OpsFieldDefinition;
  siblingFields: OpsFieldDefinition[];
  readOnly?: boolean;
  onChange: (value: string | string[]) => void;
}) {
  const { t } = useT();
  const dependsOn = field.showIf?.field || parent?.key || '';
  const findInTree = (list: OpsFieldDefinition[]): OpsFieldDefinition | undefined => {
    for (const f of list ?? []) {
      if (f.key === dependsOn) return f;
      const nested = findInTree(f.fields ?? []);
      if (nested) return nested;
    }
    return undefined;
  };
  const source =
    (parent && dependsOn === parent.key ? parent : undefined) ||
    findInTree(siblingFields);
  const optionData = uniqueSelectData(
    (source?.options ?? []).map((o) => ({ value: o, label: o })),
  );
  const current = Array.isArray(field.showIf?.value)
    ? field.showIf.value.join(', ')
    : String(field.showIf?.value ?? '');

  if (optionData.length > 0 && field.showIf?.op !== 'in') {
    return (
      <Select
        label={t('webWork.opsForm.value')}
        searchable
        data={optionData}
        value={current || null}
        onChange={(v) => onChange(v ?? '')}
        disabled={readOnly}
        style={{ minWidth: 140 }}
      />
    );
  }

  return (
    <TextInput
      label={t('webWork.opsForm.value')}
      placeholder={field.showIf?.op === 'in' ? 'a, b, c' : t('webWork.opsForm.expectedAnswer')}
      value={current}
      onChange={(e) => {
        const raw = e.currentTarget.value;
        onChange(
          field.showIf?.op === 'in'
            ? uniqueStrings(raw.split(',').map((s) => s.trim()))
            : raw,
        );
      }}
      disabled={readOnly}
      style={{ flex: 1, minWidth: 140 }}
    />
  );
}

const ROLLUP_OPS = ['sum', 'count', 'latest', 'min', 'max'] as const;

/** type=rollup: which form's entries, the question linking them here, and how to fold them. */
function RollupSetup({
  field,
  formOptions,
  readOnly,
  onChange,
}: {
  field: OpsFieldDefinition;
  formOptions: { value: string; label: string }[];
  readOnly?: boolean;
  onChange: (patch: Partial<OpsFieldDefinition>) => void;
}) {
  const { t } = useT();
  const cfg = field.rollup ?? { formId: '', linkKey: '', op: 'sum' as const };
  const set = (patch: Partial<NonNullable<OpsFieldDefinition['rollup']>>) =>
    onChange({ rollup: { ...cfg, ...patch } });
  const { data: source } = useQuery({
    queryKey: ['ops-form', cfg.formId],
    queryFn: () => OpsFormsService.getForm(cfg.formId),
    enabled: !!cfg.formId,
    staleTime: 60_000,
    retry: false,
  });
  const leaves: { value: string; label: string; type: string }[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      if (f.key && !isDisplayFieldType(f.type) && f.type !== 'group') {
        leaves.push({ value: f.key, label: `${f.label || f.key} (${f.key})`, type: f.type });
      }
      if (f.type === 'group' && !f.repeatFromField && f.repeatMode !== 'manual') walk(f.fields);
    }
  };
  walk((source?.fields ?? []) as OpsFieldDefinition[]);
  const links = leaves.filter((f) => f.type === 'lookup');
  return (
    <Stack gap={6} mt="xs">
      <Select
        label={t('webWork.opsForm.rollupForm')}
        placeholder={t('webWork.opsForm.pickForm')}
        data={uniqueSelectData(formOptions)}
        value={cfg.formId || null}
        onChange={(v) => set({ formId: v ?? '', linkKey: '', valueKey: undefined, filter: undefined })}
        disabled={readOnly}
        searchable
      />
      <Group gap="sm" wrap="wrap" align="flex-end">
        <Select
          label={t('webWork.opsForm.rollupLink')}
          description={t('webWork.opsForm.rollupLinkHint')}
          data={uniqueSelectData(links)}
          value={cfg.linkKey || null}
          onChange={(v) => set({ linkKey: v ?? '' })}
          disabled={readOnly || !cfg.formId}
          w={240}
        />
        <Select
          label={t('webWork.opsForm.rollupOp')}
          data={ROLLUP_OPS.map((op) => ({ value: op, label: t(`webWork.opsForm.rollupOp.${op}`) }))}
          value={cfg.op}
          onChange={(v) => set({ op: (v as (typeof ROLLUP_OPS)[number]) ?? 'sum' })}
          disabled={readOnly}
          allowDeselect={false}
          w={160}
        />
        {cfg.op !== 'count' && (
          <Select
            label={t('webWork.opsForm.rollupValue')}
            data={uniqueSelectData(leaves)}
            value={cfg.valueKey ?? null}
            onChange={(v) => set({ valueKey: v ?? undefined })}
            disabled={readOnly || !cfg.formId}
            searchable
            w={240}
          />
        )}
      </Group>
      <Group gap="sm" wrap="wrap" align="flex-end">
        <Select
          label={t('webWork.opsForm.rollupFilter')}
          description={t('webWork.opsForm.rollupFilterHint')}
          data={uniqueSelectData(leaves)}
          value={cfg.filter?.field ?? null}
          onChange={(v) => set({ filter: v ? { field: v, op: 'eq', value: cfg.filter?.value ?? '' } : undefined })}
          disabled={readOnly || !cfg.formId}
          clearable
          w={240}
        />
        {cfg.filter?.field && (
          <TextInput
            label={t('webWork.opsForm.rollupFilterValue')}
            value={String(cfg.filter.value ?? '')}
            onChange={(e) => set({ filter: { ...cfg.filter!, value: e.currentTarget.value } })}
            disabled={readOnly}
            w={200}
          />
        )}
      </Group>
    </Stack>
  );
}
