'use client';

/** The steps a turn took (`steps` block), shown collapsed: "What I checked (2.1 s)". */
import { useState } from 'react';
import { Collapse, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconCheck, IconLoader, IconX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { AssistantBlock } from '@/services/assistant.service';

type StepsBlock = Extract<AssistantBlock, { type: 'steps' }>;

export function StepsTrail({ block }: { block: StepsBlock }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  if (!block.steps?.length) return null;
  return (
    <Stack gap={2}>
      <UnstyledButton onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <Text size="xs" c="dimmed" td="underline">
          {t('webCompanion.steps.title', { n: block.steps.length, s: (Math.max(0, block.tookMs || 0) / 1000).toFixed(1) })}
        </Text>
      </UnstyledButton>
      <Collapse expanded={open}>
        <Stack gap={2} component="ul" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {block.steps.map((s) => (
            <Group key={s.id} component="li" gap={6} wrap="nowrap">
              {s.status === 'done' ? <IconCheck size={12} /> : s.status === 'failed' ? <IconX size={12} /> : <IconLoader size={12} />}
              <Text size="xs">{s.label}</Text>
              {s.detail ? (
                <Text size="xs" c="dimmed" truncate>
                  {s.detail}
                </Text>
              ) : null}
            </Group>
          ))}
        </Stack>
      </Collapse>
    </Stack>
  );
}
