'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ActionIcon,
  Avatar,
  Badge,
  Card,
  Group,
  Menu,
  Pagination,
  SegmentedControl,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import {
  IconDots,
  IconKey,
  IconMail,
  IconPlayerPlay,
  IconSearch,
  IconShieldCheck,
  IconUserOff,
  IconUsers,
  IconX,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { UserEmailsModal } from '@/components/email/UserEmailsModal';
import { useUserStatusMutation } from '../components/hooks';
import { dateTime, fromNow, num, roleColor, shortDate } from '../components/format';
import {
  ConfirmModal,
  EmptyState,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  ResetPasswordModal,
  ThLabel,
} from '../components/ui';
import type { AdminUserRow, AdminUsersResponse } from '../components/types';

const PAGE_SIZE = 25;

export default function PeoplePage() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [debounced] = useDebouncedValue(search.trim(), 300);
  const [resetEmail, setResetEmail] = useState<string | null>(null);
  const [statusTarget, setStatusTarget] = useState<AdminUserRow | null>(null);
  const [emailsUserId, setEmailsUserId] = useState<string | null>(null);

  // Links from an org's member list arrive as /admin/users?q=email.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('q');
    if (q) setSearch(q);
  }, []);

  useEffect(() => {
    setPage(1);
  }, [debounced, status]);

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['admin-users', debounced, status, page],
    queryFn: () =>
      api.get<AdminUsersResponse>('/admin/users', {
        ...(debounced ? { q: debounced } : {}),
        ...(status !== 'all' ? { status } : {}),
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
    retry: false,
  });

  const statusMutation = useUserStatusMutation(() => setStatusTarget(null));

  const users = data?.users ?? [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const suspending = statusTarget?.status !== 'suspended';

  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconUsers size={22} />}
        title="People"
        description="Every login on the platform, the organizations they belong to and when they last signed in."
      />

      <Card padding={0}>
        <Group justify="space-between" p="md" gap="sm" style={{ borderBottom: '1px solid var(--color-border-default)' }}>
          <TextInput
            placeholder="Search name or email"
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
          <SegmentedControl
            size="xs"
            value={status}
            onChange={setStatus}
            data={[
              { value: 'all', label: 'All' },
              { value: 'active', label: 'Active' },
              { value: 'suspended', label: 'Suspended' },
            ]}
          />
        </Group>

        {isLoading ? (
          <LoadingBlock label="Loading people…" />
        ) : error ? (
          <div style={{ padding: 16 }}>
            <ErrorBlock error={error} onRetry={() => void refetch()} />
          </div>
        ) : users.length === 0 ? (
          <EmptyState icon={<IconSearch size={22} />} title="Nobody matches" hint="Try another name, email or status." />
        ) : (
          <Table.ScrollContainer minWidth={960} type="native">
            <Table verticalSpacing={10} horizontalSpacing="md" style={{ opacity: isFetching ? 0.7 : 1, transition: 'opacity 0.15s' }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>
                    <ThLabel>Person</ThLabel>
                  </Table.Th>
                  <Table.Th>
                    <ThLabel>Status</ThLabel>
                  </Table.Th>
                  <Table.Th>
                    <ThLabel>Organizations</ThLabel>
                  </Table.Th>
                  <Table.Th>
                    <ThLabel>Last login</ThLabel>
                  </Table.Th>
                  <Table.Th>
                    <ThLabel>Created</ThLabel>
                  </Table.Th>
                  <Table.Th w={44} />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {users.map((u) => (
                  <Table.Tr key={u.id}>
                    <Table.Td>
                      <Group gap="sm" wrap="nowrap">
                        <Avatar size={32} radius="xl" name={u.name || u.email} color="initials" />
                        <div style={{ minWidth: 0 }}>
                          <Group gap={6} wrap="nowrap">
                            <Text size="sm" fw={600} truncate maw={220}>
                              {u.name}
                            </Text>
                            {u.isSuperAdmin ? (
                              <Tooltip label="Super admin" withArrow>
                                <Badge size="xs" variant="filled" color="primary" leftSection={<IconShieldCheck size={10} />}>
                                  Super
                                </Badge>
                              </Tooltip>
                            ) : null}
                          </Group>
                          <Text size="xs" c="dimmed" truncate maw={260}>
                            {u.email}
                          </Text>
                        </div>
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <Badge size="sm" variant="light" color={u.status === 'suspended' ? 'danger' : 'success'}>
                        {u.status}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      {u.organizations.length === 0 ? (
                        <Text size="xs" c="dimmed">
                          No organization
                        </Text>
                      ) : (
                        <Group gap={4} maw={380}>
                          {u.organizations.slice(0, 4).map((o) => (
                            <Badge
                              key={o.id}
                              component={Link}
                              href={`/admin/organizations/${o.id}`}
                              size="sm"
                              variant="light"
                              color={roleColor(o.role)}
                              style={{ cursor: 'pointer', textTransform: 'none' }}
                            >
                              {o.name}
                              <Text span size="10px" fw={500} c="dimmed" ml={4} tt="lowercase">
                                {o.role}
                              </Text>
                            </Badge>
                          ))}
                          {u.organizations.length > 4 ? (
                            <Tooltip
                              label={u.organizations
                                .slice(4)
                                .map((o) => `${o.name} (${o.role})`)
                                .join(', ')}
                              withArrow
                              multiline
                              maw={280}
                            >
                              <Badge size="sm" variant="outline" color="neutral.7">
                                +{u.organizations.length - 4}
                              </Badge>
                            </Tooltip>
                          ) : null}
                        </Group>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Tooltip label={dateTime(u.lastLoginAt)} withArrow disabled={!u.lastLoginAt}>
                        <Text size="sm" span c={u.lastLoginAt ? undefined : 'dimmed'} style={{ whiteSpace: 'nowrap' }}>
                          {fromNow(u.lastLoginAt)}
                        </Text>
                      </Tooltip>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                        {shortDate(u.createdAt)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Menu position="bottom-end" shadow="md" withinPortal width={200}>
                        <Menu.Target>
                          <ActionIcon variant="subtle" color="neutral" aria-label={`Actions for ${u.name}`}>
                            <IconDots size={18} />
                          </ActionIcon>
                        </Menu.Target>
                        <Menu.Dropdown>
                          <Menu.Label>{u.email}</Menu.Label>
                          <Menu.Item leftSection={<IconKey size={16} />} onClick={() => setResetEmail(u.email)}>
                            Reset password
                          </Menu.Item>
                          <Menu.Item leftSection={<IconMail size={16} />} onClick={() => setEmailsUserId(u.id)}>
                            Edit emails
                          </Menu.Item>
                          {u.status === 'suspended' ? (
                            <Menu.Item
                              leftSection={<IconPlayerPlay size={16} />}
                              color="success"
                              onClick={() => setStatusTarget(u)}
                            >
                              Reactivate login
                            </Menu.Item>
                          ) : !u.isSuperAdmin ? (
                            <Menu.Item leftSection={<IconUserOff size={16} />} color="danger" onClick={() => setStatusTarget(u)}>
                              Suspend login
                            </Menu.Item>
                          ) : null}
                        </Menu.Dropdown>
                      </Menu>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}

        {total > 0 ? (
          <Group justify="space-between" px="md" py="sm" style={{ borderTop: '1px solid var(--color-border-default)' }}>
            <Text size="xs" c="dimmed">
              {num((page - 1) * PAGE_SIZE + 1)}–{num(Math.min(page * PAGE_SIZE, total))} of {num(total)} people
            </Text>
            {pages > 1 ? <Pagination size="sm" total={pages} value={page} onChange={setPage} /> : null}
          </Group>
        ) : null}
      </Card>

      <ResetPasswordModal email={resetEmail} onClose={() => setResetEmail(null)} />
      <UserEmailsModal userId={emailsUserId} onClose={() => setEmailsUserId(null)} onSaved={() => refetch()} />
      <ConfirmModal
        opened={statusTarget !== null}
        title={suspending ? `Suspend ${statusTarget?.name ?? ''}?` : `Reactivate ${statusTarget?.name ?? ''}?`}
        confirmLabel={suspending ? 'Suspend login' : 'Reactivate login'}
        confirmColor={suspending ? 'danger' : 'success'}
        loading={statusMutation.isPending}
        onClose={() => setStatusTarget(null)}
        onConfirm={() =>
          statusTarget &&
          statusMutation.mutate({
            id: statusTarget.id,
            status: suspending ? 'suspended' : 'active',
            label: statusTarget.email,
          })
        }
      >
        {suspending
          ? `${statusTarget?.email} is signed out everywhere and cannot sign in to any organization until reactivated. Their data stays in place.`
          : `${statusTarget?.email} can sign in again with their existing password.`}
      </ConfirmModal>
    </Stack>
  );
}
