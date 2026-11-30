'use client';

/**
 * After a call (`summary` block): the note and commitments were already saved ("Saved"); ONE Confirm
 * only for a proposed stage change or follow-up date. Money row always shown ("Not mentioned" when
 * absent). Without an outcome (lost pending dial) the outcome chips let the member log it now.
 */
import { useState } from 'react';
import { Badge, Button, Group, SimpleGrid, Stack, Text } from '@mantine/core';
import { IconCheck, IconNotes } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { AssistantService, type AssistantBlock, type CallOutcome } from '@/services/assistant.service';
import { SourceChips } from '../SourceChip';
import { OUTCOME_LIST, OUTCOME_META } from '../call/outcomes';
import { CardShell, dayLabel, type CompanionCtx } from './cardKit';

type SummaryBlock = Extract<AssistantBlock, { type: 'summary' }>;

/** "Stage → Visit · Follow-up 7 Nov: Send the catalogue" */
export function needsConfirmLine(
  nc: SummaryBlock['needsConfirm'],
  t: ReturnType<typeof useT>['t'],
  locale: string,
): string {
  if (!nc) return '';
  const parts: string[] = [];
  if (nc.stageName) parts.push(t('webCompanion.summary.stage', { stage: nc.stageName }));
  if (nc.followUp) parts.push(t('webCompanion.summary.followUp', { date: dayLabel(nc.followUp.dueAt, locale), subject: nc.followUp.subject }));
  return parts.join(' · ');
}

export function CallSummaryCard({ block: initial, ctx }: { block: SummaryBlock; ctx: CompanionCtx }) {
  const { t, locale } = useT();
  const [block, setBlock] = useState(initial);
  const [applied, setApplied] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const nm = t('webAgent.summary.notMentioned');

  const apply = async () => {
    const noteId = block.noteId || block.autoApplied?.noteId;
    if (!noteId || !block.needsConfirm) return;
    setBusy('apply');
    try {
      await AssistantService.applySummary(noteId, block.needsConfirm);
      setApplied(true);
      ctx.refresh?.();
    } catch (err) {
      notifications.show({ color: 'danger', message: readableApiErrorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const logOutcome = async (outcome: CallOutcome) => {
    setBusy(outcome);
    try {
      const res = await AssistantService.event({ type: 'call_ended', leadId: block.lead.id, outcome, surface: ctx.surface });
      setBlock({ ...block, outcome });
      ctx.onMessages?.(res.messages ?? []);
    } catch (err) {
      notifications.show({ color: 'danger', message: readableApiErrorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const meta = block.outcome ? OUTCOME_META[block.outcome] : null;
  return (
    <CardShell
      title={t('webCompanion.summary.title', { name: block.lead.displayName })}
      icon={<IconNotes size={16} />}
      right={
        meta ? (
          <Badge size="sm" variant="light" color={meta.color} style={{ textTransform: 'none' }}>
            {t(meta.label)}
          </Badge>
        ) : null
      }
      testId="agent-summary-card"
    >
      {block.summary ? <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{block.summary}</Text> : null}
      <Stack gap={0}>
        <Text size="xs" c="dimmed">
          {t('webCompanion.summary.price', { v: block.priceQuoted || nm })}
        </Text>
        <Text size="xs" c="dimmed">
          {t('webCompanion.summary.discount', { v: block.discountAsked || nm })}
        </Text>
        <Text size="xs" c="dimmed">
          {t('webCompanion.summary.commitments', { v: block.commitments?.length ? block.commitments.join('; ') : nm })}
        </Text>
        <Text size="xs" c="dimmed">
          {t('webCompanion.summary.nextStep', { v: block.nextStep || nm })}
        </Text>
      </Stack>
      {block.autoApplied?.noteId || block.autoApplied?.commitments ? (
        <Group gap={4}>
          <IconCheck size={14} color="var(--color-status-success-fg)" />
          <Text size="xs">{t('webAgent.summary.autoSaved')}</Text>
        </Group>
      ) : null}
      {block.needsConfirm && !applied ? (
        <Group gap={6} wrap="nowrap" justify="space-between">
          <Text size="sm" style={{ minWidth: 0 }}>
            {needsConfirmLine(block.needsConfirm, t, locale)}
          </Text>
          <Button size="xs" loading={busy === 'apply'} onClick={() => void apply()}>
            {t('webAgent.summary.apply')}
          </Button>
        </Group>
      ) : applied ? (
        <Text size="xs" c="dimmed">
          {t('webCompanion.summary.applied')}
        </Text>
      ) : null}
      {!block.outcome ? (
        <Stack gap={4}>
          <Text size="xs" fw={600}>
            {t('webAgent.call.howDidItGo')}
          </Text>
          <SimpleGrid cols={2} spacing={4}>
            {OUTCOME_LIST.map((o) => (
              <Button key={o.id} size="compact-xs" variant="light" color={o.color} loading={busy === o.id} disabled={busy !== null} onClick={() => void logOutcome(o.id)}>
                {t(o.label)}
              </Button>
            ))}
          </SimpleGrid>
        </Stack>
      ) : null}
      {block.coachLine ? (
        <Text size="xs" c="dimmed" fs="italic">
          {t('webCompanion.summary.coachLine', { text: block.coachLine })}
        </Text>
      ) : null}
      <SourceChips sources={block.sources} leadId={block.lead.id} onOpenMessage={ctx.openMessage} />
    </CardShell>
  );
}
