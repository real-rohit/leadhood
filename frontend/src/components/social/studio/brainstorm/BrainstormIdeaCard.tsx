'use client';

import { Badge, Button, Card, Group, List, Stack, Text } from '@mantine/core';
import { IconMovie, IconPencil } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { StudioBrainstormIdea } from '@/services/video-studio-brainstorm.service';

/** One idea from the brainstorm: what the video is, and "Make this video". */
export function BrainstormIdeaCard({
  idea,
  making,
  disabled,
  onMake,
  onRefine,
}: {
  idea: StudioBrainstormIdea;
  /** This card's video is being created. */
  making: boolean;
  disabled: boolean;
  onMake: () => void;
  onRefine: () => void;
}) {
  const { t } = useT();
  return (
    <Card withBorder radius="md" p="md">
      <Stack gap={8}>
        <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
          <Text fw={600}>{idea.title}</Text>
          <Group gap={4} wrap="nowrap">
            <Badge variant="light" size="sm">{t(`webStudio.mode.${idea.mode}`)}</Badge>
            <Badge variant="outline" size="sm">{t('webStudio.unit.seconds', { n: idea.targetSeconds })}</Badge>
          </Group>
        </Group>
        {idea.hook && (
          <Text size="sm" fs="italic">
            {t('webStudioBrainstorm.idea.hook', { text: idea.hook })}
          </Text>
        )}
        {idea.angle && <Text size="sm" c="dimmed">{idea.angle}</Text>}
        {idea.outline.length > 0 && (
          <List size="sm" spacing={2} type="ordered">
            {idea.outline.map((beat, i) => (
              <List.Item key={`${idea.id}-${i}`}>{beat}</List.Item>
            ))}
          </List>
        )}
        {idea.productIds.length > 0 && (
          <Text size="xs" c="dimmed">{t('webStudioBrainstorm.idea.products', { n: idea.productIds.length })}</Text>
        )}
        <Group justify="flex-end" gap="xs" mt={4}>
          <Button variant="subtle" size="xs" leftSection={<IconPencil size={14} />} disabled={disabled} onClick={onRefine}>
            {t('webStudioBrainstorm.idea.refine')}
          </Button>
          <Button size="xs" leftSection={<IconMovie size={14} />} loading={making} disabled={disabled && !making} onClick={onMake}>
            {t('webStudioBrainstorm.idea.make')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
