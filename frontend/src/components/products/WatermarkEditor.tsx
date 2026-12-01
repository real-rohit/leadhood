'use client';

import React, { useState } from 'react';
import { Anchor, Box, Group, SegmentedControl, Select, Slider, Stack, Text } from '@mantine/core';
import Link from 'next/link';
import {
  resolvePublicMediaUrl,
  WATERMARK_MARGIN_PCT,
  type WatermarkPosition,
  type WatermarkSettings,
} from '@/utils/product-media';
import { useT, type AppT } from '@/i18n/app';

const POSITIONS = (t: AppT): Array<{ value: WatermarkPosition; label: string }> => [
  { value: 'top-left', label: t('webMore.productParts.wmTopLeft') },
  { value: 'top-right', label: t('webMore.productParts.wmTopRight') },
  { value: 'bottom-left', label: t('webMore.productParts.wmBottomLeft') },
  { value: 'bottom-right', label: t('webMore.productParts.wmBottomRight') },
  { value: 'center', label: t('webMore.productParts.wmCenter') },
];

/** Sample scenes behind the preview: a bright room and a dark one, to judge the logo on both. */
const SAMPLES = {
  light: '/watermark-samples/light.svg',
  dark: '/watermark-samples/dark.svg',
};

/** Logo position on the preview — same math as the server (size and margin are % of the photo width). */
function logoStyle(v: WatermarkSettings): React.CSSProperties {
  const m = `${WATERMARK_MARGIN_PCT[v.margin]}cqw`;
  const style: React.CSSProperties = {
    position: 'absolute',
    width: `${v.sizePct}%`,
    maxHeight: '50%',
    objectFit: 'contain',
    opacity: v.opacity / 100,
  };
  if (v.position === 'center') return { ...style, left: '50%', top: '50%', transform: 'translate(-50%, -50%)' };
  return {
    ...style,
    [v.position.startsWith('top') ? 'top' : 'bottom']: m,
    [v.position.endsWith('left') ? 'left' : 'right']: m,
  };
}

/** Position, size, transparency and margin of the company logo, with a live preview. */
export function WatermarkEditor({
  value,
  onChange,
  logoUrl,
  disabled,
}: {
  value: WatermarkSettings;
  onChange: (next: WatermarkSettings) => void;
  logoUrl?: string | null;
  disabled?: boolean;
}) {
  const { t } = useT();
  const [sample, setSample] = useState<keyof typeof SAMPLES>('light');
  const logo = resolvePublicMediaUrl(logoUrl);
  const set = (patch: Partial<WatermarkSettings>) => onChange({ ...value, ...patch });

  if (!logo) {
    return (
      <Text size="sm" c="dimmed">
        {t('webMore.productParts.noLogoYet')}{' '}
        <Anchor component={Link} href="/dashboard/ai-orchestration?tab=business-identity" size="sm">
          {t('webMore.productParts.uploadInIdentity')}
        </Anchor>{' '}
        {t('webMore.productParts.toAddWatermark')}
      </Text>
    );
  }

  return (
    <Group align="flex-start" gap="lg" wrap="wrap">
      <Stack gap="sm" style={{ flex: 1, minWidth: 220 }}>
        <Select
          label={t('webMore.productParts.wmPosition')}
          data={POSITIONS(t)}
          value={value.position}
          onChange={(v) => v && set({ position: v as WatermarkPosition })}
          allowDeselect={false}
          disabled={disabled}
          comboboxProps={{ withinPortal: true }}
        />
        <div>
          <Text size="sm" fw={500}>{t('webMore.productParts.wmSize', { n: value.sizePct })}</Text>
          <Slider min={8} max={30} value={value.sizePct} onChange={(v) => set({ sizePct: v })} disabled={disabled} label={null} />
        </div>
        <div>
          <Text size="sm" fw={500}>{t('webMore.productParts.wmVisibility', { n: value.opacity })}</Text>
          <Slider min={30} max={100} step={5} value={value.opacity} onChange={(v) => set({ opacity: v })} disabled={disabled} label={null} />
        </div>
        <div>
          <Text size="sm" fw={500} mb={4}>{t('webMore.productParts.wmGap')}</Text>
          <SegmentedControl
            size="xs"
            value={value.margin}
            onChange={(v) => set({ margin: v as WatermarkSettings['margin'] })}
            data={[
              { value: 'small', label: t('webMore.productParts.wmSmall') },
              { value: 'medium', label: t('webMore.productParts.wmMedium') },
              { value: 'large', label: t('webMore.productParts.wmLarge') },
            ]}
            disabled={disabled || value.position === 'center'}
          />
        </div>
      </Stack>
      <Stack gap={6} style={{ width: 280, maxWidth: '100%' }}>
        <Group justify="space-between">
          <Text size="xs" c="dimmed" fw={600} tt="uppercase">{t('webMore.productParts.preview')}</Text>
          <SegmentedControl
            size="xs"
            value={sample}
            onChange={(v) => setSample(v as keyof typeof SAMPLES)}
            data={[
              { value: 'light', label: t('webMore.productParts.light') },
              { value: 'dark', label: t('webMore.productParts.dark') },
            ]}
          />
        </Group>
        <Box
          style={{
            position: 'relative',
            containerType: 'inline-size',
            aspectRatio: '4 / 3',
            borderRadius: 8,
            overflow: 'hidden',
            border: '1px solid var(--color-border-default)',
            background: `center / cover no-repeat url("${SAMPLES[sample]}")`,
          }}
        >
          <img src={logo} alt={t('webMore.productParts.companyLogo')} style={logoStyle(value)} />
        </Box>
        <Text size="xs" c="dimmed">{t('webMore.productParts.samplePhotoNote')}</Text>
      </Stack>
    </Group>
  );
}
