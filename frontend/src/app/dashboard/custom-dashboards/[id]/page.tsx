'use client';

import React, { useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Group,
  Text,
  Badge,
  ActionIcon,
  Button,
  Tooltip,
  Drawer,
  Stack,
  Paper,
  Loader,
  Center,
  Popover,
  Alert,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowLeft,
  IconRefresh,
  IconPencil,
  IconHistory,
  IconMaximize,
  IconSparkles,
  IconDeviceMobile,
} from '@tabler/icons-react';
import {
  dashboardsApi,
  DASHBOARDS_KEY,
  SOURCE_LABEL,
  formatBytes,
} from '@/components/custom-dashboards/api';
import { DashboardIcon } from '@/components/custom-dashboards/icons';
import { DashboardFrame } from '@/components/custom-dashboards/DashboardFrame';
import { DashboardEditorModal } from '@/components/custom-dashboards/DashboardEditorModal';
import { CopyLine, editPrompt } from '@/components/custom-dashboards/AiPromptHelp';
import { useDesktopModeEnabled } from '@/components/desktop/desktopStore';
import { WindowTools, useWindowToolsSlot } from '@/components/desktop/WindowTools';
import { useT } from '@/i18n/app';

const TOOLBAR_H = 52;
/** About a phone's width — what the page gets in the mobile app. */
const PHONE_W = 390;

