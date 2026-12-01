'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
/**
 * Super Admin: the onboarding flow Veda runs with new businesses. Step list (drag or arrows to
 * reorder), step editor, Veda's voice for setup, a preview / test chat with the edited flow,
 * version history with restore, publish, and per-tenant / per-industry variants.
 * Same rules as the MCP tools get / update / preview / publish / restore_onboarding_flow.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Code,
  Collapse,
  Group,
  Loader,
  Modal,
  MultiSelect,
  Paper,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowDown,
  IconArrowUp,
  IconGripVertical,
  IconHistory,
  IconPlayerPlay,
  IconPlus,
  IconRocket,
  IconSend,
  IconTrash,
} from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DndContext, PointerSensor, KeyboardSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useT, type AppKey } from '@/i18n/app';
import { getActiveOrgId } from '@/utils/active-org';
import {
  FLOW_QUERY_KEY,
  emptyStep,
  onboardingFlowApi,
  type FlowStep,
  type FlowView,
  type OnboardingFlow,
  type PreviewResult,
  type StepPlan,
  type TestTurn,
} from './api';
import { ActionsEditor, CompletionEditor, QuestionsEditor, type ToolOptions } from './StepLogic';
import { ConditionEditor } from './parts';
import { AnalyticsPanel, ExperimentsPanel, JsonPanel, PlanInput, ScreensPanel } from './Panels';

const errText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const PLAN_COLOR: Record<StepPlan['state'], string> = { todo: 'blue', done: 'green', skipped: 'yellow', off: 'gray' };

export function OnboardingFlowEditor() {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [variantId, setVariantId] = useState<string | null>(null);
  const q = useQuery({ queryKey: [...FLOW_QUERY_KEY, variantId ?? 'default'], queryFn: () => onboardingFlowApi.get(variantId) });
  const view = q.data;
  const [flow, setFlow] = useState<OnboardingFlow | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [variantOpen, setVariantOpen] = useState<'new' | 'edit' | null>(null);
  const [tab, setTab] = useState<string | null>('edit');

  useEffect(() => {
    if (view?.working) {
      setFlow(view.working);
      setSelected((cur) => (cur && view.working!.steps.some((s) => s.id === cur) ? cur : (view.working!.steps[0]?.id ?? null)));
    }
  }, [view]);

  const dirty = !!flow && !!view?.working && !same(flow, view.draft ?? view.working);
  const step = flow?.steps.find((s) => s.id === selected) ?? null;

  const apply = (next: FlowView) => {
    qc.setQueryData([...FLOW_QUERY_KEY, next.variantId ?? 'default'], next);
    void qc.invalidateQueries({ queryKey: FLOW_QUERY_KEY });
  };

  const run = async (key: string, fn: () => Promise<FlowView>, ok: string) => {
    setBusy(key);
    try {
      const next = await fn();
      apply(next);
      notifications.show({ color: 'green', message: ok });
      return next;
    } catch (err) {
      notifications.show({ color: 'red', message: errText(err, t('webOnboardingFlow.saveError')) });
      return null;
    } finally {
      setBusy(null);
    }
  };

  const setStep = (id: string, patch: Partial<FlowStep>) =>
    setFlow((f) => (f ? { ...f, steps: f.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) } : f));
  const move = (from: number, to: number) =>
    setFlow((f) => (f && to >= 0 && to < f.steps.length ? { ...f, steps: arrayMove(f.steps, from, to) } : f));
  const addStep = () =>
    setFlow((f) => {
      if (!f) return f;
      let n = f.steps.length + 1;
      while (f.steps.some((s) => s.id === `step_${n}`)) n++;
      const s = { ...emptyStep(n), title: t('webOnboardingFlow.step.newTitle') };
      setSelected(s.id);
      return { ...f, steps: [...f.steps, s] };
    });
  const removeStep = (id: string) =>
    setFlow((f) => {
      if (!f || f.steps.length <= 1) return f;
      const steps = f.steps.filter((s) => s.id !== id);
      setSelected(steps[0]?.id ?? null);
      return { ...f, steps };
    });

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onDragEnd = (e: DragEndEvent) => {
    if (!flow || !e.over || e.active.id === e.over.id) return;
    move(
      flow.steps.findIndex((s) => s.id === e.active.id),
      flow.steps.findIndex((s) => s.id === e.over!.id),
    );
  };

  const toolData = useMemo(() => {
    const names = new Set([...(view?.meta.tools ?? []).map((x) => x.name), ...(step?.tools ?? [])]);
    return [...names].sort();
  }, [view, step]);
  const toolOptions: ToolOptions = useMemo(() => {
    const all = view?.meta.allTools ?? [];
    return {
      all: all.map((x) => x.name).sort(),
      readOnly: all.filter((x) => x.readOnly).map((x) => x.name).sort(),
      unsafe: new Set(all.filter((x) => x.destructive).map((x) => x.name)),
      auto: new Set((view?.meta.tools ?? []).filter((x) => x.auto).map((x) => x.name)),
    };
  }, [view]);
  const autoTools = useMemo(() => new Set((view?.meta.tools ?? []).filter((x) => x.auto).map((x) => x.name)), [view]);
  const checklist = useMemo(() => (view?.meta.checklistSteps ?? []).map((id) => ({ value: id, label: t(`webOnboarding.steps.${id}.title` as AppKey) })), [view, t]);

  if (q.isLoading) return <Loader />;
  if (q.isError || !view || !flow)
    return (
      <Alert color="red" title={t('webOnboardingFlow.loadErrorTitle')}>
        <Stack gap="xs" align="flex-start">
          <Text size="sm">{errText(q.error, t('webOnboardingFlow.loadError'))}</Text>
          <Button size="xs" variant="light" onClick={() => void q.refetch()}>
            {t('webOnboardingFlow.retry')}
          </Button>
        </Stack>
      </Alert>
    );

  const variant = view.variants.find((v) => v.id === variantId) ?? null;
  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString(locale) : '');

  return (
    <Stack gap="md" data-testid="onboarding-flow-editor">
      <Card withBorder radius="lg" padding="md">
        <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
          <Group align="flex-end" gap="sm" wrap="wrap">
            <Select
              label={t('webOnboardingFlow.variant.label')}
              data={[
                { value: '', label: t('webOnboardingFlow.variant.default') },
                ...view.variants.map((v) => ({ value: v.id, label: v.live ? v.name : `${v.name} (${t('webOnboardingFlow.variant.notLive')})` })),
              ]}
              value={variantId ?? ''}
              allowDeselect={false}
              onChange={async (v) => {
                if (dirty && !(await askConfirm(t('webOnboardingFlow.leaveUnsaved'), { danger: true }))) return;
                setVariantId(v || null);
              }}
              w={260}
              data-testid="onboarding-flow-variant"
            />
            <Button variant="light" leftSection={<IconPlus size={16} />} onClick={() => setVariantOpen('new')}>
              {t('webOnboardingFlow.variant.new')}
            </Button>
            {variant && (
              <Button variant="subtle" onClick={() => setVariantOpen('edit')}>
                {t('webOnboardingFlow.variant.edit')}
              </Button>
            )}
          </Group>
          <Group gap="xs" wrap="wrap">
            {view.usesBuiltin ? (
              <Badge color="gray" variant="light">
                {t('webOnboardingFlow.status.builtin')}
              </Badge>
            ) : view.version ? (
              <Badge color="green" variant="light">
                {t('webOnboardingFlow.status.live', { v: String(view.version) })}
              </Badge>
            ) : (
              <Badge color="yellow" variant="light">
                {t('webOnboardingFlow.status.notLive')}
              </Badge>
            )}
            {view.draft && (
              <Badge color="blue" variant="light">
                {t('webOnboardingFlow.status.draft', { at: fmt(view.draftUpdatedAt) })}
              </Badge>
            )}
            {dirty && (
              <Badge color="orange" variant="light" data-testid="onboarding-flow-dirty">
                {t('webOnboardingFlow.status.unsaved')}
              </Badge>
            )}
          </Group>
        </Group>
        {variant && (
          <Text size="xs" c="dimmed" mt="xs">
            {t('webOnboardingFlow.variant.who', {
              industries: variant.industries.join(', ') || '—',
              n: String(variant.organizationIds.length),
            })}
          </Text>
        )}
        <Text size="xs" c="dimmed" mt="xs">
          {view.usesBuiltin ? t('webOnboardingFlow.help.builtin') : t('webOnboardingFlow.help.live')}
        </Text>
        <Group justify="flex-end" gap="xs" mt="sm" wrap="wrap">
          {view.draft && (
            <Button
              variant="subtle"
              color="red"
              loading={busy === 'discard'}
              onClick={async () => {
                if (await askConfirm(t('webOnboardingFlow.discardConfirm'), { danger: true }))
                  void run('discard', () => onboardingFlowApi.discardDraft(variantId), t('webOnboardingFlow.discarded'));
              }}
            >
              {t('webOnboardingFlow.discard')}
            </Button>
          )}
          <Button variant="default" disabled={!dirty} onClick={() => setFlow(view.draft ?? view.working)}>
            {t('webOnboardingFlow.undoEdits')}
          </Button>
          <Button
            variant="light"
            disabled={!dirty}
            loading={busy === 'save'}
            onClick={() => void run('save', () => onboardingFlowApi.saveDraft(flow, variantId), t('webOnboardingFlow.saved'))}
            data-testid="onboarding-flow-save"
          >
            {t('webOnboardingFlow.saveDraft')}
          </Button>
          <Button leftSection={<IconRocket size={16} />} onClick={() => setPublishOpen(true)} data-testid="onboarding-flow-publish">
            {t('webOnboardingFlow.publish')}
          </Button>
        </Group>
      </Card>

      <Tabs value={tab} onChange={setTab} keepMounted={false}>
        <Tabs.List>
          <Tabs.Tab value="edit">{t('webOnboardingFlow.tab.edit')}</Tabs.Tab>
          <Tabs.Tab value="preview" leftSection={<IconPlayerPlay size={14} />}>
            {t('webOnboardingFlow.tab.preview')}
          </Tabs.Tab>
          <Tabs.Tab value="history" leftSection={<IconHistory size={14} />}>
            {t('webOnboardingFlow.tab.history', { n: String(view.history.length) })}
          </Tabs.Tab>
          <Tabs.Tab value="screens">{t('webOnboardingFlow.tab.screens')}</Tabs.Tab>
          <Tabs.Tab value="ab">{t('webOnboardingFlow.tab.ab', { n: String(view.experiments.length) })}</Tabs.Tab>
          <Tabs.Tab value="analytics">{t('webOnboardingFlow.tab.analytics')}</Tabs.Tab>
          <Tabs.Tab value="json">{t('webOnboardingFlow.tab.json')}</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="edit" pt="md">
          <Stack gap="md">
            <Card withBorder radius="lg" padding="md">
              <Text fw={600} mb="xs">
                {t('webOnboardingFlow.voice.title')}
              </Text>
              <Stack gap="sm">
                <Textarea
                  label={t('webOnboardingFlow.voice.intro')}
                  description={t('webOnboardingFlow.voice.introHelp')}
                  autosize
                  minRows={2}
                  maxLength={600}
                  value={flow.intro}
                  onChange={(e) => setFlow({ ...flow, intro: e.currentTarget.value })}
                  error={!flow.intro.trim() ? t('webOnboardingFlow.voice.introRequired') : undefined}
                />
                <Textarea
                  label={t('webOnboardingFlow.voice.tone')}
                  description={t('webOnboardingFlow.voice.toneHelp')}
                  autosize
                  minRows={2}
                  maxLength={800}
                  value={flow.tone}
                  onChange={(e) => setFlow({ ...flow, tone: e.currentTarget.value })}
                />
                <TextInput
                  label={t('webOnboardingFlow.voice.greeting')}
                  description={t('webOnboardingFlow.voice.greetingHelp')}
                  maxLength={400}
                  value={flow.greeting}
                  onChange={(e) => setFlow({ ...flow, greeting: e.currentTarget.value })}
                />
                <Select
                  label={t('webOnboardingFlow.voice.goal')}
                  description={t('webOnboardingFlow.voice.goalHelp')}
                  data={[{ value: '', label: t('webOnboardingFlow.voice.goalRequired') }, ...flow.steps.map((s) => ({ value: s.id, label: s.title || s.id }))]}
                  value={flow.goalStepId || ''}
                  allowDeselect={false}
                  onChange={(v) => setFlow({ ...flow, goalStepId: v ?? '' })}
                />
              </Stack>
            </Card>

            <SimpleGrid cols={{ base: 1, md: 3 }} spacing="md">
              <Card withBorder radius="lg" padding="sm">
                <Group justify="space-between" mb="xs">
                  <Text fw={600}>{t('webOnboardingFlow.steps.title', { n: String(flow.steps.length) })}</Text>
                  <Button size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={addStep} disabled={flow.steps.length >= 20}>
                    {t('webOnboardingFlow.steps.add')}
                  </Button>
                </Group>
                <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
                  <SortableContext items={flow.steps.map((s) => s.id)} strategy={verticalListSortingStrategy}>
                    <Stack gap={6} data-testid="onboarding-flow-steps">
                      {flow.steps.map((s, i) => (
                        <StepRow
                          key={s.id}
                          step={s}
                          index={i}
                          last={i === flow.steps.length - 1}
                          active={s.id === selected}
                          onSelect={() => setSelected(s.id)}
                          onMove={(to) => move(i, to)}
                          onToggle={(on) => setStep(s.id, { enabled: on })}
                        />
                      ))}
                    </Stack>
                  </SortableContext>
                </DndContext>
              </Card>

              <Card withBorder radius="lg" padding="md" style={{ gridColumn: 'span 2' }} className="onboarding-flow-step-editor">
                {step ? (
                  <StepEditor
                    key={step.id}
                    step={step}
                    ids={flow.steps.map((s) => s.id)}
                    toolData={toolData}
                    tools={toolOptions}
                    autoTools={autoTools}
                    checklist={checklist}
                    canRemove={flow.steps.length > 1}
                    onChange={(patch) => {
                      setStep(step.id, patch);
                      if (patch.id) setSelected(patch.id);
                    }}
                    onRemove={async () => {
                      if (await askConfirm(t('webOnboardingFlow.step.removeConfirm', { title: step.title }), { danger: true })) removeStep(step.id);
                    }}
                  />
                ) : (
                  <Text c="dimmed">{t('webOnboardingFlow.step.pick')}</Text>
                )}
              </Card>
            </SimpleGrid>
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="screens" pt="md">
          <ScreensPanel flow={flow} onChange={setFlow} checklist={checklist} />
        </Tabs.Panel>
        <Tabs.Panel value="ab" pt="md">
          <ExperimentsPanel view={view} />
        </Tabs.Panel>
        <Tabs.Panel value="analytics" pt="md">
          <AnalyticsPanel view={view} variantId={variantId} />
        </Tabs.Panel>
        <Tabs.Panel value="json" pt="md">
          <JsonPanel variantId={variantId} onImported={apply} />
        </Tabs.Panel>

        <Tabs.Panel value="preview" pt="md">
          <PreviewPanel flow={flow} checklist={checklist} />
        </Tabs.Panel>

        <Tabs.Panel value="history" pt="md">
          <HistoryPanel
            view={view}
            variantId={variantId}
            busy={busy}
            fmt={fmt}
            onRestore={(version, publishNow) =>
              void run(
                `restore-${version}`,
                () => onboardingFlowApi.restore(version, publishNow, variantId),
                publishNow ? t('webOnboardingFlow.history.restoredLive', { v: String(version) }) : t('webOnboardingFlow.history.restored', { v: String(version) }),
              )
            }
          />
        </Tabs.Panel>
      </Tabs>

      <PublishModal
        opened={publishOpen}
        onClose={() => setPublishOpen(false)}
        loading={busy === 'publish'}
        variantName={variant?.name ?? null}
        onPublish={async (note) => {
          const next = await run('publish', () => onboardingFlowApi.publish(flow, note, variantId), t('webOnboardingFlow.published'));
          if (next) setPublishOpen(false);
        }}
      />
      <VariantModal
        mode={variantOpen}
        variant={variantOpen === 'edit' ? variant : null}
        onClose={() => setVariantOpen(null)}
        onSaved={(next) => {
          apply(next);
          setVariantId(next.variantId);
          setVariantOpen(null);
        }}
        onDeleted={(next) => {
          apply(next);
          setVariantId(null);
          setVariantOpen(null);
        }}
      />
    </Stack>
  );
}

/* ---------- step list ---------- */

