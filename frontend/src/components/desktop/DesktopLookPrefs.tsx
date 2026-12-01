'use client';

/**
 * My Preferences → Desktop: wallpaper (stone made in code), appearance and the minimise effect.
 * Shown only while Desktop mode is on.
 */
import { SegmentedControl, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconCheck } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { Wallpaper } from './Wallpaper';
import { WALLPAPERS, useDesktopLook, useHydrateLook, type Appearance } from './look';
import { WindowFxSetting } from './window-fx';

const NAME: Record<(typeof WALLPAPERS)[number]['id'], AppKey> = {
  fluid: 'webDesktop.look.fluid',
  dusk: 'webDesktop.look.dusk',
  makrana: 'webDesktop.look.makrana',
  jade: 'webDesktop.look.jade',
  sandstone: 'webDesktop.look.sandstone',
  galaxy: 'webDesktop.look.galaxy',
};

export function DesktopLookPrefs() {
  useHydrateLook();
  const { t } = useT();
  const look = useDesktopLook();
  return (
    <Stack gap="sm" data-testid="desktop-look-prefs">
      <Stack gap={6}>
        <Text size="sm" fw={500}>
          {t('webDesktop.look.wallpaper')}
        </Text>
        <div role="radiogroup" aria-label={t('webDesktop.look.wallpaper')} style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
          {WALLPAPERS.map((w) => {
            const on = look.wallpaper === w.id;
            return (
              <UnstyledButton
                key={w.id}
                role="radio"
                aria-checked={on}
                aria-label={t(NAME[w.id])}
                onClick={() => look.set({ wallpaper: w.id })}
                data-testid={`wallpaper-${w.id}`}
                style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'stretch' }}
              >
                <span
                  style={{
                    position: 'relative',
                    borderRadius: 8,
                    overflow: 'hidden',
                    boxShadow: on ? '0 0 0 2px var(--color-action-primary)' : '0 0 0 1px var(--color-border-default)',
                  }}
                >
                  <Wallpaper id={w.id} thumb className="vq-wallpaper" appearance={look.appearance === 'auto' ? w.appearance : look.appearance} />
                  {on ? (
                    <span style={{ position: 'absolute', right: 4, bottom: 4, width: 18, height: 18, borderRadius: 99, display: 'grid', placeItems: 'center', background: 'var(--color-action-primary)', color: 'var(--color-text-on-primary)' }}>
                      <IconCheck size={12} stroke={3} />
                    </span>
                  ) : null}
                </span>
                <Text size="xs" ta="center" fw={on ? 600 : 400}>
                  {t(NAME[w.id])}
                </Text>
              </UnstyledButton>
            );
          })}
        </div>
      </Stack>
      <Stack gap={4}>
        <Text size="sm" fw={500}>
          {t('webDesktop.look.appearance')}
        </Text>
        <SegmentedControl
          size="sm"
          value={look.appearance}
          onChange={(v) => look.set({ appearance: v as Appearance })}
          data={[
            { value: 'auto', label: t('webDesktop.look.auto') },
            { value: 'light', label: t('webDesktop.look.light') },
            { value: 'dark', label: t('webDesktop.look.dark') },
          ]}
          data-testid="desktop-appearance"
        />
      </Stack>
      {/* Genie / Scale: the window-fx module's own setting */}
      <WindowFxSetting />
    </Stack>
  );
}
