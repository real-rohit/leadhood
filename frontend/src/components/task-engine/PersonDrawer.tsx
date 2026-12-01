'use client';

import React, { useState } from 'react';
import {
  Button,
  Badge,
  Center,
  Divider,
  Drawer,
  Group,
  Loader,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { useMutation, useQuery } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { TaskEngineAdmin } from '@/services/task-engine.service';
import { useTe } from '@/i18n/task-engine';
import { ScorePill, pct } from './ScoreView';
import { kindLabel } from './WorkCard';

const day = (locale: string, iso: string) =>
  new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' });

function Count({ value, label, red }: { value: number; label: string; red?: boolean }) {
  return (
    <Paper withBorder radius="md" p="xs">
      <Text fz={22} fw={800} c={red && value ? 'danger.7' : undefined}>
        {value}
      </Text>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
    </Paper>
  );
}

/**
 * One person's work for the owner / PC (§10): open work now (each opens the task
 * drawer), this week so far, last closed week with its colour, and the 4-week trend.
 */
export function PersonDrawer({
  person,
  onClose,
  onOpenTask,
}: {
  person: { userId: string; name: string | null } | null;
  onClose: () => void;
  onOpenTask: (taskId: string) => void;
}) {
  const { t, locale } = useTe();
  const userId = person?.userId ?? null;
  const work = useQuery({
    queryKey: ['task-engine-work-of', userId],
    queryFn: () => TaskEngineAdmin.workOf(userId!),
    enabled: !!userId,
    retry: false,
  });
  const score = useQuery({
    queryKey: ['task-engine-score-of', userId],
    queryFn: () => TaskEngineAdmin.scoreOf(userId!),
    enabled: !!userId,
    retry: false,
  });
  const w = work.data;
  const s = score.data;
  const settings = useQuery({
    queryKey: ['task-engine-settings'],
    queryFn: () => TaskEngineAdmin.settings(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const [copied, setCopied] = useState(false);
  const remind = useMutation({
    mutationFn: () => TaskEngineAdmin.remindOverdue({ userIds: [userId!], send: true }),
    onSuccess: () => notifications.show({ message: t('person.reminded'), color: 'success' }),
    onError: (e: any) => notifications.show({ message: e?.message || t('common.failed'), color: 'danger' }),
  });
  // "What to tell them": the owner's text (or the built-in one) filled from this person's open work.
  const talk = (() => {
    if (!w) return '';
    const cfg = settings.data?.talkMessage ?? { template: null, targetDivisor: 3, targetMin: 3 };
    const line = (c: (typeof w.tasks)[number]) =>
      `• ${[c.blockNumber, c.title].filter(Boolean).join(' · ')}${c.isLate && c.lateLabel ? ` (${c.lateLabel})` : ''}`;
    const late = w.tasks.filter((c) => c.isLate);
    const todayKey = new Date().toDateString();
    const today = w.tasks.filter((c) => !c.isLate && c.dueAt && new Date(c.dueAt).toDateString() === todayKey);
    const vars: Record<string, string> = {
      name: person?.name ?? '',
      late: String(late.length),
      today: String(today.length),
      lateList: late.slice(0, 12).map(line).join('\n') || '—',
      todayList: today.slice(0, 12).map(line).join('\n') || '—',
      target: String(Math.max(cfg.targetMin, Math.ceil(late.length / Math.max(1, cfg.targetDivisor)))),
    };
    const own = cfg.template?.trim();
    return own ? own.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m) : t('person.talkDefault', vars);
  })();
  const copyTalk = async () => {
    try {
      await navigator.clipboard.writeText(talk);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      notifications.show({ message: t('common.failed'), color: 'danger' });
    }
  };

  return (
    <Drawer
      opened={!!person}
      onClose={onClose}
      position="right"
      size="lg"
      title={<Title order={4}>{t('person.title', { name: person?.name ?? '—' })}</Title>}
    >
      {work.isLoading ? (
        <Center h={200}>
          <Loader />
        </Center>
      ) : work.error || !w ? (
        <Text c="dimmed">{(work.error as any)?.message || t('common.loadFailed')}</Text>
      ) : (
        <Stack gap="md">
          <SimpleGrid cols={4} spacing="xs">
            <Count value={w.counts.late} label={t('person.late')} red />
            <Count value={w.counts.today} label={t('person.today')} />
            <Count value={w.counts.upcoming} label={t('person.upcoming')} />
            <Count value={w.counts.blocked} label={t('board.blocked')} red />
          </SimpleGrid>

          <Paper withBorder radius="md" p="sm">
            <Text size="xs" c="dimmed">
              {t('person.thisWeek')}
            </Text>
            <Group gap="sm" mt={4}>
              <Text size="sm">{t('score.doneOfPlan', { done: w.week.done, plan: w.week.plan })}</Text>
              <ScorePill colour={w.week.colour} value={pct(w.week.notDonePct)} />
              <ScorePill colour={w.week.lateColour} value={pct(w.week.latePct)} />
            </Group>
            {w.counts.helpSlipsOpen > 0 && (
              <Text size="xs" c="warning.7" mt={4}>
                {t('person.slipsOpen', { n: w.counts.helpSlipsOpen })}
              </Text>
            )}
          </Paper>

          {s && (
            <Paper withBorder radius="md" p="sm">
              <Text size="xs" c="dimmed">
                {t('score.lastWeek')} {day(locale, s.week.start)}–{day(locale, s.week.end)}
              </Text>
              <Group gap="sm" mt={4}>
                <Text size="sm">{t('score.doneOfPlan', { done: s.doneInPlan, plan: s.plan })}</Text>
                <ScorePill colour={s.colour} value={pct(s.notDonePct)} />
                <ScorePill colour={s.lateColour} value={pct(s.latePct)} />
              </Group>
              {s.trend.length > 0 && (
                <>
                  <Text size="xs" c="dimmed" mt="xs">
                    {t('person.trend')}
                  </Text>
                  <Group gap={6} mt={4}>
                    {s.trend.map((tr) => (
                      <Stack key={tr.week} gap={0} align="center">
                        <ScorePill colour={tr.colour} value={pct(tr.notDonePct)} />
                        <Text size="xs" c="dimmed">
                          {day(locale, tr.week)}
                        </Text>
                      </Stack>
                    ))}
                  </Group>
                </>
              )}
            </Paper>
          )}

          {w.tasks.length > 0 && (
            <Paper withBorder radius="md" p="sm">
              <Text size="xs" c="dimmed">
                {t('person.talkTitle')}
              </Text>
              <Text size="sm" mt={4} style={{ whiteSpace: 'pre-wrap' }}>
                {talk}
              </Text>
              <Group gap="xs" mt="xs">
                <Button size="xs" variant="light" onClick={copyTalk}>
                  {copied ? t('person.copied') : t('person.copy')}
                </Button>
                {w.counts.late > 0 && (
                  <Button size="xs" variant="subtle" loading={remind.isPending} onClick={() => remind.mutate()}>
                    {t('person.remindNow')}
                  </Button>
                )}
              </Group>
            </Paper>
          )}

          <Divider label={t('person.open')} labelPosition="left" />
          {!w.tasks.length ? (
            <Text size="sm" c="dimmed">
              {t('person.none')}
            </Text>
          ) : (
            <Stack gap={6}>
              {w.tasks.map((c) => (
                <UnstyledButton key={c.id} onClick={() => onOpenTask(c.id)}>
                  <Paper
                    withBorder
                    radius="md"
                    p="xs"
                    style={c.isLate ? { borderColor: 'var(--mantine-color-danger-6)' } : undefined}
                  >
                    <Group justify="space-between" wrap="nowrap" gap="xs">
                      <Stack gap={0} style={{ minWidth: 0 }}>
                        <Text size="sm" fw={600} lineClamp={2}>
                          {c.blockNumber ? `${c.blockNumber} · ` : ''}
                          {c.title}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {[kindLabel(t, c.kind), c.dueAt ? day(locale, c.dueAt) : t('work.noDeadline'), c.givenBy ? t('work.givenBy', { name: c.givenBy }) : null]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                      </Stack>
                      {c.status === 'blocked' ? (
                        <Badge color="warning" size="sm" style={{ flexShrink: 0 }}>
                          {t('work.blocked')}
                        </Badge>
                      ) : c.isLate && c.lateLabel ? (
                        <Badge color="danger" size="sm" style={{ flexShrink: 0 }}>
                          {c.lateLabel}
                        </Badge>
                      ) : null}
                    </Group>
                  </Paper>
                </UnstyledButton>
              ))}
            </Stack>
          )}
        </Stack>
      )}
    </Drawer>
  );
}
