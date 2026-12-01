'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Modal,
  Paper,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconArrowLeft, IconMailOff, IconPlus, IconSearch, IconTrash } from '@tabler/icons-react';
import dayjs from 'dayjs';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useT, type AppKey } from '@/i18n/app';

type Reason = 'bounce' | 'complaint' | 'manual';
type Suppression = { id: string; address: string; reason: Reason; detail: string | null; createdAt: string };
type ListResponse = {
  items: Suppression[];
  total: number;
  page: number;
  limit: number;
  stats: { sent: number; bounces: number; complaints: number; bounceRate: number | null; complaintRate: number | null };
};

const LIMIT = 50;
const REASON_COLOR: Record<Reason, string> = { bounce: 'orange', complaint: 'red', manual: 'gray' };
const REMOVE_TEXT: Record<Reason, AppKey> = {
  bounce: 'webEmailSending.sup.removeBounce',
  complaint: 'webEmailSending.sup.removeComplaint',
  manual: 'webEmailSending.sup.removeManual',
};

/** Settings → Email → Do-not-send list: hard bounces, spam complaints and addresses added by hand. Owner only. */
export default function EmailSuppressionsPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const { userProfile } = useAuthStore();
  const isOwner = (userProfile?.role || '').toLowerCase() === 'owner' || !!userProfile?.isSuperAdmin;
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [reason, setReason] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [removing, setRemoving] = useState<Suppression | null>(null);
  const [adding, setAdding] = useState<{ address: string; detail: string } | null>(null);

  useEffect(() => {
    const h = setTimeout(() => {
      setDebounced(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(h);
  }, [search]);

  const queryKey = ['email', 'suppressions', debounced, reason, page];
  const list = useQuery({
    queryKey,
    enabled: isOwner,
    placeholderData: keepPreviousData,
    queryFn: () => {
      const q = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
      if (debounced) q.set('search', debounced);
      if (reason) q.set('reason', reason);
      return api.get<ListResponse>(`/email/suppressions?${q.toString()}`);
    },
  });
  const failed = (err: any) => notifications.show({ color: 'red', message: err?.message || t('webEmailSending.failed') });
  const refresh = () => qc.invalidateQueries({ queryKey: ['email', 'suppressions'] });

  const remove = useMutation({
    mutationFn: (s: Suppression) => api.delete(`/email/suppressions/${s.id}`),
    onSuccess: (_r, s) => {
      setRemoving(null);
      notifications.show({ color: 'green', message: t('webEmailSending.sup.removed', { address: s.address }) });
      refresh();
    },
    onError: failed,
  });
  const add = useMutation({
    mutationFn: (v: { address: string; detail: string }) =>
      api.post<Suppression>('/email/suppressions', { address: v.address.trim(), detail: v.detail.trim() || undefined }),
    onSuccess: (s) => {
      setAdding(null);
      notifications.show({ color: 'green', message: t('webEmailSending.sup.added', { address: s.address }) });
      refresh();
    },
    onError: failed,
  });

  const header = (
    <div>
      <Anchor component={Link} href="/dashboard/settings/email" size="sm">
        <Group gap={4}>
          <IconArrowLeft size={14} />
          {t('webEmailSending.sup.back')}
        </Group>
      </Anchor>
      <Group justify="space-between" mt="xs" wrap="wrap">
        <Group gap="xs">
          <IconMailOff size={22} />
          <Title order={3}>{t('webEmailSending.sup.title')}</Title>
        </Group>
        {isOwner && (
          <Button leftSection={<IconPlus size={14} />} onClick={() => setAdding({ address: '', detail: '' })}>
            {t('webEmailSending.sup.add')}
          </Button>
        )}
      </Group>
      <Text size="sm" c="dimmed" maw={720}>
        {t('webEmailSending.sup.intro')}
      </Text>
    </div>
  );

  if (!isOwner) {
    return (
      <Stack>
        {header}
        <Alert color="gray">{t('webEmailSending.sup.ownerOnly')}</Alert>
      </Stack>
    );
  }

  const data = list.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / LIMIT)) : 1;

  return (
    <Stack>
      {header}

      {data && (
        <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
          <StatBox label={t('webEmailSending.sup.onList')} value={String(data.total)} />
          <StatBox label={`${t('webEmailSending.sent')} · ${t('webEmailSending.statsTitle')}`} value={String(data.stats.sent)} />
          <StatBox
            label={t('webEmailSending.bounceRate')}
            value={t('webEmailSending.rateCount', { rate: data.stats.bounceRate ?? 0, count: data.stats.bounces })}
            warn={(data.stats.bounceRate ?? 0) > 5}
          />
          <StatBox
            label={t('webEmailSending.complaintRate')}
            value={t('webEmailSending.rateCount', { rate: data.stats.complaintRate ?? 0, count: data.stats.complaints })}
            warn={(data.stats.complaintRate ?? 0) > 0.1}
          />
        </SimpleGrid>
      )}

      <Group gap="xs" wrap="wrap">
        <TextInput
          style={{ flex: 1, minWidth: 200, maxWidth: 360 }}
          leftSection={<IconSearch size={14} />}
          placeholder={t('webEmailSending.sup.search')}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
        />
        <Select
          w={200}
          placeholder={t('webEmailSending.sup.allReasons')}
          clearable
          value={reason}
          onChange={(v) => {
            setReason(v);
            setPage(1);
          }}
          data={(['bounce', 'complaint', 'manual'] as Reason[]).map((r) => ({
            value: r,
            label: t(`webEmailSending.sup.reason.${r}` as AppKey),
          }))}
        />
      </Group>

      {list.isLoading ? (
        <Stack gap={6}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} height={36} radius="sm" />
          ))}
        </Stack>
      ) : list.isError ? (
        <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />}>
          <Group justify="space-between">
            <Text size="sm">{t('webEmailSending.sup.loadError')}</Text>
            <Button size="compact-sm" variant="light" color="red" onClick={() => list.refetch()}>
              {t('webEmailSending.retry')}
            </Button>
          </Group>
        </Alert>
      ) : !data?.items.length ? (
        <Paper withBorder radius="md" p="lg" style={{ borderStyle: 'dashed' }}>
          <Stack align="center" gap={4}>
            <IconMailOff size={28} />
            <Text size="sm" c="dimmed" ta="center">
              {debounced || reason ? t('webEmailSending.sup.emptySearch') : t('webEmailSending.sup.empty')}
            </Text>
          </Stack>
        </Paper>
      ) : (
        <Paper withBorder radius="md">
          <Table.ScrollContainer minWidth={640}>
            <Table verticalSpacing="xs" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webEmailSending.sup.colAddress')}</Table.Th>
                  <Table.Th>{t('webEmailSending.sup.colReason')}</Table.Th>
                  <Table.Th>{t('webEmailSending.sup.colDetail')}</Table.Th>
                  <Table.Th>{t('webEmailSending.sup.colDate')}</Table.Th>
                  <Table.Th w={50} />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.items.map((s) => (
                  <Table.Tr key={s.id}>
                    <Table.Td>
                      <Text size="sm" fw={500}>
                        {s.address}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Badge color={REASON_COLOR[s.reason]} variant="light">
                        {t(`webEmailSending.sup.reason.${s.reason}` as AppKey)}
                      </Badge>
                    </Table.Td>
                    <Table.Td maw={320}>
                      <Text size="xs" c="dimmed" lineClamp={2} title={s.detail || undefined}>
                        {s.detail || '—'}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{dayjs(s.createdAt).format('D MMM YYYY')}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Tooltip label={t('webEmailSending.sup.remove')}>
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          aria-label={t('webEmailSending.sup.remove')}
                          onClick={() => setRemoving(s)}
                        >
                          <IconTrash size={16} />
                        </ActionIcon>
                      </Tooltip>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          <Group justify="space-between" p="xs">
            <Text size="xs" c="dimmed">
              {t('webEmailSending.sup.total', { count: data.total })}
            </Text>
            {pages > 1 && (
              <Group gap={4}>
                <Button size="compact-sm" variant="default" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  {t('webEmailSending.sup.prev')}
                </Button>
                <Text size="xs">
                  {page} / {pages}
                </Text>
                <Button size="compact-sm" variant="default" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                  {t('webEmailSending.sup.next')}
                </Button>
              </Group>
            )}
          </Group>
        </Paper>
      )}

      <Modal
        opened={!!removing}
        onClose={() => setRemoving(null)}
        title={removing ? t('webEmailSending.sup.removeTitle', { address: removing.address }) : ''}
      >
        {removing && (
          <Stack>
            <Text size="sm">{t(REMOVE_TEXT[removing.reason])}</Text>
            {removing.reason !== 'manual' && (
              <Alert color="orange" variant="light" icon={<IconAlertTriangle size={16} />}>
                <Text size="sm">{t('webEmailSending.sup.removeWarn')}</Text>
              </Alert>
            )}
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setRemoving(null)}>
                {t('webEmailSending.cancel')}
              </Button>
              <Button color="red" loading={remove.isPending} onClick={() => remove.mutate(removing)}>
                {t('webEmailSending.sup.removeYes')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal opened={!!adding} onClose={() => setAdding(null)} title={t('webEmailSending.sup.addTitle')}>
        {adding && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (adding.address.trim()) add.mutate(adding);
            }}
          >
            <Stack>
              <TextInput
                label={t('webEmailSending.sup.addAddress')}
                placeholder="name@example.com"
                type="email"
                required
                data-autofocus
                value={adding.address}
                onChange={(e) => setAdding({ ...adding, address: e.currentTarget.value })}
              />
              <TextInput
                label={t('webEmailSending.sup.addDetail')}
                placeholder={t('webEmailSending.sup.addDetailPlaceholder')}
                value={adding.detail}
                onChange={(e) => setAdding({ ...adding, detail: e.currentTarget.value })}
              />
              <Group justify="flex-end">
                <Button variant="default" onClick={() => setAdding(null)}>
                  {t('webEmailSending.cancel')}
                </Button>
                <Button type="submit" loading={add.isPending} disabled={!adding.address.trim()}>
                  {t('webEmailSending.sup.addSave')}
                </Button>
              </Group>
            </Stack>
          </form>
        )}
      </Modal>
    </Stack>
  );
}

function StatBox({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <Paper withBorder radius="sm" p="xs">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={600} c={warn ? 'red' : undefined}>
        {value}
      </Text>
    </Paper>
  );
}
