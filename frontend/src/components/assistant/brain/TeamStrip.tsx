'use client';

import { Badge, Group, Progress, Skeleton, Stack, Text } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { BrainTeamRow } from '@/services/assistant.service';
import { agoLabel } from './brainFormat';

/** Owner / manager landing (owner decision 15): one row per member, keyboard-navigable; tap → that member. */
export function TeamStrip({ rows, loading, onOpen }: { rows: BrainTeamRow[]; loading?: boolean; onOpen: (userId: string) => void }) {
  const { t, locale } = useT();
  if (loading) {
    return (
      <Stack gap={8}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} h={52} radius={12} />
        ))}
      </Stack>
    );
  }
  if (!rows.length) {
    return (
      <Text c="dimmed" size="sm">
        {t('webAgent.brain.team.empty')}
      </Text>
    );
  }
  return (
    <Stack gap={6}>
      <div className="vq-brain-team-head" aria-hidden>
        {['team.title', 'team.memories', 'team.rules', 'team.schedules', 'team.actions', 'team.budget'].map((k) => (
          <Text key={k} size="xs" c="dimmed">
            {t(`webAgent.brain.${k}` as 'webAgent.brain.team.title')}
          </Text>
        ))}
        <span />
      </div>
      <ul className="vq-brain-team vq-brain-fade" aria-label={t('webAgent.brain.team.title')}>
        {rows.map((r) => (
          <li key={r.userId}>
            <button type="button" className="vq-brain-team-row" onClick={() => onOpen(r.userId)} aria-label={`${r.name}`}>
              <div style={{ minWidth: 0 }}>
                <Group gap={6} wrap="nowrap">
                  <Text fw={600} size="sm" truncate>
                    {r.name}
                  </Text>
                  {!r.agentOn ? (
                    <Badge size="xs" variant="light" color="neutral">
                      {t('webAgent.brain.team.agentOff')}
                    </Badge>
                  ) : null}
                </Group>
                <Text size="xs" c="dimmed">
                  {t('webAgent.brain.team.lastTurn')}: {agoLabel(r.lastTurnAt, locale, t)}
                </Text>
              </div>
              <Text size="sm">{r.memories}</Text>
              <Text size="sm">{r.rules}</Text>
              <Text size="sm">
                {r.schedulesOn}/{r.schedulesTotal}
              </Text>
              <Text size="sm">{r.actions7d}</Text>
              <div>
                <Progress value={r.budgetPct} size="sm" aria-label={`${t('webAgent.brain.team.budget')} ${r.budgetPct}%`} />
                <Text size="xs" c="dimmed">
                  {r.budgetPct}%
                </Text>
              </div>
              <IconChevronRight size={16} stroke={1.5} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </Stack>
  );
}
