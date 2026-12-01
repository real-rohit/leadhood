'use client';

/**
 * Generic chain pieces for record flows (orders, complaints…): a step's "done
 * when" rule, a verify step, child chains per linked entry and records board
 * columns. Nothing here knows what the item is.
 */
import { ActionIcon, Button, Card, Group, MultiSelect, Select, Stack, Switch, Text, TextInput } from '@mantine/core';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useState } from 'react';
import type {
  ChildChain,
  GateCondition,
  GateOp,
  ProcessStep,
  ProcessTemplate,
  StepGate,
  StepVerify,
  StepPickUp,
} from '@/services/task-engine.service';
import { useTe } from '@/i18n/task-engine';

type Opt = { value: string; label: string };
const OPS: GateOp[] = ['gte', 'gt', 'lte', 'lt', 'eq', 'neq', 'truthy', 'falsy'];

export function DoneWhenSettings({
  value,
  fields,
  disabled,
  onChange,
}: {
  value: StepGate | null | undefined;
  fields: Opt[];
  disabled?: boolean;
  onChange: (v: StepGate | null) => void;
}) {
  const { t } = useTe();
  const on = !!value?.on;
  const all = value?.all ?? [];
  const setRow = (i: number, patch: Partial<GateCondition>) =>
    onChange({ on: true, all: all.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  return (
    <Card withBorder p="sm" radius="sm" bg={on ? 'var(--mantine-color-primary-light)' : undefined}>
      <Stack gap="xs">
        <Switch
          label={t('records.doneWhen')}
          description={t('records.doneWhenHint')}
          checked={on}
          disabled={disabled}
          onChange={(e) =>
            onChange(
              e.currentTarget.checked
                ? { on: true, all: all.length ? all : [{ field: '', op: 'gte', valueField: '' }] }
                : null,
            )
          }
        />
        {on &&
          all.map((c, i) => {
            const noValue = c.op === 'truthy' || c.op === 'falsy';
            const byField = c.valueField !== undefined;
            return (
              <Group key={i} gap="xs" align="flex-end" wrap="wrap">
                <Select
                  label={t('records.question')}
                  data={fields}
                  value={c.field || null}
                  onChange={(v) => setRow(i, { field: v ?? '' })}
                  searchable
                  disabled={disabled}
                  w={220}
                />
                <Select
                  label={t('records.compare')}
                  data={OPS.map((op) => ({ value: op, label: t(`records.op.${op}`) }))}
                  value={c.op}
                  onChange={(v) => setRow(i, { op: (v as GateOp) ?? 'gte' })}
                  allowDeselect={false}
                  disabled={disabled}
                  w={150}
                />
                {!noValue && (
                  <Select
                    label={t('records.against')}
                    data={[
                      { value: 'field', label: t('records.againstField') },
                      { value: 'value', label: t('records.againstValue') },
                    ]}
                    value={byField ? 'field' : 'value'}
                    onChange={(v) =>
                      setRow(i, v === 'field' ? { valueField: '', value: undefined } : { valueField: undefined, value: '' })
                    }
                    allowDeselect={false}
                    disabled={disabled}
                    w={150}
                  />
                )}
                {!noValue && byField && (
                  <Select
                    label={t('records.otherQuestion')}
                    data={fields}
                    value={c.valueField || null}
                    onChange={(v) => setRow(i, { valueField: v ?? '' })}
                    searchable
                    disabled={disabled}
                    w={220}
                  />
                )}
                {!noValue && !byField && (
                  <TextInput
                    label={t('records.value')}
                    value={c.value == null ? '' : String(c.value)}
                    onChange={(e) => {
                      const raw = e.currentTarget.value;
                      const n = Number(raw);
                      setRow(i, { value: raw.trim() !== '' && Number.isFinite(n) ? n : raw });
                    }}
                    disabled={disabled}
                    w={140}
                  />
                )}
                <ActionIcon
                  variant="subtle"
                  color="danger"
                  aria-label={t('records.removeCondition')}
                  disabled={disabled}
                  onClick={() => {
                    const next = all.filter((_, j) => j !== i);
                    onChange(next.length ? { on: true, all: next } : null);
                  }}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
            );
          })}
        {on && (
          <Button
            variant="subtle"
            size="xs"
            leftSection={<IconPlus size={14} />}
            w="fit-content"
            disabled={disabled}
            onClick={() => onChange({ on: true, all: [...all, { field: '', op: 'gte', value: '' }] })}
          >
            {t('records.addCondition')}
          </Button>
        )}
      </Stack>
    </Card>
  );
}

export function VerifySettings({
  value,
  step,
  steps,
  members,
  disabled,
  onChange,
}: {
  value: StepVerify | null | undefined;
  step: ProcessStep;
  steps: ProcessStep[];
  members: { id: string; name: string }[] | undefined;
  disabled?: boolean;
  onChange: (v: StepVerify | null) => void;
}) {
  const { t } = useTe();
  const on = !!value?.on;
  const v: StepVerify = value ?? { on: true, userIds: [], roles: ['owner', 'admin'], notSameAsStepKey: null };
  return (
    <Card withBorder p="sm" radius="sm" bg={on ? 'var(--mantine-color-primary-light)' : undefined}>
      <Stack gap="xs">
        <Switch
          label={t('records.verifyStep')}
          description={t('records.verifyStepHint')}
          checked={on}
          disabled={disabled}
          onChange={(e) => onChange(e.currentTarget.checked ? { ...v, on: true } : null)}
        />
        {on && (
          <Group grow align="flex-start">
            <MultiSelect
              label={t('records.verifyRoles')}
              data={(['owner', 'admin', 'manager', 'agent'] as const).map((r) => ({
                value: r,
                label: t(`records.role.${r}`),
              }))}
              value={v.roles}
              onChange={(roles) => onChange({ ...v, roles: roles as StepVerify['roles'] })}
              disabled={disabled}
            />
            <MultiSelect
              label={t('records.verifyPeople')}
              data={(members ?? []).map((m) => ({ value: m.id, label: m.name }))}
              value={v.userIds}
              onChange={(userIds) => onChange({ ...v, userIds })}
              searchable
              disabled={disabled}
            />
            <Select
              label={t('records.verifyChecks')}
              description={t('records.verifyChecksHint')}
              data={steps.filter((s) => s.id !== step.id).map((s) => ({ value: s.key, label: s.name }))}
              value={v.notSameAsStepKey}
              onChange={(k) => onChange({ ...v, notSameAsStepKey: k })}
              clearable
              placeholder={t('records.stepBefore')}
              disabled={disabled}
            />
          </Group>
        )}
      </Stack>
    </Card>
  );
}

/** Pick-up step: its people take a waiting item themselves from the chosen steps. */
export function PickUpSettings({
  value,
  step,
  steps,
  members,
  disabled,
  onChange,
}: {
  value: StepPickUp | null | undefined;
  step: ProcessStep;
  steps: ProcessStep[];
  members: { id: string; name: string }[] | undefined;
  disabled?: boolean;
  onChange: (v: StepPickUp | null) => void;
}) {
  const { t } = useTe();
  const on = !!value?.on;
  const v: StepPickUp = value ?? { on: true, fromStepKeys: [], userIds: [], roles: [] };
  return (
    <Card withBorder p="sm" radius="sm" bg={on ? 'var(--mantine-color-primary-light)' : undefined}>
      <Stack gap="xs">
        <Switch
          label={t('records.pickUpStep')}
          description={t('records.pickUpStepHint')}
          checked={on}
          disabled={disabled}
          onChange={(e) => onChange(e.currentTarget.checked ? { ...v, on: true } : null)}
        />
        {on && (
          <Group grow align="flex-start">
            <MultiSelect
              label={t('records.pickUpFrom')}
              data={steps.filter((s) => s.id !== step.id).map((s) => ({ value: s.key, label: s.name }))}
              value={v.fromStepKeys}
              onChange={(fromStepKeys) => onChange({ ...v, fromStepKeys })}
              disabled={disabled}
            />
            <MultiSelect
              label={t('records.pickUpPeople')}
              description={t('records.pickUpPeopleHint')}
              data={(members ?? []).map((m) => ({ value: m.id, label: m.name }))}
              value={v.userIds}
              onChange={(userIds) => onChange({ ...v, userIds })}
              searchable
              disabled={disabled}
            />
          </Group>
        )}
      </Stack>
    </Card>
  );
}

export function ChildChainsSettings({
  template,
  templates,
  forms,
  startFields,
  disabled,
  onSave,
}: {
  template: ProcessTemplate;
  templates: ProcessTemplate[];
  forms: { id: string; name: string }[];
  startFields: Opt[];
  disabled?: boolean;
  onSave: (patch: { childChains?: ChildChain[]; boardColumns?: string[]; startFromFormIds?: string[] }) => void;
}) {
  const { t } = useTe();
  const rows = template.childChains ?? [];
  const formOpts = forms.map((f) => ({ value: f.id, label: f.name }));
  const chainOpts = templates.filter((x) => x.id !== template.id).map((x) => ({ value: x.id, label: x.name }));
  const setRow = (i: number, patch: Partial<ChildChain>) =>
    rows.map((r, j) => (j === i ? { ...r, ...patch } : r));
  const complete = (list: ChildChain[]) => list.filter((r) => r.formId && r.templateId);
  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="sm">
        <MultiSelect
          label={t('records.boardColumns')}
          description={t('records.boardColumnsHint')}
          data={startFields}
          value={template.boardColumns ?? []}
          onChange={(boardColumns) => onSave({ boardColumns })}
          searchable
          disabled={disabled}
        />
        <MultiSelect
          label={t('records.startFrom')}
          description={t('records.startFromHint')}
          placeholder={(template.startFromFormIds ?? []).length ? undefined : t('records.startFromAll')}
          data={formOpts.filter((f) => f.value !== template.startFormId)}
          value={template.startFromFormIds ?? []}
          onChange={(startFromFormIds) => onSave({ startFromFormIds })}
          searchable
          clearable
          disabled={disabled}
        />
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {t('records.childChains')}
          </Text>
          <Text size="xs" c="dimmed">
            {t('records.childChainsHint')}
          </Text>
        </Stack>
        {rows.map((r, i) => (
          <Group key={i} gap="xs" align="flex-end">
            <Select
              label={t('records.childForm')}
              data={formOpts}
              value={r.formId || null}
              onChange={(v) => onSave({ childChains: complete(setRow(i, { formId: v ?? '' })) })}
              searchable
              disabled={disabled}
              w={260}
            />
            <Select
              label={t('records.childChain')}
              data={chainOpts}
              value={r.templateId || null}
              onChange={(v) => onSave({ childChains: complete(setRow(i, { templateId: v ?? '' })) })}
              searchable
              disabled={disabled}
              w={260}
            />
            <ActionIcon
              variant="subtle"
              color="danger"
              aria-label={t('records.removeChild')}
              disabled={disabled}
              onClick={() => onSave({ childChains: rows.filter((_, j) => j !== i) })}
            >
              <IconTrash size={16} />
            </ActionIcon>
          </Group>
        ))}
        <ChildChainDraft
          formOpts={formOpts}
          chainOpts={chainOpts}
          disabled={disabled}
          label={t('records.addChild')}
          onAdd={(row) => onSave({ childChains: [...rows, row] })}
        />
      </Stack>
    </Card>
  );
}

function ChildChainDraft({
  formOpts,
  chainOpts,
  disabled,
  onAdd,
  label,
}: {
  formOpts: Opt[];
  chainOpts: Opt[];
  disabled?: boolean;
  onAdd: (row: ChildChain) => void;
  label: string;
}) {
  const { t } = useTe();
  const [formId, setFormId] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState<string | null>(null);
  return (
    <Group gap="xs" align="flex-end">
      <Select
        placeholder={t('records.childForm')}
        data={formOpts}
        value={formId}
        onChange={setFormId}
        searchable
        disabled={disabled}
        w={260}
      />
      <Select
        placeholder={t('records.childChain')}
        data={chainOpts}
        value={templateId}
        onChange={setTemplateId}
        searchable
        disabled={disabled}
        w={260}
      />
      <Button
        variant="light"
        leftSection={<IconPlus size={14} />}
        disabled={disabled || !formId || !templateId}
        onClick={() => {
          onAdd({ formId: formId!, templateId: templateId! });
          setFormId(null);
          setTemplateId(null);
        }}
      >
        {label}
      </Button>
    </Group>
  );
}
