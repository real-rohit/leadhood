'use client';

import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Drawer, Group, Loader, Modal, NumberInput, SegmentedControl, Select, SimpleGrid, Stack, Tabs, Text, Textarea, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconArrowBackUp, IconPlayerPause, IconPlayerPlay, IconShieldCheck, IconTrash, IconX } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { agoLabel } from '@/components/assistant/brain/brainFormat';
import { useMotionMs } from '@/components/assistant/motion';
import { AiEmployeesService, EMPLOYEE_KEYS, type AiEmployee } from '@/services/ai-employees.service';
import { AiEmployeesV2Service, V2_KEYS, type JournalGroup, type MemoryRow, type V2Summary } from '@/services/ai-employees-v2.service';
import { readableApiErrorMessage } from '@/utils/api';
import { EmployeeAvatar } from '../EmployeeAvatar';
import { ApprovalsInbox } from './ApprovalsInbox';
import { GrantMatrix } from './GrantMatrix';
import { GrowthCards } from './GrowthCards';
import { daysLeft, textOf, toolLabel } from './v2Util';
import { useCreditText } from '@/utils/ai-credits-rate';
import { CreditCapInput } from '@/components/billing/CreditCapInput';

type Props = { employee: AiEmployee | null; summary: V2Summary | null; opened: boolean; onClose: () => void; isOwner: boolean; canManage: boolean; /** Tab shown when it opens (default Powers), e.g. 'diary'. */ initialTab?: string };

const Spinner = () => (
  <Group justify="center" py="md">
    <Loader size="sm" type="dots" />
  </Group>
);
const Err = ({ error }: { error: unknown }) => <Alert color="danger">{readableApiErrorMessage(error)}</Alert>;
const GROUP_COLOR: Record<JournalGroup, string> = { done: 'success', held: 'warning', blocked: 'neutral', denied: 'danger', would_do: 'info', other: 'neutral' };

/** A grant_change row written by the auto-demotion (cause "demoted:<tool>"): the tool, else null. */
function demotedTool(kind: string, result: { params?: Record<string, unknown> } | null): string | null {
  const cause = result?.params?.cause;
  return kind === 'grant_change' && typeof cause === 'string' && cause.startsWith('demoted:') ? cause.slice(8) : null;
}

function useFail() {
  return (err: unknown) => notifications.show({ color: 'danger', message: readableApiErrorMessage(err) });
}

