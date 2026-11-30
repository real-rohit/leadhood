'use client';

/**
 * Story for the chat-first studio (dev only, /dev/studio-chat): the director agent in every state and prop, light and
 * dark, and the full workspace on a fixture project with the mock agent. Dev-only page: English.
 */
import { useEffect, useState } from 'react';
import { Box, Group, SegmentedControl, Stack, Text, Title } from '@mantine/core';
import type { StudioProjectDetail } from '@/services/video-studio.service';
import { DirectorFace } from './DirectorFace';
import { StudioAgentWorkspace } from './StudioAgentWorkspace';
import type { StudioAgentState } from './studio-agent.types';

const STATES: StudioAgentState[] = ['idle', 'thinking', 'rendering', 'done'];

const FIXTURE = {
  project: {
    id: 'story-project',
    title: 'Statuario marble in a bright living room',
    status: 'editing',
    mode: 'faceless',
    voice: null,
    aspect: '9:16',
    language: 'en',
    source: { brief: 'A 30 s reel about Statuario marble for a living room' },
    script: {
      title: 'Statuario marble',
      hook: 'Your floor decides how rich the room looks.',
      language: 'en',
      estSeconds: 32,
      cta: 'Visit our Kishangarh showroom this week.',
      hashtags: ['marble', 'interiors'],
      lines: [
        { id: 'l1', role: 'hook', text: 'Your floor decides how rich the room looks.', estSeconds: 4 },
        { id: 'l2', role: 'body', text: 'Statuario has soft grey veins on a bright white base.', estSeconds: 7 },
        { id: 'l3', role: 'body', text: 'It makes a small living room feel twice as large.', estSeconds: 7 },
        { id: 'l4', role: 'body', text: 'Polished slabs, cut to size, ready in a week.', estSeconds: 7 },
        { id: 'l5', role: 'cta', text: 'Visit our Kishangarh showroom this week.', estSeconds: 5 },
      ],
      brollSlots: [
        { id: 's1', lineId: 'l1', kind: 'ai_video', description: 'Slow push-in on a sunlit marble floor' },
        { id: 's2', lineId: 'l2', kind: 'product_photo', description: 'Close-up of the grey veins' },
        { id: 's3', lineId: 'l3', kind: 'ai_image', description: 'Wide shot of a bright living room' },
        { id: 's4', lineId: 'l4', kind: 'stock', description: 'Slabs being polished in the factory' },
      ],
    },
    settings: {},
    timeline: null,
    timelineMeta: {},
    bestTakePlan: null,
    step: null,
    progress: 0,
    error: null,
    costUsd: '0',
    videoId: null,
    materialId: null,
    socialPostId: null,
    createdBy: null,
    createdAt: '2026-11-18T10:00:00Z',
    updatedAt: '2026-11-18T10:00:00Z',
    agent: true,
  },
  takes: [],
  assets: [],
} as unknown as StudioProjectDetail;

function Faces() {
  return (
    <Group gap="xl" wrap="wrap">
      {STATES.map((s) => (
        <Stack key={s} gap={4} align="center">
          <DirectorFace state={s} size={112} progress={s === 'rendering' ? 0.62 : null} label={`Kiran ${s}`} />
          <Text size="sm">{s}</Text>
        </Stack>
      ))}
      <Stack gap={4} align="center">
        <Group gap="sm">
          <DirectorFace size={48} />
          <DirectorFace size={26} />
          <DirectorFace size={18} />
        </Group>
        <Text size="sm">sizes</Text>
      </Stack>
      {(['beret', 'clapper', 'headset', 'none'] as const).map((a, i) => (
        <Stack key={a} gap={4} align="center">
          <DirectorFace size={80} accessory={a} hue={[28, 345, 186, 228][i]} state={i === 1 ? 'rendering' : 'idle'} />
          <Text size="sm">{a}</Text>
        </Stack>
      ))}
    </Group>
  );
}

export function StudioChatStory() {
  const [scheme, setScheme] = useState<'light' | 'dark'>('light');
  // Dev story only: flip the whole page's colour scheme to check dark tokens.
  useEffect(() => {
    document.documentElement.setAttribute('data-mantine-color-scheme', scheme);
  }, [scheme]);
  return (
    <Stack p="md" gap="lg">
      <Title order={3}>Kiran (Video Studio director)</Title>
      <Group gap="xl" align="flex-start" wrap="wrap">
        <Box p="md" style={{ borderRadius: 12, background: 'var(--mantine-color-stone-0)' }} data-mantine-color-scheme="light">
          <Faces />
        </Box>
        <Box p="md" style={{ borderRadius: 12, background: 'var(--mantine-color-ink-9)' }} data-mantine-color-scheme="dark">
          <Faces />
        </Box>
      </Group>
      <Group>
        <Title order={4}>Workspace</Title>
        <SegmentedControl size="xs" value={scheme} onChange={(v) => setScheme(v as 'light' | 'dark')} data={['light', 'dark']} />
      </Group>
      <Box p="xs" style={{ border: '1px dashed var(--mantine-color-neutral-4)', borderRadius: 12 }}>
          <StudioAgentWorkspace
            detail={FIXTURE}
            manual={<Text size="sm" c="dimmed">(The manual steps of the real studio show here.)</Text>}
            onOpenManualScript={() => undefined}
            onProjectChanged={() => undefined}
          />
      </Box>
    </Stack>
  );
}
