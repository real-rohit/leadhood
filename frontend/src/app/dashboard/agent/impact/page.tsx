'use client';

import '@/components/assistant/motion.css';
import '@/components/assistant/assistant.css';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Center,
  Group,
  SegmentedControl,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconArrowLeft,
  IconChecks,
  IconCoin,
  IconMessages,
  IconNews,
  IconTool,
  IconUsers,
} from '@tabler/icons-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ImpactCostByKind } from '@/components/assistant/settings/ImpactCostByKind';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import { AgentOrb } from '@/components/assistant/AgentOrb';
import {
  ASSISTANT_IMPACT_KEY,
  AssistantImpactService,
  workDone,
  type ImpactMember,
  type ImpactRange,
} from '@/services/assistant-impact.service';
import { toolLabel } from '@/utils/tool-label';

const BEFORE_FILL = 'var(--color-border-strong)';
const AFTER_FILL = 'var(--color-action-primary)';
const GRID = 'var(--color-border-default)';

const rate = (n: number) => (Math.round(n * 10) / 10).toString();

function Kpi({ icon, label, value, help }: { icon: React.ReactNode; label: string; value: string; help: string }) {
  return (
    <Card withBorder radius="lg" p="md">
      <Group gap={6} c="dimmed" mb={4} wrap="nowrap">
        {icon}
        <Text size="xs" fw={600} tt="uppercase">
          {label}
        </Text>
      </Group>
      <Text fz={28} fw={700} lh={1.2}>
        {value}
      </Text>
      <Text size="xs" c="dimmed" mt={4}>
        {help}
      </Text>
    </Card>
  );
}

/** "1.2 → 3.4", the after value bold, green when up. */
function BeforeAfter({ before, after }: { before: number; after: number }) {
  return (
    <Text size="sm" span>
      {rate(before)} →{' '}
      <Text span fw={700} c={after > before ? 'success' : after < before ? 'danger' : undefined}>
        {rate(after)}
      </Text>
    </Text>
  );
}

