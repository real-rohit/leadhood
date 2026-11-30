'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Code,
  CopyButton,
  Group,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
  Tooltip as MantineTooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconAlertTriangle,
  IconArrowBackUp,
  IconArrowLeft,
  IconBrandGoogle,
  IconCheck,
  IconCopy,
  IconRefresh,
  IconWand,
} from '@tabler/icons-react';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import dayjs from 'dayjs';
import { APP_MESSAGES, useT, type AppKey } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { WebsiteCheckService, type WebsiteChange } from '@/services/website-check.service';
import {
  SearchConsoleService,
  type SearchKeyTotals,
  type SearchOverview,
  type SearchStatus,
  type SearchTotals,
  type TitleSuggestion,
} from '@/services/search-console.service';

const LINE_COLOR = 'var(--color-action-primary)';
const num = (n: number) => new Intl.NumberFormat('en-IN').format(Math.round(n));
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const path = (u: string) => u.replace(/^https?:\/\/[^/]+/, '') || '/';

/** G7.4: the business's own Google search numbers, and what to do about them. */
export default function WebsiteSearchPage() {
  const { t } = useT();
  const { hasPermission } = usePermissions();
  const canManage = hasPermission(Permission.MANAGE_SETTINGS);
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['search-console'], queryFn: () => SearchConsoleService.overview() });

  // Google sends the browser back here with ?connected=1 or ?error=…; said on the page (a toast
  // fired while the dashboard loads can be lost).
  const [returned, setReturned] = useState<{ ok: boolean; key: AppKey } | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get('error');
    if (params.get('connected')) setReturned({ ok: true, key: 'webSearch.connectedToast' });
    else if (error) {
      setReturned({
        ok: false,
        key: error === 'cancelled' ? 'webSearch.errorCancelled' : error === 'expired' ? 'webSearch.errorExpired' : 'webSearch.errorFailed',
      });
    }
    if (params.size) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  const set = (s: SearchStatus) => queryClient.setQueryData(['search-console'], s);
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const connect = useMutation({
    mutationFn: () => SearchConsoleService.connect(),
    onSuccess: ({ url }) => window.location.assign(url),
    onError,
  });
  const sync = useMutation({ mutationFn: () => SearchConsoleService.sync(), onSuccess: set, onError });
  const disconnect = useMutation({
    mutationFn: () => SearchConsoleService.disconnect(),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['search-console'] }),
    onError,
  });

  const c = data?.connection;
  return (
    <Box maw={1100}>
      <Button component={Link} href="/dashboard/website" variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />} mb="xs">
        {t('webMore.website.visualBack')}
      </Button>
      <Title order={2}>{t('webSearch.title')}</Title>
      <Text c="dimmed" mb="md" maw={760}>
        {t('webSearch.subtitle')}
      </Text>
      {returned && !(returned.ok && c?.status === 'connected') && (
        <Alert color={returned.ok ? 'success' : 'danger'} variant="light" mb="md" withCloseButton onClose={() => setReturned(null)}>
          <Text size="sm">{t(returned.key)}</Text>
        </Alert>
      )}

      {isLoading || !data ? null : !data.ready && !c ? (
        <Alert color="warning" variant="light" icon={<IconAlertTriangle size={16} />}>
          <Text size="sm">{t('webSearch.notReady')}</Text>
          {canManage && (
            <Text size="xs" mt={6}>
              {t('webSearch.notReadyAdmin')} <Code>{data.redirectUri}</Code>
            </Text>
          )}
        </Alert>
      ) : !c || c.status === 'expired' ? (
        <Stack gap="md">
        {data.source === 'platform' && data.overview?.endDate ? (
          <>
            <Alert color="blue" variant="light" icon={<IconBrandGoogle size={16} />}>
              <Text size="sm">{t('webSearch.platformNote')}</Text>
            </Alert>
            {/* Title suggestions need the business's own Search Console. */}
            <Numbers o={data.overview} canManage={false} canSuggest={false} />
          </>
        ) : null}
        <Card withBorder radius="md" p="md">
          {c?.status === 'expired' && (
            <Alert color="danger" variant="light" mb="sm" icon={<IconAlertTriangle size={16} />}>
              <Text size="sm">{c.lastError || t('webSearch.expired')}</Text>
            </Alert>
          )}
          <Text size="sm" mb="xs">
            {t('webSearch.connectIntro')}
          </Text>
          <Text size="xs" c="dimmed" mb="md">
            {t('webSearch.connectSafety')}
          </Text>
          {canManage ? (
            <Button leftSection={<IconBrandGoogle size={16} />} loading={connect.isPending} onClick={() => connect.mutate()}>
              {c ? t('webSearch.reconnect') : t('webSearch.connect')}
            </Button>
          ) : (
            <Text size="sm">{t('webSearch.askOwner')}</Text>
          )}
        </Card>
        </Stack>
      ) : c.status === 'pending' ? (
        <PickProperty email={c.googleEmail} canManage={canManage} onDone={() => void queryClient.invalidateQueries({ queryKey: ['search-console'] })} />
      ) : (
        <Stack gap="md">
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Text size="sm" c="dimmed">
              {c.siteUrl?.replace(/^sc-domain:/, '')} · {c.googleEmail}
              {c.lastSyncedAt ? ` · ${t('webSearch.synced', { when: dayjs(c.lastSyncedAt).format('D MMM, HH:mm') })}` : ''}
            </Text>
            <Group gap="xs">
              <Button size="xs" variant="default" leftSection={<IconRefresh size={14} />} loading={sync.isPending} onClick={() => sync.mutate()}>
                {t('webSearch.refresh')}
              </Button>
              {canManage && (
                <Button size="xs" variant="subtle" color="danger" loading={disconnect.isPending} onClick={() => disconnect.mutate()}>
                  {t('webSearch.disconnect')}
                </Button>
              )}
            </Group>
          </Group>
          {c.lastError && (
            <Alert color="warning" variant="light" p="xs">
              <Text size="sm">{c.lastError}</Text>
            </Alert>
          )}
          {data.overview?.endDate ? (
            <Numbers o={data.overview} canManage={canManage} />
          ) : (
            <Card withBorder radius="md" p="md">
              <Text size="sm">{t('webSearch.noData')}</Text>
            </Card>
          )}
        </Stack>
      )}
    </Box>
  );
}

