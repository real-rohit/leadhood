'use client';

import { useMemo, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Menu,
  Progress,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  ThemeIcon,
  UnstyledButton,
} from '@mantine/core';
import { IconAdjustments, IconDots, IconMicrophone, IconMovie, IconPlus, IconSparkles, IconTrash, IconUserCircle, IconVideo } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { isLegacyStudioProject } from './agent/recreate';
import { useT, type AppT } from '@/i18n/app';
import type { StudioBuild, StudioBuildPreset, StudioProject, StudioProjectMode, StudioProjectStatus, StudioStep } from '@/services/video-studio.service';

export const STUDIO_STATUS_COLOR: Record<StudioProjectStatus, string> = {
  draft: 'neutral',
  ready_to_record: 'info',
  recorded: 'info',
  processing: 'warning',
  editing: 'primary',
  rendering: 'warning',
  rendered: 'success',
  posted: 'success',
  failed: 'danger',
};

/** A video nobody records (AI voice, avatar) says "Script ready", not "Ready to record". */
export function studioStatusLabel(t: AppT, status: StudioProjectStatus, mode?: string | null): string {
  if (status === 'ready_to_record' && mode && mode !== 'on_camera') return t('webStudio.status.scriptReady');
  return t(`webStudio.status.${status}`);
}

export function studioStepLabel(t: AppT, step: StudioStep): string {
  return t(`webStudio.pipeline.${step}`);
}

export function StudioStatusBadge({ status, mode }: { status: StudioProjectStatus; mode?: string | null }) {
  const { t } = useT();
  return (
    <Badge color={STUDIO_STATUS_COLOR[status] ?? 'neutral'} variant="light">
      {studioStatusLabel(t, status, mode)}
    </Badge>
  );
}

const MODE_ICON: Record<StudioBuildPreset, typeof IconVideo> = {
  on_camera: IconVideo,
  faceless: IconMicrophone,
  avatar: IconUserCircle,
  pure_ai: IconSparkles,
  custom: IconAdjustments,
};

/** How the video is made: on camera, faceless (AI voice), avatar, Pure AI or Custom. */
export function StudioModeBadge({ mode, build }: { mode: StudioProjectMode | null | undefined; build?: StudioBuild | null }) {
  const { t } = useT();
  const raw: StudioBuildPreset = mode === 'custom' ? (build?.preset === 'pure_ai' ? 'pure_ai' : 'custom') : (mode ?? 'on_camera');
  const m: StudioBuildPreset = MODE_ICON[raw] ? raw : 'on_camera';
  const Icon = MODE_ICON[m];
  return (
    <Badge color={m === 'on_camera' ? 'neutral' : 'accent'} variant="light" tt="none" leftSection={<Icon size={12} />}>
      {t(`webStudio.mode.${m}`)}
    </Badge>
  );
}

type ListFilter = 'all' | 'making' | 'ready' | 'failed';
const FILTER_STATUSES: Record<Exclude<ListFilter, 'all'>, StudioProjectStatus[]> = {
  making: ['draft', 'ready_to_record', 'recorded', 'processing', 'editing', 'rendering'],
  ready: ['rendered', 'posted'],
  failed: ['failed'],
};

const BUSY: StudioProjectStatus[] = ['processing', 'rendering'];

