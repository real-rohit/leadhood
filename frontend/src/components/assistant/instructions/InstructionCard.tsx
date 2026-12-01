'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ActionIcon, Avatar, Badge, Box, Button, Group, Menu, Progress, Stack, Text, Tooltip } from '@mantine/core';
import {
  IconArchive,
  IconArrowBackUp,
  IconCalendarRepeat,
  IconChecks,
  IconCopy,
  IconDotsVertical,
  IconEye,
  IconFlag,
  IconListDetails,
  IconMessage,
  IconPencil,
  IconPlayerPause,
  IconPlayerPlay,
  IconReport,
  IconUserCheck,
  IconUsers,
  IconZzz,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT, type AppKey } from '@/i18n/app';
import {
  ASSISTANT_KEYS,
  AssistantService,
  type AssistantAudience,
  type DirectiveAdmin,
  type DirectiveStatus,
  type DirectiveStatusView,
} from '@/services/assistant.service';
import { knownLead } from '../leadPicks';
import { VoicePlayer } from '../VoiceNote';
import { DirectiveProgressBar } from '../AssistantBlocks';
import { RestateCard } from './RestateCard';

const ROLE_LABEL: Record<string, AppKey> = {
  owner: 'webAgent.role.owner',
  admin: 'webAgent.role.admin',
  manager: 'webAgent.role.manager',
  agent: 'webAgent.role.agent',
};

export const STATUS_KEY: Record<DirectiveStatusView, AppKey> = {
  active: 'webAgent.instructions.status.active',
  paused: 'webAgent.instructions.status.paused',
  snoozed: 'webAgent.instructions.status.snoozed',
  done: 'webAgent.instructions.status.done',
  archived: 'webAgent.instructions.status.archived',
  expired: 'webAgent.instructions.status.expired',
};
const STATUS_COLOR: Record<DirectiveStatusView, string> = {
  active: 'success',
  paused: 'neutral',
  snoozed: 'info',
  done: 'success',
  archived: 'neutral',
  expired: 'warning',
};

export function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || '?'
  );
}

export function AudienceText({ d, audience }: { d: DirectiveAdmin; audience?: AssistantAudience }) {
  const { t } = useT();
  const a = d.audience;
  if (!a || a.all) return <>{t('webAgent.composer.everyone')}</>;
  const parts: string[] = [];
  if (a.userIds?.length) {
    const names = a.userIds.map((id) => audience?.members.find((m) => m.id === id)?.name).filter(Boolean) as string[];
    parts.push(names.length ? names.join(', ') : t('webAgent.directives.nMembers', { n: a.userIds.length }));
  }
  if (a.teamIds?.length) {
    const names = a.teamIds.map((id) => audience?.teams.find((tm) => tm.id === id)?.name).filter(Boolean) as string[];
    parts.push(names.length ? names.join(', ') : t('webAgent.directives.nTeams', { n: a.teamIds.length }));
  }
  if (a.roles?.length) parts.push(a.roles.map((r) => (ROLE_LABEL[r] ? t(ROLE_LABEL[r]) : r)).join(', '));
  return <>{parts.join(' · ')}</>;
}

function LeadNames({ d }: { d: DirectiveAdmin }) {
  const { t } = useT();
  const ids = d.leadIds ?? [];
  const fromServer = new Map((d.leads ?? []).map((l) => [l.id, l.name]));
  const names = ids.map((id) => fromServer.get(id) ?? knownLead(id)?.name).filter((n): n is string => Boolean(n));
  const shown = names.slice(0, 5);
  const more = ids.length - shown.length;
  return (
    <Group gap={4} wrap="wrap" style={{ minWidth: 0 }}>
      <IconUserCheck size={13} color="var(--color-text-muted)" />
      {shown.length ? (
        shown.map((name, i) => (
          <Badge key={`${name}-${i}`} size="xs" variant="light" color="primary" tt="none">
            {name}
          </Badge>
        ))
      ) : (
        <Text size="xs" c="dimmed">
          {t('webAgent.directive.leadCount', { n: ids.length })}
        </Text>
      )}
      {shown.length && more > 0 ? (
        <Text size="xs" c="dimmed">
          {t('webAgent.directives.moreLeads', { n: more })}
        </Text>
      ) : null}
    </Group>
  );
}

