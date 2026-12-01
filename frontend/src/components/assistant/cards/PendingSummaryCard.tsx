'use client';

/**
 * One-tap row for a call summary that still needs a confirm (stage / follow-up): "Confirm call with
 * Sharma ji: Stage → Visit · Follow-up Fri". Shown on top of the lead / chat pane and on the Tasks page.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Group, Paper, Stack, Text } from '@mantine/core';
import { IconPhoneCheck } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { AssistantService, type AssistantBlock } from '@/services/assistant.service';
import { agentLinks } from '../links';
import { needsConfirmLine } from './CallSummaryCard';

export type PendingSummary = Extract<AssistantBlock, { type: 'summary' }>;

/** Only summaries with something to confirm and a note to apply against. */
export function pendingFrom(blocks: AssistantBlock[] | null | undefined, leadId?: string | null): PendingSummary[] {
  return (blocks ?? []).filter(
    (b): b is PendingSummary =>
      b.type === 'summary' && Boolean(b.needsConfirm) && Boolean(b.noteId || b.autoApplied?.noteId) && (!leadId || b.lead?.id === leadId),
  );
}

export function PendingSummaryCard({
  block,
  onApplied,
  showOpen,
}: {
  block: PendingSummary;
  onApplied?: (noteId: string) => void;
  /** Tasks page: a button to the lead. */
  showOpen?: boolean;
}) {
  const { t, locale } = useT();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const noteId = (block.noteId || block.autoApplied?.noteId) as string;
  const apply = async () => {
    setBusy(true);
    try {
      await AssistantService.applySummary(noteId, block.needsConfirm ?? {});
      notifications.show({ color: 'success', message: t('webCompanion.summary.applied') });
      onApplied?.(noteId);
    } catch (err) {
      notifications.show({ color: 'danger', message: readableApiErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Paper withBorder radius="md" p="xs" data-testid="agent-pending-summary">
      <Group justify="space-between" wrap="nowrap" gap={8}>
        <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
          <IconPhoneCheck size={16} style={{ flexShrink: 0 }} />
          <Stack gap={0} style={{ minWidth: 0 }}>
            <Text size="sm" fw={600} lineClamp={1}>
              {t('webAgent.summary.pendingTitle', { name: block.lead.displayName })}
            </Text>
            <Text size="xs" c="dimmed" lineClamp={2}>
              {needsConfirmLine(block.needsConfirm, t, locale)}
            </Text>
          </Stack>
        </Group>
        <Group gap={4} wrap="nowrap">
          {showOpen ? (
            <Button size="compact-xs" variant="subtle" onClick={() => router.push(agentLinks.lead(block.lead.id))}>
              {t('app.open')}
            </Button>
          ) : null}
          <Button size="compact-xs" loading={busy} onClick={() => void apply()}>
            {t('webAgent.summary.apply')}
          </Button>
        </Group>
      </Group>
    </Paper>
  );
}
