'use client';

import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Button, Code, Group, SegmentedControl, Select, Stack, Table, Text } from '@mantine/core';
import { Badge } from './Tag';
import { IconShieldCheck } from '@tabler/icons-react';
import { ErrorState, LoadingRows, StateBlock } from './states';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import { PC_KEYS, platformControlApi, type AccessLogItem, type AccessLogPage } from './api';
import { areaLabel } from './labels';

const fmtDate = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** One log line in words: template rows are described, web / MCP rows show the route or tool. */
export function describeAccess(t: AppT, item: AccessLogItem): React.ReactNode {
  const m = item.metadata || {};
  if (item.channel === 'template') {
    const vars = {
      name: String(m.templateName ?? ''),
      area: areaLabel(t, String(m.area ?? '')),
      v: String(m.version ?? ''),
    };
    const key: AppKey =
      item.action === 'template.detach'
        ? 'webPlatform.log.detach'
        : !item.success
          ? 'webPlatform.log.pushFailed'
          : item.action === 'template.update'
            ? 'webPlatform.log.update'
            : 'webPlatform.log.push';
    return t(key, vars);
  }
  return <Code style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{item.action}</Code>;
}

export function AccessLogTable({
  pages,
  showOrg,
}: {
  pages: AccessLogPage[];
  showOrg: boolean;
}) {
  const { t } = useT();
  const items = pages.flatMap((p) => p.items);
  if (!items.length)
    return (
      <StateBlock testId="access-log-empty" icon={<IconShieldCheck size={20} />} title={t('webPlatform.log.empty')} text={t('webPlatform.log.emptyHelp')} />
    );
  return (
    <Table.ScrollContainer minWidth={640}>
      <Table striped data-testid="access-log">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('webPlatform.col.when')}</Table.Th>
            {showOrg ? <Table.Th>{t('webPlatform.col.tenant')}</Table.Th> : null}
            <Table.Th>{t('webPlatform.col.who')}</Table.Th>
            <Table.Th>{t('webPlatform.col.how')}</Table.Th>
            <Table.Th>{t('webPlatform.col.what')}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {items.map((i) => (
            <Table.Tr key={i.id}>
              <Table.Td>
                <Text size="xs">{fmtDate(i.createdAt)}</Text>
              </Table.Td>
              {showOrg ? <Table.Td>{i.organizationName ?? '—'}</Table.Td> : null}
              <Table.Td>
                <Text size="sm">{t('webPlatform.log.who', { name: i.actorName ?? '' })}</Text>
              </Table.Td>
              <Table.Td>
                <Badge size="sm" variant="light" color={i.channel === 'template' ? 'primary' : i.channel === 'mcp' ? 'accent' : 'neutral'}>
                  {t(`webPlatform.channel.${i.channel}` as AppKey)}
                </Badge>
              </Table.Td>
              <Table.Td>
                <Group gap={6}>
                  {describeAccess(t, i)}
                  {!i.success ? (
                    <Badge size="xs" color="danger" variant="light">
                      {t('webPlatform.status.failed')}
                    </Badge>
                  ) : null}
                </Group>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

/** Super Admin: every org's Leadhood access log. */
export function AuditTab() {
  const { t } = useT();
  const [org, setOrg] = useState<string | null>(null);
  const [channel, setChannel] = useState('all');
  const tenants = useQuery({ queryKey: PC_KEYS.tenants, queryFn: () => platformControlApi.tenants(), staleTime: 60_000 });
  const q = useInfiniteQuery({
    queryKey: PC_KEYS.log(org ?? undefined, channel),
    queryFn: ({ pageParam }) =>
      platformControlApi.log({ organizationId: org ?? undefined, channel: channel === 'all' ? undefined : channel, before: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
  });
  return (
    <Stack gap="sm" data-testid="platform-audit">
      <Group gap="sm" wrap="wrap">
        <Select
          placeholder={t('webPlatform.log.allTenants')}
          data={(tenants.data?.organizations ?? []).map((o) => ({ value: o.id, label: o.name }))}
          value={org}
          onChange={setOrg}
          searchable
          clearable
          w={{ base: '100%', sm: 280 }}
          aria-label={t('webPlatform.log.allTenants')}
        />
        <SegmentedControl
          value={channel}
          onChange={setChannel}
          data={[
            { value: 'all', label: t('webPlatform.channel.all') },
            { value: 'web', label: t('webPlatform.channel.web') },
            { value: 'mcp', label: t('webPlatform.channel.mcp') },
            { value: 'template', label: t('webPlatform.channel.template') },
          ]}
        />
      </Group>
      <Text size="xs" c="dimmed">
        {t('webPlatform.log.help')}
      </Text>
      {q.isError ? (
        <ErrorState onRetry={() => void q.refetch()} />
      ) : q.isLoading ? (
        <LoadingRows rows={5} height={36} />
      ) : (
        <AccessLogTable pages={q.data?.pages ?? []} showOrg={!org} />
      )}
      {q.hasNextPage ? (
        <Button variant="subtle" onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>
          {t('webPlatform.log.more')}
        </Button>
      ) : null}
    </Stack>
  );
}