/** One AI employee, v2 (plan §2 "Tabs"): Powers · Probation · Timeline · Diary · Schedule · Memory · Budget · Wakes on · Approvals. */
export function EmployeeDetailDrawer({ employee, summary, opened, onClose, isOwner, canManage, initialTab = 'powers' }: Props) {
  const { t } = useT();
  const qc = useQueryClient();
  const ms = useMotionMs('standard');
  const fail = useFail();
  const [tab, setTab] = useState<string | null>('powers');
  useEffect(() => {
    if (opened) setTab(initialTab);
  }, [opened, initialTab, employee?.id]);
  const toggle = useMutation({
    mutationFn: () => (employee?.status === 'paused' ? AiEmployeesService.resume(employee.id) : AiEmployeesV2Service.stopAll(employee?.id).then(() => AiEmployeesService.pause(employee!.id))),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: EMPLOYEE_KEYS.list });
      void qc.invalidateQueries({ queryKey: ['ai-employees-v2'] });
      onClose();
    },
    onError: fail,
  });
  if (!employee) return null;
  const id = employee.id;
  return (
    <Drawer opened={opened} onClose={onClose} position="right" size="xl" transitionProps={{ duration: ms }} title={
      <Group gap="sm" wrap="nowrap">
        <EmployeeAvatar avatar={employee.avatar} size={32} paused={employee.status === 'paused'} />
        <div>
          <Text fw={600}>{employee.name}</Text>
          <Group gap={6}>
            {summary?.phase === 'shadow' ? (
              <Badge size="xs" color="info" variant="light">
                {t('webEmployeesV2.phase.shadow', { n: daysLeft(summary.shadowUntil) })}
              </Badge>
            ) : summary?.phase === 'live' ? (
              <Badge size="xs" color="success" variant="light">
                {t('webEmployeesV2.phase.live')}
              </Badge>
            ) : null}
            {summary?.preset ? (
              <Badge size="xs" variant="outline">
                {t(`webEmployeesV2.preset.${summary.preset}` as AppKey)}
              </Badge>
            ) : null}
          </Group>
        </div>
      </Group>
    }>
      <Stack gap="md">
        <Group justify="flex-end">
          <Button size="compact-sm" variant="default" leftSection={employee.status === 'paused' ? <IconPlayerPlay size={14} /> : <IconPlayerPause size={14} />} loading={toggle.isPending} onClick={() => toggle.mutate()}>
            {t(employee.status === 'paused' ? 'webEmployees.action.resume' : 'webEmployees.action.pause')}
          </Button>
        </Group>
        <Tabs value={tab} onChange={setTab} keepMounted={false}>
          <Tabs.List>
            {(['powers', 'probation', 'timeline', 'diary', 'schedule', 'memory', 'budget', 'wakes', 'approvals'] as const).map((k) => (
              <Tabs.Tab key={k} value={k}>
                {t(`webEmployeesV2.tab.${k}` as AppKey)}
                {k === 'approvals' && summary?.pendingHolds ? ` (${summary.pendingHolds})` : ''}
              </Tabs.Tab>
            ))}
          </Tabs.List>
          <Tabs.Panel value="powers" pt="md">
            <GrantMatrix employeeId={id} isOwner={isOwner} canManage={canManage} />
          </Tabs.Panel>
          <Tabs.Panel value="probation" pt="md">
            <ProbationTab id={id} isOwner={isOwner} />
          </Tabs.Panel>
          <Tabs.Panel value="timeline" pt="md">
            <TimelineTab id={id} />
          </Tabs.Panel>
          <Tabs.Panel value="diary" pt="md">
            <DiaryTab id={id} />
          </Tabs.Panel>
          <Tabs.Panel value="schedule" pt="md">
            <ScheduleTab id={id} />
          </Tabs.Panel>
          <Tabs.Panel value="memory" pt="md">
            <MemoryTab id={id} isOwner={isOwner} canManage={canManage} />
          </Tabs.Panel>
          <Tabs.Panel value="budget" pt="md">
            <BudgetTab id={id} isOwner={isOwner} />
          </Tabs.Panel>
          <Tabs.Panel value="wakes" pt="md">
            <WakesTab id={id} canManage={canManage} />
          </Tabs.Panel>
          <Tabs.Panel value="approvals" pt="md">
            <Stack gap="md">
              <GrowthCards employeeId={id} isOwner={isOwner} />
              <ApprovalsInbox employeeId={id} compact />
            </Stack>
          </Tabs.Panel>
        </Tabs>
      </Stack>
    </Drawer>
  );
}

/* ---------- Probation: shadow "would do", Make live / Another week ---------- */

