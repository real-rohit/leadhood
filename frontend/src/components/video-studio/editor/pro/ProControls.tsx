'use client';

/**
 * Pro editing controls: cut transitions (with live tile previews), picture effects, speed,
 * keyframed zoom / punch-ins, picture-in-picture box and voice enhancement. Used by the clip,
 * scene, audio and effects panels of the Video Studio editor.
 */
import React, { useEffect, useState } from 'react';
import {
  Box,
  Button,
  Chip,
  Group,
  Select,
  SimpleGrid,
  Slider,
  Stack,
  Switch,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { IconFocus2, IconRefresh, IconTrash, IconZoomIn } from '@tabler/icons-react';
import { cssVar } from '@/theme/tokens.generated';
import { useT, type AppKey } from '@/i18n/app';
import {
  CUT_TRANSITIONS,
  CUT_TRANSITION_DEFAULT_MS,
  LOOK_PRESETS,
  VOICE_PRESETS,
  arollDurMs,
  type ArollClip,
  type CutTransition,
  type CutTransitionType,
  type Effects,
  type Timeline,
  type VoiceEnhance,
} from '../timeline.types';
import type { TimelineAction } from '../timelineReducer';
import { LOOK_LABEL, label } from '../labels';
import {
  EFFECT_PRESETS,
  EFFECT_SLIDERS,
  SPEEDS,
  hasEffects,
  punchIn,
  pushIn,
  transitionLook,
  zoomAt,
} from './pro.utils';
import { Section } from '../panels/shared';

const trKey = (type: CutTransitionType) => `webVideoPro.tr.${type}` as AppKey;

/* ------------------------------------------------------------------ */
/* Transition tiles                                                    */
/* ------------------------------------------------------------------ */

/** A small A → B picture that plays the transition while hovered or selected. */
function TransitionTile({
  type,
  selected,
  onPick,
  disabled,
}: {
  type: CutTransitionType;
  selected: boolean;
  onPick: () => void;
  disabled?: boolean;
}) {
  const { t } = useT();
  const [hover, setHover] = useState(false);
  const [p, setP] = useState(0.25);
  const live = hover || selected;
  useEffect(() => {
    if (!live || type === 'cut') return;
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      // 1.6 s loop: rest on A, play the transition, rest on B.
      const s = ((now - start) / 1600) % 1;
      setP(s < 0.2 ? 0 : s > 0.8 ? 1 : (s - 0.2) / 0.6);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [live, type]);
  const look = transitionLook(type, live ? p : 0.25);
  const showB = live && p >= 0.5;
  return (
    <Tooltip label={t(trKey(type))} openDelay={400}>
      <UnstyledButton
        onClick={onPick}
        disabled={disabled}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        aria-pressed={selected}
        aria-label={t(trKey(type))}
        style={{
          borderRadius: 8,
          padding: 3,
          border: `2px solid ${selected ? cssVar.border.focus : cssVar.border.default}`,
          background: selected ? cssVar.bg.selected : undefined,
          opacity: disabled ? 0.5 : 1,
        }}
      >
        <Box
          style={{
            position: 'relative',
            aspectRatio: '16 / 10',
            borderRadius: 5,
            overflow: 'hidden',
            background: cssVar.bg.inverse,
            containerType: 'size',
          }}
        >
          <Box
            style={{
              position: 'absolute',
              inset: 0,
              background: showB ? cssVar.hud.gold : cssVar.action.primary,
              transform: look.transform,
              filter: look.filter,
              clipPath: look.clipPath,
              opacity: look.opacity,
              display: 'grid',
              placeItems: 'center',
              color: cssVar.text.onPrimary,
              fontWeight: 800,
              fontSize: 12,
            }}
          >
            {showB ? 'B' : 'A'}
          </Box>
          {look.wash && (
            <Box
              style={{
                position: 'absolute',
                inset: 0,
                background: look.wash.color === 'black' ? cssVar.bg.inverse : cssVar.overlay.onMedia,
                opacity: look.wash.opacity,
              }}
            />
          )}
        </Box>
        <Text size="10px" ta="center" mt={2} lh={1.2} truncate>
          {t(trKey(type))}
        </Text>
      </UnstyledButton>
    </Tooltip>
  );
}

/**
 * Pick a cut transition and its length. `inherit` adds a "same as the whole video" choice
 * (value undefined).
 */
export function TransitionPicker({
  value,
  onChange,
  inherit,
  readOnly,
}: {
  value: CutTransition | undefined;
  onChange: (v: CutTransition | undefined) => void;
  inherit?: boolean;
  readOnly?: boolean;
}) {
  const { t } = useT();
  const type = value?.type;
  const dur = value?.durMs ?? (type === 'whip' ? 250 : CUT_TRANSITION_DEFAULT_MS);
  return (
    <Stack gap={8}>
      {inherit && (
        <Chip
          size="xs"
          checked={!value}
          disabled={readOnly}
          onChange={() => onChange(undefined)}
        >
          {t('webVideoPro.transition.useDefault')}
        </Chip>
      )}
      <SimpleGrid cols={{ base: 3, xs: 4 }} spacing={6} verticalSpacing={6}>
        {CUT_TRANSITIONS.map((tr) => (
          <TransitionTile
            key={tr}
            type={tr}
            selected={type === tr}
            disabled={readOnly}
            onPick={() =>
              onChange(tr === 'cut' ? { type: 'cut' } : { type: tr, durMs: value?.durMs })
            }
          />
        ))}
      </SimpleGrid>
      {type && type !== 'cut' && (
        <div>
          <Text size="xs" fw={600}>
            {t('webVideoPro.transition.length')}
          </Text>
          <Slider
            size="sm"
            disabled={readOnly}
            min={100}
            max={2000}
            step={50}
            value={dur}
            label={(v) => `${(v / 1000).toFixed(2)} s`}
            onChangeEnd={(v) => onChange({ type, durMs: v })}
          />
        </div>
      )}
    </Stack>
  );
}

/* ------------------------------------------------------------------ */
/* Effects                                                             */
/* ------------------------------------------------------------------ */

/** Sliders for picture effects; `look` adds the per-clip colour look. */
export function EffectsControls({
  value,
  onChange,
  withLook,
  lookPresets = LOOK_PRESETS,
  readOnly,
}: {
  value: Effects | undefined;
  onChange: (v: Effects | undefined) => void;
  withLook?: boolean;
  lookPresets?: readonly string[];
  readOnly?: boolean;
}) {
  const { t } = useT();
  const e = value ?? {};
  const set = (patch: Partial<Effects>) => {
    const next: Effects = { ...e, ...patch };
    for (const k of Object.keys(next) as (keyof Effects)[]) {
      const v = next[k];
      if (v === undefined || v === 0 || v === false || v === '') delete next[k];
    }
    onChange(hasEffects(next) ? next : undefined);
  };
  return (
    <Stack gap={8}>
      <div>
        <Text size="xs" fw={600} mb={4}>
          {t('webVideoPro.effects.presets')}
        </Text>
        <Group gap={4}>
          {Object.entries(EFFECT_PRESETS).map(([id, fx]) => (
            <Button
              key={id}
              size="compact-xs"
              variant="light"
              disabled={readOnly}
              onClick={() => onChange({ ...fx, ...(e.look ? { look: e.look } : {}) })}
            >
              {t(`webVideoPro.preset.${id}` as AppKey)}
            </Button>
          ))}
        </Group>
      </div>
      {withLook && (
        <Select
          size="xs"
          disabled={readOnly}
          label={t('webVideoPro.effects.look')}
          value={e.look ?? ''}
          onChange={(v) => set({ look: v || undefined })}
          data={[
            { value: '', label: t('webVideoPro.effects.lookSame') },
            ...lookPresets
              .filter((p) => p !== 'natural')
              .map((p) => ({ value: p, label: label(t, LOOK_LABEL, p) })),
          ]}
        />
      )}
      {EFFECT_SLIDERS.map((s) => (
        <div key={s.key}>
          <Text size="xs">{t(`webVideoPro.fx.${s.key}` as AppKey)}</Text>
          <Slider
            size="xs"
            disabled={readOnly || (s.key === 'saturation' && e.mono === true)}
            min={s.min}
            max={s.max}
            step={0.05}
            value={typeof e[s.key] === 'number' ? (e[s.key] as number) : 0}
            label={(v) => `${v > 0 && s.min < 0 ? '+' : ''}${Math.round(v * 100)}`}
            marks={s.min < 0 ? [{ value: 0 }] : undefined}
            onChangeEnd={(v) => set({ [s.key]: Math.abs(v) < 0.001 ? undefined : v })}
          />
        </div>
      ))}
      <Switch
        size="xs"
        disabled={readOnly}
        checked={e.mono === true}
        onChange={(ev) => set({ mono: ev.currentTarget.checked || undefined })}
        label={t('webVideoPro.fx.mono')}
      />
      {hasEffects(e) && (
        <Button
          size="compact-xs"
          variant="subtle"
          leftSection={<IconRefresh size={12} />}
          disabled={readOnly}
          onClick={() => onChange(undefined)}
          style={{ alignSelf: 'flex-start' }}
        >
          {t('webVideoPro.effects.reset')}
        </Button>
      )}
    </Stack>
  );
}

/* ------------------------------------------------------------------ */
/* Speed                                                               */
/* ------------------------------------------------------------------ */

export function SpeedControl({
  value,
  onChange,
  hint,
  readOnly,
}: {
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  hint: string;
  readOnly?: boolean;
}) {
  const { t } = useT();
  const v = value ?? 1;
  return (
    <Section title={t('webVideoPro.speed.title')} hint={hint}>
      <Chip.Group value={String(v)} onChange={(s) => typeof s === 'string' && onChange(Number(s) === 1 ? undefined : Number(s))}>
        <Group gap={4}>
          {SPEEDS.map((s) => (
            <Chip key={s} value={String(s)} size="xs" disabled={readOnly}>
              {`${s}×`}
            </Chip>
          ))}
        </Group>
      </Chip.Group>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* Zoom / punch-ins                                                    */
/* ------------------------------------------------------------------ */

export function ZoomControls({
  clip,
  playheadMs,
  dispatch,
  readOnly,
}: {
  clip: ArollClip;
  playheadMs: number;
  dispatch: (a: TimelineAction) => void;
  readOnly?: boolean;
}) {
  const { t } = useT();
  const len = arollDurMs(clip);
  const local = playheadMs - clip.atMs;
  const inside = local >= 0 && local < len;
  const kfs = clip.zoom ?? [];
  const set = (zoom: ArollClip['zoom']) =>
    dispatch({ type: 'updateAroll', id: clip.id, patch: { zoom: zoom?.length ? zoom : undefined } });
  return (
    <Section title={t('webVideoPro.zoom.title')} hint={t('webVideoPro.zoom.hint')}>
      <Group gap={6}>
        <Tooltip label={inside ? 'Z' : t('webVideoPro.zoom.outside')}>
          <Button
            size="xs"
            variant="light"
            leftSection={<IconZoomIn size={14} />}
            disabled={readOnly || !inside}
            onClick={() => set(punchIn(kfs, local, len))}
          >
            {t('webVideoPro.zoom.punch')}
          </Button>
        </Tooltip>
        <Button
          size="xs"
          variant="light"
          leftSection={<IconFocus2 size={14} />}
          disabled={readOnly}
          onClick={() => set(pushIn(len))}
        >
          {t('webVideoPro.zoom.push')}
        </Button>
        {kfs.length > 0 && (
          <Button size="xs" variant="subtle" disabled={readOnly} onClick={() => set(undefined)}>
            {t('webVideoPro.zoom.clear')}
          </Button>
        )}
      </Group>
      {kfs.length === 0 ? (
        <Text size="xs" c="dimmed">
          {t('webVideoPro.zoom.none')}
        </Text>
      ) : (
        <Stack gap={4}>
          {kfs.map((k, i) => (
            <Group key={`${k.tMs}-${i}`} gap={6} wrap="nowrap">
              <Text size="xs" w={64} ff="monospace">
                {t('webVideoPro.zoom.point', { s: (k.tMs / 1000).toFixed(2) })}
              </Text>
              <Slider
                style={{ flex: 1 }}
                size="xs"
                min={1}
                max={2.5}
                step={0.05}
                disabled={readOnly}
                value={k.scale}
                label={(v) => `${v.toFixed(2)}×`}
                aria-label={t('webVideoPro.zoom.size')}
                onChangeEnd={(v) => set(kfs.map((x, j) => (j === i ? { ...x, scale: v } : x)))}
              />
              <Button
                size="compact-xs"
                variant="subtle"
                color="danger"
                disabled={readOnly}
                aria-label={t('webVideoEditor.action.delete')}
                onClick={() => set(kfs.filter((_, j) => j !== i))}
              >
                <IconTrash size={12} />
              </Button>
            </Group>
          ))}
          {inside && (
            <Text size="xs" c="dimmed">
              {`${t('webVideoPro.zoom.size')}: ${zoomAt(kfs, local).scale.toFixed(2)}×`}
            </Text>
          )}
        </Stack>
      )}
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* Voice enhancement                                                   */
/* ------------------------------------------------------------------ */

/** What each preset sets (mirrors backend render/effects.ts VOICE_PRESET_VALUES). */
const VOICE_PRESET_VALUES: Record<string, Required<Omit<VoiceEnhance, 'preset'>>> = {
  clear: { level: true, denoise: 0.4, deess: true, warmth: 0, clarity: 0.6, compress: 0.45, pitch: 0 },
  warm: { level: true, denoise: 0.35, deess: true, warmth: 0.6, clarity: 0.3, compress: 0.5, pitch: 0 },
  podcast: { level: true, denoise: 0.5, deess: true, warmth: 0.35, clarity: 0.5, compress: 0.8, pitch: 0 },
  radio: { level: true, denoise: 0.45, deess: true, warmth: 0.8, clarity: 0.75, compress: 1, pitch: 0 },
  custom: { level: false, denoise: 0, deess: false, warmth: 0, clarity: 0, compress: 0, pitch: 0 },
};

export function VoiceEnhanceControls({
  timeline,
  dispatch,
  readOnly,
}: {
  timeline: Timeline;
  dispatch: (a: TimelineAction) => void;
  readOnly?: boolean;
}) {
  const { t } = useT();
  const e = timeline.audio.enhance;
  const preset = e?.preset ?? 'off';
  const [open, setOpen] = useState(preset === 'custom');
  const base = VOICE_PRESET_VALUES[preset] ?? VOICE_PRESET_VALUES.custom;
  const val = <K extends keyof typeof base>(k: K) => (e?.[k] ?? base[k]) as (typeof base)[K];
  const set = (patch: Partial<VoiceEnhance>) =>
    dispatch({
      type: 'setAudio',
      patch: { enhance: { ...(e ?? { preset: 'custom' }), ...patch } as VoiceEnhance },
    });
  const slider = (k: 'denoise' | 'clarity' | 'compress' | 'warmth', min = 0) => (
    <div key={k}>
      <Text size="xs">{t(`webVideoPro.voice.${k}` as AppKey)}</Text>
      <Slider
        size="xs"
        disabled={readOnly}
        min={min}
        max={1}
        step={0.05}
        value={val(k)}
        label={(v) => `${Math.round(v * 100)}`}
        marks={min < 0 ? [{ value: 0 }] : undefined}
        onChangeEnd={(v) => set({ [k]: v })}
      />
    </div>
  );
  return (
    <Section title={t('webVideoPro.voice.title')} hint={t('webVideoPro.voice.hint')}>
      <Chip.Group
        value={preset}
        onChange={(v) => {
          if (typeof v !== 'string') return;
          dispatch({ type: 'setAudio', patch: { enhance: { preset: v as VoiceEnhance['preset'] } } });
          if (v === 'custom') setOpen(true);
        }}
      >
        <Group gap={4}>
          {VOICE_PRESETS.map((p) => (
            <Chip key={p} value={p} size="xs" disabled={readOnly}>
              {t(`webVideoPro.voice.${p}` as AppKey)}
            </Chip>
          ))}
        </Group>
      </Chip.Group>
      {preset !== 'off' && (
        <>
          <Button
            size="compact-xs"
            variant="subtle"
            onClick={() => setOpen((o) => !o)}
            style={{ alignSelf: 'flex-start' }}
            aria-expanded={open}
          >
            {t('webVideoPro.voice.fine')}
          </Button>
          {open && (
            <Stack gap={8}>
              <Switch
                size="xs"
                disabled={readOnly}
                checked={val('level')}
                onChange={(ev) => set({ level: ev.currentTarget.checked })}
                label={t('webVideoPro.voice.level')}
              />
              <Switch
                size="xs"
                disabled={readOnly}
                checked={val('deess')}
                onChange={(ev) => set({ deess: ev.currentTarget.checked })}
                label={t('webVideoPro.voice.deess')}
              />
              {slider('denoise')}
              {slider('clarity')}
              {slider('compress')}
              {slider('warmth', -1)}
              <div>
                <Text size="xs">{t('webVideoPro.voice.pitch')}</Text>
                <Slider
                  size="xs"
                  disabled={readOnly}
                  min={-4}
                  max={4}
                  step={0.5}
                  value={val('pitch')}
                  label={(v) => `${v > 0 ? '+' : ''}${v}`}
                  marks={[{ value: 0 }]}
                  onChangeEnd={(v) => set({ pitch: v })}
                />
                <Text size="xs" c="dimmed">
                  {t('webVideoPro.voice.pitchHint')}
                </Text>
              </div>
            </Stack>
          )}
        </>
      )}
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* Picture in picture                                                  */
/* ------------------------------------------------------------------ */

export function PipControls({
  value,
  onChange,
  readOnly,
}: {
  value: { x: number; y: number; w: number } | undefined;
  onChange: (v: { x: number; y: number; w: number } | undefined) => void;
  readOnly?: boolean;
}) {
  const { t } = useT();
  const v = value ?? { x: 0.5, y: 0.1, w: 0.45 };
  const row = (k: 'w' | 'x' | 'y', key: AppKey, min: number) => (
    <div key={k}>
      <Text size="xs">{t(key)}</Text>
      <Slider
        size="xs"
        disabled={readOnly}
        min={min}
        max={1}
        step={0.01}
        value={v[k]}
        label={(n) => `${Math.round(n * 100)}%`}
        onChangeEnd={(n) => onChange({ ...v, [k]: n })}
      />
    </div>
  );
  return (
    <Section title={t('webVideoPro.pip.title')}>
      {row('w', 'webVideoPro.pip.size', 0.1)}
      {row('x', 'webVideoPro.pip.left', 0)}
      {row('y', 'webVideoPro.pip.top', 0)}
      {value && (
        <Button size="compact-xs" variant="subtle" disabled={readOnly} onClick={() => onChange(undefined)} style={{ alignSelf: 'flex-start' }}>
          {t('webVideoPro.pip.reset')}
        </Button>
      )}
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* Effects tab (whole video)                                           */
/* ------------------------------------------------------------------ */

export function EffectsPanel({
  timeline,
  dispatch,
  readOnly,
}: {
  timeline: Timeline;
  dispatch: (a: TimelineAction) => void;
  readOnly?: boolean;
}) {
  const { t } = useT();
  const def = timeline.transitions?.default;
  const hasOwn = timeline.aroll.some((c) => c.transitionIn);
  return (
    <Stack gap="lg">
      <Section title={t('webVideoPro.transition.default')} hint={t('webVideoPro.transition.defaultHint')}>
        <TransitionPicker
          value={def}
          readOnly={readOnly}
          onChange={(v) =>
            dispatch({ type: 'setVideo', patch: { transitions: v ? { default: v } : undefined } })
          }
        />
        {hasOwn && (
          <Button
            size="xs"
            variant="light"
            disabled={readOnly}
            onClick={() => dispatch({ type: 'transitionAll', transition: def })}
            style={{ alignSelf: 'flex-start' }}
          >
            {t('webVideoPro.transition.applyAll')}
          </Button>
        )}
      </Section>
      <Section title={t('webVideoPro.effects.video')} hint={t('webVideoPro.effects.videoHint')}>
        <EffectsControls
          value={timeline.effects}
          readOnly={readOnly}
          onChange={(v) => dispatch({ type: 'setVideo', patch: { effects: v } })}
        />
      </Section>
    </Stack>
  );
}

