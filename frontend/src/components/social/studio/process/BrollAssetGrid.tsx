'use client';

import { useState } from 'react';
import { Badge, Box, Button, Card, Group, Loader, Modal, SimpleGrid, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlayerPlay, IconWand } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import {
  videoStudioService,
  type StudioAsset,
  type StudioAssetStatus,
  type StudioConfig,
} from '@/services/video-studio.service';
import { findVideoModel } from './process.util';

const STATUS_COLOR: Record<StudioAssetStatus, string> = {
  planned: 'neutral',
  generating: 'primary',
  ready: 'success',
  failed: 'danger',
  skipped: 'neutral',
};

const isPicture = (asset: StudioAsset) => asset.kind === 'product_photo' || asset.kind === 'ai_image';

/**
 * The B-roll the AI planned or made for this video: kind, provider and model, status, cost and a
 * preview. With `onGenerateWith` (Edit step) each slot also gets a "Generate with" button.
 */
export function BrollAssetGrid({
  assets,
  config,
  onGenerateWith,
  descriptions,
}: {
  assets: StudioAsset[];
  config: StudioConfig;
  /** The scene's short description by slot id, shown instead of the long prompt sent to the AI. */
  descriptions?: Record<string, string>;
  /** Opens the "Generate with" picker for this clip's slot. */
  onGenerateWith?: (slotId: string) => void;
}) {
  const { t } = useT();
  const { cost: creditCost } = useCreditText();
  const [preview, setPreview] = useState<{ asset: StudioAsset; url: string } | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const open = async (asset: StudioAsset) => {
    setLoadingId(asset.id);
    try {
      // A fresh signed link: the one in the list may have expired while the page was open.
      const url = await videoStudioService.assetUrl(asset.id).catch(() => asset.previewUrl);
      if (!url) throw new Error(t('webStudioProcess.broll.noFile'));
      setPreview({ asset, url });
    } catch (e) {
      notifications.show({ color: 'danger', message: (e as Error).message });
    } finally {
      setLoadingId(null);
    }
  };

  if (!assets.length) {
    return (
      <Text size="sm" c="dimmed">
        {t('webStudioProcess.broll.none')}
      </Text>
    );
  }

  return (
    <>
      <SimpleGrid cols={{ base: 1, xs: 2, md: 3, lg: 4 }} spacing="sm">
        {assets.map((asset) => {
          const paidKind = asset.kind === 'ai_video' || asset.kind === 'ai_image';
          const names = asset.provider ? findVideoModel(config, asset.provider, asset.model) : null;
          const cost = Number(asset.costUsd) > 0 ? Number(asset.costUsd) : null;
          const estimate = Number(asset.estimatedCostUsd) > 0 ? Number(asset.estimatedCostUsd) : null;
          const seconds = Number(asset.durationSec);
          return (
            <Card key={asset.id} withBorder radius="md" p="xs">
              <Stack gap={6}>
                <Box
                  style={{
                    aspectRatio: '16 / 10',
                    borderRadius: 8,
                    overflow: 'hidden',
                    display: 'grid',
                    placeItems: 'center',
                    background: 'var(--color-overlay-media)',
                  }}
                >
                  {asset.status === 'generating' ? (
                    <Loader size="sm" />
                  ) : asset.status === 'ready' && asset.previewUrl ? (
                    isPicture(asset) ? (
                      <img
                        src={asset.previewUrl}
                        alt={asset.prompt || t(`webStudioProcess.broll.kind.${asset.kind}`)}
                        loading="lazy"
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : (
                      <video
                        src={asset.previewUrl}
                        muted
                        playsInline
                        preload="metadata"
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    )
                  ) : (
                    <Text size="xs" c="dimmed">
                      {t(`webStudioProcess.broll.status.${asset.status}`)}
                    </Text>
                  )}
                </Box>

                <Group gap={6} wrap="wrap">
                  <Badge size="sm" variant="light" color={paidKind ? 'primary' : 'neutral'}>
                    {t(`webStudioProcess.broll.kind.${asset.kind}`)}
                  </Badge>
                  <Badge size="sm" variant="light" color={STATUS_COLOR[asset.status] ?? 'neutral'}>
                    {t(`webStudioProcess.broll.status.${asset.status}`)}
                  </Badge>
                  {asset.dryRun && (
                    <Badge size="sm" variant="light" color="warning">
                      {t('webStudioProcess.dryRun.badge')}
                    </Badge>
                  )}
                </Group>

                {names && (
                  <Text size="xs" c="dimmed" lineClamp={1}>
                    {names.modelLabel ? `${names.providerLabel} · ${names.modelLabel}` : names.providerLabel}
                  </Text>
                )}
                {(() => {
                  const text = (asset.slotId && descriptions?.[asset.slotId]) || asset.prompt;
                  return text ? (
                    <Text size="xs" lineClamp={2} title={text}>
                      {text}
                    </Text>
                  ) : null;
                })()}
                <Text size="xs" c="dimmed">
                  {[
                    seconds > 0 ? t('webStudioProcess.seconds', { n: Math.round(seconds * 10) / 10 }) : '',
                    asset.dryRun
                      ? t('webStudioProcess.broll.costFree')
                      : cost !== null
                        ? t('webStudioProcess.broll.cost', { usd: creditCost(cost) })
                        : estimate !== null
                          ? t('webStudioProcess.broll.costEstimate', { usd: creditCost(estimate) })
                          : t('webStudioProcess.broll.costFree'),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                {asset.status === 'failed' && asset.error && (
                  <Text size="xs" c="danger" lineClamp={3}>
                    {asset.error}
                  </Text>
                )}
                <Group gap={6} wrap="wrap">
                  {asset.status === 'ready' && (
                    <Button
                      size="compact-xs"
                      variant="light"
                      leftSection={<IconPlayerPlay size={12} />}
                      loading={loadingId === asset.id}
                      onClick={() => open(asset)}
                    >
                      {t('webStudioProcess.broll.preview')}
                    </Button>
                  )}
                  {onGenerateWith && asset.slotId && (
                    <Button
                      size="compact-xs"
                      variant="default"
                      leftSection={<IconWand size={12} />}
                      disabled={asset.status === 'generating'}
                      onClick={() => onGenerateWith(asset.slotId!)}
                    >
                      {t('webStudioTools.button')}
                    </Button>
                  )}
                </Group>
              </Stack>
            </Card>
          );
        })}
      </SimpleGrid>

      <Modal
        opened={!!preview}
        onClose={() => setPreview(null)}
        title={preview ? t(`webStudioProcess.broll.kind.${preview.asset.kind}`) : ''}
        centered
        size="lg"
      >
        {preview &&
          (isPicture(preview.asset) ? (
            <img
              src={preview.url}
              alt={preview.asset.prompt || ''}
              style={{ width: '100%', maxHeight: '70vh', objectFit: 'contain', borderRadius: 8 }}
            />
          ) : (
            <video
              src={preview.url}
              controls
              autoPlay
              playsInline
              style={{ width: '100%', maxHeight: '70vh', borderRadius: 8, background: 'var(--color-overlay-media)' }}
            />
          ))}
      </Modal>
    </>
  );
}
