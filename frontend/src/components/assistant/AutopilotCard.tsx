'use client';

import { useRef, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Checkbox,
  Collapse,
  Group,
  Loader,
  Paper,
  Progress,
  Stack,
  Text,
  Textarea,
  ThemeIcon,
  Tooltip,
} from '@mantine/core';
import {
  IconAlarm,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconMessageCircle,
  IconPhoneCall,
  IconRepeat,
  IconRocket,
  IconX,
} from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import {
  AssistantService,
  type AutopilotItem,
  type AutopilotKind,
  type LeadCard,
} from '@/services/assistant.service';
import type { AgentActions } from './AssistantBlocks';
import { CallModal } from './CallModal';
import { celebrate } from './celebrate';
import { tapSound } from './sounds';

const KIND: Record<AutopilotKind, { icon: typeof IconRocket; color: string; label: AppKey }> = {
  reply: { icon: IconMessageCircle, color: 'success', label: 'webAgent.autopilot.kind.reply' },
  followup_message: { icon: IconRepeat, color: 'info', label: 'webAgent.autopilot.kind.followup_message' },
  call: { icon: IconPhoneCall, color: 'accent', label: 'webAgent.autopilot.kind.call' },
  reminder: { icon: IconAlarm, color: 'warning', label: 'webAgent.autopilot.kind.reminder' },
  template: { icon: IconMessageCircle, color: 'info', label: 'webAgent.autopilot.kind.template' },
  send_products: { icon: IconMessageCircle, color: 'success', label: 'webAgent.autopilot.kind.send_products' },
  quote: { icon: IconRepeat, color: 'accent', label: 'webAgent.autopilot.kind.quote' },
  reengage: { icon: IconRepeat, color: 'info', label: 'webAgent.autopilot.kind.reengage' },
};

type RowState = 'idle' | 'running' | 'done' | 'failed';

/**
 * Autopilot (CONTRACT §11): the agent already prepared the work — replies, follow-up messages,
 * calls, reminders. The member unticks or edits, then "Approve all" runs the ticked items one by
 * one (calls open the call popup in turn). Nothing is sent before Approve.
 */
