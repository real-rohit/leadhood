'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  NumberInput,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBrandChrome, IconDownload, IconInfoCircle } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  STUDIO_DEFAULT_FLOW,
  type StudioConfig,
  type StudioFlowJob,
  type StudioFlowSettings,
  type StudioResolvedSettings,
  videoStudioService,
} from '@/services/video-studio.service';

export const STUDIO_FLOW_STATUS_KEY = ['video-studio', 'flow', 'status'] as const;

const OPEN = new Set(['awaiting_confirm', 'queued', 'running']);
const STATUS_COLOR: Record<string, string> = {
  awaiting_confirm: 'warning',
  queued: 'info',
  running: 'info',
  done: 'success',
  failed: 'danger',
  declined: 'neutral',
  cancelled: 'neutral',
  expired: 'neutral',
};

function JobRow({ job, onStop, stopping }: { job: StudioFlowJob; onStop: () => void; stopping: boolean }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  return (
    <Card withBorder radius="md" p="sm">
      <Stack gap={4}>
        <Group justify="space-between" wrap="nowrap" gap="xs">
          <Group gap={6} wrap="wrap">
            <Badge size="sm" variant="light" color={STATUS_COLOR[job.status] ?? 'neutral'}>
              {t(`webStudioFlow.status.${job.status}`)}
            </Badge>
            <Text size="xs" c="dimmed">
              {t(`webStudioFlow.kind.${job.kind}`)} · {t(`webStudioFlow.mode.${job.mode}`, { n: job.photos })} · {job.aspect}
              {job.kind === 'video' ? ` · ${job.seconds} s` : ''} · {new Date(job.createdAt).toLocaleString()}
            </Text>
          </Group>
          {OPEN.has(job.status) && (
            <Button size="compact-xs" color="danger" variant="subtle" loading={stopping} onClick={onStop}>
              {t('webStudioFlow.jobs.stop')}
            </Button>
          )}
        </Group>
        <Text size="sm" lineClamp={2}>
          {job.prompt}
        </Text>
        {job.error && (
          <Text size="xs" c="danger">
            {job.error}
          </Text>
        )}
        {job.log.length > 0 && (
          <>
            <Button size="compact-xs" variant="subtle" color="neutral" w="fit-content" onClick={() => setOpen((v) => !v)}>
              {t('webStudioFlow.jobs.log', { n: job.log.length })}
            </Button>
            {open && (
              <Stack gap={2} pl="xs">
                {job.log.map((l, i) => (
                  <Text key={`${l.at}-${i}`} size="xs" c="dimmed">
                    {new Date(l.at).toLocaleTimeString()} · {l.text}
                  </Text>
                ))}
              </Stack>
            )}
          </>
        )}
      </Stack>
    </Card>
  );
}

/**
 * Studio → Settings → Google Flow: the switches (owner / admin), the member's own Chrome, today's
 * count against the cap, and the visible log of every Flow job the extension ran.
 */
