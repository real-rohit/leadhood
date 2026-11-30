'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  NumberInput,
  SegmentedControl,
  Stack,
  Switch,
  Table,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlayerPause, IconPlayerPlay, IconSparkles } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

type Level = 'watch' | 'approve' | 'auto';

export interface AutopilotSettings {
  level: Level;
  hoursOn: boolean;
  hoursStart: number;
  hoursEnd: number;
  scheduleOn: boolean;
  scheduleEveryMin: number;
  afterBuyCallTask: boolean;
  afterBuyCallMinutes: number;
  afterBuyFillLead: boolean;
  afterBuySuggestOpener: boolean;
  dailyLimit: number;
  usedToday: number;
  leftToday: number;
  autopilot: {
    paused: boolean;
    pauseReason: string | null;
    pausedUntil: string | null;
    withinHours: boolean;
    canAutoBuy: boolean;
  };
}

interface Pick {
  key: string;
  title: string;
  city: string | null;
  state: string | null;
  reason: string | null;
  decidedBy: string;
  orderValue: string | null;
  quantity: string | null;
  gstVerified: boolean;
  postedAgo: string | null;
  createdAt: string;
  approvedAt: string | null;
}

interface Proposal {
  proposal: {
    rules: string;
    states: string[];
    excludeStates: string[];
    includeWords: string[];
    excludeWords: string[];
    minOrderValue: number;
    maxAgeHours: number;
    dailyLimit: number;
    gstOnly: boolean;
    hoursOn: boolean;
    hoursStart: number;
    hoursEnd: number;
  };
  notes: string[];
}

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** The one control for BuyLead buying: level, hours, schedule, pause, AI setup, and the approval list. */
export function AutopilotCard({ canEdit }: { canEdit: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();

  const settingsQ = useQuery({
    queryKey: ['buylead-settings'],
    queryFn: () => api.get<AutopilotSettings>('/indiamart/buyleads/settings'),
    refetchInterval: 60_000,
  });
  const queueQ = useQuery({
    queryKey: ['buylead-queue'],
    queryFn: () => api.get<{ waiting: Pick[]; approved: Pick[] }>('/indiamart/buyleads/queue'),
    refetchInterval: 30_000,
  });
  const s = settingsQ.data;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['buylead-settings'] });
    qc.invalidateQueries({ queryKey: ['buylead-queue'] });
    qc.invalidateQueries({ queryKey: ['buylead-decisions'] });
  };
  const fail = (e: Error) => notifications.show({ color: 'danger', message: e.message });

  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.patch('/indiamart/buyleads/settings', body),
    onSuccess: () => {
      refresh();
      notifications.show({ color: 'primary', message: t('webCaptureAutopilot.saved') });
    },
    onError: fail,
  });
  const pause = useMutation({
    mutationFn: () => api.post('/indiamart/buyleads/autopilot/pause', {}),
    onSuccess: refresh,
    onError: fail,
  });
  const resume = useMutation({
    mutationFn: () => api.post('/indiamart/buyleads/autopilot/resume', {}),
    onSuccess: refresh,
    onError: fail,
  });
  const approve = useMutation({
    mutationFn: (body: { keys?: string[]; all?: boolean; decline?: boolean }) => api.post('/indiamart/buyleads/approve', body),
    onSuccess: refresh,
    onError: fail,
  });

  // Hours and schedule are edited here and saved with one button.
  const [hours, setHours] = useState({ hoursOn: false, hoursStart: 9, hoursEnd: 19, scheduleOn: false, scheduleEveryMin: 15 });
  useEffect(() => {
    if (s)
      setHours({
        hoursOn: s.hoursOn,
        hoursStart: s.hoursStart,
        hoursEnd: s.hoursEnd,
        scheduleOn: s.scheduleOn,
        scheduleEveryMin: s.scheduleEveryMin,
      });
  }, [s?.hoursOn, s?.hoursStart, s?.hoursEnd, s?.scheduleOn, s?.scheduleEveryMin]); // eslint-disable-line react-hooks/exhaustive-deps
  const hoursDirty =
    !!s &&
    (hours.hoursOn !== s.hoursOn ||
      hours.hoursStart !== s.hoursStart ||
      hours.hoursEnd !== s.hoursEnd ||
      hours.scheduleOn !== s.scheduleOn ||
      hours.scheduleEveryMin !== s.scheduleEveryMin);

  // AI setup
  const [words, setWords] = useState('');
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const propose = useMutation({
    mutationFn: () => api.post<Proposal>('/indiamart/buyleads/autopilot/propose', words.trim() ? { rules: words.trim() } : {}),
    onSuccess: setProposal,
    onError: fail,
  });
  const accept = () => {
    if (!proposal) return;
    patch.mutate(proposal.proposal, { onSuccess: () => setProposal(null) });
  };

  if (!s) return <Loader />;
  const ap = s.autopilot;
  const waiting = queueQ.data?.waiting ?? [];
  const approved = queueQ.data?.approved ?? [];

  return (
    <Card withBorder radius="md" p="lg">
      <Group justify="space-between" align="flex-start" mb="xs">
        <div>
          <Title order={4}>{t('webCaptureAutopilot.title')}</Title>
          <Text size="sm" c="dimmed">
            {t('webCaptureAutopilot.intro')}
          </Text>
        </div>
        <Group gap="xs">
          {ap.paused ? (
            <Badge color="danger" variant="filled">
              {t('webCaptureAutopilot.paused')}
            </Badge>
          ) : s.level === 'watch' ? (
            <Badge color="gray">{t('webCaptureAutopilot.statusWatch')}</Badge>
          ) : !ap.withinHours ? (
            <Badge color="warning">{t('webCaptureAutopilot.statusOutside')}</Badge>
          ) : (
            <Badge color="success">{t('webCaptureAutopilot.statusRunning')}</Badge>
          )}
          <Badge variant="light">
            {t('webCaptureAutopilot.today', { used: s.usedToday, limit: s.dailyLimit })}
          </Badge>
        </Group>
      </Group>

      {ap.paused && (
        <Alert color="danger" mb="sm" title={t('webCaptureAutopilot.pausedTitle')}>
          {ap.pauseReason === 'credits'
            ? t('webCaptureAutopilot.reason.credits')
            : ap.pauseReason === 'errors'
              ? t('webCaptureAutopilot.reason.errors')
              : t('webCaptureAutopilot.reason.manual')}
          {canEdit && (
            <Group mt="xs">
              <Button size="xs" leftSection={<IconPlayerPlay size={14} />} loading={resume.isPending} onClick={() => resume.mutate()}>
                {t('webCaptureAutopilot.resume')}
              </Button>
            </Group>
          )}
        </Alert>
      )}

      <Text size="sm" fw={600} mt="sm" mb={4}>
        {t('webCaptureAutopilot.level')}
      </Text>
      <SegmentedControl
        value={s.level}
        disabled={!canEdit || patch.isPending}
        onChange={(v) => patch.mutate({ level: v })}
        data={[
          { value: 'watch', label: t('webCaptureAutopilot.levelWatch') },
          { value: 'approve', label: t('webCaptureAutopilot.levelApprove') },
          { value: 'auto', label: t('webCaptureAutopilot.levelAuto') },
        ]}
      />
      <Text size="xs" c="dimmed" mt={4}>
        {t(`webCaptureAutopilot.levelHelp.${s.level}`)}
      </Text>

      <Stack gap="xs" mt="md">
        <Switch
          checked={hours.hoursOn}
          disabled={!canEdit}
          onChange={(e) => setHours({ ...hours, hoursOn: e.currentTarget.checked })}
          label={t('webCaptureAutopilot.hoursOn')}
          description={t('webCaptureAutopilot.hoursHelp')}
        />
        {hours.hoursOn && (
          <Group>
            <NumberInput
              w={110}
              min={0}
              max={23}
              disabled={!canEdit}
              label={t('webCaptureAutopilot.from')}
              value={hours.hoursStart}
              onChange={(v) => setHours({ ...hours, hoursStart: Number(v) || 0 })}
            />
            <NumberInput
              w={110}
              min={0}
              max={24}
              disabled={!canEdit}
              label={t('webCaptureAutopilot.to')}
              value={hours.hoursEnd}
              onChange={(v) => setHours({ ...hours, hoursEnd: Number(v) || 24 })}
            />
          </Group>
        )}
        <Switch
          checked={hours.scheduleOn}
          disabled={!canEdit}
          onChange={(e) => setHours({ ...hours, scheduleOn: e.currentTarget.checked })}
          label={t('webCaptureAutopilot.scheduleOn')}
          description={t('webCaptureAutopilot.scheduleHelp')}
        />
        {hours.scheduleOn && (
          <NumberInput
            w={200}
            min={5}
            max={240}
            disabled={!canEdit}
            label={t('webCaptureAutopilot.every')}
            value={hours.scheduleEveryMin}
            onChange={(v) => setHours({ ...hours, scheduleEveryMin: Number(v) || 15 })}
          />
        )}
        <Group>
          {canEdit && (
            <Button size="xs" disabled={!hoursDirty} loading={patch.isPending} onClick={() => patch.mutate(hours)}>
              {t('app.save')}
            </Button>
          )}
          {s.level !== 'watch' && !ap.paused && (
            <Button
              size="xs"
              variant="light"
              color="danger"
              leftSection={<IconPlayerPause size={14} />}
              loading={pause.isPending}
              onClick={() => pause.mutate()}
            >
              {t('webCaptureAutopilot.pauseAll')}
            </Button>
          )}
        </Group>
      </Stack>

      <Stack gap="xs" mt="md">
        <Text size="sm" fw={600}>
          {t('webCaptureAutopilot.afterTitle')}
        </Text>
        <Text size="xs" c="dimmed">
          {t('webCaptureAutopilot.afterHelp')}
        </Text>
        <Switch
          checked={s.afterBuyCallTask}
          disabled={!canEdit || patch.isPending}
          onChange={(e) => patch.mutate({ afterBuyCallTask: e.currentTarget.checked })}
          label={t('webCaptureAutopilot.afterCall')}
        />
        {s.afterBuyCallTask && (
          <NumberInput
            w={220}
            min={1}
            max={240}
            disabled={!canEdit}
            label={t('webCaptureAutopilot.afterMinutes')}
            value={s.afterBuyCallMinutes}
            onChange={(v) => v && Number(v) !== s.afterBuyCallMinutes && patch.mutate({ afterBuyCallMinutes: Number(v) })}
          />
        )}
        <Switch
          checked={s.afterBuyFillLead}
          disabled={!canEdit || patch.isPending}
          onChange={(e) => patch.mutate({ afterBuyFillLead: e.currentTarget.checked })}
          label={t('webCaptureAutopilot.afterFill')}
        />
        <Switch
          checked={s.afterBuySuggestOpener}
          disabled={!canEdit || patch.isPending}
          onChange={(e) => patch.mutate({ afterBuySuggestOpener: e.currentTarget.checked })}
          label={t('webCaptureAutopilot.afterOpener')}
          description={t('webCaptureAutopilot.afterOpenerHelp')}
        />
      </Stack>

      {canEdit && (
        <Card withBorder radius="md" mt="md" p="md">
          <Group gap="xs" mb={4}>
            <IconSparkles size={16} />
            <Text fw={600}>{t('webCaptureAutopilot.wizardTitle')}</Text>
          </Group>
          <Text size="xs" c="dimmed" mb="xs">
            {t('webCaptureAutopilot.wizardHelp')}
          </Text>
          <Textarea
            autosize
            minRows={2}
            value={words}
            onChange={(e) => setWords(e.currentTarget.value)}
            placeholder={t('webCaptureAutopilot.wizardPlaceholder')}
          />
          <Button mt="xs" size="xs" loading={propose.isPending} onClick={() => propose.mutate()}>
            {t('webCaptureAutopilot.wizardButton')}
          </Button>
          {proposal && (
            <Stack gap={6} mt="md">
              <Text size="sm" fw={600}>
                {t('webCaptureAutopilot.proposalTitle')}
              </Text>
              <Text size="sm">{proposal.proposal.rules}</Text>
              <Text size="xs" c="dimmed">
                {[
                  proposal.proposal.includeWords.length ? `${t('webCaptureAutopilot.include')}: ${proposal.proposal.includeWords.join(', ')}` : '',
                  proposal.proposal.excludeWords.length ? `${t('webCaptureAutopilot.exclude')}: ${proposal.proposal.excludeWords.join(', ')}` : '',
                  proposal.proposal.states.length ? `${t('webCaptureAutopilot.states')}: ${proposal.proposal.states.join(', ')}` : '',
                  proposal.proposal.excludeStates.length ? `${t('webCaptureAutopilot.neverStates')}: ${proposal.proposal.excludeStates.join(', ')}` : '',
                  proposal.proposal.minOrderValue ? `${t('webCaptureAutopilot.minOrder')}: ₹${proposal.proposal.minOrderValue}` : '',
                  `${t('webCaptureAutopilot.maxAge')}: ${proposal.proposal.maxAgeHours}h`,
                  `${t('webCaptureAutopilot.perDay')}: ${proposal.proposal.dailyLimit}`,
                  proposal.proposal.hoursOn ? `${t('webCaptureAutopilot.hoursShort')}: ${proposal.proposal.hoursStart}:00-${proposal.proposal.hoursEnd}:00` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              {proposal.notes.map((n) => (
                <Text key={n} size="xs" c="dimmed">
                  • {n}
                </Text>
              ))}
              <Group>
                <Button size="xs" loading={patch.isPending} onClick={accept}>
                  {t('webCaptureAutopilot.accept')}
                </Button>
                <Button size="xs" variant="subtle" color="neutral" onClick={() => setProposal(null)}>
                  {t('webCaptureAutopilot.discard')}
                </Button>
              </Group>
            </Stack>
          )}
        </Card>
      )}

      {(waiting.length > 0 || approved.length > 0) && (
        <Stack gap="xs" mt="lg">
          <Group justify="space-between">
            <Text fw={600}>{t('webCaptureAutopilot.waitingTitle', { n: waiting.length })}</Text>
            {waiting.length > 0 && (
              <Group gap="xs">
                <Button size="xs" loading={approve.isPending} onClick={() => approve.mutate({ all: true })}>
                  {t('webCaptureAutopilot.approveAll')}
                </Button>
              </Group>
            )}
          </Group>
          <Text size="xs" c="dimmed">
            {t('webCaptureAutopilot.waitingHelp')}
          </Text>
          {waiting.length > 0 && (
            <Table.ScrollContainer minWidth={560}>
              <Table verticalSpacing="xs">
                <Table.Tbody>
                  {waiting.map((p) => (
                    <Table.Tr key={p.key}>
                      <Table.Td>
                        <Text size="sm" fw={600}>
                          {p.title}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {[p.city, p.state].filter(Boolean).join(', ')}
                          {p.orderValue ? ` · ${p.orderValue}` : ''}
                          {p.quantity ? ` · ${p.quantity}` : ''}
                          {p.postedAgo ? ` · ${p.postedAgo}` : ''}
                        </Text>
                        {p.reason && (
                          <Text size="xs" c="dimmed">
                            {p.reason}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td w={170}>
                        <Group gap={6} wrap="nowrap">
                          <Button size="compact-xs" loading={approve.isPending} onClick={() => approve.mutate({ keys: [p.key] })}>
                            {t('webCaptureAutopilot.approve')}
                          </Button>
                          <Button
                            size="compact-xs"
                            variant="light"
                            color="neutral"
                            onClick={() => approve.mutate({ keys: [p.key], decline: true })}
                          >
                            {t('webCaptureAutopilot.decline')}
                          </Button>
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          )}
          {approved.length > 0 && (
            <Text size="xs" c="dimmed">
              {t('webCaptureAutopilot.approvedLine', { n: approved.length })}: {approved.map((p) => p.title).join(', ')}
              {approved[0]?.approvedAt ? ` (${when(approved[0].approvedAt)})` : ''}
            </Text>
          )}
        </Stack>
      )}
    </Card>
  );
}
