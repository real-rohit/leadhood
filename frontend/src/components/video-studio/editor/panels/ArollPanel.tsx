'use client';

/** One A-roll clip: where it sits, its in / out points in the take, order, split, delete. */
import React from 'react';
import { Accordion, Button, Group, Stack, Text } from '@mantine/core';
import {
  IconArrowLeft,
  IconArrowRight,
  IconCut,
  IconTrash,
} from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { arollDurMs, type ArollClip } from '../timeline.types';
import { sortedAroll } from '../timelineReducer';
import { formatMs } from '../timeline.utils';
import { SecondsInput, type PanelProps } from './shared';
import {
  EffectsControls,
  SpeedControl,
  TransitionPicker,
  ZoomControls,
} from '../pro/ProControls';
import { hasEffects } from '../pro/pro.utils';

export function ArollPanel({
  clip,
  timeline,
  dispatch,
  mediaResolver,
  playheadMs,
  readOnly,
  onSplit,
}: PanelProps & { clip: ArollClip; onSplit: () => void }) {
  const { t } = useT();
  const order = sortedAroll(timeline);
  const index = order.findIndex((c) => c.id === clip.id);
  const takeLen = mediaResolver({
    kind: 'take',
    key: clip.takeKey,
  })?.durationMs;
  const canSplit =
    playheadMs > clip.atMs + 200 &&
    playheadMs < clip.atMs + arollDurMs(clip) - 200;

  return (
    <Stack gap="md">
      <div>
        <Text fw={600} size="sm">
          {t('webVideoEditor.clip.take', { n: index + 1 })}
        </Text>
        <Text size="xs" c="dimmed">
          {t('webVideoEditor.aroll.summary', {
            start: formatMs(clip.atMs),
            len: (arollDurMs(clip) / 1000).toFixed(1),
          })}
        </Text>
        <Text size="xs" c="dimmed">
          {clip.faceBox
            ? t('webVideoEditor.aroll.faceTracked')
            : t('webVideoEditor.aroll.faceCentered')}
        </Text>
      </div>

      <Group grow>
        <SecondsInput
          label={t('webVideoEditor.aroll.in')}
          valueMs={clip.srcInMs}
          disabled={readOnly}
          onChangeMs={(ms) =>
            dispatch({
              type: 'updateAroll',
              id: clip.id,
              patch: { srcInMs: Math.min(ms, clip.srcOutMs - 200) },
            })
          }
        />
        <SecondsInput
          label={t('webVideoEditor.aroll.out')}
          valueMs={clip.srcOutMs}
          disabled={readOnly}
          onChangeMs={(ms) =>
            dispatch({
              type: 'updateAroll',
              id: clip.id,
              patch: {
                srcOutMs: Math.max(
                  clip.srcInMs + 200,
                  takeLen ? Math.min(ms, takeLen) : ms,
                ),
              },
            })
          }
        />
      </Group>
      <Text size="xs" c="dimmed">
        {t('webVideoEditor.aroll.magnetHint')}
      </Text>

      <SpeedControl
        value={clip.speed}
        hint={t('webVideoPro.speed.hint')}
        readOnly={readOnly}
        onChange={(speed) =>
          dispatch({ type: 'updateAroll', id: clip.id, patch: { speed } })
        }
      />

      <Accordion variant="contained" multiple defaultValue={['transition']}>
        <Accordion.Item value="transition">
          <Accordion.Control>
            <Text size="sm" fw={600}>
              {t('webVideoPro.transition.into')}
            </Text>
          </Accordion.Control>
          <Accordion.Panel>
            {index > 0 ? (
              <Stack gap={6}>
                <Text size="xs" c="dimmed">
                  {t('webVideoPro.transition.intoHint')}
                </Text>
                <TransitionPicker
                  inherit
                  value={clip.transitionIn}
                  readOnly={readOnly}
                  onChange={(transitionIn) =>
                    dispatch({ type: 'updateAroll', id: clip.id, patch: { transitionIn } })
                  }
                />
              </Stack>
            ) : (
              <Text size="xs" c="dimmed">
                {t('webVideoPro.transition.firstClip')}
              </Text>
            )}
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="effects">
          <Accordion.Control>
            <Text size="sm" fw={600}>
              {t('webVideoPro.effects.clip')}
              {hasEffects(clip.effects) ? ' •' : ''}
            </Text>
          </Accordion.Control>
          <Accordion.Panel>
            <EffectsControls
              withLook
              value={clip.effects}
              readOnly={readOnly}
              onChange={(effects) =>
                dispatch({ type: 'updateAroll', id: clip.id, patch: { effects } })
              }
            />
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="zoom">
          <Accordion.Control>
            <Text size="sm" fw={600}>
              {t('webVideoPro.zoom.title')}
              {clip.zoom?.length ? ' •' : ''}
            </Text>
          </Accordion.Control>
          <Accordion.Panel>
            <ZoomControls
              clip={clip}
              playheadMs={playheadMs}
              dispatch={dispatch}
              readOnly={readOnly}
            />
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>

      <Group grow gap="xs">
        <Button
          size="xs"
          variant="default"
          leftSection={<IconArrowLeft size={14} />}
          disabled={readOnly || index <= 0}
          onClick={() =>
            dispatch({ type: 'reorderAroll', id: clip.id, toIndex: index - 1 })
          }
        >
          {t('webVideoEditor.aroll.earlier')}
        </Button>
        <Button
          size="xs"
          variant="default"
          rightSection={<IconArrowRight size={14} />}
          disabled={readOnly || index >= order.length - 1}
          onClick={() =>
            dispatch({ type: 'reorderAroll', id: clip.id, toIndex: index + 1 })
          }
        >
          {t('webVideoEditor.aroll.later')}
        </Button>
      </Group>
      <Group grow gap="xs">
        <Button
          size="xs"
          variant="light"
          leftSection={<IconCut size={14} />}
          disabled={readOnly || !canSplit}
          onClick={onSplit}
        >
          {t('webVideoEditor.action.split')}
        </Button>
        <Button
          size="xs"
          color="danger"
          variant="subtle"
          leftSection={<IconTrash size={14} />}
          disabled={readOnly}
          onClick={() =>
            dispatch({ type: 'delete', ref: { track: 'aroll', id: clip.id } })
          }
        >
          {t('webVideoEditor.action.delete')}
        </Button>
      </Group>
    </Stack>
  );
}
