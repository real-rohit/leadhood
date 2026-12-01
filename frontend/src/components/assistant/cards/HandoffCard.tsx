'use client';

/**
 * Why the bot handed this chat to the member (`handoff` block). `briefState: 'rule'` = no AI brief yet:
 * reason + the last customer message + Reply.
 */
import { Button, Group, Stack, Text } from '@mantine/core';
import { IconHandStop, IconMessageReply } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { AssistantBlock } from '@/services/assistant.service';
import { SourceChips } from '../SourceChip';
import { CardShell, type CompanionCtx } from './cardKit';

type HandoffBlock = Extract<AssistantBlock, { type: 'handoff' }>;

export function HandoffCard({ block, ctx }: { block: HandoffBlock; ctx: CompanionCtx }) {
  const { t } = useT();
  const ruleOnly = block.briefState === 'rule';
  return (
    <CardShell title={t('webAgent.handoff.title')} icon={<IconHandStop size={16} />} tone="alert" testId="agent-handoff-card">
      {block.reason ? <Text size="sm">{block.reason}</Text> : null}
      {block.customerSaid ? (
        <Stack gap={0}>
          <Text size="xs" c="dimmed" fw={700} tt="uppercase">
            {t('webAgent.handoff.customerSaid')}
          </Text>
          <Text size="sm" lineClamp={4} style={{ whiteSpace: 'pre-wrap' }}>
            “{block.customerSaid}”
          </Text>
        </Stack>
      ) : null}
      {!ruleOnly && block.agentShould ? (
        <Stack gap={0}>
          <Text size="xs" c="dimmed" fw={700} tt="uppercase">
            {t('webAgent.handoff.youShould')}
          </Text>
          <Text size="sm" fw={600}>
            {block.agentShould}
          </Text>
        </Stack>
      ) : null}
      {ruleOnly ? (
        <Text size="xs" c="dimmed">
          {t('webCompanion.handoff.ruleOnly')}
        </Text>
      ) : null}
      <Group gap={6}>
        {!ruleOnly && block.suggestedReply && ctx.insert ? (
          <Button size="xs" variant="light" onClick={() => ctx.insert?.(block.suggestedReply || '')}>
            {t('webCompanion.useReply')}
          </Button>
        ) : null}
        <Button size="xs" leftSection={<IconMessageReply size={14} />} onClick={() => ctx.runIntent?.('reply')} disabled={!ctx.runIntent}>
          {t('webAgent.handoff.reply')}
        </Button>
      </Group>
      <SourceChips sources={block.sources} leadId={block.lead.id} onOpenMessage={ctx.openMessage} />
    </CardShell>
  );
}
