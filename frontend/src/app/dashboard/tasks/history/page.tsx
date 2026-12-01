'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Center,
  Chip,
  Group,
  Loader,
  Modal,
  MultiSelect,
  Paper,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconSearch, IconSettings } from '@tabler/icons-react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import api from '@/utils/api';
import { useTe, type TeKey } from '@/i18n/task-engine';
import { TaskEngineAdmin } from '@/services/task-engine.service';
import { useMyAccess } from '@/components/task-engine/settings/useTaskEngineRefs';

/**
 * History (docs/my-done-work-plan.md): done work by kind and day — stage slips,
 * other forms, checklists, delegations, help slips — and, for the owner / team
 * lead, Edits (slips changed after submit). Same API and rules as the app.
 */

type Kind = 'stage' | 'form' | 'checklist' | 'delegation' | 'help_slip';
type Tab = Kind | 'edits';
const KINDS: Kind[] = ['stage', 'form', 'checklist', 'delegation', 'help_slip'];
const PRESETS = ['today', 'yesterday', 'week', 'month', 'pick'] as const;
type Preset = (typeof PRESETS)[number];

interface Summary {
  from: string;
  to: string;
  access: { all: boolean; team: boolean };
  kinds: Record<Kind, number>;
  steps: { id: string; name: string; count: number }[];
  forms: { id: string; name: string; count: number }[];
  people: { id: string; name: string | null; count: number }[];
  members: { id: string; name: string | null }[];
}

interface Item {
  id: string;
  kind: Kind;
  at: string;
  person: { id: string | null; name: string | null };
  title: string;
  item: string | null;
  stepName: string | null;
  formId: string | null;
  formName: string | null;
  submissionId: string | null;
  taskId: string | null;
  late: boolean | null;
  answers: { label: string; value: string }[];
  edited: boolean;
  photos: number;
  canEdit: boolean;
}

interface Edit {
  id: string;
  submissionId: string;
  formId: string;
  formName: string;
  item: string | null;
  stepName: string | null;
  editedAt: string;
  editor: { id: string | null; name: string | null };
  owner: { id: string | null; name: string | null };
  hoursAfterSubmit: number;
  changes: { key: string; label: string; old: string; new: string }[];
}

const DAY = 'YYYY-MM-DD';

function rangeOf(preset: Preset, from: string | null, to: string | null) {
  const today = dayjs();
  switch (preset) {
    case 'today':
      return { from: today.format(DAY), to: today.format(DAY) };
    case 'yesterday':
      return { from: today.subtract(1, 'day').format(DAY), to: today.subtract(1, 'day').format(DAY) };
    case 'month':
      return { from: today.startOf('month').format(DAY), to: today.format(DAY) };
    case 'pick':
      return {
        from: from ?? today.subtract(6, 'day').format(DAY),
        to: to ?? today.format(DAY),
      };
    default:
      return { from: today.subtract(6, 'day').format(DAY), to: today.format(DAY) };
  }
}

