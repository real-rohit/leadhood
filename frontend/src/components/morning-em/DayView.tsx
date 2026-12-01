'use client';

import { Accordion, Badge, Button, Card, Group, Loader, Modal, Select, Stack, Table, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '@/i18n/app';
import api from '@/utils/api';
import css from './MorningEm.module.css';
import { emProgressLabel } from './EmTodayPanel';
import { Section } from './RulesEditor';
import { EM_KEY, type EmDayList, type EmSession } from './types';

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * The team's Morning EM of one day: who has not opened it, who finished, who was let in without
 * it, each member's plan against their own minimum, and the written answers.
 */
export function DayView({ memberOptions }: { memberOptions: Array<{ value: string; label: string }> }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [day, setDay] = useState(todayKey());
  const [letIn, setLetIn] = useState<{ userId: string; name: string } | null>(null);
  const [other, setOther] = useState<string | null>(null);
  const [skipping, setSkipping] = useState(false);

  const listQ = useQuery({
    queryKey: [...EM_KEY, 'sessions', day],
    queryFn: () => api.get<EmDayList>(`/morning-em/sessions?day=${encodeURIComponent(day)}`),
    enabled: /^\d{4}-\d{2}-\d{2}$/.test(day),
  });

  const labelOf = (userId: string, name?: string | null) =>
    name || memberOptions.find((o) => o.value === userId)?.label || t('webMorningEm.member.gone');
  const nameOf = (s: EmSession) => labelOf(s.userId, s.name);
  const isToday = day === todayKey();
  const sessions = listQ.data?.sessions ?? [];
  const pending = listQ.data?.pending ?? [];
  const seen = new Set([...sessions.filter((s) => s.status !== 'open').map((s) => s.userId)]);

  const skip = async () => {
    if (!letIn) return;
    setSkipping(true);
    try {
      await api.post('/morning-em/skip', { userId: letIn.userId });
      notifications.show({ color: 'success', message: t('webMorningEm.day.letInDone', { name: letIn.name }) });
      setOther(null);
      await qc.invalidateQueries({ queryKey: [...EM_KEY, 'sessions'] });
    } catch (e) {
      notifications.show({ color: 'danger', message: e instanceof Error && e.message ? e.message : t('webMorningEm.day.letInFailed') });
    }
    setSkipping(false);
    setLetIn(null);
  };

  const letInButton = (userId: string, name: string) => (
    <Button size="compact-xs" variant="default" onClick={() => setLetIn({ userId, name })}>
      {t('webMorningEm.day.letIn')}
    </Button>
  );

  const statusBadge = (s: EmSession) =>
    s.status === 'done' ? (
      <Badge variant="light" color="success">{t('webMorningEm.done')}</Badge>
    ) : s.status === 'skipped' ? (
      <Badge variant="light" color="caution">{t('webMorningEm.day.skipped')}</Badge>
    ) : (
      <Badge variant="light" color="gray">{t('webMorningEm.open')}</Badge>
    );

  return (
    <Section
      title={t('webMorningEm.teamTitle')}
      help={t('webMorningEm.teamHelp')}
      aside={<TextInput type="date" aria-label={t('webMorningEm.day')} value={day} onChange={(e) => setDay(e.currentTarget.value)} />}
    >
      {listQ.isLoading ? (
        <Loader />
      ) : listQ.isError ? (
        <Text c="danger" size="sm">{t('webMorningEm.loadFailed')}</Text>
      ) : (
        <Stack gap="md">
          {pending.length ? (
            <div>
              <Text fw={600} size="sm">{t('webMorningEm.day.pendingTitle', { n: pending.length })}</Text>
              <Text size="xs" c="dimmed">{t('webMorningEm.day.pendingHelp')}</Text>
              {pending.map((p) => (
                <div key={p.userId} className={css.pendingRow}>
                  <Text size="sm">{labelOf(p.userId, p.name)}</Text>
                  {isToday ? letInButton(p.userId, labelOf(p.userId, p.name)) : null}
                </div>
              ))}
            </div>
          ) : null}

          {sessions.length === 0 ? (
            <Text c="dimmed" ta="center" py="md">{t('webMorningEm.empty')}</Text>
          ) : (
            <Table.ScrollContainer minWidth={860}>
              <Table striped highlightOnHover verticalSpacing="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webMorningEm.col.member')}</Table.Th>
                    <Table.Th>{t('webMorningEm.col.status')}</Table.Th>
                    <Table.Th ta="right">{t('webMorningEm.col.score')}</Table.Th>
                    <Table.Th ta="right">{t('webMorningEm.col.planCalls')}</Table.Th>
                    <Table.Th ta="right">{t('webMorningEm.col.minCalls')}</Table.Th>
                    <Table.Th ta="right">{t('webMorningEm.col.actualCalls')}</Table.Th>
                    <Table.Th ta="right">{t('webMorningEm.col.planTasks')}</Table.Th>
                    <Table.Th ta="right">{t('webMorningEm.col.actualTasks')}</Table.Th>
                    <Table.Th ta="right">{t('webMorningEm.col.dialed')}</Table.Th>
                    <Table.Th ta="right">{t('webMorningEm.col.connected')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {sessions.map((s) => (
                    <Table.Tr key={s.userId}>
                      <Table.Td>
                        <Group gap={6} wrap="nowrap">
                          <Text size="sm" fw={600}>{nameOf(s)}</Text>
                          {s.flagged ? <Badge color="danger" size="xs">{t('webMorningEm.flagged')}</Badge> : null}
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <Stack gap={6} align="flex-start">
                          {statusBadge(s)}
                          {s.status === 'open' ? (
                            <Text size="xs" c="dimmed">{emProgressLabel(t, s.progress)}</Text>
                          ) : null}
                          {isToday && s.status === 'open' ? letInButton(s.userId, nameOf(s)) : null}
                        </Stack>
                      </Table.Td>
                      <Table.Td ta="right">{s.score ?? '—'}</Table.Td>
                      <Table.Td ta="right">{s.plan?.calls ?? '—'}</Table.Td>
                      <Table.Td ta="right">{s.minCalls ?? listQ.data?.minCalls ?? '—'}</Table.Td>
                      <Table.Td ta="right">{s.actual?.dialed ?? '—'}</Table.Td>
                      <Table.Td ta="right">{s.plan?.tasks ?? '—'}</Table.Td>
                      <Table.Td ta="right">{s.actual?.tasksDone ?? '—'}</Table.Td>
                      <Table.Td ta="right">{s.yesterday?.dialed ?? '—'}</Table.Td>
                      <Table.Td ta="right">{s.yesterday?.connected ?? '—'}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          )}

          {isToday ? (
            <div className={css.subtle}>
              <Text size="sm" fw={600}>{t('webMorningEm.day.otherTitle')}</Text>
              <Text size="xs" c="dimmed" mb="xs">{t('webMorningEm.day.otherHelp')}</Text>
              <Group gap="xs" align="flex-end" wrap="wrap">
                <Select
                  aria-label={t('webMorningEm.member.pick')}
                  placeholder={t('webMorningEm.member.pickPh')}
                  data={memberOptions.filter((o) => !seen.has(o.value))}
                  value={other}
                  onChange={setOther}
                  searchable
                  clearable
                  style={{ flex: '1 1 220px', maxWidth: 360 }}
                />
                <Button variant="default" disabled={!other} onClick={() => other && setLetIn({ userId: other, name: labelOf(other) })}>
                  {t('webMorningEm.day.letIn')}
                </Button>
              </Group>
            </div>
          ) : null}

          <Accordion variant="separated">
            {sessions
              .filter((s) => s.answers.length || s.mistakes.length)
              .map((s) => (
                <Accordion.Item key={s.userId} value={s.userId}>
                  <Accordion.Control>{t('webMorningEm.answersOf', { name: nameOf(s), n: s.answers.length })}</Accordion.Control>
                  <Accordion.Panel>
                    <Stack gap="sm">
                      {s.answers.map((a, i) => (
                        <div key={`${a.key}-${i}`}>
                          <Text size="xs" c="dimmed">{a.question}</Text>
                          <Text size="sm">{a.answer}</Text>
                        </div>
                      ))}
                      {s.mistakes.length ? (
                        <>
                          <Text fw={600} size="sm" mt="xs">{t('webMorningEm.mistakes')}</Text>
                          {s.mistakes.map((m, i) => (
                            <Card key={i} withBorder padding="sm">
                              <Text size="xs" c="dimmed">{[m.customerName, m.phone].filter(Boolean).join(' · ')}</Text>
                              {m.customerSaid ? <Text size="sm">{t('webMorningEm.customerSaid')}: {m.customerSaid}</Text> : null}
                              {m.agentSaid ? <Text size="sm">{t('webMorningEm.agentSaid')}: {m.agentSaid}</Text> : null}
                              {m.why ? <Text size="sm" c="dimmed">{m.why}</Text> : null}
                              {m.better ? <Text size="sm" fw={500}>{t('webMorningEm.better')}: {m.better}</Text> : null}
                            </Card>
                          ))}
                        </>
                      ) : null}
                    </Stack>
                  </Accordion.Panel>
                </Accordion.Item>
              ))}
          </Accordion>
        </Stack>
      )}

      <Modal opened={!!letIn} onClose={() => setLetIn(null)} title={t('webMorningEm.day.letIn')} centered>
        <Stack gap="md">
          <Text size="sm">{t('webMorningEm.day.letInConfirm', { name: letIn?.name ?? '' })}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setLetIn(null)}>{t('app.cancel')}</Button>
            <Button loading={skipping} onClick={() => void skip()}>{t('webMorningEm.day.letInYes')}</Button>
          </Group>
        </Stack>
      </Modal>
    </Section>
  );
}
