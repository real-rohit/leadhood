'use client';

import '@/components/assistant/brain/brain.css';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Anchor,
  Badge,
  Button,
  Group,
  Loader,
  Stack,
  Switch,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import {
  IconAdjustments,
  IconBell,
  IconBook,
  IconBrain,
  IconCalendarTime,
  IconFileReport,
  IconLayoutList,
  IconListCheck,
  IconListDetails,
  IconMessageCircle,
  IconNews,
  IconSearch,
  IconSettings,
  IconSparkles,
  IconUserPlus,
} from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { EmployeeAvatar } from '@/components/assistant/employees/EmployeeAvatar';
import { daysLeft } from '@/components/assistant/employees/v2/v2Util';
import { SchedulesTab } from '@/components/assistant/brain/SchedulesTab';
import { useCanCustomizeBrief } from '@/components/assistant/brief/BriefCustomizeModal';
import {
  BRAIN_MEMORY_HREF,
  BRAIN_RULES_HREF,
  INSTRUCTIONS_HREF,
} from '@/components/assistant/Hero';
import {
  capAreaKey,
  capPromptKey,
  capTitleKey,
  capabilityGroups,
} from './capabilities';
import { CHIP_COLOR, employeeChip } from './employeeChip';
import type { useEmployeesAccess } from './useEmployeesAccess';

export const AI_EMPLOYEES_HREF =
  '/dashboard/settings/organization/ai-employees';
const BRAIN_SCHEDULES_HREF = '/dashboard/agent/brain?tab=schedules';

export type VoiceControls = {
  ttsSupported: boolean;
  sttSupported: boolean;
  speakerOn: boolean;
  conversation: boolean;
  onToggleSpeaker: () => void;
  onToggleConversation: () => void;
};

function Group2({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="vq-side__group" aria-label={title}>
      <span className="vq-side__group-title">{title}</span>
      {children}
    </section>
  );
}

/* ---------- Agent settings: Morning Brief, voice, Agent Watch, nudges ---------- */

export function SettingsSection({
  voice,
  refreshingEdition,
  onRefreshEdition,
  onCustomizeBrief,
  onWatchSettings,
  onNudges,
  onAlertsOn,
}: {
  voice: VoiceControls;
  refreshingEdition: boolean;
  onRefreshEdition: () => void;
  onCustomizeBrief: () => void;
  /** Owner / admin: the org-wide Agent Watch settings; null hides the button. */
  onWatchSettings: (() => void) | null;
  onNudges: () => void;
  /** Browser alerts not asked yet: null hides the button. */
  onAlertsOn: (() => void) | null;
}) {
  const { t } = useT();
  const canCustomize = useCanCustomizeBrief();
  return (
    <>
      <Group2 title={t('webAgentPanel.settings.brief')}>
        {canCustomize ? (
          <Button
            variant="light"
            justify="flex-start"
            leftSection={<IconLayoutList size={16} />}
            onClick={onCustomizeBrief}
          >
            {t('webAgentPanel.settings.briefEdit')}
          </Button>
        ) : (
          <Text size="xs" c="dimmed">
            {t('webAgentPanel.settings.briefLocked')}
          </Text>
        )}
        <Button
          variant="default"
          justify="flex-start"
          leftSection={<IconNews size={16} />}
          loading={refreshingEdition}
          onClick={onRefreshEdition}
        >
          {t('webAgent.edition.refresh')}
        </Button>
      </Group2>

      <Group2 title={t('webAgentPanel.settings.voice')}>
        {voice.ttsSupported ? (
          <Switch
            checked={voice.speakerOn}
            onChange={voice.onToggleSpeaker}
            label={t('webAgentPanel.settings.speaker')}
          />
        ) : null}
        {voice.ttsSupported && voice.sttSupported ? (
          <Switch
            checked={voice.conversation}
            onChange={voice.onToggleConversation}
            label={t('webAgentPanel.settings.conversation')}
            description={t('webAgentPanel.settings.conversationHelp')}
          />
        ) : null}
        {!voice.ttsSupported && !voice.sttSupported ? (
          <Text size="xs" c="dimmed">
            {t('webAgentPanel.settings.noVoice')}
          </Text>
        ) : null}
      </Group2>

      <Group2 title={t('webAgentPanel.settings.watch')}>
        {onWatchSettings ? (
          <>
            <Button
              variant="light"
              justify="flex-start"
              leftSection={<IconAdjustments size={16} />}
              onClick={onWatchSettings}
            >
              {t('webAgentPanel.settings.watchEdit')}
            </Button>
            <Text size="xs" c="dimmed">
              {t('webAgentPanel.settings.watchHelp')}
            </Text>
          </>
        ) : null}
        <Button
          variant="default"
          justify="flex-start"
          leftSection={<IconCalendarTime size={16} />}
          onClick={onNudges}
        >
          {t('webAgentPanel.settings.nudgesMine')}
        </Button>
        {onAlertsOn ? (
          <Button
            variant="default"
            justify="flex-start"
            leftSection={<IconBell size={16} />}
            onClick={onAlertsOn}
          >
            {t('webAgentPanel.settings.alerts')}
          </Button>
        ) : null}
      </Group2>

      <Group2 title={t('webAgentPanel.settings.more')}>
        <Button
          component={Link}
          href={INSTRUCTIONS_HREF}
          variant="subtle"
          justify="flex-start"
          leftSection={<IconListDetails size={16} />}
        >
          {t('webAgent.menu.instructions')}
        </Button>
        <Button
          component={Link}
          href={BRAIN_MEMORY_HREF}
          variant="subtle"
          justify="flex-start"
          leftSection={<IconBrain size={16} />}
        >
          {t('webAgent.menu.brain')}
        </Button>
        <Button
          component={Link}
          href={BRAIN_RULES_HREF}
          variant="subtle"
          justify="flex-start"
          leftSection={<IconListCheck size={16} />}
        >
          {t('webAgent.menu.myRules')}
        </Button>
      </Group2>
    </>
  );
}

