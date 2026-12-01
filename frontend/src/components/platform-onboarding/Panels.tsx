'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
/**
 * Flow-level panels of the onboarding builder: Screens (welcome screens, setup checklist, Desktop
 * tour), A/B tests, Analytics (funnel per step) and JSON (export / import).
 */
import { useState } from 'react';
import { ActionIcon, Alert, Badge, Button, Card, Group, Loader, MultiSelect, NumberInput, Paper, Progress, ScrollArea, Select, SimpleGrid, Stack, Switch, Table, TagsInput, Text, TextInput, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowDown, IconArrowUp, IconCopy, IconDownload, IconPlus, IconTrash, IconUpload } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useT, type AppKey } from '@/i18n/app';
import { FLOW_QUERY_KEY, onboardingFlowApi, type FlowExperiment, type FlowScreen, type FlowTourStep, type FlowView, type Funnel, type OnboardingFlow } from './api';
import { ConditionEditor, LocalTextInput, Section } from './parts';

const errText = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const ROLES = ['owner', 'admin', 'manager', 'agent'];

function moveIn<T>(list: T[], i: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [x] = next.splice(i, 1);
  next.splice(to, 0, x);
  return next;
}

/* ---------- Screens ---------- */

export function ScreensPanel({ flow, onChange, checklist }: { flow: OnboardingFlow; onChange: (f: OnboardingFlow) => void; checklist: { value: string; label: string }[] }) {
  const { t } = useT();
  const ui = flow.ui;
  const setUi = (patch: Partial<OnboardingFlow['ui']>) => onChange({ ...flow, ui: { ...ui, ...patch } });
  const roles = ROLES.map((r) => ({ value: r, label: t(`webOnboardingFlow.role.${r}` as AppKey) }));
  const setScreen = (i: number, patch: Partial<FlowScreen>) => setUi({ welcome: ui.welcome.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const setTour = (i: number, patch: Partial<FlowTourStep>) => setUi({ tour: ui.tour.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  return (
    <Stack gap="md" data-testid="onboarding-flow-screens">
      <Text size="sm" c="dimmed">
        {t('webOnboardingFlow.screens.help')}
      </Text>
      <Section
        title={t('webOnboardingFlow.screens.welcome')}
        right={
          <Button size="compact-xs" variant="light" leftSection={<IconPlus size={12} />} disabled={ui.welcome.length >= 6} onClick={() => setUi({ welcome: [...ui.welcome, { id: `screen_${ui.welcome.length + 1}`, title: '', body: '', imageUrl: '', cta: '', roles: [], when: null }] })}>
            {t('webOnboardingFlow.screens.addScreen')}
          </Button>
        }
      >
        {!ui.welcome.length && (
          <Text size="xs" c="dimmed">
            {t('webOnboardingFlow.screens.noWelcome')}
          </Text>
        )}
        {ui.welcome.map((s, i) => (
          <Paper key={i} withBorder radius="md" p="xs">
            <Stack gap={6}>
              <Group justify="space-between">
                <Badge variant="light">{t('webOnboardingFlow.screens.screenN', { n: String(i + 1) })}</Badge>
                <Group gap={2}>
                  <ActionIcon variant="subtle" disabled={i === 0} aria-label={t('webOnboardingFlow.steps.up')} onClick={() => setUi({ welcome: moveIn(ui.welcome, i, i - 1) })}>
                    <IconArrowUp size={14} />
                  </ActionIcon>
                  <ActionIcon variant="subtle" disabled={i === ui.welcome.length - 1} aria-label={t('webOnboardingFlow.steps.down')} onClick={() => setUi({ welcome: moveIn(ui.welcome, i, i + 1) })}>
                    <IconArrowDown size={14} />
                  </ActionIcon>
                  <ActionIcon variant="subtle" color="red" aria-label={t('webOnboardingFlow.screens.remove')} onClick={() => setUi({ welcome: ui.welcome.filter((_, j) => j !== i) })}>
                    <IconTrash size={14} />
                  </ActionIcon>
                </Group>
              </Group>
              <LocalTextInput label={t('webOnboardingFlow.step.title')} value={s.title} maxLength={80} onChange={(v) => setScreen(i, { title: v })} />
              <LocalTextInput label={t('webOnboardingFlow.screens.body')} value={s.body} maxLength={600} long onChange={(v) => setScreen(i, { body: v })} />
              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
                <TextInput label={t('webOnboardingFlow.screens.image')} placeholder="https://…" value={s.imageUrl} onChange={(e) => setScreen(i, { imageUrl: e.currentTarget.value.trim() })} />
                <LocalTextInput label={t('webOnboardingFlow.screens.cta')} value={s.cta} maxLength={40} onChange={(v) => setScreen(i, { cta: v })} />
                <MultiSelect label={t('webOnboardingFlow.screens.roles')} placeholder={t('webOnboardingFlow.screens.everyone')} data={roles} value={s.roles} onChange={(v) => setScreen(i, { roles: v })} />
              </SimpleGrid>
              <ConditionEditor label={t('webOnboardingFlow.screens.when')} value={s.when} onChange={(c) => setScreen(i, { when: c })} />
            </Stack>
          </Paper>
        ))}
      </Section>

      <Section title={t('webOnboardingFlow.screens.checklist')}>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
          <LocalTextInput label={t('webOnboardingFlow.screens.checklistTitle')} value={ui.checklist.title} maxLength={80} onChange={(v) => setUi({ checklist: { ...ui.checklist, title: v } })} />
          <LocalTextInput label={t('webOnboardingFlow.screens.checklistSubtitle')} value={ui.checklist.subtitle} maxLength={600} onChange={(v) => setUi({ checklist: { ...ui.checklist, subtitle: v } })} />
        </SimpleGrid>
        <MultiSelect label={t('webOnboardingFlow.screens.order')} description={t('webOnboardingFlow.screens.orderHelp')} data={checklist} value={ui.checklist.order} onChange={(v) => setUi({ checklist: { ...ui.checklist, order: v } })} searchable />
        <MultiSelect label={t('webOnboardingFlow.screens.hidden')} data={checklist} value={ui.checklist.hidden} onChange={(v) => setUi({ checklist: { ...ui.checklist, hidden: v } })} searchable />
      </Section>

      <Section
        title={t('webOnboardingFlow.screens.tour')}
        right={
          <Button size="compact-xs" variant="light" leftSection={<IconPlus size={12} />} disabled={ui.tour.length >= 15} onClick={() => setUi({ tour: [...ui.tour, { id: `tour_${ui.tour.length + 1}`, target: '', title: '', body: '', roles: [], when: null }] })}>
            {t('webOnboardingFlow.screens.addTour')}
          </Button>
        }
      >
        <Text size="xs" c="dimmed">
          {t('webOnboardingFlow.screens.tourHelp')}
        </Text>
        {ui.tour.map((s, i) => (
          <Paper key={i} withBorder radius="md" p="xs">
            <Stack gap={6}>
              <Group gap={6} align="flex-end" wrap="nowrap">
                <TextInput style={{ flex: 1 }} label={t('webOnboardingFlow.screens.target')} placeholder=".vq-dock" value={s.target} onChange={(e) => setTour(i, { target: e.currentTarget.value })} />
                <MultiSelect w={220} label={t('webOnboardingFlow.screens.roles')} placeholder={t('webOnboardingFlow.screens.everyone')} data={roles} value={s.roles} onChange={(v) => setTour(i, { roles: v })} />
                <ActionIcon variant="subtle" disabled={i === 0} aria-label={t('webOnboardingFlow.steps.up')} onClick={() => setUi({ tour: moveIn(ui.tour, i, i - 1) })}>
                  <IconArrowUp size={14} />
                </ActionIcon>
                <ActionIcon variant="subtle" disabled={i === ui.tour.length - 1} aria-label={t('webOnboardingFlow.steps.down')} onClick={() => setUi({ tour: moveIn(ui.tour, i, i + 1) })}>
                  <IconArrowDown size={14} />
                </ActionIcon>
                <ActionIcon variant="subtle" color="red" aria-label={t('webOnboardingFlow.screens.remove')} onClick={() => setUi({ tour: ui.tour.filter((_, j) => j !== i) })}>
                  <IconTrash size={14} />
                </ActionIcon>
              </Group>
              <LocalTextInput label={t('webOnboardingFlow.step.title')} value={s.title} maxLength={80} onChange={(v) => setTour(i, { title: v })} />
              <LocalTextInput label={t('webOnboardingFlow.screens.body')} value={s.body} maxLength={600} long onChange={(v) => setTour(i, { body: v })} />
              <ConditionEditor label={t('webOnboardingFlow.screens.when')} value={s.when} onChange={(c) => setTour(i, { when: c })} />
            </Stack>
          </Paper>
        ))}
      </Section>
    </Stack>
  );
}

/* ---------- A/B tests ---------- */

export function ExperimentsPanel({ view }: { view: FlowView }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [edit, setEdit] = useState<Partial<FlowExperiment> | null>(null);
  const [busy, setBusy] = useState(false);
  const variants = [{ value: '', label: t('webOnboardingFlow.variant.default') }, ...view.variants.map((v) => ({ value: v.id, label: v.live ? v.name : `${v.name} (${t('webOnboardingFlow.variant.notLive')})` }))];
  const armTargets = [{ value: '', label: t('webOnboardingFlow.ab.slotFlow') }, ...view.variants.filter((v) => v.live).map((v) => ({ value: v.id, label: v.name }))];
  const nameOf = (id: string | null) => (id ? view.variants.find((v) => v.id === id)?.name ?? id : t('webOnboardingFlow.variant.default'));
  const save = async () => {
    if (!edit) return;
    setBusy(true);
    try {
      await onboardingFlowApi.saveExperiment(edit);
      void qc.invalidateQueries({ queryKey: FLOW_QUERY_KEY });
      notifications.show({ color: 'green', message: t('webOnboardingFlow.ab.saved') });
      setEdit(null);
    } catch (err) {
      notifications.show({ color: 'red', message: errText(err, t('webOnboardingFlow.saveError')) });
    } finally {
      setBusy(false);
    }
  };
  const remove = async (x: FlowExperiment) => {
    if (!(await askConfirm(t('webOnboardingFlow.ab.deleteConfirm', { name: x.name }), { danger: true }))) return;
    try {
      await onboardingFlowApi.deleteExperiment(x.id);
      void qc.invalidateQueries({ queryKey: FLOW_QUERY_KEY });
    } catch (err) {
      notifications.show({ color: 'red', message: errText(err, t('webOnboardingFlow.saveError')) });
    }
  };
  const arms = edit?.arms ?? [];
  return (
    <Stack gap="md" data-testid="onboarding-flow-ab">
      <Group justify="space-between">
        <Text size="sm" c="dimmed" maw={700}>
          {t('webOnboardingFlow.ab.help')}
        </Text>
        <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setEdit({ name: '', slot: null, active: true, arms: [{ key: 'A', variantId: null, weight: 50 }, { key: 'B', variantId: null, weight: 50 }] })}>
          {t('webOnboardingFlow.ab.new')}
        </Button>
      </Group>
      {!view.experiments.length && !edit && (
        <Card withBorder radius="lg" padding="lg">
          <Text c="dimmed">{t('webOnboardingFlow.ab.empty')}</Text>
        </Card>
      )}
      {view.experiments.map((x) => (
        <Card key={x.id} withBorder radius="lg" padding="sm">
          <Group justify="space-between">
            <Stack gap={2}>
              <Group gap="xs">
                <Text fw={600}>{x.name}</Text>
                <Badge color={x.active ? 'green' : 'gray'} variant="light">
                  {x.active ? t('webOnboardingFlow.ab.running') : t('webOnboardingFlow.ab.paused')}
                </Badge>
              </Group>
              <Text size="xs" c="dimmed">
                {t('webOnboardingFlow.ab.on', { flow: nameOf(x.slot) })} · {x.arms.map((a) => `${a.key}: ${a.variantId ? nameOf(a.variantId) : t('webOnboardingFlow.ab.slotFlow')} (${a.weight})`).join(' · ')}
              </Text>
            </Stack>
            <Group gap="xs">
              <Button size="xs" variant="subtle" onClick={() => setEdit(x)}>
                {t('webOnboardingFlow.variant.edit')}
              </Button>
              <Button size="xs" variant="subtle" color="red" onClick={() => void remove(x)}>
                {t('webOnboardingFlow.ab.delete')}
              </Button>
            </Group>
          </Group>
        </Card>
      ))}
      {edit && (
        <Card withBorder radius="lg" padding="md">
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <TextInput label={t('webOnboardingFlow.variant.name')} value={edit.name ?? ''} maxLength={60} onChange={(e) => setEdit({ ...edit, name: e.currentTarget.value })} />
              <Select label={t('webOnboardingFlow.ab.slot')} data={variants} value={edit.slot ?? ''} allowDeselect={false} onChange={(v) => setEdit({ ...edit, slot: v || null })} />
              <Switch mt="xl" label={t('webOnboardingFlow.ab.active')} checked={edit.active !== false} onChange={(e) => setEdit({ ...edit, active: e.currentTarget.checked })} />
            </SimpleGrid>
            {arms.map((a, i) => (
              <Group key={i} gap="xs" align="flex-end">
                <TextInput w={80} label={t('webOnboardingFlow.ab.arm')} value={a.key} maxLength={20} onChange={(e) => setEdit({ ...edit, arms: arms.map((x, j) => (j === i ? { ...x, key: e.currentTarget.value } : x)) })} />
                <Select w={260} label={t('webOnboardingFlow.ab.armFlow')} data={armTargets} value={a.variantId ?? ''} allowDeselect={false} onChange={(v) => setEdit({ ...edit, arms: arms.map((x, j) => (j === i ? { ...x, variantId: v || null } : x)) })} />
                <NumberInput w={110} label={t('webOnboardingFlow.ab.weight')} min={0} max={100} value={a.weight} onChange={(v) => setEdit({ ...edit, arms: arms.map((x, j) => (j === i ? { ...x, weight: Number(v) || 0 } : x)) })} />
                <ActionIcon variant="subtle" color="red" disabled={arms.length <= 2} aria-label={t('webOnboardingFlow.ab.removeArm')} onClick={() => setEdit({ ...edit, arms: arms.filter((_, j) => j !== i) })}>
                  <IconTrash size={14} />
                </ActionIcon>
              </Group>
            ))}
            <Group justify="space-between">
              <Button size="xs" variant="light" leftSection={<IconPlus size={12} />} disabled={arms.length >= 4} onClick={() => setEdit({ ...edit, arms: [...arms, { key: String.fromCharCode(65 + arms.length), variantId: null, weight: 50 }] })}>
                {t('webOnboardingFlow.ab.addArm')}
              </Button>
              <Group gap="xs">
                <Button variant="default" onClick={() => setEdit(null)}>
                  {t('webOnboardingFlow.cancel')}
                </Button>
                <Button loading={busy} disabled={!edit.name?.trim()} onClick={() => void save()}>
                  {t('webOnboardingFlow.variant.save')}
                </Button>
              </Group>
            </Group>
          </Stack>
        </Card>
      )}
    </Stack>
  );
}

/* ---------- Analytics ---------- */

function FunnelTable({ f }: { f: Funnel }) {
  const { t } = useT();
  const max = Math.max(1, ...f.steps.map((s) => s.reached));
  return (
    <Stack gap="xs">
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
        {[
          [t('webOnboardingFlow.stats.started'), String(f.started)],
          [t('webOnboardingFlow.stats.completed'), String(f.completed)],
          [t('webOnboardingFlow.stats.rate'), `${f.completionRate}%`],
          [t('webOnboardingFlow.stats.median'), f.medianHoursToComplete == null ? '—' : t('webOnboardingFlow.stats.hours', { n: String(f.medianHoursToComplete) })],
        ].map(([k, v]) => (
          <Paper key={k} withBorder radius="md" p="xs">
            <Text size="xs" c="dimmed">
              {k}
            </Text>
            <Text fw={700} size="lg">
              {v}
            </Text>
          </Paper>
        ))}
      </SimpleGrid>
      <ScrollArea>
        <Table verticalSpacing={6}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webOnboardingFlow.history.steps')}</Table.Th>
              <Table.Th>{t('webOnboardingFlow.stats.reached')}</Table.Th>
              <Table.Th>{t('webOnboardingFlow.stats.done')}</Table.Th>
              <Table.Th>{t('webOnboardingFlow.stats.skipped')}</Table.Th>
              <Table.Th>{t('webOnboardingFlow.stats.dropped')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {f.steps.map((s) => (
              <Table.Tr key={s.id}>
                <Table.Td>
                  <Text size="sm">{s.title}</Text>
                  <Progress value={(s.reached / max) * 100} size="xs" mt={4} />
                </Table.Td>
                <Table.Td>{s.reached}</Table.Td>
                <Table.Td>{s.done}</Table.Td>
                <Table.Td>{s.skipped}</Table.Td>
                <Table.Td>
                  <Badge variant="light" color={s.dropRate >= 30 ? 'red' : s.dropRate >= 10 ? 'yellow' : 'gray'}>
                    {s.dropped} ({s.dropRate}%)
                  </Badge>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
    </Stack>
  );
}

export function AnalyticsPanel({ view, variantId }: { view: FlowView; variantId: string | null }) {
  const { t } = useT();
  const [version, setVersion] = useState<string>('');
  const q = useQuery({
    queryKey: [...FLOW_QUERY_KEY, 'analytics', variantId ?? 'default', version],
    queryFn: () => onboardingFlowApi.analytics(variantId, version ? Number(version) : null),
  });
  return (
    <Stack gap="md" data-testid="onboarding-flow-analytics">
      <Group justify="space-between" align="flex-end">
        <Text size="sm" c="dimmed" maw={700}>
          {t('webOnboardingFlow.stats.help')}
        </Text>
        <Select
          w={200}
          label={t('webOnboardingFlow.history.version')}
          data={[{ value: '', label: t('webOnboardingFlow.stats.allVersions') }, ...view.history.map((h) => ({ value: String(h.version), label: `v${h.version}` }))]}
          value={version}
          allowDeselect={false}
          onChange={(v) => setVersion(v ?? '')}
        />
      </Group>
      {q.isLoading ? (
        <Loader />
      ) : q.isError || !q.data ? (
        <Alert color="red">{errText(q.error, t('webOnboardingFlow.loadError'))}</Alert>
      ) : !q.data.workspaces ? (
        <Card withBorder radius="lg" padding="lg">
          <Text c="dimmed">{t('webOnboardingFlow.stats.empty')}</Text>
        </Card>
      ) : (
        <>
          <Card withBorder radius="lg" padding="md">
            <FunnelTable f={q.data.overall} />
          </Card>
          {q.data.byArm.map((a) => (
            <Card key={a.arm} withBorder radius="lg" padding="md">
              <Text fw={600} mb="xs">
                {t('webOnboardingFlow.stats.arm', { arm: a.arm })}
              </Text>
              <FunnelTable f={a} />
            </Card>
          ))}
        </>
      )}
    </Stack>
  );
}

/* ---------- JSON ---------- */

export function JsonPanel({ variantId, onImported }: { variantId: string | null; onImported: (v: FlowView) => void }) {
  const { t } = useT();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const load = async (all: boolean) => {
    setBusy(all ? 'all' : 'one');
    try {
      setText(JSON.stringify(await onboardingFlowApi.exportJson(variantId, all), null, 2));
    } catch (err) {
      notifications.show({ color: 'red', message: errText(err, t('webOnboardingFlow.loadError')) });
    } finally {
      setBusy(null);
    }
  };
  const doImport = async (publish: boolean) => {
    if (publish && !(await askConfirm(t('webOnboardingFlow.json.publishConfirm')))) return;
    setBusy(publish ? 'publish' : 'import');
    try {
      onImported(await onboardingFlowApi.importJson(text, variantId, publish));
      notifications.show({ color: 'green', message: publish ? t('webOnboardingFlow.published') : t('webOnboardingFlow.json.imported') });
    } catch (err) {
      notifications.show({ color: 'red', message: errText(err, t('webOnboardingFlow.saveError')) });
    } finally {
      setBusy(null);
    }
  };
  return (
    <Stack gap="sm" data-testid="onboarding-flow-json">
      <Text size="sm" c="dimmed">
        {t('webOnboardingFlow.json.help')}
      </Text>
      <Group gap="xs">
        <Button size="xs" variant="light" leftSection={<IconDownload size={14} />} loading={busy === 'one'} onClick={() => void load(false)}>
          {t('webOnboardingFlow.json.export')}
        </Button>
        <Button size="xs" variant="subtle" loading={busy === 'all'} onClick={() => void load(true)}>
          {t('webOnboardingFlow.json.exportAll')}
        </Button>
        <Button
          size="xs"
          variant="subtle"
          leftSection={<IconCopy size={14} />}
          disabled={!text}
          onClick={() => void navigator.clipboard?.writeText(text).then(() => notifications.show({ color: 'green', message: t('webOnboardingFlow.json.copied') }))}
        >
          {t('webOnboardingFlow.json.copy')}
        </Button>
      </Group>
      <Textarea autosize minRows={12} maxRows={30} value={text} onChange={(e) => setText(e.currentTarget.value)} placeholder={t('webOnboardingFlow.json.placeholder')} styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 12 } }} />
      <Group justify="flex-end" gap="xs">
        <Button variant="light" leftSection={<IconUpload size={14} />} disabled={!text.trim()} loading={busy === 'import'} onClick={() => void doImport(false)}>
          {t('webOnboardingFlow.json.import')}
        </Button>
        <Button disabled={!text.trim()} loading={busy === 'publish'} onClick={() => void doImport(true)}>
          {t('webOnboardingFlow.json.importPublish')}
        </Button>
      </Group>
    </Stack>
  );
}

/** Industry / plan / tenant inputs shared by the preview. */
export function PlanInput({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const { t } = useT();
  return <TagsInput label={t('webOnboardingFlow.variant.plans')} description={t('webOnboardingFlow.variant.plansHelp')} value={value} onChange={onChange} />;
}