/** The Studio's videos as cards: status chip, shape, length, progress while the AI works. */
export function StudioProjectList({
  projects,
  loading,
  onOpen,
  onNew,
  onDelete,
  deletingId,
  onRecreate,
  recreatingId,
  agentIds,
}: {
  projects: StudioProject[];
  loading: boolean;
  onOpen: (project: StudioProject) => void;
  onNew: () => void;
  onDelete: (project: StudioProject) => void;
  deletingId?: string | null;
  /** Old (pre-agent) projects: remake them in the chat-first studio. */
  onRecreate?: (project: StudioProject) => void;
  recreatingId?: string | null;
  /** Projects with an agent chat (server list); see isLegacyStudioProject. */
  agentIds?: Set<string> | null;
}) {
  const { t, locale } = useT();
  const [filter, setFilter] = useState<ListFilter>('all');
  const counts = useMemo(() => {
    const of = (f: Exclude<ListFilter, 'all'>) => projects.filter((p) => FILTER_STATUSES[f].includes(p.status)).length;
    return { all: projects.length, making: of('making'), ready: of('ready'), failed: of('failed') };
  }, [projects]);
  const shown = useMemo(
    () => (filter === 'all' ? projects : projects.filter((p) => FILTER_STATUSES[filter].includes(p.status))),
    [projects, filter],
  );

  if (loading) {
    return (
      <Center mih={200}>
        <Loader size="sm" />
      </Center>
    );
  }

  if (!projects.length) {
    return (
      <Card withBorder radius="md" p="xl">
        <Stack gap="sm" align="center" ta="center">
          <ThemeIcon variant="light" size={48} radius="xl">
            <IconMovie size={24} />
          </ThemeIcon>
          <Text fw={600}>{t('webStudio.list.emptyTitle')}</Text>
          <Text size="sm" c="dimmed" maw={460}>{t('webStudio.list.emptyBody')}</Text>
          <Button leftSection={<IconPlus size={16} />} onClick={onNew}>{t('webStudio.new.button')}</Button>
        </Stack>
      </Card>
    );
  }

  return (
    <Stack gap="md">
      <SegmentedControl
        size="xs"
        maw={520}
        value={filter}
        onChange={(v) => setFilter(v as ListFilter)}
        data={(['all', 'making', 'ready', 'failed'] as ListFilter[]).map((f) => ({
          value: f,
          label: `${t(`webStudio.list.filter.${f}`)} (${counts[f]})`,
        }))}
      />
      {!shown.length && <Text size="sm" c="dimmed">{t('webStudio.list.noneInFilter')}</Text>}
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
        {shown.map((p) => {
          const busy = BUSY.includes(p.status);
          const seconds = p.script?.estSeconds ?? p.source?.targetSeconds ?? null;
          return (
            <Card key={p.id} withBorder radius="md" p="md" style={{ opacity: deletingId === p.id ? 0.5 : 1 }}>
              <Stack gap="xs" h="100%" justify="space-between">
                <Stack gap={6}>
                  <Group justify="space-between" wrap="nowrap" align="flex-start" gap="xs">
                    <UnstyledButton onClick={() => onOpen(p)} style={{ minWidth: 0, flex: 1 }}>
                      <Text fw={600} lineClamp={2}>{p.title || t('webStudio.list.untitled')}</Text>
                    </UnstyledButton>
                    <Menu position="bottom-end" withinPortal>
                      <Menu.Target>
                        <ActionIcon variant="subtle" color="neutral" aria-label={t('webStudio.list.more')}>
                          <IconDots size={16} />
                        </ActionIcon>
                      </Menu.Target>
                      <Menu.Dropdown>
                        <Menu.Item
                          color="danger"
                          leftSection={<IconTrash size={14} />}
                          disabled={busy}
                          onClick={() => onDelete(p)}
                        >
                          {t('webStudio.list.delete')}
                        </Menu.Item>
                      </Menu.Dropdown>
                    </Menu>
                  </Group>
                  <Group gap={6}>
                    <StudioStatusBadge status={p.status} mode={p.mode} />
                    <StudioModeBadge mode={p.mode} build={p.build} />
                    <Badge color="neutral" variant="outline">{p.aspect}</Badge>
                    {seconds ? (
                      <Badge color="neutral" variant="outline">{t('webStudio.list.seconds', { n: Math.round(seconds) })}</Badge>
                    ) : null}
                  </Group>
                  {busy && (
                    <Stack gap={4}>
                      <Progress value={Math.max(3, Math.min(100, p.progress || 0))} size="sm" animated />
                      <Text size="xs" c="dimmed">
                        {p.step ? studioStepLabel(t, p.step) : studioStatusLabel(t, p.status, p.mode)} · {Math.round(p.progress || 0)}%
                      </Text>
                    </Stack>
                  )}
                  {p.status === 'failed' && p.error && (
                    <Text size="xs" c="danger" lineClamp={2}>{p.error}</Text>
                  )}
                </Stack>
                {onRecreate && isLegacyStudioProject(p, agentIds) && (
                  <Button
                    size="xs"
                    variant="light"
                    color="series4"
                    fullWidth
                    leftSection={<IconSparkles size={14} />}
                    loading={recreatingId === p.id}
                    disabled={!!recreatingId}
                    onClick={() => onRecreate(p)}
                    data-testid="studio-recreate"
                  >
                    {t('webStudioAgent.legacy.recreate')}
                  </Button>
                )}
                <Group justify="space-between" align="center" wrap="nowrap">
                  <Text size="xs" c="dimmed">
                    {t('webStudio.list.updated', { when: dayjs(p.updatedAt).toDate().toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) })}
                  </Text>
                  <Button size="xs" variant="light" onClick={() => onOpen(p)} style={{ flexShrink: 0 }}>
                    {t(p.status === 'rendered' || p.status === 'posted' ? 'webStudio.list.view' : 'webStudio.list.continue')}
                  </Button>
                </Group>
              </Stack>
            </Card>
          );
        })}
      </SimpleGrid>
    </Stack>
  );
}
