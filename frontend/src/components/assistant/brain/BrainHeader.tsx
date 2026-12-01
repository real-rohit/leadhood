'use client';

import { Button, Group, Select, Stack, Text, Title } from '@mantine/core';
import { IconArrowLeft } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { BrainMap as BrainMapData } from '@/services/assistant.service';

type Member = { userId: string; name: string; agentOn: boolean };

/** Static orb (28 px) + counters; no loops (cosmetic plan deferred). */
export function BrainMap({ data, agentOn, name }: { data?: BrainMapData | null; agentOn: boolean; name: string }) {
  const { t } = useT();
  return (
    <div className="vq-brain-map vq-brain-fade" role="group" aria-label={t('webAgent.brain.title')}>
      <span className="vq-brain-orb" data-off={!agentOn} aria-hidden />
      <div style={{ minWidth: 0 }}>
        <Text fw={600} size="sm" truncate>
          {name}
        </Text>
        <Text size="xs" c="dimmed">
          {agentOn ? t('webAgent.brain.health.agentOn') : t('webAgent.brain.team.agentOff')}
        </Text>
      </div>
      <Group gap={14} wrap="wrap" ml="auto">
        <Text size="sm">{t('webAgent.brain.map.memories', { n: data?.memories ?? 0 })}</Text>
        <Text size="sm">{t('webAgent.brain.map.rules', { n: data?.rules ?? 0 })}</Text>
        <Text size="sm">{t('webAgent.brain.map.schedules', { on: data?.schedulesOn ?? 0, total: data?.schedulesTotal ?? 0 })}</Text>
        <Text size="sm">{t('webAgent.brain.map.actions', { n: data?.actions7d ?? 0 })}</Text>
      </Group>
    </div>
  );
}

export function BrainHeader({
  members,
  userId,
  canPick,
  onPick,
  onBack,
  map,
}: {
  members: Member[];
  userId: string;
  canPick: boolean;
  onPick: (userId: string) => void;
  onBack?: () => void;
  map?: BrainMapData | null;
}) {
  const { t } = useT();
  const current = members.find((m) => m.userId === userId);
  return (
    <Stack gap={10}>
      <Group justify="space-between" wrap="wrap" gap={8}>
        <Group gap={8}>
          {onBack ? (
            <Button variant="subtle" size="compact-sm" leftSection={<IconArrowLeft size={16} />} onClick={onBack}>
              {t('webAgent.brain.backToTeam')}
            </Button>
          ) : null}
          <Title order={3}>{t('webAgent.brain.title')}</Title>
        </Group>
        {canPick ? (
          <Select
            size="xs"
            w={240}
            aria-label={t('webAgent.brain.memberPicker')}
            value={userId}
            data={members.map((m) => ({ value: m.userId, label: m.name }))}
            onChange={(v) => v && onPick(v)}
            searchable
          />
        ) : null}
      </Group>
      <BrainMap data={map} agentOn={current?.agentOn ?? false} name={current?.name ?? ''} />
    </Stack>
  );
}
