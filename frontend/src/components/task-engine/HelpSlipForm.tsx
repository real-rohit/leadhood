'use client';

import React, { useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Modal,
  Paper,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
  ThemeIcon,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useQuery } from '@tanstack/react-query';
import { TaskEngineService } from '@/services/task-engine.service';
import { memberOptions, useTeamMembers } from './settings/useTaskEngineRefs';
import { useTe } from '@/i18n/task-engine';

/**
 * Help Slip (Phase 2 screen 3): the problem, the doer's own solutions (count from
 * Rules setup), who it goes to, and the doer's last slips. Works for any task.
 */
export function HelpSlipForm({
  task,
  opened,
  onClose,
  onDone,
  fromWhatsapp,
}: {
  task: { id: string; title: string } | null;
  opened: boolean;
  onClose: () => void;
  onDone: () => void;
  /** Opened from a WhatsApp HELP link: fill the problem and category the doer sent. */
  fromWhatsapp?: boolean;
}) {
  const { t } = useTe();
  const isMobile = useMediaQuery('(max-width: 48em)');
  const { data: members } = useTeamMembers();
  const { data: mine, refetch } = useQuery({
    queryKey: ['task-engine-my-help-slips'],
    queryFn: () => TaskEngineService.myHelpSlips(),
    enabled: opened,
  });
  const need = Math.max(mine?.requireSolutions ?? 3, 1);
  const [problem, setProblem] = useState('');
  const [solutions, setSolutions] = useState<string[]>([]);
  const [category, setCategory] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [noIdea, setNoIdea] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!opened) return;
    setProblem('');
    setCategory(null);
    setTo(null);
    setNoIdea(false);
    void refetch();
    if (fromWhatsapp && task) {
      TaskEngineService.helpDraft(task.id)
        .then((d) => {
          if (d.problem) setProblem(d.problem);
          if (d.category) setCategory(d.category);
        })
        .catch(() => undefined);
    }
  }, [opened, task?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setSolutions((s) => Array.from({ length: need }, (_, i) => s[i] ?? '')), [need]);

  // Picking a category pre-fills its solver; the doer may still pick someone else.
  const onCategory = (label: string | null) => {
    setCategory(label);
    const cat = mine?.categories.find((c) => c.label === label);
    if (cat?.solverUserIds.length === 1) setTo(cat.solverUserIds[0]);
  };

  const filled = solutions.filter((s) => s.trim()).length;
  const ready = problem.trim().length >= 3 && (noIdea || filled >= (mine?.requireSolutions ?? 3));
  const send = async () => {
    if (!task) return;
    setSending(true);
    try {
      await TaskEngineService.raiseHelpSlip(task.id, {
        problem: problem.trim(),
        solutions: solutions.map((s) => s.trim()).filter(Boolean),
        category,
        routeToUserId: to,
        noIdea,
      });
      notifications.show({ color: 'success', title: t('slip.sent'), message: task.title });
      onDone();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('assign.notSent'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSending(false);
    }
  };

  const times = mine?.digestTimes ?? [];
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      size="lg"
      title={
        <Stack gap={0}>
          <Text fw={700} size="lg">
            {t('work.helpSlip')}
          </Text>
          <Text size="sm" c="dimmed">
            {t('slip.subtitle', { n: need })}
          </Text>
        </Stack>
      }
    >
      <Stack gap="md">
        <Paper withBorder radius="md" p="sm">
          <Text size="sm">
            <Text span c="dimmed">
              {t('slip.task')}:{' '}
            </Text>
            <Text span fw={700}>
              {task?.title}
            </Text>
          </Text>
        </Paper>

        <Stack gap={6}>
          <Text fw={600}>{t('slip.whatProblem')}</Text>
          <Textarea value={problem} onChange={(e) => setProblem(e.currentTarget.value)} autosize minRows={3} size="md" />
        </Stack>

        {!!mine?.categories.length && (
          <Select
            label={t('slip.about')}
            data={mine.categories.map((c) => c.label)}
            value={category}
            onChange={onCategory}
            placeholder={t('slip.pickCategory')}
            clearable
          />
        )}

        <Stack gap={6}>
          <Text fw={600}>
            {t('slip.yourSolutions', { n: need })}
            {mine?.requireSolutions && !noIdea ? ` (${t('slip.required')})` : ''}
          </Text>
          {mine?.allowNoIdea && (
            <Checkbox
              label={t('slip.noIdea')}
              checked={noIdea}
              onChange={(e) => setNoIdea(e.currentTarget.checked)}
            />
          )}
          {!noIdea && solutions.map((s, i) => (
            <Group key={i} gap="sm" wrap="nowrap">
              <ThemeIcon radius="xl" variant="light" color="primary" size={32}>
                <Text fw={700} size="sm">
                  {i + 1}
                </Text>
              </ThemeIcon>
              <TextInput
                style={{ flex: 1 }}
                size="md"
                value={s}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  setSolutions((list) => list.map((x, j) => (j === i ? v : x)));
                }}
              />
            </Group>
          ))}
        </Stack>

        <Select
          label={t('slip.sendTo')}
          data={memberOptions(members)}
          value={to}
          onChange={setTo}
          placeholder={category ? t('slip.byCategory') : t('slip.byRules')}
          searchable
          clearable
        />

        {!!mine?.slips.length && (
          <Card withBorder radius="md" p="sm">
            <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={6}>
              {t('slip.myLast')}
            </Text>
            <Stack gap={4}>
              {mine.slips.slice(0, 4).map((s) => (
                <Group key={s.id} justify="space-between" wrap="nowrap" gap="sm">
                  <Text size="sm" truncate>
                    {s.problem ?? s.title}
                  </Text>
                  {s.status === 'answered' ? (
                    <Badge color="success" variant="light" style={{ flexShrink: 0 }}>
                      {s.chosen ? t('slip.answeredN', { n: s.chosen }) : t('slip.answered')}
                    </Badge>
                  ) : (
                    <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
                      {s.nextDigest
                        ? t(s.nextDigest.tomorrow ? 'slip.inDigestTomorrow' : 'slip.inDigest', { at: s.nextDigest.at })
                        : t('slip.sentStatus')}
                    </Text>
                  )}
                </Group>
              ))}
            </Stack>
          </Card>
        )}

        <Button size="lg" h={52} color="primary" onClick={() => void send()} loading={sending} disabled={!ready}>
          {t('slip.send')}
        </Button>
        {times.length > 0 && (
          <Text size="xs" c="dimmed" ta="center">
            {t('slip.digestNote', { n: times.length, times: times.join(', ') })}
          </Text>
        )}
      </Stack>
    </Modal>
  );
}

