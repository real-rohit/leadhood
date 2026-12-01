'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Drawer, Group, Skeleton, Stack, Table, Text, Textarea, Timeline } from '@mantine/core';
import { IconSend } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT, type AppKey } from '@/i18n/app';
import { ASSISTANT_KEYS, AssistantService, type DirectiveEventKind } from '@/services/assistant.service';
import { RestateCard } from './RestateCard';
import { StatusPill, initials } from './InstructionCard';

const EVENT_KEY: Record<DirectiveEventKind, AppKey> = {
  created: 'webAgent.instructions.event.created',
  restated: 'webAgent.instructions.event.restated',
  confirmed: 'webAgent.instructions.event.confirmed',
  edited: 'webAgent.instructions.event.edited',
  ask_answered: 'webAgent.instructions.event.ask_answered',
  seen: 'webAgent.instructions.event.seen',
  progress: 'webAgent.instructions.event.progress',
  done: 'webAgent.instructions.event.done',
  snoozed: 'webAgent.instructions.event.snoozed',
  paused: 'webAgent.instructions.event.paused',
  resumed: 'webAgent.instructions.event.resumed',
  expired: 'webAgent.instructions.event.expired',
  occurrence: 'webAgent.instructions.event.occurrence',
  report: 'webAgent.instructions.event.report',
  digest: 'webAgent.instructions.event.digest',
  note: 'webAgent.instructions.event.note',
  assign_pending: 'webAgent.instructions.event.assign_pending',
  assign_run: 'webAgent.instructions.event.assign_run',
  assign_cancelled: 'webAgent.instructions.event.assign_cancelled',
  reassigned: 'webAgent.instructions.event.reassigned',
};

/**
 * Right drawer: restatement, per-member table (real counts), the event timeline, last report, notes.
 * `trapFocus={false}` so the page's list stays reachable (CONTRACT: inbox-style aside).
 */
export function InstructionDetail({ id, opened, onClose, onEdit }: { id: string | null; opened: boolean; onClose: () => void; onEdit?: () => void }) {
  const { t, locale } = useT();
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const { data, isLoading, refetch } = useQuery({
    queryKey: ASSISTANT_KEYS.directive(id ?? ''),
    queryFn: () => AssistantService.getDirective(id!),
    enabled: opened && Boolean(id),
    retry: false,
  });
  const fmt = (iso: string) => new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const sendNote = async () => {
    if (!id || !note.trim()) return;
    setSending(true);
    try {
      await AssistantService.directiveNote(id, note.trim());
      setNote('');
      notifications.show({ color: 'success', message: t('webAgent.instructions.noteSent'), autoClose: 2000 });
      void refetch();
    } catch (err) {
      notifications.show({ color: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setSending(false);
    }
  };

  return (
    <Drawer opened={opened} onClose={onClose} position="right" size="lg" trapFocus={false} title={t('webAgent.instructions.detail')} padding="md">
      {isLoading || !data ? (
        <Stack gap="sm">
          <Skeleton h={60} radius="md" />
          <Skeleton h={120} radius="md" />
        </Stack>
      ) : (
        <Stack gap="md">
          <Stack gap={4}>
            <Group gap={6}>
              <StatusPill view={data.statusView ?? data.status} />
              <Text size="xs" c="dimmed">
                {t('webAgent.directive.said', { name: data.createdByName })} · {fmt(data.createdAt)}
              </Text>
            </Group>
            <Text fw={600} style={{ whiteSpace: 'pre-wrap' }}>
              {data.text}
            </Text>
          </Stack>

          {data.restatement ? (
            <RestateCard
              directiveId={data.id}
              restatement={data.restatement}
              confirmed={Boolean(data.confirmedAt)}
              editable={data.editable !== false}
              pendingAssign={data.pendingAssign}
              onFix={onEdit}
              onChanged={() => {
                void refetch();
                void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.directives });
              }}
            />
          ) : null}

          <Stack gap={4}>
            <Text size="sm" fw={700}>
              {t('webAgent.instructions.perMember')}
            </Text>
            <Table.ScrollContainer minWidth={420}>
              <Table verticalSpacing={4} fz="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webAgent.instructions.filters.member')}</Table.Th>
                    <Table.Th>{t('webAgent.directives.seen')}</Table.Th>
                    <Table.Th>{t('webAgent.instructions.event.progress')}</Table.Th>
                    <Table.Th>{t('webAgent.directives.done')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(data.perMember ?? []).map((m) => (
                    <Table.Tr key={m.userId}>
                      <Table.Td>
                        <Group gap={6} wrap="nowrap">
                          <Badge size="xs" circle variant="light" color={m.done ? 'success' : m.seenAt ? 'info' : 'neutral'}>
                            {initials(m.name)}
                          </Badge>
                          <Text size="xs">{m.name}</Text>
                        </Group>
                        {m.lastNote ? (
                          <Text size="xs" c="dimmed" lineClamp={1}>
                            “{m.lastNote}”
                          </Text>
                        ) : null}
                      </Table.Td>
                      <Table.Td>{m.seenAt ? fmt(m.seenAt) : '—'}</Table.Td>
                      <Table.Td>
                        {m.total ? t('webAgent.instructions.touchedOf', { touched: m.touched, total: m.total }) : '—'}
                        <Text size="xs" c="dimmed">
                          {[
                            t('webAgent.instructions.calls', { n: m.calls }),
                            t('webAgent.instructions.messages', { n: m.messages }),
                            m.stageMoves ? t('webAgent.instructions.stageMoves', { n: m.stageMoves }) : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                      </Table.Td>
                      <Table.Td>{m.doneAt ? fmt(m.doneAt) : '—'}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Stack>

          {data.report ? (
            <Stack gap={4}>
              <Text size="sm" fw={700}>
                {t('webAgent.instructions.lastReport')} · {fmt(data.report.at)}
              </Text>
              {data.report.lines.map((l, i) => (
                <Text key={i} size="xs">
                  {l}
                </Text>
              ))}
            </Stack>
          ) : null}

          <Stack gap={4}>
            <Text size="sm" fw={700}>
              {t('webAgent.instructions.addNote')}
            </Text>
            <Textarea
              autosize
              minRows={2}
              maxLength={600}
              placeholder={t('webAgent.instructions.notePlaceholder')}
              value={note}
              onChange={(e) => setNote(e.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button size="compact-sm" leftSection={<IconSend size={14} />} disabled={!note.trim()} loading={sending} onClick={() => void sendNote()}>
                {t('webAgent.instructions.addNote')}
              </Button>
            </Group>
          </Stack>

          <Stack gap={4}>
            <Text size="sm" fw={700}>
              {t('webAgent.instructions.timeline')}
            </Text>
            <Timeline bulletSize={14} lineWidth={1} active={data.events.length}>
              {[...data.events].reverse().map((e) => (
                <Timeline.Item
                  key={e.id}
                  title={
                    <Text size="xs" fw={600}>
                      {t(EVENT_KEY[e.kind] ?? 'webAgent.instructions.event.note')}
                      {e.byName ? ` · ${e.byName}` : ''}
                    </Text>
                  }
                >
                  {e.note ? (
                    <Text size="xs" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>
                      {e.note}
                    </Text>
                  ) : null}
                  <Text size="xs" c="dimmed">
                    {fmt(e.createdAt)}
                  </Text>
                </Timeline.Item>
              ))}
            </Timeline>
          </Stack>
        </Stack>
      )}
    </Drawer>
  );
}
