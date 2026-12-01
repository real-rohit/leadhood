'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Box, Button, Center, Divider, Group, Loader, Paper, Stack, Switch, Table, Text, ThemeIcon, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconArrowLeft, IconBolt, IconCircleCheck, IconCircleDashed, IconLoader2 } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import { useSwitchOrganization } from '@/components/layout/OrgSwitcher';
import { videoStudioService } from '@/services/video-studio.service';
import {
  AUTO_EDIT_PROGRESS,
  autoEditProgressStep,
  studioAutoEditService,
  type StudioAutoEditEstimate,
  type StudioAutoEditStatus,
} from '@/services/video-studio-auto-edit.service';
import { StudioActivityFeed } from '../credits/StudioActivityFeed';
import { PublishPanel } from '../process/PublishPanel';

const RUNNING = ['edit', 'background', 'render'];
const credits = (n: number | null | undefined) => (n === null || n === undefined ? '…' : n.toLocaleString('en-IN', { maximumFractionDigits: 1 }));
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `ae-${Date.now()}-${Math.random().toString(36).slice(2)}`);

/**
 * "Auto edit with a skill", screens 2–4 of one video: the cost and credits (the only approval),
 * the live progress, then the result (credits used vs estimated, what the AI did, the video).
 */
export function AutoEditProject({ projectId }: { projectId: string }) {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: ['video-studio', 'auto-edit', projectId],
    queryFn: () => studioAutoEditService.status(projectId),
    refetchInterval: (q) => {
      const s = q.state.data;
      return s && (RUNNING.includes(s.autoEdit?.stage ?? '') || s.status === 'processing' || s.status === 'rendering') ? 3_000 : false;
    },
  });
  const s = status.data;
  const stage = s?.autoEdit?.stage;

  if (status.isLoading) {
    return (
      <Center mih={320}>
        <Loader size="sm" />
      </Center>
    );
  }
  if (status.isError || !s) {
    return (
      <Box p="md">
        <Alert color="danger" title={t('webStudio.error.loadTitle')}>
          <Text size="sm" mb="xs">{(status.error as Error)?.message}</Text>
          <Button size="xs" variant="light" onClick={() => status.refetch()}>{t('webStudio.action.retry')}</Button>
        </Alert>
      </Box>
    );
  }

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['video-studio', 'auto-edit', projectId] });

  return (
    <Box p={{ base: 'xs', sm: 'md' }} maw={1080}>
      <Stack gap="md">
        <Group gap="xs" justify="space-between">
          <Button component={Link} href="/dashboard/social/studio" variant="subtle" color="neutral" size="xs" leftSection={<IconArrowLeft size={14} />}>
            {t('webStudio.shell.back')}
          </Button>
          <Button component={Link} href={`/dashboard/social/studio/${projectId}`} variant="subtle" size="xs">
            {t('webStudioAutoEdit.openEditor')}
          </Button>
        </Group>
        <Group gap="xs">
          <IconBolt size={22} />
          <Title order={3}>{s.title}</Title>
        </Group>
        {!s.autoEdit && <Alert color="warning">{t('webStudioAutoEdit.notAuto')}</Alert>}
        {s.autoEdit && (stage === 'upload' || stage === 'estimate' || stage === 'needs_confirm') && (
          <CostScreen projectId={projectId} status={s} onStarted={refresh} />
        )}
        {s.autoEdit && stage && RUNNING.includes(stage) && <ProgressScreen projectId={projectId} status={s} />}
        {s.autoEdit && stage === 'done' && <ResultScreen projectId={projectId} status={s} onOpenEditor={() => router.push(`/dashboard/social/studio/${projectId}`)} />}
        {s.autoEdit && stage === 'failed' && (
          <Alert color="danger" icon={<IconAlertTriangle size={18} />} title={t('webStudioAutoEdit.failedTitle')}>
            <Stack gap="xs">
              <Text size="sm">{s.error || t('webStudioAutoEdit.failedBody')}</Text>
              <Text size="xs" c="dimmed">{t('webStudioAutoEdit.failedRetryNote')}</Text>
              <CostScreen projectId={projectId} status={s} onStarted={refresh} compact />
            </Stack>
          </Alert>
        )}
      </Stack>
    </Box>
  );
}

