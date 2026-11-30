'use client';

/** Whole-video settings: Look, Audio, Format (aspect) and Captions. */
import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Button,
  Chip,
  Group,
  Select,
  SegmentedControl,
  Slider,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { IconMusic, IconMusicOff } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import {
  CAPTION_STYLES,
  LOOK_PRESETS,
  LOUDNESS_TARGETS,
  type Aspect,
  type CaptionWord,
} from '../timeline.types';
import {
  captionLines,
  formatMs,
  textToWords,
  wordsToText,
} from '../timeline.utils';
import type { MusicOption } from '../editor.types';
import { CAPTION_STYLE_LABEL, LOOK_LABEL, label } from '../labels';
import { Section, type PanelProps } from './shared';
import { parseStyleId } from '../../captions/core/styles';
import { VoiceEnhanceControls } from '../pro/ProControls';

// GSAP + caption fonts: browser only.
const CaptionStyleField = dynamic(() => import('../../captions/CaptionStylePicker').then((m) => m.CaptionStyleField), { ssr: false });

const pct = (v: number) => `${Math.round(v * 100)}%`;
const LUFS_KEYS: Record<number, AppKey> = {
  [-14]: 'webVideoEditor.audio.lufs14',
  [-16]: 'webVideoEditor.audio.lufs16',
  [-12]: 'webVideoEditor.audio.lufs12',
};

export function LookPanel({
  timeline,
  dispatch,
  readOnly,
  presets = LOOK_PRESETS,
}: PanelProps & { presets?: readonly string[] }) {
  const { t } = useT();
  const list = presets.includes(timeline.look.preset)
    ? presets
    : [timeline.look.preset, ...presets];
  return (
    <Stack gap="md">
      <Section
        title={t('webVideoEditor.look.title')}
        hint={t('webVideoEditor.look.hint')}
      >
        <Chip.Group
          value={timeline.look.preset}
          onChange={(v) =>
            typeof v === 'string' &&
            dispatch({ type: 'setLook', patch: { preset: v } })
          }
        >
          <Group gap={6}>
            {list.map((p) => (
              <Chip key={p} value={p} size="xs" disabled={readOnly}>
                {label(t, LOOK_LABEL, p)}
              </Chip>
            ))}
          </Group>
        </Chip.Group>
      </Section>
      <Section title={t('webVideoEditor.look.intensity')}>
        <Slider
          disabled={readOnly}
          min={0}
          max={1}
          step={0.05}
          value={timeline.look.intensity}
          label={pct}
          onChange={(v) =>
            dispatch({ type: 'setLook', patch: { intensity: v } })
          }
          marks={[
            { value: 0, label: t('webVideoEditor.look.none') },
            { value: 0.6, label: t('webVideoEditor.look.recommended') },
            { value: 1, label: t('webVideoEditor.look.strong') },
          ]}
          mb="lg"
        />
      </Section>
    </Stack>
  );
}

export function AudioPanel({
  timeline,
  dispatch,
  actions,
  mediaResolver,
  readOnly,
  musicOptions = [],
}: PanelProps & { musicOptions?: MusicOption[] }) {
  const { t } = useT();
  const { audio } = timeline;
  const music = audio.music;
  const options = [...musicOptions];
  if (music && !options.some((o) => o.trackKey === music.trackKey)) {
    options.unshift({
      trackKey: music.trackKey,
      label:
        mediaResolver({ kind: 'music', key: music.trackKey })?.label ??
        music.trackKey,
    });
  }
  const [picking, setPicking] = useState(false);

  return (
    <Stack gap="md">
      <Switch
        disabled={readOnly}
        checked={audio.denoise}
        onChange={(e) =>
          dispatch({
            type: 'setAudio',
            patch: { denoise: e.currentTarget.checked },
          })
        }
        label={t('webVideoEditor.audio.denoise')}
        description={t('webVideoEditor.audio.denoiseHint')}
      />
      <VoiceEnhanceControls timeline={timeline} dispatch={dispatch} readOnly={readOnly} />
      <Select
        size="xs"
        disabled={readOnly}
        label={t('webVideoEditor.audio.loudness')}
        description={t('webVideoEditor.audio.loudnessHint')}
        allowDeselect={false}
        value={String(audio.targetLufs)}
        onChange={(v) =>
          v && dispatch({ type: 'setAudio', patch: { targetLufs: Number(v) } })
        }
        data={[
          ...LOUDNESS_TARGETS.map((l) => ({
            value: String(l),
            label: LUFS_KEYS[l] ? t(LUFS_KEYS[l]) : `${l} LUFS`,
          })),
          ...(LOUDNESS_TARGETS.includes(
            audio.targetLufs as (typeof LOUDNESS_TARGETS)[number],
          )
            ? []
            : [
                {
                  value: String(audio.targetLufs),
                  label: `${audio.targetLufs} LUFS`,
                },
              ]),
        ]}
      />

      <Section
        title={t('webVideoEditor.audio.music')}
        hint={t('webVideoEditor.audio.musicHint')}
      >
        {options.length > 0 && (
          <Select
            size="xs"
            disabled={readOnly}
            placeholder={t('webVideoEditor.audio.noMusic')}
            value={music?.trackKey ?? null}
            clearable
            data={options.map((o) => ({ value: o.trackKey, label: o.label }))}
            onChange={(v) =>
              dispatch({ type: 'setMusic', music: v ? { trackKey: v } : null })
            }
          />
        )}
        <Group gap="xs">
          {actions.pickMusic && (
            <Button
              size="xs"
              variant="light"
              leftSection={<IconMusic size={14} />}
              loading={picking}
              disabled={readOnly}
              onClick={async () => {
                setPicking(true);
                try {
                  const picked = await actions.pickMusic!();
                  if (picked)
                    dispatch({
                      type: 'setMusic',
                      music: { trackKey: picked.trackKey },
                    });
                } finally {
                  setPicking(false);
                }
              }}
            >
              {t('webVideoEditor.audio.chooseMusic')}
            </Button>
          )}
          {music && (
            <Button
              size="xs"
              variant="subtle"
              color="neutral"
              leftSection={<IconMusicOff size={14} />}
              disabled={readOnly}
              onClick={() => dispatch({ type: 'setMusic', music: null })}
            >
              {t('webVideoEditor.audio.removeMusic')}
            </Button>
          )}
        </Group>
        {music && (
          <>
            <Text size="xs" fw={500}>
              {t('webVideoEditor.audio.volume')}
            </Text>
            <Slider
              disabled={readOnly}
              min={0}
              max={1}
              step={0.05}
              value={music.volume}
              label={pct}
              onChange={(v) =>
                dispatch({ type: 'setMusic', music: { volume: v } })
              }
            />
            <Switch
              disabled={readOnly}
              checked={music.duck}
              onChange={(e) =>
                dispatch({
                  type: 'setMusic',
                  music: { duck: e.currentTarget.checked },
                })
              }
              label={t('webVideoEditor.audio.duck')}
              description={t('webVideoEditor.audio.duckHint')}
            />
          </>
        )}
      </Section>
    </Stack>
  );
}

