'use client';

import { useMemo, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Code,
  Collapse,
  Group,
  Paper,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBackspace, IconChevronDown, IconChevronUp, IconX } from '@tabler/icons-react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  evaluateFormula,
  extractFormulaRefs,
  replaceFormulaKeysWithLabels,
  validateFormula,
} from './ops-formula';
import {
  collectAnswerFieldKeys,
  collectAnswerLeaves,
  collectSubformFields,
  expandGridCells,
  isDisplayFieldType,
  type OpsFieldDefinition,
} from './ops-field-types';
import { OpsFormsService, type OpsFormulaPreset } from '@/services/operations.service';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';

export type FormulaNumberField = { value: string; label: string };

type T = ReturnType<typeof useT>['t'];

const OPS = [
  { insert: ' + ', label: '+' },
  { insert: ' - ', label: '−' },
  { insert: ' * ', label: '×' },
  { insert: ' / ', label: '÷' },
  { insert: '(', label: '(' },
  { insert: ')', label: ')' },
  { insert: ', ', label: ',' },
] as const;

const COMPARISONS = ['=', '!=', '<', '<=', '>', '>=', 'AND', 'OR'] as const;

const FUNCTION_HELP = [
  { fn: 'SUM', sig: 'SUM(a, …)', help: 'webWork.opsUi.fnSum' },
  { fn: 'AVG', sig: 'AVG(a, …)', help: 'webWork.opsUi.fnAvg' },
  { fn: 'MIN', sig: 'MIN(a, …)', help: 'webWork.opsUi.fnMin' },
  { fn: 'MAX', sig: 'MAX(a, …)', help: 'webWork.opsUi.fnMax' },
  { fn: 'COUNT', sig: 'COUNT(a, …)', help: 'webWork.opsUi.fnCount' },
  { fn: 'ROUND', sig: 'ROUND(x, n)', help: 'webWork.opsUi.fnRound' },
  { fn: 'FLOOR', sig: 'FLOOR(x)', help: 'webWork.opsUi.fnFloor' },
  { fn: 'CEIL', sig: 'CEIL(x)', help: 'webWork.opsUi.fnCeil' },
  { fn: 'ABS', sig: 'ABS(x)', help: 'webWork.opsUi.fnAbs' },
  { fn: 'IF', sig: 'IF(condition, a, b)', help: 'webWork.opsUi.fnIf' },
] as const;

const PRESETS_QUERY = ['ops-formula-presets'] as const;

function shortLabel(field: FormulaNumberField) {
  return field.label.replace(/\s*\([^)]+\)\s*$/, '').trim() || field.value;
}

function labelMap(fields: FormulaNumberField[]) {
  return new Map(fields.map((f) => [f.value, shortLabel(f)]));
}

