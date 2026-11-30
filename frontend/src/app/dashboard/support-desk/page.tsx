'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  MultiSelect,
  TagsInput,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconAlertTriangle,
  IconBrandWhatsapp,
  IconDownload,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerStop,
  IconSearch,
  IconSettings,
} from '@tabler/icons-react';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import {
  FIXBOT_JOB_STATUSES,
  SUPPORT_DESK_KEYS,
  SUPPORT_STATUSES,
  supportDeskService,
  type FixbotJob,
  type FixbotJobStatus,
  type SupportGroupRow,
  type SupportSettings,
  type SupportStatus,
} from '@/services/support-desk.service';
import { tenantsService } from '@/services/tenants.service';
import { EscalationDrawer } from '@/components/support-desk/EscalationDrawer';
import { BotReviewWorkspaces } from '@/components/support-desk/BotReviewWorkspaces';
import {
  JobStatusBadge,
  PriorityBadge,
  StatusBadge,
  errMsg,
  fmtDate,
  fmtDuration,
  kindLabel,
  statusLabel,
} from '@/components/support-desk/shared';
import { GroupActionsModal } from '@/components/whatsapp-groups/GroupActionsModal';

type Tab = 'overview' | 'requests' | 'groups' | 'jobs' | 'settings';

function useInvalidateDesk() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: SUPPORT_DESK_KEYS.overview });
    qc.invalidateQueries({ queryKey: SUPPORT_DESK_KEYS.jobs });
  };
}

/** Stop one running FixBot job (FixBot reads the request within a minute). */
function useStopJob() {
  const { t } = useT();
  const invalidate = useInvalidateDesk();
  return useMutation({
    mutationFn: (jobId: string) => supportDeskService.control({ stopJobId: jobId }),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webSupportDesk.fixbot.stopSent') });
      invalidate();
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });
}

function Kpi({ label, value, onClick, tone }: { label: string; value: number | undefined; onClick?: () => void; tone?: string }) {
  const body = (
    <Paper withBorder radius="md" p="md" h="100%">
      <Text size="xs" c="dimmed" fw={600} tt="uppercase">{label}</Text>
      <Text fz={28} fw={700} c={tone && value ? tone : undefined}>{value ?? 0}</Text>
    </Paper>
  );
  return onClick ? <UnstyledButton onClick={onClick} style={{ display: 'block' }}>{body}</UnstyledButton> : body;
}

