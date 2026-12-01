'use client';

/**
 * The data-driven parts of one onboarding step: typed questions (validation, what each answer
 * writes, when to ask), actions (any MCP tool with templated arguments, when they run) and the
 * completion rule (answers, checklist steps, a read-only check tool).
 */
import { ActionIcon, Badge, Button, Group, MultiSelect, NumberInput, Paper, SegmentedControl, Select, SimpleGrid, Stack, Switch, TagsInput, Text, TextInput, Tooltip } from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconPlus, IconTrash } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { CHECK_OPS, QUESTION_TYPES, emptyQuestion, type FlowAction, type FlowQuestion, type FlowStep } from './api';
import { ConditionEditor, JsonField, Section } from './parts';

export type ToolOptions = { all: string[]; readOnly: string[]; unsafe: Set<string>; auto: Set<string> };

const CHOICE = new Set(['choice', 'multi_choice']);
const NUMERIC = new Set(['number', 'multi_choice']);

export function QuestionsEditor({ step, onChange, tools }: { step: FlowStep; onChange: (patch: Partial<FlowStep>) => void; tools: ToolOptions }) {
  const { t } = useT();
  const set = (i: number, patch: Partial<FlowQuestion>) => onChange({ questions: step.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) });
  const move = (i: number, to: number) => {
    if (to < 0 || to >= step.questions.length) return;
    const qs = [...step.questions];
    const [x] = qs.splice(i, 1);
    qs.splice(to, 0, x);
    onChange({ questions: qs });
  };
  const add = () => {
    let n = step.questions.length + 1;
    while (step.questions.some((q) => q.id === `q${n}`)) n++;
    onChange({ questions: [...step.questions, emptyQuestion(n)] });
  };
  const types = QUESTION_TYPES.map((x) => ({ value: x, label: t(`webOnboardingFlow.qtype.${x}` as AppKey) }));
  const writeTools = tools.all.filter((n) => !tools.unsafe.has(n));

  return (
    <Section
      title={t('webOnboardingFlow.step.questions')}
      right={
        <Button size="compact-xs" variant="light" leftSection={<IconPlus size={12} />} disabled={step.questions.length >= 8} onClick={add}>
          {t('webOnboardingFlow.step.addQuestion')}
        </Button>
      }
    >
      {!step.questions.length && (
        <Text size="xs" c="dimmed">
          {t('webOnboardingFlow.step.noQuestions')}
        </Text>
      )}
      {step.questions.map((q, i) => (
        <Paper key={i} withBorder radius="md" p="xs" data-testid={`onboarding-flow-question-${q.id}`}>
          <Stack gap={6}>
            <Group gap={6} wrap="wrap" align="flex-end">
              <TextInput
                style={{ flex: '1 1 220px' }}
                label={t('webOnboardingFlow.step.question')}
                placeholder={t('webOnboardingFlow.step.questionPlaceholder')}
                maxLength={300}
                value={q.text}
                onChange={(e) => set(i, { text: e.currentTarget.value })}
              />
              <TextInput w={110} label={t('webOnboardingFlow.q.id')} value={q.id} onChange={(e) => set(i, { id: e.currentTarget.value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40) })} />
              <Select w={150} label={t('webOnboardingFlow.q.type')} data={types} value={q.type} allowDeselect={false} onChange={(v) => v && set(i, { type: v as FlowQuestion['type'] })} />
              <ActionIcon variant="subtle" disabled={i === 0} aria-label={t('webOnboardingFlow.steps.up')} onClick={() => move(i, i - 1)}>
                <IconArrowUp size={14} />
              </ActionIcon>
              <ActionIcon variant="subtle" disabled={i === step.questions.length - 1} aria-label={t('webOnboardingFlow.steps.down')} onClick={() => move(i, i + 1)}>
                <IconArrowDown size={14} />
              </ActionIcon>
              <ActionIcon variant="subtle" color="red" aria-label={t('webOnboardingFlow.step.removeQuestion')} onClick={() => onChange({ questions: step.questions.filter((_, j) => j !== i) })}>
                <IconTrash size={14} />
              </ActionIcon>
            </Group>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
              <TextInput label={t('webOnboardingFlow.q.help')} maxLength={300} value={q.help} onChange={(e) => set(i, { help: e.currentTarget.value })} />
              <TagsInput
                label={CHOICE.has(q.type) ? t('webOnboardingFlow.q.choices') : t('webOnboardingFlow.step.options')}
                placeholder={t('webOnboardingFlow.step.optionsPlaceholder')}
                value={q.options}
                maxTags={12}
                onChange={(v) => set(i, { options: v })}
              />
            </SimpleGrid>
            <Group gap="md" align="flex-end">
              <Switch label={t('webOnboardingFlow.step.required')} checked={q.required} onChange={(e) => set(i, { required: e.currentTarget.checked })} />
              {NUMERIC.has(q.type) || q.type === 'text' || q.type === 'long_text' ? (
                <>
                  <NumberInput size="xs" w={110} label={t(q.type === 'number' ? 'webOnboardingFlow.q.min' : 'webOnboardingFlow.q.minLen')} value={q.validation.min ?? ''} onChange={(v) => set(i, { validation: { ...q.validation, min: v === '' ? null : Number(v) } })} />
                  <NumberInput size="xs" w={110} label={t(q.type === 'number' ? 'webOnboardingFlow.q.max' : q.type === 'multi_choice' ? 'webOnboardingFlow.q.maxPicks' : 'webOnboardingFlow.q.maxLen')} value={(q.type === 'text' || q.type === 'long_text' ? q.validation.maxLength : q.validation.max) ?? ''} onChange={(v) => set(i, { validation: q.type === 'text' || q.type === 'long_text' ? { ...q.validation, maxLength: v === '' ? null : Number(v) } : { ...q.validation, max: v === '' ? null : Number(v) } })} />
                </>
              ) : null}
              {(q.type === 'text' || q.type === 'long_text') && (
                <TextInput size="xs" w={180} label={t('webOnboardingFlow.q.pattern')} placeholder="^[A-Z]{2}$" value={q.validation.pattern ?? ''} onChange={(e) => set(i, { validation: { ...q.validation, pattern: e.currentTarget.value || null } })} />
              )}
            </Group>
            <Group gap="xs" align="flex-end" wrap="nowrap">
              <Select
                w={260}
                size="xs"
                label={t('webOnboardingFlow.q.writes')}
                placeholder={t('webOnboardingFlow.q.writesNone')}
                data={writeTools}
                searchable
                clearable
                value={q.writes?.tool ?? null}
                onChange={(v) => set(i, { writes: v ? { tool: v, args: q.writes?.args ?? {} } : null })}
                limit={50}
              />
              {q.writes && (
                <div style={{ flex: 1 }}>
                  <JsonField label={t('webOnboardingFlow.q.writesArgs')} description={t('webOnboardingFlow.templatesHelp')} value={q.writes.args} onChange={(a) => set(i, { writes: { tool: q.writes!.tool, args: a } })} />
                </div>
              )}
            </Group>
            <ConditionEditor label={t('webOnboardingFlow.q.when')} value={q.when} onChange={(c) => set(i, { when: c })} />
          </Stack>
        </Paper>
      ))}
    </Section>
  );
}

