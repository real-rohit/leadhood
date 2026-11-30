'use client';

import { GroupFilter, useGroupFilter } from '@/components/task-engine/groups';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Chip,
  Group,
  Loader,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconPlus, IconSearch } from '@tabler/icons-react';
import { TaskEngineAdmin, type DelegationQuery, type ScoreColour } from '@/services/task-engine.service';
import { memberOptions, useTeamMembers } from '@/components/task-engine/settings/useTaskEngineRefs';
import { useOpsDrawers } from '@/components/task-engine/OpsDrawers';
import { useTe, type TeKey } from '@/i18n/task-engine';

const COLOUR: Record<ScoreColour, string> = { red: 'danger', yellow: 'caution', green: 'success' };

const day = (locale: string, iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '—';

function Tally({ value, label, active, red, onClick }: { value: number; label: string; active?: boolean; red?: boolean; onClick: () => void }) {
  return (
    <UnstyledButton onClick={onClick} aria-pressed={active}>
      <Paper
        withBorder
        radius="md"
        p="sm"
        style={{ cursor: 'pointer', borderColor: active ? 'var(--mantine-color-info-6)' : undefined, borderWidth: active ? 2 : undefined }}
      >
        <Text fz={24} fw={800} c={red && value ? 'danger.7' : undefined}>
          {value}
        </Text>
        <Text size="xs" c="dimmed">
          {label}
        </Text>
      </Paper>
    </UnstyledButton>
  );
}

/**
 * Delegation register (§10): every task given with Kaam do — done and open, any
 * period — with a tally that is also a filter. Rows open the task drawer.
 */
export default function DelegationRegisterPage() {
  const queryClient = useQueryClient();
  const { t, locale } = useTe();
  const { data: members } = useTeamMembers();
  const people = memberOptions(members);
  const [query, setQuery] = useState<DelegationQuery>({ status: 'all', dateField: 'given' });
  const [search, setSearch] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setQuery((q) => ({ ...q, q: search.trim() || undefined })), 300);
    return () => clearTimeout(id);
  }, [search]);
  const set = (patch: Partial<DelegationQuery>) => setQuery((q) => ({ ...q, ...patch }));
  const [groupId, setGroupId] = useGroupFilter('delegations');
  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ['task-engine-delegations', query, groupId],
    queryFn: () => TaskEngineAdmin.delegations({ ...query, groupId: groupId ?? undefined, limit: 200 }),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const { openTask, openPerson, drawers } = useOpsDrawers(() =>
    void queryClient.invalidateQueries({ queryKey: ['task-engine-delegations'] }),
  );
  const filtered =
    (query.status ?? 'all') !== 'all' ||
    !!query.timing ||
    !!query.colour ||
    !!query.doerUserId ||
    !!query.givenByUserId ||
    !!query.from ||
    !!query.to ||
    !!query.q ||
    !!query.needs;

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-end">
        <Stack gap={2}>
          <Title order={2}>{t('register.title')}</Title>
          <Text size="sm" c="dimmed">
            {t('register.subtitle')}
          </Text>
          <GroupFilter value={groupId} onChange={setGroupId} />
        </Stack>
        <Button component={Link} href="/dashboard/operations/kaam-do" leftSection={<IconPlus size={16} />}>
          {t('nav.kaamDo')}
        </Button>
      </Group>

      {data && (
        <SimpleGrid cols={{ base: 3, sm: 6 }} spacing="xs">
          <Tally value={data.tally.total} label={t('register.total')} active={!filtered} onClick={() => { setSearch(''); setQuery({ status: 'all', dateField: query.dateField }); }} />
          <Tally value={data.tally.open} label={t('register.open')} active={query.status === 'open'} onClick={() => set({ status: query.status === 'open' ? 'all' : 'open' })} />
          <Tally value={data.tally.done} label={t('register.done')} active={query.status === 'done'} onClick={() => set({ status: query.status === 'done' ? 'all' : 'done' })} />
          <Tally value={data.tally.doneOnTime} label={t('register.onTime')} active={query.timing === 'on_time'} onClick={() => set({ timing: query.timing === 'on_time' ? undefined : 'on_time' })} />
          <Tally value={data.tally.doneLate} label={t('register.late')} red active={query.timing === 'late'} onClick={() => set({ timing: query.timing === 'late' ? undefined : 'late' })} />
          <Tally value={data.tally.red} label={t('colour.red')} red active={query.colour === 'red'} onClick={() => set({ colour: query.colour === 'red' ? undefined : 'red' })} />
        </SimpleGrid>
      )}
      <Group>
        <Chip checked={query.needs === 'waiting'} onChange={(on) => set({ needs: on ? 'waiting' : undefined })}>
          {t('dflow.waitingFilter')}
        </Chip>
      </Group>

      <Card withBorder radius="lg" p="md">
        <Stack gap="sm">
          <Group gap="sm" align="flex-end" wrap="wrap">
            <TextInput
              leftSection={<IconSearch size={16} />}
              placeholder={t('register.search')}
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
              w={{ base: '100%', sm: 240 }}
            />
            <Select
              label={t('peek.doer')}
              data={people}
              value={query.doerUserId ?? null}
              onChange={(v) => set({ doerUserId: v ?? undefined })}
              placeholder={t('followUp.everyone')}
              clearable
              searchable
              w={{ base: '100%', sm: 180 }}
            />
            <Select
              label={t('peek.givenBy')}
              data={people}
              value={query.givenByUserId ?? null}
              onChange={(v) => set({ givenByUserId: v ?? undefined })}
              placeholder={t('followUp.everyone')}
              clearable
              searchable
              w={{ base: '100%', sm: 180 }}
            />
            <Select
              label={t('register.colour')}
              data={(['danger', 'caution', 'success'] as const).map((c) => ({ value: c, label: t(`colour.${c}` as TeKey) }))}
              value={query.colour ?? null}
              onChange={(v) => set({ colour: (v as ScoreColour) ?? undefined })}
              placeholder={t('register.anyColour')}
              clearable
              w={{ base: '100%', sm: 150 }}
            />
          </Group>
          <Group gap="sm" align="flex-end" wrap="wrap">
            <Stack gap={4}>
              <Text size="sm" fw={500}>
                {t('register.status')}
              </Text>
              <SegmentedControl
                size="xs"
                value={query.status ?? 'all'}
                onChange={(v) => set({ status: v as DelegationQuery['status'] })}
                data={[
                  { value: 'all', label: t('followUp.filterAll') },
                  { value: 'open', label: t('register.open') },
                  { value: 'done', label: t('register.done') },
                ]}
              />
            </Stack>
            <Stack gap={4}>
              <Text size="sm" fw={500}>
                {t('register.dateField')}
              </Text>
              <SegmentedControl
                size="xs"
                value={query.dateField ?? 'given'}
                onChange={(v) => set({ dateField: v as DelegationQuery['dateField'] })}
                data={[
                  { value: 'given', label: t('register.dateGiven') },
                  { value: 'done', label: t('register.dateDone') },
                  { value: 'due', label: t('register.dateDue') },
                ]}
              />
            </Stack>
            <TextInput type="date" label={t('register.from')} value={query.from ?? ''} onChange={(e) => set({ from: e.currentTarget.value || undefined })} w={160} />
            <TextInput type="date" label={t('register.to')} value={query.to ?? ''} onChange={(e) => set({ to: e.currentTarget.value || undefined })} w={160} />
            {filtered && (
              <Button variant="subtle" size="sm" onClick={() => { setSearch(''); setQuery({ status: 'all', dateField: 'given' }); }}>
                {t('register.clear')}
              </Button>
            )}
            {isFetching && <Loader size="xs" />}
          </Group>
        </Stack>
      </Card>

      <Card withBorder radius="lg" p={0}>
        {isLoading ? (
          <Center h={160}>
            <Loader />
          </Center>
        ) : error || !data ? (
          <Center h={160}>
            <Text c="dimmed">{(error as any)?.message || t('common.loadFailed')}</Text>
          </Center>
        ) : !data.rows.length ? (
          <Center h={120}>
            <Text c="dimmed">{t('register.empty')}</Text>
          </Center>
        ) : (
          <Table.ScrollContainer minWidth={760}>
            <Table verticalSpacing="sm" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('register.colour')}</Table.Th>
                  <Table.Th>{t('checklist.colTask')}</Table.Th>
                  <Table.Th>{t('peek.doer')}</Table.Th>
                  <Table.Th>{t('peek.givenBy')}</Table.Th>
                  <Table.Th>{t('register.dateGiven')}</Table.Th>
                  <Table.Th>{t('peek.due')}</Table.Th>
                  <Table.Th>{t('register.dateDone')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.rows.map((r) => (
                  <Table.Tr key={r.taskId} onClick={() => openTask(r.taskId)} style={{ cursor: 'pointer' }}>
                    <Table.Td>
                      <Badge color={COLOUR[r.colour]} variant={r.colour === 'green' ? 'light' : 'filled'}>
                        {t(`colour.${r.colour}` as TeKey)}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" fw={600} td={r.status === 'done' ? 'line-through' : undefined}>
                        {r.title}
                      </Text>
                      {r.dueChangeCount > 0 && (
                        <Text size="xs" c="dimmed">
                          {t('work.dateChanged', { n: r.dueChangeCount })}
                        </Text>
                      )}
                      {(r.check === 'pending' || r.check === 'sent_back' || r.check === 'ok' || r.timeAsk || r.followUpOf || r.priority === 'high' || r.priority === 'urgent') && (
                        <Group gap={4} mt={2}>
                          {(r.priority === 'high' || r.priority === 'urgent') && (
                            <Badge size="xs" color={r.priority === 'urgent' ? 'danger' : 'warning'}>{t(`dflow.${r.priority}` as TeKey)}</Badge>
                          )}
                          {r.check === 'pending' && <Badge size="xs" color="info">{t('dflow.checkPending')}</Badge>}
                          {r.check === 'sent_back' && <Badge size="xs" color="danger" variant="light">{t('dflow.sentBack')}</Badge>}
                          {r.check === 'ok' && <Badge size="xs" color="success" variant="light">{t('dflow.checkedOk')}</Badge>}
                          {r.timeAsk && <Badge size="xs" color="warning">{t('dflow.timeAskTitle')}</Badge>}
                          {r.followUpOf && <Badge size="xs" color="neutral" variant="light">{t('dflow.followUpOf')}</Badge>}
                        </Group>
                      )}
                      {(r.remark || r.lastUpdate) && (
                        <Text size="xs" c="dimmed" lineClamp={2}>
                          {r.remark ? `${t('dflow.remark')}: ${r.remark}` : `${t('dflow.lastUpdate')}: ${r.lastUpdate!.note}`}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      {r.doerUserId ? (
                        <Anchor
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            openPerson(r.doerUserId!, r.doer);
                          }}
                        >
                          {r.doer ?? '—'}
                        </Anchor>
                      ) : (
                        '—'
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{r.givenBy ?? '—'}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{day(locale, r.givenAt)}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{r.dueAt ? day(locale, r.dueAt) : t('work.noDeadline')}</Text>
                    </Table.Td>
                    <Table.Td>
                      {r.doneAt ? (
                        <Text size="sm" c={r.doneLate ? 'danger.7' : undefined}>
                          {day(locale, r.doneAt)}
                          {r.doneLate ? ` · ${t('register.doneLate')}` : ''}
                        </Text>
                      ) : (
                        <Text size="sm" c="dimmed">
                          —
                        </Text>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
        {data?.more && (
          <Text size="xs" c="dimmed" p="sm">
            {t('register.more', { n: data.rows.length })}
          </Text>
        )}
      </Card>
      {drawers}
    </Stack>
  );
}
