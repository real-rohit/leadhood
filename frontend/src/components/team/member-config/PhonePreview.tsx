'use client';

import { Badge, Box, Group, Loader, Stack, Text, ThemeIcon } from '@mantine/core';
import {
  IconClipboardList,
  IconBell,
  IconCalendarCheck,
  IconSpeakerphone,
  IconChartBar,
  IconCheck,
  IconFolder,
  IconLayoutDashboard,
  IconListCheck,
  IconMenu2,
  IconMessages,
  IconMicrophone,
  IconPhone,
  IconPhoneOff,
  IconPhoto,
  IconPackage,
  IconReportAnalytics,
  IconSettings,
  IconShieldCheck,
  IconTargetArrow,
  IconUser,
  IconUsers,
  IconBuildingStore,
  IconHandStop,
  IconRoute,
  IconLogout,
  IconSparkles,
} from '@tabler/icons-react';
import type { ComponentType } from 'react';
import type { AppPreview, ResolvedAppConfig } from './types';
import { useT } from '@/i18n/app';
import './phone-preview.css';

const ICONS: Record<string, ComponentType<{ size?: number; stroke?: number }>> = {
  forum: IconMessages,
  phone: IconPhone,
  task: IconListCheck,
  person: IconUser,
  dashboard: IconLayoutDashboard,
  insights: IconChartBar,
  mic: IconMicrophone,
  assessment: IconReportAnalytics,
  assignment: IconClipboardList,
  campaign: IconSpeakerphone,
  store: IconBuildingStore,
  leaderboard: IconUsers,
  photo: IconPhoto,
  inventory: IconPackage,
  folder: IconFolder,
  notifications: IconBell,
  settings: IconSettings,
};

const STEP_ICONS: Record<string, ComponentType<{ size?: number; stroke?: number }>> = {
  permissions: IconHandStop,
  tour: IconRoute,
  'health-gate': IconShieldCheck,
  landing: IconCheck,
  'daily-target': IconTargetArrow,
  calls: IconPhone,
  'health-recheck': IconShieldCheck,
};

function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const C = ICONS[name] ?? IconListCheck;
  return <C size={size} stroke={1.6} />;
}

/**
 * The member's phone, drawn from the server preview: the screen it opens on
 * with its bottom tabs, the side menu, and what happens on first open and
 * every day. Updates as the owner flips switches (before saving).
 */
