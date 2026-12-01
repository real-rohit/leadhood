'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button, Card, Group, Slider, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconSparkles } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { videoStudioService, type StudioProjectDetail, type TimelineLookPreset } from '@/services/video-studio.service';

const LOOKS: TimelineLookPreset[] = ['natural', 'warm', 'cool', 'vivid', 'cinematic', 'mono'];

/**
 * Style step of a video you speak in: a face filter (the colour look) and how bright the face is,
 * saved on the edit at once (free; seen in the next preview). The background is changed in the
 * card next to it.
 */
export function FaceLookCard({ detail, onChanged }: { detail: StudioProjectDetail; onChanged: () => void }) {
  const { t } = useT();
  const timeline = detail.project.timeline;
  const [light, setLight] = useState(Math.round(((timeline?.effects?.brightness as number | undefined) ?? 0) * 100));
  const save = useMutation({
    mutationFn: (patch: { preset?: TimelineLookPreset; brightness?: number }) => {
      if (!timeline) throw new Error(t('webStudioWizard.face.noEdit'));
      return videoStudioService.saveTimeline(detail.project.id, {
        ...timeline,
        look: patch.preset ? { preset: patch.preset, intensity: timeline.look?.intensity ?? 0.6 } : timeline.look,
        effects: patch.brightness === undefined ? timeline.effects : { ...(timeline.effects ?? {}), brightness: patch.brightness },
      });
    },
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webStudioWizard.face.saved') });
      onChanged();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const current = timeline?.look?.preset ?? 'natural';
  return (
    <Card withBorder padding="sm" data-testid="studio-face-look">
      <Stack gap="xs">
        <Group gap="xs">
          <IconSparkles size={16} />
          <Text fw={600} size="sm">{t('webStudioWizard.face.title')}</Text>
        </Group>
        <Text size="xs" c="dimmed">{t('webStudioWizard.face.help')}</Text>
        <Group gap={6} wrap="wrap">
          {LOOKS.map((l) => (
            <Button
              key={l}
              size="compact-sm"
              variant={current === l ? 'filled' : 'default'}
              disabled={!timeline || save.isPending}
              onClick={() => save.mutate({ preset: l })}
            >
              {t(`webStudio.look.${l}` as AppKey)}
            </Button>
          ))}
        </Group>
        <Text size="xs" fw={500}>{t('webStudioWizard.face.light')}</Text>
        <Slider
          min={-20}
          max={30}
          step={5}
          value={light}
          disabled={!timeline || save.isPending}
          onChange={setLight}
          onChangeEnd={(v) => save.mutate({ brightness: v / 100 })}
          marks={[{ value: 0, label: '0' }]}
          label={(v) => `${v > 0 ? '+' : ''}${v}`}
        />
      </Stack>
    </Card>
  );
}
