'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Center,
  Checkbox,
  Collapse,
  Group,
  Loader,
  MultiSelect,
  NumberInput,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconArrowRight, IconCalendar, IconChevronDown, IconChevronRight, IconSearch } from '@tabler/icons-react';
import { useTe } from '@/i18n/task-engine';
import { TaskEngineAdmin, type OpenWorkItem, type PlanDayCount } from '@/services/task-engine.service';
import { memberOptions, useTeamMembers } from '../settings/useTaskEngineRefs';
import { SpreadPreviewModal, localToday, refreshPlanning } from './shared';

export const OPEN_KEY = ['task-engine-planning-open'] as const;
const PAGE = 50;
const DAY_MS = 86_400_000;

/**
 * Open work at any step of any chain that nobody started, grouped chain → step.
 * Each item shows its path (steps done with dates → this step → what comes next).
 * Filter by chain, step, person, the item's own answers and age; sort; select a
 * whole group; the plan bar stays on top while you pick.
 */
export function PlanOpen({ focus }: { focus?: { chain: string; step: string } | null } = {}) {
  const { t, locale } = useTe();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: OPEN_KEY, queryFn: () => TaskEngineAdmin.planningOpen() });
  const { data: members } = useTeamMembers();
  const items = useMemo(() => data?.items ?? [], [data]);

  const [q, setQ] = useState('');
  const [chain, setChain] = useState<string | null>(null);
  const [steps, setSteps] = useState<string[]>([]);
  const [person, setPerson] = useState<string | null>(null);
  const [olderThan, setOlderThan] = useState<number | ''>('');
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [sort, setSort] = useState<'oldest' | 'newest' | 'number'>('oldest');
  const [selected, setSelected] = useState<string[]>([]);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [shownPer, setShownPer] = useState<Record<string, number>>({});
  const [date, setDate] = useState<string | null>(localToday());
  const [who, setWho] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [spread, setSpread] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<PlanDayCount[] | null>(null);

  useEffect(() => {
    setSelected((s) => s.filter((id) => items.some((it) => it.taskId === id)));
  }, [items]);
  // A step picked in the All items overview filters the list to it.
  useEffect(() => {
    if (focus === undefined) return;
    setChain(focus?.chain ?? null);
    setSteps(focus ? [focus.step] : []);
  }, [focus]);

  const chains = useMemo(
    () => [...new Map(items.map((it) => [it.templateId, it.chainName])).entries()].map(([value, label]) => ({ value, label })),
    [items],
  );
  const stepOptions = useMemo(() => {
    const by = new Map<string, { label: string; n: number }>();
    for (const it of items) {
      if (chain && it.templateId !== chain) continue;
      const s = by.get(it.stepId) ?? { label: it.stepName, n: 0 };
      s.n += 1;
      by.set(it.stepId, s);
    }
    return [...by.entries()].map(([value, s]) => ({ value, label: `${s.label} (${s.n})${chain ? '' : ` — ${items.find((it) => it.stepId === value)?.chainName ?? ''}`}` }));
  }, [items, chain]);
  // Filters from the items' own answers (quality, mark…): short lists only.
  const answerFields = useMemo(() => {
    const by = new Map<string, { label: string; values: Map<string, number> }>();
    for (const it of items)
      for (const i of it.info) {
        const f = by.get(i.key) ?? { label: i.label, values: new Map<string, number>() };
        f.values.set(i.value, (f.values.get(i.value) ?? 0) + 1);
        by.set(i.key, f);
      }
    return [...by.entries()]
      .filter(([, f]) => f.values.size >= 2 && f.values.size <= 60)
      .slice(0, 3)
      .map(([key, f]) => ({
        key,
        label: f.label,
        data: [...f.values.entries()].sort((a, b) => b[1] - a[1]).map(([v, n]) => ({ value: v, label: `${v} · ${n}` })),
      }));
  }, [items]);

  const [now] = useState(() => Date.now());
  const ageDays = (it: OpenWorkItem) => Math.floor((now - new Date(it.openedAt).getTime()) / DAY_MS);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const kept = items.filter(
      (it) =>
        (!chain || it.templateId === chain) &&
        (!steps.length || steps.includes(it.stepId)) &&
        (!person || it.people.some((p) => p.id === person)) &&
        (olderThan === '' || ageDays(it) >= olderThan) &&
        Object.entries(answers).every(([k, vals]) => !vals.length || vals.includes(it.info.find((i) => i.key === k)?.value ?? '')) &&
        (!needle ||
          [it.number ?? '', it.title, ...it.people.map((p) => p.name), ...it.info.map((i) => i.value)].some((v) =>
            v.toLowerCase().includes(needle),
          )),
    );
    return [...kept].sort((a, b) =>
      sort === 'number'
        ? String(a.number ?? '').localeCompare(String(b.number ?? ''), undefined, { numeric: true })
        : sort === 'newest'
          ? b.openedAt.localeCompare(a.openedAt)
          : a.openedAt.localeCompare(b.openedAt),
    );
  }, [items, q, chain, steps, person, olderThan, answers, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => {
    const by = new Map<string, { label: string; rows: OpenWorkItem[] }>();
    for (const it of shown) {
      const g = by.get(it.stepId) ?? { label: `${it.stepName} — ${it.chainName}`, rows: [] };
      g.rows.push(it);
      by.set(it.stepId, g);
    }
    return [...by.entries()];
  }, [shown]);

  if (isLoading) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }

  const toggle = (id: string, on: boolean) =>
    setSelected((s) => (on ? (s.includes(id) ? s : [...s, id]) : s.filter((x) => x !== id)));
  const selectRows = (rows: OpenWorkItem[], on: boolean) =>
    setSelected((s) =>
      on ? [...s, ...rows.map((r) => r.taskId).filter((id) => !s.includes(id))] : s.filter((id) => !rows.some((r) => r.taskId === id)),
    );
  const anyLimit = selected.some((id) => items.find((it) => it.taskId === id)?.dailyLimit != null);
  const dateLabel = (iso: string | null) =>
    iso ? new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '';

  const send = async (confirmed: boolean) => {
    if (!date || !selected.length) return;
    setSaving(true);
    try {
      const res = await TaskEngineAdmin.planOpen({
        taskIds: selected,
        date,
        ...(spread ? { spread: true } : {}),
        ...(who.length ? { assigneeUserIds: who } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(!confirmed ? { dryRun: true } : {}),
      });
      if (!confirmed) {
        setPreview(res.preview ?? []);
        return;
      }
      setPreview(null);
      notifications.show({ color: 'success', message: t('plan.plannedToast', { n: res.planned }) });
      setSelected([]);
      setNote('');
      void queryClient.invalidateQueries({ queryKey: OPEN_KEY });
      refreshPlanning(queryClient);
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        {t('plan.openHint')}
      </Text>

      {selected.length > 0 && (
        <Paper withBorder shadow="md" radius="lg" p="md" style={{ position: 'sticky', top: 8, zIndex: 6, background: 'var(--color-bg-card)' }}>
          <Stack gap="sm">
            <Group justify="space-between">
              <Text fw={700}>{t('plan.selected', { n: selected.length })}</Text>
              <Button size="xs" variant="subtle" onClick={() => setSelected([])}>
                {t('plan.clearSel')}
              </Button>
            </Group>
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <DatePickerInput
                label={t('plan.day')}
                leftSection={<IconCalendar size={16} />}
                value={date}
                onChange={(v) => setDate(v ? String(v).slice(0, 10) : null)}
                minDate={localToday()}
              />
              <MultiSelect
                label={t('plan.who')}
                placeholder={who.length ? undefined : t('plan.whoDefault')}
                data={memberOptions(members)}
                value={who}
                onChange={setWho}
                searchable
                clearable
                comboboxProps={{ withinPortal: true }}
              />
              <TextInput label={t('plan.note')} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
            </SimpleGrid>
            <Group justify="space-between">
              {anyLimit ? (
                <Switch checked={spread} onChange={(e) => setSpread(e.currentTarget.checked)} label={t('plan.spread')} />
              ) : (
                <span />
              )}
              <Button loading={saving && !preview} disabled={!date} onClick={() => void send(false)}>
                {t('plan.planButton', { n: selected.length })}
              </Button>
            </Group>
          </Stack>
        </Paper>
      )}

      <Group gap="sm" align="flex-end">
        <TextInput
          placeholder={t('plan.search')}
          leftSection={<IconSearch size={16} />}
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
          style={{ flex: 1, minWidth: 200 }}
        />
        {chains.length > 0 && (
          <Select placeholder={t('plan.anyChain')} data={chains} value={chain} onChange={(v) => { setChain(v); setSteps([]); }} clearable w={180} />
        )}
        <MultiSelect placeholder={steps.length ? undefined : t('plan.allSteps')} data={stepOptions} value={steps} onChange={setSteps} clearable searchable w={240} />
        <Select placeholder={t('plan.anyPerson')} data={memberOptions(members)} value={person} onChange={setPerson} clearable searchable w={170} />
      </Group>
      <Group gap="sm" align="flex-end">
        {answerFields.map((f) => (
          <MultiSelect
            key={f.key}
            label={f.label}
            placeholder={answers[f.key]?.length ? undefined : t('plan.filterAny')}
            data={f.data}
            value={answers[f.key] ?? []}
            onChange={(v) => setAnswers((cur) => ({ ...cur, [f.key]: v }))}
            clearable
            searchable
            w={200}
          />
        ))}
        <NumberInput label={t('plan.olderThan')} min={0} value={olderThan} onChange={(v) => setOlderThan(v === '' ? '' : Number(v))} w={170} />
        <Select
          label={t('plan.sortBy')}
          data={[
            { value: 'oldest', label: t('plan.sortOldest') },
            { value: 'newest', label: t('plan.sortNewest') },
            { value: 'number', label: t('plan.sortNumber') },
          ]}
          value={sort}
          onChange={(v) => setSort((v as typeof sort) ?? 'oldest')}
          allowDeselect={false}
          w={170}
        />
      </Group>

      {groups.length === 0 ? (
        <Card withBorder radius="md" p="xl">
          <Text c="dimmed" ta="center">
            {t('plan.openEmpty')}
          </Text>
        </Card>
      ) : (
        groups.map(([stepId, g]) => {
          const isClosed = closed[stepId];
          const limit = shownPer[stepId] ?? PAGE;
          const allIn = g.rows.every((r) => selected.includes(r.taskId));
          const someIn = g.rows.some((r) => selected.includes(r.taskId));
          return (
            <Card key={stepId} withBorder radius="md" p={0}>
              <Group justify="space-between" p="sm" wrap="nowrap" style={{ background: 'var(--mantine-color-default-hover)' }}>
                <UnstyledButton onClick={() => setClosed((c) => ({ ...c, [stepId]: !c[stepId] }))} style={{ flex: 1 }}>
                  <Group gap="xs" wrap="nowrap">
                    {isClosed ? <IconChevronRight size={16} /> : <IconChevronDown size={16} />}
                    <Text fw={700}>{g.label}</Text>
                    <Badge variant="light">{g.rows.length}</Badge>
                  </Group>
                </UnstyledButton>
                <Checkbox
                  label={t('plan.selectGroup', { n: g.rows.length })}
                  checked={allIn}
                  indeterminate={!allIn && someIn}
                  onChange={(e) => selectRows(g.rows, e.currentTarget.checked)}
                />
              </Group>
              <Collapse expanded={!isClosed}>
                <Stack gap={0}>
                  {g.rows.slice(0, limit).map((it) => {
                    const pos = selected.indexOf(it.taskId);
                    const on = pos >= 0;
                    return (
                      <Group
                        key={it.taskId}
                        wrap="nowrap"
                        align="flex-start"
                        gap="sm"
                        px="sm"
                        py={8}
                        onClick={() => toggle(it.taskId, !on)}
                        style={{
                          cursor: 'pointer',
                          borderTop: '1px solid var(--mantine-color-default-border)',
                          background: on ? 'var(--mantine-color-primary-light)' : undefined,
                        }}
                      >
                        <Checkbox checked={on} onChange={(e) => toggle(it.taskId, e.currentTarget.checked)} onClick={(e) => e.stopPropagation()} mt={2} aria-label={it.number ?? it.title} />
                        <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                          <Group gap={6} wrap="nowrap">
                            {it.urgent && (
                              <Badge size="xs" color="danger" variant="filled">
                                {t('plan.urgent')}
                              </Badge>
                            )}
                            {on && (
                              <Badge size="xs" variant="filled">
                                {t('plan.order', { n: pos + 1 })}
                              </Badge>
                            )}
                            <Text fw={700} size="sm" truncate>
                              {it.number ?? it.title}
                            </Text>
                            <Text size="xs" c={ageDays(it) >= 3 ? 'warning.7' : 'dimmed'}>
                              {t('plan.daysOpen', { n: ageDays(it) })}
                            </Text>
                            {it.people.length > 0 && (
                              <Text size="xs" c="dimmed" truncate>
                                · {it.people.map((p) => p.name).join(', ')}
                              </Text>
                            )}
                          </Group>
                          <Group gap={4} wrap="wrap">
                            {it.path.done.map((d, i) => (
                              <React.Fragment key={i}>
                                <Text size="xs" c="dimmed">
                                  {d.stepName}
                                  {d.at ? ` (${dateLabel(d.at)})` : ''}
                                </Text>
                                <IconArrowRight size={10} color="var(--mantine-color-dimmed)" />
                              </React.Fragment>
                            ))}
                            <Badge size="xs" variant="filled" color="primary" tt="none">
                              {it.stepName}
                            </Badge>
                            {it.path.next.map((n) => (
                              <React.Fragment key={n}>
                                <IconArrowRight size={10} color="var(--mantine-color-dimmed)" />
                                <Text size="xs" c="dimmed">
                                  {n}
                                </Text>
                              </React.Fragment>
                            ))}
                          </Group>
                          {it.info.length > 0 && (
                            <Group gap={4}>
                              {it.info.map((i) => (
                                <Badge key={i.key} size="xs" color="neutral" variant="light" tt="none">
                                  {i.label}: {i.value}
                                </Badge>
                              ))}
                            </Group>
                          )}
                        </Stack>
                      </Group>
                    );
                  })}
                  {g.rows.length > limit && (
                    <Button variant="subtle" m="xs" onClick={() => setShownPer((c) => ({ ...c, [stepId]: limit + PAGE }))}>
                      {t('plan.showMore', { n: Math.min(PAGE, g.rows.length - limit) })}
                    </Button>
                  )}
                </Stack>
              </Collapse>
            </Card>
          );
        })
      )}
      <SpreadPreviewModal preview={preview} loading={saving} onCancel={() => setPreview(null)} onConfirm={() => void send(true)} />
    </Stack>
  );
}
