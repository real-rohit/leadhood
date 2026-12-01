'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ActionIcon, Autocomplete, Badge, Box, Button, Card, Group, Stack, Table, Text, TextInput, Title, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconArrowRight, IconTrash, IconX } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { SiteRedirectsService } from '@/services/site-redirects.service';

/** G9.4: old addresses of the site sent on to new pages, and the not-found log. */
export default function RedirectsPage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['site-redirects'], queryFn: () => SiteRedirectsService.list() });
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['site-redirects'] });
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const add = useMutation({
    mutationFn: (v: { from: string; to: string }) => SiteRedirectsService.add(v.from, v.to),
    onSuccess: (r) => {
      setFrom('');
      setTo('');
      refresh();
      notifications.show({
        color: r.warning ? 'yellow' : 'green',
        message: r.warning ? t('webRedirects.addedNotLive', { to: r.toPath }) : t('webRedirects.added'),
      });
    },
    onError,
  });
  const remove = useMutation({ mutationFn: SiteRedirectsService.remove, onSuccess: refresh, onError });
  const dismiss = useMutation({ mutationFn: SiteRedirectsService.dismiss, onSuccess: refresh, onError });

  return (
    <Box maw={1100}>
      <Button component={Link} href="/dashboard/website" variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />} mb="xs">
        {t('webMore.website.visualBack')}
      </Button>
      <Title order={2}>{t('webRedirects.title')}</Title>
      <Text c="dimmed" mb="md" maw={760}>
        {t('webRedirects.subtitle')}
      </Text>

      <Card withBorder radius="md" p="md" mb="md">
        <Group align="flex-end" gap="xs" wrap="wrap">
          <TextInput
            label={t('webRedirects.from')}
            placeholder="/old-page.html"
            value={from}
            onChange={(e) => setFrom(e.currentTarget.value)}
            style={{ flex: '1 1 220px' }}
            maxLength={1000}
          />
          <IconArrowRight size={18} style={{ marginBottom: 10 }} />
          <Autocomplete
            label={t('webRedirects.to')}
            placeholder="/products"
            data={data?.livePaths ?? []}
            value={to}
            onChange={setTo}
            style={{ flex: '1 1 220px' }}
            maxLength={1000}
          />
          <Button disabled={!from.trim() || !to.trim()} loading={add.isPending} onClick={() => add.mutate({ from, to })}>
            {t('webRedirects.add')}
          </Button>
        </Group>
      </Card>

      {data?.notFound.length ? (
        <Card withBorder radius="md" p="md" mb="md">
          <Title order={4}>{t('webRedirects.notFoundTitle')}</Title>
          <Text size="sm" c="dimmed" mb="sm">
            {t('webRedirects.notFoundHelp')}
          </Text>
          <Stack gap={6}>
            {data.notFound.map((n) => (
              <Group key={n.id} justify="space-between" wrap="nowrap" gap="sm">
                <div style={{ minWidth: 0 }}>
                  <Text size="sm" fw={600} truncate>
                    {n.path}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {t('webRedirects.asked', { n: n.hits, when: dayjs(n.lastSeenAt).format('D MMM') })}
                  </Text>
                </div>
                <Group gap={6} wrap="nowrap">
                  {n.suggestion ? (
                    <Button size="xs" variant="light" loading={add.isPending} onClick={() => add.mutate({ from: n.path, to: n.suggestion! })}>
                      {t('webRedirects.redirectTo', { to: n.suggestion })}
                    </Button>
                  ) : null}
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => {
                      setFrom(n.path);
                      setTo(n.suggestion ?? '');
                    }}
                  >
                    {t('webRedirects.choose')}
                  </Button>
                  <Tooltip label={t('webRedirects.dismiss')}>
                    <ActionIcon variant="subtle" color="gray" aria-label={t('webRedirects.dismiss')} onClick={() => dismiss.mutate(n.id)}>
                      <IconX size={14} />
                    </ActionIcon>
                  </Tooltip>
                </Group>
              </Group>
            ))}
          </Stack>
        </Card>
      ) : null}

      <Card withBorder radius="md" p="sm">
        {isLoading ? null : !data?.redirects.length ? (
          <Text size="sm" c="dimmed" p="sm">
            {t('webRedirects.empty')}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={640}>
            <Table verticalSpacing={8} fz="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webRedirects.from')}</Table.Th>
                  <Table.Th>{t('webRedirects.to')}</Table.Th>
                  <Table.Th>{t('webRedirects.source')}</Table.Th>
                  <Table.Th ta="right">{t('webRedirects.hits')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.redirects.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td>{r.fromPath}</Table.Td>
                    <Table.Td>{r.toPath}</Table.Td>
                    <Table.Td>
                      <Badge size="sm" variant="light" color={r.source === 'import' ? 'grape' : 'gray'}>
                        {r.source === 'import' ? t('webRedirects.fromImport') : t('webRedirects.manual')}
                      </Badge>
                    </Table.Td>
                    <Table.Td ta="right">{r.hits}</Table.Td>
                    <Table.Td ta="right">
                      <ActionIcon variant="subtle" color="red" aria-label={t('webRedirects.remove')} onClick={() => remove.mutate(r.id)}>
                        <IconTrash size={14} />
                      </ActionIcon>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Card>
    </Box>
  );
}
