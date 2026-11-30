'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { OpsPageTitle } from '@/components/operations/opsNav';

import React, { useMemo, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Center,
  Checkbox,
  Chip,
  Group,
  Loader,
  Menu,
  Modal,
  MultiSelect,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IconCopy,
  IconDots,
  IconDownload,
  IconEye,
  IconPencil,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerSkipForward,
  IconPlayerStop,
  IconPlus,
  IconSearch,
  IconTrash,
  IconUserShare,
  IconUsersGroup,
} from '@tabler/icons-react';
import {
  TaskEngineAdmin,
  type Checklist,
  type ChecklistAction,
  type ChecklistBulkAction,
  type ChecklistFrequencyKind,
  type ProofType,
} from '@/services/task-engine.service';
import { memberOptions, useMyAccess, useTeamMembers } from '@/components/task-engine/settings/useTaskEngineRefs';
import { checklistWhen, frequencyLabel, frequencyOptions } from '@/components/task-engine/checklist-labels';
import { type TeKey } from '@/i18n/task-engine';
import { useT } from '@/i18n/app';
import { GroupBadges, groupOptions, useWorkGroups } from '@/components/task-engine/groups';
import { ChecklistForm } from '@/components/task-engine/checklists/ChecklistForm';
import { ChecklistDetail, STATUS_COLOR } from '@/components/task-engine/checklists/ChecklistDetail';

