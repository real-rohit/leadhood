'use client';

import React, { useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Paper,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TaskEngineService,
  type ScoreColour,
  type WorkKind,
} from '@/services/task-engine.service';
import { useTe, type TeKey } from '@/i18n/task-engine';

/** Theme color for a red / yellow / green score (the score itself is data). */
export const SCORE_COLOUR_TONE: Record<ScoreColour, string> = { green: 'success', yellow: 'caution', red: 'danger' };
const PILL = SCORE_COLOUR_TONE;

export const pct = (v: number | null | undefined) =>
  v == null ? '—' : v === 0 ? '0%' : `−${Math.abs(v)}%`;
const day = (locale: string, key: string) =>
  new Date(`${key}T00:00:00`).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
  });

export function ScorePill({
  colour,
  value,
}: {
  colour: ScoreColour | null;
  value?: string;
}) {
  const { t } = useTe();
  if (!colour) return null;
  return (
    <Badge
      color={PILL[colour]}
      variant={colour === 'green' ? 'light' : 'filled'}
      radius="xl"
    >
      {value ? `${value} ` : ''}
      {t(`colour.${colour}` as TeKey)}
    </Badge>
  );
}

/**
 * Mera scoreboard (Phase 2 screen 4): last closed week's % kaam nahi hua and % late
 * with their colour, by kind, the last 4 weeks, and the Monday promise.
 */