export default function HistoryPage() {
  const { t } = useTe();
  const access = useMyAccess();
  const [who, setWho] = useState('me');
  const [tab, setTab] = useState<Tab>('stage');
  const [preset, setPreset] = useState<Preset>('week');
  const [pickFrom, setPickFrom] = useState<string | null>(null);
  const [pickTo, setPickTo] = useState<string | null>(null);
  const [sort, setSort] = useState('new');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [stepId, setStepId] = useState<string | null>(null);
  const [formId, setFormId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => setQ(search.trim()), 400);
    return () => clearTimeout(id);
  }, [search]);

  const range = rangeOf(preset, pickFrom, pickTo);
  const base = { ...range, who, ...(q ? { q } : {}) };

  const summary = useQuery({
    queryKey: ['work-history-summary', base],
    queryFn: () => api.get<Summary>('/task-engine/history/summary', base),
    enabled: access.can('history'),
  });
  const s = summary.data;

  // Land on the first tab with work when the open one is empty.
  useEffect(() => {
    if (!s || tab === 'edits' || (s.kinds[tab] ?? 0) > 0) return;
    const first = KINDS.find((k) => (s.kinds[k] ?? 0) > 0);
    if (first) setTab(first);
  }, [s, tab]);

  const listParams = {
    ...base,
    ...(tab === 'edits' && who === 'me' ? { who: s?.access.all ? 'all' : 'team' } : {}),
    ...(tab !== 'edits' ? { kind: tab, sort } : {}),
    ...(tab === 'stage' && stepId ? { stepId } : {}),
    ...(tab === 'form' && formId ? { formId } : {}),
  };
  const list = useInfiniteQuery({
    queryKey: ['work-history-list', tab, listParams],
    queryFn: ({ pageParam }) =>
      api.get<{ total: number; page: number; limit: number; items: (Item | Edit)[] }>(
        tab === 'edits' ? '/task-engine/history/edits' : '/task-engine/history',
        { ...listParams, page: pageParam, limit: 30 },
      ),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.limit < last.total ? last.page + 1 : undefined),
    enabled: access.can('history') && !!s,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const total = list.data?.pages[0]?.total ?? 0;

  if (access.isLoading) {
    return (
      <Center p="xl">
        <Loader />
      </Center>
    );
  }
  if (!access.can('history')) {
    return (
      <Stack p="md">
        <Text c="dimmed">{t('hist.noAccess')}</Text>
      </Stack>
    );
  }

  const tabs: Tab[] = [
    ...KINDS.filter((k) => (s?.kinds[k] ?? 0) > 0 || k === tab),
    ...(s?.access.all || s?.access.team ? (['edits'] as Tab[]) : []),
  ];
  const nameOf = (id: string) => s?.members.find((m) => m.id === id)?.name ?? '—';

  return (
    <Stack gap="md" p="md" pb={120}>
      <Group justify="space-between" align="flex-start">
        <Group gap="xs">
          <ActionIcon component={Link} href="/dashboard/tasks" variant="subtle" aria-label="back">
            <IconArrowLeft size={18} />
          </ActionIcon>
          <Title order={2}>{t('hist.title')}</Title>
        </Group>
        {access.isOwner && (
          <Button variant="default" leftSection={<IconSettings size={16} />} onClick={() => setSettingsOpen(true)}>
            {t('hist.settings')}
          </Button>
        )}
      </Group>

      {(s?.access.all || s?.access.team) && (
        <Group gap="xs" wrap="wrap">
          <SegmentedControl
            value={['me', 'team', 'all'].includes(who) ? who : 'pick'}
            onChange={(v) => v !== 'pick' && setWho(v)}
            data={[
              { value: 'me', label: t('hist.who.me') },
              ...(s?.access.team && !s?.access.all ? [{ value: 'team', label: t('hist.who.team') }] : []),
              ...(s?.access.all ? [{ value: 'all', label: t('hist.who.all') }] : []),
              ...(!['me', 'team', 'all'].includes(who) ? [{ value: 'pick', label: nameOf(who) }] : []),
            ]}
          />
          <Select
            placeholder={t('hist.who.pick')}
            searchable
            clearable
            value={['me', 'team', 'all'].includes(who) ? null : who}
            onChange={(v) => setWho(v ?? 'me')}
            data={(s?.members ?? []).map((m) => ({ value: m.id, label: m.name ?? '—' }))}
            w={220}
          />
        </Group>
      )}
      {(who === 'all' || who === 'team') && (s?.people.length ?? 0) > 1 && (
        <ScrollArea type="never">
          <Group gap={6} wrap="nowrap">
            {s!.people.slice(0, 15).map((p) => (
              <Button key={p.id} size="compact-sm" variant="light" onClick={() => setWho(p.id)}>
                {p.name ?? '—'} {p.count}
              </Button>
            ))}
          </Group>
        </ScrollArea>
      )}

      <Chip.Group
        value={tab}
        onChange={(v) => {
          setTab(v as Tab);
          setStepId(null);
          setFormId(null);
        }}
      >
        <Group gap={6}>
          {tabs.map((k) => (
            <Chip key={k} value={k}>
              {k === 'edits' ? t('hist.tab.edits') : `${t(`hist.tab.${k}` as TeKey)} ${s?.kinds[k] ?? 0}`}
            </Chip>
          ))}
        </Group>
      </Chip.Group>

      <Group gap="xs" wrap="wrap" align="flex-end">
        <SegmentedControl
          value={preset}
          onChange={(v) => setPreset(v as Preset)}
          data={PRESETS.map((p) => ({ value: p, label: t(`hist.day.${p}` as TeKey) }))}
        />
        {preset === 'pick' && (
          <>
            <DatePickerInput value={pickFrom} onChange={(v) => setPickFrom(v ? dayjs(v).format(DAY) : null)} maxDate={new Date()} placeholder={range.from} w={140} />
            <DatePickerInput value={pickTo} onChange={(v) => setPickTo(v ? dayjs(v).format(DAY) : null)} maxDate={new Date()} placeholder={range.to} w={140} />
          </>
        )}
        <TextInput
          leftSection={<IconSearch size={16} />}
          placeholder={t('hist.search')}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          w={300}
        />
        {tab !== 'edits' && (
          <Select
            value={sort}
            onChange={(v) => setSort(v ?? 'new')}
            data={(['new', 'old', 'late', 'item'] as const)
              .filter((o) => o !== 'late' || tab === 'stage' || tab === 'delegation' || tab === 'checklist')
              .map((o) => ({ value: o, label: t(`hist.sort.${o}` as TeKey) }))}
            w={170}
          />
        )}
      </Group>

      {tab === 'stage' && (s?.steps.length ?? 0) > 1 && (
        <Group gap={6}>
          <Button size="compact-sm" variant={stepId ? 'default' : 'filled'} onClick={() => setStepId(null)}>
            {t('hist.allSteps')}
          </Button>
          {s!.steps.map((st) => (
            <Button key={st.id} size="compact-sm" variant={stepId === st.id ? 'filled' : 'default'} onClick={() => setStepId(st.id)}>
              {st.name} {st.count}
            </Button>
          ))}
        </Group>
      )}
      {tab === 'form' && (s?.forms.length ?? 0) > 1 && (
        <Group gap={6}>
          <Button size="compact-sm" variant={formId ? 'default' : 'filled'} onClick={() => setFormId(null)}>
            {t('hist.allForms')}
          </Button>
          {s!.forms.map((f) => (
            <Button key={f.id} size="compact-sm" variant={formId === f.id ? 'filled' : 'default'} onClick={() => setFormId(f.id)}>
              {f.name} {f.count}
            </Button>
          ))}
        </Group>
      )}

      {summary.isLoading || list.isLoading ? (
        <Center p="xl">
          <Loader />
        </Center>
      ) : rows.length === 0 ? (
        <Text c="dimmed" ta="center" py="xl">
          {t('hist.empty')}
        </Text>
      ) : (
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            {t('hist.total', { n: total })}
          </Text>
          {rows.map((row, i) => {
            const atOf = (r: Item | Edit) => (tab === 'edits' ? (r as Edit).editedAt : (r as Item).at);
            const at = atOf(row);
            const day = dayjs(at).format(DAY);
            const header = i === 0 || dayjs(atOf(rows[i - 1])).format(DAY) !== day;
            return (
              <React.Fragment key={row.id}>
                {header && (
                  <Text fw={800} size="sm" mt="xs">
                    {dayjs(at).format('ddd, D MMM')}
                  </Text>
                )}
                {tab === 'edits' ? <EditCard e={row as Edit} /> : <ItemCard it={row as Item} showPerson={who !== 'me'} />}
              </React.Fragment>
            );
          })}
          {list.hasNextPage && (
            <Button variant="default" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
              {t('hist.more')}
            </Button>
          )}
        </Stack>
      )}

      {access.isOwner && <HistorySettingsModal opened={settingsOpen} onClose={() => setSettingsOpen(false)} />}
    </Stack>
  );
}