/** Solver side: tick one of the doer's solutions (or write your own) and send. */
export function AnswerHelpSlip({
  slipId,
  solutions,
  onDone,
}: {
  slipId: string;
  solutions: string[];
  onDone: () => void;
}) {
  const { t } = useTe();
  const [chosen, setChosen] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const send = async () => {
    setSaving(true);
    try {
      await TaskEngineService.answerHelpSlip(slipId, { chosen: chosen ?? 0, note: note.trim() || undefined });
      notifications.show({ color: 'success', message: t('slip.answerSent') });
      onDone();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('assign.notSent'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Stack gap={6}>
      {solutions.map((s, i) => (
        <Button
          key={i}
          variant={chosen === i + 1 ? 'light' : 'default'}
          color={chosen === i + 1 ? 'primary' : undefined}
          justify="flex-start"
          h="auto"
          py={8}
          onClick={() => setChosen(chosen === i + 1 ? null : i + 1)}
          styles={{ label: { whiteSpace: 'normal', textAlign: 'left' } }}
        >
          {i + 1}. {s}
        </Button>
      ))}
      {!solutions.length && (
        <Text size="sm" c="warning.6">
          {t('slip.doerNoIdea')}
        </Text>
      )}
      <TextInput
        placeholder={
          chosen ? t('slip.anythingElse') : solutions.length ? t('slip.orWriteOwn') : t('slip.yourAnswer')
        }
        value={note}
        onChange={(e) => setNote(e.currentTarget.value)}
      />
      <Button color="primary" onClick={() => void send()} loading={saving} disabled={!chosen && !note.trim()}>
        {t('slip.sendAnswer')}
      </Button>
    </Stack>
  );
}