// ---------------------------------------------------------------- Overview
function OverviewTab({ t, locale, goRequests, goTab, openEscalation }: {
  t: AppT;
  locale: string;
  goRequests: (status: SupportStatus | 'all') => void;
  goTab: (tab: Tab) => void;
  openEscalation: (id: string) => void;
}) {
  const invalidate = useInvalidateDesk();
  const overview = useQuery({ queryKey: SUPPORT_DESK_KEYS.overview, queryFn: supportDeskService.overview, refetchInterval: 30_000 });
  const stopJob = useStopJob();
  const pause = useMutation({
    mutationFn: (paused: boolean) => supportDeskService.control({ paused }),
    onSuccess: (_r, paused) => {
      notifications.show({ color: 'success', message: t(paused ? 'webSupportDesk.fixbot.pausedDone' : 'webSupportDesk.fixbot.resumedDone') });
      invalidate();
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });

  if (overview.isLoading) return <Center h={200}><Loader /></Center>;
  if (overview.error) return <Alert color="danger">{errMsg(overview.error)}</Alert>;
  const o = overview.data!;
  const fb = o.fixbot;
  const paused = fb.control?.paused === true;
  const stopping = new Set(fb.control?.stopJobIds ?? []);

  return (
    <Stack gap="md">
      {(!o.configured.approvalGroup || !o.configured.fixGroup) && (
        <Alert color="caution" variant="light" icon={<IconAlertTriangle size={18} />} title={t('webSupportDesk.setup.title')}>
          <Stack gap={4}>
            {!o.configured.approvalGroup && <Text size="sm">{t('webSupportDesk.setup.noApproval')}</Text>}
            {!o.configured.fixGroup && <Text size="sm">{t('webSupportDesk.setup.noFix')}</Text>}
            <Anchor component="button" type="button" size="sm" onClick={() => goTab('settings')}>
              {t('webSupportDesk.setup.open')}
            </Anchor>
          </Stack>
        </Alert>
      )}
      {o.supportPaused && (
        <Alert color="warning" variant="light" icon={<IconPlayerPause size={18} />}>
          {t('webSupportDesk.setup.paused')}
        </Alert>
      )}

      <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }} spacing="sm">
        <Kpi label={t('webSupportDesk.kpi.awaiting')} value={o.counts.awaiting_approval} tone="caution.7" onClick={() => goRequests('awaiting_approval')} />
        <Kpi label={t('webSupportDesk.kpi.researching')} value={o.counts.researching} onClick={() => goRequests('researching')} />
        <Kpi label={t('webSupportDesk.kpi.fixing')} value={o.counts.fixing} onClick={() => goRequests('fixing')} />
        <Kpi label={t('webSupportDesk.kpi.fixedWeek')} value={o.week.fixed} tone="success.7" onClick={() => goRequests('fixed')} />
        <Kpi label={t('webSupportDesk.kpi.newWeek')} value={o.week.new} onClick={() => goRequests('all')} />
        <Kpi label={t('webSupportDesk.kpi.groups')} value={o.supportGroups} onClick={() => goTab('groups')} />
      </SimpleGrid>

      <Card withBorder radius="md" padding="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <Stack gap={4}>
            <Group gap="xs">
              <Text fw={700}>{t('webSupportDesk.fixbot.title')}</Text>
              <Badge color={fb.online ? 'success' : 'neutral'} variant="dot">
                {t(fb.online ? 'webSupportDesk.fixbot.online' : 'webSupportDesk.fixbot.offline')}
              </Badge>
              {paused && <Badge color="warning" variant="light">{t('webSupportDesk.fixbot.paused')}</Badge>}
            </Group>
            <Text size="sm" c="dimmed">
              {t('webSupportDesk.fixbot.lastSeen', { date: fmtDate(fb.lastSeenAt, locale) })}
            </Text>
            {fb.control?.updatedAt && (
              <Text size="xs" c="dimmed">
                {t('webSupportDesk.fixbot.controlBy', { name: fb.control.updatedBy ?? '—', date: fmtDate(fb.control.updatedAt, locale) })}
              </Text>
            )}
          </Stack>
          <Button
            variant={paused ? 'filled' : 'light'}
            color={paused ? 'primary' : 'warning'}
            leftSection={paused ? <IconPlayerPlay size={16} /> : <IconPlayerPause size={16} />}
            loading={pause.isPending}
            onClick={() => pause.mutate(!paused)}
          >
            {t(paused ? 'webSupportDesk.fixbot.resume' : 'webSupportDesk.fixbot.pause')}
          </Button>
        </Group>
        <Text size="sm" fw={600} mt="md" mb={6}>{t('webSupportDesk.fixbot.running', { n: fb.running.length })}</Text>
        {fb.running.length === 0 ? (
          <Text size="sm" c="dimmed">{t('webSupportDesk.fixbot.idle')}</Text>
        ) : (
          <Stack gap={6}>
            {fb.running.map((r) => (
              <Group key={r.id} justify="space-between" wrap="nowrap" gap="sm">
                <div style={{ minWidth: 0 }}>
                  <Text size="sm" truncate>{r.topic || r.id}</Text>
                  <Text size="xs" c="dimmed">
                    {kindLabel(t, r.kind)} · {fmtDuration(r.startedAt, null, t)}
                  </Text>
                </div>
                {stopping.has(r.id) ? (
                  <Badge color="neutral" variant="light">{t('webSupportDesk.fixbot.stopping')}</Badge>
                ) : (
                  <Button size="xs" color="danger" variant="light" leftSection={<IconPlayerStop size={14} />}
                    loading={stopJob.isPending && stopJob.variables === r.id} onClick={() => stopJob.mutate(r.id)}>
                    {t('webSupportDesk.fixbot.stop')}
                  </Button>
                )}
              </Group>
            ))}
          </Stack>
        )}
      </Card>

      <Card withBorder radius="md" padding="md">
        <Group justify="space-between" mb="sm">
          <Text fw={700}>{t('webSupportDesk.overview.recentJobs')}</Text>
          <Anchor component="button" type="button" size="sm" onClick={() => goTab('jobs')}>{t('webSupportDesk.overview.allJobs')}</Anchor>
        </Group>
        {o.recentJobs.length === 0 ? (
          <Text size="sm" c="dimmed">{t('webSupportDesk.jobs.empty')}</Text>
        ) : (
          <Stack gap="xs">
            {o.recentJobs.slice(0, 8).map((j) => (
              <Group key={j.id} justify="space-between" wrap="nowrap" gap="sm">
                <div style={{ minWidth: 0 }}>
                  <Text size="sm" truncate>
                    {j.escalationId ? (
                      <Anchor component="button" type="button" size="sm" onClick={() => openEscalation(j.escalationId!)}>
                        {j.escalationTitle || j.topic || j.id}
                      </Anchor>
                    ) : (j.topic || j.id)}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {kindLabel(t, j.kind)} · {fmtDate(j.startedAt, locale)} · {fmtDuration(j.startedAt, j.endedAt, t)}
                  </Text>
                </div>
                <JobStatusBadge status={j.status} t={t} />
              </Group>
            ))}
          </Stack>
        )}
      </Card>
    </Stack>
  );
}