function prettyFormula(expr: string, labels: Map<string, string>) {
  return replaceFormulaKeysWithLabels(expr, labels).replace(/\*/g, '×').replace(/\//g, '÷');
}

function popToken(expr: string): string {
  const t = expr.trimEnd();
  const field = t.match(/\{[A-Za-z_][A-Za-z0-9_.]*\}$/);
  if (field) return t.slice(0, -field[0].length).trimEnd();
  const fn = t.match(/[A-Za-z]+\($/);
  if (fn) return t.slice(0, -fn[0].length).trimEnd();
  const word = t.match(/(AND|OR|NOT)$/i);
  if (word) return t.slice(0, -word[0].length).trimEnd();
  const op2 = t.match(/(<=|>=|!=|<>|==)$/);
  if (op2) return t.slice(0, -2).trimEnd();
  const op = t.match(/[+\-*/%^()=<>,]$/);
  if (op) return t.slice(0, -1).trimEnd();
  const num = t.match(/(\d+\.?\d*)$/);
  if (num) return t.slice(0, -num[1].length).trimEnd();
  return t.slice(0, -1);
}

type Builtin = { id: string; label: string; expression: string };

/** Neutral starters built from the form's own fields — no industry formulas. */
function builtinTemplates(
  numberFields: FormulaNumberField[],
  listFields: FormulaNumberField[],
  t: T,
): Builtin[] {
  const [a, b, c] = numberFields.map((f) => f.value);
  const out: Builtin[] = [];
  if (a && b) out.push({ id: 'area', label: t('webWork.opsUi.tplArea'), expression: `{${a}} * {${b}}` });
  if (a && b && c) {
    out.push({ id: 'volume', label: t('webWork.opsUi.tplVolume'), expression: `{${a}} * {${b}} * {${c}}` });
  }
  if (a && b) {
    out.push({ id: 'percent', label: t('webWork.opsUi.tplPercent'), expression: `{${a}} / {${b}} * 100` });
  }
  const list = listFields[0]?.value;
  if (list) {
    out.push({ id: 'rows', label: t('webWork.opsUi.tplTotalRows'), expression: `SUM({${list}})` });
    const part = list.split('.')[1];
    const total = numberFields.find((f) => f.value !== part)?.value;
    if (total && numberFields.some((f) => f.value === part)) {
      out.push({
        id: 'share',
        label: t('webWork.opsUi.tplShare'),
        expression: `{${total}} * {${part}} / SUM({${list}})`,
      });
    }
  }
  return out;
}

/** Sample answers for the example line: fields 10, 20, 30…; list rows 10 and 20; parent 100. */
function sampleScope(
  expression: string,
  numberFields: FormulaNumberField[],
  labels: Map<string, string>,
) {
  const values: Record<string, unknown> = {};
  numberFields.forEach((f, i) => {
    values[f.value] = (i + 1) * 10;
  });
  const lists: Record<string, Record<string, unknown>[]> = {};
  const parent: Record<string, unknown> = {};
  const inputs: string[] = [];
  for (const ref of extractFormulaRefs(expression)) {
    if (ref.kind === 'key') {
      if (ref.key in values) inputs.push(`${labels.get(ref.key) ?? ref.key}=${values[ref.key]}`);
    } else if (ref.kind === 'parent') {
      parent[ref.key] = 100;
      inputs.push(`parent.${ref.key}=100`);
    } else {
      const path = `${ref.group}.${ref.child}`;
      const rows = (lists[ref.group] = lists[ref.group] ?? [{}, {}]);
      rows[0][ref.child] = 10;
      rows[1][ref.child] = 20;
      inputs.push(`${labels.get(path) ?? path}=[10, 20]`);
    }
  }
  return { values, lists, parent, inputs };
}

function errorStatus(err: unknown): number | undefined {
  const e = err as { status?: number; response?: { status?: number } } | null;
  return e?.status ?? e?.response?.status;
}

/** Keys a formula in this form may name, and list paths it may aggregate. */
export function formulaScopeForFields(rootFields: OpsFieldDefinition[]): {
  knownKeys: string[];
  listKeys: string[];
  listFields: FormulaNumberField[];
} {
  const known = new Set(collectAnswerFieldKeys(rootFields));
  const listKeys: string[] = [];
  const listFields: FormulaNumberField[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      if (!f) continue;
      if (f.type === 'grid' && f.key) {
        // One cell is {grid__row__column}; a whole column is the list {grid.column}.
        for (const cell of expandGridCells(f)) known.add(cell.key);
        for (const c of f.gridColumns ?? []) {
          if (!c.key) continue;
          listKeys.push(`${f.key}.${c.key}`);
          if (c.type === 'number' || c.type === 'integer') {
            listFields.push({ value: `${f.key}.${c.key}`, label: `${f.label || f.key} › ${c.label || c.key}` });
          }
        }
        continue;
      }
      if (f.type === 'group' && f.key && (f.repeatFromField || f.repeatMode === 'manual')) {
        const cap = f.repeatMax ?? 50;
        for (const c of (f.fields ?? []).flatMap((x) => [x, ...(x.fields ?? [])])) {
          if (!c?.key || isDisplayFieldType(c.type)) continue;
          // An expression may name one slot directly ({length_2}).
          for (let i = 1; i <= cap; i++) known.add(`${c.key}_${i}`);
          listKeys.push(`${f.key}.${c.key}`);
          if (c.type === 'number' || c.type === 'integer' || c.type === 'formula') {
            listFields.push({
              value: `${f.key}.${c.key}`,
              label: `${f.label || f.key} › ${c.label || c.key}`,
            });
          }
        }
      }
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(rootFields);
  // Sub-form child fields live in another form; accept any child here.
  for (const sf of collectSubformFields(rootFields)) listKeys.push(`${sf.key}.*`);
  return { knownKeys: [...known], listKeys, listFields };
}

/** Formula fields whose expression is invalid — the builder blocks saving these. */
export function formulaFieldProblems(
  rootFields: OpsFieldDefinition[],
): Array<{ key: string; label: string; reason: string }> {
  const scope = formulaScopeForFields(rootFields);
  const labels = new Map<string, string>();
  const formulas: OpsFieldDefinition[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      if (!f) continue;
      if (f.key) labels.set(f.key, f.label || f.key);
      if (f.type === 'formula' && f.expression?.trim()) formulas.push(f);
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(rootFields);
  const out: Array<{ key: string; label: string; reason: string }> = [];
  for (const f of formulas) {
    const known = scope.knownKeys.filter((k) => k !== f.key);
    const res = validateFormula(f.expression ?? '', known, scope.listKeys);
    if (!res.ok) {
      out.push({
        key: f.key,
        label: f.label || f.key,
        reason: replaceFormulaKeysWithLabels(res.reason, labels),
      });
    }
  }
  return out;
}

/** Number fields of each sub-form's child form, as `subform.child` list paths. */
function useSubformListFields(formFields: OpsFieldDefinition[] | undefined): FormulaNumberField[] {
  const subforms = useMemo(
    () => collectSubformFields(formFields).filter((f) => f.referenceFormId),
    [formFields],
  );
  const queries = useQueries({
    queries: subforms.map((sf) => ({
      queryKey: ['ops-form', sf.referenceFormId, 'subform'],
      queryFn: () => OpsFormsService.getForm(sf.referenceFormId!),
      staleTime: 30_000,
    })),
  });
  const out: FormulaNumberField[] = [];
  subforms.forEach((sf, i) => {
    for (const c of collectAnswerLeaves(queries[i]?.data?.fields ?? [])) {
      if (c.type === 'number' || c.type === 'integer' || c.type === 'formula') {
        out.push({
          value: `${sf.key}.${c.key}`,
          label: `${sf.label || sf.key} › ${c.label || c.key}`,
        });
      }
    }
  });
  return out;
}

export function FormulaExpressionEditor({
  value,
  onChange,
  numberFields,
  listFields: listFieldsProp,
  knownKeys: knownKeysProp,
  listKeys: listKeysProp,
  formFields,
  selfKey,
  readOnly,
}: {
  value: string;
  onChange: (next: string) => void;
  numberFields: FormulaNumberField[];
  /** `group.child` paths over repeat-section rows (aggregate only). */
  listFields?: FormulaNumberField[];
  /** Every key a `{key}` may name (defaults to the number fields). */
  knownKeys?: string[];
  /** Allowed list paths (defaults to listFields; `group.*` allows any child). */
  listKeys?: string[];
  /** Whole form: derives known keys, repeat-row lists and sub-form row lists. */
  formFields?: OpsFieldDefinition[];
  /** This formula's own key (cannot reference itself). */
  selfKey?: string;
  readOnly?: boolean;
}) {
  const scope = useMemo(() => (formFields ? formulaScopeForFields(formFields) : null), [formFields]);
  const subformLists = useSubformListFields(formFields);
  const listFields = listFieldsProp ?? [...(scope?.listFields ?? []), ...subformLists];
  const knownKeys = (knownKeysProp ?? scope?.knownKeys)?.filter((k) => k !== selfKey);
  const listKeys = listKeysProp ?? (scope ? [...scope.listKeys] : undefined);
  const { t } = useT();
  const qc = useQueryClient();
  const role = useAuthStore((s) => s.userProfile?.role);
  const canManagePresets = role === 'owner' || role === 'admin';
  const [helpOpen, setHelpOpen] = useState(false);
  const [parentKey, setParentKey] = useState('');
  const [presetDraft, setPresetDraft] = useState<{ name: string; description: string } | null>(
    null,
  );

  const presetsQuery = useQuery({
    queryKey: PRESETS_QUERY,
    queryFn: () => OpsFormsService.getFormulaPresets(),
    retry: false,
    staleTime: 60_000,
    enabled: !readOnly,
  });
  // 404 = endpoint not deployed yet: hide org presets entirely.
  const presetsAvailable =
    !presetsQuery.isLoading && !(presetsQuery.isError && errorStatus(presetsQuery.error) === 404);
  const presets = presetsQuery.data?.presets ?? [];
  const savePresets = useMutation({
    mutationFn: (next: OpsFormulaPreset[]) => OpsFormsService.saveFormulaPresets(next),
    onSuccess: (data) => {
      qc.setQueryData(PRESETS_QUERY, data);
      notifications.show({ message: t('webWork.opsUi.presetSaved'), color: 'success' });
      setPresetDraft(null);
    },
    onError: (err: { message?: string }) =>
      notifications.show({
        title: t('webWork.opsUi.presetSaveFailed'),
        message: err?.message || t('app.notSaved'),
        color: 'danger',
      }),
  });

  const labels = new Map([...labelMap(numberFields), ...labelMap(listFields)]);
  const known = knownKeys ?? numberFields.map((f) => f.value);
  const lists = listKeys ?? listFields.map((f) => f.value);
  const trimmed = value.trim();
  const validation = trimmed ? validateFormula(value, known, lists) : null;
  const sample = sampleScope(value, numberFields, labels);
  const preview = validation?.ok
    ? evaluateFormula(value, sample.values, { lists: sample.lists, parent: sample.parent })
    : null;

  const insert = (chunk: string) => {
    if (!value) {
      onChange(chunk.trim());
      return;
    }
    const glue =
      /[\s(]$/.test(value) || /^\s/.test(chunk) || /^[),]/.test(chunk.trim()) ? '' : ' ';
    onChange(`${value}${glue}${chunk.trimStart()}`);
  };

  const builtins = builtinTemplates(numberFields, listFields, t);

  const addPreset = () => {
    const name = presetDraft?.name.trim();
    if (!name || !trimmed) return;
    const id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `p_${Date.now().toString(36)}`;
    const description = presetDraft?.description.trim();
    savePresets.mutate([
      ...presets,
      { id, name, expression: trimmed, ...(description ? { description } : {}) },
    ]);
  };

  return (
    <Stack gap={6} mt="xs">
      <Text size="sm" fw={500}>
        {t('webWork.opsUi.formula')}
      </Text>
      <Text size="xs" c="dimmed">
        {t('webWork.opsUi.formulaHint')}
      </Text>
      <Paper withBorder p="sm" radius="sm">
        <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
          <Text
            size="sm"
            fw={600}
            c={trimmed ? undefined : 'dimmed'}
            style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', flex: 1 }}
          >
            {trimmed ? prettyFormula(value, labels) : t('webWork.opsUi.formulaEmpty')}
          </Text>
          {!readOnly && trimmed ? (
            <ActionIcon
              variant="subtle"
              size="sm"
              aria-label={t('webWork.opsUi.removeLast')}
              onClick={() => onChange(popToken(value))}
            >
              <IconBackspace size={16} />
            </ActionIcon>
          ) : null}
        </Group>
      </Paper>
      {!readOnly && (
        <>
          <TextInput
            size="xs"
            label={t('webWork.opsUi.formulaText')}
            value={value}
            onChange={(e) => onChange(e.currentTarget.value)}
            styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
          />
          <Group gap={6}>
            {OPS.map((op) => (
              <Button
                key={op.label}
                size="compact-xs"
                variant="light"
                onClick={() => insert(op.insert)}
              >
                {op.label}
              </Button>
            ))}
          </Group>
          {numberFields.length === 0 ? (
            <Text size="xs" c="warning">
              {t('webWork.opsUi.formulaNoNumbers')}
            </Text>
          ) : (
            <Group gap={6}>
              {numberFields.map((f) => (
                <Button
                  key={f.value}
                  size="compact-xs"
                  variant="default"
                  onClick={() => insert(`{${f.value}}`)}
                >
                  {shortLabel(f)}
                </Button>
              ))}
            </Group>
          )}
          {listFields.length > 0 && (
            <Group gap={6}>
              <Text size="xs" c="dimmed">
                {t('webWork.opsUi.formulaRows')}
              </Text>
              {listFields.map((f) => (
                <Button
                  key={f.value}
                  size="compact-xs"
                  variant="default"
                  onClick={() => insert(`{${f.value}}`)}
                >
                  {shortLabel(f)}
                </Button>
              ))}
            </Group>
          )}
          <Button
            size="compact-xs"
            variant="subtle"
            style={{ alignSelf: 'flex-start' }}
            rightSection={helpOpen ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
            onClick={() => setHelpOpen((o) => !o)}
          >
            {t('webWork.opsUi.formulaFunctions')}
          </Button>
          <Collapse expanded={helpOpen}>
            <Paper withBorder p="xs" radius="sm">
              <Stack gap={4}>
                {FUNCTION_HELP.map((item) => (
                  <Group key={item.fn} gap="xs" wrap="nowrap" justify="space-between">
                    <Text size="xs" style={{ flex: 1 }}>
                      <Code>{item.sig}</Code> {t(item.help)}
                    </Text>
                    <Button
                      size="compact-xs"
                      variant="light"
                      onClick={() => insert(`${item.fn}(`)}
                    >
                      {t('webWork.opsUi.insert')}
                    </Button>
                  </Group>
                ))}
                <Text size="xs">{t('webWork.opsUi.fnCompare')}</Text>
                <Group gap={6}>
                  {COMPARISONS.map((op) => (
                    <Button
                      key={op}
                      size="compact-xs"
                      variant="light"
                      onClick={() => insert(` ${op} `)}
                    >
                      {op}
                    </Button>
                  ))}
                </Group>
                <Text size="xs">
                  <Code>{'{section.field}'}</Code> {t('webWork.opsUi.fnList')}
                </Text>
                <Text size="xs">
                  <Code>{'{parent.key}'}</Code> {t('webWork.opsUi.fnParent')}
                </Text>
                <Group gap={6} wrap="nowrap">
                  <TextInput
                    size="xs"
                    placeholder={t('webWork.opsUi.parentKeyPlaceholder')}
                    value={parentKey}
                    onChange={(e) =>
                      setParentKey(e.currentTarget.value.replace(/[^A-Za-z0-9_]/g, ''))
                    }
                    style={{ flex: 1 }}
                  />
                  <Button
                    size="compact-xs"
                    variant="light"
                    disabled={!/^[A-Za-z_][A-Za-z0-9_]*$/.test(parentKey)}
                    onClick={() => {
                      insert(`{parent.${parentKey}}`);
                      setParentKey('');
                    }}
                  >
                    {t('webWork.opsUi.insert')}
                  </Button>
                </Group>
              </Stack>
            </Paper>
          </Collapse>
          {builtins.length > 0 && (
            <Group gap={6}>
              <Text size="xs" c="dimmed">
                {t('webWork.opsUi.quickStart')}
              </Text>
              {builtins.map((b) => (
                <Tooltip key={b.id} label={prettyFormula(b.expression, labels)} withArrow>
                  <Button size="compact-xs" variant="subtle" onClick={() => onChange(b.expression)}>
                    {b.label}
                  </Button>
                </Tooltip>
              ))}
            </Group>
          )}
          {presetsAvailable && (presets.length > 0 || canManagePresets) && (
            <Group gap={6}>
              <Text size="xs" c="dimmed">
                {t('webWork.opsUi.orgPresets')}
              </Text>
              {presets.map((p) => (
                <Group key={p.id} gap={2} wrap="nowrap">
                  <Tooltip
                    label={p.description?.trim() || prettyFormula(p.expression, labels)}
                    withArrow
                    multiline
                    maw={280}
                  >
                    <Badge
                      variant="light"
                      style={{ cursor: 'pointer', textTransform: 'none' }}
                      onClick={() => onChange(p.expression)}
                    >
                      {p.name}
                    </Badge>
                  </Tooltip>
                  {canManagePresets && (
                    <ActionIcon
                      size="xs"
                      variant="subtle"
                      color="danger"
                      aria-label={t('webWork.opsUi.deletePreset')}
                      disabled={savePresets.isPending}
                      onClick={() => savePresets.mutate(presets.filter((x) => x.id !== p.id))}
                    >
                      <IconX size={12} />
                    </ActionIcon>
                  )}
                </Group>
              ))}
              {presets.length === 0 && (
                <Text size="xs" c="dimmed">
                  {t('webWork.opsUi.noPresets')}
                </Text>
              )}
              {canManagePresets && validation?.ok && !presetDraft && (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  onClick={() => setPresetDraft({ name: '', description: '' })}
                >
                  {t('webWork.opsUi.savePreset')}
                </Button>
              )}
            </Group>
          )}
          {presetDraft && (
            <Group gap={6} align="flex-end">
              <TextInput
                size="xs"
                label={t('webWork.opsUi.presetName')}
                value={presetDraft.name}
                onChange={(e) => setPresetDraft({ ...presetDraft, name: e.currentTarget.value })}
                style={{ flex: 1, minWidth: 140 }}
              />
              <TextInput
                size="xs"
                label={t('webWork.opsUi.presetDescription')}
                value={presetDraft.description}
                onChange={(e) =>
                  setPresetDraft({ ...presetDraft, description: e.currentTarget.value })
                }
                style={{ flex: 2, minWidth: 160 }}
              />
              <Button
                size="compact-sm"
                onClick={addPreset}
                loading={savePresets.isPending}
                disabled={!presetDraft.name.trim()}
              >
                {t('app.save')}
              </Button>
              <Button size="compact-sm" variant="subtle" onClick={() => setPresetDraft(null)}>
                {t('app.cancel')}
              </Button>
            </Group>
          )}
        </>
      )}
      {validation && !validation.ok ? (
        <Text size="xs" c="danger">
          {t('webWork.opsUi.formulaInvalid', {
            reason: replaceFormulaKeysWithLabels(validation.reason, labels),
          })}
        </Text>
      ) : preview ? (
        <Text size="xs" c={preview.ok ? 'primary' : 'dimmed'}>
          {preview.ok
            ? t('webWork.opsUi.formulaExample', {
                inputs: sample.inputs.join(', '),
                result: Number.isInteger(preview.value)
                  ? preview.value
                  : Math.round(preview.value * 10000) / 10000,
              })
            : replaceFormulaKeysWithLabels(preview.reason, labels)}
        </Text>
      ) : null}
    </Stack>
  );
}