function StepRow(props: {
  step: FlowStep;
  index: number;
  last: boolean;
  active: boolean;
  onSelect: () => void;
  onMove: (to: number) => void;
  onToggle: (on: boolean) => void;
}) {
  const { t } = useT();
  const { step, index } = props;
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: step.id });
  return (
    <Paper
      ref={setNodeRef}
      withBorder
      radius="md"
      p={6}
      style={{ transform: CSS.Transform.toString(transform), transition, cursor: 'pointer', opacity: step.enabled ? 1 : 0.6 }}
      bg={props.active ? 'var(--mantine-primary-color-light)' : undefined}
      onClick={props.onSelect}
      data-testid={`onboarding-flow-step-${step.id}`}
    >
      <Group gap={6} wrap="nowrap">
        <ActionIcon variant="subtle" size="sm" aria-label={t('webOnboardingFlow.steps.drag')} {...attributes} {...listeners} onClick={(e) => e.stopPropagation()}>
          <IconGripVertical size={14} />
        </ActionIcon>
        <Text size="sm" c="dimmed" w={18} ta="right">
          {index + 1}
        </Text>
        <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
          <Text size="sm" fw={500} truncate>
            {step.title || t('webOnboardingFlow.step.untitled')}
          </Text>
          <Group gap={4}>
            {step.required && (
              <Badge size="xs" variant="light">
                {t('webOnboardingFlow.step.required')}
              </Badge>
            )}
            {(step.skip.onlyIndustries.length > 0 || step.skip.industries.length > 0) && (
              <Badge size="xs" variant="light" color="yellow">
                {t('webOnboardingFlow.step.byIndustry')}
              </Badge>
            )}
          </Group>
        </Stack>
        <Tooltip label={t('webOnboardingFlow.steps.up')}>
          <ActionIcon variant="subtle" size="sm" disabled={index === 0} aria-label={t('webOnboardingFlow.steps.up')} onClick={(e) => (e.stopPropagation(), props.onMove(index - 1))}>
            <IconArrowUp size={14} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={t('webOnboardingFlow.steps.down')}>
          <ActionIcon variant="subtle" size="sm" disabled={props.last} aria-label={t('webOnboardingFlow.steps.down')} onClick={(e) => (e.stopPropagation(), props.onMove(index + 1))}>
            <IconArrowDown size={14} />
          </ActionIcon>
        </Tooltip>
        <Switch
          size="xs"
          checked={step.enabled}
          aria-label={t('webOnboardingFlow.step.enabled')}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => props.onToggle(e.currentTarget.checked)}
        />
      </Group>
    </Paper>
  );
}

