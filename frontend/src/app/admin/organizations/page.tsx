'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  ActionIcon,
  Avatar,
  Button,
  Card,
  Group,
  ScrollArea,
  SegmentedControl,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import {
  IconBuildingSkyscraper,
  IconRefresh,
  IconSearch,
  IconUserPlus,
  IconX,
} from '@tabler/icons-react';
import dayjs from 'dayjs';
import api from '@/utils/api';
import MergeAccountsModal from '../MergeAccountsModal';
import OrgActionsMenu from '../components/OrgActionsMenu';
import { useInvalidateAdmin, useOpenTenant } from '../components/hooks';
import { compactNum, fromNow, money, num, shortDate } from '../components/format';
import {
  EmptyState,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  SortHeader,
  SubscriptionBadges,
  ThLabel,
  type SortDir,
} from '../components/ui';
import classes from '../components/admin.module.css';
import type { AdminOrgRow } from '../components/types';

type SortKey =
  | 'name'
  | 'status'
  | 'members'
  | 'leads'
  | 'messages'
  | 'whatsapp'
  | 'ai'
  | 'activity'
  | 'created';

const STATUS_ORDER: Record<string, number> = { active: 0, trial: 1, expired: 2, suspended: 3 };

function sortValue(org: AdminOrgRow, key: SortKey): number | string {
  switch (key) {
    case 'name':
      return org.name.toLowerCase();
    case 'status':
      return STATUS_ORDER[org.subscription?.status ?? 'active'] ?? 9;
    case 'members':
      return org.membersCount;
    case 'leads':
      return org.leadsTotal;
    case 'messages':
      return org.messages7d;
    case 'whatsapp':
      // Most disconnected numbers first when descending.
      return org.whatsapp.total - org.whatsapp.connected;
    case 'ai':
      return org.aiCost30d;
    case 'activity':
      return org.lastActivityAt ? dayjs(org.lastActivityAt).valueOf() : 0;
    case 'created':
      return dayjs(org.createdAt).valueOf();
  }
}

function OwnersCell({ owners }: { owners: AdminOrgRow['owners'] }) {
  if (owners.length === 0) {
    return (
      <Text size="xs" c="caution.8" fw={500}>
        No owner
      </Text>
    );
  }
  const [first, ...rest] = owners;
  const cell = (
    <Group gap={8} wrap="nowrap">
      <Avatar size={28} radius="xl" name={first.name || first.email} color="initials" />
      <div style={{ minWidth: 0 }}>
        <Text size="sm" fw={500} truncate maw={160}>
          {first.name}
          {rest.length > 0 ? (
            <Text span size="xs" c="dimmed" fw={600}>
              {' '}
              +{rest.length}
            </Text>
          ) : null}
        </Text>
        <Text size="xs" c="dimmed" truncate maw={160}>
          {first.email}
        </Text>
      </div>
    </Group>
  );
  if (rest.length === 0) return cell;
  return (
    <Tooltip
      withArrow
      multiline
      label={
        <Stack gap={2}>
          {owners.map((o) => (
            <Text key={o.id} size="xs">
              {o.name} · {o.email}
            </Text>
          ))}
        </Stack>
      }
    >
      {cell}
    </Tooltip>
  );
}