/** Per-member avatars with seen / done ticks (tooltip = name · counts). */
export function MemberAvatars({ d }: { d: DirectiveAdmin }) {
  const { t } = useT();
  const rows = d.perMember ?? d.reads.map((r) => ({ ...r, touched: 0, total: 0, calls: 0, messages: 0, stageMoves: 0, done: !!r.doneAt }));
  if (!rows.length) return null;
  return (
    <Tooltip.Group openDelay={150} closeDelay={80}>
      <Avatar.Group spacing="xs">
        {rows.slice(0, 10).map((m) => (
          <Tooltip
            key={m.userId}
            withArrow
            label={[
              m.name,
              m.done ? t('webAgent.directives.done') : m.seenAt ? t('webAgent.directives.seen') : t('webAgent.directives.notSeen'),
              m.total ? t('webAgent.instructions.touchedOf', { touched: m.touched, total: m.total }) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          >
            <Avatar size={26} radius="xl" color={m.done ? 'success' : m.seenAt ? 'info' : 'neutral'} variant={m.seenAt || m.done ? 'filled' : 'light'}>
              {initials(m.name)}
            </Avatar>
          </Tooltip>
        ))}
        {rows.length > 10 ? (
          <Avatar size={26} radius="xl" color="neutral" variant="light">
            +{rows.length - 10}
          </Avatar>
        ) : null}
      </Avatar.Group>
    </Tooltip.Group>
  );
}

export function StatusPill({ view }: { view: DirectiveStatusView }) {
  const { t } = useT();
  return (
    <Badge size="xs" color={STATUS_COLOR[view]} variant="light">
      {t(STATUS_KEY[view])}
    </Badge>
  );
}

export function InstructionCard({
  d,
  index,
  audience,
  onEdit,
  onOpen,
  onChanged,
}: {
  d: DirectiveAdmin;
  index: number;
  audience?: AssistantAudience;
  onEdit: () => void;
  onOpen: () => void;
  onChanged?: (d: DirectiveAdmin) => void;
}) {
  const { t, locale } = useT();
  const queryClient = useQueryClient();
  const [working, setWorking] = useState(false);
  const view: DirectiveStatusView = d.statusView ?? d.status;
  const editable = d.editable !== false;
  const done = d.reads.filter((r) => r.doneAt).length;
  const seen = d.reads.filter((r) => r.seenAt && !r.doneAt).length;
  const reach = Math.max(d.reach, d.reads.length);
  const fmt = (iso: string) => new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  const act = async (fn: () => Promise<unknown>, message: string) => {
    setWorking(true);
    try {
      const res = await fn();
      if (res && typeof res === 'object' && 'id' in (res as Record<string, unknown>)) onChanged?.(res as DirectiveAdmin);
      void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.directives });
      notifications.show({ color: 'neutral', message, autoClose: 2500 });
    } catch (err) {
      notifications.show({ color: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setWorking(false);
    }
  };
  const setStatus = (status: DirectiveStatus, extra?: { snoozedUntil?: string }) =>
    act(
      () => (status === 'archived' ? AssistantService.archiveDirective(d.id) : AssistantService.updateDirective(d.id, { status, ...extra })),
      status === 'archived' ? t('webAgent.directives.archived') : t('webAgent.instructions.statusSaved'),
    );
  const snoozeUntil = (hours: number | 'tomorrow') => {
    const dt = new Date();
    if (hours === 'tomorrow') {
      dt.setDate(dt.getDate() + 1);
      dt.setHours(9, 0, 0, 0);
    } else dt.setTime(dt.getTime() + hours * 3_600_000);
    return dt.toISOString();
  };

  return (
    <div className="vq-card vq-card--directive vq-rise" style={{ ['--vq-i' as string]: Math.min(index, 6) }}>
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Group gap={6} mb={4} wrap="wrap">
            <Text size="xs" c="dimmed" fw={600}>
              {t('webAgent.directive.said', { name: d.createdByName })} · {fmt(d.createdAt)}
            </Text>
            <StatusPill view={view} />
            {!editable ? (
              <Badge size="xs" variant="outline" color="neutral" tt="none">
                {t('webAgent.instructions.fromName', { name: d.fromName ?? d.createdByName })}
              </Badge>
            ) : null}
            {d.priorityLevel && d.priorityLevel !== 'normal' ? (
              <Badge size="xs" color={d.priorityLevel === 'urgent' ? 'danger' : 'warning'} variant="light" leftSection={<IconFlag size={10} />}>
                {t(d.priorityLevel === 'urgent' ? 'webAgent.instructions.priority.urgent' : 'webAgent.instructions.priority.high')}
              </Badge>
            ) : null}
            {d.schedule && d.schedule !== 'once' ? (
              <Badge size="xs" color="info" variant="light" leftSection={<IconCalendarRepeat size={10} />}>
                {d.schedule === 'daily'
                  ? `${t('webAgent.instructions.schedule.daily')}${d.scheduleTime ? ` · ${d.scheduleTime}` : ''}`
                  : t('webAgent.instructions.schedule.until_done')}
              </Badge>
            ) : null}
            {d.scope?.kind === 'segment' ? (
              <Badge size="xs" color="neutral" variant="light">
                {t('webAgent.instructions.scope.segment')}
              </Badge>
            ) : null}
          </Group>
          <Text fw={600} style={{ whiteSpace: 'pre-wrap' }} component="button" ta="left" onClick={onOpen} className="vq-linkish">
            {d.text}
          </Text>
          {d.voiceUrl ? (
            <Box mt={8} maw={420}>
              <VoicePlayer url={d.voiceUrl} seconds={d.voiceSeconds} seed={d.id} label={t('webAgent.voiceNote.of', { name: d.createdByName })} />
            </Box>
          ) : null}
          <Group gap={12} mt={6} wrap="wrap">
            <Group gap={4}>
              <IconUsers size={13} color="var(--color-text-muted)" />
              <Text size="xs" c="dimmed">
                <AudienceText d={d} audience={audience} />
              </Text>
            </Group>
            {d.leadIds?.length ? <LeadNames d={d} /> : null}
            <Text size="xs" c="dimmed">
              {d.expiresAt ? t('webAgent.directives.until', { date: fmt(d.expiresAt) }) : t('webAgent.composer.noEnd')}
            </Text>
            {view === 'snoozed' && d.snoozedUntil ? (
              <Text size="xs" c="dimmed">
                {t('webAgent.instructions.snoozeUntil')} {fmt(d.snoozedUntil)}
              </Text>
            ) : null}
          </Group>
        </Box>
        <Menu position="bottom-end" withinPortal shadow="md">
          <Menu.Target>
            <ActionIcon variant="subtle" color="neutral" loading={working} aria-label={t('webAgent.common.more')}>
              <IconDotsVertical size={16} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconListDetails size={14} />} onClick={onOpen}>
              {t('webAgent.instructions.detail')}
            </Menu.Item>
            <Menu.Item leftSection={<IconReport size={14} />} onClick={() => void act(() => AssistantService.reportDirective(d.id), t('webAgent.instructions.reportBuilt'))}>
              {t('webAgent.instructions.reportNow')}
            </Menu.Item>
            {editable ? (
              <>
                <Menu.Divider />
                <Menu.Item leftSection={<IconPencil size={14} />} onClick={onEdit}>
                  {t('webAgent.directives.edit')}
                </Menu.Item>
                {view === 'active' ? (
                  <>
                    <Menu.Item leftSection={<IconPlayerPause size={14} />} onClick={() => void setStatus('paused')}>
                      {t('webAgent.instructions.pause')}
                    </Menu.Item>
                    <Menu.Item leftSection={<IconZzz size={14} />} onClick={() => void setStatus('snoozed', { snoozedUntil: snoozeUntil(3) })}>
                      {t('webAgent.instructions.snooze')} · {t('webAgent.instructions.snoozeHours', { n: 3 })}
                    </Menu.Item>
                    <Menu.Item leftSection={<IconZzz size={14} />} onClick={() => void setStatus('snoozed', { snoozedUntil: snoozeUntil('tomorrow') })}>
                      {t('webAgent.instructions.snooze')} · {t('webAgent.instructions.snoozeTomorrow')}
                    </Menu.Item>
                    <Menu.Item leftSection={<IconChecks size={14} />} onClick={() => void setStatus('done')}>
                      {t('webAgent.instructions.markDone')}
                    </Menu.Item>
                  </>
                ) : view === 'paused' || view === 'snoozed' ? (
                  <Menu.Item leftSection={<IconPlayerPlay size={14} />} onClick={() => void setStatus('active')}>
                    {t('webAgent.instructions.resume')}
                  </Menu.Item>
                ) : null}
                <Menu.Item leftSection={<IconCopy size={14} />} onClick={() => void act(() => AssistantService.duplicateDirective(d.id), t('webAgent.instructions.duplicated'))}>
                  {t('webAgent.instructions.duplicate')}
                </Menu.Item>
                {view === 'archived' ? (
                  <Menu.Item leftSection={<IconArrowBackUp size={14} />} onClick={() => void setStatus('active')}>
                    {t('webAgent.directives.restore')}
                  </Menu.Item>
                ) : (
                  <Menu.Item color="danger" leftSection={<IconArchive size={14} />} onClick={() => void setStatus('archived')}>
                    {t('webAgent.instructions.archive')}
                  </Menu.Item>
                )}
              </>
            ) : (
              <Menu.Item leftSection={<IconMessage size={14} />} onClick={onOpen}>
                {t('webAgent.instructions.addNote')}
              </Menu.Item>
            )}
          </Menu.Dropdown>
        </Menu>
      </Group>

      {d.restatement && (editable ? !d.confirmedAt || d.pendingAssign : false) ? (
        <Box mt="sm">
          <RestateCard
            directiveId={d.id}
            restatement={d.restatement}
            confirmed={Boolean(d.confirmedAt)}
            editable={editable}
            pendingAssign={d.pendingAssign}
            onFix={onEdit}
            onChanged={(next) => {
              onChanged?.(next);
              void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.directives });
            }}
            compact
          />
        </Box>
      ) : null}

      <Stack gap={6} mt="sm">
        <Group gap={8} wrap="nowrap">
          <Text size="xs" fw={700} w={70}>
            {t('webAgent.directives.reach', { n: reach })}
          </Text>
          <Progress.Root size="md" radius="xl" style={{ flex: 1 }}>
            <Tooltip label={t('webAgent.directives.doneN', { n: done })}>
              <Progress.Section value={reach ? (done / reach) * 100 : 0} color="success" />
            </Tooltip>
            <Tooltip label={t('webAgent.directives.seenN', { n: seen })}>
              <Progress.Section value={reach ? (seen / reach) * 100 : 0} color="info" />
            </Tooltip>
          </Progress.Root>
          <Group gap={8} wrap="nowrap">
            <Group gap={2}>
              <IconChecks size={13} color="var(--color-status-success-fg)" />
              <Text size="xs">{done}</Text>
            </Group>
            <Group gap={2}>
              <IconEye size={13} color="var(--color-status-info-fg)" />
              <Text size="xs">{seen}</Text>
            </Group>
          </Group>
        </Group>
        <DirectiveProgressBar progress={d.progress} />
        <Group justify="space-between" wrap="nowrap">
          <MemberAvatars d={d} />
          {d.report?.at ? (
            <Button size="compact-xs" variant="subtle" color="neutral" onClick={onOpen}>
              {t('webAgent.instructions.lastReport')} · {fmt(d.report.at)}
            </Button>
          ) : null}
        </Group>
      </Stack>
    </div>
  );
}
