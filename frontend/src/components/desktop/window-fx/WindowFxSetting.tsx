'use client';

/** "Minimise windows using: Genie / Scale" for My Preferences (or the menu bar's quick settings). */
import { SegmentedControl, Stack, Text } from '@mantine/core';
import { useT } from '@/i18n/app';
import { useMotionLevel } from '@/components/assistant/motion';
import { fxProfile, useWindowFxSetting, type MinimizeEffect } from './profile';

export function WindowFxSetting() {
  const { t } = useT();
  const [effect, setEffect] = useWindowFxSetting();
  const level = useMotionLevel();
  const forcedScale = fxProfile(level) !== 'full';
  return (
    <Stack gap={4}>
      <Text fz={13} fw={600} c="var(--color-text-primary)">
        {t('webDesktopFx.setting.label')}
      </Text>
      <SegmentedControl
        size="xs"
        value={effect}
        onChange={(v) => setEffect(v as MinimizeEffect)}
        disabled={forcedScale}
        data={[
          { value: 'genie', label: t('webDesktopFx.setting.genie') },
          { value: 'scale', label: t('webDesktopFx.setting.scale') },
        ]}
      />
      <Text fz={12} fw={400} c="color-mix(in srgb, var(--color-text-primary) 78%, var(--color-text-secondary))">
        {forcedScale ? t('webDesktopFx.setting.forced') : t('webDesktopFx.setting.help')}
      </Text>
    </Stack>
  );
}
