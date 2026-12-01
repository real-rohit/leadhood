'use client';

/** One B-roll slot: swap its media, regenerate it with AI, and set layout, motion, transition, length. */
import React, { useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Group,
  Select,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowsExchange, IconPhoto, IconSparkles, IconTrash } from '@tabler/icons-react';
import { cssVar } from '@/theme/tokens.generated';
import { useT } from '@/i18n/app';
import {
  BROLL_MOTIONS,
  BROLL_TRANSITIONS,
  type BrollClip,
} from '../timeline.types';
import {
  BROLL_KIND_LABEL,
  MOTION_LABEL,
  TRANSITION_LABEL,
  label,
} from '../labels';
import { SecondsInput, Section, type PanelProps } from './shared';
import { EffectsControls, PipControls, SpeedControl } from '../pro/ProControls';

export function BrollPanel({
  clip,
  dispatch,
  mediaResolver,
  actions,
  readOnly,
}: PanelProps & { clip: BrollClip }) {
  const { t } = useT();
  const [prompt, setPrompt] = useState(clip.prompt ?? '');
  const [promptFor, setPromptFor] = useState(clip.id);
  const [busy, setBusy] = useState<'pick' | 'ai' | null>(null);
  // Selecting another slot resets the prompt box to that slot's prompt.
  if (promptFor !== clip.id) {
    setPromptFor(clip.id);
    setPrompt(clip.prompt ?? '');
  }

  const media = clip.mediaKey
    ? mediaResolver({ kind: 'broll', key: clip.mediaKey })
    : null;
  const update = (patch: Partial<Omit<BrollClip, 'id'>>) =>
    dispatch({ type: 'updateBroll', id: clip.id, patch });

  const pick = async () => {
    if (!actions.pickMedia) return;
    setBusy('pick');
    try {
      const picked = await actions.pickMedia({
        slot: clip,
        accept: ['image', 'video'],
      });
      if (picked)
        update({
          mediaKey: picked.mediaKey,
          kind: picked.kind,
          ...(picked.durMs ? { durMs: picked.durMs } : {}),
        });
    } catch {
      notifications.show({
        color: 'danger',
        message: t('webVideoEditor.broll.pickFailed'),
      });
    } finally {
      setBusy(null);
    }
  };

  const regenerate = async () => {
    if (!actions.regenerateBroll || !prompt.trim()) return;
    setBusy('ai');
    try {
      const patch = await actions.regenerateBroll(clip, prompt.trim());
      update({ prompt: prompt.trim(), ...(patch ?? {}) });
      notifications.show({
        color: 'success',
        message: t(
          patch
            ? 'webVideoEditor.broll.aiDone'
            : 'webVideoEditor.broll.aiStarted',
        ),
      });
    } catch {
      notifications.show({
        color: 'danger',
        message: t('webVideoEditor.broll.aiFailed'),
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Stack gap="md">
      <Group gap="sm" wrap="nowrap" align="flex-start">
        <Box
          style={{
            width: 72,
            height: 72,
            flexShrink: 0,
            borderRadius: 8,
            overflow: 'hidden',
            background: cssVar.bg.subtle,
            border: `1px solid ${cssVar.border.default}`,
            display: 'grid',
            placeItems: 'center',
            color: cssVar.text.muted,
          }}
        >
          {media?.thumbUrl || (media?.type === 'image' && media.url) ? (
            <img
              src={media.thumbUrl ?? media.url}
              alt=""
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : (
            <IconPhoto size={24} />
          )}
        </Box>
        <Stack gap={4} style={{ minWidth: 0 }}>
          <Text fw={600} size="sm">
            {t('webVideoEditor.broll.title')}
          </Text>
          <Badge variant="light" size="sm">
            {clip.mediaKey
              ? label(t, BROLL_KIND_LABEL, clip.kind)
              : t('webVideoEditor.clip.emptySlot')}
          </Badge>
          {actions.pickMedia && (
            <Button
              size="xs"
              variant="light"
              leftSection={<IconPhoto size={14} />}
              loading={busy === 'pick'}
              disabled={readOnly || busy !== null}
              onClick={pick}
            >
              {t('webVideoEditor.broll.swap')}
            </Button>
          )}
          {actions.swapTool && (
            <Button
              size="xs"
              variant="default"
              title={t('webVideoEditor.broll.swapToolHelp')}
              leftSection={<IconArrowsExchange size={14} />}
              disabled={readOnly || busy !== null}
              onClick={() => actions.swapTool?.(clip)}
            >
              {t('webVideoEditor.broll.swapTool')}
            </Button>
          )}
        </Stack>
      </Group>

      {actions.regenerateBroll && (
        <Section
          title={t('webVideoEditor.broll.aiTitle')}
          hint={t('webVideoEditor.broll.aiHint')}
        >
          <Textarea
            size="xs"
            autosize
            minRows={2}
            maxRows={5}
            value={prompt}
            placeholder={t('webVideoEditor.broll.promptPlaceholder')}
            disabled={readOnly}
            onChange={(e) => setPrompt(e.currentTarget.value)}
          />
          <Button
            size="xs"
            leftSection={<IconSparkles size={14} />}
            loading={busy === 'ai'}
            disabled={readOnly || busy !== null || !prompt.trim()}
            onClick={regenerate}
          >
            {t('webVideoEditor.broll.regenerate')}
          </Button>
        </Section>
      )}

      <Section title={t('webVideoEditor.broll.layout')}>
        <SegmentedControl
          size="xs"
          fullWidth
          disabled={readOnly}
          value={clip.layout}
          onChange={(v) => update({ layout: v as BrollClip['layout'] })}
          data={[
            { value: 'full', label: t('webVideoEditor.broll.layoutFull') },
            { value: 'pip', label: t('webVideoEditor.broll.layoutPip') },
          ]}
        />
      </Section>
      {clip.layout === 'pip' && (
        <PipControls value={clip.pip} readOnly={readOnly} onChange={(pip) => update({ pip })} />
      )}

      <Select
        size="xs"
        label={t('webVideoEditor.broll.motion')}
        disabled={readOnly}
        allowDeselect={false}
        value={clip.motion ?? 'none'}
        onChange={(v) => v && update({ motion: v as BrollClip['motion'] })}
        data={BROLL_MOTIONS.map((m) => ({
          value: m,
          label: label(t, MOTION_LABEL, m),
        }))}
      />

      <Section title={t('webVideoEditor.broll.transition')}>
        <SegmentedControl
          size="xs"
          fullWidth
          disabled={readOnly}
          value={clip.transition}
          onChange={(v) => update({ transition: v as BrollClip['transition'] })}
          data={BROLL_TRANSITIONS.map((m) => ({
            value: m,
            label: label(t, TRANSITION_LABEL, m),
          }))}
        />
      </Section>

      {(media?.type === 'video' || clip.kind.endsWith('video')) && (
        <SpeedControl
          value={clip.speed}
          hint={t('webVideoPro.speed.brollHint')}
          readOnly={readOnly}
          onChange={(speed) => update({ speed })}
        />
      )}

      <Section title={t('webVideoPro.effects.clip')}>
        <EffectsControls
          withLook
          value={clip.effects}
          readOnly={readOnly}
          onChange={(effects) => update({ effects })}
        />
      </Section>

      <Group grow>
        <SecondsInput
          label={t('webVideoEditor.clip.startsAt')}
          valueMs={clip.atMs}
          disabled={readOnly}
          onChangeMs={(ms) => update({ atMs: ms })}
        />
        <SecondsInput
          label={t('webVideoEditor.clip.length')}
          valueMs={clip.durMs}
          minMs={200}
          disabled={readOnly}
          onChangeMs={(ms) => update({ durMs: ms })}
        />
      </Group>

      <Button
        size="xs"
        color="danger"
        variant="subtle"
        leftSection={<IconTrash size={14} />}
        disabled={readOnly}
        onClick={() =>
          dispatch({ type: 'delete', ref: { track: 'broll', id: clip.id } })
        }
      >
        {t('webVideoEditor.broll.delete')}
      </Button>
    </Stack>
  );
}