export function ActionsEditor({ step, onChange, tools }: { step: FlowStep; onChange: (patch: Partial<FlowStep>) => void; tools: ToolOptions }) {
  const { t } = useT();
  const set = (i: number, patch: Partial<FlowAction>) => onChange({ actions: step.actions.map((a, j) => (j === i ? { ...a, ...patch } : a)) });
  const triggers = [
    { value: 'step_complete', label: t('webOnboardingFlow.action.onComplete') },
    { value: 'manual', label: t('webOnboardingFlow.action.onManual') },
    ...step.questions.map((q) => ({ value: `answer:${q.id}`, label: t('webOnboardingFlow.action.onAnswer', { q: q.text || q.id }) })),
  ];
  const add = () => {
    let n = step.actions.length + 1;
    while (step.actions.some((a) => a.id === `a${n}`)) n++;
    onChange({ actions: [...step.actions, { id: `a${n}`, label: '', tool: '', args: {}, when: null, on: 'step_complete' }] });
  };
  return (
    <Section
      title={t('webOnboardingFlow.action.title')}
      right={
        <Button size="compact-xs" variant="light" leftSection={<IconPlus size={12} />} disabled={step.actions.length >= 8} onClick={add}>
          {t('webOnboardingFlow.action.add')}
        </Button>
      }
    >
      <Text size="xs" c="dimmed">
        {t('webOnboardingFlow.action.help')}
      </Text>
      {step.actions.map((a, i) => {
        const unsafe = a.on !== 'manual' && a.tool && tools.unsafe.has(a.tool);
        return (
          <Paper key={i} withBorder radius="md" p="xs">
            <Stack gap={6}>
              <Group gap={6} align="flex-end" wrap="wrap">
                <TextInput style={{ flex: '1 1 200px' }} size="xs" label={t('webOnboardingFlow.action.label')} maxLength={80} value={a.label} onChange={(e) => set(i, { label: e.currentTarget.value })} />
                <Select style={{ flex: '1 1 200px' }} size="xs" label={t('webOnboardingFlow.action.tool')} data={tools.all} searchable value={a.tool || null} onChange={(v) => set(i, { tool: v ?? '' })} limit={50} error={unsafe ? t('webOnboardingFlow.action.unsafe') : undefined} />
                <Select style={{ flex: '1 1 160px' }} size="xs" label={t('webOnboardingFlow.action.on')} data={triggers} value={a.on} allowDeselect={false} onChange={(v) => v && set(i, { on: v })} />
                <ActionIcon variant="subtle" color="red" aria-label={t('webOnboardingFlow.action.remove')} onClick={() => onChange({ actions: step.actions.filter((_, j) => j !== i) })}>
                  <IconTrash size={14} />
                </ActionIcon>
              </Group>
              <JsonField label={t('webOnboardingFlow.action.args')} description={t('webOnboardingFlow.templatesHelp')} value={a.args} onChange={(v) => set(i, { args: v })} />
              <ConditionEditor label={t('webOnboardingFlow.action.when')} value={a.when} onChange={(c) => set(i, { when: c })} />
            </Stack>
          </Paper>
        );
      })}
    </Section>
  );
}

