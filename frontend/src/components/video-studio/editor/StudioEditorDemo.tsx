'use client';

/**
 * <StudioEditor> on the sample timeline with fake backend actions (short delays, no API calls).
 * Used by /dashboard/video-studio/editor-demo. The review loop (comments, Apply comments,
 * versions, approve, final check) runs on an in-memory API. Shows the live Timeline v1 JSON.
 */
import React, { useMemo, useState } from 'react';
import {
  Button,
  Code,
  Collapse,
  Group,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { useT } from '@/i18n/app';
import { StudioEditor } from './StudioEditor';
import { MOCK_TIMELINE, mockMediaResolver } from './mockTimeline';
import type { Timeline } from './timeline.types';
import type { StudioEditorActions } from './editor.types';
import { StudioReview } from '@/components/social/studio/review/StudioReview';
import { StudioQaCard } from '@/components/social/studio/review/QaCard';
import {
  MOCK_REVIEW_PROJECT,
  MOCK_REVIEW_USER,
  createMockReviewApi,
} from '@/components/social/studio/review/mockReviewApi';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PHOTOS = [
  'photo_marble',
  'photo_granite',
  'photo_onyx',
  'photo_quartz',
  'photo_travertine',
];

export function StudioEditorDemo() {
  const { t } = useT();
  const [timeline, setTimeline] = useState<Timeline>(MOCK_TIMELINE);
  const [showJson, setShowJson] = useState(false);
  const [reviewOn, setReviewOn] = useState(true);
  const mock = useMemo(() => createMockReviewApi(), []);

  const actions: StudioEditorActions = {
    pickMedia: async () => {
      await wait(300);
      return {
        mediaKey: PHOTOS[Math.floor(Math.random() * PHOTOS.length)],
        kind: 'product_photo',
      };
    },
    regenerateBroll: async (_slot, prompt) => {
      await wait(1200);
      return {
        kind: 'ai_video',
        mediaKey: `veo_${prompt.length}_${Date.now().toString(36)}`,
        motion: 'none',
      };
    },
    pickLogo: async () => {
      await wait(200);
      return 'logo_main';
    },
    previewRender: async () => wait(800),
    finalRender: async () => wait(1500),
    swapTool: () => undefined,
  };

  const editor = (extra: Partial<React.ComponentProps<typeof StudioEditor>> = {}) => (
    <StudioEditor
      timeline={timeline}
      onChange={setTimeline}
      mediaResolver={mockMediaResolver}
      actions={actions}
      musicOptions={[
        { trackKey: 'music_upbeat', label: 'Upbeat' },
        { trackKey: 'music_calm', label: 'Calm piano' },
        { trackKey: 'music_corporate', label: 'Corporate' },
      ]}
      {...extra}
    />
  );

  return (
    <Stack gap="md" p="md">
      <Group justify="space-between">
        <div>
          <Title order={3}>{t('webVideoEditor.demo.title')}</Title>
          <Text size="sm" c="dimmed">
            {t('webVideoEditor.demo.subtitle')}
          </Text>
        </div>
        <Group gap="xs">
          <Button
            size="xs"
            variant={reviewOn ? 'light' : 'default'}
            onClick={() => setReviewOn((v) => !v)}
            aria-pressed={reviewOn}
          >
            {t('webVideoEditor.demo.review')}
          </Button>
          <Button
            size="xs"
            variant="default"
            onClick={() => setTimeline(MOCK_TIMELINE)}
          >
            {t('webVideoEditor.demo.reset')}
          </Button>
          <Button
            size="xs"
            variant="subtle"
            onClick={() => setShowJson((v) => !v)}
          >
            {t(
              showJson
                ? 'webVideoEditor.demo.hideJson'
                : 'webVideoEditor.demo.showJson',
            )}
          </Button>
        </Group>
      </Group>
      {reviewOn ? (
        <StudioReview
          api={mock.api}
          subscribe={mock.subscribe}
          projectId={MOCK_REVIEW_PROJECT}
          skillIds={['demo-skill-product-in-home', 'starter:product-in-home']}
          currentUserId={MOCK_REVIEW_USER}
          timeline={timeline}
          onPost={() => undefined}
          renderEditor={(review, handleRef) => editor({ review, handleRef })}
        />
      ) : (
        editor()
      )}
      {reviewOn && (
        <StudioQaCard
          api={mock.api}
          subscribe={mock.subscribe}
          projectId={MOCK_REVIEW_PROJECT}
          timeline={timeline}
        />
      )}
      <Collapse expanded={showJson}>
        <Code block style={{ maxHeight: 400, overflow: 'auto' }}>
          {JSON.stringify(timeline, null, 2)}
        </Code>
      </Collapse>
    </Stack>
  );
}
