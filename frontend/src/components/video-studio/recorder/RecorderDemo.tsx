'use client';

import { useMemo, useState } from 'react';
import { Alert, Code, Container, Stack, Switch, Text, Title } from '@mantine/core';
import { useT } from '@/i18n/app';
import { StudioRecorder } from './StudioRecorder';
import { createMockUpload } from './mockUpload';
import type { ReadyTake, ScriptLine } from './types';

/** Mock script for the demo (English, like all default data). */
export const DEMO_SCRIPT: ScriptLine[] = [
  { id: 'hook', cue: 'Smile', text: 'Looking for marble that stays bright for twenty years?' },
  { id: 'intro', text: 'I am Ravi from Ganga Marble, and today I will show you three slabs our customers love.' },
  { id: 'p1', cue: 'Show the slab', text: 'This is our Statuario white: soft veins, polished to a mirror finish.' },
  { id: 'p2', text: 'Next, Italian beige. It hides dust and fits warm living rooms.' },
  { id: 'p3', text: 'And this green onyx glows when you light it from behind.' },
  { id: 'proof', text: 'Every slab is checked twice and shipped with a photo of the exact piece.' },
  { id: 'cta', cue: 'Point down', text: 'Send us a WhatsApp message today and get a free sample at your site.' },
];

/** The recorder with mock props, for trying it without the backend. */
export function RecorderDemo() {
  const { t } = useT();
  const [failChunks, setFailChunks] = useState(false);
  const mock = useMemo(
    () => createMockUpload({ failRate: failChunks ? 0.35 : 0 }),
    [failChunks],
  );
  const [ready, setReady] = useState<ReadyTake[] | null>(null);

  return (
    <Container size="xl" py="md" px="sm">
      <Stack gap="sm">
        <div>
          <Title order={3}>{t('webVideoRecorder.demo.title')}</Title>
          <Text size="sm" c="dimmed">
            {t('webVideoRecorder.demo.help')}
          </Text>
        </div>
        <Switch
          size="sm"
          label={t('webVideoRecorder.demo.failChunks')}
          checked={failChunks}
          onChange={(e) => setFailChunks(e.currentTarget.checked)}
          data-testid="demo-fail"
        />
        <StudioRecorder
          script={DEMO_SCRIPT}
          uploadTake={mock.uploadTake}
          onTakesReady={setReady}
          chunkSizeBytes={256 * 1024}
        />
        {ready ? (
          <Alert color="success" data-testid="demo-ready">
            <Text size="sm" fw={600}>
              {t('webVideoRecorder.demo.ready', { n: ready.length })}
            </Text>
            <Code block mt={6}>
              {JSON.stringify(
                ready.map(({ blob, ...rest }) => ({ ...rest, sizeBytes: blob.size })),
                null,
                2,
              )}
            </Code>
          </Alert>
        ) : null}
      </Stack>
    </Container>
  );
}
