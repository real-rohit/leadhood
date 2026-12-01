'use client';

import { Alert, Badge, Box, Button, Card, Group, SimpleGrid, Skeleton, Stack, Table, Text } from '@mantine/core';
import { IconAlertTriangle, IconRefresh } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT, type AppKey } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import { AGENT_SETTINGS_KEYS, AgentSettingsService, type AgentHealthStatus } from '@/services/assistant-settings.service';

const STATUS_COLOR: Record<AgentHealthStatus, string> = { ok: 'success', warn: 'warning', down: 'danger' };


/** Settings → AI → AI Agent: the org health card (GET /assistant/health). Owner / admin. */
export function AgentHealthCard() {
  const { t, locale } = useT();
  const { spent: creditSpent, cap: creditCap } = useCreditText();
  const queryClient = useQueryClient();
  const [checking, setChecking] = useState(false);
  const { data, isLoading, isError } = useQuery({
    queryKey: AGENT_SETTINGS_KEYS.health,
    queryFn: () => AgentSettingsService.health(),
    retry: false,
    staleTime: 60_000,
  });

  const checkNow = async () => {
    setChecking(true);
    try {
      queryClient.setQueryData(AGENT_SETTINGS_KEYS.health, await AgentSettingsService.health(true));
    } catch {
      /* the card keeps the last result */
    } finally {
      setChecking(false);
    }
  };

  const when = (iso: string | null) => {
    if (!iso) return t('webAgentSettings.health.never');
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(locale, { timeStyle: 'short', dateStyle: 'short' });
  };

  return (
    <Card withBorder radius="lg" p="lg">
      <Stack gap="md">
        <Group justify="space-between" wrap="wrap">
          <Group gap="xs">
            <Text fw={700}>{t('webAgentSettings.health.title')}</Text>
            {data ? (
              <Badge color={STATUS_COLOR[data.status]} variant="light">
                {t(`webAgentSettings.health.status.${data.status}` as AppKey)}
              </Badge>
            ) : null}
          </Group>
          <Button size="xs" variant="subtle" leftSection={<IconRefresh size={14} />} loading={checking} onClick={() => void checkNow()}>
            {t('webAgentSettings.health.refresh')}
          </Button>
        </Group>
        {isLoading ? (
          <Skeleton h={140} radius="md" />
        ) : isError || !data ? (
          <Alert color="warning" icon={<IconAlertTriangle size={16} />}>
            {t('webAgentSettings.health.loadFailed')}
          </Alert>
        ) : (
          <>
            {data.reasons.length ? (
              <Stack gap={4} role="status">
                {data.reasons.map((r) => (
                  <Text key={r} size="sm" c={data.status === 'down' ? 'danger' : 'warning'}>
                    {t(`webAgentSettings.health.reason.${r}` as AppKey)}
                  </Text>
                ))}
              </Stack>
            ) : null}
            <SimpleGrid cols={{ base: 2, sm: 3, md: 4 }} spacing="sm">
              <Stat label={t('webAgentSettings.health.members')} value={t('webAgentSettings.health.membersValue', { on: data.members.agentOn, total: data.members.total })} />
              <Stat
                label={t('webAgentSettings.health.model')}
                value={data.model.model}
                help={t(data.model.route === 'saved' ? 'webAgent.brain.health.route.saved' : 'webAgent.brain.health.route.shim')}
              />
              <Stat
                label={t('webAgentSettings.health.budget')}
                value={t('webAgentSettings.health.budgetValue', { used: creditSpent(data.budget.usedUsd), cap: creditCap(data.budget.capUsd), pct: data.budget.pct })}
              />
              <Stat label={t('webAgentSettings.health.turns')} value={String(data.turnsToday)} />
              <Stat label={t('webAgentSettings.health.calls')} value={String(data.llm24h.calls)} />
              <Stat label={t('webAgentSettings.health.failures')} value={String(data.llm24h.failures)} />
              <Stat label={t('webAgentSettings.health.timeouts')} value={String(data.llm24h.llmTimeouts24h)} />
              <Stat
                label={t('webAgentSettings.health.latency')}
                value={t('webAgentSettings.health.seconds', { n: (data.llm24h.avgMs / 1000).toFixed(1) })}
              />
              <Stat label={t('webAgentSettings.health.watch')} value={when(data.watch.lastTickAt)} />
              <Stat label={t('webAgentSettings.health.openChats')} value={String(data.openChats)} />
            </SimpleGrid>
            {data.byOp24h.length ? (
              <Box style={{ overflowX: 'auto' }}>
                <Text size="sm" fw={600} mb={4}>
                  {t('webAgentSettings.health.byOp')}
                </Text>
                <Table striped withTableBorder fz="sm">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('webAgentSettings.health.op')}</Table.Th>
                      <Table.Th ta="right">{t('webAgentSettings.health.calls')}</Table.Th>
                      <Table.Th ta="right">{t('webAgentSettings.health.failures')}</Table.Th>
                      <Table.Th ta="right">{t('webAgentSettings.health.timeouts')}</Table.Th>
                      <Table.Th ta="right">{t('webAgentSettings.health.cost')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {data.byOp24h.map((r) => (
                      <Table.Tr key={r.op}>
                        <Table.Td title={r.op}>{opLabel(r.op, t)}</Table.Td>
                        <Table.Td ta="right">{r.calls}</Table.Td>
                        <Table.Td ta="right">{r.failures}</Table.Td>
                        <Table.Td ta="right">{r.timeouts}</Table.Td>
                        <Table.Td ta="right">{creditSpent(r.costUsd)}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Box>
            ) : null}
          </>
        )}
      </Stack>
    </Card>
  );
}

function Stat({ label, value, help }: { label: string; value: string; help?: string }) {
  return (
    <Box>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={600} size="sm" style={{ overflowWrap: 'anywhere' }}>
        {value}
      </Text>
      {help ? (
        <Text size="xs" c="dimmed">
          {help}
        </Text>
      ) : null}
    </Box>
  );
}

/** AI call kinds (e.g. staff_assistant_prep) in the words of the cost card; unknown ones stay readable. */
const OP_KEY: Array<[RegExp, AppKey]> = [
  [/^staff_assistant(_chat)?$/, 'webAgentSettings.cost.chat'],
  [/^staff_assistant_draft/, 'webAgentSettings.cost.drafts'],
  [/^staff_assistant_assist/, 'webAgentSettings.cost.assist'],
  [/^staff_assistant_coach/, 'webAgentSettings.cost.coach'],
  [/^staff_assistant_call_summary/, 'webAgentSettings.cost.calls'],
  [/^staff_assistant_autopilot/, 'webAgentSettings.cost.autopilot'],
  [/^staff_assistant_prep/, 'webAgentSettings.cost.prep'],
  [/^staff_assistant_memory/, 'webAgentSettings.cost.memory'],
  [/^staff_assistant_(restate|brief_ask)/, 'webAgentSettings.cost.instructions'],
  [/^staff_assistant_employee/, 'desktopEmployees.dock.label'],
];

function opLabel(op: string, t: (k: AppKey) => string): string {
  const hit = OP_KEY.find(([re]) => re.test(op));
  if (hit) return t(hit[1]);
  const words = op.replace(/^staff_assistant_?/, '').replace(/_/g, ' ').trim() || op;
  return words.charAt(0).toUpperCase() + words.slice(1);
}
