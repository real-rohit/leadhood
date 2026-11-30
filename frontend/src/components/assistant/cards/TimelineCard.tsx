'use client';

/** What happened with this lead (`timeline` block): up to `limit` items, "Nothing yet" when empty. */
import { Group, Stack, Text } from '@mantine/core';
import {
  IconCalendarEvent,
  IconChecklist,
  IconFileInvoice,
  IconForms,
  IconMapPin,
  IconMessageCircle,
  IconNote,
  IconPhone,
  IconStairs,
  IconTimeline,
} from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { AssistantBlock, TimelineItem } from '@/services/assistant.service';
import { SourceChip } from '../SourceChip';
import { CardShell, dateLabel, type CompanionCtx } from './cardKit';

type TimelineBlock = Extract<AssistantBlock, { type: 'timeline' }>;

const ICON: Record<TimelineItem['kind'], typeof IconNote> = {
  message: IconMessageCircle,
  call: IconPhone,
  note: IconNote,
  task: IconChecklist,
  quote: IconFileInvoice,
  stage: IconStairs,
  visit: IconMapPin,
  form: IconForms,
  other: IconCalendarEvent,
};

export function TimelineCard({ block, ctx, limit = 20 }: { block: TimelineBlock; ctx: CompanionCtx; limit?: number }) {
  const { t, locale } = useT();
  const items = (block.items ?? []).slice(0, limit);
  return (
    <CardShell title={t('webAgent.timeline.title')} icon={<IconTimeline size={16} />} testId="agent-timeline-card">
      {!items.length ? (
        <Text size="sm" c="dimmed">
          {t('webAgent.timeline.nothingYet')}
        </Text>
      ) : (
        <Stack gap={6} component="ol" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {items.map((it) => {
            const Icon = ICON[it.kind] ?? IconCalendarEvent;
            return (
              <Group key={it.id} component="li" gap={8} wrap="nowrap" align="flex-start">
                <Icon size={14} style={{ marginTop: 3, flexShrink: 0 }} />
                <Stack gap={0} style={{ minWidth: 0, flex: 1 }}>
                  <Text size="sm" lineClamp={2}>
                    {it.title}
                  </Text>
                  {it.detail ? (
                    <Text size="xs" c="dimmed" lineClamp={2}>
                      {it.detail}
                    </Text>
                  ) : null}
                  <Text size="xs" c="dimmed">
                    {[dateLabel(it.at, locale), it.byName].filter(Boolean).join(' · ')}
                  </Text>
                </Stack>
                {it.source ? <SourceChip source={it.source} leadId={block.lead.id} onOpenMessage={ctx.openMessage} /> : null}
              </Group>
            );
          })}
        </Stack>
      )}
    </CardShell>
  );
}