// ---------------------------------------------------------------- Requests
function RequestsTab({ t, locale, status, setStatus, workspaceOptions, openEscalation }: {
  t: AppT;
  locale: string;
  status: SupportStatus | 'all';
  setStatus: (s: SupportStatus | 'all') => void;
  workspaceOptions: Array<{ value: string; label: string }>;
  openEscalation: (id: string) => void;
}) {
  const [tenantOrgId, setTenantOrgId] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setSearch(q.trim()), 350);
    return () => clearTimeout(id);
  }, [q]);

  const list = useQuery({
    queryKey: [...SUPPORT_DESK_KEYS.escalations, status, tenantOrgId, search],
    queryFn: () =>
      supportDeskService.escalations({
        status: status === 'all' ? undefined : status,
        tenantOrgId: tenantOrgId ?? undefined,
        search: search || undefined,
        limit: 200,
      }),
    refetchInterval: 30_000,
  });
  const rows = list.data?.escalations ?? [];
  const exportCsv = useMutation({
    mutationFn: () =>
      supportDeskService.exportEscalations({
        status: status === 'all' ? undefined : status,
        tenantOrgId: tenantOrgId ?? undefined,
        search: search || undefined,
      }),
    onSuccess: (res) => {
      if (!res.count) {
        notifications.show({ color: 'caution', message: t('webSupportDesk.requests.exportEmpty') });
        return;
      }
      const url = URL.createObjectURL(new Blob([res.csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      a.click();
      URL.revokeObjectURL(url);
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });

  return (
    <Stack gap="md">
      <Group wrap="wrap" gap="sm">
        <Select
          w={220}
          label={t('webSupportDesk.filter.status')}
          value={status}
          onChange={(v) => setStatus((v as SupportStatus | 'all') || 'open')}
          allowDeselect={false}
          data={[
            ...SUPPORT_STATUSES.map((s) => ({ value: s, label: statusLabel(t, s) })),
            { value: 'all', label: t('webSupportDesk.filter.all') },
          ]}
        />
        <Select
          w={240}
          label={t('webSupportDesk.filter.workspace')}
          placeholder={t('webSupportDesk.filter.allWorkspaces')}
          data={workspaceOptions}
          value={tenantOrgId}
          onChange={setTenantOrgId}
          searchable
          clearable
        />
        <TextInput
          w={300}
          maw="100%"
          label={t('webSupportDesk.filter.search')}
          leftSection={<IconSearch size={14} />}
          placeholder={t('webSupportDesk.filter.searchPh')}
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
        />
        <Button
          variant="default"
          style={{ alignSelf: 'flex-end' }}
          leftSection={<IconDownload size={16} />}
          loading={exportCsv.isPending}
          onClick={() => exportCsv.mutate()}
        >
          {t('webSupportDesk.requests.export')}
        </Button>
      </Group>

      {list.isLoading && <Center h={160}><Loader /></Center>}
      {list.error && <Alert color="danger">{errMsg(list.error)}</Alert>}
      {list.data && rows.length === 0 && (
        <Paper withBorder radius="md" p="xl">
          <Text c="dimmed" ta="center">{t('webSupportDesk.requests.empty')}</Text>
        </Paper>
      )}
      {rows.length > 0 && (
        <Table.ScrollContainer minWidth={860}>
          <Table highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webSupportDesk.col.priority')}</Table.Th>
                <Table.Th>{t('webSupportDesk.col.title')}</Table.Th>
                <Table.Th>{t('webSupportDesk.col.workspace')}</Table.Th>
                <Table.Th>{t('webSupportDesk.col.reporter')}</Table.Th>
                <Table.Th>{t('webSupportDesk.col.status')}</Table.Th>
                <Table.Th>{t('webSupportDesk.col.created')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((e) => (
                <Table.Tr key={e.id} style={{ cursor: 'pointer' }} onClick={() => openEscalation(e.id)}>
                  <Table.Td><PriorityBadge priority={e.priority} t={t} /></Table.Td>
                  <Table.Td maw={360}>
                    <Text size="sm" fw={600} lineClamp={2}>{e.title}</Text>
                    {e.openQuestions > 0 && (
                      <Badge size="xs" mt={4} variant="light" color="caution">{t('webSupportDesk.openQuestions', { n: e.openQuestions })}</Badge>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">{e.tenantName ?? '—'}</Text>
                    {e.supportGroupName && <Text size="xs" c="dimmed">{e.supportGroupName}</Text>}
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">{e.reporterName ?? '—'}</Text>
                    {e.reporterPhone && <Text size="xs" c="dimmed">{e.reporterPhone}</Text>}
                  </Table.Td>
                  <Table.Td><StatusBadge status={e.status} t={t} /></Table.Td>
                  <Table.Td><Text size="sm">{fmtDate(e.createdAt, locale)}</Text></Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------- Support groups
function GroupsTab({ t, locale, groups, loading, error }: {
  t: AppT;
  locale: string;
  groups: SupportGroupRow[];
  loading: boolean;
  error: unknown;
}) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<SupportGroupRow | null>(null);
  const support = groups.filter((g) => g.actionType === 'provide_support');

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="wrap" gap="sm">
        <Text size="sm" c="dimmed" maw={640}>{t('webSupportDesk.groups.help')}</Text>
        <Button component={Link} href="/dashboard/whatsapp-groups" variant="light" leftSection={<IconBrandWhatsapp size={16} />}>
          {t('webSupportDesk.groups.add')}
        </Button>
      </Group>
      {loading && <Center h={160}><Loader /></Center>}
      {!!error && <Alert color="danger">{errMsg(error)}</Alert>}
      {!loading && !error && support.length === 0 && (
        <Paper withBorder radius="md" p="xl">
          <Text c="dimmed" ta="center">{t('webSupportDesk.groups.empty')}</Text>
        </Paper>
      )}
      {support.length > 0 && (
        <Table.ScrollContainer minWidth={720}>
          <Table highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webSupportDesk.col.group')}</Table.Th>
                <Table.Th>{t('webSupportDesk.col.supports')}</Table.Th>
                <Table.Th>{t('webSupportDesk.col.openRequests')}</Table.Th>
                <Table.Th>{t('webSupportDesk.col.lastAnswer')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {support.map((g) => (
                <Table.Tr key={g.id}>
                  <Table.Td>
                    <Text size="sm" fw={600}>{g.subject || '—'}</Text>
                    <Text size="xs" c="dimmed">{t('webSupportDesk.groups.lastMessage', { date: fmtDate(g.lastMessageAt, locale) })}</Text>
                  </Table.Td>
                  <Table.Td><Text size="sm">{g.supportOrgName ?? '—'}</Text></Table.Td>
                  <Table.Td>
                    {g.openEscalations > 0 ? <Badge color="caution" variant="light">{g.openEscalations}</Badge> : <Text size="sm" c="dimmed">0</Text>}
                  </Table.Td>
                  <Table.Td><Text size="sm">{fmtDate(g.lastAnswerAt, locale)}</Text></Table.Td>
                  <Table.Td>
                    <Button size="xs" variant="default" onClick={() => setEditing(g)}>{t('webSupportDesk.groups.change')}</Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {editing && (
        <GroupActionsModal
          groupId={editing.id}
          groupName={editing.subject || ''}
          opened={!!editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            qc.invalidateQueries({ queryKey: SUPPORT_DESK_KEYS.groups });
            qc.invalidateQueries({ queryKey: SUPPORT_DESK_KEYS.overview });
          }}
        />
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------- FixBot jobs
function JobsTab({ t, locale, openEscalation }: { t: AppT; locale: string; openEscalation: (id: string) => void }) {
  const [status, setStatus] = useState<FixbotJobStatus | 'all'>('all');
  const stopJob = useStopJob();
  const jobs = useQuery({
    queryKey: [...SUPPORT_DESK_KEYS.jobs, status],
    queryFn: () => supportDeskService.jobs({ limit: 200, status: status === 'all' ? undefined : status }),
    refetchInterval: 30_000,
  });
  const rows: FixbotJob[] = jobs.data?.jobs ?? [];

  return (
    <Stack gap="md">
      <Select
        w={220}
        label={t('webSupportDesk.filter.status')}
        value={status}
        onChange={(v) => setStatus((v as FixbotJobStatus | 'all') || 'all')}
        allowDeselect={false}
        data={[
          { value: 'all', label: t('webSupportDesk.filter.all') },
          ...FIXBOT_JOB_STATUSES.map((s) => ({ value: s, label: t(`webSupportDesk.jobStatus.${s}` as AppKey) })),
        ]}
      />
      {jobs.isLoading && <Center h={160}><Loader /></Center>}
      {jobs.error && <Alert color="danger">{errMsg(jobs.error)}</Alert>}
      {jobs.data && rows.length === 0 && (
        <Paper withBorder radius="md" p="xl">
          <Text c="dimmed" ta="center">{t('webSupportDesk.jobs.empty')}</Text>
        </Paper>
      )}
      {rows.length > 0 && (
        <Table.ScrollContainer minWidth={980}>
          <Table highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webSupportDesk.col.job')}</Table.Th>
                <Table.Th>{t('webSupportDesk.col.kind')}</Table.Th>
                <Table.Th>{t('webSupportDesk.col.status')}</Table.Th>
                <Table.Th>{t('webSupportDesk.col.topic')}</Table.Th>
                <Table.Th>{t('webSupportDesk.col.result')}</Table.Th>
                <Table.Th>{t('webSupportDesk.col.request')}</Table.Th>
                <Table.Th>{t('webSupportDesk.col.started')}</Table.Th>
                <Table.Th>{t('webSupportDesk.col.duration')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((j) => (
                <Table.Tr key={j.id}>
                  <Table.Td><Text size="xs" ff="monospace" title={j.id}>{j.id.slice(0, 8)}</Text></Table.Td>
                  <Table.Td><Text size="sm">{kindLabel(t, j.kind)}</Text></Table.Td>
                  <Table.Td><JobStatusBadge status={j.status} t={t} /></Table.Td>
                  <Table.Td maw={240}><Text size="sm" lineClamp={2}>{j.topic || '—'}</Text></Table.Td>
                  <Table.Td maw={280}><Text size="sm" lineClamp={3} title={j.result ?? undefined}>{j.result || '—'}</Text></Table.Td>
                  <Table.Td maw={220}>
                    {j.escalationId ? (
                      <Anchor component="button" type="button" size="sm" ta="left" onClick={() => openEscalation(j.escalationId!)}>
                        {j.escalationTitle || t('webSupportDesk.jobs.openRequest')}
                      </Anchor>
                    ) : <Text size="sm" c="dimmed">—</Text>}
                  </Table.Td>
                  <Table.Td><Text size="sm">{fmtDate(j.startedAt, locale)}</Text></Table.Td>
                  <Table.Td><Text size="sm">{fmtDuration(j.startedAt, j.endedAt, t)}</Text></Table.Td>
                  <Table.Td>
                    {j.status === 'running' && (
                      <Button size="xs" color="danger" variant="light" leftSection={<IconPlayerStop size={14} />}
                        loading={stopJob.isPending && stopJob.variables === j.id} onClick={() => stopJob.mutate(j.id)}>
                        {t('webSupportDesk.fixbot.stop')}
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------- Settings
function SettingsTab({ t, groups, canSendTestCard }: { t: AppT; groups: SupportGroupRow[]; canSendTestCard: boolean }) {
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: SUPPORT_DESK_KEYS.settings, queryFn: supportDeskService.settings });
  const [draft, setDraft] = useState<SupportSettings | null>(null);
  useEffect(() => {
    if (settings.data && !draft) setDraft(settings.data.settings);
  }, [settings.data, draft]);

  const save = useMutation({
    mutationFn: (body: SupportSettings) => supportDeskService.updateSettings(body),
    onSuccess: (r) => {
      qc.setQueryData(SUPPORT_DESK_KEYS.settings, r);
      setDraft(r.settings);
      qc.invalidateQueries({ queryKey: SUPPORT_DESK_KEYS.overview });
      notifications.show({ color: 'success', message: t('webSupportDesk.settings.saved') });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errMsg(e) }),
  });

  if (settings.isLoading || (!draft && !settings.error)) return <Center h={200}><Loader /></Center>;
  if (settings.error) return <Alert color="danger">{errMsg(settings.error)}</Alert>;
  const d = draft!;
  const groupOptions = groups.map((g) => ({ value: g.id, label: g.subject || g.id }));
  const memberOptions = (settings.data?.members ?? []).map((m) => ({ value: m.id, label: `${m.name} · ${m.role}` }));
  const saved = settings.data!.settings;
  // Bot review options save on their own (BotReviewWorkspaces below): never part of this form.
  const formOf = (x: SupportSettings): SupportSettings => {
    const rest = { ...x };
    delete rest.botReviewWorkspaces;
    return rest;
  };
  const dirty = JSON.stringify(formOf(saved)) !== JSON.stringify(formOf(d));

  return (
    <Stack gap="md">
    <Card withBorder radius="md" padding="lg" maw={720}>
      <Stack gap="md">
        <Select
          label={t('webSupportDesk.settings.approvalGroup')}
          description={t('webSupportDesk.settings.approvalGroupHelp')}
          placeholder={t('webSupportDesk.settings.pickGroup')}
          data={groupOptions}
          value={d.approvalGroupId}
          onChange={(v) => setDraft({ ...d, approvalGroupId: v })}
          searchable
          clearable
        />
        <Select
          label={t('webSupportDesk.settings.fixGroup')}
          description={t('webSupportDesk.settings.fixGroupHelp')}
          placeholder={t('webSupportDesk.settings.pickGroup')}
          data={groupOptions}
          value={d.fixGroupId}
          onChange={(v) => setDraft({ ...d, fixGroupId: v })}
          searchable
          clearable
        />
        <MultiSelect
          label={t('webSupportDesk.settings.approvers')}
          description={t('webSupportDesk.settings.approversHelp')}
          placeholder={d.approverUserIds.length ? '' : t('webSupportDesk.settings.ownersAdmins')}
          data={memberOptions}
          value={d.approverUserIds}
          onChange={(v) => setDraft({ ...d, approverUserIds: v })}
          searchable
          clearable
        />
        <TagsInput
          label={t('webSupportDesk.settings.approverPhones')}
          description={t('webSupportDesk.settings.approverPhonesHelp')}
          placeholder={t('webSupportDesk.settings.approverPhonesPh')}
          value={d.approverPhones ?? []}
          onChange={(v) => setDraft({ ...d, approverPhones: v.map((x) => x.replace(/\D/g, '')).filter((x) => x.length >= 10) })}
          clearable
        />
        <TagsInput
          label={t('webSupportDesk.settings.approvalDmPhones')}
          description={t('webSupportDesk.settings.approvalDmPhonesHelp')}
          placeholder={t('webSupportDesk.settings.approverPhonesPh')}
          value={d.approvalDmPhones ?? []}
          onChange={(v) => setDraft({ ...d, approvalDmPhones: v.map((x) => x.replace(/\D/g, '')).filter((x) => x.length >= 10).slice(0, 5) })}
          clearable
        />
        <MultiSelect
          label={t('webSupportDesk.settings.botReview')}
          description={t('webSupportDesk.settings.botReviewHelp')}
          placeholder={(d.botReviewGroupIds ?? []).length ? '' : t('webSupportDesk.settings.botReviewOff')}
          data={groups.filter((g) => g.actionType === 'provide_support').map((g) => ({ value: g.id, label: g.subject || g.id }))}
          value={d.botReviewGroupIds ?? []}
          onChange={(v) => setDraft({ ...d, botReviewGroupIds: v })}
          searchable
          clearable
        />
        <Switch
          label={t('webSupportDesk.settings.pauseAll')}
          description={t('webSupportDesk.settings.pauseAllHelp')}
          checked={d.supportPaused}
          onChange={(e) => setDraft({ ...d, supportPaused: e.currentTarget.checked })}
        />
        <Group justify="flex-end">
          <Button variant="default" disabled={!dirty} onClick={() => setDraft(saved)}>{t('app.cancel')}</Button>
          <Button loading={save.isPending} disabled={!dirty} onClick={() => save.mutate(formOf(d))}>{t('app.save')}</Button>
        </Group>
      </Stack>
    </Card>
    <BotReviewWorkspaces
      t={t}
      groups={groups}
      reviewGroupIds={saved.botReviewGroupIds ?? []}
      workspaces={saved.botReviewWorkspaces ?? {}}
      canSendTestCard={canSendTestCard}
    />
    </Stack>
  );
}

// ---------------------------------------------------------------- Page
export default function SupportDeskPage() {
  const { t, locale } = useT();
  const [tab, setTab] = useState<Tab>('overview');
  const [reqStatus, setReqStatus] = useState<SupportStatus | 'all'>('open');
  const [openId, setOpenId] = useState<string | null>(null);

  const access = useQuery({ queryKey: SUPPORT_DESK_KEYS.access, queryFn: supportDeskService.access, retry: false });
  const allowed = access.data?.allowed === true;
  const groups = useQuery({ queryKey: SUPPORT_DESK_KEYS.groups, queryFn: supportDeskService.groups, enabled: allowed });
  const tenants = useQuery({ queryKey: ['tenants'], queryFn: tenantsService.list, enabled: allowed, staleTime: 5 * 60_000 });

  const workspaceOptions = useMemo(() => {
    const own = groups.data?.platformOrgId;
    const opts: Array<{ value: string; label: string }> = [];
    if (own) opts.push({ value: own, label: t('webSupportDesk.groupAction.ownTeam') });
    for (const x of tenants.data?.tenants ?? []) if (x.id !== own) opts.push({ value: x.id, label: x.name });
    return opts;
  }, [groups.data, tenants.data, t]);

  if (access.isLoading) return <Center h={300}><Loader /></Center>;
  if (!allowed) return <Alert color="caution" m="md">{t('webSupportDesk.noAccess')}</Alert>;

  const goRequests = (s: SupportStatus | 'all') => {
    setReqStatus(s);
    setTab('requests');
  };

  return (
    <Stack p="md" gap="md">
      <Group justify="space-between" align="flex-start" wrap="wrap">
        <div>
          <Title order={2}>{t('webSupportDesk.title')}</Title>
          <Text c="dimmed" size="sm" maw={720}>{t('webSupportDesk.subtitle')}</Text>
        </div>
        <Button variant="default" leftSection={<IconSettings size={16} />} onClick={() => setTab('settings')}>
          {t('webSupportDesk.tab.settings')}
        </Button>
      </Group>

      <Tabs value={tab} onChange={(v) => setTab((v as Tab) || 'overview')} keepMounted={false}>
        <Tabs.List>
          <Tabs.Tab value="overview">{t('webSupportDesk.tab.overview')}</Tabs.Tab>
          <Tabs.Tab value="requests">{t('webSupportDesk.tab.requests')}</Tabs.Tab>
          <Tabs.Tab value="groups">{t('webSupportDesk.tab.groups')}</Tabs.Tab>
          <Tabs.Tab value="jobs">{t('webSupportDesk.tab.jobs')}</Tabs.Tab>
          <Tabs.Tab value="settings">{t('webSupportDesk.tab.settings')}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="overview" pt="md">
          <OverviewTab t={t} locale={locale} goRequests={goRequests} goTab={setTab} openEscalation={setOpenId} />
        </Tabs.Panel>
        <Tabs.Panel value="requests" pt="md">
          <RequestsTab t={t} locale={locale} status={reqStatus} setStatus={setReqStatus} workspaceOptions={workspaceOptions} openEscalation={setOpenId} />
        </Tabs.Panel>
        <Tabs.Panel value="groups" pt="md">
          <GroupsTab t={t} locale={locale} groups={groups.data?.groups ?? []} loading={groups.isLoading} error={groups.error} />
        </Tabs.Panel>
        <Tabs.Panel value="jobs" pt="md">
          <JobsTab t={t} locale={locale} openEscalation={setOpenId} />
        </Tabs.Panel>
        <Tabs.Panel value="settings" pt="md">
          <SettingsTab t={t} groups={groups.data?.groups ?? []} canSendTestCard={access.data?.canSendTestCard === true} />
        </Tabs.Panel>
      </Tabs>

      <EscalationDrawer escalationId={openId} onClose={() => setOpenId(null)} />
    </Stack>
  );
}