export function StudioFlowCard({
  config,
  onSaved,
}: {
  config: StudioConfig;
  onSaved: (settings: StudioResolvedSettings) => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const canEdit = config.canEditSettings;
  const saved = useMemo<StudioFlowSettings>(() => ({ ...STUDIO_DEFAULT_FLOW, ...(config.settings.flow ?? {}) }), [config.settings.flow]);
  const [form, setForm] = useState<StudioFlowSettings>(saved);
  useEffect(() => setForm(saved), [saved]);
  const moduleOn = config.flowModule !== false;

  const status = useQuery({
    queryKey: STUDIO_FLOW_STATUS_KEY,
    queryFn: () => videoStudioService.flowStatus(),
    enabled: moduleOn,
    refetchInterval: 15_000,
  });

  const patch = useMemo(() => {
    const out: Partial<StudioFlowSettings> = {};
    (Object.keys(form) as (keyof StudioFlowSettings)[]).forEach((k) => {
      if (form[k] !== saved[k]) Object.assign(out, { [k]: form[k] });
    });
    return out;
  }, [form, saved]);
  const dirty = Object.keys(patch).length > 0;

  const save = useMutation({
    mutationFn: () => videoStudioService.updateSettings({ flow: patch }),
    onSuccess: (settings) => {
      onSaved(settings);
      void queryClient.invalidateQueries({ queryKey: STUDIO_FLOW_STATUS_KEY });
      notifications.show({ color: 'success', message: t('webStudioFlow.set.saved') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const stop = useMutation({
    mutationFn: (jobId: string) => videoStudioService.cancelFlowJob(jobId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STUDIO_FLOW_STATUS_KEY });
      notifications.show({ color: 'success', message: t('webStudioFlow.jobs.stopped') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const s = status.data;
  const device = s?.device ?? null;
  const set = (p: Partial<StudioFlowSettings>) => setForm((f) => ({ ...f, ...p }));

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
          <div>
            <Group gap={6}>
              <IconBrandChrome size={20} />
              <Title order={4}>{t('webStudioFlow.title')}</Title>
            </Group>
            <Text size="sm" c="dimmed">
              {t('webStudioFlow.desc')}
            </Text>
          </div>
          <Badge variant="light" color="success">
            {t('webStudioFlow.credits')}
          </Badge>
        </Group>

        {!moduleOn ? (
          <Alert color="info" p="xs">
            {t('webStudioFlow.moduleOff')}
          </Alert>
        ) : (
          <>
            <Alert color="warning" icon={<IconInfoCircle size={18} />} p="sm">
              {t('webStudioFlow.notice')}
            </Alert>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
              <Card withBorder radius="md" p="sm">
                <Stack gap={6}>
                  <Text size="sm" fw={600}>
                    {t('webStudioFlow.device.title')}
                  </Text>
                  {device ? (
                    <>
                      <Badge variant="light" color={device.online ? 'success' : 'neutral'} w="fit-content">
                        {t(device.online ? 'webStudioFlow.device.online' : 'webStudioFlow.device.offline', { name: device.name })}
                      </Badge>
                      {!device.extensionOk && (
                        <Text size="xs" c="danger">
                          {t('webStudioFlow.device.old', { version: device.extVersion, min: s?.minExtVersion ?? '' })}
                        </Text>
                      )}
                    </>
                  ) : (
                    <>
                      <Text size="sm" c="dimmed">
                        {t('webStudioFlow.device.none')}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {t('webStudioFlow.connectHelp')}
                      </Text>
                    </>
                  )}
                  {(!device || !device.extensionOk) && (
                    <Button component="a" href="/downloads/ventaiq-capture.zip" download size="xs" variant="light" w="fit-content" leftSection={<IconDownload size={14} />}>
                      {t('webStudioFlow.download')}
                    </Button>
                  )}
                </Stack>
              </Card>
              <Card withBorder radius="md" p="sm">
                <Stack gap={6}>
                  <Text size="sm" fw={600}>
                    {t('webStudioFlow.today', { used: s?.usedToday ?? 0, cap: s?.dailyCap ?? form.dailyCap })}
                  </Text>
                  {!!s?.waitingForOk && (
                    <Text size="xs" c="warning">
                      {t('webStudioFlow.waiting', { n: s.waitingForOk })}
                    </Text>
                  )}
                </Stack>
              </Card>
            </SimpleGrid>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
              <Switch
                label={t('webStudioFlow.set.enabled')}
                description={t('webStudioFlow.set.enabledHelp')}
                checked={form.enabled}
                disabled={!canEdit}
                onChange={(e) => set({ enabled: e.currentTarget.checked })}
              />
              <NumberInput
                label={t('webStudioFlow.set.dailyCap')}
                description={t('webStudioFlow.set.dailyCapHelp')}
                min={1}
                max={100}
                allowDecimal={false}
                disabled={!canEdit}
                value={form.dailyCap}
                onChange={(v) => typeof v === 'number' && Number.isFinite(v) && set({ dailyCap: Math.min(100, Math.max(1, Math.round(v))) })}
              />
              <Switch
                label={t('webStudioFlow.set.prefer')}
                description={t('webStudioFlow.set.preferHelp')}
                checked={form.preferWhenOnline}
                disabled={!canEdit || !form.enabled}
                onChange={(e) => set({ preferWhenOnline: e.currentTarget.checked })}
              />
              <Switch
                label={t('webStudioFlow.set.fallback')}
                description={t('webStudioFlow.set.fallbackHelp')}
                checked={form.fallbackToVeo}
                disabled={!canEdit || !form.enabled}
                onChange={(e) => set({ fallbackToVeo: e.currentTarget.checked })}
              />
              <Switch
                label={t('webStudioFlow.set.thumbnails')}
                description={t('webStudioFlow.set.thumbnailsHelp')}
                checked={form.thumbnails}
                disabled={!canEdit || !form.enabled}
                onChange={(e) => set({ thumbnails: e.currentTarget.checked })}
              />
            </SimpleGrid>
            {canEdit && (
              <Group gap="sm">
                <Button loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>
                  {t('webStudioFlow.set.save')}
                </Button>
              </Group>
            )}

            <Stack gap="xs">
              <Text fw={600}>{t('webStudioFlow.jobs.title')}</Text>
              {!s?.jobs.length ? (
                <Text size="sm" c="dimmed">
                  {t('webStudioFlow.jobs.empty')}
                </Text>
              ) : (
                s.jobs.slice(0, 15).map((job) => (
                  <JobRow key={job.id} job={job} stopping={stop.isPending && stop.variables === job.id} onStop={() => stop.mutate(job.id)} />
                ))
              )}
            </Stack>
          </>
        )}
      </Stack>
    </Card>
  );
}
