'use client';

/** Editor fields for sticker (emoji or picture) and shape overlays. */
import React, { useState } from 'react';
import {
  Button,
  ColorInput,
  Group,
  Select,
  SimpleGrid,
  Slider,
  Stack,
  Switch,
  Text,
  UnstyledButton,
} from '@mantine/core';
import { IconPhoto } from '@tabler/icons-react';
import { cssVar } from '@/theme/tokens.generated';
import { useT, type AppKey } from '@/i18n/app';
import { SHAPE_KINDS, STICKER_ANIMATIONS } from '../timeline.types';
import type { StudioEditorActions } from '../editor.types';

/** Emoji offered as stickers (drawn with Noto Color Emoji in the render). */
export const STICKER_EMOJI = [
  '🔥', '⭐', '✅', '❌', '👉', '👇', '👆', '👍', '👏', '🙌', '💯', '🎉',
  '❤️', '😍', '😂', '😮', '🤯', '🤔', '😎', '🚀', '💰', '💸', '🏷️', '🛒',
  '📦', '🚚', '📞', '💬', '📍', '⏰', '⚡', '✨', '🎁', '🆕', '🆓', '🔔',
  '📈', '🏆', '💎', '🙏',
] as const;

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

function Range({
  label,
  value,
  min,
  max,
  step = 0.01,
  fmt = (v: number) => `${Math.round(v * 100)}%`,
  onChange,
  readOnly,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  fmt?: (v: number) => string;
  onChange: (v: number) => void;
  readOnly?: boolean;
}) {
  return (
    <div>
      <Text size="xs">{label}</Text>
      <Slider size="xs" min={min} max={max} step={step} value={value} label={fmt} disabled={readOnly} onChangeEnd={onChange} />
    </div>
  );
}

export function StickerFields({
  props: p,
  setProps,
  actions,
  readOnly,
}: {
  props: Record<string, unknown>;
  setProps: (p: Record<string, unknown>) => void;
  actions: StudioEditorActions;
  readOnly?: boolean;
}) {
  const { t } = useT();
  const [picking, setPicking] = useState(false);
  const emoji = str(p.emoji);
  return (
    <Stack gap={8}>
      <div>
        <Text size="xs" fw={600} mb={4}>
          {t('webVideoPro.sticker.emoji')}
        </Text>
        <SimpleGrid cols={8} spacing={2} verticalSpacing={2}>
          {STICKER_EMOJI.map((e) => (
            <UnstyledButton
              key={e}
              disabled={readOnly}
              onClick={() => setProps({ emoji: e, mediaKey: '' })}
              aria-pressed={emoji === e && !str(p.mediaKey)}
              style={{
                fontSize: 20,
                lineHeight: '30px',
                textAlign: 'center',
                borderRadius: 6,
                background: emoji === e && !str(p.mediaKey) ? cssVar.bg.selected : undefined,
                border: `1px solid ${emoji === e && !str(p.mediaKey) ? cssVar.border.focus : 'transparent'}`,
              }}
            >
              {e}
            </UnstyledButton>
          ))}
        </SimpleGrid>
      </div>
      {actions.pickLogo && (
        <Button
          size="xs"
          variant="light"
          leftSection={<IconPhoto size={14} />}
          loading={picking}
          disabled={readOnly}
          style={{ alignSelf: 'flex-start' }}
          onClick={async () => {
            setPicking(true);
            try {
              const key = await actions.pickLogo!();
              if (key) setProps({ mediaKey: key, emoji: '' });
            } finally {
              setPicking(false);
            }
          }}
        >
          {t('webVideoPro.sticker.picture')}
        </Button>
      )}
      <Range label={t('webVideoPro.sticker.size')} value={num(p.size, 0.22)} min={0.05} max={0.8} readOnly={readOnly} onChange={(v) => setProps({ size: v })} />
      <Group grow>
        <Range label={t('webVideoPro.sticker.x')} value={num(p.x, 0.5)} min={0} max={1} readOnly={readOnly} onChange={(v) => setProps({ x: v })} />
        <Range label={t('webVideoPro.sticker.y')} value={num(p.y, 0.3)} min={0} max={1} readOnly={readOnly} onChange={(v) => setProps({ y: v })} />
      </Group>
      <Range
        label={t('webVideoPro.sticker.rotation')}
        value={num(p.rotation, 0)}
        min={-180}
        max={180}
        step={5}
        fmt={(v) => `${v}°`}
        readOnly={readOnly}
        onChange={(v) => setProps({ rotation: v })}
      />
      <Select
        size="xs"
        label={t('webVideoPro.sticker.animation')}
        disabled={readOnly}
        allowDeselect={false}
        value={str(p.animation) || 'pop'}
        onChange={(v) => v && setProps({ animation: v })}
        data={STICKER_ANIMATIONS.map((a) => ({ value: a, label: t(`webVideoPro.anim.${a}` as AppKey) }))}
      />
    </Stack>
  );
}

export function ShapeFields({
  props: p,
  setProps,
  readOnly,
}: {
  props: Record<string, unknown>;
  setProps: (p: Record<string, unknown>) => void;
  readOnly?: boolean;
}) {
  const { t } = useT();
  const shape = str(p.shape) || 'rect';
  return (
    <Stack gap={8}>
      <Select
        size="xs"
        label={t('webVideoPro.shape.kind')}
        disabled={readOnly}
        allowDeselect={false}
        value={shape}
        onChange={(v) => v && setProps({ shape: v })}
        data={SHAPE_KINDS.map((s) => ({ value: s, label: t(`webVideoPro.shape.${s}` as AppKey) }))}
      />
      <ColorInput
        size="xs"
        label={t('webVideoPro.shape.color')}
        disabled={readOnly}
        format="hex"
        value={str(p.color)}
        onChangeEnd={(v) => setProps({ color: v })}
      />
      <Range label={t('webVideoPro.shape.opacity')} value={num(p.opacity, 1)} min={0.1} max={1} readOnly={readOnly} onChange={(v) => setProps({ opacity: v })} />
      {shape !== 'line' && shape !== 'arrow' && (
        <Switch
          size="xs"
          disabled={readOnly}
          checked={p.filled !== false}
          onChange={(e) => setProps({ filled: e.currentTarget.checked })}
          label={t('webVideoPro.shape.filled')}
        />
      )}
      <Group grow>
        <Range label={t('webVideoPro.shape.width')} value={num(p.w, 0.3)} min={0.02} max={1} readOnly={readOnly} onChange={(v) => setProps({ w: v })} />
        <Range
          label={t('webVideoPro.shape.height')}
          value={num(p.h, shape === 'line' ? 0.006 : 0.12)}
          min={shape === 'line' ? 0.002 : 0.02}
          max={shape === 'line' ? 0.05 : 1}
          step={shape === 'line' ? 0.001 : 0.01}
          readOnly={readOnly}
          onChange={(v) => setProps({ h: v })}
        />
      </Group>
      <Group grow>
        <Range label={t('webVideoPro.sticker.x')} value={num(p.x, 0.1)} min={0} max={1} readOnly={readOnly} onChange={(v) => setProps({ x: v })} />
        <Range label={t('webVideoPro.sticker.y')} value={num(p.y, 0.1)} min={0} max={1} readOnly={readOnly} onChange={(v) => setProps({ y: v })} />
      </Group>
      <Range
        label={t('webVideoPro.sticker.rotation')}
        value={num(p.rotation, 0)}
        min={-180}
        max={180}
        step={5}
        fmt={(v) => `${v}°`}
        readOnly={readOnly}
        onChange={(v) => setProps({ rotation: v })}
      />
    </Stack>
  );
}