/** Presets an old (v1) employee may move to; Act like me only through the hire wizard. */
function ProbationTab({ id, isOwner }: { id: string; isOwner: boolean }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const fail = useFail();
  const q = useQuery({ queryKey: V2_KEYS.probation(id), queryFn: () => AiEmployeesV2Service.probation(id) });
  const would = useQuery({ queryKey: V2_KEYS.journal(id, 'would_do'), queryFn: () => AiEmployeesV2Service.journal(id, { kind: 'would_do' }) });
  const done = () => {
    void qc.invalidateQueries({ queryKey: V2_KEYS.probation(id) });
    void qc.invalidateQueries({ queryKey: V2_KEYS.summaries });
  };
  const live = useMutation({ mutationFn: () => AiEmployeesV2Service.makeLive(id), onSuccess: done, onError: fail });
  const extend = useMutation({ mutationFn: () => AiEmployeesV2Service.extendProbation(id), onSuccess: done, onError: fail });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <Err error={q.error} />;
  const p = q.data;
  return (
    <Stack gap="md">
      <Card withBorder radius="md" padding="md">
        <Text size="sm" fw={600}>
          {p.phase === 'live' ? t('webEmployeesV2.phase.live') : t('webEmployeesV2.phase.shadow', { n: daysLeft(p.shadowUntil) })}
        </Text>
        <Text size="sm" c="dimmed">
          {t('webEmployeesV2.probation.help', { days: p.shadowDays })}
        </Text>
        <SimpleGrid cols={3} mt="sm">
          <Stat label={t('webEmployeesV2.probation.wouldDo')} value={p.wouldDoSoFar} />
          <Stat label={t('webEmployeesV2.probation.refused')} value={p.deniedSoFar} />
          <Stat label={t('webEmployeesV2.probation.flags')} value={p.flagsSoFar} />
        </SimpleGrid>
        {p.result ? (
          <Alert mt="sm" color={p.result.failed ? 'danger' : 'info'}>
            {t('webEmployeesV2.probation.score', { matches: p.result.matches, total: p.result.total })}
            {p.result.failed ? ` · ${t('webEmployeesV2.probation.failed')}` : ''}
          </Alert>
        ) : null}
        {isOwner ? (
          <Group mt="sm" gap="sm">
            {p.phase === 'shadow' ? (
              <Button size="compact-sm" loading={live.isPending} onClick={() => live.mutate()}>
                {t('webEmployeesV2.probation.makeLive')}
              </Button>
            ) : null}
            <Button size="compact-sm" variant="default" loading={extend.isPending} onClick={() => extend.mutate()}>
              {t('webEmployeesV2.probation.extend')}
            </Button>
          </Group>
        ) : null}
      </Card>
      <Text size="sm" fw={600}>
        {t('webEmployeesV2.probation.wouldList')}
      </Text>
      {would.isLoading ? (
        <Spinner />
      ) : !would.data?.rows.length ? (
        <Text size="sm" c="dimmed">
          {t('webEmployeesV2.probation.none')}
        </Text>
      ) : (
        would.data.rows.map((r) => (
          <Group key={r.id} justify="space-between" className="vq-emp-list" wrap="nowrap">
            <Text size="sm">
              {toolLabel(r.tool)}
              {r.leadName ? ` · ${r.leadName}` : ''}
            </Text>
            <Text size="xs" c="dimmed">
              {agoLabel(r.createdAt, locale, t)}
            </Text>
          </Group>
        ))
      )}
    </Stack>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <Text size="lg" fw={700}>
        {value}
      </Text>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
    </div>
  );
}

/* ---------- Timeline from the journal: done · held · blocked · denied ---------- */

const FILTERS: Record<string, string> = { all: '', done: 'write', held: 'hold', blocked: 'deny', would_do: 'would_do,suggest' };

