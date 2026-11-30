'use client';

import { useState } from 'react';
import { Badge, Box, Group, Image, SimpleGrid, Stack, Text, ThemeIcon, UnstyledButton } from '@mantine/core';
import { IconCheck, IconPhoto, IconStarFilled } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { StudioAgentChoice, StudioAgentChoices } from '@/services/video-studio-agent.service';

const isVideo = (url: string) => /\.(mp4|webm|mov|m4v)(\?|$)/i.test(url);

/** Signed storage links (old replies) are hidden: they expire and read as gibberish. */
export function hideSignedLinks(text: string): string {
  return text
    .replace(/https?:\/\/[^\s)\]]*(?:X-Amz-|cloudflarestorage|Signature=|Key-Pair-Id=)[^\s)\]]*/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/ {2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** One option: its picture (or clip / sound to try), name, one line, and the recommended mark. */
function ChoiceCard({ c, picked, disabled, onPick }: { c: StudioAgentChoice; picked: boolean; disabled: boolean; onPick: () => void }) {
  const { t } = useT();
  const [broken, setBroken] = useState(false);
  const media = c.imageUrl && !broken ? (
    <Image src={c.imageUrl} alt={c.label} h={120} fit="cover" radius="sm" onError={() => setBroken(true)} />
  ) : c.previewUrl && isVideo(c.previewUrl) ? (
    <video src={c.previewUrl} muted playsInline preload="metadata" controls style={{ width: '100%', height: 120, objectFit: 'cover', borderRadius: 6 }} />
  ) : c.imageUrl ? (
    <Box h={72} style={{ display: 'grid', placeItems: 'center', borderRadius: 6, background: 'var(--mantine-color-default-hover)' }}>
      <IconPhoto size={22} />
    </Box>
  ) : null;
  return (
    <UnstyledButton
      onClick={onPick}
      disabled={disabled}
      data-testid="studio-agent-choice"
      data-recommended={c.recommended || undefined}
      aria-pressed={picked}
      style={{
        display: 'block',
        borderRadius: 10,
        padding: 8,
        border: picked || c.recommended ? '2px solid var(--mantine-primary-color-filled)' : '1px solid var(--mantine-color-default-border)',
        background: picked ? 'var(--mantine-primary-color-light)' : 'var(--mantine-color-body)',
        opacity: disabled && !picked ? 0.6 : 1,
        cursor: disabled ? 'default' : 'pointer',
      }}
    >
      <Stack gap={6}>
        {media}
        {c.previewUrl && !isVideo(c.previewUrl) && (
          <audio src={c.previewUrl} controls preload="none" style={{ width: '100%', height: 32 }} onClick={(e) => e.stopPropagation()} />
        )}
        <Group justify="space-between" gap={4} wrap="nowrap">
          <Text size="sm" fw={600} lineClamp={2}>{c.label}</Text>
          {picked && <ThemeIcon size={18} radius="xl"><IconCheck size={12} /></ThemeIcon>}
        </Group>
        {c.detail && <Text size="xs" c="dimmed" lineClamp={2}>{c.detail}</Text>}
        {c.recommended && (
          <Badge size="xs" variant="light" color="primary" leftSection={<IconStarFilled size={9} />} w="fit-content">
            {t('webStudioAgent.choices.recommended')}
          </Badge>
        )}
      </Stack>
    </UnstyledButton>
  );
}

/**
 * The options the AI Employee asked the person to pick from, as cards. A tap sends the option's
 * reply as the person's message (same as typing it). Only the newest message's cards can be tapped.
 */
export function ChoiceCards({ choices, active, onChoose }: { choices: StudioAgentChoices; active: boolean; onChoose: (reply: string) => void }) {
  const { t } = useT();
  const [picked, setPicked] = useState<string | null>(null);
  const recommended = choices.options.find((o) => o.recommended);
  return (
    <Stack gap={6} data-testid="studio-agent-choices">
      <Text size="sm" fw={600}>{choices.question}</Text>
      {recommended && choices.why && (
        <Text size="xs" c="dimmed">{t('webStudioAgent.choices.why', { option: recommended.label, why: choices.why })}</Text>
      )}
      <SimpleGrid cols={{ base: 2, sm: Math.min(3, choices.options.length) }} spacing={8}>
        {choices.options.map((c) => (
          <ChoiceCard
            key={c.id}
            c={c}
            picked={picked === c.id}
            disabled={!active || !!picked}
            onPick={() => {
              setPicked(c.id);
              onChoose(c.reply);
            }}
          />
        ))}
      </SimpleGrid>
      {active && !picked && <Text size="xs" c="dimmed">{t('webStudioAgent.choices.hint')}</Text>}
    </Stack>
  );
}