export function PhonePreview({
  preview,
  resolved,
  loading,
  name,
}: {
  preview?: AppPreview;
  resolved?: ResolvedAppConfig;
  loading?: boolean;
  name?: string;
}) {
  const { t } = useT();
  if (!preview || !resolved) {
    return (
      <Group justify="center" p="xl">
        <Loader size="sm" />
      </Group>
    );
  }
  return (
    <Stack gap="md">
      <Group gap="md" align="flex-start" wrap="nowrap" justify="center">
        {/* The phone: landing screen + bottom tabs */}
        <Box className="vq-phone" aria-label={t('webSettings.phonePreview.aria')}>
          <Box className="vq-phone-screen">
            <Group className="vq-phone-appbar" justify="space-between" wrap="nowrap">
              <Group gap={8} wrap="nowrap">
                <IconMenu2 size={18} />
                <Text fw={700} size="sm">
                  {preview.landing.label}
                </Text>
              </Group>
              {loading ? <Loader size={12} /> : null}
            </Group>
            <Stack gap={6} p={10} className="vq-phone-body">
              {resolved.dailyTarget ? (
                <Box className="vq-phone-popup">
                  <Group gap={6} wrap="nowrap">
                    <IconTargetArrow size={14} />
                    <Text size="xs" fw={700}>
{t('webSettings.phonePreview.target')}                    </Text>
                  </Group>
                  <Text size="10px" c="dimmed">
{t('webSettings.phonePreview.targetHelp')}                  </Text>
                </Box>
              ) : null}
              {[0, 1, 2].map((i) => (
                <Box key={i} className="vq-phone-card">
                  <Box className="vq-phone-line" w="70%" />
                  <Box className="vq-phone-line" w="45%" mt={6} />
                </Box>
              ))}
              <Group gap={6} mt="auto" wrap="nowrap">
                {resolved.aiAgent ? (
                  <Badge size="xs" color="primary" variant="light" leftSection={<IconSparkles size={10} />}>
                    {t('webAgent.memberConfig.previewBadge')}
                  </Badge>
                ) : null}
                {resolved.captureCalls ? (
                  <Badge size="xs" color="success" variant="light" leftSection={<IconPhone size={10} />}>
                    {t('webSettings.templates.captured')}
                  </Badge>
                ) : (
                  <Badge size="xs" color="gray" variant="light" leftSection={<IconPhoneOff size={10} />}>
                    {t('webSettings.templates.noCapture')}
                  </Badge>
                )}
              </Group>
            </Stack>
            {preview.tabs.length ? (
              <Group className="vq-phone-tabs" grow gap={0} wrap="nowrap">
                {preview.tabs.map((tab) => (
                  <Stack
                    key={tab.id}
                    gap={2}
                    align="center"
                    className={tab.id === preview.landing.id ? 'vq-phone-tab is-active' : 'vq-phone-tab'}
                  >
                    <Icon name={tab.icon} size={16} />
                    <Text size="9px">{tab.label}</Text>
                  </Stack>
                ))}
              </Group>
            ) : (
              <Text size="9px" c="dimmed" ta="center" className="vq-phone-tabs">
{t('webSettings.phonePreview.noTabs')}              </Text>
            )}
          </Box>
        </Box>

        {/* The side menu */}
        <Box className="vq-phone vq-phone-drawer" aria-label={t('webSettings.phonePreview.menuAria')}>
          <Box className="vq-phone-screen">
            <Box className="vq-phone-appbar">
              <Text fw={700} size="sm" truncate>
                {name || t('webSettings.team.colMember')}
              </Text>
            </Box>
            <Stack gap={0} py={4}>
              {preview.drawer.map((d) => (
                <Group key={d.id} gap={10} px={12} py={7} wrap="nowrap" className="vq-phone-menu-item">
                  <Icon name={d.icon} size={16} />
                  <Text size="xs" truncate>
                    {d.label}
                  </Text>
                </Group>
              ))}
              {/* Always there, whatever pages they have. */}
              <Group gap={10} px={12} py={7} wrap="nowrap" className="vq-phone-menu-item" style={{ borderTop: '1px solid var(--mantine-color-default-border)', opacity: 0.7 }}>
                <IconLogout size={16} stroke={1.6} />
                <Text size="xs" truncate>
                  {t('webSettings.phonePreview.logout')}
                </Text>
              </Group>
            </Stack>
          </Box>
        </Box>
      </Group>

      <Steps title={t('webSettings.phonePreview.firstOpen')} steps={preview.firstOpen} />
      <Steps title={t('webSettings.phonePreview.everyDay')} steps={preview.everyDay} />
    </Stack>
  );
}

function Steps({ title, steps }: { title: string; steps: AppPreview['firstOpen'] }) {
  return (
    <Box>
      <Text size="xs" tt="uppercase" fw={700} c="dimmed" mb={6}>
        {title}
      </Text>
      <Stack gap={8}>
        {steps.map((s, i) => {
          const C = STEP_ICONS[s.id] ?? IconCalendarCheck;
          return (
            <Group key={`${s.id}-${i}`} gap={10} align="flex-start" wrap="nowrap">
              <ThemeIcon size={26} radius="xl" variant="light" color={s.id === 'calls' && s.title.startsWith('Calls not') ? 'gray' : 'primary'}>
                <C size={14} />
              </ThemeIcon>
              <Box style={{ minWidth: 0 }}>
                <Text size="sm" fw={600}>
                  {s.title}
                </Text>
                <Text size="xs" c="dimmed">
                  {s.detail}
                </Text>
              </Box>
            </Group>
          );
        })}
      </Stack>
    </Box>
  );
}
