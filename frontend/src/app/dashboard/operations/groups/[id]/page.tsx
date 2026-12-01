'use client';

import React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  Alert,
  Anchor,
  Badge,
  Center,
  Group,
  Loader,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  Title,
} from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TaskEngineAdmin } from '@/services/task-engine.service';
import { GroupCard } from '@/components/task-engine/GroupCards';
import { useOpsDrawers } from '@/components/task-engine/OpsDrawers';
import { CopyGroupButton, MoveChainsButton, SwitchGroupChains } from '@/components/task-engine/BulkActions';
import { useMyAccess } from '@/components/task-engine/settings/useTaskEngineRefs';
import { useRouter } from 'next/navigation';
import { Checkbox } from '@mantine/core';
import { useTe, type TeKey } from '@/i18n/task-engine';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';

/** One group's page (G2): its sub-groups, chains, open work and who holds it. */
export default function GroupDetailPage() {
  const { t, locale } = useTe();
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const key = ['task-engine-group-overview', id];
  const { data, isLoading, error } = useQuery({
    queryKey: key,
    queryFn: () => TaskEngineAdmin.groupOverview(id),
    refetchInterval: 60_000,
  });
  const { openTask, openPerson, drawers } = useOpsDrawers(() => void qc.invalidateQueries({ queryKey: key }));
  const router = useRouter();
  const canGroups = useMyAccess().can('groups');
  const [picked, setPicked] = React.useState<string[]>([]);
  const [tab, setTab] = React.useState<string | null>('work');
  useMcpHintsTab(tab);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ['task-engine-groups-overview'] });
    setPicked([]);
  };

  if (isLoading)
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  if (error || !data)
    return <Alert color="danger">{(error as any)?.message || t('common.loadFailed')}</Alert>;

  const title = data.group.id === 'none' ? t('groupsOv.none') : (data.group.path ?? data.group.name ?? '');
  const day = (iso: string | null) =>
    iso ? new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : t('work.noDeadline');

  return (
    <Stack gap="lg">
      <Stack gap={2}>
        <Anchor component={Link} href="/dashboard/operations/groups" size="sm">
          ‹ {t('groupsOv.title')}
        </Anchor>
        <Title order={2}>{title}</Title>
        {canGroups && data.group.id !== 'none' && (
          <Group gap="xs" mt={4}>
            <SwitchGroupChains groupId={data.group.id} onDone={refresh} />
            <CopyGroupButton
              groupId={data.group.id}
              groupName={title}
              onDone={(id) => (id ? router.push(`/dashboard/operations/groups/${id}`) : refresh())}
            />
          </Group>
        )}
      </Stack>
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
        <GroupCard title={t('groupsOv.allInGroup')} n={data.numbers} color={data.group.color} />
        {data.subGroups.map((s) => (
          <GroupCard key={s.id} href={`/dashboard/operations/groups/${s.id}`} title={s.name} n={s} />
        ))}
      </SimpleGrid>

      <Tabs value={tab} onChange={setTab} keepMounted={false}>
        <Tabs.List>
          <Tabs.Tab value="work">{t('groupsOv.tabWork', { n: data.tasks.length })}</Tabs.Tab>
          <Tabs.Tab value="chains">{t('groupsOv.tabChains', { n: data.chains.length })}</Tabs.Tab>
          <Tabs.Tab value="people">{t('groupsOv.tabPeople', { n: data.people.length })}</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="work" pt="md">
          {!data.tasks.length ? (
            <Text c="dimmed">{t('groupsOv.noWork')}</Text>
          ) : (
            <Table.ScrollContainer minWidth={640}>
              <Table highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('groupsOv.colTask')}</Table.Th>
                    <Table.Th>{t('groupsOv.colChain')}</Table.Th>
                    <Table.Th>{t('groupsOv.colWho')}</Table.Th>
                    <Table.Th>{t('groupsOv.colDue')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.tasks.map((task) => (
                    <Table.Tr key={task.id} onClick={() => openTask(task.id)} style={{ cursor: 'pointer' }}>
                      <Table.Td>
                        <Group gap={6} wrap="nowrap">
                          {task.kind && (
                            <Badge size="xs" variant="light">
                              {t(`kind.${task.kind}` as TeKey)}
                            </Badge>
                          )}
                          <Text size="sm">{task.title}</Text>
                          {task.status === 'blocked' && (
                            <Badge size="xs" color="warning">
                              {t('work.blocked')}
                            </Badge>
                          )}
                          {task.status === 'on_hold' && (
                            <Badge size="xs" color="neutral">
                              {t('hold.button')}
                            </Badge>
                          )}
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" c="dimmed">
                          {task.chainName ?? '—'}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{task.holder ?? '—'}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" c={task.isLate ? 'danger.7' : undefined} fw={task.isLate ? 600 : undefined}>
                          {day(task.dueAt)}
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          )}
        </Tabs.Panel>

        <Tabs.Panel value="chains" pt="md">
          {!data.chains.length ? (
            <Text c="dimmed">{t('groupsOv.noChains')}</Text>
          ) : (
            <Stack gap="xs">
            {canGroups && <MoveChainsButton chainIds={picked} onDone={refresh} />}
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('groupsOv.colChain')}</Table.Th>
                  <Table.Th>{t('groupsOv.running')}</Table.Th>
                  <Table.Th>{t('groupsOv.open')}</Table.Th>
                  <Table.Th>{t('groupsOv.late')}</Table.Th>
                  <Table.Th>{t('health.title')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.chains.map((c) => (
                  <Table.Tr key={c.id}>
                    <Table.Td>
                      <Group gap={6}>
                        {canGroups && (
                          <Checkbox
                            size="xs"
                            checked={picked.includes(c.id)}
                            onChange={(e) =>
                              setPicked((p) => (e.currentTarget.checked ? [...p, c.id] : p.filter((x) => x !== c.id)))
                            }
                          />
                        )}
                        <Anchor component={Link} href={`/dashboard/operations/board?chain=${c.id}`} size="sm">
                          {c.name}
                        </Anchor>
                        {!c.active && (
                          <Badge size="xs" color="neutral">
                            {t('checklist.off')}
                          </Badge>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td>{c.running}</Table.Td>
                    <Table.Td>{c.open}</Table.Td>
                    <Table.Td c={c.late ? 'danger.7' : undefined}>{c.late}</Table.Td>
                    <Table.Td>
                      {c.blockers > 0 ? (
                        <Badge color="danger" size="sm">
                          {t('groupsOv.blockers', { n: c.blockers })}
                        </Badge>
                      ) : c.warnings > 0 ? (
                        <Badge color="warning" size="sm">
                          {t('groupsOv.warnings', { n: c.warnings })}
                        </Badge>
                      ) : (
                        <Text size="sm" c="dimmed">
                          ✓
                        </Text>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            </Stack>
          )}
        </Tabs.Panel>

        <Tabs.Panel value="people" pt="md">
          {!data.people.length ? (
            <Text c="dimmed">{t('groupsOv.noWork')}</Text>
          ) : (
            <Table highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('groupsOv.colWho')}</Table.Th>
                  <Table.Th>{t('groupsOv.open')}</Table.Th>
                  <Table.Th>{t('groupsOv.late')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.people.map((p) => (
                  <Table.Tr key={p.userId} onClick={() => openPerson(p.userId, p.name)} style={{ cursor: 'pointer' }}>
                    <Table.Td>{p.name ?? '—'}</Table.Td>
                    <Table.Td>{p.open}</Table.Td>
                    <Table.Td c={p.late ? 'danger.7' : undefined}>{p.late}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Tabs.Panel>
      </Tabs>
      {drawers}
    </Stack>
  );
}