function slipHref(formId: string, submissionId: string) {
  return `/dashboard/operations/forms/${formId}?mode=fill&edit=${submissionId}`;
}

function ItemCard({ it, showPerson }: { it: Item; showPerson: boolean }) {
  const { t } = useTe();
  const href = it.formId && it.submissionId ? slipHref(it.formId, it.submissionId) : null;
  const body = (
    <Paper withBorder radius="md" p="sm">
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <Box>
          <Text fw={800} size="sm">
            {[it.item, it.title].filter(Boolean).join(' · ')}
          </Text>
          {it.kind === 'stage' && it.formName && it.formName !== it.title && (
            <Text size="xs" c="dimmed">
              {it.formName}
            </Text>
          )}
        </Box>
        <Text size="xs" c="dimmed">
          {dayjs(it.at).format('h:mm A')}
        </Text>
      </Group>
      {it.answers.length > 0 && (
        <Group gap={6} mt={6}>
          {it.answers.map((a, i) => (
            <Badge key={i} variant="outline" color="gray" tt="none" fw={500}>
              {a.label ? `${a.label}: ${a.value}` : a.value}
            </Badge>
          ))}
        </Group>
      )}
      <Group gap={6} mt={6}>
        {showPerson && it.person.name && <Badge variant="light">{it.person.name}</Badge>}
        {it.late === true && <Badge color="danger" variant="light">{t('hist.late')}</Badge>}
        {it.late === false && <Badge color="success" variant="light">{t('hist.onTime')}</Badge>}
        {it.edited && <Badge color="warning" variant="light">{t('hist.edited')}</Badge>}
        {it.photos > 0 && <Badge color="gray" variant="light">{t('hist.photos', { n: it.photos })}</Badge>}
      </Group>
    </Paper>
  );
  return href ? (
    <Box component={Link} href={href} style={{ textDecoration: 'none', color: 'inherit' }}>
      {body}
    </Box>
  ) : (
    body
  );
}

