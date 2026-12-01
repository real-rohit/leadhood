'use client';

/** "What to say" lines (`coach` block): each line can go into the composer or be sent as is. */
import { useState } from 'react';
import { Button, Group, Stack, Text } from '@mantine/core';
import { IconBulb, IconSend } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import type { AssistantBlock } from '@/services/assistant.service';
import { SourceChips } from '../SourceChip';
import { CardShell, sendAsMember, type CompanionCtx } from './cardKit';

type CoachBlock = Extract<AssistantBlock, { type: 'coach' }>;

export function CoachCard({ block, ctx }: { block: CoachBlock; ctx: CompanionCtx }) {
  const { t } = useT();
  const [sending, setSending] = useState<number | null>(null);
  const [failed, setFailed] = useState<number | null>(null);
  if (!block.say?.length) return null;
  const send = async (i: number, text: string) => {
    setSending(i);
    setFailed(null);
    try {
      ctx.onMessages?.(await sendAsMember(block.lead, text, ctx.providerInstanceId, ctx.surface));
      notifications.show({ color: 'success', message: t('webAgent.replyDraft.sent', { name: block.lead.displayName }) });
    } catch {
      setFailed(i);
    } finally {
      setSending(null);
    }
  };
  return (
    <CardShell title={t('webAgent.coach.title')} icon={<IconBulb size={16} />} testId="agent-coach-card">
      {block.say.map((line, i) => (
        <Stack key={i} gap={4} p={6} style={{ borderRadius: 8, background: 'var(--color-bg-subtle)' }}>
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
            {line.text}
          </Text>
          {line.why ? (
            <Text size="xs" c="dimmed">
              {line.why}
            </Text>
          ) : null}
          {failed === i ? (
            <Text size="xs" c="danger" role="alert">
              {t('webAgent.draft.notSent')}
            </Text>
          ) : null}
          <Group gap={6}>
            {ctx.insert ? (
              <Button size="compact-xs" variant="light" onClick={() => ctx.insert?.(line.text)}>
                {t('webAgent.draft.edit')}
              </Button>
            ) : null}
            {block.lead.conversationId ? (
              <Button size="compact-xs" color="success" leftSection={<IconSend size={12} />} loading={sending === i} onClick={() => void send(i, line.text)}>
                {t('webAgent.coach.send')}
              </Button>
            ) : null}
          </Group>
        </Stack>
      ))}
      {block.avoid?.length ? (
        <Text size="xs" c="dimmed">
          {t('webAgent.coach.avoid')}: {block.avoid.join(' · ')}
        </Text>
      ) : null}
      <SourceChips sources={block.sources} leadId={block.lead.id} onOpenMessage={ctx.openMessage} />
    </CardShell>
  );
}