// ---------------------------------------------------------------- 2 · cost & credits

function CostScreen({ projectId, status, onStarted, compact }: { projectId: string; status: StudioAutoEditStatus; onStarted: () => void; compact?: boolean }) {
  const { t } = useT();
  const { switchTo, switchingId } = useSwitchOrganization();
  const [cheaper, setCheaper] = useState<boolean>(status.autoEdit?.cheaper ?? false);
  const [keepBrand, setKeepBrand] = useState(false);
  const [key] = useState(newKey);
  const est = useQuery({
    queryKey: ['video-studio', 'auto-edit', projectId, 'estimate', cheaper],
    queryFn: () => studioAutoEditService.estimate(projectId, cheaper),
    refetchInterval: (q) => (q.state.data && !q.state.data.ready ? 4_000 : false),
    retry: false,
  });
  const confirm = useMutation({
    mutationFn: (e: StudioAutoEditEstimate) => studioAutoEditService.confirm(projectId, e.totalUsd, key),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webStudioAutoEdit.cost.started') });
      onStarted();
    },
    onError: (e: Error) => {
      notifications.show({ color: 'danger', message: e.message });
      void est.refetch();
    },
  });

  if (est.isError) {
    return (
      <Alert color="danger" title={t('webStudioAutoEdit.cost.errorTitle')}>
        <Stack gap="xs">
          <Text size="sm">{(est.error as Error)?.message}</Text>
          <Group gap="xs">
            <Button size="xs" variant="light" onClick={() => est.refetch()}>{t('webStudio.action.retry')}</Button>
            <Button size="xs" variant="subtle" component={Link} href="/dashboard/social/studio/auto">{t('webStudioAutoEdit.cost.startOver')}</Button>
          </Group>
        </Stack>
      </Alert>
    );
  }
  const e = est.data;
  if (!e || !e.ready) {
    return (
      <Paper withBorder radius="md" p="lg">
        <Group gap="sm">
          <Loader size="sm" />
          <Box>
            <Text fw={600}>{t(e && !e.ready && e.reason === 'upload' ? 'webStudioAutoEdit.cost.waitUpload' : 'webStudioAutoEdit.cost.listening')}</Text>
            <Text size="xs" c="dimmed">{t('webStudioAutoEdit.cost.listeningHelp')}</Text>
          </Box>
        </Group>
      </Paper>
    );
  }

  const brandBlock = !!e.brandMismatch && !keepBrand;
  const blocked = !e.enough || !e.withinCap || brandBlock;
  return (
    <Paper withBorder radius="md" p="md">
      <Stack gap="sm">
        {!compact && (
          <Box>
            <Text fw={700}>{t('webStudioAutoEdit.cost.title')}</Text>
            <Text size="xs" c="dimmed">{t('webStudioAutoEdit.cost.skill', { name: e.skill.name })}</Text>
          </Box>
        )}
        {e.dryRun && <Alert color="info" p="xs">{t('webStudioAutoEdit.dryRun')}</Alert>}
        {status.autoEdit?.stage === 'needs_confirm' && <Alert color="warning" p="xs">{t('webStudioAutoEdit.cost.needsConfirm')}</Alert>}
        {e.brandMismatch && !keepBrand && (
          <Alert color="warning" icon={<IconAlertTriangle size={18} />} p="sm">
            <Stack gap="xs">
              <Text size="sm">{t('webStudioAutoEdit.cost.brandMismatch', { other: e.brandMismatch.name })}</Text>
              <Group gap="xs">
                <Button
                  size="xs"
                  variant="light"
                  loading={switchingId === e.brandMismatch.id}
                  onClick={() => void switchTo(e.brandMismatch!.id, { target: '/dashboard/social/studio/auto', push: true })}
                >
                  {t('webStudioAutoEdit.cost.switch', { other: e.brandMismatch.name })}
                </Button>
                <Button size="xs" variant="subtle" onClick={() => setKeepBrand(true)}>{t('webStudioAutoEdit.cost.keep')}</Button>
              </Group>
            </Stack>
          </Alert>
        )}

        <Table withRowBorders={false} verticalSpacing={4}>
          <Table.Tbody>
            {e.lines.map((l, i) => (
              <Table.Tr key={`${l.item}-${i}`}>
                <Table.Td>
                  <Text size="sm">{t(`webStudioAutoEdit.cost.item.${l.item}`, { n: l.count ?? 0 })}</Text>
                </Table.Td>
                <Table.Td ta="right">
                  <Text size="sm">{t('webStudioAutoEdit.cost.cr', { n: credits(l.credits) })}</Text>
                </Table.Td>
              </Table.Tr>
            ))}
            <Table.Tr>
              <Table.Td colSpan={2}><Divider /></Table.Td>
            </Table.Tr>
            <Table.Tr>
              <Table.Td><Text fw={700}>{t('webStudioAutoEdit.cost.total')}</Text></Table.Td>
              <Table.Td ta="right"><Text fw={700}>{t('webStudioAutoEdit.cost.cr', { n: credits(e.totalCredits) })}</Text></Table.Td>
            </Table.Tr>
          </Table.Tbody>
        </Table>

        {e.creditsOn && e.creditsLeft !== null && (
          <Stack gap={2}>
            <Text size="sm">
              {e.resetsAt
                ? t('webStudioAutoEdit.cost.left', { n: credits(e.creditsLeft), date: new Date(e.resetsAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) })
                : t('webStudioAutoEdit.cost.leftNoReset', { n: credits(e.creditsLeft) })}
            </Text>
            <Text size="sm" c="dimmed">{t('webStudioAutoEdit.cost.after', { n: credits(e.creditsAfter) })}</Text>
          </Stack>
        )}
        {e.notes.map((n, i) => (
          <Text key={i} size="xs" c="dimmed">{n}</Text>
        ))}

        {!e.enough && (
          <Alert color="danger" p="sm" title={t('webStudioAutoEdit.cost.notEnough')}>
            <Group gap="xs">
              <Button size="xs" variant="light" component={Link} href="/dashboard/settings/billing">{t(e.upsell === 'upgrade' ? 'webStudioAutoEdit.cost.upgrade' : 'webStudioAutoEdit.cost.buyPack')}</Button>
            </Group>
          </Alert>
        )}
        {!e.withinCap && (
          <Alert color="warning" p="sm" title={t('webStudioAutoEdit.cost.overCap', { n: credits(e.capCredits) })}>
            <Text size="xs">{t('webStudioAutoEdit.cost.overCapHelp')}</Text>
          </Alert>
        )}
        <Switch
          label={t('webStudioAutoEdit.cost.cheaper')}
          description={t('webStudioAutoEdit.cost.cheaperHelp')}
          checked={cheaper}
          disabled={confirm.isPending || est.isFetching}
          onChange={(ev) => setCheaper(ev.currentTarget.checked)}
        />
        <Group justify="flex-end" gap="sm">
          {!compact && (
            <Button variant="default" component={Link} href="/dashboard/social/studio/auto">{t('webStudioAutoEdit.cost.back')}</Button>
          )}
          <Button
            leftSection={<IconBolt size={16} />}
            disabled={blocked || est.isFetching}
            loading={confirm.isPending}
            onClick={() => confirm.mutate(e)}
            data-testid="auto-edit-confirm"
          >
            {compact ? t('webStudioAutoEdit.cost.retry', { n: credits(e.totalCredits) }) : t('webStudioAutoEdit.cost.make', { n: credits(e.totalCredits) })}
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}

