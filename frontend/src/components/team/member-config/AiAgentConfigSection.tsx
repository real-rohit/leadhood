'use client';

import { Badge, Box, Button, Group, NumberInput, SegmentedControl, Stack, Switch, Text } from '@mantine/core';
import { IconBrain } from '@tabler/icons-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { MorningBriefCard } from '@/components/assistant/brief/MorningBriefCard';
import { useT, type AppKey } from '@/i18n/app';
import {
  AI_AGENT_SCHEDULE_KEYS,
  type AiAgentMotion,
  type ConfigKey,
  type MemberConfig,
  type ResolvedAppConfig,
} from './types';

type BoolKey = 'aiAgentPanel' | 'aiAgentCallAssist' | 'aiAgentGhostReply' | 'aiAgentSendDirect' | 'aiAgentCoaching' | 'aiAgentVoice' | 'aiAgentSounds';

/** Default for a switch when nothing is set (backend resolveAppConfig). */
export function aiAgentDefault(key: BoolKey, aiAgent: boolean): boolean {
  switch (key) {
    case 'aiAgentPanel':
      return aiAgent;
    case 'aiAgentSendDirect':
    case 'aiAgentCoaching':
      return false;
    default:
      return true;
  }
}

/** The schedules map after switching one key: off = { on: false }, on = back to the org value. */
export function toggleSchedule(
  map: Record<string, { on: boolean; until?: string }> | null,
  key: string,
  on: boolean,
): Record<string, { on: boolean; until?: string }> | null {
  const next = { ...(map ?? {}) };
  if (on) delete next[key];
  else next[key] = { on: false };
  return Object.keys(next).length ? next : null;
}

/** Quiet entries still in the future. */
export function liveQuiet(map: Record<string, { until: string }> | null, now = Date.now()): Array<[string, string]> {
  return Object.entries(map ?? {}).filter(([, v]) => Date.parse(v.until) > now).map(([k, v]) => [k, v.until]);
}

const SCHEDULE_LABEL = (key: string): AppKey =>
  key.startsWith('nudge.')
    ? (`webAgentSettings.nudge.${key.slice('nudge.'.length)}` as AppKey)
    : (`webAgentSettings.member.schedule.${key}` as AppKey);

/**
 * MemberConfigForm → App → AI Agent switches (spec §3.11, addendum B2/C): panel, call help, ghost
 * reply, send without preview, nudges per day, coaching, voice / motion / sounds, the quiet map,
 * skip prep, per-member schedule overrides, and "Open AI Brain". Owner / admin edit.
 */