export default function OrganizationsPage() {
  const router = useRouter();
  const { open, openingId } = useOpenTenant();
  const invalidate = useInvalidateAdmin();
  const [mergeOrg, setMergeOrg] = useState<{ id: string; name: string } | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: 'created', dir: 'desc' });

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['admin-organizations'],
    queryFn: () => api.get<{ organizations: AdminOrgRow[] }>('/admin/organizations'),
    retry: false,
  });

  const all = useMemo(() => data?.organizations ?? [], [data]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: all.length, active: 0, trial: 0, expired: 0, suspended: 0 };
    for (const o of all) c[o.subscription?.status ?? 'active'] = (c[o.subscription?.status ?? 'active'] ?? 0) + 1;
    return c;
  }, [all]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = all.filter((o) => {
      if (status !== 'all' && (o.subscription?.status ?? 'active') !== status) return false;
      if (!q) return true;
      return (
        o.name.toLowerCase().includes(q) ||
        o.slug.toLowerCase().includes(q) ||
        o.owners.some((w) => w.email.toLowerCase().includes(q) || w.name.toLowerCase().includes(q))
      );
    });
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const va = sortValue(a, sort.key);
      const vb = sortValue(b, sort.key);
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
      return a.name.localeCompare(b.name);
    });
  }, [all, search, status, sort]);

  const onSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : 'desc' }));

  const sh = (label: string, key: SortKey, align: 'left' | 'right' = 'left') => (
    <SortHeader label={label} sortKey={key} sort={sort} onSort={onSort} align={align} />
  );

  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconBuildingSkyscraper size={22} />}
        title="Organizations"
        description="Every tenant on the platform with its usage. Click a row for details."
        actions={
          <>
            <Tooltip label="Refresh">
              <ActionIcon variant="light" size="lg" aria-label="Refresh" loading={isFetching} onClick={() => void refetch()}>
                <IconRefresh size={18} />
              </ActionIcon>
            </Tooltip>
            <Button component={Link} href="/admin/onboard" leftSection={<IconUserPlus size={16} />} size="sm">
              Onboard tenant
            </Button>
          </>
        }
      />

      <Card padding={0}>
        <Group justify="space-between" p="md" gap="sm" style={{ borderBottom: '1px solid var(--color-border-default)' }}>
          <TextInput
            placeholder="Search name, slug or owner email"
            leftSection={<IconSearch size={16} />}
            rightSection={
              search ? (
                <ActionIcon variant="subtle" color="neutral" size="sm" onClick={() => setSearch('')} aria-label="Clear search">
                  <IconX size={14} />
                </ActionIcon>
              ) : null
            }
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            w={{ base: '100%', sm: 320 }}
            size="sm"
          />
          <ScrollArea type="never" maw="100%">
            <SegmentedControl
              size="xs"
              value={status}
              onChange={setStatus}
              data={[
                { value: 'all', label: `All ${counts.all}` },
                { value: 'active', label: `Active ${counts.active}` },
                { value: 'trial', label: `Trial ${counts.trial}` },
                { value: 'expired', label: `Expired ${counts.expired}` },
                { value: 'suspended', label: `Suspended ${counts.suspended}` },
              ]}
            />
          </ScrollArea>
        </Group>

        {isLoading ? (
          <LoadingBlock label="Loading organizations…" />
        ) : error ? (
          <div style={{ padding: 16 }}>
            <ErrorBlock error={error} onRetry={() => void refetch()} />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<IconSearch size={22} />}
            title={all.length === 0 ? 'No organizations yet' : 'No organization matches'}
            hint={all.length === 0 ? 'Onboard the first tenant to see it here.' : 'Try a different search or status.'}
          />
        ) : (
          <Table.ScrollContainer minWidth={1040} type="native">
            <Table verticalSpacing={10} horizontalSpacing="sm" className={classes.table} highlightOnHover={false}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{sh('Organization', 'name')}</Table.Th>
                  <Table.Th>
                    <ThLabel>Owners</ThLabel>
                  </Table.Th>
                  <Table.Th>{sh('Status', 'status')}</Table.Th>
                  <Table.Th>{sh('Team', 'members', 'right')}</Table.Th>
                  <Table.Th>{sh('Leads', 'leads', 'right')}</Table.Th>
                  <Table.Th>{sh('Msgs 7d', 'messages', 'right')}</Table.Th>
                  <Table.Th>{sh('WhatsApp', 'whatsapp', 'right')}</Table.Th>
                  <Table.Th>{sh('AI 30d', 'ai', 'right')}</Table.Th>
                  <Table.Th>
                    <Stack gap={2}>
                      {sh('Last active', 'activity')}
                      {sh('Created', 'created')}
                    </Stack>
                  </Table.Th>
                  <Table.Th w={44} />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((org) => {
                  const waDown = org.whatsapp.total - org.whatsapp.connected;
                  return (
                    <Table.Tr
                      key={org.id}
                      className={classes.clickRow}
                      onClick={() => router.push(`/admin/organizations/${org.id}`)}
                    >
                      <Table.Td>
                        <Text size="sm" fw={600} truncate maw={190}>
                          {org.name}
                        </Text>
                        <Text size="xs" c="dimmed" ff="monospace" truncate maw={190}>
                          {org.slug}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <OwnersCell owners={org.owners} />
                      </Table.Td>
                      <Table.Td>
                        <SubscriptionBadges subscription={org.subscription} />
                      </Table.Td>
                      <Table.Td ta="right">
                        <Text size="sm">{num(org.membersCount)}</Text>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Text size="sm" fw={500}>
                          {compactNum(org.leadsTotal)}
                        </Text>
                        <Text size="xs" c={org.leads7d > 0 ? 'success.7' : 'dimmed'}>
                          +{num(org.leads7d)} 7d
                        </Text>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Text size="sm">{compactNum(org.messages7d)}</Text>
                      </Table.Td>
                      <Table.Td ta="right">
                        {org.whatsapp.total === 0 ? (
                          <Text size="sm" c="dimmed">
                            —
                          </Text>
                        ) : (
                          <Tooltip label={waDown > 0 ? `${waDown} disconnected` : 'All connected'} withArrow>
                            <Text size="sm" fw={600} c={waDown > 0 ? 'danger' : 'success.7'} span>
                              {org.whatsapp.connected}/{org.whatsapp.total}
                            </Text>
                          </Tooltip>
                        )}
                      </Table.Td>
                      <Table.Td ta="right">
                        <Text size="sm">{money(org.aiCost30d)}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Tooltip label={org.lastActivityAt ? dayjs(org.lastActivityAt).format('D MMM YYYY, HH:mm') : 'No activity'} withArrow>
                          <Text size="sm" c={org.lastActivityAt ? undefined : 'dimmed'} style={{ whiteSpace: 'nowrap' }}>
                            {fromNow(org.lastActivityAt)}
                          </Text>
                        </Tooltip>
                        <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                          Created {shortDate(org.createdAt)}
                        </Text>
                      </Table.Td>
                      <Table.Td onClick={(e) => e.stopPropagation()}>
                        <OrgActionsMenu
                          org={org}
                          opening={openingId === org.id}
                          onViewTenant={() => void open(org.id)}
                          onMerge={() => setMergeOrg({ id: org.id, name: org.name })}
                        />
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
        {rows.length > 0 ? (
          <Text size="xs" c="dimmed" px="md" py="sm" style={{ borderTop: '1px solid var(--color-border-default)' }}>
            Showing {rows.length} of {all.length} organizations
          </Text>
        ) : null}
      </Card>

      <MergeAccountsModal
        org={mergeOrg}
        onClose={() => {
          setMergeOrg(null);
          void invalidate();
        }}
      />
    </Stack>
  );
}