// ---------------------------------------------------------------- 3 · live progress

function ProgressScreen({ projectId, status }: { projectId: string; status: StudioAutoEditStatus }) {
  const { t } = useT();
  const now = autoEditProgressStep(status);
  const at = AUTO_EDIT_PROGRESS.indexOf(now);
  return (
    <Stack gap="sm">
      <Paper withBorder radius="md" p="md">
        <Stack gap={6}>
          <Text fw={700}>{t('webStudioAutoEdit.progress.title')}</Text>
          <Text size="xs" c="dimmed">{t('webStudioAutoEdit.progress.leave')}</Text>
          {AUTO_EDIT_PROGRESS.map((step, i) => (
            <Group key={step} gap="xs" wrap="nowrap">
              <ThemeIcon size={20} radius="xl" variant={i <= at ? 'filled' : 'light'} color={i < at ? 'success' : i === at ? 'primary' : 'neutral'}>
                {i < at ? <IconCircleCheck size={14} /> : i === at ? <IconLoader2 size={14} /> : <IconCircleDashed size={14} />}
              </ThemeIcon>
              <Text size="sm" fw={i === at ? 600 : 400} c={i > at ? 'dimmed' : undefined}>{t(`webStudioAutoEdit.progress.${step}`)}</Text>
            </Group>
          ))}
        </Stack>
      </Paper>
      <StudioActivityFeed projectId={projectId} />
    </Stack>
  );
}

