'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import Link from 'next/link';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Collapse,
  Group,
  List,
  Modal,
  MultiSelect,
  NumberInput,
  Radio,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  TagsInput,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IconArrowDown,
  IconArrowUp,
  IconChevronDown,
  IconChevronUp,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react';
import { OpsFormsService, type OpsForm } from '@/services/operations.service';
import {
  TaskEngineAdmin,
  type ChainChange,
  type HealthCheck,
  type ImpactApply,
  type NextRule,
  type ProcessStep,
  type ProcessTemplate,
  type StepDecision,
  type StepImpact,
  type StepPlanning,
} from '@/services/task-engine.service';
import { memberOptions, useOpsForms, useTeamMembers } from './useTaskEngineRefs';
import { GROUPS_KEY, GroupBadges, groupOptions, useWorkGroups } from '../groups';
import { CopyChainButton } from '../BulkActions';
import { ChainButtonsSection } from '@/components/action-buttons/ActionButtonsSetup';
import { DoerRulesSettings } from './DoerRulesSettings';
import { ChildChainsSettings, DoneWhenSettings, VerifySettings, PickUpSettings } from './RecordRulesSettings';
import { useTe, type TeT } from '@/i18n/task-engine';

const TEMPLATES_KEY = ['task-engine-templates'];
const END = '@end';
const STOP = '@stop';

const slaFromLabels = (t: TeT) => [
  { value: 'prev_done', label: t('chain.slaFrom.prev') },
  { value: 'chain_start', label: t('chain.slaFrom.start') },
  { value: 'step_done', label: t('chain.slaFrom.step') },
];
const proofLabels = (t: TeT) => [
  { value: 'form', label: t('chain.proof.form') },
  { value: 'photo', label: t('chain.proof.photo') },
  { value: 'none', label: t('chain.proof.none') },
];
const skipModeLabels = (t: TeT) => [
  { value: 'allowed', label: t('chain.skip.allowed') },
  { value: 'confirm_first', label: t('chain.skip.confirm') },
  { value: 'off', label: t('chain.skip.off') },
];

function showError(t: TeT, err: any, title?: string) {
  notifications.show({
    color: 'danger',
    title: title ?? t('common.notSaved'),
    message: err?.message || t('common.tryAgain'),
    autoClose: 8000,
  });
}

