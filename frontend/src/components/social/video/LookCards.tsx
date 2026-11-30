'use client';

import { Badge, Box, Group, SimpleGrid, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconCheck } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import type { LookSwatch, VideoLook } from '@/services/videos.service';

export const LOOK_LABEL: Record<VideoLook, AppKey> = {
  marble_luxe: 'webVideo.lookName.marble_luxe',
  bold_pop: 'webVideo.lookName.bold_pop',
  clean_white: 'webVideo.lookName.clean_white',
  earth_stone: 'webVideo.lookName.earth_stone',
  showroom_night: 'webVideo.lookName.showroom_night',
  my_brand: 'webVideo.lookName.my_brand',
};

const LOOK_DESC: Record<VideoLook, AppKey> = {
  marble_luxe: 'webVideo.lookDesc.marble_luxe',
  bold_pop: 'webVideo.lookDesc.bold_pop',
  clean_white: 'webVideo.lookDesc.clean_white',
  earth_stone: 'webVideo.lookDesc.earth_stone',
  showroom_night: 'webVideo.lookDesc.showroom_night',
  my_brand: 'webVideo.lookDesc.my_brand',
};

/** A small picture of the look: its card gradient, sample text in its text colour, an accent pill. */
export function LookSwatchBox({ swatch, height = 64 }: { swatch?: LookSwatch; height?: number }) {
  // Swatch colours come from the server (the video's own colours), not app theme colours.
  const bg = swatch ? `linear-gradient(160deg, ${swatch.bg1}, ${swatch.bg2})` : 'var(--mantine-color-default-hover)';
  return (
    <Box h={height} style={{ borderRadius: 8, background: bg, position: 'relative', overflow: 'hidden' }} aria-hidden>
      <Text fw={800} style={{ position: 'absolute', left: 8, top: 4, color: swatch?.ink, fontSize: height > 56 ? 22 : 18 }}>
        Aa
      </Text>
      <Box style={{ position: 'absolute', left: 8, bottom: 8, width: 44, height: 12, borderRadius: 6, background: swatch?.accent }} />
    </Box>
  );
}

/**
 * Look cards. Single choice (onPick) for one video, or several (selected + onToggle) for the
 * Video design settings. `auto` adds a first card that leaves the choice to the settings.
 */
export function LookCards({
  swatches,
  selected,
  onToggle,
  auto,
  compact,
}: {
  swatches?: Partial<Record<VideoLook, LookSwatch>>;
  selected: (VideoLook | 'auto')[];
  onToggle: (look: VideoLook | 'auto') => void;
  /** First card: leave it to the Video design setting; shows the next look's colours. */
  auto?: { label: string; hint: string; next?: VideoLook };
  /** Small cards without descriptions (inside the video maker). */
  compact?: boolean;
}) {
  const { t } = useT();
  const items: (VideoLook | 'auto')[] = [...(auto ? (['auto'] as const) : []), ...(Object.keys(LOOK_LABEL) as VideoLook[])];
  return (
    <SimpleGrid cols={compact ? { base: 3, sm: 4 } : { base: 2, sm: 3 }} spacing="xs">
      {items.map((look) => {
        const on = selected.includes(look);
        return (
          <UnstyledButton key={look} onClick={() => onToggle(look)} aria-pressed={on}>
            <Stack
              gap={4}
              p={6}
              style={{
                borderRadius: 10,
                outline: on ? '2px solid var(--mantine-color-primary-6)' : '1px solid var(--mantine-color-default-border)',
              }}
            >
              <LookSwatchBox
                swatch={look === 'auto' ? (auto?.next ? swatches?.[auto.next] : undefined) : swatches?.[look]}
                height={compact ? 48 : 64}
              />
              <Group gap={4} wrap="nowrap" justify="space-between">
                <Text size="sm" fw={600} lineClamp={1}>{look === 'auto' ? auto!.label : t(LOOK_LABEL[look])}</Text>
                {on && <IconCheck size={14} />}
              </Group>
              {look === 'auto' ? (
                <Text size="xs" c="dimmed" lineClamp={2}>{auto!.hint}</Text>
              ) : (
                !compact && <Text size="xs" c="dimmed" lineClamp={2}>{t(LOOK_DESC[look])}</Text>
              )}
              {look === 'my_brand' && !compact && <Badge size="xs" variant="light" color="neutral">{t('webVideo.lookYourColours')}</Badge>}
            </Stack>
          </UnstyledButton>
        );
      })}
    </SimpleGrid>
  );
}