// ---------------------------------------------------------------- 4 · result

function ResultScreen({ projectId, status, onOpenEditor }: { projectId: string; status: StudioAutoEditStatus; onOpenEditor: () => void }) {
  const { t } = useT();
  const detail = useQuery({ queryKey: ['video-studio', 'project', projectId], queryFn: () => videoStudioService.getProject(projectId) });
  const rate = useQuery({ queryKey: ['video-studio', 'auto-edit', 'options'], queryFn: () => studioAutoEditService.options(), staleTime: 60_000 });
  const { cost } = useCreditText();
  const a = status.autoEdit!;
  const estimateUsd = a.confirmedUsd ?? a.estimateUsd;
  return (
    <Stack gap="sm">
      <Alert color="success" icon={<IconCircleCheck size={18} />} title={t('webStudioAutoEdit.result.title')}>
        <Text size="sm">{t('webStudioAutoEdit.result.body')}</Text>
      </Alert>
      <Paper withBorder radius="md" p="md">
        <Stack gap={6}>
          <Text fw={700}>{t('webStudioAutoEdit.result.credits')}</Text>
          <Text size="sm">
            {rate.data?.creditsOn
              ? t('webStudioAutoEdit.result.creditsLine', { used: cost(status.costUsd), estimate: estimateUsd === null ? '…' : cost(estimateUsd) })
              : t('webStudioAutoEdit.result.creditsOff')}
          </Text>
        </Stack>
      </Paper>
      {!!status.summary.length && (
        <Paper withBorder radius="md" p="md">
          <Stack gap={4}>
            <Text fw={700}>{t('webStudioAutoEdit.result.didTitle')}</Text>
            {status.summary.map((item, i) => (
              <Text key={i} size="sm">
                {t('webStudioAutoEdit.result.didLine', {
                  from: item.fromSec,
                  to: item.toSec,
                  what: t(`webStudioAutoEdit.result.kind.${item.kind}` as Parameters<typeof t>[0]),
                  label: item.label ? `: ${item.label}` : '',
                })}
              </Text>
            ))}
          </Stack>
        </Paper>
      )}
      {a.notes.includes('background_soft_fallback') && (
        <Alert color="warning" p="sm">
          <Text size="sm">{t('webStudioAutoEdit.result.softFallback')}</Text>
        </Alert>
      )}
      {detail.data ? (
        <PublishPanel detail={detail.data} onChanged={() => void detail.refetch()} onOpenEditor={onOpenEditor} />
      ) : (
        <Center p="md"><Loader size="sm" /></Center>
      )}
    </Stack>
  );
}
