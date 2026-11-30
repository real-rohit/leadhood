'use client';

import { useEffect, useRef, useState } from 'react';
import { Badge, Button, Card, Divider, Group, Loader, Paper, ScrollArea, Stack, Text, Textarea, UnstyledButton } from '@mantine/core';
import { IconArrowBackUp, IconArrowRight, IconCheck, IconMessageChatbot, IconSend } from '@tabler/icons-react';
import { APP_MESSAGES, useT, type AppKey, type AppT } from '@/i18n/app';
import { toAgentAction, type OnboardingAgentAction, type OnboardingAgentView } from '@/services/onboarding-agent.service';

/** Step title in the reader's language; the backend's English title is the fallback. */
export function agentStepTitle(t: AppT, step: { id: string; titleKey?: string; title: string }) {
  const key = step.titleKey || `webOnboarding.steps.${step.id}.title`;
  const text = t(key as AppKey);
  return text === key ? step.title : text;
}

function fieldLabel(view: OnboardingAgentView, stepId: string, field: string) {
  const step = view.steps.find((s) => s.id === stepId);
  return step?.fields.find((f) => f.key === field)?.label || field;
}

/**
 * Chat beside the onboarding cards (agentLedOnboarding). The page owns the session query and the
 * turn mutation, so a card click, the step rail, option chips and typed text all go through one
 * `onTurn`, and the forms refresh after each turn.
 */