function TimelineTab({ id }: { id: string }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const fail = useFail();
  const [filter, setFilter] = useState('all');
  const q = useInfiniteQuery({
    queryKey: V2_KEYS.journal(id, filter),
    queryFn: ({ pageParam }) => AiEmployeesV2Service.journal(id, { kind: FILTERS[filter] || undefined, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const undo = useMutation({
    mutationFn: (rowId: string) => AiEmployeesV2Service.undoRow(rowId),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webEmployeesV2.undo.done') });
      void qc.invalidateQueries({ queryKey: ['ai-employees-v2', 'journal', id] });
    },
    onError: fail,
  });
  const rows = (q.data?.pages ?? []).flatMap((p) => p.rows);
  return (
    <Stack gap="sm">
      <SegmentedControl size="xs" value={filter} onChange={setFilter} data={Object.keys(FILTERS).map((k) => ({ value: k, label: t(`webEmployeesV2.group.${k}` as AppKey) }))} />
      {q.isLoading ? (
        <Spinner />
      ) : q.isError ? (
        <Err error={q.error} />
      ) : !rows.length ? (
        <Text size="sm" c="dimmed">
          {t('webEmployeesV2.timeline.empty')}
        </Text>
      ) : (
        rows.map((r) => (
          <Group key={r.id} justify="space-between" className="vq-emp-list" wrap="nowrap" align="flex-start">
            <Stack gap={2}>
              <Group gap={6}>
                <Badge size="xs" variant="light" color={GROUP_COLOR[r.group]}>
                  {t(`webEmployeesV2.group.${r.group}` as AppKey)}
                </Badge>
                <Text size="sm">
                  {toolLabel(r.tool) || t(`webEmployeesV2.kind.${r.kind}` as AppKey)}
                  {r.leadName ? ` · ${r.leadName}` : ''}
                </Text>
              </Group>
              {r.result ? (
                <Text size="xs" c="dimmed">
                  {demotedTool(r.kind, r.result) ? t('webEmployeesV2.timeline.demoted', { tool: toolLabel(demotedTool(r.kind, r.result)) }) : textOf(t, r.result)}
                </Text>
              ) : null}
              <Text size="xs" c="dimmed">
                {agoLabel(r.createdAt, locale, t)}
                {r.tier != null ? ` · T${r.tier}` : ''}
                {r.undone ? ` · ${t('webEmployeesV2.undo.undone')}` : ''}
              </Text>
            </Stack>
            {r.undoable ? (
              <Button size="compact-xs" variant="subtle" leftSection={<IconArrowBackUp size={12} />} loading={undo.isPending && undo.variables === r.id} onClick={() => undo.mutate(r.id)}>
                {t('webEmployeesV2.undo')}
              </Button>
            ) : null}
          </Group>
        ))
      )}
      {q.hasNextPage ? (
        <Button variant="subtle" size="compact-sm" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {t('webEmployeesV2.more')}
        </Button>
      ) : null}
    </Stack>
  );
}

/* ---------- Diary (system written) ---------- */

function DiaryTab({ id }: { id: string }) {
  const { t, locale } = useT();
  const { spent: creditSpent } = useCreditText();
  const qc = useQueryClient();
  const fail = useFail();
  const [date, setDate] = useState('');
  const q = useQuery({ queryKey: V2_KEYS.diary(id, date || 'today'), queryFn: () => AiEmployeesV2Service.diary(id, date || undefined) });
  const undo = useMutation({
    mutationFn: (x: { rowId?: string | null; runId?: string | null }) => (x.rowId ? AiEmployeesV2Service.undoRow(x.rowId) : AiEmployeesV2Service.undoRun(String(x.runId))),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webEmployeesV2.undo.done') });
      void qc.invalidateQueries({ queryKey: ['ai-employees-v2', 'diary', id] });
    },
    onError: fail,
  });
  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <TextInput type="date" size="xs" value={date} onChange={(e) => setDate(e.currentTarget.value)} aria-label={t('webEmployeesV2.diary.date')} />
        {q.data ? (
          <Text size="sm" c="dimmed">
            {t('webEmployeesV2.diary.spent', { amount: creditSpent(q.data.spentUsd) })}
          </Text>
        ) : null}
      </Group>
      {q.isLoading ? (
        <Spinner />
      ) : q.isError || !q.data ? (
        <Err error={q.error} />
      ) : !q.data.items.length ? (
        <Text size="sm" c="dimmed">
          {t('webEmployeesV2.diary.empty')}
        </Text>
      ) : (
        (['problems', 'held', 'done'] as const).map((section) => {
          const items = q.data.items.filter((i) => i.section === section);
          if (!items.length) return null;
          return (
            <Stack key={section} gap={4}>
              <Text size="sm" fw={600}>
                {t(`webEmployeesV2.diary.${section}` as AppKey)} ({items.length})
              </Text>
              {items.map((it, i) => (
                <Group key={`${it.at}-${i}`} justify="space-between" className="vq-emp-list" wrap="nowrap">
                  <Text size="sm">{textOf(t, it, it.kind)}</Text>
                  <Group gap={6} wrap="nowrap">
                    <Text size="xs" c="dimmed">
                      {new Date(it.at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
                    </Text>
                    {it.undoable ? (
                      <Button size="compact-xs" variant="subtle" leftSection={<IconArrowBackUp size={12} />} onClick={() => undo.mutate({ rowId: it.journalId, runId: it.runId })}>
                        {t('webEmployeesV2.undo')}
                      </Button>
                    ) : null}
                  </Group>
                </Group>
              ))}
            </Stack>
          );
        })
      )}
    </Stack>
  );
}

/* ---------- Schedule: wake-ups it set for itself ---------- */

function ScheduleTab({ id }: { id: string }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const fail = useFail();
  const q = useQuery({ queryKey: V2_KEYS.wakeups(id), queryFn: () => AiEmployeesV2Service.wakeups(id) });
  const cancel = useMutation({ mutationFn: (wid: string) => AiEmployeesV2Service.cancelWakeup(wid), onSuccess: () => void qc.invalidateQueries({ queryKey: V2_KEYS.wakeups(id) }), onError: fail });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Err error={q.error} />;
  const list = q.data?.wakeups ?? [];
  if (!list.length)
    return (
      <Text size="sm" c="dimmed">
        {t('webEmployeesV2.schedule.empty')}
      </Text>
    );
  return (
    <Stack gap={4}>
      {list.map((w) => (
        <Group key={w.id} justify="space-between" className="vq-emp-list" wrap="nowrap">
          <div>
            <Text size="sm">{w.instruction}</Text>
            <Text size="xs" c="dimmed">
              {new Date(w.at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })} · {w.status}
            </Text>
          </div>
          {w.status === 'open' ? (
            <Button size="compact-xs" variant="subtle" color="danger" leftSection={<IconX size={12} />} loading={cancel.isPending && cancel.variables === w.id} onClick={() => cancel.mutate(w.id)}>
              {t('webEmployees.cancel')}
            </Button>
          ) : null}
        </Group>
      ))}
    </Stack>
  );
}

/* ---------- Memory: edit, restore, "Trust this" ---------- */

function MemoryTab({ id, isOwner, canManage }: { id: string; isOwner: boolean; canManage: boolean }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const fail = useFail();
  const ms = useMotionMs('standard');
  const [editing, setEditing] = useState<MemoryRow | null>(null);
  const [text, setText] = useState('');
  const [history, setHistory] = useState<MemoryRow | null>(null);
  const q = useQuery({ queryKey: V2_KEYS.memory(id), queryFn: () => AiEmployeesV2Service.memory(id) });
  const versions = useQuery({ queryKey: ['ai-employees-v2', 'memory-versions', history?.id], queryFn: () => AiEmployeesV2Service.memoryVersions(String(history?.id)), enabled: Boolean(history) });
  const refresh = () => void qc.invalidateQueries({ queryKey: V2_KEYS.memory(id) });
  const save = useMutation({ mutationFn: () => AiEmployeesV2Service.updateMemory(String(editing?.id), text), onSuccess: () => { setEditing(null); refresh(); }, onError: fail });
  const del = useMutation({ mutationFn: (mid: string) => AiEmployeesV2Service.deleteMemory(mid), onSuccess: refresh, onError: fail });
  const trust = useMutation({ mutationFn: (mid: string) => AiEmployeesV2Service.trustMemory(mid), onSuccess: refresh, onError: fail });
  const restore = useMutation({ mutationFn: (v: number) => AiEmployeesV2Service.restoreMemory(String(history?.id), v), onSuccess: () => { setHistory(null); refresh(); }, onError: fail });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Err error={q.error} />;
  const rows = q.data?.memory ?? [];
  return (
    <Stack gap="sm">
      {!rows.length ? (
        <Text size="sm" c="dimmed">
          {t('webEmployeesV2.memory.empty')}
        </Text>
      ) : (
        rows.map((r) => (
          <Card key={r.id} withBorder radius="md" padding="sm">
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <Stack gap={2}>
                <Group gap={6}>
                  <Badge size="xs" variant="light">
                    {t(`webEmployeesV2.memory.layer.${r.layer}` as AppKey)}
                  </Badge>
                  <Badge size="xs" variant="light" color={r.trusted ? 'success' : 'warning'}>
                    {t(r.trusted ? 'webEmployeesV2.memory.trusted' : 'webEmployeesV2.memory.untrusted')}
                  </Badge>
                  <Text size="xs" c="dimmed">
                    {t(`webEmployeesV2.memory.from.${r.provenance}` as AppKey)} · v{r.version} · {agoLabel(r.updatedAt, locale, t)}
                  </Text>
                </Group>
                <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                  {r.text}
                </Text>
              </Stack>
            </Group>
            {canManage ? (
              <Group gap={4} mt="xs" justify="flex-end">
                {isOwner && !r.trusted ? (
                  <Button size="compact-xs" variant="light" leftSection={<IconShieldCheck size={12} />} loading={trust.isPending && trust.variables === r.id} onClick={() => trust.mutate(r.id)}>
                    {t('webEmployeesV2.memory.trust')}
                  </Button>
                ) : null}
                <Button size="compact-xs" variant="subtle" onClick={() => { setEditing(r); setText(r.text); }}>
                  {t('webEmployees.action.edit')}
                </Button>
                {r.version > 1 ? (
                  <Button size="compact-xs" variant="subtle" onClick={() => setHistory(r)}>
                    {t('webEmployeesV2.memory.versions')}
                  </Button>
                ) : null}
                <Button size="compact-xs" variant="subtle" color="danger" leftSection={<IconTrash size={12} />} loading={del.isPending && del.variables === r.id} onClick={() => del.mutate(r.id)}>
                  {t('webEmployeesV2.memory.forget')}
                </Button>
              </Group>
            ) : null}
          </Card>
        ))
      )}
      <Modal opened={Boolean(editing)} onClose={() => setEditing(null)} title={t('webEmployeesV2.memory.edit')} transitionProps={{ duration: ms }}>
        <Stack gap="sm">
          <Textarea value={text} onChange={(e) => setText(e.currentTarget.value)} autosize minRows={3} maxLength={4000} />
          <Group justify="flex-end">
            <Button disabled={!text.trim()} loading={save.isPending} onClick={() => save.mutate()}>
              {t('webEmployeesV2.save')}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Modal opened={Boolean(history)} onClose={() => setHistory(null)} title={t('webEmployeesV2.memory.versions')} transitionProps={{ duration: ms }}>
        <Stack gap="xs">
          {versions.isLoading ? <Spinner /> : null}
          {(versions.data?.versions ?? []).map((v) => (
            <Group key={v.version} justify="space-between" className="vq-emp-list" wrap="nowrap">
              <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                v{v.version}: {v.text}
              </Text>
              <Button size="compact-xs" variant="light" loading={restore.isPending && restore.variables === v.version} onClick={() => restore.mutate(v.version)}>
                {t('webEmployeesV2.memory.restore')}
              </Button>
            </Group>
          ))}
        </Stack>
      </Modal>
    </Stack>
  );
}

/* ---------- Budget in rupees ---------- */

function BudgetTab({ id, isOwner }: { id: string; isOwner: boolean }) {
  const { t } = useT();
  const { spent: creditSpent, cap: creditCap } = useCreditText();
  const qc = useQueryClient();
  const fail = useFail();
  const q = useQuery({ queryKey: V2_KEYS.budget(id), queryFn: () => AiEmployeesV2Service.budget(id) });
  /** The new daily limit in USD (the server's unit); people type credits. */
  const [limit, setLimit] = useState<number | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [evo, setEvo] = useState<number | ''>('');
  const save = useMutation({
    mutationFn: () =>
      AiEmployeesV2Service.updateBudget(id, {
        ...(limit !== '' ? { dailyBudgetUsd: Number(limit) } : {}),
        ...(from && to ? { quietHours: { from, to } } : {}),
        ...(evo !== '' ? { perEmployeePerDayEvolution: Number(evo) } : {}),
      }),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webEmployees.saved') });
      setLimit('');
      setFrom('');
      setTo('');
      setEvo('');
      void qc.invalidateQueries({ queryKey: V2_KEYS.budget(id) });
    },
    onError: fail,
  });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <Err error={q.error} />;
  const b = q.data;
  return (
    <Stack gap="md">
      <SimpleGrid cols={3}>
        <Stat label={t('webEmployeesV2.budget.today')} value={creditSpent(b.spentTodayUsd)} />
        <Stat label={t('webEmployeesV2.budget.week')} value={creditSpent(b.spentWeekUsd)} />
        <Stat label={t('webEmployeesV2.budget.limit')} value={creditCap(b.limitUsd)} />
      </SimpleGrid>
      <Text size="xs" c="dimmed">
        {t('webEmployeesV2.budget.caps', { from: b.quietHours.from, to: b.quietHours.to, n: b.perEmployeePerDay, evo: b.perEmployeePerDayEvolution })}
      </Text>
      {isOwner ? (
        <Card withBorder radius="md" padding="md">
          <Stack gap="sm">
            <CreditCapInput label={t('webEmployeesV2.budget.setLimit', { max: creditCap(b.maxDailyUsd ?? 0) })} maxUsd={b.maxDailyUsd} placeholder={creditCap(b.limitUsd)} usd={limit} onUsdChange={(v) => setLimit(v === null ? '' : v)} />
            <Group grow>
              <TextInput type="time" label={t('webEmployeesV2.budget.quietFrom')} placeholder={b.quietHours.from} value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
              <TextInput type="time" label={t('webEmployeesV2.budget.quietTo')} placeholder={b.quietHours.to} value={to} onChange={(e) => setTo(e.currentTarget.value)} />
            </Group>
            <NumberInput label={t('webEmployeesV2.budget.evolution')} min={0} max={200} placeholder={String(b.perEmployeePerDayEvolution)} value={evo} onChange={(v) => setEvo(v === '' ? '' : Number(v))} />
            <Text size="xs" c="dimmed">
              {t('webEmployeesV2.budget.orgNote')}
            </Text>
            <Group justify="flex-end">
              <Button disabled={limit === '' && !(from && to) && evo === ''} loading={save.isPending} onClick={() => save.mutate()}>
                {t('webEmployeesV2.save')}
              </Button>
            </Group>
          </Stack>
        </Card>
      ) : null}
    </Stack>
  );
}

/* ---------- Wakes on ("Wakes up when…", WS3 API): live only after a test on the last 7 days ---------- */

function WakesTab({ id, canManage }: { id: string; canManage: boolean }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const fail = useFail();
  const [eventType, setEventType] = useState<string | null>(null);
  const [instruction, setInstruction] = useState('');
  const q = useQuery({ queryKey: V2_KEYS.subscriptions(id), queryFn: () => AiEmployeesV2Service.subscriptions(id), retry: false });
  const stats = useQuery({ queryKey: [...V2_KEYS.subscriptions(id), 'stats'], queryFn: () => AiEmployeesV2Service.subscriptionStats(id), retry: false });
  const types = useQuery({ queryKey: V2_KEYS.eventTypes, queryFn: () => AiEmployeesV2Service.eventTypes(), retry: false, staleTime: 10 * 60_000, enabled: canManage });
  const refresh = () => void qc.invalidateQueries({ queryKey: V2_KEYS.subscriptions(id) });
  const create = useMutation({ mutationFn: () => AiEmployeesV2Service.createSubscription(id, { eventType: String(eventType), instruction: instruction.trim() }), onSuccess: () => { setEventType(null); setInstruction(''); refresh(); }, onError: fail });
  const test = useMutation({ mutationFn: (subId: string) => AiEmployeesV2Service.testSubscription(subId), onSuccess: () => { notifications.show({ color: 'success', message: t('webEmployeesV2.wakes.tested') }); refresh(); }, onError: fail });
  const status = useMutation({ mutationFn: (x: { subId: string; live: boolean }) => AiEmployeesV2Service.setSubscriptionStatus(x.subId, x.live), onSuccess: refresh, onError: fail });
  const del = useMutation({ mutationFn: (subId: string) => AiEmployeesV2Service.deleteSubscription(subId), onSuccess: refresh, onError: fail });
  if (q.isLoading) return <Spinner />;
  if (q.isError)
    return (
      <Alert color="info" variant="light">
        {t('webEmployeesV2.wakes.soon')}
      </Alert>
    );
  const list = q.data?.subscriptions ?? [];
  const typeLabel = (type: string) => {
    const key = `webEmployeesV2.event.${type.replace(/\./g, '_')}` as AppKey;
    const label = t(key);
    return label === key ? type : label;
  };
  return (
    <Stack gap="sm">
      {!list.length ? (
        <Text size="sm" c="dimmed">
          {t('webEmployeesV2.wakes.empty')}
        </Text>
      ) : (
        list.map((s) => {
          const st = stats.data?.stats[s.id];
          return (
            <Card key={s.id} withBorder radius="md" padding="sm">
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <div>
                  <Text size="sm" fw={600}>
                    {typeLabel(s.eventType)}
                  </Text>
                  {s.instruction ? <Text size="sm">{s.instruction}</Text> : null}
                  <Text size="xs" c="dimmed">
                    {t('webEmployeesV2.wakes.line', { last: st?.lastFiredAt ? agoLabel(st.lastFiredAt, locale, t) : t('webEmployees.card.neverRan'), runs: st?.runsToday ?? 0, cost: st?.costTodayCredits != null ? t('webAiCredits.credits', { n: st.costTodayCredits.toLocaleString('en-IN') }) : '…' })}
                  </Text>
                  {s.replaySummary ? (
                    <Text size="xs" c="dimmed">
                      {t('webEmployeesV2.wakes.replay', { would: s.replaySummary.wouldRun, seen: s.replaySummary.eventsSeen })}
                    </Text>
                  ) : null}
                </div>
                <Badge size="xs" variant="light" color={s.status === 'live' ? 'success' : s.status === 'paused' ? 'warning' : 'neutral'}>
                  {t(`webEmployeesV2.wakes.status.${s.status}` as AppKey)}
                </Badge>
              </Group>
              {canManage ? (
                <Group gap={4} mt="xs" justify="flex-end">
                  <Button size="compact-xs" variant="subtle" loading={test.isPending && test.variables === s.id} onClick={() => test.mutate(s.id)}>
                    {t('webEmployeesV2.wakes.test')}
                  </Button>
                  {s.status === 'live' ? (
                    <Button size="compact-xs" variant="subtle" onClick={() => status.mutate({ subId: s.id, live: false })}>
                      {t('webEmployees.action.pause')}
                    </Button>
                  ) : (
                    <Button size="compact-xs" variant="light" disabled={!s.replayedAt} title={s.replayedAt ? undefined : t('webEmployeesV2.wakes.needsTest')} onClick={() => status.mutate({ subId: s.id, live: true })}>
                      {t('webEmployeesV2.wakes.goLive')}
                    </Button>
                  )}
                  <Button size="compact-xs" variant="subtle" color="danger" leftSection={<IconTrash size={12} />} loading={del.isPending && del.variables === s.id} onClick={() => del.mutate(s.id)}>
                    {t('webEmployeesV2.powers.remove')}
                  </Button>
                </Group>
              ) : null}
            </Card>
          );
        })
      )}
      {canManage ? (
        <Card withBorder radius="md" padding="sm">
          <Stack gap="xs">
            <Text size="sm" fw={600}>
              {t('webEmployeesV2.wakes.add')}
            </Text>
            <Select
              size="xs"
              placeholder={t('webEmployeesV2.wakes.pick')}
              data={(types.data?.eventTypes ?? []).filter((e) => e.emitted).map((e) => ({ value: e.type, label: typeLabel(e.type) }))}
              value={eventType}
              onChange={setEventType}
            />
            <Textarea size="xs" placeholder={t('webEmployeesV2.wakes.instruction')} value={instruction} onChange={(e) => setInstruction(e.currentTarget.value)} autosize minRows={2} maxLength={1000} />
            <Group justify="flex-end">
              <Button size="compact-sm" disabled={!eventType} loading={create.isPending} onClick={() => create.mutate()}>
                {t('webEmployeesV2.wakes.save')}
              </Button>
            </Group>
          </Stack>
        </Card>
      ) : null}
    </Stack>
  );
}