/* ---------- step editor ---------- */

function StepEditor(props: {
  step: FlowStep;
  ids: string[];
  toolData: string[];
  autoTools: Set<string>;
  tools: ToolOptions;
  checklist: { value: string; label: string }[];
  canRemove: boolean;
  onChange: (patch: Partial<FlowStep>) => void;
  onRemove: () => void;
}) {
  const { t } = useT();
  const { step, onChange } = props;
  const [idDraft, setIdDraft] = useState(step.id);
  const idError = !/^[a-z][a-z0-9_]{1,39}$/.test(idDraft)
    ? t('webOnboardingFlow.step.idFormat')
    : idDraft !== step.id && props.ids.includes(idDraft)
      ? t('webOnboardingFlow.step.idTaken')
      : null;

  return (
    <Stack gap="sm" data-testid="onboarding-flow-step-editor">
      <Group justify="space-between">
        <Text fw={600}>{t('webOnboardingFlow.step.editTitle')}</Text>
        <Button size="xs" variant="subtle" color="red" leftSection={<IconTrash size={14} />} disabled={!props.canRemove} onClick={props.onRemove}>
          {t('webOnboardingFlow.step.remove')}
        </Button>
      </Group>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
        <TextInput
          label={t('webOnboardingFlow.step.title')}
          maxLength={80}
          value={step.title}
          onChange={(e) => onChange({ title: e.currentTarget.value })}
          error={!step.title.trim() ? t('webOnboardingFlow.step.titleRequired') : undefined}
          data-testid="onboarding-flow-step-title"
        />
        <TextInput
          label={t('webOnboardingFlow.step.id')}
          description={t('webOnboardingFlow.step.idHelp')}
          value={idDraft}
          onChange={(e) => setIdDraft(e.currentTarget.value.trim())}
          onBlur={() => !idError && idDraft !== step.id && onChange({ id: idDraft })}
          error={idError}
        />
      </SimpleGrid>
      <Textarea label={t('webOnboardingFlow.step.goal')} description={t('webOnboardingFlow.step.goalHelp')} autosize minRows={2} maxLength={400} value={step.goal} onChange={(e) => onChange({ goal: e.currentTarget.value })} />
      <Group gap="lg">
        <Switch label={t('webOnboardingFlow.step.required')} checked={step.required} onChange={(e) => onChange({ required: e.currentTarget.checked })} />
        <Switch label={t('webOnboardingFlow.step.enabled')} checked={step.enabled} onChange={(e) => onChange({ enabled: e.currentTarget.checked })} />
      </Group>

      <ConditionEditor label={t('webOnboardingFlow.step.when')} value={step.when} onChange={(c) => onChange({ when: c })} />

      <QuestionsEditor step={step} onChange={onChange} tools={props.tools} />

      <Textarea
        label={t('webOnboardingFlow.step.instructions')}
        description={t('webOnboardingFlow.step.instructionsHelp')}
        autosize
        minRows={3}
        maxRows={12}
        maxLength={1500}
        value={step.instructions}
        onChange={(e) => onChange({ instructions: e.currentTarget.value })}
      />
      <TextInput label={t('webOnboardingFlow.step.tone')} description={t('webOnboardingFlow.step.toneHelp')} maxLength={800} value={step.tone} onChange={(e) => onChange({ tone: e.currentTarget.value })} />

      <Text size="sm" fw={500}>
        {t('webOnboardingFlow.step.setsUp')}
      </Text>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
        <TagsInput
          label={t('webOnboardingFlow.step.tools')}
          description={t('webOnboardingFlow.step.toolsHelp')}
          data={props.toolData}
          value={step.tools}
          maxTags={20}
          onChange={(v) => onChange({ tools: v.map((x) => x.trim()).filter(Boolean) })}
        />
        <TagsInput label={t('webOnboardingFlow.step.settings')} description={t('webOnboardingFlow.step.settingsHelp')} value={step.settings} maxTags={10} onChange={(v) => onChange({ settings: v })} />
      </SimpleGrid>
      {step.tools.length > 0 && (
        <Group gap={4}>
          {step.tools.map((tool) => (
            <Tooltip key={tool} label={props.autoTools.has(tool) ? t('webOnboardingFlow.step.toolAuto') : t('webOnboardingFlow.step.toolConfirm')}>
              <Badge size="sm" variant="light" color={props.autoTools.has(tool) ? 'green' : 'gray'}>
                {tool}
              </Badge>
            </Tooltip>
          ))}
        </Group>
      )}
      <ActionsEditor step={step} onChange={onChange} tools={props.tools} />
      <CompletionEditor step={step} onChange={onChange} tools={props.tools} checklist={props.checklist} />

      <Text size="sm" fw={500}>
        {t('webOnboardingFlow.skip.title')}
      </Text>
      <Group gap="lg">
        <Switch label={t('webOnboardingFlow.skip.whenDone')} checked={step.skip.whenDone} onChange={(e) => onChange({ skip: { ...step.skip, whenDone: e.currentTarget.checked } })} />
        <Switch
          label={t('webOnboardingFlow.skip.whenOwnerSays')}
          checked={step.skip.whenOwnerSays}
          onChange={(e) => onChange({ skip: { ...step.skip, whenOwnerSays: e.currentTarget.checked } })}
        />
      </Group>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
        <TagsInput
          label={t('webOnboardingFlow.skip.onlyIndustries')}
          description={t('webOnboardingFlow.skip.onlyIndustriesHelp')}
          value={step.skip.onlyIndustries}
          onChange={(v) => onChange({ skip: { ...step.skip, onlyIndustries: v } })}
        />
        <TagsInput
          label={t('webOnboardingFlow.skip.industries')}
          description={t('webOnboardingFlow.skip.industriesHelp')}
          value={step.skip.industries}
          onChange={(v) => onChange({ skip: { ...step.skip, industries: v } })}
        />
      </SimpleGrid>
    </Stack>
  );
}

