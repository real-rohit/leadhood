'use client';

import { GroupFilter, useGroupFilter } from '@/components/task-engine/groups';
import { TeamFilter, useTeamPeople } from '@/components/task-engine/teams/TeamFilter';
import React, { useRef, useState } from 'react';
import Link from 'next/link';
import {
  Button,
  Card,
  Center,
  Grid,
  Group,
  Loader,
  Modal,
  NumberInput,
  Paper,
  ScrollArea,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TaskEngineService, type TeamScore } from '@/services/task-engine.service';
import { ScorePill, pct } from '@/components/task-engine/ScoreView';
import { AnswerHelpSlip } from '@/components/task-engine/HelpSlipForm';
import { useOpsDrawers } from '@/components/task-engine/OpsDrawers';
import { useTe } from '@/i18n/task-engine';

const day = (locale: string, key: string) =>
  new Date(`${key}T00:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' });

/** A count that jumps to its list (onClick) or opens a page (href). */
function Kpi({ value, label, onClick, href }: { value: string; label: string; onClick?: () => void; href?: string }) {
  const paper = (
    <Paper withBorder radius="lg" p="md" h="100%" style={{ cursor: 'pointer' }}>
      <Text fz={30} fw={800} lh={1.1}>
        {value}
      </Text>
      <Text size="sm" c="dimmed">
        {label}
      </Text>
    </Paper>
  );
  return href ? (
    <UnstyledButton component={Link} href={href}>
      {paper}
    </UnstyledButton>
  ) : (
    <UnstyledButton onClick={onClick}>{paper}</UnstyledButton>
  );
}

type Row = TeamScore['rows'][number];

/**
 * Ek nazar (Phase 2 screen 6): last week for the whole team — worst first — with
 * each person's promise for this week, and the help slips waiting on me to tick.
 * Built for the Monday meeting ("is hafte itna, agle hafte kitna?").
 */
export default function EkNazarPage() {
  const queryClient = useQueryClient();
  const { t, locale } = useTe();
  const [groupId, setGroupId] = useGroupFilter('ek-nazar');
  const [teamId, setTeamId] = useState<string | null>(null);
  const teamPeople = useTeamPeople(teamId);
  const { data, isLoading, error } = useQuery({
    queryKey: ['task-engine-score-team', groupId],
    queryFn: () => TaskEngineService.scoreTeam(undefined, groupId),
    retry: false,
  });
  // The slips waiting on me come with Mera kaam (same list, with the solutions).
  const { data: mine } = useQuery({
    queryKey: ['task-engine-my-work'],
    queryFn: () => TaskEngineService.myWork(),
  });
  const [editing, setEditing] = useState<Row | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const slipsRef = useRef<HTMLDivElement>(null);
  const { openPerson, drawers } = useOpsDrawers(() => {
    void queryClient.invalidateQueries({ queryKey: ['task-engine-score-team'] });
    void queryClient.invalidateQueries({ queryKey: ['task-engine-my-work'] });
  });
  const scrollTo = (ref: React.RefObject<HTMLDivElement | null>) =>
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  if (isLoading) {
    return (
      <Center h={300}>
        <Loader />
      </Center>
    );
  }
  if (error || !data) {
    return (
      <Center h={300}>
        <Text c="dimmed">{(error as any)?.message || t('common.loadFailed')}</Text>
      </Center>
    );
  }
  const { thresholds } = data;
  const slips = (mine?.helpSlips ?? []).filter((s) => s.solutions);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['task-engine-score-team'] });
    void queryClient.invalidateQueries({ queryKey: ['task-engine-my-work'] });
  };

  return (
    <Stack gap="lg">
      <Stack gap={2}>
        <Text size="sm" c="dimmed">
          {t('score.lastWeek')} {day(locale, data.week.start)}–{day(locale, data.week.end)}
        </Text>
        <Title order={2}>{t('nav.ekNazar')}</Title>
        <Group gap="xs">
          <GroupFilter value={groupId} onChange={setGroupId} />
          <TeamFilter value={teamId} onChange={setTeamId} />
        </Group>
      </Stack>

      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
        <Kpi value={pct(data.team.notDonePct)} label={t('glance.teamNotDone')} onClick={() => scrollTo(tableRef)} />
        <Kpi value={pct(data.team.latePct)} label={t('glance.teamLate')} onClick={() => scrollTo(tableRef)} />
        <Kpi value={String(data.chainItemsFinished)} label={t('glance.chainFinished')} href="/dashboard/operations/board" />
        <Kpi value={String(data.helpSlipsForMe)} label={t('glance.slipsForMe')} onClick={() => scrollTo(slipsRef)} />
      </SimpleGrid>

      <Card ref={tableRef} withBorder radius="lg" p="md">
        <Group gap="sm" mb="sm" align="baseline">
          <Title order={4}>{t('glance.teamScoreboard')}</Title>
          <Text size="xs" c="dimmed">
            {t('glance.thresholds', {
              green: pct(thresholds.greenMin),
              yellow: pct(thresholds.yellowMin),
            })}
          </Text>
        </Group>
        {!data.rows.length ? (
          <Text c="dimmed" ta="center" py="md">
            {t('glance.noWork')}
          </Text>
        ) : (
          <ScrollArea>
            <Table verticalSpacing="sm" miw={760} highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('glance.colPerson')}</Table.Th>
                  <Table.Th ta="right">{t('score.colPlan')}</Table.Th>
                  <Table.Th ta="right">{t('score.colDone')}</Table.Th>
                  <Table.Th ta="right">{t('followUp.colLate')}</Table.Th>
                  <Table.Th ta="right">{t('score.pctNotDone')}</Table.Th>
                  <Table.Th ta="right">{t('score.pctLate')}</Table.Th>
                  <Table.Th>{t('glance.colTarget')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.rows.filter((r) => !teamPeople || teamPeople.has(r.userId)).map((r) => (
                  <Table.Tr key={r.userId} onClick={() => openPerson(r.userId, r.name)} style={{ cursor: 'pointer' }}>
                    <Table.Td>
                      <Text size="sm" fw={600} c="info" span>
                        {r.name}
                      </Text>
                      {r.department && (
                        <Text size="sm" c="dimmed" span>
                          {' '}
                          · {r.department}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td ta="right" ff="monospace">
                      {r.plan}
                    </Table.Td>
                    <Table.Td ta="right" ff="monospace">
                      {r.doneInPlan}
                    </Table.Td>
                    <Table.Td ta="right" ff="monospace">
                      {r.late}
                    </Table.Td>
                    <Table.Td ta="right">
                      <ScorePill colour={r.colour} value={pct(r.notDonePct)} />
                    </Table.Td>
                    <Table.Td ta="right">
                      <ScorePill colour={r.lateColour} value={pct(r.latePct)} />
                    </Table.Td>
                    <Table.Td onClick={(e) => e.stopPropagation()}>
                      <Group gap="xs" wrap="nowrap">
                        {r.commitment ? (
                          <Text size="sm">
                            {[
                              r.commitment.notDonePct != null
                                ? t('score.notDoneValue', { v: pct(r.commitment.notDonePct) })
                                : null,
                              r.commitment.latePct != null ? t('score.lateValue', { v: pct(r.commitment.latePct) }) : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}{' '}
                            · {t('score.signed')}
                          </Text>
                        ) : (
                          <Text size="sm" c="danger.6" fw={600}>
                            {t('score.pending')}
                          </Text>
                        )}
                        <Button size="compact-xs" variant="subtle" onClick={() => setEditing(r)}>
                          {r.commitment ? t('common.edit') : t('glance.write')}
                        </Button>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
        <Text size="xs" c="dimmed" mt="sm">
          {t('glance.footer')}
        </Text>
      </Card>

      <Card ref={slipsRef} withBorder radius="lg" p="md">
        <Group gap="sm" mb="sm" align="baseline">
          <Title order={4}>{t('glance.slipsTitle')}</Title>
          <Text size="xs" c="dimmed">
            {t('glance.slipsHint')}
          </Text>
        </Group>
        {!slips.length ? (
          <Text c="dimmed" ta="center" py="md">
            {t('glance.noSlips')}
          </Text>
        ) : (
          <Grid gap="md">
            {slips.map((s) => (
              <Grid.Col key={s.id} span={{ base: 12, md: 6 }}>
                <Paper withBorder radius="md" p="sm">
                  <Text fw={700} size="sm">
                    {s.raisedByName ?? t('myWork.team')} · {s.title.replace(/^Help: /, '')}
                  </Text>
                  <Text size="sm" mb="xs">
                    {s.problem ?? s.description}
                  </Text>
                  <AnswerHelpSlip slipId={s.id} solutions={s.solutions ?? []} onDone={refresh} />
                </Paper>
              </Grid.Col>
            ))}
          </Grid>
        )}
      </Card>

      {drawers}
      <CommitmentModal row={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); refresh(); }} />
    </Stack>
  );
}

/** Owner / PC sets or changes a person's promise for this week (a change needs a reason; it is logged). */
function CommitmentModal({ row, onClose, onDone }: { row: Row | null; onClose: () => void; onDone: () => void }) {
  const { t } = useTe();
  const [notDone, setNotDone] = useState<number | string>('');
  const [late, setLate] = useState<number | string>('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!row) return;
    setSaving(true);
    try {
      await TaskEngineService.signCommitment({
        userId: row.userId,
        notDonePct: notDone === '' ? null : Number(notDone),
        latePct: late === '' ? null : Number(late),
        reason: reason.trim() || undefined,
      });
      notifications.show({ color: 'success', message: t('glance.targetSaved', { name: row.name }) });
      setNotDone('');
      setLate('');
      setReason('');
      onDone();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal opened={!!row} onClose={onClose} title={t('glance.targetTitle', { name: row?.name ?? '' })} centered>
      <Stack>
        <Group grow>
          <NumberInput label={t('glance.notDoneInput')} min={0} max={100} value={notDone} onChange={setNotDone} />
          <NumberInput label={t('glance.lateInput')} min={0} max={100} value={late} onChange={setLate} />
        </Group>
        {row?.commitment && (
          <TextInput label={t('glance.reasonLabel')} value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
        )}
        <Button onClick={() => void save()} loading={saving} disabled={notDone === '' && late === ''}>
          {t('common.save')}
        </Button>
      </Stack>
    </Modal>
  );
}
