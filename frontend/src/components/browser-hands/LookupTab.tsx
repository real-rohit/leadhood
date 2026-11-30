'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  Checkbox,
  Group,
  Loader,
  Modal,
  MultiSelect,
  NumberInput,
  Select,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlayerPause, IconPlayerPlay, IconPlus, IconX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  BROWSER_HANDS_KEYS,
  BROWSER_HANDS_LIMITS,
  BROWSER_LOOKUP_SOURCES,
  BrowserHandsService,
  type BrowserLookupSource,
  type LookupJob,
} from '@/services/browser-hands.service';
import { MemberFilter, StatusBadge, memberName, tryT, useWhen, type Member } from './shared';

const STATUSES = ['awaiting_start', 'running', 'paused', 'done', 'stopped', 'failed'] as const;
const OPEN = new Set(['awaiting_start', 'running', 'paused']);

/** Guess the name / city column of a data set from its column names (the person can change it). */
const guess = (columns: string[], re: RegExp) => columns.find((c) => re.test(c)) ?? null;

/**
 * Phone lookup jobs: the person's own Chrome searches fixed sites (Google, JustDial, IndiaMART
 * directory) for the rows of a data set that have no phone, one row at a time, at the org pace
 * (Settings tab), never in quiet hours, never clicking or typing. A job runs only after the person
 * whose browser it uses presses Start (here or in the side panel).
 */