function EditCard({ e }: { e: Edit }) {
  const { t } = useTe();
  const after =
    e.hoursAfterSubmit >= 48
      ? t('hist.afterDays', { n: Math.floor(e.hoursAfterSubmit / 24) })
      : t('hist.afterHours', { n: e.hoursAfterSubmit });
  return (
    <Box component={Link} href={slipHref(e.formId, e.submissionId)} style={{ textDecoration: 'none', color: 'inherit' }}>
      <Paper withBorder radius="md" p="sm">
        <Group justify="space-between" wrap="nowrap">
          <Text fw={800} size="sm">
            {[e.item, e.stepName ?? e.formName].filter(Boolean).join(' · ')}
          </Text>
          <Text size="xs" c="dimmed">
            {dayjs(e.editedAt).format('h:mm A')}
          </Text>
        </Group>
        <Text size="xs" c="dimmed">
          {t('hist.editLine', { name: e.editor.name ?? '—', after })}
          {e.owner.id && e.owner.id !== e.editor.id ? ` · ${t('hist.slipOf', { name: e.owner.name ?? '—' })}` : ''}
        </Text>
        <Stack gap={2} mt={6}>
          {e.changes.map((c) => (
            <Text key={c.key} size="sm">
              <b>{c.label}:</b>{' '}
              <Text span c="danger" td="line-through">
                {c.old || '—'}
              </Text>{' '}
              →{' '}
              <Text span c="success" fw={700}>
                {c.new || '—'}
              </Text>
            </Text>
          ))}
        </Stack>
      </Paper>
    </Box>
  );
}