/** Select-type questions (with options) a rule can branch on. */
function branchFields(form?: OpsForm) {
  const out: { key: string; label: string; options: string[] }[] = [];
  const walk = (list: any[] | undefined) => {
    for (const f of list ?? []) {
      if ((f.type === 'select' || f.type === 'multiselect') && Array.isArray(f.options) && f.options.length) {
        out.push({ key: f.key, label: f.label || f.key, options: f.options });
      } else if (f.type === 'boolean') {
        out.push({ key: f.key, label: f.label || f.key, options: ['true', 'false'] });
      }
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(form?.fields);
  return out;
}

function ruleKind(rule: NextRule): 'default' | 'form' | 'answer' {
  if (!rule.when) return 'default';
  return rule.when.field ? 'answer' : 'form';
}

/** Drop rules that point at a form no longer linked to the step (the server rejects them). */
function pruneRulesForForms(rules: NextRule[], formIds: string[]): NextRule[] {
  return rules.filter((r) => !r.when?.formId || formIds.includes(r.when.formId));
}

function RulesEditor({
  rules,
  onChange,
  step,
  steps,
  stepForms,
}: {
  rules: NextRule[];
  onChange: (next: NextRule[]) => void;
  step: ProcessStep;
  steps: ProcessStep[];
  stepForms: OpsForm[];
}) {
  const { t } = useTe();
  const goOptions = [
    ...steps.filter((s) => s.key !== step.key).map((s) => ({ value: s.key, label: s.name })),
    { value: END, label: t('chain.goEnd') },
    { value: STOP, label: t('chain.goStop') },
  ];
  const formOptions = stepForms.map((f) => ({ value: f.id, label: f.name }));
  const unlinked = (rule: NextRule) => Boolean(rule.when?.formId && !step.formIds.includes(rule.when.formId));
  const update = (i: number, rule: NextRule) => onChange(rules.map((r, j) => (j === i ? rule : r)));
  const move = (i: number, dir: -1 | 1) => {
    const next = [...rules];
    const [row] = next.splice(i, 1);
    next.splice(i + dir, 0, row);
    onChange(next);
  };

  return (
    <Stack gap="xs">
      <Text size="sm" fw={600}>
        {t('chain.rulesTitle')}
      </Text>
      {rules.map((rule, i) => {
        const kind = ruleKind(rule);
        const form = stepForms.find((f) => f.id === rule.when?.formId) ?? (stepForms.length === 1 ? stepForms[0] : undefined);
        const fields = branchFields(form);
        const field = fields.find((f) => f.key === rule.when?.field);
        const multi = rule.when?.op === 'in';
        return (
          <Card key={i} withBorder p="xs" radius="sm">
            <Group gap="xs" align="flex-end" wrap="wrap">
              <Select
                label={t('chain.when')}
                w={170}
                allowDeselect={false}
                value={kind}
                onChange={(v) => {
                  if (v === 'default') update(i, { when: null, go: rule.go });
                  else if (v === 'form') update(i, { when: { formId: stepForms[0]?.id }, go: rule.go });
                  else update(i, { when: { formId: stepForms.length > 1 ? stepForms[0]?.id : undefined, field: '', op: 'eq', value: '' }, go: rule.go });
                }}
                data={[
                  { value: 'default', label: t('chain.whenDefault') },
                  ...(stepForms.length > 1 || kind === 'form' ? [{ value: 'form', label: t('chain.whenForm') }] : []),
                  { value: 'answer', label: t('chain.whenAnswer') },
                ]}
              />
              {kind === 'form' && (
                <Select
                  label={t('chain.form')}
                  w={220}
                  data={formOptions}
                  value={rule.when?.formId ?? null}
                  error={unlinked(rule) ? t('chain.formUnlinked') : undefined}
                  onChange={(v) => update(i, { when: { formId: v ?? undefined }, go: rule.go })}
                />
              )}
              {kind === 'answer' && (
                <>
                  {(stepForms.length > 1 || unlinked(rule)) && (
                    <Select
                      label={t('chain.form')}
                      w={200}
                      data={formOptions}
                      value={rule.when?.formId ?? null}
                      error={unlinked(rule) ? t('chain.formUnlinked') : undefined}
                      onChange={(v) => update(i, { when: { ...rule.when, formId: v ?? undefined, field: '' }, go: rule.go })}
                    />
                  )}
                  <Select
                    label={t('chain.question')}
                    w={200}
                    data={fields.map((f) => ({ value: f.key, label: f.label }))}
                    value={rule.when?.field || null}
                    onChange={(v) => update(i, { when: { ...rule.when, field: v ?? '', value: '' }, go: rule.go })}
                    placeholder={fields.length ? t('chain.choose') : t('chain.noDropdown')}
                  />
                  <Select
                    label={t('chain.condition')}
                    w={150}
                    allowDeselect={false}
                    data={[
                      { value: 'eq', label: t('chain.opEq') },
                      { value: 'in', label: t('chain.opIn') },
                      { value: 'neq', label: t('chain.opNeq') },
                    ]}
                    value={rule.when?.op ?? 'eq'}
                    onChange={(v) =>
                      update(i, {
                        when: { ...rule.when, op: (v as 'eq' | 'in' | 'neq') ?? 'eq', value: v === 'in' ? [] : '' },
                        go: rule.go,
                      })
                    }
                  />
                  {multi ? (
                    <MultiSelect
                      label={t('chain.answer')}
                      w={240}
                      data={field?.options ?? []}
                      value={Array.isArray(rule.when?.value) ? rule.when?.value : []}
                      onChange={(v) => update(i, { when: { ...rule.when, value: v }, go: rule.go })}
                    />
                  ) : (
                    <Select
                      label={t('chain.answer')}
                      w={200}
                      data={field?.options ?? []}
                      value={typeof rule.when?.value === 'string' && rule.when.value ? rule.when.value : null}
                      onChange={(v) => update(i, { when: { ...rule.when, value: v ?? '' }, go: rule.go })}
                    />
                  )}
                </>
              )}
              <Select
                label={t('chain.then')}
                w={220}
                data={goOptions}
                value={rule.go || null}
                onChange={(v) => update(i, { ...rule, go: v ?? '' })}
              />
              <Group gap={2}>
                <ActionIcon variant="subtle" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('chain.up')}>
                  <IconArrowUp size={16} />
                </ActionIcon>
                <ActionIcon variant="subtle" disabled={i === rules.length - 1} onClick={() => move(i, 1)} aria-label={t('chain.down')}>
                  <IconArrowDown size={16} />
                </ActionIcon>
                <ActionIcon variant="subtle" color="danger" onClick={() => onChange(rules.filter((_, j) => j !== i))} aria-label={t('common.delete')}>
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
            </Group>
          </Card>
        );
      })}
      <Group>
        <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={() => onChange([...rules, { when: null, go: '' }])}>
          {t('chain.addRule')}
        </Button>
        {!rules.some((r) => !r.when) && (
          <Text size="xs" c="warning.6">
            {t('chain.noDefault')}
          </Text>
        )}
      </Group>
    </Stack>
  );
}

function StepEditor({
  template,
  step,
  index,
  canEdit,
  onSaved,
  focus,
}: {
  template: ProcessTemplate;
  step: ProcessStep;
  index: number;
  canEdit: boolean;
  onSaved: (t: ProcessTemplate) => void;
  /** Chain Health asked to show this step. */
  focus?: number;
}) {
  const { t } = useTe();
  // Teams that look after this step: their workers are its people (R5).
  const { data: teamsOv } = useQuery({
    queryKey: ['task-engine-teams-overview'],
    queryFn: () => TaskEngineAdmin.teamsOverview(),
    staleTime: 60_000,
  });
  const stepTeams = (teamsOv?.teams ?? []).filter((tm) => tm.handles.stepIds.includes(step.id));
  const { data: members } = useTeamMembers();
  const { data: forms } = useOpsForms();
  const [open, setOpen] = useState(false);
  const cardRef = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    setOpen(true);
    cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [focus]);
  const [draft, setDraft] = useState<ProcessStep>(step);
  const [saving, setSaving] = useState(false);
  useEffect(() => setDraft(step), [step]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(step);
  const set = <K extends keyof ProcessStep>(key: K, value: ProcessStep[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const formQueries = useQueries({
    queries: draft.formIds.map((id) => ({
      queryKey: ['ops-form', id],
      queryFn: () => OpsFormsService.getForm(id),
      enabled: open,
      staleTime: 60_000,
    })),
  });
  const stepForms = formQueries.map((q) => q.data).filter((f): f is OpsForm => Boolean(f));
  const startFields = useStartFields(template.startFormId);

  const people = (step.assigneeUserIds ?? []).map((id) => members?.find((m) => m.id === id)?.name ?? '?');
  const [impact, setImpact] = useState<StepImpact | null>(null);
  const [choices, setChoices] = useState<ImpactApply>({});
  const stepBody = () => {
    const { id: _id, seq: _seq, retiredForms: _r, ...body } = draft;
    return body;
  };
  const doSave = async (apply: ImpactApply) => {
    setSaving(true);
    try {
      const saved = await TaskEngineAdmin.updateStep(template.id, step.id, { ...stepBody(), apply });
      notifications.show({ color: 'success', message: t('chain.stepSaved', { name: draft.name }) });
      setImpact(null);
      onSaved(saved);
    } catch (err) {
      showError(t, err);
    } finally {
      setSaving(false);
    }
  };
  // Open work first: if the change touches it, the owner chooses what happens.
  const save = async () => {
    setSaving(true);
    try {
      const found = await TaskEngineAdmin.stepImpact(template.id, step.id, stepBody());
      if (found.effects.length) {
        setChoices(
          Object.fromEntries(
            found.effects.map((e) => [e.kind, e.choices.find((c) => c.default)?.value ?? e.choices[0]?.value]),
          ),
        );
        setImpact(found);
        setSaving(false);
        return;
      }
    } catch (err) {
      showError(t, err);
      setSaving(false);
      return;
    }
    await doSave({});
  };
  const otherSteps = template.steps.filter((s) => s.id !== step.id);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [moveTo, setMoveTo] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const askRemove = () => {
    // Default: where this step's own default rule leads, else the next step.
    const def = step.nextRules.find((r) => !r.when)?.go;
    setMoveTo(
      otherSteps.find((s) => s.key === def)?.id ?? template.steps[index + 1]?.id ?? otherSteps[0]?.id ?? null,
    );
    setDeleteOpen(true);
  };
  const remove = async () => {
    setDeleting(true);
    try {
      // Open tasks of this step move to `moveTo`; the server ignores it when there are none.
      onSaved(await TaskEngineAdmin.deleteStep(template.id, step.id, moveTo));
      setDeleteOpen(false);
    } catch (err) {
      showError(t, err, t('chain.deleteFailed'));
    } finally {
      setDeleting(false);
    }
  };
  const move = async (dir: -1 | 1) => {
    const ids = template.steps.map((s) => s.id);
    const [row] = ids.splice(index, 1);
    ids.splice(index + dir, 0, row);
    try {
      onSaved(await TaskEngineAdmin.reorderSteps(template.id, ids));
    } catch (err) {
      showError(t, err);
    }
  };

  const days = draft.slaHours == null ? null : Math.round((draft.slaHours / 24) * 10) / 10;
  return (
    <Card ref={cardRef} withBorder radius="md" p="md" opacity={draft.active ? 1 : 0.6}>
      <Group justify="space-between" wrap="nowrap">
        <Group gap="sm" wrap="nowrap" style={{ cursor: 'pointer', minWidth: 0 }} onClick={() => setOpen((o) => !o)}>
          {open ? <IconChevronUp size={18} /> : <IconChevronDown size={18} />}
          <Stack gap={0} style={{ minWidth: 0 }}>
            <Text fw={700}>
              {index + 1}. {step.name}{' '}
              {!step.active && (
                <Badge size="xs" color="neutral">
                  {t('checklist.off')}
                </Badge>
              )}
            </Text>
            <Text size="xs" c="dimmed" truncate>
              {people.length ? people.join(', ') : t('chain.nobody')} ·{' '}
              {step.slaHours == null
                ? t('work.noDeadline')
                : t('chain.nDays', { n: Math.round((step.slaHours / 24) * 10) / 10 })}{' '}
              · {step.formIds.length ? t('chain.nForms', { n: step.formIds.length }) : t('chain.noForm')}
            </Text>
          </Stack>
        </Group>
        <Group gap={2} wrap="nowrap">
          {!step.formIds.length && (
            <Badge color="warning" size="sm">
              {t('chain.linkForm')}
            </Badge>
          )}
          {!step.assigneeUserIds.length && (
            <Badge color="warning" size="sm">
              {t('assign.pickPerson')}
            </Badge>
          )}
          {canEdit && (
            <>
              <ActionIcon variant="subtle" disabled={index === 0} onClick={() => void move(-1)} aria-label={t('chain.up')}>
                <IconArrowUp size={16} />
              </ActionIcon>
              <ActionIcon variant="subtle" disabled={index === template.steps.length - 1} onClick={() => void move(1)} aria-label={t('chain.down')}>
                <IconArrowDown size={16} />
              </ActionIcon>
            </>
          )}
        </Group>
      </Group>

      <Collapse expanded={open}>
        <Stack gap="md" mt="md">
          <Group grow align="flex-end">
            <TextInput label={t('chain.stepName')} value={draft.name} onChange={(e) => set('name', e.currentTarget.value)} disabled={!canEdit} />
            <Switch label={t('chain.stepOn')} checked={draft.active} onChange={(e) => set('active', e.currentTarget.checked)} disabled={!canEdit} mb={8} />
          </Group>
          <MultiSelect
            label={t('chain.formsLabel')}
            description={t('chain.formsHint')}
            data={(forms ?? []).map((f) => ({ value: f.id, label: f.name }))}
            value={draft.formIds}
            onChange={(v) => setDraft((d) => ({ ...d, formIds: v, nextRules: pruneRulesForForms(d.nextRules, v) }))}
            searchable
            disabled={!canEdit}
          />
          <MultiSelect
            label={t('chain.whoDoes')}
            description={
              stepTeams.length
                ? t('chain.peopleFromTeam', { teams: stepTeams.map((tm) => tm.name).join(', ') })
                : undefined
            }
            data={memberOptions(members)}
            value={draft.assigneeUserIds}
            onChange={(v) => set('assigneeUserIds', v)}
            searchable
            disabled={!canEdit}
          />
          <SegmentedControl
            value={draft.assigneeMode}
            onChange={(v) => set('assigneeMode', v as ProcessStep['assigneeMode'])}
            disabled={!canEdit}
            data={[
              { value: 'anyone', label: t('chain.modeAnyone') },
              { value: 'load', label: t('chain.modeLoad') },
              { value: 'fixed', label: t('chain.modeFixed') },
            ]}
          />
          <Group grow align="flex-end">
            <NumberInput
              label={t('chain.inDays')}
              min={0}
              step={0.5}
              decimalScale={1}
              value={days ?? ''}
              onChange={(v) => set('slaHours', v === '' || v == null ? null : Math.round(Number(v) * 24))}
              disabled={!canEdit || draft.slaHours == null}
            />
            <Switch
              label={t('work.noDeadline')}
              checked={draft.slaHours == null}
              onChange={(e) => set('slaHours', e.currentTarget.checked ? null : 48)}
              disabled={!canEdit}
              mb={8}
            />
          </Group>
          {draft.slaHours != null && (
            <Group grow align="flex-start">
              <Select
                label={t('chain.slaFromLabel')}
                data={slaFromLabels(t)}
                value={draft.slaFrom}
                allowDeselect={false}
                onChange={(v) => set('slaFrom', (v as ProcessStep['slaFrom']) ?? 'prev_done')}
                disabled={!canEdit}
              />
              {draft.slaFrom === 'step_done' && (
                <MultiSelect
                  label={t('chain.afterSteps')}
                  data={template.steps.filter((s) => s.key !== step.key).map((s) => ({ value: s.key, label: s.name }))}
                  value={draft.slaAnchorStepKeys}
                  onChange={(v) => set('slaAnchorStepKeys', v)}
                  disabled={!canEdit}
                />
              )}
            </Group>
          )}
          <Select
            label={t('checklist.colProof')}
            data={proofLabels(t)}
            value={draft.proof}
            allowDeselect={false}
            onChange={(v) => set('proof', (v as ProcessStep['proof']) ?? 'form')}
            disabled={!canEdit}
          />
          <Select
            label={t('chain.skipLabel')}
            data={skipModeLabels(t)}
            value={draft.skipMode ?? 'allowed'}
            allowDeselect={false}
            onChange={(v) => set('skipMode', (v as ProcessStep['skipMode']) ?? 'allowed')}
            disabled={!canEdit}
          />
          <TagsInput
            label={t('chain.kitting')}
            description={t('chain.kittingHint')}
            value={draft.kittingItems}
            onChange={(v) => set('kittingItems', v)}
            disabled={!canEdit}
          />
          <Group grow align="flex-start">
            <NumberInput
              label={t('plan.dailyLimit')}
              description={t('plan.dailyLimitHelp')}
              min={1}
              max={500}
              allowDecimal={false}
              value={draft.dailyLimit ?? ''}
              onChange={(v) => set('dailyLimit', v === '' || v == null ? null : Math.round(Number(v)))}
              disabled={!canEdit}
            />
            <NumberInput
              label={t('plan.claimHours')}
              description={t('plan.claimHelp')}
              min={1}
              max={72}
              allowDecimal={false}
              value={draft.claimHours ?? ''}
              onChange={(v) => set('claimHours', v === '' || v == null ? null : Math.round(Number(v)))}
              disabled={!canEdit}
            />
          </Group>
          <Textarea
            label={t('chain.instructions')}
            description={t('chain.instructionsHelp')}
            autosize
            minRows={2}
            maxRows={8}
            maxLength={2000}
            value={draft.instructions ?? ''}
            onChange={(e) => set('instructions', e.currentTarget.value)}
            disabled={!canEdit}
          />
          <DoneWhenSettings
            value={draft.gate}
            fields={startFields}
            disabled={!canEdit}
            onChange={(v) => set('gate', v)}
          />
          <VerifySettings
            value={draft.verify}
            step={draft}
            steps={template.steps}
            members={members}
            disabled={!canEdit}
            onChange={(v) => set('verify', v)}
          />
          <PickUpSettings
            value={draft.pickUp}
            step={draft}
            steps={template.steps}
            members={members}
            disabled={!canEdit}
            onChange={(v) => set('pickUp', v)}
          />
          <DoerRulesSettings
            templateId={template.id}
            step={step}
            draft={draft}
            members={members}
            disabled={!canEdit}
            onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
          />
          <PlanningSettings
            value={draft.planning ?? null}
            // Planning takes priority: switching it on turns the decision off.
            onChange={(v) =>
              setDraft((d) => ({ ...d, planning: v, ...(v?.on ? { decision: null } : {}) }))
            }
            step={draft}
            steps={template.steps}
            members={members}
            disabled={!canEdit}
            savedOn={!!step.planning?.on}
          />
          <DecisionSettings
            value={draft.decision}
            onChange={(v) =>
              setDraft((d) => ({
                ...d,
                decision: v,
                ...(v?.on && d.planning?.on ? { planning: { ...d.planning, on: false } } : {}),
              }))
            }
            step={draft}
            steps={template.steps}
            members={members}
            disabled={!canEdit}
          />
          <RulesEditor
            rules={draft.nextRules}
            onChange={(v) => set('nextRules', v)}
            step={draft}
            steps={template.steps}
            stepForms={stepForms}
          />
          {canEdit && (
            <Group justify="space-between">
              <Button variant="subtle" color="danger" leftSection={<IconTrash size={14} />} onClick={askRemove}>
                {t('chain.deleteStep')}
              </Button>
              <Group>
                {dirty && (
                  <Button variant="default" onClick={() => setDraft(step)}>
                    {t('common.back')}
                  </Button>
                )}
                <Button onClick={() => void save()} loading={saving} disabled={!dirty}>
                  {t('common.save')}
                </Button>
              </Group>
            </Group>
          )}
        </Stack>
      </Collapse>
      <Modal opened={!!impact} onClose={() => setImpact(null)} title={t('impact.title')} size="lg">
        {impact && (
          <Stack>
            <Text size="sm" c="dimmed">
              {t('impact.hint')}
            </Text>
            {impact.effects.map((e) => (
              <Card key={e.kind} withBorder p="sm" radius="sm">
                <Text size="sm" fw={600} mb={6}>
                  {e.detail}
                </Text>
                {e.choices.length > 4 ? (
                  <Select
                    data={e.choices.map((c) => ({ value: c.value, label: c.label }))}
                    value={choices[e.kind] ?? null}
                    onChange={(v) => setChoices((m) => ({ ...m, [e.kind]: v ?? undefined }))}
                    allowDeselect={false}
                  />
                ) : (
                  <Radio.Group
                    value={choices[e.kind] ?? ''}
                    onChange={(v) => setChoices((m) => ({ ...m, [e.kind]: v }))}
                  >
                    <Stack gap={6}>
                      {e.choices.map((c) => (
                        <Radio key={c.value} value={c.value} label={c.label} />
                      ))}
                    </Stack>
                  </Radio.Group>
                )}
              </Card>
            ))}
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setImpact(null)}>
                {t('common.back')}
              </Button>
              <Button loading={saving} onClick={() => void doSave(choices)}>
                {t('impact.save')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
      <Modal opened={deleteOpen} onClose={() => setDeleteOpen(false)} title={t('chain.deleteConfirm', { name: step.name })}>
        <Stack>
          <Select
            label={t('chain.moveTasksTo')}
            description={t('chain.moveTasksHint')}
            data={otherSteps.map((s) => ({ value: s.id, label: s.name }))}
            value={moveTo}
            onChange={setMoveTo}
            allowDeselect={false}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleteOpen(false)}>
              {t('common.back')}
            </Button>
            <Button color="danger" loading={deleting} onClick={() => void remove()}>
              {t('chain.deleteStep')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}

const DEFAULT_PLANNING: StepPlanning = {
  on: true,
  plannerUserIds: [],
  options: [],
  pickPerson: true,
  shifts: [],
  remindAfterDays: null,
};

/**
 * After this step: start the next step at once, or wait in a "To plan" list
 * until a planner picks the next step and the day.
 */
function PlanningSettings({
  value,
  onChange,
  step,
  steps,
  members,
  disabled,
  savedOn,
}: {
  value: StepPlanning | null;
  onChange: (v: StepPlanning | null) => void;
  step: ProcessStep;
  steps: ProcessStep[];
  members: Parameters<typeof memberOptions>[0];
  disabled: boolean;
  /** Planning is on in the saved step (moving open work needs it saved). */
  savedOn: boolean;
}) {
  const { t } = useTe();
  const on = !!value?.on;
  const p: StepPlanning = value ?? DEFAULT_PLANNING;
  const patch = (x: Partial<StepPlanning>) => onChange({ ...p, ...x });
  const optionData = [
    ...steps.filter((s) => s.id !== step.id).map((s) => ({ value: s.key, label: s.name })),
    { value: END, label: t('dec.end') },
    { value: STOP, label: t('dec.stop') },
  ];
  const [take, setTake] = useState<{ count: number; list: string } | null>(null);
  const [taking, setTaking] = useState(false);
  const checkOpen = async () => {
    setTaking(true);
    try {
      const r = await TaskEngineAdmin.takeOpenIntoPlanning(step.id, true);
      if (!r.count) {
        notifications.show({ color: 'info', message: t('plan.takeOpenNone') });
        return;
      }
      setTake({
        count: r.count,
        list: Object.entries(r.byStep)
          .map(([name, n]) => `${name} ${n}`)
          .join(', '),
      });
    } catch (err) {
      showError(t, err);
    } finally {
      setTaking(false);
    }
  };
  const moveOpen = async () => {
    setTaking(true);
    try {
      const r = await TaskEngineAdmin.takeOpenIntoPlanning(step.id, false);
      notifications.show({ color: 'success', message: t('plan.takeOpenDone', { n: r.moved }) });
      setTake(null);
    } catch (err) {
      showError(t, err);
    } finally {
      setTaking(false);
    }
  };
  return (
    <Card withBorder p="sm" radius="sm" bg={on ? 'var(--mantine-color-primary-light)' : undefined}>
      <Stack gap="xs">
        <Text size="sm" fw={600}>
          {t('plan.settingTitle')}
        </Text>
        <Radio.Group
          value={on ? 'planned' : 'now'}
          onChange={(v) => (v === 'planned' ? patch({ on: true }) : onChange(value ? { ...p, on: false } : null))}
        >
          <Stack gap={6}>
            <Radio value="now" label={t('plan.startNow')} disabled={disabled} />
            <Radio value="planned" label={t('plan.startPlanned')} description={t('plan.settingHelp')} disabled={disabled} />
          </Stack>
        </Radio.Group>
        {on && (
          <>
            <Radio.Group
              label={t('plan.whenWait')}
              value={p.mode ?? 'after_form'}
              onChange={(v) => patch({ mode: v as StepPlanning['mode'] })}
            >
              <Stack gap={6} mt={4}>
                <Radio value="after_form" label={t('plan.modeAfter')} disabled={disabled} />
                <Radio
                  value="instead_of_form"
                  label={t('plan.modeInstead')}
                  description={t('plan.modeInsteadHelp')}
                  disabled={disabled}
                />
              </Stack>
            </Radio.Group>
            <MultiSelect
              label={t('plan.planners')}
              description={t('plan.plannersHelp')}
              data={memberOptions(members)}
              value={p.plannerUserIds}
              onChange={(v) => patch({ plannerUserIds: v })}
              searchable
              disabled={disabled}
            />
            <MultiSelect
              label={t('plan.options')}
              description={t('plan.optionsHelp')}
              data={optionData}
              value={p.options}
              onChange={(v) => patch({ options: v })}
              disabled={disabled}
            />
            <Switch
              label={t('plan.pickPerson')}
              checked={p.pickPerson}
              onChange={(e) => patch({ pickPerson: e.currentTarget.checked })}
              disabled={disabled}
            />
            <TagsInput
              label={t('plan.shifts')}
              description={t('plan.shiftsHelp')}
              value={p.shifts}
              maxTags={6}
              onChange={(v) => patch({ shifts: v })}
              disabled={disabled}
            />
            <NumberInput
              label={t('plan.remindAfter')}
              description={t('plan.remindHelp')}
              min={1}
              max={365}
              allowDecimal={false}
              value={p.remindAfterDays ?? ''}
              onChange={(v) => patch({ remindAfterDays: v === '' || v == null ? null : Math.round(Number(v)) })}
              disabled={disabled}
            />
            {savedOn && !disabled && (
              <Group>
                <Button variant="default" size="xs" loading={taking && !take} onClick={() => void checkOpen()}>
                  {t('plan.takeOpen')}
                </Button>
              </Group>
            )}
          </>
        )}
      </Stack>
      <Modal opened={!!take} onClose={() => setTake(null)} title={t('plan.takeOpen')} centered>
        {take && (
          <Stack>
            <Text size="sm">{t('plan.takeOpenConfirm', { n: take.count, list: take.list })}</Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setTake(null)}>
                {t('common.cancel')}
              </Button>
              <Button loading={taking} onClick={() => void moveOpen()}>
                {t('plan.takeOpen')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Card>
  );
}

/** Decision at a step: a chosen person picks the next step; the rules only suggest. */
function DecisionSettings({
  value,
  onChange,
  step,
  steps,
  members,
  disabled,
}: {
  value: StepDecision | null;
  onChange: (v: StepDecision | null) => void;
  step: ProcessStep;
  steps: ProcessStep[];
  members: Parameters<typeof memberOptions>[0];
  disabled: boolean;
}) {
  const { t } = useTe();
  const on = !!value?.on;
  const d: StepDecision = value ?? {
    on: false,
    mode: 'after_form',
    deciderUserIds: [],
    options: [],
    slaHours: 4,
    autoAfterHours: null,
    allowBackward: true,
  };
  const patch = (p: Partial<StepDecision>) => onChange({ ...d, ...p });
  const optionData = [
    ...steps.filter((s) => s.id !== step.id).map((s) => ({ value: s.key, label: s.name })),
    { value: END, label: t('dec.end') },
    { value: STOP, label: t('dec.stop') },
  ];
  return (
    <Card withBorder p="sm" radius="sm" bg={on ? 'var(--mantine-color-primary-light)' : undefined}>
      <Stack gap="xs">
        <Switch
          label={t('dec.switch')}
          description={t('dec.hint')}
          checked={on}
          onChange={(e) => (e.currentTarget.checked ? patch({ on: true }) : onChange(null))}
          disabled={disabled}
        />
        {on && (
          <>
            <SegmentedControl
              value={d.mode}
              onChange={(v) => patch({ mode: v as StepDecision['mode'] })}
              disabled={disabled}
              data={[
                { value: 'after_form', label: t('dec.afterForm') },
                { value: 'instead_of_form', label: t('dec.insteadOfForm') },
              ]}
            />
            <MultiSelect
              label={t('dec.deciders')}
              description={t('dec.decidersHint')}
              data={memberOptions(members)}
              value={d.deciderUserIds}
              onChange={(v) => patch({ deciderUserIds: v })}
              searchable
              disabled={disabled}
            />
            <MultiSelect
              label={t('dec.options')}
              description={t('dec.optionsHint')}
              data={optionData}
              value={d.options}
              onChange={(v) => patch({ options: v })}
              disabled={disabled}
            />
            <Group grow align="flex-start">
              <NumberInput
                label={t('dec.hours')}
                min={0}
                value={d.slaHours ?? ''}
                placeholder={t('dec.noDeadline')}
                onChange={(v) => patch({ slaHours: v === '' || v == null ? null : Math.round(Number(v)) })}
                disabled={disabled}
              />
              <NumberInput
                label={t('dec.auto')}
                description={t('dec.autoHint')}
                min={0}
                value={d.autoAfterHours ?? ''}
                onChange={(v) => patch({ autoAfterHours: v === '' || v == null ? null : Math.round(Number(v)) })}
                disabled={disabled}
              />
            </Group>
            <Switch
              label={t('dec.allowBack')}
              checked={d.allowBackward}
              onChange={(e) => patch({ allowBackward: e.currentTarget.checked })}
              disabled={disabled}
            />
          </>
        )}
      </Stack>
    </Card>
  );
}

const HEALTH_COLOR = { blocker: 'danger', warning: 'warning', info: 'neutral' } as const;
const healthKey = (id: string) => ['task-engine-health', id];
const historyKey = (id: string) => ['task-engine-history', id];

/**
 * Chain Health: every problem in this chain that can strand or slow work, each
 * with its fix (move tasks, give them to the step's people, keep an old form…).
 */
function ChainHealthCard({
  template,
  canEdit,
  canFix,
  onChanged,
  onOpenStep,
}: {
  template: ProcessTemplate;
  /** May see Chain Health (chains or health permission). */
  canEdit: boolean;
  /** May run its fixes (health permission). */
  canFix: boolean;
  onChanged: () => void;
  onOpenStep: (key: string) => void;
}) {
  const { t } = useTe();
  const { data: checks } = useQuery({
    queryKey: healthKey(template.id),
    queryFn: () => TaskEngineAdmin.health(template.id),
    enabled: canEdit,
  });
  const [target, setTarget] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [showInfo, setShowInfo] = useState(false);
  if (!canEdit || !checks) return null;
  const main = checks.filter((c) => c.severity !== 'info');
  const info = checks.filter((c) => c.severity === 'info');
  const fix = async (c: HealthCheck, option: string | null) => {
    setBusy(c.id);
    try {
      await TaskEngineAdmin.fixHealth(template.id, c.id, option);
      notifications.show({ color: 'success', message: t('health.fixed') });
      onChanged();
    } catch (err) {
      showError(t, err);
    } finally {
      setBusy(null);
    }
  };
  const row = (c: HealthCheck) => (
    <Group key={c.id} gap="xs" align="flex-end" wrap="wrap" justify="space-between">
      <Stack gap={2} style={{ flex: 1, minWidth: 240 }}>
        <Group gap={6} wrap="nowrap">
          <Badge size="xs" color={HEALTH_COLOR[c.severity]} variant="light">
            {t(`health.${c.severity}`)}
          </Badge>
          <Text size="sm">{c.title}</Text>
        </Group>
        {c.sample.some((x) => x.block) && (
          <Text size="xs" c="dimmed">
            {t('health.examples', {
              list: c.sample
                .map((x) => x.block)
                .filter(Boolean)
                .slice(0, 5)
                .join(', '),
            })}
          </Text>
        )}
      </Stack>
      {canFix && c.fix?.kind === 'move_tasks' && (
        <Group gap="xs" wrap="nowrap">
          <Select
            w={200}
            size="xs"
            placeholder={t('health.moveTo')}
            data={c.fix.options ?? []}
            value={target[c.id] ?? null}
            onChange={(v) => setTarget((m) => ({ ...m, [c.id]: v }))}
          />
          <Button size="xs" loading={busy === c.id} disabled={!target[c.id]} onClick={() => void fix(c, target[c.id] ?? null)}>
            {t('health.fix')}
          </Button>
        </Group>
      )}
      {canFix && c.fix?.kind === 'resync_people' && (
        <Button size="xs" variant="light" loading={busy === c.id} onClick={() => void fix(c, null)}>
          {t('health.handOver')}
        </Button>
      )}
      {canFix && c.fix?.kind === 'keep_old_form' && (
        <Button size="xs" variant="light" loading={busy === c.id} onClick={() => void fix(c, null)}>
          {t('health.keepOldForm')}
        </Button>
      )}
      {canFix && c.fix?.kind === 'replay_slips' && (
        <Button size="xs" variant="light" loading={busy === c.id} onClick={() => void fix(c, null)}>
          {t('health.replaySlips')}
        </Button>
      )}
      {canFix && c.fix?.kind === 'close_tasks' && (
        <Button size="xs" variant="light" loading={busy === c.id} onClick={() => void fix(c, null)}>
          {t('health.closeTasks')}
        </Button>
      )}
      {c.fix?.kind === 'open_step' && c.stepKey && (
        <Button size="xs" variant="subtle" onClick={() => onOpenStep(c.stepKey!)}>
          {t('health.openStep')}
        </Button>
      )}
      {c.fix?.kind === 'open_form' && c.formId && (
        <Button size="xs" variant="subtle" component={Link} href={`/dashboard/operations/forms/${c.formId}`}>
          {t('health.openForm')}
        </Button>
      )}
    </Group>
  );
  const worst = main.some((c) => c.severity === 'blocker') ? 'danger' : main.length ? 'warning' : 'success';
  return (
    <Alert color={worst} title={t('health.title')}>
      <Stack gap="sm">
        {!main.length && <Text size="sm">{t('health.allGood')}</Text>}
        {main.map(row)}
        {info.length > 0 && (
          <>
            <Button size="xs" variant="subtle" w="fit-content" onClick={() => setShowInfo((v) => !v)}>
              {showInfo ? t('health.hideInfo') : t('health.showInfo', { n: info.length })}
            </Button>
            {showInfo && info.map(row)}
          </>
        )}
      </Stack>
    </Alert>
  );
}

/** Who changed what in this chain, newest first; the latest change of a step can be undone. */
function ChainHistory({
  template,
  canEdit,
  canUndo,
  onSaved,
}: {
  template: ProcessTemplate;
  canEdit: boolean;
  /** Owner's permission "health". */
  canUndo: boolean;
  onSaved: (t: ProcessTemplate) => void;
}) {
  const { t, locale } = useTe();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data: rows } = useQuery({
    queryKey: historyKey(template.id),
    queryFn: () => TaskEngineAdmin.history(template.id),
    enabled: open && canEdit,
  });
  const [busy, setBusy] = useState<string | null>(null);
  if (!canEdit) return null;
  const undo = async (row: ChainChange) => {
    if (!(await askConfirm(t('chainHist.undoConfirm')))) return;
    setBusy(row.id);
    try {
      onSaved(await TaskEngineAdmin.undoChange(template.id, row.id));
      notifications.show({ color: 'success', message: t('chainHist.undoDone') });
      void qc.invalidateQueries({ queryKey: historyKey(template.id) });
      void qc.invalidateQueries({ queryKey: healthKey(template.id) });
    } catch (err) {
      showError(t, err);
    } finally {
      setBusy(null);
    }
  };
  const stepName = (key: string | null) =>
    (key && template.steps.find((s) => s.key === key)?.name) || key || '';
  const who = (r: ChainChange) =>
    r.via === 'system'
      ? t('chainHist.system')
      : `${r.actorName ? t('chainHist.by', { name: r.actorName }) : ''}${r.via === 'mcp' ? ` · ${t('chainHist.viaMcp')}` : ''}`;
  const line = (r: ChainChange) => {
    const bits: string[] = [];
    const fields = Object.keys(r.after ?? {});
    if (r.action === 'step_updated' && fields.length) bits.push(t('chainHist.fields', { list: fields.join(', ') }));
    const moved = (r.effects?.movedTaskIds as string[] | undefined)?.length;
    if (moved) bits.push(t('chainHist.moved', { n: moved }));
    const deadlines = (r.effects?.deadlineTaskIds as string[] | undefined)?.length;
    if (deadlines) bits.push(t('chainHist.deadlines', { n: deadlines }));
    return bits.join(' · ');
  };
  return (
    <Card withBorder radius="md" p="md">
      <Group justify="space-between">
        <Text fw={600}>{t('chainHist.title')}</Text>
        <Button size="xs" variant="subtle" onClick={() => setOpen((v) => !v)}>
          {open ? t('chainHist.hide') : t('chainHist.show')}
        </Button>
      </Group>
      <Collapse expanded={open}>
        <Stack gap={6} mt="sm">
          {!rows?.length && (
            <Text size="sm" c="dimmed">
              {t('chainHist.empty')}
            </Text>
          )}
          {rows?.map((r) => (
            <Group key={r.id} justify="space-between" wrap="nowrap" gap="xs">
              <Stack gap={0} style={{ minWidth: 0 }}>
                <Text size="sm">
                  {t(`chainHist.a.${r.action}` as Parameters<typeof t>[0])}
                  {r.stepKey ? ` — ${stepName(r.stepKey)}` : ''}
                  {r.undoneAt ? ` (${t('chainHist.undone')})` : ''}
                </Text>
                <Text size="xs" c="dimmed" truncate>
                  {new Date(r.createdAt).toLocaleString(locale, {
                    day: 'numeric',
                    month: 'short',
                    hour: 'numeric',
                    minute: '2-digit',
                  })}{' '}
                  {who(r)}
                  {line(r) ? ` · ${line(r)}` : ''}
                </Text>
              </Stack>
              {canUndo && r.canUndo && (
                <Button size="xs" variant="default" loading={busy === r.id} onClick={() => void undo(r)}>
                  {t('chainHist.undo')}
                </Button>
              )}
            </Group>
          ))}
        </Stack>
      </Collapse>
    </Card>
  );
}

function AddStepModal({
  template,
  opened,
  onClose,
  onSaved,
}: {
  template: ProcessTemplate;
  opened: boolean;
  onClose: () => void;
  onSaved: (t: ProcessTemplate) => void;
}) {
  const { t } = useTe();
  const [name, setName] = useState('');
  const key = useMemo(
    () =>
      name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .replace(/^(\d)/, 's_$1')
        .slice(0, 60),
    [name],
  );
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      onSaved(
        await TaskEngineAdmin.createStep(template.id, {
          key,
          name: name.trim(),
          slaHours: 48,
          slaFrom: 'prev_done',
          nextRules: [{ when: null, go: END }],
        }),
      );
      setName('');
      onClose();
    } catch (err) {
      showError(t, err);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal opened={opened} onClose={onClose} title={t('chain.newStep')} centered>
      <Stack>
        <TextInput
          label={t('chain.stepName')}
          placeholder={t('chain.stepNamePlaceholder')}
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        <Text size="xs" c="dimmed">
          {t('chain.internalName', { key: key || '—' })}
        </Text>
        <Text size="sm">{t('chain.newStepHint')}</Text>
        <Button onClick={() => void save()} loading={saving} disabled={!key}>
          {t('chain.addStep')}
        </Button>
      </Stack>
    </Modal>
  );
}

/** Picker over every chain, sorted under the owner's groups. */
export function ChainPicker({
  chains,
  value,
  onChange,
  label,
}: {
  chains: { id: string; name: string; active: boolean; groupIds: string[] }[];
  value: string | null;
  onChange: (id: string) => void;
  label?: string;
}) {
  const { t } = useTe();
  const { data: groups } = useWorkGroups();
  const data = useMemo(() => {
    const path = new Map((groups ?? []).map((g) => [g.id, g.path]));
    const buckets = new Map<string, { value: string; label: string }[]>();
    for (const c of chains) {
      const under = c.groupIds.map((id) => path.get(id)).find(Boolean) ?? t('chain.noGroup');
      const item = { value: c.id, label: c.active ? c.name : `${c.name} · ${t('chain.offBadge')}` };
      buckets.set(under, [...(buckets.get(under) ?? []), item]);
    }
    // No groups at all: a plain list.
    if (buckets.size === 1 && buckets.has(t('chain.noGroup'))) return buckets.get(t('chain.noGroup'))!;
    return [...buckets.entries()].map(([group, items]) => ({ group, items }));
  }, [chains, groups, t]);
  return (
    <Select
      label={label}
      aria-label={label ? undefined : t('chain.pick')}
      data={data}
      value={value}
      onChange={(v) => v && onChange(v)}
      searchable
      allowDeselect={false}
      w={320}
    />
  );
}

/** The start form's questions (not headings or groups), for item-number and info pickers. */
function useStartFields(startFormId: string | null) {
  const { data: startForm } = useQuery({
    queryKey: ['ops-form', startFormId],
    queryFn: () => OpsFormsService.getForm(startFormId!),
    enabled: !!startFormId,
  });
  return useMemo(() => {
    const out: { value: string; label: string }[] = [];
    const walk = (list: any[] | undefined) => {
      for (const f of list ?? []) {
        if (f.key && !['heading', 'description', 'divider', 'group', 'subform'].includes(f.type)) {
          out.push({ value: f.key, label: f.label || f.key });
        }
        if (f.fields?.length) walk(f.fields);
      }
    };
    walk(startForm?.fields);
    return out;
  }, [startForm]);
}

/** A new, empty chain — any name, any forms; it starts switched off. */
function NewChainModal({
  opened,
  onClose,
  onCreated,
}: {
  opened: boolean;
  onClose: () => void;
  onCreated: (t: ProcessTemplate) => void;
}) {
  const { t } = useTe();
  const { data: forms } = useOpsForms();
  const { data: groups } = useWorkGroups();
  const [name, setName] = useState('');
  const [subjectLabel, setSubjectLabel] = useState('');
  const [startFormId, setStartFormId] = useState<string | null>(null);
  const [subjectKeyField, setSubjectKeyField] = useState<string | null>(null);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const startFields = useStartFields(startFormId);
  useEffect(() => {
    if (!opened) return;
    setName('');
    setSubjectLabel('');
    setStartFormId(null);
    setSubjectKeyField(null);
    setGroupIds([]);
  }, [opened]);
  const save = async () => {
    setBusy(true);
    try {
      const created = await TaskEngineAdmin.createTemplate({
        name: name.trim(),
        subjectLabel: subjectLabel.trim() || null,
        startFormId,
        subjectKeyField,
        groupIds,
      });
      notifications.show({ color: 'success', message: t('chain.created') });
      onCreated(created);
      onClose();
    } catch (err) {
      showError(t, err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal opened={opened} onClose={onClose} title={t('chain.newTitle')} size="lg">
      <Stack>
        <Text size="sm" c="dimmed">
          {t('chain.newIntro')}
        </Text>
        <TextInput
          label={t('chain.name')}
          placeholder={t('chain.namePlaceholder')}
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          maxLength={255}
          required
          data-autofocus
        />
        <TextInput
          label={t('chain.subjectLabel')}
          description={t('chain.subjectHint')}
          placeholder={t('chain.subjectPlaceholder')}
          value={subjectLabel}
          onChange={(e) => setSubjectLabel(e.currentTarget.value)}
          maxLength={64}
        />
        <Select
          label={t('chain.startFormLabel')}
          data={(forms ?? []).map((f) => ({ value: f.id, label: f.name }))}
          value={startFormId}
          onChange={(v) => {
            setStartFormId(v);
            setSubjectKeyField(null);
          }}
          searchable
          clearable
        />
        <Select
          label={t('chain.itemField')}
          description={t('chain.itemFieldHint')}
          data={startFields}
          value={subjectKeyField}
          onChange={setSubjectKeyField}
          disabled={!startFormId}
          searchable
          clearable
        />
        <MultiSelect
          label={t('chain.groups')}
          description={t('chain.groupsHint')}
          data={groupOptions(groups)}
          value={groupIds}
          onChange={setGroupIds}
          searchable
          clearable
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!name.trim()}>
            {t('chain.create')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/**
 * Settings → Chain: every chain the owner made, one at a time. The owner sets
 * every step, person, timing and route, and can make or delete chains.
 */
export function ChainEditor({
  canEdit,
  canFix,
  chainId,
  onChainChange,
}: {
  canEdit: boolean;
  /** Owner's permission "health": run Chain Health fixes and undo changes. */
  canFix: boolean;
  chainId: string | null;
  onChainChange: (id: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const { t } = useTe();
  const { data: templates, isLoading } = useQuery({
    queryKey: TEMPLATES_KEY,
    queryFn: () => TaskEngineAdmin.templates(),
  });
  const { data: forms } = useOpsForms();
  const { data: groups } = useWorkGroups();
  const template = templates?.find((x) => x.id === chainId) ?? templates?.[0];
  const [addOpen, setAddOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const startFields = useStartFields(template?.startFormId ?? null);

  const [focus, setFocus] = useState<{ key: string; n: number } | null>(null);
  const onSaved = (t: ProcessTemplate) => {
    queryClient.setQueryData<ProcessTemplate[]>(TEMPLATES_KEY, (old) =>
      (old ?? []).map((x) => (x.id === t.id ? t : x)),
    );
    void queryClient.invalidateQueries({ queryKey: ['task-engine-status'] });
    void queryClient.invalidateQueries({ queryKey: GROUPS_KEY });
    // Every chain change can fix or make a problem, and is in the history.
    void queryClient.invalidateQueries({ queryKey: ['task-engine-health', t.id] });
    void queryClient.invalidateQueries({ queryKey: ['task-engine-history', t.id] });
    void queryClient.invalidateQueries({ queryKey: ['task-engine-health-summary'] });
  };
  const refreshChain = () => {
    void queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY });
    if (template) {
      void queryClient.invalidateQueries({ queryKey: ['task-engine-health', template.id] });
      void queryClient.invalidateQueries({ queryKey: ['task-engine-history', template.id] });
    }
    void queryClient.invalidateQueries({ queryKey: ['task-engine-health-summary'] });
  };
  const onCreated = (created: ProcessTemplate) => {
    queryClient.setQueryData<ProcessTemplate[]>(TEMPLATES_KEY, (old) => [...(old ?? []), created]);
    void queryClient.invalidateQueries({ queryKey: GROUPS_KEY });
    onChainChange(created.id);
  };
  const patchTemplate = async (body: Parameters<typeof TaskEngineAdmin.updateTemplate>[1]) => {
    if (!template) return;
    try {
      onSaved(await TaskEngineAdmin.updateTemplate(template.id, body));
    } catch (err) {
      showError(t, err);
    }
  };
  const removeChain = async () => {
    if (!template || !(await askConfirm(t('chain.deleteChainConfirm', { name: template.name }), { danger: true }))) return;
    try {
      await TaskEngineAdmin.deleteTemplate(template.id);
      queryClient.setQueryData<ProcessTemplate[]>(TEMPLATES_KEY, (old) => (old ?? []).filter((x) => x.id !== template.id));
      void queryClient.invalidateQueries({ queryKey: ['task-engine-status'] });
      void queryClient.invalidateQueries({ queryKey: GROUPS_KEY });
      onChainChange(null);
      notifications.show({ color: 'success', message: t('chain.chainDeleted') });
    } catch (err) {
      showError(t, err);
    }
  };

  if (isLoading) return <Text c="dimmed">{t('chain.loading')}</Text>;
  const newModal = <NewChainModal opened={newOpen} onClose={() => setNewOpen(false)} onCreated={onCreated} />;
  if (!template) {
    return (
      <Stack gap="md">
        {/* No built-in process: every owner makes their own chains from their own forms. */}
        <Card withBorder radius="md" p="lg">
          <Stack gap="md">
            <Title order={4}>{t('chain.newTitle')}</Title>
            <Text size="sm">{t('chain.newIntro')}</Text>
            <List type="ordered" size="sm" spacing={6}>
              <List.Item>{t('chain.how1')}</List.Item>
              <List.Item>{t('chain.how2')}</List.Item>
              <List.Item>{t('chain.how3')}</List.Item>
              <List.Item>{t('chain.how4')}</List.Item>
            </List>
            <Group>
              <Button leftSection={<IconPlus size={16} />} onClick={() => setNewOpen(true)} disabled={!canEdit}>
                {t('chain.new')}
              </Button>
              <Button component={Link} href="/dashboard/operations/forms" variant="default">
                {t('chain.goForms')}
              </Button>
            </Group>
          </Stack>
        </Card>
        {newModal}
      </Stack>
    );
  }

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-end">
        <ChainPicker
          chains={(templates ?? []).map((c) => ({ id: c.id, name: c.name, active: c.active, groupIds: c.groupIds ?? [] }))}
          value={template.id}
          onChange={onChainChange}
          label={t('chain.pick')}
        />
        {canEdit && (
          <Button variant="light" leftSection={<IconPlus size={16} />} onClick={() => setNewOpen(true)}>
            {t('chain.new')}
          </Button>
        )}
      </Group>
      <Card withBorder radius="md" p="md">
        <Stack gap="sm">
          <Group justify="space-between" align="flex-start">
            <Stack gap={4}>
              <ChainNameInput value={template.name} onSave={(v) => void patchTemplate({ name: v })} disabled={!canEdit} />
              <Text size="sm" c="dimmed">
                {t('chain.nSteps', { n: template.steps.length })} ·{' '}
                {template.active ? t('chain.activeNote') : t('chain.inactiveNote')}
              </Text>
              <GroupBadges ids={template.groupIds} groups={groups} />
            </Stack>
            <Group gap="xs" align="center">
              {canEdit && (
                <CopyChainButton
                  templateId={template.id}
                  chainName={template.name}
                  groupIds={template.groupIds ?? []}
                  onDone={(id) => {
                    void queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY });
                    onChainChange(id);
                  }}
                />
              )}
              {canEdit && (
                <ActionIcon
                  variant="subtle"
                  color="danger"
                  size="lg"
                  onClick={() => void removeChain()}
                  disabled={template.active}
                  title={template.active ? t('chain.deleteOffFirst') : t('chain.deleteChain')}
                  aria-label={t('chain.deleteChain')}
                >
                  <IconTrash size={18} />
                </ActionIcon>
              )}
              <Switch
                size="lg"
                label={template.active ? t('rules.waOn') : t('checklist.off')}
                checked={template.active}
                disabled={!canEdit}
                onChange={async (e) => {
                  const on = e.currentTarget.checked;
                  if (on && !(await askConfirm(t('chain.activateConfirm')))) return;
                  void patchTemplate({ active: on });
                }}
              />
            </Group>
          </Group>
          <Group grow align="flex-start">
            <SubjectLabelInput
              value={template.subjectLabel}
              onSave={(v) => void patchTemplate({ subjectLabel: v })}
              disabled={!canEdit}
            />
            <Select
              label={t('chain.startFormLabel')}
              data={(forms ?? []).map((f) => ({ value: f.id, label: f.name }))}
              value={template.startFormId}
              onChange={(v) => void patchTemplate({ startFormId: v })}
              searchable
              disabled={!canEdit}
            />
            <Select
              label={t('chain.itemField')}
              description={t('chain.itemFieldHint')}
              data={startFields}
              value={template.subjectKeyField}
              onChange={(v) => void patchTemplate({ subjectKeyField: v })}
              searchable
              clearable
              disabled={!canEdit || !template.startFormId}
            />
          </Group>
          <Group grow align="flex-start">
            <MultiSelect
              label={t('chain.altKeyFields')}
              description={t('chain.altKeyFieldsHint')}
              data={startFields}
              value={template.altKeyFields ?? []}
              onChange={(v) => void patchTemplate({ altKeyFields: v.slice(0, 10) })}
              searchable
              clearable
              disabled={!canEdit || !template.startFormId}
            />
            <ReferencePatternInput
              value={template.referencePattern ?? null}
              onSave={(v) => void patchTemplate({ referencePattern: v })}
              disabled={!canEdit}
            />
          </Group>
          <Group grow align="flex-start">
            <MultiSelect
              label={t('chain.infoFields')}
              data={startFields}
              value={template.infoFields}
              onChange={(v) => void patchTemplate({ infoFields: v })}
              disabled={!canEdit}
            />
            <MultiSelect
              label={t('chain.groups')}
              description={t('chain.groupsHint')}
              data={groupOptions(groups)}
              value={template.groupIds ?? []}
              onChange={(v) => void patchTemplate({ groupIds: v })}
              searchable
              clearable
              disabled={!canEdit}
            />
            {template.groupIds.length > 1 && (
              <Select
                label={t('scope.primaryGroup')}
                description={t('scope.primaryGroupHint')}
                data={(groups ?? [])
                  .filter((g) => template.groupIds.includes(g.id))
                  .map((g) => ({ value: g.id, label: g.path }))}
                value={template.primaryGroupId ?? template.groupIds[0]}
                onChange={(v) => void patchTemplate({ primaryGroupId: v })}
                allowDeselect={false}
                disabled={!canEdit}
              />
            )}
          </Group>
          {(template.unlinkedForms ?? []).length > 0 && (
            <Alert color="warning" title={t('chain.unlinkedTitle', { n: template.unlinkedForms.length })}>
              <Text size="sm" mb={4}>
                {t('chain.unlinkedHint')}
              </Text>
              <List size="sm" spacing={2}>
                {template.unlinkedForms.map((f) => (
                  <List.Item key={`${f.stepKey}-${f.formId}`}>
                    {f.stepName} · {f.formName}
                  </List.Item>
                ))}
              </List>
            </Alert>
          )}
        </Stack>
      </Card>

      <ChildChainsSettings
        template={template}
        templates={templates ?? []}
        forms={forms ?? []}
        startFields={startFields}
        disabled={!canEdit}
        onSave={(patch) => void patchTemplate(patch)}
      />

      {canEdit && (
        <Card withBorder radius="md" p="md">
          <ChainButtonsSection chainId={template.id} />
        </Card>
      )}

      <ChainHealthCard
        template={template}
        canEdit={canEdit || canFix}
        canFix={canFix}
        onChanged={refreshChain}
        onOpenStep={(key) => setFocus({ key, n: Date.now() })}
      />
      {template.steps.map((step, i) => (
        <StepEditor
          key={step.id}
          template={template}
          step={step}
          index={i}
          canEdit={canEdit}
          onSaved={onSaved}
          focus={focus?.key === step.key ? focus.n : undefined}
        />
      ))}
      {canEdit && (
        <Button variant="light" leftSection={<IconPlus size={16} />} onClick={() => setAddOpen(true)} w="fit-content">
          {t('chain.addNewStep')}
        </Button>
      )}
      <ChainHistory template={template} canEdit={canEdit || canFix} canUndo={canFix} onSaved={onSaved} />
      <AddStepModal template={template} opened={addOpen} onClose={() => setAddOpen(false)} onSaved={onSaved} />
      {newModal}
    </Stack>
  );
}

/** The chain's name, edited in place (saved on leaving the box). */
function ChainNameInput({
  value,
  onSave,
  disabled,
}: {
  value: string;
  onSave: (v: string) => void;
  disabled: boolean;
}) {
  const { t } = useTe();
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <TextInput
      aria-label={t('chain.name')}
      value={text}
      onChange={(e) => setText(e.currentTarget.value)}
      onBlur={() => {
        const next = text.trim();
        if (next && next !== value) onSave(next);
        else setText(value);
      }}
      maxLength={255}
      disabled={disabled}
      variant="unstyled"
      styles={{ input: { fontSize: 'var(--mantine-h4-font-size)', fontWeight: 700 } }}
    />
  );
}

/** What one item of the chain is called on every screen ("Block", "Order"…). */
/** Optional regex that finds the item number in a group message (checked before saving). */
function ReferencePatternInput({
  value,
  onSave,
  disabled,
}: {
  value: string | null;
  onSave: (v: string | null) => void;
  disabled: boolean;
}) {
  const { t } = useTe();
  const [text, setText] = useState(value ?? '');
  useEffect(() => setText(value ?? ''), [value]);
  let bad = false;
  try {
    if (text.trim()) new RegExp(text.trim(), 'giu');
  } catch {
    bad = true;
  }
  return (
    <TextInput
      label={t('chain.referencePattern')}
      description={t('chain.referencePatternHint')}
      placeholder="e.g. ORD-\d+"
      value={text}
      error={bad ? t('chain.referencePatternBad') : undefined}
      onChange={(e) => setText(e.currentTarget.value)}
      onBlur={() => {
        const next = text.trim() || null;
        if (!bad && next !== (value ?? null)) onSave(next);
      }}
      maxLength={200}
      disabled={disabled}
    />
  );
}

function SubjectLabelInput({
  value,
  onSave,
  disabled,
}: {
  value: string | null;
  onSave: (v: string | null) => void;
  disabled: boolean;
}) {
  const { t } = useTe();
  const [text, setText] = useState(value ?? '');
  useEffect(() => setText(value ?? ''), [value]);
  return (
    <TextInput
      label={t('chain.subjectLabel')}
      description={t('chain.subjectHint')}
      placeholder={t('chain.subjectPlaceholder')}
      value={text}
      onChange={(e) => setText(e.currentTarget.value)}
      onBlur={() => {
        const next = text.trim() || null;
        if (next !== (value ?? null)) onSave(next);
      }}
      maxLength={64}
      disabled={disabled}
    />
  );
}
