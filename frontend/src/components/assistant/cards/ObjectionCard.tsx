'use client';

/** How to answer a pushback (`objection` block): playbook steps, lines to say, battlecard points. */
import { Button, Group, List, Stack, Text } from '@mantine/core';
import { IconShieldQuestion } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { AssistantBlock } from '@/services/assistant.service';
import { CardShell, type CompanionCtx } from './cardKit';

type ObjectionBlock = Extract<AssistantBlock, { type: 'objection' }>;

export function ObjectionCard({ block, ctx }: { block: ObjectionBlock; ctx: CompanionCtx }) {
  const { t } = useT();
  return (
    <CardShell title={t('webCompanion.objection.title')} icon={<IconShieldQuestion size={16} />} testId="agent-objection-card">
      {block.said ? (
        <Text size="sm" c="dimmed" lineClamp={3}>
          “{block.said}”
        </Text>
      ) : null}
      {block.say?.length ? (
        <Stack gap={4}>
          {block.say.map((line, i) => (
            <Group key={i} justify="space-between" wrap="nowrap" gap={6} align="flex-start">
              <Text size="sm" style={{ minWidth: 0, whiteSpace: 'pre-wrap' }}>
                {line}
              </Text>
              {ctx.insert ? (
                <Button size="compact-xs" variant="light" onClick={() => ctx.insert?.(line)}>
                  {t('webAgent.draft.edit')}
                </Button>
              ) : null}
            </Group>
          ))}
        </Stack>
      ) : (
        <Text size="sm" c="dimmed">
          {t('webCompanion.objection.none')}
        </Text>
      )}
      {block.playbook?.steps?.length ? (
        <Stack gap={2}>
          <Text size="xs" fw={700} c="dimmed">
            {block.playbook.name}
          </Text>
          <List size="sm" spacing={2}>
            {block.playbook.steps.map((s, i) => (
              <List.Item key={i}>{s}</List.Item>
            ))}
          </List>
        </Stack>
      ) : null}
      {block.battlecard?.points?.length ? (
        <Stack gap={2}>
          <Text size="xs" fw={700} c="dimmed">
            {block.battlecard.name}
          </Text>
          <List size="sm" spacing={2}>
            {block.battlecard.points.map((s, i) => (
              <List.Item key={i}>{s}</List.Item>
            ))}
          </List>
        </Stack>
      ) : null}
    </CardShell>
  );
}