/* ---------- Schedules (the member's own, from AI Brain) ---------- */

export function SchedulesSection() {
  const { t } = useT();
  const me = useAuthStore((s) => s.userProfile?.id ?? '');
  if (!me) return null;
  return (
    <>
      <SchedulesTab userId={me} />
      <Anchor component={Link} href={BRAIN_SCHEDULES_HREF} size="sm">
        {t('webAgentPanel.schedules.openBrain')}
      </Anchor>
    </>
  );
}

/* ---------- What can the agent do? ---------- */

export function CapabilitiesSection({
  canDirect,
  isOwner,
  canHire,
  onTry,
}: {
  canDirect: boolean;
  isOwner: boolean;
  canHire: boolean;
  onTry: (prompt: string) => void;
}) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return capabilityGroups({ canDirect, isOwner, canHire })
      .map((g) => ({
        ...g,
        items: needle
          ? g.items.filter((c) =>
              `${t(capTitleKey(c) as AppKey)} ${t(capPromptKey(c) as AppKey)} ${t(capAreaKey(g.area) as AppKey)}`
                .toLowerCase()
                .includes(needle),
            )
          : g.items,
      }))
      .filter((g) => g.items.length);
  }, [q, canDirect, isOwner, canHire, t]);
  return (
    <>
      <Text size="xs" c="dimmed">
        {t('webAgentPanel.cap.help')}
      </Text>
      <TextInput
        size="sm"
        leftSection={<IconSearch size={14} />}
        placeholder={t('webAgentPanel.cap.search')}
        aria-label={t('webAgentPanel.cap.search')}
        value={q}
        onChange={(e) => setQ(e.currentTarget.value)}
      />
      {!groups.length ? (
        <Text size="sm" c="dimmed">
          {t('webAgentPanel.cap.none')}
        </Text>
      ) : null}
      {groups.map((g) => (
        <Group2 key={g.area} title={t(capAreaKey(g.area) as AppKey)}>
          {g.items.map((c) => {
            const prompt = t(capPromptKey(c) as AppKey);
            return (
              <div key={c.key} className="vq-side__cap">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Text size="sm" fw={600}>
                    {t(capTitleKey(c) as AppKey)}
                  </Text>
                  <Text size="xs" c="dimmed">
                    “{prompt.trim()}”
                  </Text>
                </div>
                <Button
                  size="compact-xs"
                  variant="light"
                  leftSection={<IconSparkles size={12} />}
                  onClick={() => onTry(prompt)}
                  aria-label={`${t('webAgentPanel.cap.try')}: ${t(capTitleKey(c) as AppKey)}`}
                >
                  {t('webAgentPanel.cap.try')}
                </Button>
              </div>
            );
          })}
        </Group2>
      ))}
    </>
  );
}

/* ---------- AI Employees ---------- */