export function CompletionEditor({ step, onChange, tools, checklist }: { step: FlowStep; onChange: (patch: Partial<FlowStep>) => void; tools: ToolOptions; checklist: { value: string; label: string }[] }) {
  const { t } = useT();
  const c = step.completion;
  const set = (patch: Partial<FlowStep['completion']>) => onChange({ completion: { ...c, ...patch } });
  const ck = c.check;
  return (
    <Section title={t('webOnboardingFlow.done.title')}>
      <Text size="xs" c="dimmed">
        {t('webOnboardingFlow.done.help')}
      </Text>
      <MultiSelect label={t('webOnboardingFlow.step.statusSteps')} description={t('webOnboardingFlow.step.statusStepsHelp')} data={checklist} value={step.statusSteps} onChange={(v) => onChange({ statusSteps: v })} searchable />
      <MultiSelect
        label={t('webOnboardingFlow.done.answers')}
        data={step.questions.map((q) => ({ value: q.id, label: q.text || q.id }))}
        value={c.answers.filter((a) => step.questions.some((q) => q.id === a))}
        onChange={(v) => set({ answers: v })}
      />
      <Group gap={6} align="flex-end" wrap="wrap">
        <Select
          w={240}
          size="xs"
          label={t('webOnboardingFlow.done.checkTool')}
          placeholder={t('webOnboardingFlow.done.checkNone')}
          data={tools.readOnly}
          searchable
          clearable
          limit={50}
          value={ck?.tool ?? null}
          onChange={(v) => set({ check: v ? { tool: v, args: ck?.args ?? {}, path: ck?.path ?? '', op: ck?.op ?? 'nonEmpty', value: ck?.value } : null })}
        />
        {ck && (
          <>
            <TextInput size="xs" w={160} label={t('webOnboardingFlow.done.path')} placeholder="items.length" value={ck.path} onChange={(e) => set({ check: { ...ck, path: e.currentTarget.value } })} />
            <Select size="xs" w={130} label={t('webOnboardingFlow.cond.op')} data={CHECK_OPS.map((o) => ({ value: o, label: t(`webOnboardingFlow.op.${o}` as AppKey) }))} value={ck.op} allowDeselect={false} onChange={(v) => v && set({ check: { ...ck, op: v as typeof ck.op } })} />
            {!['nonEmpty', 'exists', 'missing'].includes(ck.op) && (
              <TextInput size="xs" w={120} label={t('webOnboardingFlow.cond.value')} defaultValue={ck.value == null ? '' : String(ck.value)} onBlur={(e) => set({ check: { ...ck, value: Number.isFinite(Number(e.currentTarget.value)) && e.currentTarget.value.trim() ? Number(e.currentTarget.value) : e.currentTarget.value } })} />
            )}
          </>
        )}
      </Group>
      {ck && <JsonField label={t('webOnboardingFlow.done.checkArgs')} value={ck.args} onChange={(a) => set({ check: { ...ck, args: a } })} />}
      <Group gap="md">
        <SegmentedControl
          size="xs"
          value={c.mode}
          onChange={(m) => set({ mode: m as 'all' | 'any' })}
          data={[
            { value: 'all', label: t('webOnboardingFlow.done.all') },
            { value: 'any', label: t('webOnboardingFlow.done.any') },
          ]}
        />
        <Tooltip label={t('webOnboardingFlow.done.manualHelp')}>
          <Badge variant="light" color="gray">
            {t('webOnboardingFlow.done.manual')}
          </Badge>
        </Tooltip>
      </Group>
    </Section>
  );
}