/* ---------- preview / test run ---------- */

function PreviewPanel({ flow, checklist }: { flow: OnboardingFlow; checklist: { value: string; label: string }[] }) {
  const { t } = useT();
  const [industry, setIndustry] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [doneSteps, setDoneSteps] = useState<string[]>([]);
  const [plan, setPlan] = useState('');
  const [asOrg, setAsOrg] = useState<string | null>(null);
  const tenants = useQuery({ queryKey: ['admin', 'organizations', 'names'], queryFn: onboardingFlowApi.tenants, staleTime: 60_000 });
  const [result, setResult] = useState<PreviewResult | null>(null);
  const [turns, setTurns] = useState<TestTurn[]>([]);
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState<'plan' | 'chat' | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const call = async (messages?: TestTurn[]) => {
    setError(null);
    setLoading(messages ? 'chat' : 'plan');
    try {
      const res = await onboardingFlowApi.preview({
        flow,
        industry: industry.trim() || undefined,
        plan: plan.trim() || undefined,
        asOrganizationId: asOrg,
        businessName: businessName.trim() || undefined,
        doneSteps,
        messages,
        organizationId: getActiveOrgId(),
      });
      setResult(res);
      if (messages) {
        if (res.reply) setTurns([...messages, { role: 'agent', text: res.reply }]);
        // Server text is English: show our own line in the reader's language.
        else setError(res.replyError?.includes('workspace') ? t('webOnboardingFlow.preview.noAi') : t('webOnboardingFlow.preview.noReply'));
      }
    } catch (err) {
      setError(errText(err, t('webOnboardingFlow.preview.error')));
    } finally {
      setLoading(null);
    }
  };

  const send = () => {
    const text = msg.trim();
    if (!text || loading) return;
    const next = [...turns, { role: 'owner' as const, text }];
    setTurns(next);
    setMsg('');
    void call(next);
  };

  return (
    <Stack gap="md" data-testid="onboarding-flow-preview">
      <Card withBorder radius="lg" padding="md">
        <Text fw={600}>{t('webOnboardingFlow.preview.sample')}</Text>
        <Text size="xs" c="dimmed" mb="sm">
          {t('webOnboardingFlow.preview.sampleHelp')}
        </Text>
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <TextInput label={t('webOnboardingFlow.preview.businessName')} placeholder={t('webOnboardingFlow.preview.businessNamePlaceholder')} value={businessName} onChange={(e) => setBusinessName(e.currentTarget.value)} />
          <TextInput label={t('webOnboardingFlow.preview.industry')} placeholder={t('webOnboardingFlow.preview.industryPlaceholder')} value={industry} onChange={(e) => setIndustry(e.currentTarget.value)} />
          <MultiSelect label={t('webOnboardingFlow.preview.done')} data={checklist} value={doneSteps} onChange={setDoneSteps} searchable />
          <TextInput label={t('webOnboardingFlow.preview.planName')} placeholder={t('webOnboardingFlow.preview.planPlaceholder')} value={plan} onChange={(e) => setPlan(e.currentTarget.value)} />
          <Select
            label={t('webOnboardingFlow.preview.asTenant')}
            description={t('webOnboardingFlow.preview.asTenantHelp')}
            placeholder={t('webOnboardingFlow.preview.sampleOnly')}
            data={(tenants.data?.organizations ?? []).map((o) => ({ value: o.id, label: o.name || o.id }))}
            value={asOrg}
            onChange={setAsOrg}
            searchable
            clearable
            data-testid="onboarding-flow-preview-tenant"
          />
        </SimpleGrid>
        <Group justify="flex-end" mt="sm">
          <Button variant="light" leftSection={<IconPlayerPlay size={16} />} loading={loading === 'plan'} onClick={() => void call()} data-testid="onboarding-flow-preview-run">
            {t('webOnboardingFlow.preview.run')}
          </Button>
        </Group>
      </Card>

      {error && <Alert color="red">{error}</Alert>}

      {result && (
        <Card withBorder radius="lg" padding="md">
          <Text fw={600} mb="xs">
            {t('webOnboardingFlow.preview.plan')}
          </Text>
          {result.as && (
            <Alert color="blue" variant="light" mb="xs">
              {t('webOnboardingFlow.preview.asNow', { flow: result.as.source.kind === 'builtin' ? t('webOnboardingFlow.status.builtin') : result.as.source.kind === 'variant' ? (result.as.source.name ?? '') : t('webOnboardingFlow.variant.default') })}
              {result.as.source.arm ? ` · ${t('webOnboardingFlow.stats.arm', { arm: result.as.source.arm })}` : ''}
            </Alert>
          )}
          <Stack gap={4}>
            {result.plan.map((p, i) => (
              <Group key={p.id} gap="xs" wrap="nowrap">
                <Text size="sm" c="dimmed" w={18} ta="right">
                  {i + 1}
                </Text>
                <Text size="sm" style={{ flex: 1 }}>
                  {p.title}
                </Text>
                <Badge size="sm" variant="light" color={PLAN_COLOR[p.state]}>
                  {t(`webOnboardingFlow.plan.${p.state}` as AppKey)}
                </Badge>
              </Group>
            ))}
          </Stack>
          {(result.ui.welcome.length > 0 || result.ui.tour.length > 0) && (
            <Text size="xs" c="dimmed" mt="xs">
              {t('webOnboardingFlow.preview.uiSummary', { welcome: String(result.ui.welcome.length), tour: String(result.ui.tour.length) })}
            </Text>
          )}
          <Button variant="subtle" size="xs" mt="sm" onClick={() => setShowPrompt((v) => !v)}>
            {showPrompt ? t('webOnboardingFlow.preview.hidePrompt') : t('webOnboardingFlow.preview.showPrompt')}
          </Button>
          <Collapse expanded={showPrompt}>
            <ScrollArea.Autosize mah={360}>
              <Code block data-testid="onboarding-flow-prompt">
                {result.prompt}
              </Code>
            </ScrollArea.Autosize>
          </Collapse>
        </Card>
      )}

      <Card withBorder radius="lg" padding="md">
        <Group justify="space-between" mb="xs">
          <Text fw={600}>{t('webOnboardingFlow.preview.chat')}</Text>
          {turns.length > 0 && (
            <Button variant="subtle" size="xs" onClick={() => setTurns([])}>
              {t('webOnboardingFlow.preview.restart')}
            </Button>
          )}
        </Group>
        <Text size="xs" c="dimmed" mb="sm">
          {t('webOnboardingFlow.preview.chatHelp')}
        </Text>
        <Stack gap="xs" mb="sm" data-testid="onboarding-flow-chat">
          {turns.map((m, i) => (
            <Paper key={i} p="xs" radius="md" withBorder maw="85%" style={{ alignSelf: m.role === 'owner' ? 'flex-end' : 'flex-start' }} bg={m.role === 'owner' ? 'var(--mantine-primary-color-light)' : undefined}>
              <Text size="xs" c="dimmed">
                {m.role === 'owner' ? t('webOnboardingFlow.preview.you') : t('webOnboardingFlow.preview.veda')}
              </Text>
              <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                {m.text}
              </Text>
            </Paper>
          ))}
          {loading === 'chat' && <Loader size="sm" />}
        </Stack>
        <Group gap="xs" wrap="nowrap">
          <TextInput
            style={{ flex: 1 }}
            placeholder={turns.length ? t('webOnboardingFlow.preview.replyPlaceholder') : t('webOnboardingFlow.preview.startPlaceholder')}
            aria-label={t('webOnboardingFlow.preview.message')}
            value={msg}
            maxLength={2000}
            onChange={(e) => setMsg(e.currentTarget.value)}
            onKeyDown={(e) => e.key === 'Enter' && send()}
            data-testid="onboarding-flow-chat-input"
          />
          <Button leftSection={<IconSend size={16} />} onClick={send} disabled={!msg.trim()} loading={loading === 'chat'}>
            {t('webOnboardingFlow.preview.send')}
          </Button>
        </Group>
      </Card>
    </Stack>
  );
}