export function EmployeesSection({
  access,
  onHire,
  onOpenEmployee,
  onOpenThread,
  onDigest,
  onApprovals,
}: {
  access: ReturnType<typeof useEmployeesAccess>;
  onHire: () => void;
  onOpenEmployee: (id: string, tab: 'powers' | 'diary') => void;
  onOpenThread: (id: string) => void;
  onDigest: () => void;
  onApprovals: () => void;
}) {
  const { t } = useT();
  const me = useAuthStore((s) => s.userProfile?.id ?? '');
  const chipLabel = (chip: ReturnType<typeof employeeChip>) =>
    t(`webAgentPanel.emp.status.${chip}` as AppKey);

  return (
    <>
      {access.canManage ? (
        <Stack gap={6}>
          <Button leftSection={<IconUserPlus size={16} />} onClick={onHire}>
            {t('webAgentPanel.emp.hire')}
          </Button>
          <Button
            variant="light"
            justify="flex-start"
            leftSection={<IconFileReport size={16} />}
            onClick={onDigest}
          >
            {t('webAgentPanel.emp.digest')}
          </Button>
          <Button
            variant="light"
            justify="space-between"
            color={access.pending ? 'warning' : undefined}
            leftSection={<IconListCheck size={16} />}
            onClick={onApprovals}
            rightSection={
              access.pending ? (
                <Badge
                  key={access.pending}
                  className="vq-pop"
                  size="sm"
                  circle
                  color="warning"
                  variant="filled"
                >
                  {access.pending}
                </Badge>
              ) : null
            }
          >
            {t('webAgentPanel.nav.approvals')}
          </Button>
        </Stack>
      ) : null}

      <Group2 title={t('webAgentPanel.emp.team')}>
        {access.listLoading ? (
          <Group justify="center" py="sm">
            <Loader size="sm" type="dots" />
          </Group>
        ) : access.listError ? (
          <Text size="sm" c="dimmed">
            {t('webAgentPanel.emp.loadFailed')}
          </Text>
        ) : access.canManage ? (
          access.employees.length ? (
            access.employees.map((e) => {
              const s = access.summaryOf(e.id);
              const chip = employeeChip(e.status, s);
              const isBoss = e.reportsTo.some((r) => r.userId === me);
              return (
                <div key={e.id} className="vq-side__emp">
                  <EmployeeAvatar
                    avatar={e.avatar}
                    size={32}
                    paused={chip === 'paused'}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Anchor
                      component="button"
                      type="button"
                      fw={600}
                      size="sm"
                      c="var(--color-text-primary)"
                      onClick={() => onOpenEmployee(e.id, 'powers')}
                      lineClamp={1}
                    >
                      {e.name}
                    </Anchor>
                    <Group gap={4} wrap="wrap">
                      <Tooltip
                        label={t('webAgentPanel.emp.status.shadowHelp', {
                          n: daysLeft(s?.shadowUntil),
                        })}
                        disabled={chip !== 'shadow'}
                        withArrow
                      >
                        <Badge
                          size="xs"
                          variant="light"
                          color={CHIP_COLOR[chip]}
                        >
                          {chipLabel(chip)}
                        </Badge>
                      </Tooltip>
                      {s?.pendingHolds ? (
                        <Badge
                          key={s.pendingHolds}
                          className="vq-pop"
                          size="xs"
                          variant="filled"
                          color="warning"
                        >
                          {t('webAgentPanel.count', { n: s.pendingHolds })}
                        </Badge>
                      ) : null}
                    </Group>
                  </div>
                  <Group gap={2} wrap="nowrap">
                    <Tooltip label={t('webAgentPanel.emp.diary')} withArrow>
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        leftSection={<IconBook size={12} />}
                        onClick={() => onOpenEmployee(e.id, 'diary')}
                      >
                        {t('webAgentPanel.emp.diary')}
                      </Button>
                    </Tooltip>
                    {isBoss ? (
                      <Tooltip label={t('webAgentPanel.emp.chat')} withArrow>
                        <Button
                          size="compact-xs"
                          variant="subtle"
                          px={4}
                          onClick={() => onOpenThread(e.id)}
                          aria-label={`${t('webAgentPanel.emp.chat')}: ${e.name}`}
                        >
                          <IconMessageCircle size={14} />
                        </Button>
                      </Tooltip>
                    ) : null}
                  </Group>
                </div>
              );
            })
          ) : (
            <Text size="sm" c="dimmed">
              {t('webAgentPanel.emp.empty')}
            </Text>
          )
        ) : access.cards.length ? (
          access.cards.map((c) => {
            const chip = employeeChip(c.status, null);
            return (
              <button
                key={c.id}
                type="button"
                className="vq-side__btn"
                onClick={() => onOpenThread(c.id)}
                aria-label={t('webEmployees.team.open', { name: c.name })}
              >
                <EmployeeAvatar
                  avatar={c.avatar}
                  size={32}
                  paused={chip === 'paused'}
                />
                <span className="vq-side__label">
                  <span className="vq-side__name">{c.name}</span>
                  {c.title ? (
                    <span className="vq-side__help">{c.title}</span>
                  ) : null}
                </span>
                <Badge size="xs" variant="light" color={CHIP_COLOR[chip]}>
                  {chipLabel(chip)}
                </Badge>
                {c.unread ? (
                  <Badge key={c.unread} className="vq-pop" size="sm" circle>
                    {c.unread}
                  </Badge>
                ) : null}
              </button>
            );
          })
        ) : (
          <Text size="sm" c="dimmed">
            {t('webAgentPanel.emp.emptyMember')}
          </Text>
        )}
      </Group2>

      {access.canManage ? (
        <Button
          component={Link}
          href={AI_EMPLOYEES_HREF}
          variant="subtle"
          justify="flex-start"
          leftSection={<IconSettings size={16} />}
        >
          {t('webAgentPanel.emp.manage')}
        </Button>
      ) : null}
    </>
  );
}
