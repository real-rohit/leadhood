'use client';

/**
 * Demo of Avatar mode with mocks only: the sample voice is made in the browser and "upload" keeps the
 * clip in memory, so nothing is saved and no paid API is called. Shown only when the Super Admin has
 * turned on the "Video Studio: avatar videos" module (GET /video-studio/avatar/options).
 */
import { useMemo, useState } from 'react';
import { Alert, Container, Loader, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { fetchAvatarOptions } from './api';
import { MockSpeechProvider } from './core/speech';
import type { TimelineV1 } from './core/timeline';
import { AvatarStudio, type UploadTake } from './AvatarStudio';

let demoTakeNo = 0;
/** Pretends to store the clip and gives back a key shaped like a real R2 key. */
const mockUploadTake: UploadTake = async (_take, meta) => {
  demoTakeNo += 1;
  return { takeKey: `demo/video-studio/avatar-takes/${meta.avatar}-${meta.aspect.replace(':', 'x')}-${demoTakeNo}.webm` };
};

export function AvatarStudioDemo() {
  const { t } = useT();
  // The only server call: is the "Video Studio: avatar videos" module on? An error counts as off.
  const options = useQuery({ queryKey: ['video-studio', 'avatar', 'options'], queryFn: fetchAvatarOptions, retry: false, staleTime: 60_000 });
  const off = options.isError || options.data?.enabled === false;
  const speech = useMemo(() => new MockSpeechProvider(), []);
  const [timeline, setTimeline] = useState<TimelineV1 | null>(null);
  const voices = [
    { id: 'mock-a', label: t('webVideoAvatar.voice.mockA') },
    { id: 'mock-b-slower', label: t('webVideoAvatar.voice.mockB') },
  ];

  return (
    <Container size="xl" py="md">
      <Stack gap="md">
        <div>
          <Title order={2}>{t('webVideoAvatar.page.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webVideoAvatar.page.help')}
          </Text>
        </div>
        {options.isLoading ? (
          <Loader size="sm" />
        ) : off ? (
          <Alert color="yellow">{t('webVideoAvatar.page.moduleOff')}</Alert>
        ) : (
          <>
            <AvatarStudio
              speech={speech}
              uploadTake={mockUploadTake}
              voices={voices}
              defaultScript={t('webVideoAvatar.page.defaultScript')}
              onTimeline={setTimeline}
            />
            {timeline && <Alert color="green">{t('webVideoAvatar.page.timelineReady')}</Alert>}
          </>
        )}
      </Stack>
    </Container>
  );
}
