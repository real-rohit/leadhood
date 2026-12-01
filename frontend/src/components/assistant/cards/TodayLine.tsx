'use client';

/**
 * Tasks page strip (GET /assistant/today-line, SQL only): "First: Sharma ji (quote waiting 2 d) ·
 * Verma (promised today) · +1" plus the boss's open instruction. Tapping a name opens the AI pane on
 * that lead (surface 'task', intent 'next_step').
 */
import { useQuery } from '@tanstack/react-query';
import { Group, Paper, Text, UnstyledButton } from '@mantine/core';
import { IconSpeakerphone, IconSunrise } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { AssistantService, type TodayLine as TodayLineData } from '@/services/assistant.service';
import { openAgentPanel } from '../panel/useAgentPanel';
import { cacheGet, cacheSet } from '../panel/agentCache';

export const TODAY_LINE_KEY = ['assistant', 'today-line'] as const;

export function TodayLine({ enabled = true }: { enabled?: boolean }) {
  const { t } = useT();
  const { data } = useQuery<TodayLineData>({
    queryKey: TODAY_LINE_KEY,
    queryFn: async () => {
      const res = await AssistantService.todayLine();
      cacheSet('briefing', 'today-line', res);
      return res;
    },
    enabled,
    staleTime: 5 * 60_000,
    placeholderData: () => cacheGet<TodayLineData>('briefing', 'today-line')?.data,
  });
  if (!enabled || !data) return null;
  const items = data.items ?? [];
  return (
    <Paper withBorder radius="md" px="sm" py={8} data-testid="agent-today-line" aria-label={data.line}>
      <Group gap={8} wrap="wrap">
        <IconSunrise size={16} />
        {!items.length ? (
          <Text size="sm" c="dimmed">
            {data.line || t('webAgent.todayLine.empty')}
          </Text>
        ) : (
          <>
            <Text size="sm" fw={700}>
              {t('webCompanion.today.first')}
            </Text>
            {items.slice(0, 3).map((it, i) => (
              <Group key={it.leadId} gap={4} wrap="nowrap">
                {i > 0 ? <Text size="sm" c="dimmed">·</Text> : null}
                <UnstyledButton
                  onClick={() => openAgentPanel({ leadId: it.leadId, surface: 'task', intent: 'next_step', leadName: it.displayName })}
                  aria-label={`${it.displayName} (${it.reason})`}
                >
                  <Text size="sm" c="var(--color-action-primary)" fw={600} span>
                    {it.displayName}
                  </Text>{' '}
                  <Text size="sm" c="dimmed" span>
                    ({it.reason})
                  </Text>
                </UnstyledButton>
              </Group>
            ))}
            {items.length > 3 ? <Text size="sm" c="dimmed">{t('webAgent.todayLine.more', { n: items.length - 3 })}</Text> : null}
          </>
        )}
        {data.directive ? (
          <Group gap={4} wrap="nowrap" style={{ minWidth: 0 }}>
            <IconSpeakerphone size={14} />
            <Text size="sm" lineClamp={1}>
              {data.directive.text}
            </Text>
          </Group>
        ) : null}
      </Group>
    </Paper>
  );
}
