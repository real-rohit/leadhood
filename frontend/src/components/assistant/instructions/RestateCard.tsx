'use client';

import { useState } from 'react';
import { ActionIcon, Badge, Box, Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { IconCheck, IconPencil, IconSend, IconSparkles } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { AssistantService, type DirectiveAdmin, type DirectivePendingAssign, type DirectiveRestatement } from '@/services/assistant.service';

export type RestateCardProps = {
  directiveId: string;
  restatement: DirectiveRestatement;
  confirmed: boolean;
  editable: boolean;
  pendingAssign?: DirectivePendingAssign | { name: string; count: number; runAt: string } | null;
  onFix?: () => void;
  onChanged?: (d: DirectiveAdmin) => void;
  compact?: boolean;
};

const fmtTime = (iso: string, locale: string) => new Date(iso).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });

/**
 * "I understood it as…" — the copilot's restatement with That's right / Fix it, answerable asks
 * (inline one-line reply) and the held lead move line (Move now / Cancel). Rule 10: plain fallback,
 * one entrance, no loops.
 */
export function RestateCard({ directiveId, restatement, confirmed, editable, pendingAssign, onFix, onChanged, compact }: RestateCardProps) {
  const { t, locale } = useT();
  const [busy, setBusy] = useState<string | null>(null);
  const [openAsk, setOpenAsk] = useState<number | null>(null);
  const [answer, setAnswer] = useState('');

  const run = async (key: string, fn: () => Promise<DirectiveAdmin>, message?: string) => {
    setBusy(key);
    try {
      const d = await fn();
      onChanged?.(d);
      if (message) notifications.show({ color: 'success', message, autoClose: 2000 });
    } catch (err) {
      notifications.show({ color: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const pa = pendingAssign
    ? 'count' in pendingAssign
      ? pendingAssign
      : { name: pendingAssign.name || '', count: pendingAssign.leadIds.length, runAt: pendingAssign.runAt }
    : null;

  return (
    <Box className="vq-card vq-card--restate vq-rise" p={compact ? 'sm' : 'md'} role="group" aria-label={t('webAgent.instructions.restate.title')}>
      <Group gap={6} mb={4} wrap="nowrap">
        <IconSparkles size={14} color="var(--color-text-muted)" />
        <Text size="xs" c="dimmed" fw={600}>
          {t('webAgent.instructions.restate.title')}
        </Text>
        {restatement.by === 'rule' ? (
          <Badge size="xs" variant="light" color="neutral">
            {t('webAgent.instructions.restate.byRule')}
          </Badge>
        ) : null}
        {confirmed ? (
          <Badge size="xs" variant="light" color="success" leftSection={<IconCheck size={10} />}>
            {t('webAgent.instructions.confirmed')}
          </Badge>
        ) : null}
      </Group>
      <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
        {restatement.text}
      </Text>
      {restatement.plan.length ? (
        <Stack gap={2} mt={6}>
          <Text size="xs" c="dimmed" fw={600}>
            {t('webAgent.instructions.restate.plan')}
          </Text>
          {restatement.plan.map((p, i) => (
            <Text key={i} size="xs">
              {i + 1}. {p}
            </Text>
          ))}
        </Stack>
      ) : null}
      {restatement.asks.length ? (
        <Stack gap={4} mt={8}>
          <Text size="xs" c="dimmed" fw={600}>
            {t('webAgent.instructions.restate.asks')}
          </Text>
          <Group gap={6} wrap="wrap">
            {restatement.asks.map((ask, i) => {
              const answered = restatement.answers[i];
              return (
                <Badge
                  key={i}
                  size="sm"
                  tt="none"
                  variant={answered ? 'light' : 'outline'}
                  color={answered ? 'success' : 'primary'}
                  component={editable && !answered ? 'button' : 'span'}
                  onClick={editable && !answered ? () => setOpenAsk(openAsk === i ? null : i) : undefined}
                  style={editable && !answered ? { cursor: 'pointer' } : undefined}
                  aria-expanded={openAsk === i}
                >
                  {ask}
                  {answered ? ` · ${t('webAgent.instructions.answered')}` : ''}
                </Badge>
              );
            })}
          </Group>
          {openAsk !== null && editable ? (
            <Group gap={6} wrap="nowrap">
              <TextInput
                size="xs"
                style={{ flex: 1 }}
                placeholder={t('webAgent.instructions.answerPlaceholder')}
                value={answer}
                maxLength={240}
                autoFocus
                onChange={(e) => setAnswer(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && answer.trim()) {
                    e.preventDefault();
                    void run('ask', () => AssistantService.answerDirectiveAsk(directiveId, openAsk, answer.trim())).then(() => {
                      setAnswer('');
                      setOpenAsk(null);
                    });
                  }
                }}
              />
              <ActionIcon
                size="sm"
                variant="filled"
                color="primary"
                aria-label={t('webAgent.instructions.restate.send')}
                loading={busy === 'ask'}
                disabled={!answer.trim()}
                onClick={() =>
                  void run('ask', () => AssistantService.answerDirectiveAsk(directiveId, openAsk, answer.trim())).then(() => {
                    setAnswer('');
                    setOpenAsk(null);
                  })
                }
              >
                <IconSend size={12} />
              </ActionIcon>
            </Group>
          ) : null}
        </Stack>
      ) : null}
      {pa ? (
        <Group gap={8} mt={8} wrap="wrap">
          <Text size="xs" c="dimmed">
            {t('webAgent.instructions.pendingAssign.line', { count: pa.count, name: pa.name, time: fmtTime(pa.runAt, locale) })}
          </Text>
          {editable ? (
            <>
              <Button
                size="compact-xs"
                variant="light"
                loading={busy === 'move'}
                onClick={() => void run('move', () => AssistantService.runDirectiveAssign(directiveId), t('webAgent.instructions.moved'))}
              >
                {t('webAgent.instructions.pendingAssign.moveNow')}
              </Button>
              <Button
                size="compact-xs"
                variant="subtle"
                color="neutral"
                loading={busy === 'cancel'}
                onClick={() => void run('cancel', () => AssistantService.cancelDirectiveAssign(directiveId), t('webAgent.instructions.moveCancelled'))}
              >
                {t('webAgent.instructions.pendingAssign.cancel')}
              </Button>
            </>
          ) : null}
        </Group>
      ) : null}
      {editable && !confirmed ? (
        <Group gap={8} mt={10}>
          <Button
            size="compact-sm"
            leftSection={<IconCheck size={14} />}
            loading={busy === 'confirm'}
            onClick={() => void run('confirm', () => AssistantService.confirmDirective(directiveId), t('webAgent.instructions.confirmed'))}
          >
            {t('webAgent.instructions.restate.yes')}
          </Button>
          <Button size="compact-sm" variant="default" leftSection={<IconPencil size={14} />} onClick={onFix}>
            {t('webAgent.instructions.restate.fix')}
          </Button>
        </Group>
      ) : null}
    </Box>
  );
}
