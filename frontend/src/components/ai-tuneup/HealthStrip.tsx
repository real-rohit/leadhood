'use client';

import React from 'react';
import { Badge, Card, Group, SimpleGrid, Text, Tooltip } from '@mantine/core';
import { IconArrowDownRight, IconArrowUpRight, IconMinus } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import { healthTiles, type HealthTile, type TuneupCurrent } from '@/services/ai-tuneup.service';
import { formatTileValue, SEVERITY_COLOR, tileText } from './tuneup-text';

function deltaTone(tile: HealthTile): 'success' | 'danger' | 'neutral' {
  if (tile.value === null || tile.previous === null || tile.direction === 'neutral') return 'neutral';
  const diff = tile.value - tile.previous;
  if (Math.abs(diff) < 1e-9) return 'neutral';
  const better = tile.direction === 'up_good' ? diff > 0 : diff < 0;
  return better ? 'success' : 'danger';
}

function Tile({ tile }: { tile: HealthTile }) {
  const { t, locale } = useT();
  const { spent: creditSpent } = useCreditText();
  const unavailable = tile.status === 'unavailable' || (tile.value === null && tile.availableAfter);
  const tone = deltaTone(tile);
  const diff = tile.value !== null && tile.previous !== null ? tile.value - tile.previous : null;
  const DeltaIcon = diff === null || Math.abs(diff) < 1e-9 ? IconMinus : diff > 0 ? IconArrowUpRight : IconArrowDownRight;

  return (
    <Tooltip label={tileText(t, tile.key, 'def')} multiline w={260} disabled={!tileText(t, tile.key, 'def')} withArrow>
      <Card withBorder radius="md" p="sm" h="100%">
        <Group justify="space-between" align="flex-start" wrap="nowrap" gap={4}>
          <Text size="xs" c="dimmed" lineClamp={2}>
            {tileText(t, tile.key, 'label')}
          </Text>
          {!unavailable && tile.status !== 'ok' && (
            <Badge size="xs" variant="light" color={SEVERITY_COLOR[tile.status] ?? 'neutral'}>
              {t(`webTuneup.task.severity.${tile.status}` as 'webTuneup.task.severity.watch')}
            </Badge>
          )}
        </Group>
        {unavailable ? (
          <Text size="sm" c="dimmed" mt={6} fs="italic">
            {tile.availableAfter
              ? t('webTuneup.health.availableAfter', { item: tile.availableAfter })
              : t('webTuneup.health.noData')}
          </Text>
        ) : (
          <>
            <Text fw={700} size="xl" mt={4} lh={1.1}>
              {formatTileValue(tile, tile.value, locale, creditSpent)}
            </Text>
            <Group gap={4} mt={4} wrap="nowrap">
              <DeltaIcon size={14} color={tone === 'neutral' ? undefined : `var(--mantine-color-${tone}-6)`} />
              <Text size="xs" c={tone === 'neutral' ? 'dimmed' : tone}>
                {t('webTuneup.health.vsLast', { v: formatTileValue(tile, tile.previous, locale, creditSpent) })}
              </Text>
            </Group>
            {tile.note && (
              <Text size="xs" c="dimmed" mt={2} lineClamp={1}>
                {tile.note}
              </Text>
            )}
          </>
        )}
      </Card>
    </Tooltip>
  );
}

export function HealthStrip({ health }: { health: TuneupCurrent['health'] }) {
  const { t } = useT();
  const tiles = healthTiles(health);
  if (!tiles.length) return null;
  return (
    <div>
      <Text size="sm" fw={600} mb="xs">
        {t('webTuneup.health.title')}
      </Text>
      <SimpleGrid cols={{ base: 2, sm: 3, md: 4, lg: 7 }} spacing="sm">
        {tiles.map((tile) => (
          <Tile key={tile.key} tile={tile} />
        ))}
      </SimpleGrid>
    </div>
  );
}