export function AutopilotCard({
  planId,
  summary,
  items,
  actions,
}: {
  planId: string;
  summary: string;
  items: AutopilotItem[];
  actions?: AgentActions;
}) {
  const { t } = useT();
  const [selected, setSelected] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(items.map((i) => [i.id, i.selected && i.status !== 'done'])),
  );
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries(items.map((i) => [i.id, i.preview ?? ''])),
  );
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [state, setState] = useState<Record<string, RowState>>(() =>
    Object.fromEntries(items.map((i) => [i.id, i.status === 'done' ? 'done' : 'idle'])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState<{ ok: number; total: number } | null>(null);
  const [call, setCall] = useState<LeadCard | null>(null);
  const callDone = useRef<(() => void) | null>(null);

  const pending = items.filter((i) => selected[i.id] && state[i.id] !== 'done');
  const total = finished?.total ?? pending.length;
  const doneNow = items.filter((i) => state[i.id] === 'done' || state[i.id] === 'failed').length;

  /** Resolves when the call popup closes (saved or dismissed). */
  const waitForCall = (lead: LeadCard) =>
    new Promise<void>((resolve) => {
      callDone.current = resolve;
      setCall(lead);
    });

  const closeCall = () => {
    setCall(null);
    callDone.current?.();
    callDone.current = null;
  };

  const onCallOutcome = async (lead: LeadCard, outcome: string, note: string) => {
    try {
      const res = await AssistantService.event({
        type: 'call_ended',
        leadId: lead.id,
        ...(lead.conversationId ? { conversationId: lead.conversationId } : {}),
        detail: note ? `${outcome}: ${note}` : outcome,
      });
      actions?.appendMessages(res.messages ?? []);
      return true;
    } catch {
      return false;
    }
  };

  const runOne = async (item: AutopilotItem): Promise<boolean> => {
    setState((s) => ({ ...s, [item.id]: 'running' }));
    try {
      const text = texts[item.id]?.trim();
      const res = await AssistantService.autopilotRunItem({
        planId,
        itemId: item.id,
        ...(text && text !== (item.preview ?? '').trim() ? { text } : {}),
      });
      // Already done earlier (e.g. after a reload) counts as done.
      const ok = res.ok || res.error === 'Already done';
      if (ok && item.kind === 'call' && res.result?.lead) await waitForCall(res.result.lead);
      setState((s) => ({ ...s, [item.id]: ok ? 'done' : 'failed' }));
      if (!ok) setErrors((e) => ({ ...e, [item.id]: res.error || t('webAgent.autopilot.failed') }));
      return ok;
    } catch (err) {
      setState((s) => ({ ...s, [item.id]: 'failed' }));
      setErrors((e) => ({ ...e, [item.id]: readableApiErrorMessage(err) }));
      return false;
    }
  };

  const approveAll = async () => {
    const queue = pending;
    if (!queue.length || running) return;
    tapSound('commit');
    setRunning(true);
    setFinished(null);
    let ok = 0;
    for (const item of queue) {
      if (await runOne(item)) ok++;
    }
    setRunning(false);
    setFinished({ ok, total: queue.length });
    if (ok > 0) celebrate();
  };

  const progress = running && total ? Math.round((doneNow / Math.max(1, items.length)) * 100) : finished ? 100 : 0;
  const failedCount = items.filter((i) => state[i.id] === 'failed').length;

  return (
    <Paper withBorder radius="lg" p="md" className="vq-rise" style={{ maxWidth: 640 }}>
      <Group gap="sm" wrap="nowrap" align="flex-start" mb="xs">
        <ThemeIcon variant="light" color="accent" radius="xl" size="lg">
          <IconRocket size={18} />
        </ThemeIcon>
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Text fw={700}>{t('webAgent.autopilot.title')}</Text>
          <Text size="sm" c="dimmed">
            {summary}
          </Text>
        </Box>
      </Group>

      {items.length ? (
        <>
          <Stack gap={6}>
            {items.map((item) => {
              const kind = KIND[item.kind] ?? KIND.reply;
              const Icon = kind.icon;
              const st = state[item.id];
              const hasText = item.kind === 'reply' || item.kind === 'followup_message';
              return (
                <Paper
                  key={item.id}
                  radius="md"
                  p="xs"
                  withBorder
                  style={{
                    opacity: !selected[item.id] && st === 'idle' ? 0.6 : 1,
                    transition:
                      'opacity var(--motion-effects-fast) var(--motion-curve-standard), background-color var(--motion-effects) var(--motion-curve-standard)',
                    background:
                      st === 'done'
                        ? 'var(--color-status-success-bg)'
                        : st === 'failed'
                          ? 'var(--color-status-danger-bg)'
                          : undefined,
                  }}
                >
                  <Group gap="xs" wrap="nowrap" align="flex-start">
                    <Box pt={4} w={22} style={{ display: 'flex', justifyContent: 'center' }}>
                      {st === 'running' ? (
                        <Loader size={16} />
                      ) : st === 'done' ? (
                        <IconCheck size={18} color="var(--color-status-success-fg)" aria-label={t('webAgent.autopilot.done')} />
                      ) : st === 'failed' ? (
                        <Tooltip label={errors[item.id] || t('webAgent.autopilot.failed')}>
                          <IconX size={18} color="var(--color-status-danger-fg)" aria-label={t('webAgent.autopilot.failed')} />
                        </Tooltip>
                      ) : (
                        <Checkbox
                          size="sm"
                          checked={!!selected[item.id]}
                          disabled={running}
                          onChange={(e) => {
                            const checked = e.currentTarget.checked;
                            setSelected((s) => ({ ...s, [item.id]: checked }));
                          }}
                          aria-label={t('webAgent.autopilot.select', { name: item.leadName })}
                        />
                      )}
                    </Box>
                    <ThemeIcon variant="light" color={kind.color} radius="xl" size="md">
                      <Icon size={15} />
                    </ThemeIcon>
                    <Box style={{ flex: 1, minWidth: 0 }}>
                      <Group gap={6} wrap="nowrap">
                        <Text size="sm" fw={600} truncate>
                          {item.title}
                        </Text>
                        <Badge size="xs" variant="light" color={kind.color} style={{ flexShrink: 0 }}>
                          {t(kind.label)}
                        </Badge>
                      </Group>
                      <Text size="xs" c="dimmed" lineClamp={2}>
                        {item.why}
                      </Text>
                      {st === 'failed' && errors[item.id] ? (
                        <Text size="xs" c="danger">
                          {errors[item.id]}
                        </Text>
                      ) : null}
                      {hasText && !open[item.id] && texts[item.id] ? (
                        <Text size="xs" mt={2} lineClamp={1} fs="italic">
                          “{texts[item.id]}”
                        </Text>
                      ) : null}
                      {hasText ? (
                        <Collapse expanded={!!open[item.id]}>
                          <Textarea
                            mt={6}
                            autosize
                            minRows={2}
                            maxRows={6}
                            maxLength={2000}
                            value={texts[item.id] ?? ''}
                            disabled={running || st === 'done'}
                            onChange={(e) => {
                              const v = e.currentTarget.value;
                              setTexts((x) => ({ ...x, [item.id]: v }));
                            }}
                            aria-label={t('webAgent.autopilot.messageLabel', { name: item.leadName })}
                          />
                        </Collapse>
                      ) : null}
                    </Box>
                    {hasText ? (
                      <Tooltip label={open[item.id] ? t('webAgent.autopilot.hideMessage') : t('webAgent.autopilot.showMessage')}>
                        <ActionIcon
                          variant="subtle"
                          color="neutral"
                          onClick={() => setOpen((o) => ({ ...o, [item.id]: !o[item.id] }))}
                          aria-label={open[item.id] ? t('webAgent.autopilot.hideMessage') : t('webAgent.autopilot.showMessage')}
                        >
                          {open[item.id] ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
                        </ActionIcon>
                      </Tooltip>
                    ) : null}
                  </Group>
                </Paper>
              );
            })}
          </Stack>

          {running || finished ? (
            <Progress value={progress} mt="sm" radius="xl" size="sm" animated={running} color="success" />
          ) : null}

          <Group justify="space-between" mt="sm" gap="xs">
            <Text size="xs" c="dimmed" style={{ flex: 1, minWidth: 160 }}>
              {running
                ? t('webAgent.autopilot.running', { done: doneNow, n: items.length })
                : finished
                  ? `${t('webAgent.autopilot.finished', { ok: finished.ok, n: finished.total })}${failedCount ? ` · ${t('webAgent.autopilot.failedCount', { n: failedCount })}` : ''}`
                  : pending.length
                    ? t('webAgent.autopilot.hint')
                    : t('webAgent.autopilot.nothing')}
            </Text>
            <Button
              radius="xl"
              color="success"
              leftSection={<IconCheck size={16} />}
              loading={running}
              disabled={!pending.length}
              onClick={() => void approveAll()}
            >
              {t('webAgent.autopilot.approveAll', { n: pending.length })}
            </Button>
          </Group>
        </>
      ) : null}

      <CallModal lead={call} opened={Boolean(call)} onClose={closeCall} onOutcome={onCallOutcome} />
    </Paper>
  );
}
