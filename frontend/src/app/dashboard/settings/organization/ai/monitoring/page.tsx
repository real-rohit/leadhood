'use client';

import { Title, Text, Paper, Stack, Group, RingProgress, SimpleGrid, Card, Skeleton, Table, Button } from '@mantine/core';
import { IconCoin, IconServer, IconBolt, IconActivity, IconArrowRight } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { aiService } from '@/services/ai.service';
import Link from 'next/link';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';

const OPERATION_COLORS: Record<string, string> = {
  intent_classification: 'info',
  workflow_generation: 'primary',
  workflow_draft: 'primary',
  suggest_replies: 'primary',
  conversation_summarization: 'primary',
  entity_extraction: 'warning',
};

const getOperationColor = (op: string) => OPERATION_COLORS[op] || 'neutral';

const OPERATION_LABELS: Record<string, AppKey> = {
  intent_classification: 'webSettings.aiMonitor.opIntent',
  workflow_generation: 'webSettings.aiMonitor.opWorkflow',
  workflow_draft: 'webSettings.aiMonitor.opWorkflow',
  suggest_replies: 'webSettings.aiMonitor.opReplies',
  conversation_summarization: 'webSettings.aiMonitor.opSummary',
  entity_extraction: 'webSettings.aiMonitor.opExtract',
};

const getOperationLabel = (t: AppT, op: string) =>
  OPERATION_LABELS[op] ? t(OPERATION_LABELS[op]) : op;