export function LookupTab({
  isAdmin,
  members,
  myUserId,
  usable,
}: {
  isAdmin: boolean;
  members?: Member[];
  myUserId: string | null;
  usable: boolean;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const when = useWhen();
  const [status, setStatus] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const q = useQuery({
    queryKey: BROWSER_HANDS_KEYS.lookup(status, userId),
    queryFn: () => BrowserHandsService.lookupJobs({ status, userId }),
    refetchInterval: (query) => ((query.state.data?.jobs ?? []).some((j) => j.status === 'running') ? 15_000 : 60_000),
  });

  const act = useMutation({
    mutationFn: ({ job, action }: { job: LookupJob; action: 'start' | 'pause' | 'resume' | 'cancel' }) => {
      if (action === 'start') return BrowserHandsService.startLookup(job.jobId);
      if (action === 'pause') return BrowserHandsService.pauseLookup(job.jobId);
      if (action === 'resume') return BrowserHandsService.resumeLookup(job.jobId);
      return BrowserHandsService.cancelLookup(job.jobId);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['browser-hands', 'lookup'] }),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const busy = (job: LookupJob, action: string) =>
    act.isPending && act.variables?.job.jobId === job.jobId && act.variables?.action === action;

  const jobs = q.data?.jobs ?? [];

  return (
    <Card withBorder radius="md" p="lg">
      <Stack gap="md">
        <Group justify="space-between" align="flex-end" wrap="wrap">
          <div>
            <Title order={4}>{t('webBrowserHands.lookup.title')}</Title>
            <Text size="sm" c="dimmed">
              {t('webBrowserHands.lookup.intro')}
            </Text>
          </div>
          <Button leftSection={<IconPlus size={16} />} onClick={() => setCreating(true)} disabled={!usable}>
            {t('webBrowserHands.lookup.new')}
          </Button>
        </Group>

        <Group gap="sm" align="flex-end" wrap="wrap">
          <Select
            label={t('webBrowserHands.activity.status')}
            placeholder={t('webBrowserHands.activity.anyStatus')}
            data={STATUSES.map((s) => ({ value: s, label: t(`webBrowserHands.status.${s}`) }))}
            value={status}
            onChange={setStatus}
            clearable
            w={200}
          />
          {isAdmin && <MemberFilter members={members} value={userId} onChange={setUserId} />}
        </Group>

        {q.isLoading ? (
          <Loader size="sm" />
        ) : q.isError ? (
          <Text c="danger">{(q.error as Error).message}</Text>
        ) : !jobs.length ? (
          <Text size="sm" c="dimmed">
            {t('webBrowserHands.lookup.none')}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={860}>
            <Table verticalSpacing="sm" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webBrowserHands.lookup.dataset')}</Table.Th>
                  {isAdmin && <Table.Th>{t('webBrowserHands.lookup.browserOf')}</Table.Th>}
                  <Table.Th>{t('webBrowserHands.activity.status')}</Table.Th>
                  <Table.Th>{t('webBrowserHands.lookup.progress')}</Table.Th>
                  <Table.Th>{t('webBrowserHands.lookup.pace')}</Table.Th>
                  <Table.Th>{t('webBrowserHands.lookup.next')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {jobs.map((job) => {
                  const mine = job.userId === myUserId;
                  return (
                    <Table.Tr key={job.jobId}>
                      <Table.Td>
                        <Text size="sm" fw={500}>
                          {job.datasetKey ?? '—'}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {t('webBrowserHands.lookup.columns', {
                            name: job.nameColumn,
                            city: job.cityColumn ?? '—',
                          })}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {job.sources.map((s) => tryT(t, `webBrowserHands.source.${s}`, undefined, s)).join(', ')}
                        </Text>
                      </Table.Td>
                      {isAdmin && (
                        <Table.Td>
                          <Text size="sm">{mine ? t('webBrowserHands.you') : memberName(members, job.userId, t)}</Text>
                        </Table.Td>
                      )}
                      <Table.Td>
                        <Stack gap={2}>
                          <StatusBadge status={String(job.status)} />
                          {job.status === 'paused' && job.pauseReason && (
                            <Text size="xs" c="dimmed" maw={220}>
                              {tryT(t, `webBrowserHands.lookup.pause.${job.pauseReason}`, undefined, job.pauseReason)}
                            </Text>
                          )}
                        </Stack>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">
                          {t('webBrowserHands.lookup.counts', {
                            done: job.doneCount,
                            found: job.foundCount,
                            failed: job.failedCount,
                          })}
                        </Text>
                        {job.limitRows != null && (
                          <Text size="xs" c="dimmed">
                            {t('webBrowserHands.lookup.limit', { n: job.limitRows })}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">
                          {t('webBrowserHands.lookup.paceLine', {
                            perDay: job.perDay,
                            from: job.minGapSec,
                            to: job.minGapSec + BROWSER_HANDS_LIMITS.lookupJitterSec,
                          })}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{job.status === 'running' ? when(job.nextAt) : '—'}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Group gap={6} wrap="nowrap" justify="flex-end">
                          {job.status === 'awaiting_start' && mine && (
                            <Button
                              size="xs"
                              leftSection={<IconPlayerPlay size={14} />}
                              loading={busy(job, 'start')}
                              onClick={() => act.mutate({ job, action: 'start' })}
                            >
                              {t('webBrowserHands.lookup.start')}
                            </Button>
                          )}
                          {job.status === 'awaiting_start' && !mine && (
                            <Text size="xs" c="dimmed" maw={180}>
                              {t('webBrowserHands.lookup.theyStart')}
                            </Text>
                          )}
                          {job.status === 'running' && (
                            <Button
                              size="xs"
                              variant="light"
                              leftSection={<IconPlayerPause size={14} />}
                              loading={busy(job, 'pause')}
                              onClick={() => act.mutate({ job, action: 'pause' })}
                            >
                              {t('webBrowserHands.lookup.pauseBtn')}
                            </Button>
                          )}
                          {/* A job a person paused (or a human check stopped) resumes only by that person. */}
                          {job.status === 'paused' && (mine || !['person', 'challenge'].includes(String(job.pauseReason ?? 'person'))) && (
                            <Button
                              size="xs"
                              variant="light"
                              leftSection={<IconPlayerPlay size={14} />}
                              loading={busy(job, 'resume')}
                              onClick={() => act.mutate({ job, action: 'resume' })}
                            >
                              {t('webBrowserHands.lookup.resume')}
                            </Button>
                          )}
                          {OPEN.has(String(job.status)) && (
                            <Button
                              size="xs"
                              variant="subtle"
                              color="danger"
                              leftSection={<IconX size={14} />}
                              loading={busy(job, 'cancel')}
                              onClick={async () => {
                                if (await askConfirm(t('webBrowserHands.lookup.confirmCancel'), { danger: true })) act.mutate({ job, action: 'cancel' });
                              }}
                            >
                              {t('webBrowserHands.lookup.cancelBtn')}
                            </Button>
                          )}
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}

        <Text size="xs" c="dimmed">
          {t('webBrowserHands.lookup.never')}
        </Text>
      </Stack>

      <NewLookupModal opened={creating} onClose={() => setCreating(false)} isAdmin={isAdmin} members={members} />
    </Card>
  );
}

function NewLookupModal({
  opened,
  onClose,
  isAdmin,
  members,
}: {
  opened: boolean;
  onClose: () => void;
  isAdmin: boolean;
  members?: Member[];
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const datasetsQ = useQuery({ queryKey: ['capture-datasets'], queryFn: BrowserHandsService.datasets, enabled: opened });
  const datasets = useMemo(() => datasetsQ.data?.items ?? [], [datasetsQ.data]);
  const [key, setKey] = useState<string | null>(null);
  const [nameColumn, setNameColumn] = useState<string | null>(null);
  const [cityColumn, setCityColumn] = useState<string | null>(null);
  const [extraColumns, setExtraColumns] = useState<string[]>([]);
  const [sources, setSources] = useState<BrowserLookupSource[]>([...BROWSER_LOOKUP_SOURCES]);
  const [limitRows, setLimitRows] = useState<number | ''>('');
  const [userId, setUserId] = useState<string | null>(null);
  const dataset = datasets.find((d) => d.key === key) ?? null;
  const columns = dataset?.columns ?? [];

  const pick = (k: string | null) => {
    setKey(k);
    const cols = datasets.find((d) => d.key === k)?.columns ?? [];
    setNameColumn(guess(cols, /company|firm|contractor|business|supplier|^name$|name/i));
    setCityColumn(guess(cols, /city|town|district|place/i));
    setExtraColumns([]);
  };

  const create = useMutation({
    mutationFn: () =>
      BrowserHandsService.createLookupJob({
        datasetKey: key!,
        nameColumn: nameColumn!,
        cityColumn: cityColumn ?? undefined,
        extraColumns: extraColumns.length ? extraColumns : undefined,
        sources,
        limitRows: typeof limitRows === 'number' && limitRows > 0 ? limitRows : undefined,
        userId: userId ?? undefined,
      }),
    onSuccess: () => {
      notifications.show({ color: 'primary', message: t('webBrowserHands.lookup.created') });
      qc.invalidateQueries({ queryKey: ['browser-hands', 'lookup'] });
      onClose();
      setKey(null);
      setUserId(null);
      setLimitRows('');
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  return (
    <Modal opened={opened} onClose={onClose} title={t('webBrowserHands.lookup.newTitle')} size="lg">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t('webBrowserHands.lookup.newHelp')}
        </Text>
        <Select
          label={t('webBrowserHands.lookup.dataset')}
          placeholder={datasetsQ.isLoading ? t('webBrowserHands.loading') : t('webBrowserHands.lookup.pickDataset')}
          data={datasets.map((d) => ({ value: d.key, label: t('webBrowserHands.lookup.datasetOption', { name: d.label, n: d.rowCount }) }))}
          value={key}
          onChange={pick}
          searchable
          nothingFoundMessage={t('webBrowserHands.lookup.noDatasets')}
        />
        <Group grow align="flex-start">
          <Select
            label={t('webBrowserHands.lookup.nameColumn')}
            data={columns}
            value={nameColumn}
            onChange={setNameColumn}
            disabled={!dataset}
            required
          />
          <Select
            label={t('webBrowserHands.lookup.cityColumn')}
            data={columns}
            value={cityColumn}
            onChange={setCityColumn}
            disabled={!dataset}
            clearable
          />
        </Group>
        <MultiSelect
          label={t('webBrowserHands.lookup.extraColumns')}
          description={t('webBrowserHands.lookup.extraColumnsHelp')}
          data={columns.filter((c) => c !== nameColumn && c !== cityColumn)}
          value={extraColumns}
          onChange={setExtraColumns}
          disabled={!dataset}
          maxValues={3}
        />
        <Checkbox.Group
          label={t('webBrowserHands.lookup.sources')}
          value={sources}
          onChange={(v) => setSources(v as BrowserLookupSource[])}
        >
          <Group mt={4}>
            {BROWSER_LOOKUP_SOURCES.map((s) => (
              <Checkbox key={s} value={s} label={t(`webBrowserHands.source.${s}`)} />
            ))}
          </Group>
        </Checkbox.Group>
        <NumberInput
          label={t('webBrowserHands.lookup.limitRows')}
          description={t('webBrowserHands.lookup.limitRowsHelp')}
          value={limitRows}
          onChange={(v) => setLimitRows(typeof v === 'number' ? v : '')}
          min={1}
          max={100000}
          allowDecimal={false}
          w={220}
        />
        {isAdmin && (
          <MemberFilter
            members={members}
            value={userId}
            onChange={setUserId}
            label={t('webBrowserHands.lookup.whose')}
            placeholder={t('webBrowserHands.ask.myBrowser')}
          />
        )}
        <Text size="xs" c="dimmed">
          {t('webBrowserHands.lookup.paceNote')}
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('webBrowserHands.cancel')}
          </Button>
          <Button
            onClick={() => create.mutate()}
            loading={create.isPending}
            disabled={!key || !nameColumn || !sources.length}
          >
            {t('webBrowserHands.lookup.create')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
