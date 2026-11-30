'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Checkbox,
  Group,
  Loader,
  MultiSelect,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconArrowLeft, IconCalendar, IconSearch } from '@tabler/icons-react';
import { useTe } from '@/i18n/task-engine';
import {
  TaskEngineAdmin,
  type PlanBody,
  type PlanDayCount,
  type PlanOverLimit,
  type PlanningOption,
} from '@/services/task-engine.service';
import { OverLimitModal, SpreadPreviewModal, addDays, planningListKey, refreshPlanning } from './shared';

type DayMode = 'today' | 'tomorrow' | 'pick';

/**
 * One "To plan" list: pick items (the order picked = the order in the day),
 * then the next step, the day, people, lot, shift and a note → Plan.
 */
export function PlanList({ stepId }: { stepId: string }) {
  const { t } = useTe();
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: planningListKey(stepId),
    queryFn: () => TaskEngineAdmin.planningList(stepId),
  });

  const [q, setQ] = useState('');
  /** Info question key → values kept (empty = all). */
  const [filters, setFilters] = useState<Record<string, string[]>>({});
  const [sort, setSort] = useState<'waiting' | 'age' | 'number'>('waiting');
  /** Info question to group by (same quality together…); null = one list. */
  const [groupBy, setGroupBy] = useState<string | null>(null);
  /** The lot name we filled in ourselves (so a planner's own text is never replaced). */
  const autoBatch = useRef('');
  const [selected, setSelected] = useState<string[]>([]);
  const [toStep, setToStep] = useState<string | null>(null);
  const [dayMode, setDayMode] = useState<DayMode>('today');
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [who, setWho] = useState<string[]>([]);
  const [batch, setBatch] = useState('');
  const [shift, setShift] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [ask, setAsk] = useState<PlanOverLimit | null>(null);
  const [spread, setSpread] = useState(false);
  const [preview, setPreview] = useState<PlanDayCount[] | null>(null);

  const list = data && data.allowed ? data : null;
  const items = useMemo(() => list?.items ?? [], [list]);
  // Filters from the items' own answers: any question with a short list of values
  // (quality, mark…), whatever the owner's start form asks.
  const filterFields = useMemo(() => {
    const byKey = new Map<string, { label: string; values: Map<string, number> }>();
    for (const it of items)
      for (const i of it.info) {
        const f = byKey.get(i.key) ?? {
          label: i.label,
          values: new Map<string, number>(),
        };
        f.values.set(i.value, (f.values.get(i.value) ?? 0) + 1);
        byKey.set(i.key, f);
      }
    return [...byKey.entries()]
      .filter(([key, f]) => key !== list?.ageField?.key && f.values.size >= 2 && f.values.size <= 60)
      .slice(0, 4)
      .map(([key, f]) => ({
        key,
        label: f.label,
        data: [...f.values.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([value, n]) => ({ value, label: `${value} · ${n}` })),
      }));
  }, [items, list]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const kept = items.filter(
      (it) =>
        (!needle || [it.number ?? '', ...it.info.map((i) => i.value)].some((v) => v.toLowerCase().includes(needle))) &&
        Object.entries(filters).every(
          ([key, vals]) => !vals.length || vals.includes(it.info.find((i) => i.key === key)?.value ?? ''),
        ),
    );
    if (sort === 'age') return [...kept].sort((a, b) => (a.ageDate ?? '9999').localeCompare(b.ageDate ?? '9999'));
    if (sort === 'number')
      return [...kept].sort((a, b) =>
        String(a.number ?? '').localeCompare(String(b.number ?? ''), undefined, { numeric: true }),
      );
    return kept;
  }, [items, q, filters, sort]);
  const filtered = Object.values(filters).some((v) => v.length > 0);
  const groups = useMemo(() => {
    if (!groupBy) return [{ key: 'all', label: null as string | null, items: shown }];
    const by = new Map<string, typeof shown>();
    for (const it of shown) {
      const v = it.info.find((i) => i.key === groupBy)?.value ?? '—';
      by.set(v, [...(by.get(v) ?? []), it]);
    }
    return [...by.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .map(([v, rows]) => ({ key: v, label: v as string | null, items: rows }));
  }, [shown, groupBy]);
  // Everything picked shares one answer (e.g. same quality): offer it as the lot name.
  useEffect(() => {
    if (!groupBy || !selected.length) return;
    const values = new Set(
      selected.map((id) => items.find((it) => it.taskId === id)?.info.find((i) => i.key === groupBy)?.value ?? ''),
    );
    const one = values.size === 1 ? [...values][0] : '';
    setBatch((cur) => {
      if (cur && cur !== autoBatch.current) return cur;
      autoBatch.current = one;
      return one;
    });
  }, [selected, groupBy, items]);

  // Drop picks that left the list (planned elsewhere, refreshed).
  useEffect(() => {
    setSelected((s) => s.filter((id) => items.some((it) => it.taskId === id)));
  }, [items]);

  const options = list?.options ?? [];
  const option: PlanningOption | null = options.find((o) => o.key === toStep) ?? null;
  // With nothing chosen yet, the first picked item's suggestion (else the only option).
  useEffect(() => {
    if (toStep && options.some((o) => o.key === toStep)) return;
    const first = items.find((it) => it.taskId === selected[0]);
    const guess = first?.suggested && options.some((o) => o.key === first.suggested) ? first.suggested : null;
    setToStep(guess ?? (options.length === 1 ? options[0].key : null));
  }, [selected, options, items]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setWho([]), [toStep]);

  if (isLoading) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (error || !data) {
    return <Text c="dimmed">{(error as any)?.message || t('common.loadFailed')}</Text>;
  }
  if (!list) {
    return (
      <Stack>
        <BackLink />
        <Alert color="warning">{t('plan.notAllowed')}</Alert>
      </Stack>
    );
  }

  const today = list.today;
  const date = dayMode === 'today' ? today : dayMode === 'tomorrow' ? addDays(today, 1) : pickedDay;
  const loadLabel = (o: PlanningOption) => {
    if (!date || o.end) return null;
    const n = o.planned[date] ?? 0;
    return o.dailyLimit ? t('plan.loadOfLimit', { n, limit: o.dailyLimit }) : t('plan.loadCount', { n });
  };
  const optionName = (key: string | null) => {
    const o = options.find((x) => x.key === key);
    return o ? (o.name ?? (o.end ? t('dec.end') : o.key)) : null;
  };
  const allShown = shown.length > 0 && shown.every((it) => selected.includes(it.taskId));
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => (on ? (s.includes(id) ? s : [...s, id]) : s.filter((x) => x !== id)));
  const toggleAll = (on: boolean) =>
    setSelected((s) =>
      on
        ? [...s, ...shown.map((it) => it.taskId).filter((id) => !s.includes(id))]
        : s.filter((id) => !shown.some((it) => it.taskId === id)),
    );

  const selectedAllUrgent = selected.length > 0 && selected.every((id) => items.find((it) => it.taskId === id)?.urgent);
  const markUrgent = async (urgent: boolean) => {
    setSaving(true);
    try {
      await TaskEngineAdmin.setUrgent(selected, urgent);
      notifications.show({ color: 'success', message: t('plan.saved') });
      refreshPlanning(queryClient);
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };

  const canSpread = !!option && !option.end && option.dailyLimit != null;
  const send = async (force: boolean, confirmed = false) => {
    if (!toStep || !date || !selected.length) return;
    const auto = spread && canSpread;
    setSaving(true);
    try {
      const body: PlanBody = {
        taskIds: selected,
        toStepKey: toStep,
        date,
        ...(who.length ? { assigneeUserIds: who } : {}),
        ...(batch.trim() ? { batch: batch.trim() } : {}),
        ...(shift ? { shift } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(force ? { force: true } : {}),
        ...(auto ? { spread: true } : {}),
        ...(auto && !confirmed ? { dryRun: true } : {}),
      };
      const res = await TaskEngineAdmin.plan(body);
      if (!res.ok) {
        setAsk(res);
        return;
      }
      // Auto-plan: show items per day first.
      if (auto && !confirmed) {
        setPreview(res.preview ?? []);
        return;
      }
      setAsk(null);
      setPreview(null);
      notifications.show({
        color: 'success',
        message: t('plan.plannedToast', { n: res.planned }),
      });
      setSelected([]);
      setNote('');
      refreshPlanning(queryClient);
    } catch (err: any) {
      notifications.show({
        color: 'danger',
        title: t('common.failed'),
        message: err?.message || t('common.tryAgain'),
      });
    } finally {
      setSaving(false);
    }
  };

  const itemLabel = list.subjectLabel?.trim() || '';
  return (
    <Stack gap="md" pb={selected.length ? 360 : 'md'}>
      <BackLink />
      <Stack gap={0}>
        <Text size="sm" c="dimmed">
          {list.chainName}
        </Text>
        <Title order={2}>
          {list.stepName} · {t('plan.waitingCount', { n: items.length })}
        </Title>
      </Stack>
      <TextInput
        placeholder={t('plan.search')}
        leftSection={<IconSearch size={16} />}
        value={q}
        onChange={(e) => setQ(e.currentTarget.value)}
      />
      {(filterFields.length > 0 || list.ageField) && (
        <Group gap="sm" align="flex-end">
          {filterFields.map((f) => (
            <MultiSelect
              key={f.key}
              label={f.label}
              placeholder={filters[f.key]?.length ? undefined : t('plan.filterAny')}
              data={f.data}
              value={filters[f.key] ?? []}
              onChange={(v) => setFilters((cur) => ({ ...cur, [f.key]: v }))}
              searchable
              clearable
              w={220}
              comboboxProps={{ withinPortal: true }}
            />
          ))}
          {filterFields.length > 0 && (
            <Select
              label={t('plan.groupBy')}
              value={groupBy ?? ''}
              onChange={(v) => setGroupBy(v || null)}
              data={[
                { value: '', label: t('plan.groupNone') },
                ...filterFields.map((f) => ({ value: f.key, label: f.label })),
              ]}
              allowDeselect={false}
              w={200}
              comboboxProps={{ withinPortal: true }}
            />
          )}
          <Select
            label={t('plan.sortBy')}
            value={sort}
            onChange={(v) => setSort((v as typeof sort) ?? 'waiting')}
            data={[
              { value: 'waiting', label: t('plan.sortWaiting') },
              ...(list.ageField
                ? [
                    {
                      value: 'age',
                      label: t('plan.sortAge', { field: list.ageField.label }),
                    },
                  ]
                : []),
              { value: 'number', label: t('plan.sortNumber') },
            ]}
            allowDeselect={false}
            w={220}
            comboboxProps={{ withinPortal: true }}
          />
          {filtered && (
            <Button variant="subtle" onClick={() => setFilters({})}>
              {t('plan.clearFilters')}
            </Button>
          )}
        </Group>
      )}
      {items.length === 0 ? (
        <Card withBorder radius="md" p="xl">
          <Text c="dimmed" ta="center">
            {t('plan.listsEmpty')}
          </Text>
        </Card>
      ) : (
        <>
          <Group justify="space-between">
            <Checkbox
              label={t('plan.selectAll')}
              checked={allShown}
              indeterminate={!allShown && shown.some((it) => selected.includes(it.taskId))}
              onChange={(e) => toggleAll(e.currentTarget.checked)}
              disabled={!shown.length}
            />
            {selected.length > 0 && (
              <Group gap="xs">
                <Text size="sm" fw={600}>
                  {t('plan.selected', { n: selected.length })}
                </Text>
                <Button
                  size="xs"
                  variant="light"
                  color="danger"
                  loading={saving}
                  onClick={() => void markUrgent(!selectedAllUrgent)}
                >
                  {selectedAllUrgent ? t('plan.unmarkUrgent') : t('plan.markUrgent')}
                </Button>
              </Group>
            )}
          </Group>
          <Stack gap="xs">
            {groups.map((g) => (
              <Stack key={g.key} gap="xs">
                {g.label != null && (
                  <Group justify="space-between" mt="xs">
                    <Text fw={700}>
                      {g.label} · {g.items.length}
                    </Text>
                    <Button
                      size="xs"
                      variant="light"
                      onClick={() =>
                        setSelected((s) => [...s, ...g.items.map((it) => it.taskId).filter((id) => !s.includes(id))])
                      }
                    >
                      {t('plan.selectGroup', { n: g.items.length })}
                    </Button>
                  </Group>
                )}
                {g.items.map((it) => {
                  const pos = selected.indexOf(it.taskId);
                  const on = pos >= 0;
                  return (
                    <Card
                      key={it.taskId}
                      withBorder
                      radius="md"
                      p="sm"
                      style={{
                        cursor: 'pointer',
                        // One shorthand both ways: React warns when border and borderColor mix on re-render.
                        border: on
                          ? '2px solid var(--mantine-color-primary-6)'
                          : '1px solid var(--mantine-color-default-border)',
                      }}
                      onClick={() => toggle(it.taskId, !on)}
                    >
                      <Group wrap="nowrap" align="flex-start" gap="sm">
                        <Checkbox
                          checked={on}
                          onChange={(e) => toggle(it.taskId, e.currentTarget.checked)}
                          onClick={(e) => e.stopPropagation()}
                          mt={4}
                          aria-label={it.number ?? it.taskId}
                        />
                        <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
                          <Group justify="space-between" wrap="nowrap" gap="xs">
                            <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                              {it.urgent && (
                                <Badge size="sm" variant="filled" color="danger">
                                  {t('plan.urgent')}
                                </Badge>
                              )}
                              {on && (
                                <Badge size="sm" variant="filled" color="primary">
                                  {t('plan.order', { n: pos + 1 })}
                                </Badge>
                              )}
                              <Text fw={700} truncate>
                                {[itemLabel, it.number].filter(Boolean).join(' ') || '—'}
                              </Text>
                            </Group>
                            <Text size="sm" c={it.waitingDays >= 3 ? 'warning.7' : 'dimmed'} style={{ flexShrink: 0 }}>
                              {it.waitingDays > 0
                                ? t('plan.waitingDays', { n: it.waitingDays })
                                : t('plan.waitingToday')}
                            </Text>
                          </Group>
                          {(it.info.length > 0 || it.suggested || it.ageDate) && (
                            <Group gap={4}>
                              {it.suggested && optionName(it.suggested) && (
                                <Badge size="sm" color="info" variant="light">
                                  {t('plan.suggested')}: {optionName(it.suggested)}
                                </Badge>
                              )}
                              {it.info
                                .filter((i) => i.key !== list.ageField?.key || !it.ageDate)
                                .map((i) => (
                                  <Badge key={i.key} size="sm" color="neutral" variant="light" tt="none">
                                    {i.label}: {i.value}
                                  </Badge>
                                ))}
                              {it.ageDate && list.ageField && (
                                <Badge size="sm" color="warning" variant="light" tt="none">
                                  {t('plan.age', {
                                    field: list.ageField.label,
                                    age: ageText(t, it.ageDate, today),
                                  })}
                                </Badge>
                              )}
                            </Group>
                          )}
                        </Stack>
                      </Group>
                    </Card>
                  );
                })}
              </Stack>
            ))}
          </Stack>
        </>
      )}

      {selected.length > 0 && (
        <Paper
          withBorder
          shadow="md"
          radius="lg"
          p="md"
          style={{
            position: 'sticky',
            bottom: 12,
            zIndex: 5,
            background: 'var(--color-bg-card)',
          }}
        >
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <Select
                label={t('plan.nextStep')}
                data={options.map((o) => {
                  const load = loadLabel(o);
                  const name = o.name ?? (o.end ? t('dec.end') : o.key);
                  return {
                    value: o.key,
                    label: load ? `${name} · ${load}` : name,
                  };
                })}
                value={toStep}
                onChange={setToStep}
                allowDeselect={false}
              />
              <Stack gap={4}>
                <Text size="sm" fw={500}>
                  {t('plan.day')}
                </Text>
                <SegmentedControl
                  value={dayMode}
                  onChange={(v) => setDayMode(v as DayMode)}
                  data={[
                    { value: 'today', label: t('plan.today') },
                    { value: 'tomorrow', label: t('plan.tomorrow') },
                    { value: 'pick', label: t('plan.pickDay') },
                  ]}
                />
                {dayMode === 'pick' && (
                  <DatePickerInput
                    leftSection={<IconCalendar size={16} />}
                    placeholder={t('plan.pickDay')}
                    value={pickedDay}
                    onChange={(v) => setPickedDay(v ? String(v).slice(0, 10) : null)}
                    minDate={today}
                  />
                )}
              </Stack>
              {list.pickPerson && option && !option.end && (
                <MultiSelect
                  label={t('plan.who')}
                  placeholder={who.length ? undefined : t('plan.whoDefault')}
                  data={option.people.map((p) => ({
                    value: p.id,
                    label: p.name,
                  }))}
                  value={who}
                  onChange={setWho}
                  searchable
                  clearable
                />
              )}
              <TextInput label={t('plan.batch')} value={batch} onChange={(e) => setBatch(e.currentTarget.value)} />
              {list.shifts.length > 0 && (
                <Select label={t('plan.shift')} data={list.shifts} value={shift} onChange={setShift} clearable />
              )}
              <TextInput label={t('plan.note')} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
            </SimpleGrid>
            {canSpread && (
              <Switch
                checked={spread}
                onChange={(e) => setSpread(e.currentTarget.checked)}
                label={t('plan.spread')}
                description={t('plan.spreadHint')}
              />
            )}
            <Button
              size="md"
              h={46}
              color="primary"
              loading={saving && !ask}
              disabled={!toStep || !date}
              onClick={() => void send(false)}
              fullWidth
            >
              {t('plan.planButton', { n: selected.length })}
            </Button>
          </Stack>
        </Paper>
      )}
      <OverLimitModal ask={ask} loading={saving} onCancel={() => setAsk(null)} onConfirm={() => void send(true)} />
      <SpreadPreviewModal
        preview={preview}
        loading={saving}
        onCancel={() => setPreview(null)}
        onConfirm={() => void send(false, true)}
      />
    </Stack>
  );
}

function BackLink() {
  const { t } = useTe();
  return (
    <Anchor component={Link} href="/dashboard/operations/planning" size="sm">
      <Group gap={4}>
        <IconArrowLeft size={14} />
        {t('plan.listsTitle')}
      </Group>
    </Anchor>
  );
}

/** "8 d", "3 mo", "2 yr" from a YYYY-MM-DD date to today. */
function ageText(t: ReturnType<typeof useTe>['t'], date: string, today: string): string {
  const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(date)) / 86_400_000));
  if (days >= 365) return t('plan.ageYears', { n: Math.floor(days / 365) });
  if (days >= 60) return t('plan.ageMonths', { n: Math.floor(days / 30) });
  return t('plan.ageDays', { n: days });
}
