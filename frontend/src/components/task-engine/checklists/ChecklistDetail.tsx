'use client';

import React from 'react';
import { Badge, Card, Center, Drawer, Group, Loader, Progress, ScrollArea, Stack, Table, Tabs, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { TaskEngineAdmin, type ChecklistOutcome } from '@/services/task-engine.service';
import { checklistWhen, frequencyLabel } from '../checklist-labels';
import { useT } from '@/i18n/app';
import { type TeKey } from '@/i18n/task-engine';

export const OUTCOME_COLOR: Record<ChecklistOutcome, string> = {
  on_time: 'success',
  late: 'warning',
  missed: 'danger',
  skipped: 'neutral',
  overdue: 'danger',
  upcoming: 'info',
};
export const STATUS_COLOR = { active: 'success', paused: 'warning', stopped: 'neutral' } as const;

const dayLabel = (locale: string, key: string | null) =>
  key ? new Date(`${key}T00:00:00`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' }) : '—';
const timeLabel = (locale: string, iso: string | null) =>
  iso ? new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

/** One checklist in full: settings, next dates, history with proof, weekly %, change log. */
export function ChecklistDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t, locale } = useT();
  const { data, isLoading } = useQuery({
    queryKey: ['task-engine-checklist', id],
    queryFn: () => TaskEngineAdmin.checklistDetail(id!),
    enabled: !!id,
  });

  return (
    <Drawer opened={!!id} onClose={onClose} position="right" size="lg" title={<Text fw={700}>{data?.title ?? ''}</Text>}>
      {isLoading || !data ? (
        <Center h={200}>
          <Loader />
        </Center>
      ) : (
        <Stack gap="md">
          <Group gap={6}>
            <Badge color={STATUS_COLOR[data.status]} variant="light">
              {t(`checklist.status.${data.status}` as TeKey)}
              {data.status === 'paused' && data.pausedUntil
                ? ` · ${t('checklist.pausedTill', { date: dayLabel(locale, data.pausedUntil) })}`
                : ''}
            </Badge>
            {data.endsOn && (
              <Badge color="neutral" variant="light">
                {t('checklist.endsOnShort', { date: dayLabel(locale, data.endsOn) })}
              </Badge>
            )}
            <Badge variant="light">{frequencyLabel(t, data.frequency.kind)}</Badge>
            <Badge variant="light" color="info">
              {t(`proof.${data.proofType}` as TeKey)}
            </Badge>
          </Group>
          <Card withBorder radius="md" p="sm">
            <Stack gap={4}>
              <Text size="sm">
                <b>{t('checklist.colDoer')}:</b> {data.doerName ?? '—'}
                {data.department ? ` · ${data.department}` : ''}
              </Text>
              <Text size="sm">
                <b>{t('checklist.colWhen')}:</b> {checklistWhen(t, data.frequency)}
              </Text>
              {data.escalateNames.length > 0 && (
                <Text size="sm">
                  <b>{t('checklist.escalateTo')}:</b> {data.escalateNames.join(', ')}
                </Text>
              )}
              {data.remindBeforeMinutes != null && (
                <Text size="sm">
                  <b>{t('checklist.remindBefore')}:</b> {data.remindBeforeMinutes}
                </Text>
              )}
              {data.skipDates.length > 0 && (
                <Text size="sm">
                  <b>{t('checklist.skippedDays')}:</b> {data.skipDates.map((d) => dayLabel(locale, d)).join(', ')}
                </Text>
              )}
            </Stack>
          </Card>

          <Tabs defaultValue="next">
            <Tabs.List>
              <Tabs.Tab value="next">{t('checklist.next10')}</Tabs.Tab>
              <Tabs.Tab value="history">{t('checklist.history')}</Tabs.Tab>
              <Tabs.Tab value="weeks">{t('checklist.weeks')}</Tabs.Tab>
              <Tabs.Tab value="changes">{t('checklist.changes')}</Tabs.Tab>
            </Tabs.List>

            <Tabs.Panel value="next" pt="sm">
              {data.next.length === 0 ? (
                <Text c="dimmed" size="sm">
                  {t('checklist.noHistory')}
                </Text>
              ) : (
                <Stack gap={4}>
                  {data.next.map((n) => (
                    <Group key={n.plannedFor} justify="space-between">
                      <Text size="sm">
                        {dayLabel(locale, n.dueKey)} · {n.time}
                      </Text>
                      {n.dueKey !== n.plannedFor && (
                        <Text size="xs" c="dimmed">
                          {t('checklist.shifted', { date: dayLabel(locale, n.plannedFor) })}
                        </Text>
                      )}
                    </Group>
                  ))}
                </Stack>
              )}
            </Tabs.Panel>

            <Tabs.Panel value="history" pt="sm">
              {data.history.length === 0 ? (
                <Text c="dimmed" size="sm">
                  {t('checklist.noHistory')}
                </Text>
              ) : (
                <ScrollArea>
                  <Table verticalSpacing={4} miw={420}>
                    <Table.Tbody>
                      {data.history.map((h) => (
                        <Table.Tr key={h.taskId}>
                          <Table.Td>
                            <Text size="sm">{dayLabel(locale, h.plannedFor)}</Text>
                          </Table.Td>
                          <Table.Td>
                            <Badge size="sm" variant="light" color={OUTCOME_COLOR[h.outcome]}>
                              {t(`checklist.outcome.${h.outcome}` as TeKey)}
                            </Badge>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" c="dimmed">
                              {h.completedAt ? timeLabel(locale, h.completedAt) : ''}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{h.doerName ?? ''}</Text>
                          </Table.Td>
                          <Table.Td>
                            {h.proof?.number != null && <Badge size="sm" variant="outline">{h.proof.number}</Badge>}
                            {(h.proof?.files?.length ?? 0) > 0 && (
                              <Badge size="sm" variant="outline" color="info">
                                {t('checklist.photoProof')} · {h.proof!.files!.length}
                              </Badge>
                            )}
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </ScrollArea>
              )}
            </Tabs.Panel>

            <Tabs.Panel value="weeks" pt="sm">
              {data.weeks.length === 0 ? (
                <Text c="dimmed" size="sm">
                  {t('checklist.noHistory')}
                </Text>
              ) : (
                <Stack gap={6}>
                  {data.weeks.map((w) => (
                    <Group key={w.week} gap="sm" wrap="nowrap">
                      <Text size="sm" w={90}>
                        {dayLabel(locale, w.week)}
                      </Text>
                      <Progress
                        value={w.pct ?? 0}
                        color={(w.pct ?? 0) >= 80 ? 'success' : (w.pct ?? 0) >= 50 ? 'warning' : 'danger'}
                        style={{ flex: 1 }}
                      />
                      <Text size="sm" w={80} ta="right">
                        {w.onTime}/{w.total}
                      </Text>
                    </Group>
                  ))}
                </Stack>
              )}
            </Tabs.Panel>

            <Tabs.Panel value="changes" pt="sm">
              {data.changes.length === 0 ? (
                <Text c="dimmed" size="sm">
                  {t('checklist.noHistory')}
                </Text>
              ) : (
                <Stack gap="xs">
                  {data.changes.map((c) => (
                    <Card key={c.id} withBorder radius="sm" p="xs">
                      <Group justify="space-between">
                        <Text size="sm" fw={600}>
                          {c.actorName ?? '—'}
                          {c.via ? ` · ${t('checklist.via', { via: c.via })}` : ''}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {timeLabel(locale, c.createdAt)}
                        </Text>
                      </Group>
                      <Text size="xs" c="dimmed">
                        {Object.keys({ ...(c.before ?? {}), ...(c.after ?? {}) })
                          .map((k) => `${k}: ${short(c.before?.[k])} → ${short(c.after?.[k])}`)
                          .join(' · ') || c.action}
                      </Text>
                    </Card>
                  ))}
                </Stack>
              )}
            </Tabs.Panel>
          </Tabs>
        </Stack>
      )}
    </Drawer>
  );
}

function short(v: unknown): string {
  if (v == null || v === '') return '—';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 40 ? `${s.slice(0, 40)}…` : s;
}