export default function CustomDashboardViewPage() {
  const { t } = useT();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const wrapRef = useRef<HTMLDivElement>(null);
  // In a desktop window the window's title bar already shows the icon and name: one header, not two.
  const inWindow = useDesktopModeEnabled();
  const [reloadKey, setReloadKey] = useState(0);
  const [editorOpen, setEditorOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [restoring, setRestoring] = useState<number | null>(null);
  const [phoneView, setPhoneView] = useState(false);
  const toolsSlot = useWindowToolsSlot();

  const { data: dashboard, isLoading, error } = useQuery({
    queryKey: [...DASHBOARDS_KEY, id],
    queryFn: () => dashboardsApi.get(id),
    enabled: !!id,
  });
  const { data: versions, isLoading: versionsLoading } = useQuery({
    queryKey: [...DASHBOARDS_KEY, id, 'versions'],
    queryFn: () => dashboardsApi.versions(id),
    enabled: versionsOpen,
  });

  const refresh = () => qc.invalidateQueries({ queryKey: DASHBOARDS_KEY });

  const restore = async (version: number) => {
    setRestoring(version);
    try {
      await dashboardsApi.restore(id, version);
      notifications.show({ color: 'success', message: t('webMore.dashboards.restored', { v: `v${version}` }) });
      refresh();
      setVersionsOpen(false);
    } catch (e: any) {
      notifications.show({ color: 'danger', message: e?.message || t('webMore.dashboards.restoreFailed') });
    } finally {
      setRestoring(null);
    }
  };

  if (isLoading) {
    return (
      <Center h="60vh">
        <Loader />
      </Center>
    );
  }
  if (error || !dashboard) {
    return (
      <Center h="60vh" p="md">
        <Stack align="center" gap="xs">
          <Text fw={700}>{t('webMore.dashboards.notFound')}</Text>
          <Text size="sm" c="dimmed">
            {t('webMore.dashboards.notFoundHelp')}
          </Text>
          <Button variant="light" onClick={() => router.push('/dashboard/custom-dashboards')}>
            {t('webMore.dashboards.all')}
          </Button>
        </Stack>
      </Center>
    );
  }

  const badges = (
    <>
      <Badge variant="light" size="sm" visibleFrom="sm">
        {SOURCE_LABEL[dashboard.source] || 'HTML'}
      </Badge>
      <Badge variant="outline" color="neutral" size="sm" visibleFrom="sm">
        v{dashboard.version}
      </Badge>
    </>
  );

  const actions = (
        <Group gap={6} wrap="nowrap">
          <Tooltip label={t('webMore.dashboards.reload')}>
            <ActionIcon variant="subtle" color="neutral" onClick={() => setReloadKey((k) => k + 1)} aria-label={t('webMore.dashboards.reload')}>
              <IconRefresh size={18} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={phoneView ? t('webMore.dashboards.fullWidth') : t('webMore.dashboards.phoneView')}>
            <ActionIcon
              aria-label={t('webMore.dashboards.phoneView')}
              variant={phoneView ? 'light' : 'subtle'}
              color={phoneView ? undefined : 'neutral'}
              onClick={() => setPhoneView((v) => !v)}
              aria-pressed={phoneView}
            >
              <IconDeviceMobile size={18} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t('webMore.dashboards.fullScreen')}>
            <ActionIcon
              aria-label={t('webMore.dashboards.fullScreen')}
              variant="subtle"
              color="neutral"
              onClick={() => wrapRef.current?.requestFullscreen?.().catch(() => undefined)}
            >
              <IconMaximize size={18} />
            </ActionIcon>
          </Tooltip>
          {dashboard.canManage && (
            <>
              <Popover width={420} position="bottom-end" withinPortal shadow="md">
                <Popover.Target>
                  <Button size="xs" variant="light" leftSection={<IconSparkles size={14} />} visibleFrom="sm">
                    {t('webMore.dashboards.editWithAi')}
                  </Button>
                </Popover.Target>
                <Popover.Dropdown>
                  <Stack gap="xs">
                    <Text size="sm">{t('webMore.dashboards.sendToAi')}</Text>
                    <CopyLine text={editPrompt(dashboard.name)} />
                    <Text size="xs" c="dimmed">
                      {t('webMore.dashboards.onceSaves')}
                    </Text>
                  </Stack>
                </Popover.Dropdown>
              </Popover>
              <Tooltip label={t('webMore.dashboards.versions')}>
                <ActionIcon variant="subtle" color="neutral" onClick={() => setVersionsOpen(true)} aria-label={t('webMore.dashboards.versions')}>
                  <IconHistory size={18} />
                </ActionIcon>
              </Tooltip>
              <Button size="xs" variant="default" leftSection={<IconPencil size={14} />} onClick={() => setEditorOpen(true)}>
                {t('app.edit')}
              </Button>
            </>
          )}
        </Group>
  );

  return (
    <div ref={wrapRef} style={{ display: 'flex', flexDirection: 'column', height: 'var(--vq-fill-h, calc(100dvh - 60px))', background: 'var(--mantine-color-body)' }}>
      {toolsSlot ? (
        // Desktop window: the badges and actions sit in the window's title bar (one header).
        <WindowTools slot={toolsSlot}>
          {badges}
          {actions}
        </WindowTools>
      ) : (
        <Group
          h={inWindow ? 44 : TOOLBAR_H}
          px="md"
          justify="space-between"
          wrap="nowrap"
          style={{ flexShrink: 0, borderBottom: '1px solid var(--mantine-color-default-border)' }}
        >
          <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
            {!inWindow && (
              <>
                <Tooltip label={t('webMore.dashboards.all')}>
                  <ActionIcon variant="subtle" color="neutral" onClick={() => router.push('/dashboard/custom-dashboards')} aria-label={t('webMore.dashboards.all')}>
                    <IconArrowLeft size={18} />
                  </ActionIcon>
                </Tooltip>
                <DashboardIcon name={dashboard.displayIcon} size={20} />
                <Text fw={700} truncate>
                  {dashboard.displayName || dashboard.name}
                </Text>
              </>
            )}
            {badges}
          </Group>
          {actions}
        </Group>
      )}

      <div
        style={{
          flex: 1,
          minHeight: 0,
          ...(phoneView && { display: 'flex', justifyContent: 'center', padding: 16, overflow: 'auto' }),
        }}
      >
        <div
          style={
            phoneView
              ? {
                  position: 'relative',
                  width: PHONE_W,
                  maxWidth: '100%',
                  height: '100%',
                  flexShrink: 0,
                  border: '1px solid var(--mantine-color-default-border)',
                  borderRadius: 24,
                  overflow: 'hidden',
                }
              : { position: 'relative', height: '100%' }
          }
        >
          <DashboardFrame
            dashboardId={dashboard.id}
            html={dashboard.html}
            canManage={dashboard.canManage}
            reloadKey={reloadKey}
          />
        </div>
      </div>

      <DashboardEditorModal
        opened={editorOpen}
        onClose={() => setEditorOpen(false)}
        dashboard={dashboard}
        onSaved={refresh}
      />

      <Drawer opened={versionsOpen} onClose={() => setVersionsOpen(false)} title={t('webMore.dashboards.versions')} position="right" size="md">
        {versionsLoading ? (
          <Center p="xl">
            <Loader size="sm" />
          </Center>
        ) : (
          <Stack gap="xs">
            <Alert variant="light" p="xs">
              <Text size="xs">{t('webMore.dashboards.restoreHelp')}</Text>
            </Alert>
            {(versions || []).map((v) => {
              const current = v.version === dashboard.version;
              return (
                <Paper key={v.id} withBorder p="sm" radius="md">
                  <Group justify="space-between" wrap="nowrap">
                    <div style={{ minWidth: 0 }}>
                      <Group gap={6}>
                        <Text fw={700}>v{v.version}</Text>
                        {current && (
                          <Badge size="xs" color="primary">
                            {t('webMore.portfolio.current')}
                          </Badge>
                        )}
                      </Group>
                      {v.note && (
                        <Text size="sm" truncate>
                          {v.note}
                        </Text>
                      )}
                      <Text size="xs" c="dimmed">
                        {new Date(v.createdAt).toLocaleString('en-IN', {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        {v.createdByName ? ` · ${v.createdByName}` : ''} · {formatBytes(v.sizeBytes)}
                      </Text>
                    </div>
                    {!current && (
                      <Button
                        size="xs"
                        variant="light"
                        loading={restoring === v.version}
                        onClick={() => restore(v.version)}
                      >
                        {t('webMore.products.restore')}
                      </Button>
                    )}
                  </Group>
                </Paper>
              );
            })}
          </Stack>
        )}
      </Drawer>
    </div>
  );
}
