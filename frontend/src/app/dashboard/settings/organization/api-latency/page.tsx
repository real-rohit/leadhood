'use client';

import {
  Title,
  Text,
  Stack,
  Group,
  SimpleGrid,
  Card,
  Skeleton,
  Table,
  Badge,
  ScrollArea,
} from '@mantine/core';
import { IconBolt, IconAlertTriangle, IconActivity, IconCloud } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Legend,
} from 'recharts';
import { apiLatencyService, type LatencyRouteRow } from '@/services/api-latency.service';
import { useT } from '@/i18n/app';

function msColor(ms: number): string {
  if (ms >= 1000) return 'danger';
  if (ms >= 400) return 'caution';
  return 'success';
}

function fmtMs(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms)}ms`;
}

const nowrap = { whiteSpace: 'nowrap' as const };

type TimelinePoint = {
  label: string;
  count: number;
  p50Ms: number;
  p95Ms: number;
  maxMs?: number;
  slowestKey?: string;
  slowestMs?: number;
};

function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { payload?: TimelinePoint }[];
  label?: string;
}) {
  const { t } = useT();
  if (!active || !payload?.[0]?.payload) return null;
  const b = payload[0].payload;
  return (
    <div
      style={{
        background: 'var(--mantine-color-body)',
        border: '1px solid var(--mantine-color-default-border)',
        borderRadius: 8,
        padding: 10,
        maxWidth: 360,
      }}
    >
      <Text size="sm" fw={600}>
        {label}
      </Text>
      {b.count === 0 ? (
        <Text size="xs" c="dimmed">
{t('webSettings.latency.noReqMinute')}        </Text>
      ) : (
        <>
          <Text size="xs">{t('webSettings.latency.nRequests', { n: b.count })}</Text>
          <Text size="xs">{t('webSettings.latency.tipTypical', { ms: fmtMs(b.p50Ms) })}</Text>
          <Text size="xs">{t('webSettings.latency.tipAlmost', { ms: fmtMs(b.p95Ms) })}</Text>
          {b.maxMs ? <Text size="xs">{t('webSettings.latency.tipSlowest', { ms: fmtMs(b.maxMs) })}</Text> : null}
          {b.slowestKey ? (
            <Text size="xs" mt={6} ff="monospace" style={{ wordBreak: 'break-all' }}>
              {t('webSettings.latency.tipRoute', { route: b.slowestKey })}
              {b.slowestMs ? ` (${fmtMs(b.slowestMs)})` : ''}
            </Text>
          ) : null}
        </>
      )}
    </div>
  );
}

function LatencyTable({ rows }: { rows: LatencyRouteRow[] }) {
  const { t } = useT();
  if (rows.length === 0) {
    return (
      <Text size="sm" c="dimmed">
{t('webSettings.latency.noSamples')}      </Text>
    );
  }
  return (
    <ScrollArea type="scroll" offsetScrollbars>
      <Table striped highlightOnHover withRowBorders={false} miw={640}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('webSettings.latency.colPath')}</Table.Th>
            <Table.Th style={nowrap}>{t('webSettings.latency.colHits')}</Table.Th>
            <Table.Th style={nowrap}>{t('webSettings.latency.typical')}</Table.Th>
            <Table.Th style={nowrap}>{t('webSettings.latency.almost')}</Table.Th>
            <Table.Th style={nowrap}>{t('webSettings.latency.slowest')}</Table.Th>
            <Table.Th style={nowrap}>5xx</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((row) => (
            <Table.Tr key={row.key}>
              <Table.Td>
                <Text size="sm" ff="monospace" lineClamp={1} title={row.key}>
                  {row.key}
                </Text>
              </Table.Td>
              <Table.Td style={nowrap}>{row.count}</Table.Td>
              <Table.Td style={nowrap}>{fmtMs(row.p50Ms)}</Table.Td>
              <Table.Td style={nowrap}>
                <Text size="sm" fw={600} c={msColor(row.p95Ms)}>
                  {fmtMs(row.p95Ms)}
                </Text>
              </Table.Td>
              <Table.Td style={nowrap}>{fmtMs(row.maxMs)}</Table.Td>
              <Table.Td style={nowrap}>{row.errors}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </ScrollArea>
  );
}

export default function ApiLatencyPage() {
  const { t } = useT();
  const { data, isLoading } = useQuery({
    queryKey: ['ops-api-latency'],
    queryFn: () => apiLatencyService.getSnapshot(),
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
    staleTime: 4000,
  });

  if (isLoading && !data) {
    return (
      <Stack gap="xl">
        <Skeleton height={28} width={280} />
        <SimpleGrid cols={{ base: 1, sm: 4 }}>
          <Skeleton height={110} radius="md" />
          <Skeleton height={110} radius="md" />
          <Skeleton height={110} radius="md" />
          <Skeleton height={110} radius="md" />
        </SimpleGrid>
        <Skeleton height={220} radius="md" />
      </Stack>
    );
  }

  const timeline = (data?.timeline || []).map((b) => ({
    ...b,
    label: new Date(b.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  }));

  return (
    <Stack gap="xl">
      <div>
        <Title order={2}>{t('webSettings.latency.title')}</Title>
        <Text c="dimmed" size="sm">
          {t('webSettings.latency.subtitle')}
          {data?.sinceRestart ? ` ${t('webSettings.latency.filling')}` : ''}
        </Text>
      </div>

      <Card withBorder radius="md" p="lg">
        <Text fw={600} mb="xs">
{t('webSettings.latency.exTitle')}        </Text>
        <Text size="sm" mb="sm">
          {t('webSettings.latency.exBody')}
        </Text>
        <Text size="sm" mb={4}>
{t('webSettings.latency.exIntro')}        </Text>
        <Text size="sm" mb={2}>
{t('webSettings.latency.exLine')}        </Text>
        <Text size="sm" mb={2}>
          <Text span fw={600}>
{t('webSettings.latency.exP50')}          </Text>
          {' — '}
{t('webSettings.latency.exP50Body')}        </Text>
        <Text size="sm" mb={2}>
          <Text span fw={600}>
{t('webSettings.latency.exP95')}          </Text>
          {' — '}
{t('webSettings.latency.exP95Body')}        </Text>
        <Text size="sm">
          <Text span fw={600}>
{t('webSettings.latency.exMax')}          </Text>
          {' — '}
{t('webSettings.latency.exMaxBody')}        </Text>
      </Card>

      <SimpleGrid cols={{ base: 1, sm: 4 }}>
        <Card withBorder radius="md" p="lg">
          <Group justify="space-between">
            <Text size="sm" c="dimmed" fw={500}>
{t('webSettings.latency.requests')}            </Text>
            <IconActivity size={18} />
          </Group>
          <Text size="xl" fw={700} mt="sm">
            {data?.overall.count ?? 0}
          </Text>
          <Text size="xs" c="dimmed">
{t('webSettings.latency.window15')}          </Text>
        </Card>
        <Card withBorder radius="md" p="lg">
          <Group justify="space-between">
            <Text size="sm" c="dimmed" fw={500}>
{t('webSettings.latency.typicalCard')}            </Text>
            <IconBolt size={18} />
          </Group>
          <Text size="xl" fw={700} mt="sm">
            {fmtMs(data?.overall.p50Ms ?? 0)}
          </Text>
          <Text size="xs" c="dimmed">
{t('webSettings.latency.typicalHelp')}          </Text>
        </Card>
        <Card withBorder radius="md" p="lg">
          <Group justify="space-between">
            <Text size="sm" c="dimmed" fw={500}>
{t('webSettings.latency.almostCard')}            </Text>
            <IconAlertTriangle size={18} />
          </Group>
          <Text size="xl" fw={700} mt="sm" c={msColor(data?.overall.p95Ms ?? 0)}>
            {fmtMs(data?.overall.p95Ms ?? 0)}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webSettings.latency.almostHelp', { ms: fmtMs(data?.overall.maxMs ?? 0) })}
          </Text>
        </Card>
        <Card withBorder radius="md" p="lg">
          <Group justify="space-between">
            <Text size="sm" c="dimmed" fw={500}>
{t('webSettings.latency.errRate')}            </Text>
            <IconCloud size={18} />
          </Group>
          <Text size="xl" fw={700} mt="sm">
            {data?.overall.errorRate ?? 0}%
          </Text>
          <Text size="xs" c="dimmed">
{t('webSettings.latency.httpErrors')}          </Text>
        </Card>
      </SimpleGrid>

      <Card withBorder radius="md" p="lg">
        <Text fw={600} mb={4}>
{t('webSettings.latency.overTime')}        </Text>
        <Text size="xs" c="dimmed" mb="sm">
          {t('webSettings.latency.overTimeHelp')}
        </Text>
        <div style={{ width: '100%', height: 280 }}>
          <ResponsiveContainer>
            <AreaChart data={timeline}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => fmtMs(Number(v))} width={56} />
              <Tooltip content={<ChartTooltip />} />
              <Legend />
              <Area type="monotone" dataKey="p50Ms" name={t('webSettings.latency.typical')} stroke="var(--color-status-info-fg)" fill="var(--color-status-info-fg)" fillOpacity={0.15} />
              <Area type="monotone" dataKey="p95Ms" name={t('webSettings.latency.almost')} stroke="var(--color-status-danger-fg)" fill="var(--color-status-danger-fg)" fillOpacity={0.12} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <Card withBorder radius="md" p="lg">
        <Text fw={600} mb="xs">
{t('webSettings.latency.slowestApis')}        </Text>
        <Text size="xs" c="dimmed" mb="md">
          {t('webSettings.latency.slowestApisHelp')}
        </Text>
        <LatencyTable rows={data?.routes || []} />
      </Card>

      <Card withBorder radius="md" p="lg">
        <Text fw={600} mb="xs">
{t('webSettings.latency.thirdParty')}        </Text>
        <Text size="xs" c="dimmed" mb="md">
          {t('webSettings.latency.thirdPartyHelp')}
        </Text>
        <LatencyTable rows={data?.upstream || []} />
      </Card>

      <Card withBorder radius="md" p="lg">
        <Text fw={600} mb="xs">
{t('webSettings.latency.slowCalls')}        </Text>
        <Text size="sm" c="dimmed" mb="md">
{t('webSettings.latency.slowCallsHelp')}        </Text>
        {(data?.slow || []).length === 0 ? (
          <Text size="sm" c="dimmed">
{t('webSettings.latency.noSlow')}          </Text>
        ) : (
          <ScrollArea type="scroll" offsetScrollbars>
            <Table striped withRowBorders={false} miw={720} layout="fixed">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={110} style={nowrap}>{t('webSettings.liveConnect.colWhen')}</Table.Th>
                  <Table.Th w={108} style={nowrap}>{t('webSettings.latency.kind')}</Table.Th>
                  <Table.Th>{t('webSettings.latency.colPath')}</Table.Th>
                  <Table.Th w={72} style={nowrap}>{t('app.status')}</Table.Th>
                  <Table.Th w={96} style={nowrap}>{t('app.time')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {(data?.slow || []).map((hit, i) => (
                  <Table.Tr key={`${hit.t}-${i}`}>
                    <Table.Td style={nowrap}>
                      {new Date(hit.t).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </Table.Td>
                    <Table.Td style={nowrap}>
                      <Badge variant="light" color={hit.kind === 'http' ? 'info' : 'primary'}>
                        {hit.kind === 'http' ? 'Leadhood' : t('webSettings.latency.third')}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" ff="monospace" lineClamp={1} title={hit.key}>
                        {hit.key}
                      </Text>
                    </Table.Td>
                    <Table.Td style={nowrap}>{hit.status || '—'}</Table.Td>
                    <Table.Td style={nowrap}>
                      <Text
                        size="sm"
                        fw={700}
                        c={msColor(hit.ms)}
                        style={{ fontVariantNumeric: 'tabular-nums' }}
                      >
                        {fmtMs(hit.ms)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
      </Card>
    </Stack>
  );
}
