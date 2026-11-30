'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  Progress,
  SimpleGrid,
  Stack,
  Table,
  Text,
  ThemeIcon,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconAlertTriangle,
  IconArrowRight,
  IconCheck,
  IconRefresh,
  IconSparkles,
  IconStar,
  IconX,
} from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import { getSocket } from '@/utils/socket';
import {
  STUDIO_SOCKET_EVENT,
  studioProjectPipeline,
  videoStudioService,
  type StudioConfig,
  type StudioCostEstimate,
  type StudioProjectDetail,
  type StudioProjectUpdatedEvent,
  type StudioStep,
  type StudioTake,
} from '@/services/video-studio.service';
import { BrollAssetGrid } from './BrollAssetGrid';
import { EditQualityPicker, projectEditQuality } from './EditQualityPicker';
import {
  aiEditStepStates,
  confirmAmount,
  costToConfirm,
  failedAiEditStep,
  findVideoModel,
  studioAiEditSteps,
  type StudioStepState,
} from './process.util';

/** With no socket event for this long while the AI works, the project is read again. */
const QUIET_MS = 10_000;
const POLL_MS = 5_000;

/** Take scores are 0..100. */
const pct = (value: number | undefined) =>
  typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value)}%` : '–';

function StepIcon({ state }: { state: StudioStepState }) {
  if (state === 'running') return <Loader size={18} />;
  if (state === 'done') {
    return (
      <ThemeIcon size={20} radius="xl" color="success" variant="light">
        <IconCheck size={13} />
      </ThemeIcon>
    );
  }
  if (state === 'failed') {
    return (
      <ThemeIcon size={20} radius="xl" color="danger" variant="light">
        <IconX size={13} />
      </ThemeIcon>
    );
  }
  return <ThemeIcon size={20} radius="xl" color="neutral" variant="outline" aria-hidden />;
}

/**
 * AI edit step: what the AI clips and pictures will cost (asked before any paid call), the run
 * itself with a live step list, each take's score with the reason for the pick, and the B-roll
 * it made. When the timeline is ready the person goes on to the editor.
 */
export function AiEditPanel({
  detail,
  config,
  onChanged,
  onOpenEditor,
}: {
  detail: StudioProjectDetail;
  config: StudioConfig;
  /** Reload the project. */
  onChanged: () => void;
  /** Open the Edit step. Without it the panel tells the person to open it from the step bar. */
  onOpenEditor?: () => void;
}) {
  const { t } = useT();
  const { cost: creditCost } = useCreditText();
  const { project, takes, assets } = detail;
  const projectId = project.id;
  const processing = project.status === 'processing';
  const rendering = project.status === 'rendering';
  const busy = processing || rendering;
  const hasTimeline = !!project.timeline;
  // The pipeline follows the presenter (an old mode, or a custom build).
  const mode = studioProjectPipeline(project);
  const faceless = mode === 'faceless';
  // An AI voice / avatar take is made whole: "pick the best take" and "cut filler words" pass
  // straight through, so they are not listed (they read as if the person had recorded).
  const aiSteps = studioAiEditSteps(mode).filter(
    (s) => project.mode === 'on_camera' || (s !== 'pick' && s !== 'cut'),
  );
  const failedStep = failedAiEditStep(project);
  const states = aiEditStepStates(project);
  // A faceless video has no take until the narrate step makes one.
  const hasSource = faceless || takes.length > 0;

  // ---- live progress: the socket is the fast path, a poll covers a dropped connection ----
  const onChangedRef = useRef(onChanged);
  useEffect(() => {
    onChangedRef.current = onChanged;
  }, [onChanged]);
  const lastEventAt = useRef(0);
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const onUpdated = (event: StudioProjectUpdatedEvent) => {
      if (!event || event.projectId !== projectId) return;
      lastEventAt.current = Date.now();
      onChangedRef.current();
    };
    socket.on(STUDIO_SOCKET_EVENT, onUpdated);
    return () => {
      socket.off(STUDIO_SOCKET_EVENT, onUpdated);
    };
  }, [projectId]);
  useEffect(() => {
    if (!processing) return;
    const timer = setInterval(() => {
      if (Date.now() - lastEventAt.current > QUIET_MS) onChangedRef.current();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [processing]);

  // ---- cost estimate (free to ask; nothing is generated) ----
  const estimateQuery = useQuery({
    // The edit quality changes the AI video engine, so a new pick asks again.
    queryKey: ['video-studio', 'estimate', projectId, project.status, takes.length, projectEditQuality(project.settings)],
    queryFn: () => videoStudioService.estimate(projectId),
    enabled: config.enabled && !processing && hasSource,
    retry: false,
    staleTime: 30_000,
  });
  const estimate: StudioCostEstimate | undefined = estimateQuery.data;

  // ---- start / retry ----
  const [ask, setAsk] = useState<{ fromStep?: StudioStep; usd: number } | null>(null);
  const run = useMutation({
    mutationFn: (input: { fromStep?: StudioStep; confirmCostUsd?: number }) =>
      videoStudioService.process(projectId, {
        ...(input.fromStep ? { fromStep: input.fromStep } : {}),
        ...(typeof input.confirmCostUsd === 'number' ? { confirmCostUsd: input.confirmCostUsd } : {}),
      }),
    onSuccess: () => {
      setAsk(null);
      notifications.show({ color: 'success', message: t('webStudioProcess.ai.started') });
      onChanged();
    },
    onError: (err: Error, input) => {
      // The price changed since it was shown (or was never shown): ask with the server's number.
      const needed = costToConfirm(err);
      if (needed !== null) {
        setAsk({ fromStep: input.fromStep, usd: needed });
        void estimateQuery.refetch();
        return;
      }
      notifications.show({ color: 'danger', message: err.message });
    },
  });

  const start = (fromStep?: StudioStep) => {
    const total = confirmAmount(estimate);
    // Paid AI media always asks first; so does a run that replaces a timeline the person may have edited.
    if (total > 0 || (hasTimeline && !fromStep)) {
      setAsk({ fromStep, usd: total });
      return;
    }
    run.mutate({ fromStep });
  };
  const confirm = () => {
    if (!ask) return;
    run.mutate({ fromStep: ask.fromStep, ...(ask.usd > 0 ? { confirmCostUsd: ask.usd } : {}) });
  };

  const names = estimate ? findVideoModel(config, estimate.provider, estimate.model) : null;
  const perSecond = names?.model?.usdPerSecond ?? null;
  const bestTakeId = project.bestTakePlan?.bestTakeId ?? null;
  const scored = takes.filter((take) => take.score);
  const spent = Number(project.costUsd) || 0;
  const canRun = !busy && hasSource;
  const ttsUsd = Number(estimate?.ttsUsd) || 0;
  const ttsChars = Number(estimate?.ttsChars) || 0;

  const takeNotes = (take: StudioTake) => (take.score?.notes ?? []).filter(Boolean).join(' · ');

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="wrap" gap="xs">
        <Stack gap={2}>
          <Title order={4}>{t('webStudioProcess.ai.title')}</Title>
          <Text size="sm" c="dimmed">
            {project.mode === 'on_camera' ? t('webStudioProcess.ai.intro') : t('webStudioProcess.ai.introVoice')}
          </Text>
        </Stack>
        {config.dryRun && (
          <Tooltip label={t('webStudioProcess.dryRun.note')} multiline w={260} withArrow>
            <Badge color="warning" variant="light">
              {t('webStudioProcess.dryRun.badge')}
            </Badge>
          </Tooltip>
        )}
      </Group>

      {!hasSource && (
        <Alert color="primary">
          {mode === 'avatar' ? t('webStudioProcess.ai.noAvatarTake') : t('webStudioProcess.ai.noTakes')}
        </Alert>
      )}
      {rendering && <Alert color="primary">{t('webStudioProcess.ai.renderingNow')}</Alert>}

      {/* ---------------- How well the AI edits ---------------- */}
      {hasSource && <EditQualityPicker detail={detail} disabled={busy} onSaved={onChanged} />}

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        {/* ---------------- Cost ---------------- */}
        <Card withBorder radius="md" p="md">
          <Stack gap="sm">
            <Group justify="space-between" wrap="nowrap">
              <Text fw={600}>{t('webStudioProcess.cost.title')}</Text>
              <Button
                size="compact-xs"
                variant="subtle"
                color="neutral"
                leftSection={<IconRefresh size={12} />}
                loading={estimateQuery.isFetching}
                disabled={processing || !hasSource}
                onClick={() => estimateQuery.refetch()}
              >
                {t('webStudioProcess.cost.refresh')}
              </Button>
            </Group>

            {processing ? (
              <Text size="sm" c="dimmed">
                {t('webStudioProcess.cost.whileRunning')}
              </Text>
            ) : estimateQuery.isLoading ? (
              <Loader size="sm" />
            ) : estimateQuery.isError ? (
              <Text size="sm" c="danger">
                {(estimateQuery.error as Error)?.message || t('webStudioProcess.cost.failed')}
              </Text>
            ) : estimate ? (
              <>
                <Table withRowBorders={false} verticalSpacing={4} fz="sm">
                  <Table.Tbody>
                    {faceless && (
                      <Table.Tr>
                        <Table.Td>
                          <Text size="sm">{t('webStudioProcess.cost.tts')}</Text>
                          <Text size="xs" c="dimmed">
                            {t('webStudioProcess.cost.ttsChars', { n: ttsChars })}
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">{creditCost(ttsUsd)}</Table.Td>
                      </Table.Tr>
                    )}
                    <Table.Tr>
                      <Table.Td>
                        <Text size="sm">{t('webStudioProcess.cost.aiVideo', { n: estimate.aiVideoClips })}</Text>
                        {/* No model names: the person picks a quality, not an AI model. */}
                        {estimate.aiVideoClips > 0 && perSecond !== null && perSecond > 0 && (
                          <Text size="xs" c="dimmed">
                            {t('webStudioProcess.cost.perSecond', { usd: creditCost(perSecond) })}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td ta="right">{creditCost(estimate.aiVideoUsd)}</Table.Td>
                    </Table.Tr>
                    <Table.Tr>
                      <Table.Td>
                        <Text size="sm">{t('webStudioProcess.cost.aiImages', { n: estimate.aiImages })}</Text>
                      </Table.Td>
                      <Table.Td ta="right">{creditCost(estimate.imageUsd)}</Table.Td>
                    </Table.Tr>
                    <Table.Tr>
                      <Table.Td>
                        <Text size="sm" fw={600}>
                          {t('webStudioProcess.cost.total')}
                        </Text>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Text size="sm" fw={700}>
                          {creditCost(estimate.totalUsd)}
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  </Table.Tbody>
                </Table>

                <Text size="xs" c="dimmed">
                  {t('webStudioProcess.cost.cap', { usd: creditCost(estimate.capUsd) })}
                  {spent > 0 ? ` · ${t('webStudioProcess.cost.spent', { usd: creditCost(spent) })}` : ''}
                </Text>
                {estimate.totalUsd <= 0 && !config.dryRun && (
                  <Text size="xs" c="dimmed">
                    {t('webStudioProcess.cost.free')}
                  </Text>
                )}
                {!estimate.withinCap && (
                  <Alert color="warning" p="xs" icon={<IconAlertTriangle size={16} />}>
                    {t('webStudioProcess.cost.overCap', { usd: creditCost(estimate.capUsd) })}
                  </Alert>
                )}
                {names?.available === false && estimate.aiVideoClips > 0 && !config.dryRun && (
                  <Alert color="warning" p="xs" icon={<IconAlertTriangle size={16} />}>
                    {t('webStudioProcess.quality.videoOff')}
                  </Alert>
                )}
                {estimate.notes.map((note) => (
                  <Text key={note} size="xs" c="dimmed">
                    {note}
                  </Text>
                ))}
              </>
            ) : (
              <Text size="sm" c="dimmed">
                {t('webStudioProcess.cost.none')}
              </Text>
            )}

            <Group gap="xs" wrap="wrap">
              {failedStep && (
                // A short label that always fits; the step it starts from goes under the button.
                <Stack gap={2} align="flex-start">
                  <Button
                    leftSection={<IconRefresh size={16} />}
                    loading={run.isPending}
                    disabled={!canRun}
                    onClick={() => start(failedStep)}
                  >
                    {t('webStudioProcess.ai.runAgainShort')}
                  </Button>
                  <Text size="xs" c="dimmed">
                    {t('webStudioProcess.ai.retryFromNote', { step: t(`webStudioProcess.step.${failedStep}`) })}
                  </Text>
                </Stack>
              )}
              <Button
                variant={failedStep || hasTimeline ? 'default' : 'filled'}
                leftSection={<IconSparkles size={16} />}
                loading={run.isPending && !failedStep}
                disabled={!canRun}
                onClick={() => start()}
              >
                {failedStep
                  ? t('webStudioProcess.ai.startOver')
                  : hasTimeline
                    ? t('webStudioProcess.ai.runAgain')
                    : t('webStudioProcess.ai.start')}
              </Button>
            </Group>
          </Stack>
        </Card>

        {/* ---------------- Steps ---------------- */}
        <Card withBorder radius="md" p="md">
          <Stack gap="sm">
            <Group justify="space-between" wrap="nowrap">
              <Text fw={600}>{t('webStudioProcess.steps.title')}</Text>
              {processing && (
                <Text size="xs" c="dimmed">
                  {Math.round(project.progress || 0)}%
                </Text>
              )}
            </Group>
            {processing && <Progress value={Math.max(3, Math.min(100, project.progress || 0))} size="sm" animated />}
            <Stack gap={8}>
              {aiSteps.map((step) => {
                const state = states[step] ?? 'pending';
                return (
                  <Group key={step} gap="sm" wrap="nowrap" align="flex-start">
                    <StepIcon state={state} />
                    <Stack gap={0} style={{ minWidth: 0 }}>
                      <Text size="sm" fw={state === 'running' ? 600 : 500} c={state === 'pending' ? 'dimmed' : undefined}>
                        {t(`webStudioProcess.step.${step}`)}
                      </Text>
                      {state === 'running' && (
                        <Text size="xs" c="dimmed">
                          {t(`webStudioProcess.stepHelp.${step}`)}
                        </Text>
                      )}
                      {state === 'failed' && (
                        <Text size="xs" c="danger">
                          {project.error || t('webStudioProcess.steps.failed')}
                        </Text>
                      )}
                    </Stack>
                  </Group>
                );
              })}
            </Stack>
            {processing && (
              <Text size="xs" c="dimmed">
                {t('webStudioProcess.steps.leaveNote')}
              </Text>
            )}
          </Stack>
        </Card>
      </SimpleGrid>

      {/* ---------------- Takes ---------------- */}
      {scored.length > 0 && (
        <Card withBorder radius="md" p="md">
          <Stack gap="sm">
            <Text fw={600}>{t('webStudioProcess.takes.title')}</Text>
            <Table.ScrollContainer minWidth={520}>
              <Table verticalSpacing={6} fz="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webStudioProcess.takes.take')}</Table.Th>
                    <Table.Th>{t('webStudioProcess.takes.overall')}</Table.Th>
                    <Table.Th>{t('webStudioProcess.takes.fluency')}</Table.Th>
                    <Table.Th>{t('webStudioProcess.takes.scriptMatch')}</Table.Th>
                    <Table.Th>{t('webStudioProcess.takes.energy')}</Table.Th>
                    <Table.Th>{t('webStudioProcess.takes.audio')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {scored.map((take) => (
                    <Table.Tr key={take.id}>
                      <Table.Td>
                        <Group gap={6} wrap="nowrap">
                          <Text size="sm" fw={500}>
                            {t('webStudioProcess.takes.takeN', { n: take.takeNumber })}
                          </Text>
                          {take.id === bestTakeId && (
                            <Badge size="sm" color="success" variant="light" leftSection={<IconStar size={10} />}>
                              {t('webStudioProcess.takes.best')}
                            </Badge>
                          )}
                        </Group>
                        {takeNotes(take) && (
                          <Text size="xs" c="dimmed">
                            {takeNotes(take)}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td fw={600}>{pct(take.score?.overall)}</Table.Td>
                      <Table.Td>{pct(take.score?.fluency)}</Table.Td>
                      <Table.Td>{pct(take.score?.scriptMatch)}</Table.Td>
                      <Table.Td>{pct(take.score?.energy)}</Table.Td>
                      <Table.Td>{pct(take.score?.audio)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
            {project.bestTakePlan?.reason && (
              <Text size="sm">
                <Text span fw={600}>
                  {t('webStudioProcess.takes.why')}{' '}
                </Text>
                {project.bestTakePlan.reason}
              </Text>
            )}
          </Stack>
        </Card>
      )}

      {/* ---------------- B-roll ---------------- */}
      {(assets.length > 0 || hasTimeline) && (
        <Card withBorder radius="md" p="md">
          <Stack gap="sm">
            <Stack gap={2}>
              <Text fw={600}>{t('webStudioProcess.broll.title')}</Text>
              <Text size="xs" c="dimmed">
                {t('webStudioProcess.broll.help')}
              </Text>
            </Stack>
            <BrollAssetGrid assets={assets} config={config} descriptions={Object.fromEntries(((project.script as { brollSlots?: { id: string; description?: string }[] } | null)?.brollSlots ?? []).map((s) => [s.id, s.description ?? '']))} />
          </Stack>
        </Card>
      )}

      {/* ---------------- Next ---------------- */}
      {hasTimeline && !processing && (
        <Alert color="success" title={t('webStudioProcess.ai.readyTitle')}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">
              {onOpenEditor ? t('webStudioProcess.ai.readyBody') : t('webStudioProcess.ai.readyBodyNoButton')}
            </Text>
            {onOpenEditor && (
              <Button rightSection={<IconArrowRight size={16} />} onClick={onOpenEditor}>
                {t('webStudioProcess.ai.openEditor')}
              </Button>
            )}
          </Stack>
        </Alert>
      )}

      {/* ---------------- Confirm ---------------- */}
      <Modal
        opened={!!ask}
        onClose={() => !run.isPending && setAsk(null)}
        title={ask && ask.usd > 0 ? t('webStudioProcess.confirm.costTitle') : t('webStudioProcess.confirm.rerunTitle')}
        centered
        size="md"
      >
        {ask && (
          <Stack gap="md">
            {ask.usd > 0 && (
              <Stack gap={4}>
                <Text size="sm">{t('webStudioProcess.confirm.costBody', { usd: creditCost(ask.usd) })}</Text>
                {estimate && estimate.aiVideoClips > 0 && (
                  <Text size="xs" c="dimmed">
                    {t('webStudioProcess.cost.aiVideo', { n: estimate.aiVideoClips })}
                    {perSecond !== null && perSecond > 0
                      ? ` · ${t('webStudioProcess.cost.perSecond', { usd: creditCost(perSecond) })}`
                      : ''}
                  </Text>
                )}
                {estimate && estimate.aiImages > 0 && (
                  <Text size="xs" c="dimmed">
                    {t('webStudioProcess.cost.aiImages', { n: estimate.aiImages })}
                  </Text>
                )}
                {ttsUsd > 0 && (
                  <Text size="xs" c="dimmed">
                    {t('webStudioProcess.confirm.ttsLine', { usd: creditCost(ttsUsd), n: ttsChars })}
                  </Text>
                )}
                <Text size="xs" c="dimmed">
                  {t('webStudioProcess.confirm.costNote')}
                </Text>
              </Stack>
            )}
            {config.dryRun && (
              <Badge color="warning" variant="light">
                {t('webStudioProcess.dryRun.badge')}
              </Badge>
            )}
            {hasTimeline && !ask.fromStep && (
              <Alert color="warning" p="xs" icon={<IconAlertTriangle size={16} />}>
                {t('webStudioProcess.confirm.rerunBody')}
              </Alert>
            )}
            <Group justify="flex-end" gap="xs">
              <Button variant="default" disabled={run.isPending} onClick={() => setAsk(null)}>
                {t('webStudioProcess.cancel')}
              </Button>
              <Button loading={run.isPending} onClick={confirm}>
                {ask.usd > 0
                  ? t('webStudioProcess.confirm.costOk', { usd: creditCost(ask.usd) })
                  : t('webStudioProcess.confirm.rerunOk')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