export default function AgentImpactPage() {
  const { t } = useT();
  const { spent: creditSpent } = useCreditText();
  const router = useRouter();
  const role = useAuthStore((s) => s.userProfile?.role);
  const canSee = role === 'owner' || role === 'admin';
  const [days, setDays] = useState<ImpactRange>(7);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ASSISTANT_IMPACT_KEY(days),
    queryFn: () => AssistantImpactService.get(days),
    enabled: canSee,
    retry: false,
    staleTime: 60_000,
  });

  if (role && !canSee) {
    return (
      <Center py={80}>
        <Stack align="center" gap="sm" maw={420} ta="center">
          <AgentOrb state="idle" size={80} label={t('webAgent.title')} />
          <Text fw={700}>{t('webAgent.impact.ownerOnly')}</Text>
        </Stack>
      </Center>
    );
  }

  const minutes = (n: number | null) => {
    if (n == null) return t('webAgent.impact.time.none');
    return n < 90 ? t('webAgent.impact.time.minutes', { n }) : t('webAgent.impact.time.hours', { n: Math.round(n / 6) / 10 });
  };
  const dateText = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

  const total = data?.total;
  const members = data?.members ?? [];
  const baData = total
    ? [
        { name: t('webAgent.impact.ba.calls'), before: total.beforeAfter.callsPerDayBefore, after: total.beforeAfter.callsPerDayAfter },
        { name: t('webAgent.impact.ba.tasks'), before: total.beforeAfter.tasksPerDayBefore, after: total.beforeAfter.tasksPerDayAfter },
      ]
    : [];
  const costData = members.filter((m) => m.cost > 0).map((m) => ({ name: m.name, cost: m.cost }));
  const work = (m: ImpactMember) =>
    t('webAgent.impact.work.tooltip', {
      calls: m.actions.callsLogged,
      messages: m.actions.messagesSent,
      products: m.actions.productsSent,
      tasks: m.actions.tasksCompleted,
      followups: m.actions.followupsCreated,
    });

  return (
    <Stack gap="lg" maw={1100} mx="auto" w="100%">
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
        <Group gap="md" wrap="nowrap">
          <AgentOrb state="idle" size={56} label={t('webAgent.title')} />
          <Box>
            <Title order={2}>{t('webAgent.impact.title')}</Title>
            <Text c="dimmed" size="sm">
              {t('webAgent.impact.subtitle')}
            </Text>
          </Box>
        </Group>
        <Group gap="xs">
          <Button
            variant="default"
            leftSection={<IconArrowLeft size={16} />}
            onClick={() => router.push('/dashboard/agent/instructions')}
          >
            {t('webAgent.impact.back')}
          </Button>
          <SegmentedControl
            value={String(days)}
            onChange={(v) => setDays(Number(v) === 30 ? 30 : 7)}
            data={[
              { value: '7', label: t('webAgent.impact.days7') },
              { value: '30', label: t('webAgent.impact.days30') },
            ]}
          />
        </Group>
      </Group>

      {isLoading ? (
        <SimpleGrid cols={{ base: 2, md: 3 }}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} h={110} radius="lg" />
          ))}
        </SimpleGrid>
      ) : isError || !data || !total ? (
        <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
          <Group justify="space-between">
            <Text size="sm">{t('webAgent.impact.loadError')}</Text>
            <Button size="xs" variant="light" onClick={() => refetch()}>
              {t('webAgent.common.retry')}
            </Button>
          </Group>
        </Alert>
      ) : (
        <>
          <SimpleGrid cols={{ base: 1, xs: 2, md: 3 }}>
            <Kpi
              icon={<IconUsers size={14} />}
              label={t('webAgent.impact.kpi.members')}
              value={String(total.activeMembers)}
              help={t('webAgent.impact.kpi.membersHelp', { active: total.activeMembers, on: total.membersOn })}
            />
            <Kpi
              icon={<IconMessages size={14} />}
              label={t('webAgent.impact.kpi.turns')}
              value={String(total.chatTurns)}
              help={t('webAgent.impact.kpi.turnsHelp', { days: total.activeDays })}
            />
            <Kpi
              icon={<IconTool size={14} />}
              label={t('webAgent.impact.kpi.work')}
              value={String(workDone(total.actions))}
              help={t('webAgent.impact.kpi.workHelp', {
                calls: total.actions.callsLogged,
                sent: total.actions.messagesSent + total.actions.productsSent,
                tasks: total.actions.tasksCompleted,
                followups: total.actions.followupsCreated,
              })}
            />
            <Kpi
              icon={<IconCoin size={14} />}
              label={t('webAgent.impact.kpi.cost')}
              value={creditSpent(total.cost)}
              help={t('webAgent.impact.kpi.costHelp', {
                per: total.costPerActiveMember == null ? t('webAgent.impact.time.none') : creditSpent(total.costPerActiveMember),
              })}
            />
            <Kpi
              icon={<IconChecks size={14} />}
              label={t('webAgent.impact.kpi.directives')}
              value={`${total.directives.done} / ${total.directives.given}`}
              help={t('webAgent.impact.kpi.directivesHelp', {
                seen: total.directives.seen,
                given: total.directives.given,
                time: minutes(total.directives.medianMinutesToDone),
              })}
            />
            <Kpi
              icon={<IconNews size={14} />}
              label={t('webAgent.impact.kpi.editions')}
              value={String(total.editions.opened)}
              help={t('webAgent.impact.kpi.editionsHelp', { written: total.editions.written })}
            />
          </SimpleGrid>

          <Card withBorder radius="lg" p="md">
            <Text fw={700}>{t('webAgent.impact.ba.title')}</Text>
            <Text size="xs" c="dimmed" mb="sm">
              {t('webAgent.impact.ba.subtitle', { n: total.beforeAfter.members })}
            </Text>
            {total.beforeAfter.members === 0 ? (
              <Text size="sm" c="dimmed">
                {t('webAgent.impact.ba.none')}
              </Text>
            ) : (
              <Box h={240}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={baData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={GRID} vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 12 }} allowDecimals />
                    <RechartsTooltip />
                    <Legend
                      // Legend text in ink: recharts paints it in the bar colour, and the pale 'before' bar was unreadable.
                      formatter={(value) => (
                        <span style={{ color: 'var(--color-text-secondary)' }}>
                          {value === 'before' ? t('webAgent.impact.ba.before') : t('webAgent.impact.ba.after')}
                        </span>
                      )}
                    />
                    <Bar dataKey="before" fill={BEFORE_FILL} radius={3} />
                    <Bar dataKey="after" fill={AFTER_FILL} radius={3} />
                  </BarChart>
                </ResponsiveContainer>
              </Box>
            )}
          </Card>

          <Card withBorder radius="lg" p="md">
            <Text fw={700} mb="sm">
              {t('webAgent.impact.table.title')}
            </Text>
            {members.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t('webAgent.impact.table.empty')}
              </Text>
            ) : (
              <Table.ScrollContainer minWidth={900}>
                <Table striped highlightOnHover verticalSpacing="xs">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('webAgent.impact.table.member')}</Table.Th>
                      <Table.Th>{t('webAgent.impact.table.agent')}</Table.Th>
                      <Table.Th ta="right">{t('webAgent.impact.table.turns')}</Table.Th>
                      <Table.Th ta="right">{t('webAgent.impact.table.activeDays')}</Table.Th>
                      <Table.Th ta="right">{t('webAgent.impact.table.work')}</Table.Th>
                      <Table.Th ta="right">{t('webAgent.impact.table.instructions')}</Table.Th>
                      <Table.Th ta="right">{t('webAgent.impact.table.editions')}</Table.Th>
                      <Table.Th>{t('webAgent.impact.table.calls')}</Table.Th>
                      <Table.Th>{t('webAgent.impact.table.tasks')}</Table.Th>
                      <Table.Th ta="right">{t('webAgent.impact.table.cost')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {members.map((m) => (
                      <Table.Tr key={m.userId}>
                        <Table.Td>
                          <Text size="sm" fw={600}>
                            {m.name}
                          </Text>
                          {m.switchedOnAt ? (
                            <Text size="xs" c="dimmed">
                              {t('webAgent.impact.table.since', { date: dateText(m.switchedOnAt) })}
                            </Text>
                          ) : null}
                        </Table.Td>
                        <Table.Td>
                          <Badge size="sm" variant="light" color={m.agentOn ? 'success' : 'neutral'}>
                            {m.agentOn ? t('webAgent.impact.table.on') : t('webAgent.impact.table.off')}
                          </Badge>
                        </Table.Td>
                        <Table.Td ta="right">{m.chatTurns}</Table.Td>
                        <Table.Td ta="right">{m.activeDays}</Table.Td>
                        <Table.Td ta="right">
                          <Tooltip label={work(m)} withArrow>
                            <Text size="sm" span fw={600}>
                              {workDone(m.actions)}
                            </Text>
                          </Tooltip>
                        </Table.Td>
                        <Table.Td ta="right">
                          {m.directives.done} / {m.directives.given}
                        </Table.Td>
                        <Table.Td ta="right">
                          {m.editions.opened} / {m.editions.written}
                        </Table.Td>
                        <Table.Td>
                          {m.beforeAfter ? (
                            <BeforeAfter before={m.beforeAfter.callsPerDayBefore} after={m.beforeAfter.callsPerDayAfter} />
                          ) : (
                            t('webAgent.impact.time.none')
                          )}
                        </Table.Td>
                        <Table.Td>
                          {m.beforeAfter ? (
                            <BeforeAfter before={m.beforeAfter.tasksPerDayBefore} after={m.beforeAfter.tasksPerDayAfter} />
                          ) : (
                            t('webAgent.impact.time.none')
                          )}
                        </Table.Td>
                        <Table.Td ta="right">{creditSpent(m.cost)}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
          </Card>

          <SimpleGrid cols={{ base: 1, md: 2 }}>
            <Card withBorder radius="lg" p="md">
              <Text fw={700} mb="sm">
                {t('webAgent.impact.cost.title')}
              </Text>
              {costData.length ? (
                <Box h={Math.max(120, costData.length * 36)}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={costData} layout="vertical" margin={{ top: 0, right: 16, left: 8, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke={GRID} horizontal={false} />
                      <XAxis type="number" tick={{ fontSize: 12 }} tickFormatter={(v: number) => creditSpent(v)} />
                      <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 12 }} />
                      <RechartsTooltip formatter={(v) => creditSpent(Number(v))} />
                      <Bar dataKey="cost" fill={AFTER_FILL} radius={3} />
                    </BarChart>
                  </ResponsiveContainer>
                </Box>
              ) : (
                <Text size="sm" c="dimmed">
                  {t('webAgent.impact.time.none')}
                </Text>
              )}
              {total.unassignedCost > 0 ? (
                <Text size="xs" c="dimmed" mt="xs">
                  {t('webAgent.impact.cost.unassigned', { amount: creditSpent(total.unassignedCost) })}
                </Text>
              ) : null}
            </Card>

            <Card withBorder radius="lg" p="md">
              <Text fw={700} mb="sm">
                {t('webAgent.impact.tools.title')}
              </Text>
              {total.actions.byTool.length ? (
                <Group gap={6}>
                  {total.actions.byTool.slice(0, 20).map((x) => (
                    <Badge key={x.tool} variant="light" color="neutral" tt="none" title={x.tool}>
                      {toolLabel(x.tool)} · {x.count}
                    </Badge>
                  ))}
                </Group>
              ) : (
                <Text size="sm" c="dimmed">
                  {t('webAgent.impact.time.none')}
                </Text>
              )}
              <Text size="xs" c="dimmed" mt="sm">
                {data.auditTaggedSince
                  ? t('webAgent.impact.note.audit', { date: dateText(data.auditTaggedSince) })
                  : t('webAgent.impact.note.auditNone')}
              </Text>
            </Card>
          </SimpleGrid>
          <ImpactCostByKind data={data} />
        </>
      )}
    </Stack>
  );
}
