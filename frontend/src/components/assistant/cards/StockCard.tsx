'use client';

/** Stock lookup result (`stock` block): "Lot 2332 · 18 mm · 1,240 sqft · Yard A". */
import { Stack, Text } from '@mantine/core';
import { IconBuildingWarehouse } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { AssistantBlock } from '@/services/assistant.service';
import { CardShell } from './cardKit';

type StockBlock = Extract<AssistantBlock, { type: 'stock' }>;

export function StockCard({ block }: { block: StockBlock }) {
  const { t, locale } = useT();
  return (
    <CardShell title={t('webCompanion.stock.title', { query: block.query })} icon={<IconBuildingWarehouse size={16} />} testId="agent-stock-card">
      {!block.items?.length ? (
        <Text size="sm" c="dimmed">
          {t('webAgent.stock.notFound')}
        </Text>
      ) : (
        <Stack gap={2}>
          {block.items.map((it, i) => (
            <Text key={`${it.lot}-${i}`} size="sm">
              {t('webAgent.stock.line', {
                lot: it.block ? `${it.lot} / ${it.block}` : it.lot,
                thickness: it.thickness || '—',
                sqft: Number(it.sqft || 0).toLocaleString(locale),
                location: it.location || '—',
              })}
            </Text>
          ))}
        </Stack>
      )}
    </CardShell>
  );
}
