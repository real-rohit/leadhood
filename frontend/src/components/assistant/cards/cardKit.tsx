'use client';

/** Shared bits of the companion cards: what a card may ask its surface to do, the card frame, helpers. */
import { useEffect, useState, type ReactNode } from 'react';
import { Button, Group, Modal, Paper, Stack, Text, Textarea } from '@mantine/core';
import { IconSend2 } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import {
  AssistantService,
  type AssistantMessage,
  type AssistantSurface,
  type AssistIntent,
  type AssistRequest,
  type LeadCard,
} from '@/services/assistant.service';
import { InboxSendService } from '@/services/inbox-send.service';

/** What a companion card may ask the surface it sits on to do. Every field is optional. */
export type CompanionCtx = {
  surface: AssistantSurface;
  /** The inbox's selected Send-via instance (insert/send honour it). */
  providerInstanceId?: string | null;
  /** Put text in the surface's reply box (inbox composer). Absent = Send / copy only. */
  insert?: (text: string) => void;
  /** Run another assist intent for this lead (pane refresh with that card). */
  runIntent?: (intent: AssistIntent, extra?: Partial<AssistRequest>) => void;
  /** Dial-first call (useDial). */
  dial?: (lead: LeadCard) => void;
  /** Product picker of the surface (inbox). */
  openProducts?: (lead: LeadCard) => void;
  /** Template picker of the surface (inbox, official numbers). */
  openTemplate?: (lead: LeadCard, templateId?: string | null) => void;
  /** Messages returned by a confirm / event (the agent screen appends them to its thread). */
  onMessages?: (messages: AssistantMessage[]) => void;
  /** Scroll a chat message into view (inbox); otherwise SourceChip shows the excerpt. */
  openMessage?: (messageId: string) => void;
  /** Rate line `price_check` returned `ok` for (DraftCard "Include rate"). */
  okRateLine?: string | null;
  /** Re-load the panel after an apply / confirm. */
  refresh?: () => void;
};

export function CardShell({
  title,
  icon,
  right,
  children,
  tone,
  testId,
}: {
  title?: ReactNode;
  icon?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  tone?: 'default' | 'alert' | 'muted';
  testId?: string;
}) {
  return (
    <Paper
      withBorder
      radius="md"
      p="sm"
      data-testid={testId}
      style={{
        background: tone === 'alert' ? 'var(--color-status-warning-bg)' : 'var(--color-bg-card)',
        borderColor: tone === 'alert' ? 'var(--color-status-warning-border)' : undefined,
      }}
    >
      <Stack gap={6}>
        {title || right ? (
          <Group justify="space-between" wrap="nowrap" gap={6}>
            <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
              {icon}
              {title ? (
                <Text size="sm" fw={700} truncate>
                  {title}
                </Text>
              ) : null}
            </Group>
            {right}
          </Group>
        ) : null}
        {children}
      </Stack>
    </Paper>
  );
}

export function dateLabel(iso: string | null | undefined, locale: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export function dayLabel(iso: string | null | undefined, locale: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}

export function timeLabel(iso: string | null | undefined, locale: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
}

export function money(n: number | null | undefined, currency = 'INR', locale = 'en-IN'): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '';
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${currency} ${n}`;
  }
}

/** Split text into plain / number runs so a price in a draft can be highlighted. */
export function numberRuns(text: string): Array<{ text: string; number: boolean }> {
  const out: Array<{ text: string; number: boolean }> = [];
  const re = /(?:₹|rs\.?\s?|inr\s?)?\d[\d,]*(?:\.\d+)?/gi;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at), number: false });
    out.push({ text: m[0], number: true });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), number: false });
  return out;
}

/**
 * Send a WhatsApp text as the member from their own number (the explicit Send tap is an auto path,
 * CONTRACT §5), then tell the agent so its pack refreshes. Throws when the send fails.
 */
export async function sendAsMember(
  lead: LeadCard,
  text: string,
  providerInstanceId?: string | null,
  surface: AssistantSurface = 'inbox',
): Promise<AssistantMessage[]> {
  const convId = lead.conversationId;
  if (!convId) throw new Error('No chat with this lead yet');
  await InboxSendService.sendTextMessage(convId, text, providerInstanceId || lead.providerInstanceId || undefined);
  try {
    const res = await AssistantService.event({
      type: 'message_sent',
      leadId: lead.id,
      conversationId: convId,
      surface,
      detail: `companion: ${text.slice(0, 200)}`,
    });
    return res.messages ?? [];
  } catch {
    return [];
  }
}

/** Ask the boss with the numbers already filled in (pricing / draft / next "ask_boss"). */
export function AskBossButton({
  lead,
  prefill,
  label,
  size = 'xs',
}: {
  lead?: LeadCard | null;
  prefill: string;
  label?: string;
  size?: 'xs' | 'sm';
}) {
  const { t } = useT();
  const [opened, setOpened] = useState(false);
  const [text, setText] = useState(prefill);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (opened) setText(prefill);
  }, [opened, prefill]);
  const submit = async () => {
    const clean = text.trim();
    if (!clean) return;
    setSaving(true);
    try {
      await AssistantService.askBoss({ text: clean, ...(lead?.id ? { leadIds: [lead.id] } : {}) });
      notifications.show({ color: 'success', message: t('webAgent.question.askedToast') });
      setOpened(false);
    } catch (err) {
      notifications.show({ color: 'danger', message: readableApiErrorMessage(err) });
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <Button size={size} variant="subtle" onClick={() => setOpened(true)}>
        {label || t('webAgent.pricing.askBoss')}
      </Button>
      <Modal opened={opened} onClose={() => setOpened(false)} title={t('webAgent.pricing.askBoss')} centered radius="lg">
        <Stack gap="sm">
          <Textarea
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
            autosize
            minRows={3}
            maxRows={8}
            aria-label={t('webAgent.pricing.askBoss')}
          />
          <Group justify="flex-end">
            <Button leftSection={<IconSend2 size={16} />} loading={saving} disabled={!text.trim()} onClick={() => void submit()}>
              {t('webCompanion.askBoss.send')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