function PickProperty({ email, canManage, onDone }: { email: string | null; canManage: boolean; onDone: () => void }) {
  const { t } = useT();
  const [site, setSite] = useState<string | null>(null);
  const { data: sites = [], isLoading } = useQuery({
    queryKey: ['search-console-properties'],
    queryFn: () => SearchConsoleService.properties(),
    enabled: canManage,
  });
  const choose = useMutation({
    mutationFn: () => SearchConsoleService.chooseProperty(site ?? sites[0]?.siteUrl ?? ''),
    onSuccess: () => onDone(),
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  return (
    <Card withBorder radius="md" p="md">
      <Text size="sm" mb="sm">
        {t('webSearch.pickIntro', { email: email ?? '' })}
      </Text>
      {!canManage ? (
        <Text size="sm">{t('webSearch.askOwner')}</Text>
      ) : !isLoading && !sites.length ? (
        <Text size="sm">{t('webSearch.noSites')}</Text>
      ) : (
        <Group align="flex-end">
          <Select
            label={t('webSearch.pickLabel')}
            data={sites.map((s) => ({ value: s.siteUrl, label: s.siteUrl.replace(/^sc-domain:/, '') }))}
            value={site ?? sites[0]?.siteUrl ?? null}
            onChange={setSite}
            w={360}
            allowDeselect={false}
          />
          <Button loading={choose.isPending} disabled={!sites.length} onClick={() => choose.mutate()}>
            {t('webSearch.pickSave')}
          </Button>
        </Group>
      )}
    </Card>
  );
}

function change(cur: number, prev: number) {
  if (!prev) return null;
  return Math.round(((cur - prev) / prev) * 100);
}

function Tile({ label, value, delta, better }: { label: string; value: string; delta: number | null; better: 'up' | 'down' }) {
  const good = delta === null || delta === 0 ? null : better === 'up' ? delta > 0 : delta < 0;
  return (
    <Card withBorder radius="md" p="sm">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} size="xl">
        {value}
      </Text>
      {delta !== null && (
        <Text size="xs" c={good === null ? 'dimmed' : good ? 'success' : 'danger'}>
          {delta > 0 ? '▲' : delta < 0 ? '▼' : '='} {Math.abs(delta)}%
        </Text>
      )}
    </Card>
  );
}

function Tiles({ cur, prev }: { cur: SearchTotals; prev: SearchTotals }) {
  const { t } = useT();
  const posDelta = cur.position !== null && prev.position ? change(cur.position, prev.position) : null;
  return (
    <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
      <Tile label={t('webSearch.clicks')} value={num(cur.clicks)} delta={change(cur.clicks, prev.clicks)} better="up" />
      <Tile label={t('webSearch.impressions')} value={num(cur.impressions)} delta={change(cur.impressions, prev.impressions)} better="up" />
      <Tile label={t('webSearch.ctr')} value={pct(cur.ctr)} delta={change(cur.ctr, prev.ctr)} better="up" />
      <Tile label={t('webSearch.position')} value={cur.position === null ? '—' : cur.position.toFixed(1)} delta={posDelta} better="down" />
    </SimpleGrid>
  );
}

function ClicksChart({ daily }: { daily: SearchOverview['daily'] }) {
  const { t } = useT();
  return (
    <Card withBorder radius="md" p="sm">
      <Text size="sm" fw={600} mb="xs">
        {t('webSearch.chartTitle')}
      </Text>
      <Box h={180}>
        <ResponsiveContainer>
          <AreaChart data={daily} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
            <XAxis
              dataKey="date"
              tickFormatter={(d: string) => dayjs(d).format('D MMM')}
              tick={{ fontSize: 11, fill: 'var(--mantine-color-dimmed)' }}
              tickLine={false}
              axisLine={{ stroke: 'var(--mantine-color-default-border)' }}
              minTickGap={40}
            />
            <YAxis allowDecimals={false} width={32} tick={{ fontSize: 11, fill: 'var(--mantine-color-dimmed)' }} tickLine={false} axisLine={false} />
            <Tooltip
              cursor={{ stroke: 'var(--mantine-color-default-border)' }}
              content={({ active, payload }) => {
                const p = active ? (payload?.[0]?.payload as SearchOverview['daily'][number] | undefined) : undefined;
                if (!p) return null;
                return (
                  <Box
                    p={8}
                    style={{ background: 'var(--mantine-color-body)', border: '1px solid var(--mantine-color-default-border)', borderRadius: 6 }}
                  >
                    <Text size="xs" c="dimmed">
                      {dayjs(p.date).format('ddd D MMM')}
                    </Text>
                    <Text size="sm">{t('webSearch.tooltip', { clicks: num(p.clicks), impressions: num(p.impressions) })}</Text>
                  </Box>
                );
              }}
            />
            <Area type="monotone" dataKey="clicks" stroke={LINE_COLOR} strokeWidth={2} fill={LINE_COLOR} fillOpacity={0.08} activeDot={{ r: 4 }} />
          </AreaChart>
        </ResponsiveContainer>
      </Box>
    </Card>
  );
}

function KeyTable({ title, rows, isPage }: { title: string; rows: SearchKeyTotals[]; isPage?: boolean }) {
  const { t } = useT();
  return (
    <Card withBorder radius="md" p="sm">
      <Text size="sm" fw={600} mb="xs">
        {title}
      </Text>
      {rows.length === 0 ? (
        <Text size="sm" c="dimmed">
          —
        </Text>
      ) : (
        <Table.ScrollContainer minWidth={360}>
          <Table fz="sm" verticalSpacing={4}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th />
                <Table.Th ta="right">{t('webSearch.clicks')}</Table.Th>
                <Table.Th ta="right">{t('webSearch.impressionsShort')}</Table.Th>
                <Table.Th ta="right">{t('webSearch.positionShort')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.slice(0, 10).map((r) => (
                <Table.Tr key={r.key}>
                  <Table.Td style={{ wordBreak: 'break-word' }}>
                    {isPage ? (
                      <Anchor href={r.key} target="_blank" rel="noopener noreferrer" size="sm">
                        {path(r.key)}
                      </Anchor>
                    ) : (
                      r.key
                    )}
                  </Table.Td>
                  <Table.Td ta="right">{num(r.clicks)}</Table.Td>
                  <Table.Td ta="right">{num(r.impressions)}</Table.Td>
                  <Table.Td ta="right">{r.position?.toFixed(1) ?? '—'}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Card>
  );
}

function Numbers({ o, canManage, canSuggest = true }: { o: SearchOverview; canManage: boolean; canSuggest?: boolean }) {
  const { t } = useT();
  const drop = o.drops.site ?? o.drops.pages[0];
  return (
    <Stack gap="md">
      <Text size="xs" c="dimmed">
        {t('webSearch.period', { end: dayjs(o.endDate).format('D MMM YYYY') })}
      </Text>
      {drop && (
        <Alert color="warning" variant="light" icon={<IconAlertTriangle size={16} />}>
          <Text size="sm">
            {o.drops.site
              ? t('webSearch.dropSite', { now: num(o.drops.site.clicks), before: num(o.drops.site.previousClicks) })
              : t('webSearch.dropPage', { page: path(drop.key), now: num(drop.clicks), before: num(drop.previousClicks) })}
          </Text>
          <Text size="xs" c="dimmed" mt={4}>
            {t('webSearch.dropHelp')}
          </Text>
        </Alert>
      )}
      <Tiles cur={o.current} prev={o.previous} />
      <ClicksChart daily={o.daily} />

      {o.lowClickPages.length > 0 && (
        <Card withBorder radius="md" p="sm">
          <Text size="sm" fw={600}>
            {t('webSearch.lowTitle')}
          </Text>
          <Text size="xs" c="dimmed" mb="sm">
            {t('webSearch.lowHelp')}
          </Text>
          <Stack gap="md">
            {o.lowClickPages.map((p) => (
              <LowClickPage key={p.key} page={p} canManage={canManage} canSuggest={canSuggest} />
            ))}
          </Stack>
        </Card>
      )}

      {o.nearPageOne.length > 0 && (
        <Card withBorder radius="md" p="sm">
          <Text size="sm" fw={600}>
            {t('webSearch.nearTitle')}
          </Text>
          <Text size="xs" c="dimmed" mb="xs">
            {t('webSearch.nearHelp')}
          </Text>
          <Group gap={6}>
            {o.nearPageOne.map((q) => (
              <Badge key={q.key} variant="light" color="neutral" tt="none" size="lg">
                {q.key} · {q.position?.toFixed(0)}
              </Badge>
            ))}
          </Group>
        </Card>
      )}

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <KeyTable title={t('webSearch.topQueries')} rows={o.topQueries} />
        <KeyTable title={t('webSearch.topPages')} rows={o.topPages} isPage />
      </SimpleGrid>
    </Stack>
  );
}

function Copy({ value }: { value: string }) {
  const { t } = useT();
  return (
    <CopyButton value={value}>
      {({ copied, copy }) => (
        <MantineTooltip label={copied ? t('app.copied') : t('app.copy')}>
          <ActionIcon variant="subtle" size="sm" onClick={copy} aria-label={t('app.copy')}>
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          </ActionIcon>
        </MantineTooltip>
      )}
    </CopyButton>
  );
}

function LowClickPage({
  page,
  canManage,
  canSuggest,
}: {
  page: SearchOverview['lowClickPages'][number];
  canManage: boolean;
  canSuggest: boolean;
}) {
  const { t } = useT();
  const [idea, setIdea] = useState<TitleSuggestion | null>(null);
  const [made, setMade] = useState<WebsiteChange[]>([]);
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const suggest = useMutation({ mutationFn: () => SearchConsoleService.suggest(page.key), onSuccess: setIdea, onError });
  const apply = useMutation({
    mutationFn: () => SearchConsoleService.apply(idea!.url, idea!.title, idea!.description),
    onSuccess: (changes) => {
      setMade(changes);
      notifications.show({ color: 'green', message: changes.length ? t('webSearch.applied') : t('webSearch.nothingToChange') });
    },
    onError: (err: Error) => {
      // "manual:<reason>": this page can't be changed from here; say why.
      const reason = err.message.match(/^manual:(\w+)$/)?.[1];
      const key = `webCheck.reason_${reason}`;
      onError(reason ? new Error(`${t('webSearch.manual')} (${key in APP_MESSAGES ? t(key as AppKey) : reason})`) : err);
    },
  });
  const undo = useMutation({
    mutationFn: async () => {
      for (const c of made) await WebsiteCheckService.undoChange(c.id);
    },
    onSuccess: () => {
      setMade([]);
      notifications.show({ color: 'green', message: t('webSearch.undone') });
    },
    onError,
  });
  return (
    <div>
      <Group justify="space-between" wrap="wrap" gap="xs">
        <div style={{ minWidth: 0 }}>
          <Anchor href={page.key} target="_blank" rel="noopener noreferrer" size="sm" fw={600}>
            {path(page.key)}
          </Anchor>
          <Text size="xs" c="dimmed">
            {t('webSearch.lowLine', {
              impressions: num(page.impressions),
              clicks: num(page.clicks),
              position: page.position?.toFixed(1) ?? '—',
              missed: num(page.missedClicks),
            })}
          </Text>
        </div>
        {!idea && canSuggest && (
          <Button size="xs" variant="light" leftSection={<IconWand size={14} />} loading={suggest.isPending} onClick={() => suggest.mutate()}>
            {t('webSearch.suggest')}
          </Button>
        )}
      </Group>
      {idea && (
        <Card withBorder radius="sm" p="xs" mt={6}>
          {idea.queries.length > 0 && (
            <Text size="xs" c="dimmed" mb={4}>
              {t('webSearch.searchedFor')}: {idea.queries.slice(0, 4).map((q) => `"${q.query}"`).join(', ')}
            </Text>
          )}
          <Text size="xs" c="dimmed">
            {t('webCheck.fixNow')}: {idea.current.title || t('webCheck.fixNone')}
          </Text>
          <Group gap={4} wrap="nowrap" align="flex-start">
            <Text size="sm">
              <Text span size="xs" c="dimmed">
                {t('webCheck.fixNewTitle')}:{' '}
              </Text>
              {idea.title}
            </Text>
            <Copy value={idea.title} />
          </Group>
          <Group gap={4} wrap="nowrap" align="flex-start">
            <Text size="sm">
              <Text span size="xs" c="dimmed">
                {t('webCheck.fixNewDescription')}:{' '}
              </Text>
              {idea.description}
            </Text>
            <Copy value={idea.description} />
          </Group>
          {idea.source === 'template' && (
            <Text size="xs" c="dimmed" mt={4}>
              {t('webSearch.templateNote')}
            </Text>
          )}
          {canManage && (
            <Group gap="xs" mt="xs">
              {made.length ? (
                <Button size="compact-xs" variant="subtle" leftSection={<IconArrowBackUp size={12} />} loading={undo.isPending} onClick={() => undo.mutate()}>
                  {t('webCheck.applyUndo')}
                </Button>
              ) : (
                <Button size="compact-xs" leftSection={<IconCheck size={12} />} loading={apply.isPending} onClick={() => apply.mutate()}>
                  {t('webSearch.applyButton')}
                </Button>
              )}
              <Text size="xs" c="dimmed">
                {t('webSearch.applyHelp')}
              </Text>
            </Group>
          )}
        </Card>
      )}
    </div>
  );
}