export function ScoreView() {
  const queryClient = useQueryClient();
  const { t, locale } = useTe();
  const { data, isLoading, error } = useQuery({
    queryKey: ['task-engine-score-me'],
    queryFn: () => TaskEngineService.scoreMe(),
  });
  const [late, setLate] = useState('');
  const [saving, setSaving] = useState(false);

  if (isLoading) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (error || !data) {
    return (
      <Text c="dimmed" ta="center" py="lg">
        {(error as any)?.message || t('common.loadFailed')}
      </Text>
    );
  }

  const sign = async () => {
    setSaving(true);
    try {
      await TaskEngineService.signCommitment({
        latePct: Number(late.replace(/[^\d]/g, '')),
      });
      notifications.show({ color: 'success', message: t('score.signedToast') });
      void queryClient.invalidateQueries({
        queryKey: ['task-engine-score-me'],
      });
    } catch (err: any) {
      notifications.show({
        color: 'danger',
        title: t('score.signFailed'),
        message: err?.message || t('common.tryAgain'),
      });
    } finally {
      setSaving(false);
    }
  };

  const maxAbs = Math.max(
    10,
    ...data.trend.map((w) => Math.abs(w.notDonePct ?? 0)),
  );
  const promised = data.promised;
  const signed = data.commitment.signed;

  return (
    <Stack gap="md">
      <Stack gap={0}>
        <Title order={3}>{t('score.title')}</Title>
        <Text size="sm" c="dimmed">
          {t('score.lastWeek')} · {day(locale, data.week.start)}–{day(locale, data.week.end)}
        </Text>
      </Stack>

      <SimpleGrid cols={2} spacing="sm">
        <Paper withBorder radius="lg" p="md">
          <Text size="xs" fw={700} c="dimmed" tt="uppercase">
            {t('score.pctNotDoneLong')}
          </Text>
          <Text fz={34} fw={800} lh={1.1}>
            {pct(data.notDonePct)}
          </Text>
          <ScorePill colour={data.colour} />
          <Text size="sm" c="dimmed" mt={4}>
            {t('score.doneOfPlan', { done: data.doneInPlan, plan: data.plan })}
          </Text>
        </Paper>
        <Paper withBorder radius="lg" p="md">
          <Text size="xs" fw={700} c="dimmed" tt="uppercase">
            {t('score.pctLateLong')}
          </Text>
          <Text fz={34} fw={800} lh={1.1}>
            {pct(data.latePct)}
          </Text>
          <ScorePill colour={data.lateColour} />
          <Text size="sm" c="dimmed" mt={4}>
            {t('score.lateOfDone', { late: data.late, done: data.done })}
          </Text>
        </Paper>
      </SimpleGrid>

      <Card withBorder radius="lg" p="md">
        <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb="xs">
          {t('score.byKind')}
        </Text>
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('score.colType')}</Table.Th>
              <Table.Th ta="right">{t('score.colPlan')}</Table.Th>
              <Table.Th ta="right">{t('score.colDone')}</Table.Th>
              <Table.Th ta="right">{t('followUp.colLate')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {/* Lead always shows (Ranveer, 15 Oct); other kinds only when there was work. */}
            {data.byKind
              .filter((k) => k.kind === 'lead' || k.plan || k.done)
              .map((k) => (
                <Table.Tr key={k.kind}>
                  <Table.Td>{t(`score.kind.${k.kind as WorkKind}` as TeKey)}</Table.Td>
                  <Table.Td ta="right" ff="monospace">
                    {k.plan}
                  </Table.Td>
                  <Table.Td ta="right" ff="monospace">
                    {k.done}
                  </Table.Td>
                  <Table.Td ta="right" ff="monospace">
                    {k.late}
                  </Table.Td>
                </Table.Tr>
              ))}
          </Table.Tbody>
        </Table>
      </Card>

      <Card withBorder radius="lg" p="md">
        <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb="md">
          {t('score.trendTitle')}
        </Text>
        <Group grow align="flex-end" h={150} wrap="nowrap">
          {data.trend.map((w) => (
            <Stack
              key={w.week}
              gap={4}
              align="center"
              justify="flex-end"
              h="100%"
            >
              <Text size="sm" ff="monospace">
                {pct(w.notDonePct)}
              </Text>
              <Box
                w="100%"
                h={`${Math.max(4, (Math.abs(w.notDonePct ?? 0) / maxAbs) * 100)}px`}
                bg={w.colour ? `${PILL[w.colour]}.6` : 'neutral.5'}
                style={{ borderRadius: 8 }}
              />
              <Text size="xs" c="dimmed">
                {day(locale, w.week)}
              </Text>
            </Stack>
          ))}
        </Group>
      </Card>

      <Paper radius="lg" p="md" bg="var(--mantine-color-primary-light)">
        <Title order={4} mb={6}>
          {t('score.monday')}
        </Title>
        {promised && (
          <Text size="sm" mb={6}>
            {promised.notDonePct != null &&
              `${t(promised.keptNotDone ? 'score.promisedNotDoneKept' : 'score.promisedNotDoneMissed', { v: pct(promised.notDonePct) })} `}
            {promised.latePct != null &&
              `${t(promised.keptLate ? 'score.promisedLateKept' : 'score.promisedLateMissed', { v: pct(promised.latePct) })} `}
            {t('score.lateNow', { v: pct(data.latePct) })}
          </Text>
        )}
        {signed ? (
          <Text size="sm" fw={600}>
            {t('score.thisWeekTarget')}{' '}
            {signed.latePct != null ? t('score.lateValue', { v: pct(signed.latePct) }) : ''}
            {signed.notDonePct != null
              ? ` · ${t('score.notDoneValue', { v: pct(signed.notDonePct) })}`
              : ''}{' '}
            · {t('score.signed')}
            {data.commitment.locked ? ` (${t('score.lockedNote')})` : ''}
          </Text>
        ) : (
          <>
            <Text size="sm" fw={600} mb={6}>
              {t('score.askLate')}
            </Text>
            <Group wrap="nowrap">
              <TextInput
                w={110}
                size="md"
                placeholder="−5%"
                value={late}
                onChange={(e) => setLate(e.currentTarget.value)}
                inputMode="numeric"
              />
              <Button
                size="md"
                color="primary"
                onClick={() => void sign()}
                loading={saving}
                disabled={!late.replace(/[^\d]/g, '')}
                style={{ flex: 1 }}
              >
                {t('score.commit')}
              </Button>
            </Group>
          </>
        )}
      </Paper>
    </Stack>
  );
}