export function OnboardingAgentPanel({
  view,
  busy,
  onTurn,
}: {
  view: OnboardingAgentView;
  busy: boolean;
  onTurn: (body: { text?: string; action?: OnboardingAgentAction }) => void;
}) {
  const { t, locale } = useT();
  const [text, setText] = useState('');
  const viewport = useRef<HTMLDivElement>(null);

  useEffect(() => {
    viewport.current?.scrollTo({ top: viewport.current.scrollHeight });
  }, [view.transcript.length, busy]);

  const send = () => {
    const clean = text.trim();
    if (!clean || busy) return;
    onTurn({ text: clean });
    setText('');
  };

  const pending = view.pendingConfirm;
  const recent = view.changes.slice(0, 5);
  // A fixed line reads in the viewer's language; anything else (model replies) as written.
  const lineText = (key: string | undefined, params: Record<string, string> | undefined, fallback: string) =>
    key && key in APP_MESSAGES ? t(key as AppKey, params) : fallback;
  const lastAgent = view.transcript.length - 1;
  const options = (view.reply?.options ?? [])
    .map((o) => ({ label: lineText(o.labelKey, o.params, o.label), action: toAgentAction(o.action) }))
    .filter((o): o is { label: string; action: OnboardingAgentAction } => !!o.action);
  const time = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <Card withBorder radius="md" padding="md" aria-label={t('webOnboarding.agent.title')}>
      <Stack gap="sm">
        <Group gap="xs" wrap="nowrap">
          <IconMessageChatbot size={20} />
          <div>
            <Text fw={700}>{t('webOnboarding.agent.title')}</Text>
            <Text size="xs" c="dimmed">
              {t('webOnboarding.agent.subtitle')}
            </Text>
          </div>
        </Group>

        <Stack gap={4}>
          <Text size="xs" fw={600} c="dimmed">
            {t('webOnboarding.agent.steps')}
          </Text>
          <Group gap={6}>
            {view.steps.map((s) => {
              const current = s.id === view.currentStep;
              return (
                <Badge
                  key={s.id}
                  component="button"
                  type="button"
                  variant={current ? 'filled' : s.done ? 'light' : 'outline'}
                  color={s.done ? 'success' : current ? 'primary' : 'neutral'}
                  leftSection={s.done ? <IconCheck size={10} /> : undefined}
                  style={{ cursor: 'pointer', textTransform: 'none' }}
                  aria-current={current ? 'step' : undefined}
                  disabled={busy}
                  onClick={() => onTurn({ action: { type: 'goto_step', step: s.id } })}
                >
                  {agentStepTitle(t, s)}
                </Badge>
              );
            })}
          </Group>
        </Stack>

        <Divider />

        <ScrollArea.Autosize mah={360} viewportRef={viewport} type="auto">
          <Stack gap={8} pr={6}>
            {view.transcript.length === 0 && (
              <Text size="sm" c="dimmed">
                {t('webOnboarding.agent.empty')}
              </Text>
            )}
            {view.transcript.map((m, i) => (
              <Paper
                key={`${m.at}-${i}`}
                p={8}
                radius="md"
                bg={m.role === 'user' ? 'var(--mantine-color-primary-light)' : 'var(--mantine-color-default-hover)'}
                ml={m.role === 'user' ? 40 : 0}
                mr={m.role === 'user' ? 0 : 40}
              >
                <Group justify="space-between" gap={4}>
                  <Text size="xs" fw={600} c="dimmed">
                    {m.role === 'user' ? t('webOnboarding.agent.you') : t('webOnboarding.agent.agent')}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {time(m.at)}
                  </Text>
                </Group>
                <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                  {i === lastAgent && m.role === 'agent' && view.reply?.text === m.text
                    ? lineText(view.reply.key, view.reply.params, m.text)
                    : m.text}
                </Text>
              </Paper>
            ))}
            {busy && (
              <Group gap={6}>
                <Loader size="xs" />
                <Text size="xs" c="dimmed">
                  {t('webOnboarding.agent.thinking')}
                </Text>
              </Group>
            )}
          </Stack>
        </ScrollArea.Autosize>

        {options.length > 0 && !pending && (
          <Group gap={6} aria-label={t('webOnboarding.agent.options')}>
            {options.map((o, i) => (
              <Button key={`${o.label}-${i}`} size="compact-sm" variant="light" radius="xl" disabled={busy} onClick={() => onTurn({ action: o.action })}>
                {o.label}
              </Button>
            ))}
          </Group>
        )}

        {pending && (
          <Card withBorder radius="md" padding="sm" bg="var(--mantine-color-warning-light)">
            <Stack gap={6}>
              <Text size="sm" fw={700}>
                {t('webOnboarding.agent.confirmTitle')}
              </Text>
              <Text size="xs" c="dimmed">
                {agentStepTitle(t, view.steps.find((s) => s.id === pending.step) ?? { id: pending.step, title: pending.step })} ·{' '}
                {fieldLabel(view, pending.step, pending.field)}
              </Text>
              <Group gap="xs" wrap="nowrap" align="flex-start">
                <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                  <Text size="xs" c="dimmed">
                    {t('webOnboarding.agent.before')}
                  </Text>
                  <Text size="sm" td="line-through" style={{ wordBreak: 'break-word' }}>
                    {pending.before ?? t('webOnboarding.agent.emptyValue')}
                  </Text>
                </Stack>
                <IconArrowRight size={16} style={{ marginTop: 18, flexShrink: 0 }} />
                <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                  <Text size="xs" c="dimmed">
                    {t('webOnboarding.agent.after')}
                  </Text>
                  <Text size="sm" fw={600} style={{ wordBreak: 'break-word' }}>
                    {pending.after}
                  </Text>
                </Stack>
              </Group>
              <Group gap="xs">
                <Button size="xs" loading={busy} onClick={() => onTurn({ action: { type: 'confirm', step: pending.step, changeId: pending.changeId } })}>
                  {t('webOnboarding.agent.confirmYes')}
                </Button>
                <Button size="xs" variant="default" disabled={busy} onClick={() => onTurn({ action: { type: 'cancel', step: pending.step, changeId: pending.changeId } })}>
                  {t('webOnboarding.agent.cancel')}
                </Button>
              </Group>
            </Stack>
          </Card>
        )}

        <Group gap={6} align="flex-end" wrap="nowrap">
          <Textarea
            style={{ flex: 1 }}
            autosize
            minRows={1}
            maxRows={4}
            maxLength={2000}
            value={text}
            placeholder={t('webOnboarding.agent.placeholder')}
            aria-label={t('webOnboarding.agent.placeholder')}
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
          />
          <Button onClick={send} disabled={!text.trim() || busy} leftSection={<IconSend size={14} />} aria-label={t('webOnboarding.agent.send')}>
            {t('webOnboarding.agent.send')}
          </Button>
        </Group>

        {recent.length > 0 && (
          <Stack gap={4}>
            <Text size="xs" fw={600} c="dimmed">
              {t('webOnboarding.agent.changes')}
            </Text>
            {recent.map((c) => (
              <Group key={c.id} gap="xs" justify="space-between" wrap="nowrap">
                <UnstyledButton
                  style={{ minWidth: 0, flex: 1 }}
                  disabled={busy}
                  onClick={() => onTurn({ action: { type: 'goto_step', step: c.step } })}
                >
                  <Text size="xs" truncate>
                    <b>{fieldLabel(view, c.step, c.field)}</b>: {c.before ?? t('webOnboarding.agent.emptyValue')} → {c.after ?? t('webOnboarding.agent.emptyValue')}
                  </Text>
                </UnstyledButton>
                {c.undone ? (
                  <Badge size="xs" variant="light" color="neutral">
                    {t('webOnboarding.agent.undone')}
                  </Badge>
                ) : (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    leftSection={<IconArrowBackUp size={12} />}
                    disabled={busy}
                    onClick={() => onTurn({ action: { type: 'undo', changeId: c.id, step: c.step } })}
                  >
                    {t('webOnboarding.agent.undo')}
                  </Button>
                )}
              </Group>
            ))}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
