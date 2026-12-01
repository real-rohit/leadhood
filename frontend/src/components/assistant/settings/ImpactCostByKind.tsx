'use client';

import { Card, Table, Text } from '@mantine/core';
import { useT, type AppKey } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import { IMPACT_COST_BUCKETS, type AgentImpact, type ImpactCostBucket } from '@/services/assistant-impact.service';


/** Buckets that have any cost, in catalogue order. */
export function usedBuckets(rows: Array<Partial<Record<ImpactCostBucket, number>> | undefined>): ImpactCostBucket[] {
  return IMPACT_COST_BUCKETS.filter((b) => rows.some((r) => (r?.[b] ?? 0) > 0));
}

/** Impact page: AI cost per member split by kind of work (ai_usage_logs via index 0264). */
export function ImpactCostByKind({ data }: { data: AgentImpact }) {
  const { t } = useT();
  const { spent: creditSpent } = useCreditText();
  const members = data.members.filter((m) => m.cost > 0);
  const buckets = usedBuckets([data.total.costByOp, ...members.map((m) => m.costByOp)]);
  if (!buckets.length) return null;
  const label = (b: ImpactCostBucket) => t(`webAgentSettings.cost.${b}` as AppKey);
  return (
    <Card withBorder radius="lg" p="md">
      <Text fw={700} mb="sm">
        {t('webAgentSettings.cost.title')}
      </Text>
      <Table.ScrollContainer minWidth={480}>
        <Table striped withTableBorder fz="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webAgent.impact.table.member')}</Table.Th>
              {buckets.map((b) => (
                <Table.Th key={b} ta="right">
                  {label(b)}
                </Table.Th>
              ))}
              <Table.Th ta="right">{t('webAgent.impact.table.cost')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {members.map((m) => (
              <Table.Tr key={m.userId}>
                <Table.Td>{m.name}</Table.Td>
                {buckets.map((b) => (
                  <Table.Td key={b} ta="right">
                    {m.costByOp?.[b] ? creditSpent(m.costByOp[b]!) : '–'}
                  </Table.Td>
                ))}
                <Table.Td ta="right" fw={600}>
                  {creditSpent(m.cost)}
                </Table.Td>
              </Table.Tr>
            ))}
            <Table.Tr>
              <Table.Td fw={700}>{t('webAgent.impact.kpi.cost')}</Table.Td>
              {buckets.map((b) => (
                <Table.Td key={b} ta="right" fw={700}>
                  {data.total.costByOp?.[b] ? creditSpent(data.total.costByOp[b]!) : '–'}
                </Table.Td>
              ))}
              <Table.Td ta="right" fw={700}>
                {creditSpent(data.total.cost)}
              </Table.Td>
            </Table.Tr>
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Card>
  );
}
