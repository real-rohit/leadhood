'use client';

/**
 * Where a suggestion comes from (spec §4.3). Three states: `link` opens / scrolls (a message into view
 * in the inbox, a task / quote / call opens), `excerpt` shows the quoted text in a popover, and
 * `unavailable` is muted with no pointer. Three visible + "+n"; the rest sit behind the Why expander.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Collapse, Group, Popover, Stack, Text, UnstyledButton } from '@mantine/core';
import {
  IconChecklist,
  IconFileInvoice,
  IconGavel,
  IconMessageCircle,
  IconNote,
  IconPhone,
  IconSpeakerphone,
} from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import type { SourceChip as Source } from '@/services/assistant.service';
import { agentLinks } from './links';

const TYPE_LABEL: Record<Source['type'], AppKey> = {
  message: 'webCompanion.source.message',
  task: 'webCompanion.source.task',
  quote: 'webCompanion.source.quote',
  call: 'webCompanion.source.call',
  note: 'webCompanion.source.note',
  rule: 'webCompanion.source.rule',
  directive: 'webCompanion.source.directive',
};

const TYPE_ICON: Record<Source['type'], typeof IconNote> = {
  message: IconMessageCircle,
  task: IconChecklist,
  quote: IconFileInvoice,
  call: IconPhone,
  note: IconNote,
  rule: IconGavel,
  directive: IconSpeakerphone,
};

/** Where a `link` chip goes; null = no page for it (falls back to the excerpt). */
export function sourceHref(s: Source, leadId?: string | null): string | null {
  if (!s.id) return null;
  if (s.type === 'task') return agentLinks.task(s.id);
  if (s.type === 'quote') return `/dashboard/proformas?open=${encodeURIComponent(s.id)}`;
  if (s.type === 'call' || s.type === 'note') return leadId ? agentLinks.lead(leadId) : null;
  return null;
}

export function SourceChip({
  source,
  leadId,
  onOpenMessage,
}: {
  source: Source;
  leadId?: string | null;
  /** Inbox: scroll the message into view. Elsewhere messages show their excerpt. */
  onOpenMessage?: (messageId: string) => void;
}) {
  const { t, locale } = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const Icon = TYPE_ICON[source.type] ?? IconNote;
  const label = t(TYPE_LABEL[source.type] ?? 'webCompanion.source.note');
  const at = source.at ? new Date(source.at) : null;
  const when = at && !Number.isNaN(at.getTime()) ? at.toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '';
  const text = when ? `${label} · ${when}` : label;

  if (source.state === 'unavailable') {
    return (
      <Badge
        size="sm"
        variant="outline"
        color="neutral"
        radius="xl"
        leftSection={<Icon size={11} />}
        title={t('webAgent.sources.unavailable')}
        style={{ textTransform: 'none', opacity: 0.6, cursor: 'default' }}
      >
        {text}
      </Badge>
    );
  }

  const href = source.state === 'link' ? sourceHref(source, leadId) : null;
  const canScroll = source.state === 'link' && source.type === 'message' && source.id && onOpenMessage;
  if (href || canScroll) {
    return (
      <UnstyledButton
        onClick={() => (canScroll ? onOpenMessage!(source.id!) : router.push(href!))}
        aria-label={text}
      >
        <Badge size="sm" variant="light" color="primary" radius="xl" leftSection={<Icon size={11} />} style={{ textTransform: 'none', cursor: 'pointer' }}>
          {text}
        </Badge>
      </UnstyledButton>
    );
  }

  return (
    <Popover opened={open} onChange={setOpen} width={260} withArrow shadow="md" position="top">
      <Popover.Target>
        <UnstyledButton onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={text}>
          <Badge size="sm" variant="light" color="neutral" radius="xl" leftSection={<Icon size={11} />} style={{ textTransform: 'none', cursor: 'pointer' }}>
            {text}
          </Badge>
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown>
        <Text size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          {source.excerpt || t('webAgent.sources.unavailable')}
        </Text>
      </Popover.Dropdown>
    </Popover>
  );
}

/** Up to 3 chips + "+n"; with `why`, the rest and the reason sit behind a "Why" expander. */
export function SourceChips({
  sources,
  leadId,
  why,
  onOpenMessage,
}: {
  sources?: Source[] | null;
  leadId?: string | null;
  why?: string | null;
  onOpenMessage?: (messageId: string) => void;
}) {
  const { t } = useT();
  const [more, setMore] = useState(false);
  const list = sources ?? [];
  if (!list.length && !why) return null;
  const shown = list.slice(0, 3);
  const rest = list.slice(3);
  return (
    <Stack gap={4}>
      <Group gap={4} wrap="wrap">
        {shown.map((s, i) => (
          <SourceChip key={`${s.type}-${s.id ?? i}`} source={s} leadId={leadId} onOpenMessage={onOpenMessage} />
        ))}
        {rest.length || why ? (
          <UnstyledButton onClick={() => setMore((v) => !v)} aria-expanded={more}>
            <Text size="xs" c="dimmed" td="underline">
              {rest.length ? t('webAgent.sources.more', { n: rest.length }) : t('webAgent.next.why')}
            </Text>
          </UnstyledButton>
        ) : null}
      </Group>
      <Collapse expanded={more}>
        <Stack gap={4}>
          {why ? (
            <Text size="xs" c="dimmed">
              {why}
            </Text>
          ) : null}
          {rest.length ? (
            <Group gap={4} wrap="wrap">
              {rest.map((s, i) => (
                <SourceChip key={`r-${s.type}-${s.id ?? i}`} source={s} leadId={leadId} onOpenMessage={onOpenMessage} />
              ))}
            </Group>
          ) : null}
        </Stack>
      </Collapse>
    </Stack>
  );
}