export function AiAgentConfigSection({
  config,
  resolved,
  onChange,
  disabled,
  memberUserId,
  mark,
}: {
  config: MemberConfig;
  resolved?: ResolvedAppConfig;
  onChange: (patch: Partial<MemberConfig>) => void;
  disabled: boolean;
  memberUserId?: string;
  mark: (...keys: ConfigKey[]) => ReactNode;
}) {
  const { t, locale } = useT();
  // One clock per mount: quiet / skip-prep times are compared against it.
  const [now] = useState(() => Date.now());
  const aiAgent = config.aiAgent ?? resolved?.aiAgent ?? true;
  const fmt = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  };

  const bools: Array<[BoolKey, AppKey]> = [
    ['aiAgentPanel', 'webAgentSettings.member.panelHelp'],
    ['aiAgentCallAssist', 'webAgentSettings.member.callAssistHelp'],
    ['aiAgentGhostReply', 'webAgentSettings.member.ghostReplyHelp'],
    ['aiAgentSendDirect', 'webAgent.settings.sendDirect.help'],
    ['aiAgentCoaching', 'webAgentSettings.member.coachingHelp'],
    ['aiAgentVoice', 'webAgentSettings.member.voiceHelp'],
    ['aiAgentSounds', 'webAgentSettings.member.soundsHelp'],
  ];
  const labels: Record<BoolKey, AppKey> = {
    aiAgentPanel: 'webAgent.settings.panel.label',
    aiAgentCallAssist: 'webAgent.settings.callAssist.label',
    aiAgentGhostReply: 'webAgent.settings.ghostReply.label',
    aiAgentSendDirect: 'webAgent.settings.sendDirect.label',
    aiAgentCoaching: 'webAgent.settings.coaching.label',
    aiAgentVoice: 'webAgentSettings.member.voice',
    aiAgentSounds: 'webAgent.settings.sounds.label',
  };
  const quiet = liveQuiet(config.aiAgentQuiet, now);
  const schedules = config.aiAgentSchedules ?? {};

  return (
    <Box pl={{ base: 0, sm: 'md' }} style={{ borderLeft: '2px solid var(--mantine-color-default-border)' }}>
      <Stack gap="sm" pl={{ base: 0, sm: 'sm' }}>
        <Group justify="space-between" wrap="wrap">
          <Box>
            <Text size="sm" fw={700}>
              {t('webAgentSettings.member.title')}
            </Text>
            <Text size="xs" c="dimmed">
              {aiAgent ? t('webAgentSettings.member.help') : t('webAgentSettings.member.onlyWithAgent')}
            </Text>
          </Box>
          {memberUserId ? (
            <Button
              component={Link}
              href={`/dashboard/agent/brain?member=${encodeURIComponent(memberUserId)}`}
              size="xs"
              variant="light"
              leftSection={<IconBrain size={14} />}
            >
              {t('webAgentSettings.member.openBrain')}
            </Button>
          ) : null}
        </Group>

        {bools.map(([key, help]) => {
          const value = config[key];
          const effective = value ?? (resolved?.[key] as boolean | undefined) ?? aiAgentDefault(key, aiAgent);
          return (
            <Group key={key} justify="space-between" align="flex-start" wrap="wrap" gap="sm">
              <Box style={{ flex: '1 1 260px', minWidth: 0 }}>
                <Group gap="xs">
                  <Text size="sm" fw={600}>
                    {t(labels[key])}
                  </Text>
                  {mark(key)}
                </Group>
                <Text size="xs" c="dimmed">
                  {t(help)}
                </Text>
              </Box>
              <Switch
                checked={effective}
                disabled={disabled || !aiAgent}
                aria-label={t(labels[key])}
                onChange={(e) => onChange({ [key]: e.currentTarget.checked } as Partial<MemberConfig>)}
              />
            </Group>
          );
        })}

        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <Box style={{ flex: '1 1 260px', minWidth: 0 }}>
            <Group gap="xs">
              <Text size="sm" fw={600}>
                {t('webAgent.settings.nudgesPerDay.label')}
              </Text>
              {mark('aiAgentNudgesPerDay')}
            </Group>
            <Text size="xs" c="dimmed">
              {t('webAgentSettings.member.nudgesPerDayHelp')}
            </Text>
          </Box>
          <NumberInput
            w={140}
            min={0}
            max={5}
            allowDecimal={false}
            disabled={disabled || !aiAgent}
            placeholder={t('webAgentSettings.member.orgDefault')}
            aria-label={t('webAgent.settings.nudgesPerDay.label')}
            value={config.aiAgentNudgesPerDay ?? ''}
            onChange={(v) => onChange({ aiAgentNudgesPerDay: typeof v === 'number' && Number.isFinite(v) ? v : null })}
          />
        </Group>

        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <Box style={{ flex: '1 1 260px', minWidth: 0 }}>
            <Group gap="xs">
              <Text size="sm" fw={600}>
                {t('webAgent.settings.motion.label')}
              </Text>
              {mark('aiAgentMotion')}
            </Group>
            <Text size="xs" c="dimmed">
              {t('webAgentSettings.member.motionHelp')}
            </Text>
          </Box>
          <SegmentedControl
            size="xs"
            disabled={disabled || !aiAgent}
            value={config.aiAgentMotion ?? resolved?.aiAgentMotion ?? 'full'}
            onChange={(v) => onChange({ aiAgentMotion: v as AiAgentMotion })}
            data={(['full', 'less', 'off'] as const).map((v) => ({ value: v, label: t(`webAgent.settings.motion.${v}` as AppKey) }))}
          />
        </Group>

        <Box>
          <Group gap="xs">
            <Text size="sm" fw={600}>
              {t('webAgentSettings.member.quiet')}
            </Text>
            {mark('aiAgentQuiet')}
          </Group>
          <Text size="xs" c="dimmed" mb={4}>
            {t('webAgentSettings.member.quietHelp')}
          </Text>
          {quiet.length ? (
            <Group gap="xs" wrap="wrap">
              {quiet.map(([kind, until]) => (
                <Badge
                  key={kind}
                  variant="light"
                  rightSection={
                    disabled ? null : (
                      <Button
                        size="compact-xs"
                        variant="transparent"
                        onClick={() => {
                          const next = { ...(config.aiAgentQuiet ?? {}) };
                          delete next[kind];
                          onChange({ aiAgentQuiet: Object.keys(next).length ? next : null });
                        }}
                      >
                        {t('webAgentSettings.member.clear')}
                      </Button>
                    )
                  }
                >
                  {kind.replace(/_/g, ' ')} · {t('webAgent.settings.quietUntil', { date: fmt(until) })}
                </Badge>
              ))}
            </Group>
          ) : (
            <Text size="xs">{t('webAgentSettings.member.quietNone')}</Text>
          )}
        </Box>

        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Group gap="xs">
            <Text size="sm" fw={600}>
              {t('webAgentSettings.member.skipPrep')}
            </Text>
            {mark('aiAgentSkipPrepUntil')}
            <Text size="xs" c="dimmed">
              {config.aiAgentSkipPrepUntil && Date.parse(config.aiAgentSkipPrepUntil) > now
                ? t('webAgentSettings.member.skipPrepUntil', { date: fmt(config.aiAgentSkipPrepUntil) })
                : t('webAgentSettings.member.skipPrepNone')}
            </Text>
          </Group>
          {config.aiAgentSkipPrepUntil && !disabled ? (
            <Button size="compact-xs" variant="subtle" onClick={() => onChange({ aiAgentSkipPrepUntil: null })}>
              {t('webAgentSettings.member.clear')}
            </Button>
          ) : null}
        </Group>

        {memberUserId ? (
          <Box>
            <Group gap="xs">
              <Text size="sm" fw={600}>
                {t('webAgentSettings.member.schedules')}
              </Text>
              {mark('aiAgentSchedules')}
            </Group>
            <Text size="xs" c="dimmed" mb={4}>
              {t('webAgentSettings.member.schedulesHelp')}
            </Text>
            <Stack gap={6} component="ul" m={0} p={0} style={{ listStyle: 'none' }}>
              {AI_AGENT_SCHEDULE_KEYS.map((key) => (
                <Box component="li" key={key}>
                  <Switch
                    size="sm"
                    checked={schedules[key]?.on !== false}
                    disabled={disabled || !aiAgent}
                    label={t(SCHEDULE_LABEL(key))}
                    onChange={(e) => onChange({ aiAgentSchedules: toggleSchedule(config.aiAgentSchedules, key, e.currentTarget.checked) })}
                  />
                </Box>
              ))}
            </Stack>
          </Box>
        ) : null}

        {memberUserId ? (
          <MorningBriefCard
            memberUserId={memberUserId}
            disabled={disabled || !aiAgent}
            // The card saves on its own; the form keeps the new setup so its own save does not undo it.
            onSaved={(raw) => onChange({ aiAgentBrief: raw })}
          />
        ) : null}
      </Stack>
    </Box>
  );
}