/* ---------- history ---------- */

function HistoryPanel(props: {
  view: FlowView;
  variantId: string | null;
  busy: string | null;
  fmt: (iso: string | null) => string;
  onRestore: (version: number, publishNow: boolean) => void;
}) {
  const { t } = useT();
  const [open, setOpen] = useState<number | null>(null);
  const v = useQuery({
    queryKey: [...FLOW_QUERY_KEY, 'version', props.variantId ?? 'default', open],
    queryFn: () => onboardingFlowApi.version(open!, props.variantId),
    enabled: open != null,
  });
  if (!props.view.history.length)
    return (
      <Card withBorder radius="lg" padding="lg">
        <Text c="dimmed">{t('webOnboardingFlow.history.empty')}</Text>
      </Card>
    );
  return (
    <Card withBorder radius="lg" padding="md">
      <ScrollArea>
        <Table verticalSpacing="xs" data-testid="onboarding-flow-history">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webOnboardingFlow.history.version')}</Table.Th>
              <Table.Th>{t('webOnboardingFlow.history.when')}</Table.Th>
              <Table.Th>{t('webOnboardingFlow.history.note')}</Table.Th>
              <Table.Th>{t('webOnboardingFlow.history.steps')}</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {props.view.history.map((h) => (
              <Table.Tr key={h.version}>
                <Table.Td>
                  <Group gap={4}>
                    v{h.version}
                    {h.version === props.view.version && (
                      <Badge size="xs" color="green" variant="light">
                        {t('webOnboardingFlow.history.live')}
                      </Badge>
                    )}
                  </Group>
                </Table.Td>
                <Table.Td>{props.fmt(h.publishedAt)}</Table.Td>
                <Table.Td>{h.note || '—'}</Table.Td>
                <Table.Td>{h.steps}</Table.Td>
                <Table.Td>
                  <Group gap={4} justify="flex-end" wrap="nowrap">
                    <Button size="xs" variant="subtle" onClick={() => setOpen(h.version)}>
                      {t('webOnboardingFlow.history.view')}
                    </Button>
                    <Button size="xs" variant="light" loading={props.busy === `restore-${h.version}`} onClick={() => props.onRestore(h.version, false)}>
                      {t('webOnboardingFlow.history.restore')}
                    </Button>
                    <Button
                      size="xs"
                      variant="subtle"
                      disabled={h.version === props.view.version}
                      onClick={async () => {
                        if (await askConfirm(t('webOnboardingFlow.history.restoreLiveConfirm', { v: String(h.version) }))) props.onRestore(h.version, true);
                      }}
                    >
                      {t('webOnboardingFlow.history.restoreLive')}
                    </Button>
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
      <Modal opened={open != null} onClose={() => setOpen(null)} title={t('webOnboardingFlow.history.versionTitle', { v: String(open ?? '') })} size="lg">
        {v.isLoading ? (
          <Loader />
        ) : v.data ? (
          <Stack gap="xs">
            <Text size="sm">{v.data.flow.intro}</Text>
            {v.data.flow.steps.map((s, i) => (
              <Paper key={s.id} withBorder p="xs" radius="md" style={{ opacity: s.enabled ? 1 : 0.6 }}>
                <Text size="sm" fw={500}>
                  {i + 1}. {s.title}
                </Text>
                {s.goal && (
                  <Text size="xs" c="dimmed">
                    {s.goal}
                  </Text>
                )}
              </Paper>
            ))}
          </Stack>
        ) : (
          <Text c="red">{t('webOnboardingFlow.loadError')}</Text>
        )}
      </Modal>
    </Card>
  );
}

/* ---------- publish + variants ---------- */

function PublishModal(props: { opened: boolean; onClose: () => void; loading: boolean; variantName: string | null; onPublish: (note: string) => void }) {
  const { t } = useT();
  const [note, setNote] = useState('');
  return (
    <Modal opened={props.opened} onClose={props.onClose} title={t('webOnboardingFlow.publishTitle')}>
      <Stack gap="sm">
        <Text size="sm">{props.variantName ? t('webOnboardingFlow.publishHelpVariant', { name: props.variantName }) : t('webOnboardingFlow.publishHelp')}</Text>
        <TextInput label={t('webOnboardingFlow.publishNote')} placeholder={t('webOnboardingFlow.publishNotePlaceholder')} maxLength={200} value={note} onChange={(e) => setNote(e.currentTarget.value)} data-autofocus />
        <Group justify="flex-end">
          <Button variant="default" onClick={props.onClose}>
            {t('webOnboardingFlow.cancel')}
          </Button>
          <Button leftSection={<IconRocket size={16} />} loading={props.loading} onClick={() => props.onPublish(note)} data-testid="onboarding-flow-publish-confirm">
            {t('webOnboardingFlow.publishNow')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function VariantModal(props: {
  mode: 'new' | 'edit' | null;
  variant: FlowView['variants'][number] | null;
  onClose: () => void;
  onSaved: (v: FlowView) => void;
  onDeleted: (v: FlowView) => void;
}) {
  const { t } = useT();
  const [name, setName] = useState('');
  const [industries, setIndustries] = useState<string[]>([]);
  const [plans, setPlans] = useState<string[]>([]);
  const [orgs, setOrgs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const tenants = useQuery({ queryKey: ['admin', 'organizations', 'names'], queryFn: onboardingFlowApi.tenants, enabled: props.mode != null, staleTime: 60_000 });
  useEffect(() => {
    if (!props.mode) return;
    setName(props.variant?.name ?? '');
    setIndustries(props.variant?.industries ?? []);
    setPlans(props.variant?.plans ?? []);
    setOrgs(props.variant?.organizationIds ?? []);
  }, [props.mode, props.variant]);
  const orgData = useMemo(() => {
    const rows = (tenants.data?.organizations ?? []).map((o) => ({ value: o.id, label: o.name || o.id }));
    for (const id of orgs) if (!rows.some((r) => r.value === id)) rows.push({ value: id, label: id });
    return rows;
  }, [tenants.data, orgs]);

  const save = async () => {
    setBusy(true);
    try {
      props.onSaved(await onboardingFlowApi.saveVariant({ ...(props.variant ? { id: props.variant.id } : {}), name: name.trim(), industries, plans, organizationIds: orgs }));
      notifications.show({ color: 'green', message: props.variant ? t('webOnboardingFlow.variant.saved') : t('webOnboardingFlow.variant.created') });
    } catch (err) {
      notifications.show({ color: 'red', message: errText(err, t('webOnboardingFlow.saveError')) });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!props.variant || !(await askConfirm(t('webOnboardingFlow.variant.deleteConfirm', { name: props.variant.name }), { danger: true }))) return;
    setBusy(true);
    try {
      props.onDeleted(await onboardingFlowApi.deleteVariant(props.variant.id));
      notifications.show({ color: 'green', message: t('webOnboardingFlow.variant.deleted') });
    } catch (err) {
      notifications.show({ color: 'red', message: errText(err, t('webOnboardingFlow.saveError')) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={props.mode != null} onClose={props.onClose} title={props.mode === 'edit' ? t('webOnboardingFlow.variant.editTitle') : t('webOnboardingFlow.variant.newTitle')}>
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t('webOnboardingFlow.variant.help')}
        </Text>
        <TextInput label={t('webOnboardingFlow.variant.name')} maxLength={60} value={name} onChange={(e) => setName(e.currentTarget.value)} data-autofocus />
        <TagsInput label={t('webOnboardingFlow.variant.industries')} description={t('webOnboardingFlow.variant.industriesHelp')} value={industries} onChange={setIndustries} />
        <PlanInput value={plans} onChange={setPlans} />
        <MultiSelect
          label={t('webOnboardingFlow.variant.tenants')}
          description={t('webOnboardingFlow.variant.tenantsHelp')}
          data={orgData}
          value={orgs}
          onChange={setOrgs}
          searchable
          nothingFoundMessage={tenants.isLoading ? t('webOnboardingFlow.loading') : t('webOnboardingFlow.variant.noTenants')}
        />
        <Group justify="space-between">
          {props.variant ? (
            <Button variant="subtle" color="red" onClick={() => void remove()} disabled={busy}>
              {t('webOnboardingFlow.variant.delete')}
            </Button>
          ) : (
            <span />
          )}
          <Group gap="xs">
            <Button variant="default" onClick={props.onClose}>
              {t('webOnboardingFlow.cancel')}
            </Button>
            <Button loading={busy} disabled={!name.trim()} onClick={() => void save()}>
              {t('webOnboardingFlow.variant.save')}
            </Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}