const LIST_KEY = ['task-engine-checklists'];
const proofLabel = (t: (k: TeKey) => string, p: ProofType) => t(`proof.${p}` as TeKey);
const dayLabel = (locale: string, key: string) =>
  new Date(`${key}T00:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });

function pctText(pct: number | null) {
  if (pct == null) return '—';
  return pct === 0 ? '0%' : `−${Math.abs(pct)}%`;
}

/** What the action dialog asks for: a day, a person, or groups. */
type Ask =
  | { kind: 'one'; action: ChecklistAction; row: Checklist }
  | { kind: 'bulk'; action: ChecklistBulkAction; ids: string[] };

/**
 * Checklist Master (Phase 2 screen 7): repeating work written once; the system
 * makes each day's task itself. The owner runs it from here: add in a drawer,
 * click a row for its full history, ⋮ to pause / resume / stop / skip / hand
 * over / duplicate / delete, or select many and act on all. The server checks
 * who may change what.
 */
export default function ChecklistMasterPage() {
  const queryClient = useQueryClient();
  const { t, locale } = useT();
  const canEdit = useMyAccess().can('checklists');
  const { data: rows, isLoading } = useQuery({ queryKey: LIST_KEY, queryFn: () => TaskEngineAdmin.checklists() });
  const { data: members } = useTeamMembers();
  const people = memberOptions(members);
  const { data: groups } = useWorkGroups();

  const [kind, setKind] = useState<'all' | ChecklistFrequencyKind>('all');
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [doer, setDoer] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [proof, setProof] = useState<string | null>(null);
  const [low, setLow] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Checklist | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [askDate, setAskDate] = useState('');
  const [askUser, setAskUser] = useState<string | null>(null);
  const [askGroups, setAskGroups] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: LIST_KEY });
    void queryClient.invalidateQueries({ queryKey: ['task-engine-checklist'] });
  };

  const counts = useMemo(() => {
    const c: Partial<Record<ChecklistFrequencyKind, number>> = {};
    for (const r of rows ?? []) c[r.frequency.kind] = (c[r.frequency.kind] ?? 0) + 1;
    return c;
  }, [rows]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (rows ?? []).filter(
      (r) =>
        (kind === 'all' || r.frequency.kind === kind) &&
        (!groupFilter || (r.groupIds ?? []).includes(groupFilter)) &&
        (!doer || r.doerUserId === doer) &&
        (!status || r.status === status) &&
        (!proof || r.proofType === proof) &&
        (!low || (r.lastFourWeeksPct ?? 0) >= 20) &&
        (!needle ||
          [r.title, r.department ?? '', r.doerName ?? ''].some((v) => v.toLowerCase().includes(needle))),
    );
  }, [rows, kind, groupFilter, doer, status, proof, low, q]);
  const allShown = shown.length > 0 && shown.every((r) => selected.includes(r.id));

  const openAsk = (a: Ask) => {
    setAskDate('');
    setAskUser(null);
    setAskGroups([]);
    // Nothing to ask: do it now.
    if (a.kind === 'one' && (a.action === 'resume' || a.action === 'duplicate')) return void run(a);
    if (a.kind === 'bulk' && a.action === 'resume') return void run(a);
    setAsk(a);
  };

  const run = async (a: Ask) => {
    setBusy(true);
    try {
      const date = askDate || null;
      if (a.kind === 'one') {
        await TaskEngineAdmin.checklistAction(a.row.id, a.action, {
          date,
          ...(a.action === 'handover' && askUser ? { toUserId: askUser } : {}),
        });
        notifications.show({ color: 'success', message: t('checklist.doneToast') });
      } else {
        const res = await TaskEngineAdmin.checklistBulk({
          ids: a.ids,
          action: a.action,
          date,
          ...(askUser ? { toUserId: askUser } : {}),
          ...(a.action === 'groups' ? { groupIds: askGroups } : {}),
        });
        notifications.show({
          color: res.failed.length ? 'warning' : 'success',
          message: t('checklist.bulkDone', { done: res.done, failed: res.failed.length }),
        });
        setSelected([]);
      }
      setAsk(null);
      refresh();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setBusy(false);
    }
  };

  const removeOne = async (r: Checklist) => {
    if (!(await askConfirm(t('checklist.stopConfirm'), { danger: true }))) return;
    try {
      await TaskEngineAdmin.removeChecklist(r.id);
      notifications.show({ color: 'success', message: t('checklist.stopped') });
      refresh();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    }
  };

  const exportCsv = () => {
    const head = ['Task', 'Department', 'Doer', 'When', 'Proof', 'Status', 'Next', '4 weeks not done %'];
    const lines = shown.map((r) =>
      [
        r.title,
        r.department ?? '',
        r.doerName ?? '',
        checklistWhen(t, r.frequency),
        r.proofType,
        r.status,
        r.nextDue?.dueKey ?? '',
        r.lastFourWeeksPct ?? '',
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(','),
    );
    const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'checklists.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const askTitle = ask
    ? t(`checklist.menu.${ask.action}` as TeKey) + (ask.kind === 'bulk' ? ` · ${t('checklist.selected', { n: ask.ids.length })}` : ` · ${ask.row.title}`)
    : '';

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end">
        <Stack gap={2}>
          <Text size="sm" c="dimmed">
            {t('checklist.subtitle')}
          </Text>
          <OpsPageTitle>{t('webWork.ops.checklistMaster')}</OpsPageTitle>
        </Stack>
        <Group gap="xs">
          <Button variant="default" leftSection={<IconDownload size={16} />} onClick={exportCsv} disabled={!shown.length}>
            {t('checklist.exportCsv')}
          </Button>
          {canEdit && (
            <Button
              leftSection={<IconPlus size={16} />}
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              {t('checklist.add')}
            </Button>
          )}
        </Group>
      </Group>

      <Group gap="sm" align="flex-end">
        <TextInput
          placeholder={t('checklist.search')}
          leftSection={<IconSearch size={16} />}
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
          style={{ flex: 1, minWidth: 220 }}
        />
        <Select placeholder={t('checklist.anyDoer')} data={people} value={doer} onChange={setDoer} clearable searchable w={180} />
        <Select
          placeholder={t('checklist.anyStatus')}
          data={(['active', 'paused', 'stopped'] as const).map((s) => ({ value: s, label: t(`checklist.status.${s}` as TeKey) }))}
          value={status}
          onChange={setStatus}
          clearable
          w={150}
        />
        <Select
          placeholder={t('checklist.anyProof')}
          data={(['none', 'photo', 'number'] as const).map((p) => ({ value: p, label: proofLabel(t, p) }))}
          value={proof}
          onChange={setProof}
          clearable
          w={150}
        />
        {(groups?.length ?? 0) > 0 && (
          <Select
            placeholder={t('groups.filterAll')}
            data={groupOptions(groups)}
            value={groupFilter}
            onChange={setGroupFilter}
            clearable
            searchable
            w={200}
          />
        )}
        <Switch label={t('checklist.lowScore')} checked={low} onChange={(e) => setLow(e.currentTarget.checked)} mb={6} />
      </Group>
      <Chip.Group value={kind} onChange={(v) => setKind(v as typeof kind)}>
        <Group gap="xs">
          <Chip value="all">
            {t('myWork.all')} · {rows?.length ?? 0}
          </Chip>
          {frequencyOptions(t).map((o) => (
            <Chip key={o.value} value={o.value}>
              {frequencyLabel(t, o.value)} · {counts[o.value] ?? 0}
            </Chip>
          ))}
        </Group>
      </Chip.Group>

      {canEdit && selected.length > 0 && (
        <Paper withBorder radius="md" p="sm" style={{ position: 'sticky', top: 8, zIndex: 5, background: 'var(--color-bg-card)' }}>
          <Group justify="space-between">
            <Text fw={600} size="sm">
              {t('checklist.selected', { n: selected.length })}
            </Text>
            <Group gap="xs">
              <Button size="xs" variant="light" leftSection={<IconPlayerPause size={14} />} onClick={() => openAsk({ kind: 'bulk', action: 'pause', ids: selected })}>
                {t('checklist.menu.pause')}
              </Button>
              <Button size="xs" variant="light" leftSection={<IconPlayerPlay size={14} />} onClick={() => openAsk({ kind: 'bulk', action: 'resume', ids: selected })}>
                {t('checklist.menu.resume')}
              </Button>
              <Button size="xs" variant="light" leftSection={<IconUserShare size={14} />} onClick={() => openAsk({ kind: 'bulk', action: 'handover', ids: selected })}>
                {t('checklist.menu.handover')}
              </Button>
              {(groups?.length ?? 0) > 0 && (
                <Button size="xs" variant="light" leftSection={<IconUsersGroup size={14} />} onClick={() => openAsk({ kind: 'bulk', action: 'groups', ids: selected })}>
                  {t('checklist.menu.groups')}
                </Button>
              )}
              <Button size="xs" variant="light" leftSection={<IconPlayerStop size={14} />} onClick={() => openAsk({ kind: 'bulk', action: 'stop', ids: selected })}>
                {t('checklist.menu.stop')}
              </Button>
              <Button
                size="xs"
                variant="light"
                color="danger"
                leftSection={<IconTrash size={14} />}
                onClick={() => {
                  void askConfirm(t('checklist.deleteConfirmN', { n: selected.length }), { danger: true }).then(
                    (ok) => { if (ok) void run({ kind: 'bulk', action: 'delete', ids: selected }); },
                  );
                }}
              >
                {t('checklist.menu.delete')}
              </Button>
            </Group>
          </Group>
        </Paper>
      )}

      <Card withBorder radius="md" p={0}>
        {isLoading ? (
          <Center h={160}>
            <Loader />
          </Center>
        ) : !shown.length ? (
          <Text c="dimmed" ta="center" py="xl">
            {t('checklist.empty')}
          </Text>
        ) : (
          <ScrollArea>
            <Table highlightOnHover verticalSpacing="sm" miw={900}>
              <Table.Thead>
                <Table.Tr>
                  {canEdit && (
                    <Table.Th w={36}>
                      <Checkbox
                        checked={allShown}
                        indeterminate={!allShown && shown.some((r) => selected.includes(r.id))}
                        onChange={(e) => {
                          const on = e.currentTarget.checked;
                          setSelected((s) =>
                            on ? [...new Set([...s, ...shown.map((r) => r.id)])] : s.filter((id) => !shown.some((r) => r.id === id)),
                          );
                        }}
                        aria-label="all"
                      />
                    </Table.Th>
                  )}
                  <Table.Th>{t('checklist.colTask')}</Table.Th>
                  <Table.Th>{t('checklist.colDoer')}</Table.Th>
                  <Table.Th>{t('checklist.colWhen')}</Table.Th>
                  <Table.Th>{t('checklist.colProof')}</Table.Th>
                  <Table.Th>{t('checklist.colStatus')}</Table.Th>
                  <Table.Th>{t('checklist.colNext')}</Table.Th>
                  <Table.Th>{t('checklist.colLast4')}</Table.Th>
                  <Table.Th w={44} />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {shown.map((r) => (
                  <Table.Tr key={r.id} onClick={() => setDetailId(r.id)} style={{ cursor: 'pointer' }}>
                    {canEdit && (
                      <Table.Td onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={selected.includes(r.id)}
                          onChange={(e) => {
                            const on = e.currentTarget.checked;
                            setSelected((s) => (on ? [...s, r.id] : s.filter((x) => x !== r.id)));
                          }}
                          aria-label={r.title}
                        />
                      </Table.Td>
                    )}
                    <Table.Td>
                      <Text fw={600} size="sm">
                        {r.title}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {[r.department, frequencyLabel(t, r.frequency.kind)].filter(Boolean).join(' · ')}
                      </Text>
                      <GroupBadges ids={r.groupIds} groups={groups} />
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{r.doerName ?? '—'}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{checklistWhen(t, r.frequency)}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" c="dimmed">
                        {proofLabel(t, r.proofType)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Badge size="sm" variant="light" color={STATUS_COLOR[r.status]}>
                        {t(`checklist.status.${r.status}` as TeKey)}
                      </Badge>
                      {r.status === 'paused' && r.pausedUntil && (
                        <Text size="xs" c="dimmed">
                          {t('checklist.pausedTill', { date: dayLabel(locale, r.pausedUntil) })}
                        </Text>
                      )}
                      {r.status !== 'stopped' && r.endsOn && (
                        <Text size="xs" c="dimmed">
                          {t('checklist.endsOnShort', { date: dayLabel(locale, r.endsOn) })}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{r.nextDue ? `${dayLabel(locale, r.nextDue.dueKey)} · ${r.nextDue.time}` : '—'}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" ff="monospace" c={(r.lastFourWeeksPct ?? 0) >= 20 ? 'danger' : undefined}>
                        {pctText(r.lastFourWeeksPct)}
                      </Text>
                    </Table.Td>
                    <Table.Td onClick={(e) => e.stopPropagation()}>
                      <Menu position="bottom-end" withinPortal>
                        <Menu.Target>
                          <ActionIcon variant="subtle" aria-label="actions">
                            <IconDots size={18} />
                          </ActionIcon>
                        </Menu.Target>
                        <Menu.Dropdown>
                          <Menu.Item leftSection={<IconEye size={14} />} onClick={() => setDetailId(r.id)}>
                            {t('checklist.menu.details')}
                          </Menu.Item>
                          {canEdit && (
                            <>
                              <Menu.Item
                                leftSection={<IconPencil size={14} />}
                                onClick={() => {
                                  setEditing(r);
                                  setFormOpen(true);
                                }}
                              >
                                {t('checklist.menu.edit')}
                              </Menu.Item>
                              {r.status === 'active' ? (
                                <Menu.Item leftSection={<IconPlayerPause size={14} />} onClick={() => openAsk({ kind: 'one', action: 'pause', row: r })}>
                                  {t('checklist.menu.pause')}
                                </Menu.Item>
                              ) : (
                                <Menu.Item leftSection={<IconPlayerPlay size={14} />} onClick={() => openAsk({ kind: 'one', action: 'resume', row: r })}>
                                  {t('checklist.menu.resume')}
                                </Menu.Item>
                              )}
                              <Menu.Item leftSection={<IconPlayerSkipForward size={14} />} onClick={() => openAsk({ kind: 'one', action: 'skip', row: r })}>
                                {t('checklist.menu.skip')}
                              </Menu.Item>
                              <Menu.Item leftSection={<IconUserShare size={14} />} onClick={() => openAsk({ kind: 'one', action: 'handover', row: r })}>
                                {t('checklist.menu.handover')}
                              </Menu.Item>
                              <Menu.Item leftSection={<IconCopy size={14} />} onClick={() => openAsk({ kind: 'one', action: 'duplicate', row: r })}>
                                {t('checklist.menu.duplicate')}
                              </Menu.Item>
                              <Menu.Item leftSection={<IconPlayerStop size={14} />} onClick={() => openAsk({ kind: 'one', action: 'stop', row: r })}>
                                {t('checklist.menu.stop')}
                              </Menu.Item>
                              <Menu.Divider />
                              <Menu.Item color="danger" leftSection={<IconTrash size={14} />} onClick={() => void removeOne(r)}>
                                {t('checklist.menu.delete')}
                              </Menu.Item>
                            </>
                          )}
                        </Menu.Dropdown>
                      </Menu>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
      </Card>

      <Modal opened={!!ask} onClose={() => setAsk(null)} title={askTitle} centered>
        {ask && (
          <Stack>
            {ask.action === 'handover' && (
              <Select label={t('checklist.handoverTo')} data={people} value={askUser} onChange={setAskUser} searchable />
            )}
            {ask.action === 'groups' && (
              <MultiSelect label={t('chain.groups')} data={groupOptions(groups)} value={askGroups} onChange={setAskGroups} searchable clearable />
            )}
            {ask.action !== 'groups' && (
              <TextInput
                type="date"
                label={
                  ask.action === 'pause'
                    ? t('checklist.pauseUntil')
                    : ask.action === 'stop'
                      ? t('checklist.lastDay')
                      : ask.action === 'skip'
                        ? t('checklist.skipDay')
                        : t('checklist.handoverFrom')
                }
                value={askDate}
                onChange={(e) => setAskDate(e.currentTarget.value)}
              />
            )}
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setAsk(null)}>
                {t('common.cancel')}
              </Button>
              <Button loading={busy} disabled={ask.action === 'handover' && !askUser} onClick={() => void run(ask)}>
                {t('checklist.apply')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <ChecklistForm
        opened={formOpen}
        editing={editing}
        people={people}
        groups={groups}
        onClose={() => setFormOpen(false)}
        onSaved={refresh}
      />
      <ChecklistDetail id={detailId} onClose={() => setDetailId(null)} />
    </Stack>
  );
}