/** Owner: old-slip alert and the answers each form shows on a History card. Who gets History is in Settings → Permissions. */
function HistorySettingsModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { t } = useTe();
  const qc = useQueryClient();
  const settings = useQuery({
    queryKey: ['task-engine-settings'],
    queryFn: () => TaskEngineAdmin.settings(),
    enabled: opened,
  });
  const forms = useQuery({
    queryKey: ['ops-forms-for-history'],
    queryFn: () => api.get<any>('/operations/forms'),
    enabled: opened,
  });
  const [alert, setAlert] = useState<string>('0');
  const [cardKeys, setCardKeys] = useState<Record<string, string[]>>({});
  const [formPick, setFormPick] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [slipPrint, setSlipPrint] = useState({
    enabled: true,
    showBusinessName: true,
    headerLine: '',
    footerLine: '',
    showQr: true,
    allAnswers: true,
  });

  useEffect(() => {
    const wh = (settings.data as any)?.workHistory;
    if (!wh) return;
    setAlert(String(wh.editAlertDays ?? 0));
    setCardKeys(wh.cardKeys ?? {});
    const sp = (settings.data as any)?.slipPrint;
    if (sp) setSlipPrint((prev) => ({ ...prev, ...sp }));
  }, [settings.data]);

  const formList: { id: string; name: string; fields: any[] }[] = (
    Array.isArray(forms.data) ? forms.data : forms.data?.items ?? forms.data?.data ?? []
  ).filter((f: any) => f.status === 'published');
  const picked = formList.find((f) => f.id === formPick);
  const fieldOptions = (picked?.fields ?? [])
    .flatMap((f: any) => (f.type === 'group' ? f.fields ?? [] : [f]))
    .filter((f: any) => !['file', 'heading', 'description', 'divider', 'subform', 'grid', 'assignee'].includes(f.type))
    .map((f: any) => ({ value: f.key, label: f.label || f.key }));

  const save = async () => {
    setSaving(true);
    try {
      await TaskEngineAdmin.saveSettings({
        workHistory: { editAlertDays: alert === '0' ? null : Number(alert), cardKeys },
        slipPrint,
      } as any);
      void qc.invalidateQueries({ queryKey: ['task-engine-settings'] });
      notifications.show({ color: 'success', message: t('common.saved') });
      onClose();
    } catch (err: any) {
      notifications.show({ color: 'danger', message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t('hist.set.title')} size="lg">
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {t('hist.set.whereWho')}
        </Text>
        <Select
          label={t('hist.set.alert')}
          description={t('hist.set.alertHint')}
          value={alert}
          onChange={(v) => setAlert(v ?? '0')}
          data={[0, 1, 3, 7, 15, 30].map((d) => ({
            value: String(d),
            label: d === 0 ? t('hist.set.alertOff') : t('hist.set.days', { n: d }),
          }))}
        />
        <Stack gap={4}>
          <Text fw={600} size="sm">
            {t('hist.set.cards')}
          </Text>
          <Text size="xs" c="dimmed">
            {t('hist.set.cardsHint')}
          </Text>
          <Select
            placeholder={t('hist.set.pickForm')}
            searchable
            value={formPick}
            onChange={setFormPick}
            data={formList.map((f) => ({
              value: f.id,
              label: cardKeys[f.id]?.length ? `${f.name} · ${t('hist.set.chosen', { n: cardKeys[f.id].length })}` : f.name,
            }))}
          />
          {picked && (
            <MultiSelect
              label={t('hist.set.pick3')}
              maxValues={3}
              clearable
              value={cardKeys[picked.id] ?? []}
              onChange={(v) =>
                setCardKeys((prev) => {
                  const next = { ...prev };
                  if (v.length) next[picked.id] = v;
                  else delete next[picked.id];
                  return next;
                })
              }
              data={fieldOptions}
            />
          )}
        </Stack>
        <Stack gap={6}>
          <Text fw={600} size="sm">
            {t('hist.set.print.title')}
          </Text>
          <Text size="xs" c="dimmed">
            {t('hist.set.print.hint')}
          </Text>
          <Switch
            label={t('hist.set.print.enabled')}
            checked={slipPrint.enabled}
            onChange={(e) => setSlipPrint((p) => ({ ...p, enabled: e.currentTarget.checked }))}
          />
          {slipPrint.enabled && (
            <>
              <Switch
                label={t('hist.set.print.name')}
                checked={slipPrint.showBusinessName}
                onChange={(e) => setSlipPrint((p) => ({ ...p, showBusinessName: e.currentTarget.checked }))}
              />
              <TextInput
                label={t('hist.set.print.header')}
                placeholder={t('hist.set.print.headerPh')}
                maxLength={120}
                value={slipPrint.headerLine}
                onChange={(e) => setSlipPrint((p) => ({ ...p, headerLine: e.currentTarget.value }))}
              />
              <TextInput
                label={t('hist.set.print.footer')}
                placeholder={t('hist.set.print.footerPh')}
                maxLength={120}
                value={slipPrint.footerLine}
                onChange={(e) => setSlipPrint((p) => ({ ...p, footerLine: e.currentTarget.value }))}
              />
              <Switch
                label={t('hist.set.print.qr')}
                checked={slipPrint.showQr}
                onChange={(e) => setSlipPrint((p) => ({ ...p, showQr: e.currentTarget.checked }))}
              />
              <Switch
                label={t('hist.set.print.all')}
                checked={slipPrint.allAnswers}
                onChange={(e) => setSlipPrint((p) => ({ ...p, allAnswers: e.currentTarget.checked }))}
              />
            </>
          )}
        </Stack>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button loading={saving} onClick={() => void save()}>
            {t('common.save')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
