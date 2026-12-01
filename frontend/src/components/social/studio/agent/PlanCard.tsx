'use client';

import { Badge, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { IconCoins, IconListCheck } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { StudioAgentPlan } from './studio-agent.types';
import { agentPlanTitle } from './agentLabels';
import classes from './studio-agent.module.css';

/** The agent's plan to approve: steps, which ones use credits, the total, test mode. */
export function PlanCard({ plan, busy, onAnswer }: { plan: StudioAgentPlan; busy: boolean; onAnswer: (approve: boolean) => void }) {
  const { t, locale } = useT();
  const pending = plan.status === 'pending';
  const costs = plan.costCredits > 0;
  return (
    <Paper withBorder radius="md" p="sm" className={classes.confirm} data-kind={costs ? 'cost' : 'plan'} data-testid="studio-agent-plan">
      <Group gap={6} mb={6} wrap="nowrap">
        {costs ? <IconCoins size={16} /> : <IconListCheck size={16} />}
        <Text fw={600} size="sm" style={{ flex: 1, minWidth: 0 }} lineClamp={2}>{agentPlanTitle(t, locale, plan)}</Text>
        {costs ? (
          <Badge variant="light" color="warning" style={{ flexShrink: 0 }}>{t('webStudioAgent.confirm.credits', { n: plan.costCredits })}</Badge>
        ) : (
          <Badge variant="light" color="success" style={{ flexShrink: 0 }}>{t('webStudioAgent.confirm.free')}</Badge>
        )}
      </Group>
      <Stack gap={2} component="ol" m={0} pl={20}>
        {plan.steps.map((s, i) => (
          <Text key={i} component="li" size="sm">
            {s.label}
            {s.costly && (
              <Text span size="xs" c="dimmed">
                {' '}· {t('webStudioAgent.confirm.costly')}
              </Text>
            )}
          </Text>
        ))}
      </Stack>
      {plan.dryRun && <Text size="xs" c="dimmed" mt={6}>{t('webStudioAgent.confirm.dryRun')}</Text>}
      {pending ? (
        <Group gap="xs" mt="sm" justify="flex-end">
          <Button size="xs" variant="default" disabled={busy} onClick={() => onAnswer(false)}>{t('webStudioAgent.confirm.no')}</Button>
          <Button size="xs" color="series4" disabled={busy} onClick={() => onAnswer(true)} data-testid="studio-agent-plan-yes">
            {costs ? t('webStudioAgent.confirm.yesSpend') : t('webStudioAgent.confirm.yes')}
          </Button>
        </Group>
      ) : (
        <Text size="xs" c="dimmed" mt={6}>{t(`webStudioAgent.confirm.status.${plan.status}`)}</Text>
      )}
    </Paper>
  );
}