const ASPECT_KEYS = {
  '9:16': 'webVideoEditor.aspect.tall',
  '1:1': 'webVideoEditor.aspect.square',
  '16:9': 'webVideoEditor.aspect.wide',
} as const;

export function FormatPanel({ timeline, dispatch, readOnly }: PanelProps) {
  const { t } = useT();
  return (
    <Section
      title={t('webVideoEditor.aspect.title')}
      hint={t('webVideoEditor.aspect.hint')}
    >
      <SegmentedControl
        orientation="vertical"
        fullWidth
        disabled={readOnly}
        value={timeline.aspect}
        onChange={(v) => dispatch({ type: 'setAspect', aspect: v as Aspect })}
        data={(Object.keys(ASPECT_KEYS) as Aspect[]).map((a) => ({
          value: a,
          label: `${a} · ${t(ASPECT_KEYS[a])}`,
        }))}
      />
    </Section>
  );
}

export function CaptionsPanel({
  timeline,
  dispatch,
  readOnly,
  styles = CAPTION_STYLES,
  onSeek,
  extra,
}: PanelProps & { styles?: readonly string[]; onSeek: (ms: number) => void; extra?: React.ReactNode }) {
  const { t } = useT();
  const caps = timeline.captions;
  const words = caps?.words ?? [];
  const styleId = caps?.styleId ?? 'bold_pop';
  const list = styles.includes(styleId) ? styles : [styleId, ...styles];
  // Animated caption engine: the 220-style catalog with live card previews.
  const catalog = styles.length > 0 && styles.every((s) => !!parseStyleId(s));
  const lines = captionLines(words, 6);

  const saveLine = (indices: number[], text: string) => {
    const old = indices.map((i) => words[i]);
    if (wordsToText(old) === text.trim().replace(/\s+/g, ' ')) return;
    const replaced = textToWords(text, old);
    const keep: CaptionWord[] = words.filter((_, i) => !indices.includes(i));
    dispatch({ type: 'setCaptionWords', words: [...keep, ...replaced] });
  };

  return (
    <Stack gap="md">
      {extra}
      <Section title={t('webVideoEditor.captions.style')}>
        {catalog ? (
          <CaptionStyleField
            value={styleId}
            disabled={readOnly}
            aspect={timeline.aspect}
            words={words.length >= 4 ? words : undefined}
            onChange={(v) => dispatch({ type: 'setCaptionStyle', styleId: v })}
          />
        ) : (
        <Chip.Group
          value={styleId}
          onChange={(v) =>
            typeof v === 'string' &&
            dispatch({ type: 'setCaptionStyle', styleId: v })
          }
        >
          <Group gap={6}>
            {list.map((s) => (
              <Chip key={s} value={s} size="xs" disabled={readOnly}>
                {label(t, CAPTION_STYLE_LABEL, s)}
              </Chip>
            ))}
          </Group>
        </Chip.Group>
        )}
      </Section>
      <Section
        title={t('webVideoEditor.captions.words')}
        hint={t('webVideoEditor.captions.wordsHint')}
      >
        {lines.length === 0 && (
          <Text size="xs" c="dimmed">
            {t('webVideoEditor.captions.empty')}
          </Text>
        )}
        {lines.map((l) => {
          const indices = l.words.map((w) => w.index);
          const text = wordsToText(l.words.map((w) => w.word));
          return (
            <Group
              key={`${l.startMs}:${text}`}
              gap={6}
              wrap="nowrap"
              align="center"
            >
              <Text
                size="xs"
                c="dimmed"
                ff="monospace"
                style={{ cursor: 'pointer', flexShrink: 0 }}
                onClick={() => onSeek(l.startMs)}
              >
                {formatMs(l.startMs)}
              </Text>
              <TextInput
                size="xs"
                style={{ flex: 1 }}
                defaultValue={text}
                disabled={readOnly}
                onFocus={() => onSeek(l.startMs)}
                onBlur={(e) => saveLine(indices, e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
              />
            </Group>
          );
        })}
      </Section>
    </Stack>
  );
}