export default function AiMonitoringPage() {
  const { t } = useT();
  const { spent: creditSpent } = useCreditText();
  const { data: stats, isLoading } = useQuery({
    queryKey: ['ai-monitoring-stats'],
    queryFn: () => aiService.getMonitoringStats(),
  });

  if (isLoading) {
    return (
      <Stack gap="xl">
        <div>
          <Skeleton height={28} width={250} mb="xs" />
          <Skeleton height={18} width={450} />
        </div>
        <SimpleGrid cols={{ base: 1, sm: 4 }}>
          <Skeleton height={120} radius="md" />
          <Skeleton height={120} radius="md" />
          <Skeleton height={120} radius="md" />
          <Skeleton height={120} radius="md" />
        </SimpleGrid>
        <Skeleton height={200} radius="md" />
      </Stack>
    );
  }

  const sections = (stats?.breakdown || []).map((item: any) => ({
    value: item.percentage,
    color: getOperationColor(item.operation),
    tooltip: `${getOperationLabel(t, item.operation)} (${item.percentage}%)`,
  }));

  const tokenBreakdownLabel = stats?.totalTokens > 0
    ? t('webSettings.aiMonitor.tokenSplit', { prompt: (stats.promptTokens / 1000).toFixed(0), completion: (stats.completionTokens / 1000).toFixed(0) })
    : t('webSettings.aiMonitor.noTokens');

  const costLabel = creditSpent(stats?.totalCost ?? 0);

  const totalOperations = (stats?.breakdown || []).reduce((sum: number, item: any) => sum + item.count, 0);

  return (
    <Stack gap="xl">
      <div>
        <Title order={2}>{t('webSettings.aiMonitor.title')}</Title>
        <Text c="dimmed" size="sm">
{t('webSettings.aiMonitor.subtitle')}        </Text>
      </div>

      <SimpleGrid cols={{ base: 1, sm: 4 }}>
        <Card withBorder radius="md" p="xl">
          <Group justify="space-between">
            <Text size="sm" c="dimmed" fw={500}>{t('webSettings.aiMonitor.totalTokens')}</Text>
            <IconServer size={20} color="var(--mantine-color-info-6)" />
          </Group>
          <Text size="xl" fw={700} mt="sm">
            {stats?.totalTokens !== undefined ? stats.totalTokens.toLocaleString() : '0'}
          </Text>
          <Text size="xs" c="dimmed" mt="xs">{tokenBreakdownLabel}</Text>
        </Card>

        <Card withBorder radius="md" p="xl">
          <Group justify="space-between">
            <Text size="sm" c="dimmed" fw={500}>{t('webSettings.aiMonitor.cost')}</Text>
            <IconCoin size={20} color="var(--mantine-color-success-6)" />
          </Group>
          <Text size="xl" fw={700} mt="sm">{costLabel}</Text>
          <Text size="xs" c="success" mt="xs">{t('webSettings.aiMonitor.budget')}</Text>
        </Card>

        <Card withBorder radius="md" p="xl">
          <Group justify="space-between">
            <Text size="sm" c="dimmed" fw={500}>{t('webSettings.aiMonitor.latency')}</Text>
            <IconBolt size={20} color="var(--mantine-color-caution-6)" />
          </Group>
          <Text size="xl" fw={700} mt="sm">
            {stats?.avgLatency ? `${stats.avgLatency}ms` : '0ms'}
          </Text>
          <Text size="xs" c="dimmed" mt="xs">{t('webSettings.aiMonitor.latencyHelp')}</Text>
        </Card>

        <Card withBorder radius="md" p="xl">
          <Group justify="space-between">
            <Text size="sm" c="dimmed" fw={500}>{t('webSettings.aiMonitor.ops')}</Text>
            <IconActivity size={20} color="var(--mantine-color-primary-6)" />
          </Group>
          <Text size="xl" fw={700} mt="sm">{totalOperations}</Text>
          <Text size="xs" c="dimmed" mt="xs">{t('webSettings.aiMonitor.opsHelp')}</Text>
          <Text size="xs" c={stats?.errors ? 'danger' : 'dimmed'} mt={2} title={t('webSettings.aiMonitor.errorsHelp')}>
            {t('webSettings.aiMonitor.errors')}: {stats?.errors ?? 0}
          </Text>
        </Card>
      </SimpleGrid>

      <Paper withBorder p="xl" radius="md">
        <Text fw={500} mb="md">{t('webSettings.aiMonitor.byOp')}</Text>
        <Group align="center" gap="xl">
          <RingProgress
            size={160}
            thickness={16}
            sections={sections.length > 0 ? sections : [{ value: 100, color: 'neutral', tooltip: t('webSettings.aiMonitor.noData') }]}
          />
          <Stack gap="xs">
            {(stats?.breakdown || []).map((item: any, idx: number) => {
              const colorKey = getOperationColor(item.operation);
              const label = getOperationLabel(t, item.operation);
              return (
                <Group gap="xs" key={idx}>
                  <div style={{ width: 12, height: 12, borderRadius: '50%', backgroundColor: `var(--mantine-color-${colorKey}-filled)` }} />
                  <Text size="sm">{label} ({item.percentage}%)</Text>
                </Group>
              );
            })}
            {(!stats?.breakdown || stats.breakdown.length === 0) && (
              <Text size="sm" c="dimmed">{t('webSettings.aiMonitor.noOps')}</Text>
            )}
          </Stack>
        </Group>
      </Paper>

      <Paper withBorder p="xl" radius="md">
        <Group justify="space-between" align="center" mb="md">
          <Text fw={500}>{t('webSettings.aiMonitor.costBreak')}</Text>
        </Group>
        <Table.ScrollContainer minWidth={560} type="native">
          <Table verticalSpacing="sm">
            <thead>
              <tr>
                <th>{t('webSettings.aiMonitor.colOp')}</th>
                <th>{t('webSettings.aiMonitor.colCalls')}</th>
                <th>{t('webSettings.aiMonitor.colTokens')}</th>
                <th>{t('webSettings.aiMonitor.colCost')}</th>
                <th title={t('webSettings.aiMonitor.errorsHelp')}>{t('webSettings.aiMonitor.errors')}</th>
              </tr>
            </thead>
            <tbody>
              {(stats?.breakdown || []).map((item: any, idx: number) => {
                 // Calculate proportional cost based on tokens
                 const proportionalCost = stats?.totalTokens > 0 
                    ? (item.totalTokens / stats.totalTokens) * (stats?.totalCost || 0)
                    : 0;
                 return (
                    <tr key={idx}>
                      <td>
                        <Group gap="sm">
                          <div style={{ width: 10, height: 10, borderRadius: '50%', backgroundColor: `var(--mantine-color-${getOperationColor(item.operation)}-filled)` }} />
                          <Text size="sm">{getOperationLabel(t, item.operation)}</Text>
                        </Group>
                      </td>
                      <td><Text size="sm">{item.count}</Text></td>
                      <td><Text size="sm">{item.totalTokens.toLocaleString()}</Text></td>
                      <td><Text size="sm" fw={500}>{creditSpent(proportionalCost)}</Text></td>
                      <td><Text size="sm" c={item.errors ? 'danger' : 'dimmed'}>{item.errors ?? 0}</Text></td>
                    </tr>
                 )
              })}
              {(!stats?.breakdown || stats.breakdown.length === 0) && (
                <tr>
                  <td colSpan={5}>
                    <Text size="sm" c="dimmed" ta="center">{t('webSettings.aiMonitor.noData')}</Text>
                  </td>
                </tr>
              )}
            </tbody>
          </Table>
        </Table.ScrollContainer>
      </Paper>

      <Paper withBorder p="xl" radius="md">
        <Group justify="space-between" align="center">
          <div>
            <Text fw={500} mb={4}>{t('webSettings.aiMonitor.provSettings')}</Text>
            <Text size="sm" c="dimmed">{t('webSettings.aiMonitor.provHelp')}</Text>
          </div>
          <Button component={Link} href="/dashboard/settings/organization/ai" variant="light" rightSection={<IconArrowRight size={16} />}>
{t('webSettings.aiMonitor.configure')}          </Button>
        </Group>
      </Paper>
    </Stack>
  );
}
