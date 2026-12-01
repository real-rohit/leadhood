'use client';
/* eslint-disable no-restricted-syntax -- avatar artwork colours painted into the video, not Leadhood UI */

import { useEffect, useRef } from 'react';
import { Badge, Button, FileButton, Group, Loader, SimpleGrid, Stack, Text } from '@mantine/core';
import { IconCube, IconUserCircle } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { STOCK_AVATARS, StockAvatarRenderer, stockAvatarById } from './renderers/stock';
import type { StockAvatar } from './renderers/types';
import { buildPerformance, frameAt } from './core/performance';
import { presenterLayout } from './core/layout';
import type { FaceLandmarks } from './renderers/photo';
import classes from './AvatarStudio.module.css';

/** `savedId`: the choice is one of the org's saved avatars (studio_avatars). */
export type AvatarChoice =
  | { kind: 'stock'; id: string; savedId?: string }
  | { kind: 'photo'; src: string; landmarks: FaceLandmarks; savedId?: string }
  | { kind: 'vrm'; url: string; name: string; savedId?: string };

/** A saved avatar in the picker: `choice` is missing while its file loads. */
export interface SavedAvatarOption {
  id: string;
  name: string;
  isDefault: boolean;
  /** Whose avatar it is, when it is a colleague's. */
  owner?: string | null;
  choice?: AvatarChoice;
}

const THUMB_W = 96;
const THUMB_H = 120;
const THUMB_BG = '#E9E3D7'; // artwork, matches the "studio" background

function StockThumb({ avatar }: { avatar: StockAvatar }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    ctx.fillStyle = THUMB_BG;
    ctx.fillRect(0, 0, c.width, c.height);
    const layout = presenterLayout('9:16', c.width, c.height * 1.25);
    const perf = buildPerformance({ durationMs: 2000, words: [] }, { seed: 1 });
    new StockAvatarRenderer(avatar).draw(ctx, frameAt(perf, 1200), { ...layout, cy: c.height * 0.42 });
  }, [avatar]);
  return <canvas ref={ref} width={THUMB_W * 2} height={THUMB_H * 2} className={classes.thumb} aria-hidden />;
}

function SavedThumb({ choice }: { choice?: AvatarChoice }) {
  if (!choice) return <Loader size="xs" my="md" />;
  if (choice.kind === 'stock') return <StockThumb avatar={stockAvatarById(choice.id)} />;
  if (choice.kind === 'photo') return <img src={choice.src} alt="" className={classes.savedPhoto} />;
  return <IconCube size={40} className={classes.savedIcon} aria-hidden />;
}

export function AvatarPicker(props: {
  value: AvatarChoice;
  onChange: (c: AvatarChoice) => void;
  onPhoto: (file: File) => void;
  /** The org's saved avatars (the member's own first). */
  saved?: SavedAvatarOption[];
}) {
  const { t } = useT();
  const { value, onChange, onPhoto, saved = [] } = props;
  return (
    <Stack gap="xs">
      {saved.length > 0 && (
        <>
          <Text fw={600} size="sm">
            {t('webVideoAvatar.picker.saved')}
          </Text>
          <SimpleGrid cols={3} spacing="xs">
            {saved.map((s) => {
              const active = value.savedId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  className={`${classes.tile} ${active ? classes.tileActive : ''}`}
                  aria-pressed={active}
                  disabled={!s.choice}
                  onClick={() => s.choice && onChange(s.choice)}
                >
                  <SavedThumb choice={s.choice} />
                  <Text size="xs" ta="center" lineClamp={2} className={classes.tileName}>
                    {s.name}
                  </Text>
                  {s.isDefault && !s.owner && (
                    <Badge size="xs" variant="light">
                      {t('webVideoAvatar.picker.default')}
                    </Badge>
                  )}
                  {s.owner && (
                    <Text size="xs" c="dimmed" ta="center" lineClamp={1} className={classes.tileName}>
                      {s.owner}
                    </Text>
                  )}
                </button>
              );
            })}
          </SimpleGrid>
        </>
      )}
      <Text fw={600} size="sm">
        {t('webVideoAvatar.picker.title')}
      </Text>
      <SimpleGrid cols={3} spacing="xs">
        {STOCK_AVATARS.map((a) => {
          const active = value.kind === 'stock' && value.id === a.id && !value.savedId;
          return (
            <button
              key={a.id}
              type="button"
              className={`${classes.tile} ${active ? classes.tileActive : ''}`}
              aria-pressed={active}
              onClick={() => onChange({ kind: 'stock', id: a.id })}
            >
              <StockThumb avatar={a} />
              <Text size="xs">{t(a.nameKey as Parameters<typeof t>[0])}</Text>
            </button>
          );
        })}
      </SimpleGrid>
      <Group gap="xs" grow>
        <FileButton accept="image/png,image/jpeg,image/webp" onChange={(f) => f && onPhoto(f)}>
          {(p) => (
            <Button {...p} variant={value.kind === 'photo' && !value.savedId ? 'filled' : 'default'} leftSection={<IconUserCircle size={16} />}>
              {t('webVideoAvatar.picker.makeMine')}
            </Button>
          )}
        </FileButton>
        <FileButton
          accept=".vrm,model/gltf-binary"
          onChange={(f) => f && onChange({ kind: 'vrm', url: URL.createObjectURL(f), name: f.name })}
        >
          {(p) => (
            <Button {...p} variant={value.kind === 'vrm' && !value.savedId ? 'filled' : 'default'} leftSection={<IconCube size={16} />}>
              {t('webVideoAvatar.picker.vrm')}
            </Button>
          )}
        </FileButton>
      </Group>
      <Text size="xs" c="dimmed">
        {value.kind === 'vrm' ? t('webVideoAvatar.picker.vrmLoaded', { name: value.name }) : t('webVideoAvatar.picker.help')}
      </Text>
    </Stack>
  );
}
