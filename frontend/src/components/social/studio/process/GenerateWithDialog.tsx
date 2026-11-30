'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Badge, Button, Group, Loader, Modal, Progress, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCoin } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import {
  STUDIO_IMPORT_MAX_BYTES,
  STUDIO_TOOL_IMPORT,
  STUDIO_TOOL_OWN_MEDIA,
  videoStudioService,
  type StudioAsset,
  type StudioGenerateWithInput,
} from '@/services/video-studio.service';
import { GenerateWithPicker, type GenerateWithChoice } from './GenerateWithPicker';
import { costToConfirm } from './process.util';
import { creditsForUsd, useCreditsPerUsd } from '@/utils/ai-credits-rate';

const VIDEO_MIME_BY_EXT: Record<string, string> = { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };

/** The mime type the import accepts for this file, or null for anything else. */
function videoMime(file: File): string | null {
  const type = (file.type || '').toLowerCase();
  if (Object.values(VIDEO_MIME_BY_EXT).includes(type)) return type;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return VIDEO_MIME_BY_EXT[ext] ?? null;
}

interface Ask {
  input: StudioGenerateWithInput;
  label: string;
  usd: number;
  credits: number | null;
}

/**
 * "Generate with" for one B-roll slot: loads that slot's tools, shows the picker, and runs the
 * choice. Free tools run at once; a paid tool first asks "about N credits (≈ $X)" and is sent
 * with that amount as confirmCostUsd; "Import a file" uploads a video file. `onDone` reloads the
 * project after a change.
 */
export function GenerateWithDialog({
  projectId,
  slotId,
  assets,
  onClose,
  beforeRun,
  onDone,
}: {
  projectId: string;
  /** The slot to fill; null keeps the dialog closed. */
  slotId: string | null;
  /** This video's B-roll (the slot's product, Veo clips to extend). */
  assets: StudioAsset[];
  onClose: () => void;
  /** Runs before anything is sent (e.g. save pending timeline edits). */
  beforeRun?: () => Promise<void>;
  onDone: () => Promise<unknown> | void;
}) {
  const { t } = useT();
  const opened = !!slotId;
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!opened) {
      setAsk(null);
      setBusy(false);
      setUploadPct(null);
    }
  }, [opened]);

  const toolsQuery = useQuery({
    queryKey: ['video-studio', 'generate-tools', projectId, slotId],
    queryFn: () => videoStudioService.generateTools({ projectId, slotId: slotId ?? undefined }),
    enabled: opened,
    retry: false,
    staleTime: 15_000,
  });
  const data = toolsQuery.data;
  const slot = data?.slots.find((s) => s.slotId === slotId) ?? data?.slots[0] ?? null;
  const tools = slot?.tools ?? data?.tools ?? [];

  const slotAsset = assets.find((a) => a.slotId === slotId) ?? null;
  const productId = slotAsset?.productId ?? null;
  const productQuery = useQuery({
    queryKey: ['product', productId, 'studio-photos'],
    queryFn: () => api.get<{ images?: string[] | null }>(`/products/${productId}`),
    enabled: opened && !!productId,
    retry: false,
    staleTime: 60_000,
  });
  const productPhotos = useMemo(
    () => (productQuery.data?.images ?? []).filter((u): u is string => typeof u === 'string' && /^https:\/\//i.test(u)),
    [productQuery.data],
  );
  const veoClips = useMemo(
    () => assets.filter((a) => a.provider === 'veo' && a.kind === 'ai_video' && a.status === 'ready').reverse(),
    [assets],
  );

  const platformRate = useCreditsPerUsd();
  const creditsOf = (amount: number) =>
    amount > 0 ? creditsForUsd(amount, data && data.creditsPerUsd > 0 ? data.creditsPerUsd : platformRate) : null;

  const finish = async (message: string) => {
    notifications.show({ color: 'success', message });
    onClose();
    await onDone();
  };

  /** Sends the choice; a cost refusal (price changed, or never asked) turns into the confirm. */
  const send = async (input: StudioGenerateWithInput, label: string) => {
    if (!slotId) return;
    setBusy(true);
    try {
      await videoStudioService.generateWith(projectId, slotId, input);
      await finish(input.tool === STUDIO_TOOL_OWN_MEDIA ? t('webStudioTools.done') : t('webStudioTools.started'));
    } catch (err) {
      const needed = costToConfirm(err);
      if (needed !== null && needed > 0) {
        setAsk({ input: { ...input, confirmCostUsd: undefined }, label, usd: needed, credits: creditsOf(needed) });
      } else {
        notifications.show({ color: 'danger', message: (err as Error).message });
      }
    } finally {
      setBusy(false);
    }
  };

  const onChoose = async ({ tool, prompt, veo }: GenerateWithChoice) => {
    if (!slotId) return;
    if (tool.id === STUDIO_TOOL_IMPORT) {
      fileRef.current?.click();
      return;
    }
    const input: StudioGenerateWithInput = {
      tool: tool.id,
      ...(prompt ? { prompt } : {}),
      ...(productId ? { productId } : {}),
      ...(veo ? { veo } : {}),
    };
    setBusy(true);
    try {
      await beforeRun?.();
      if (tool.costKind !== 'credits') {
        await send(input, tool.label);
        return;
      }
      // A paid tool: the server's price for this slot, shown before anything is made.
      const quote = await videoStudioService.quoteTool(projectId, slotId, tool.id);
      if (!quote.available) {
        notifications.show({
          color: 'warning',
          message: quote.unavailableReason || t('webStudioTools.unavailable', { tool: quote.label }),
        });
        return;
      }
      if (quote.confirmCostUsd > 0) {
        setAsk({
          input,
          label: quote.label,
          usd: quote.confirmCostUsd,
          credits: quote.credits && quote.credits > 0 ? quote.credits : creditsOf(quote.confirmCostUsd),
        });
        return;
      }
      await send({ ...input, confirmCostUsd: 0 }, quote.label);
    } catch (err) {
      notifications.show({ color: 'danger', message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!ask) return;
    const { input, label, usd: amount } = ask;
    setAsk(null);
    await send({ ...input, confirmCostUsd: amount }, label);
  };

  const onFile = async (file: File | undefined) => {
    if (!file || !slotId) return;
    const mime = videoMime(file);
    if (!mime) {
      notifications.show({ color: 'danger', message: t('webStudioTools.import.wrongType') });
      return;
    }
    if (file.size > STUDIO_IMPORT_MAX_BYTES) {
      notifications.show({
        color: 'danger',
        message: t('webStudioTools.import.tooBig', { mb: Math.round(STUDIO_IMPORT_MAX_BYTES / (1024 * 1024)) }),
      });
      return;
    }
    setBusy(true);
    setUploadPct(0);
    try {
      await beforeRun?.();
      await videoStudioService.importBroll(projectId, slotId, file, mime, (f) => setUploadPct(Math.round(f * 100)));
      await finish(t('webStudioTools.import.done'));
    } catch (err) {
      notifications.show({ color: 'danger', message: (err as Error).message });
    } finally {
      setBusy(false);
      setUploadPct(null);
    }
  };

  const cancelAsk = () => {
    setAsk(null);
    notifications.show({ message: t('webStudioTools.cancelled') });
  };

  return (
    <Modal
      opened={opened}
      onClose={() => !busy && onClose()}
      title={ask ? t('webStudioTools.confirm.title') : t('webStudioTools.title')}
      centered
      size="lg"
    >
      <input
        ref={fileRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
        hidden
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          void onFile(file);
        }}
      />
      {ask ? (
        <Stack gap="md">
          <Alert color="warning" p="sm" icon={<IconCoin size={18} />}>
            <Stack gap={4}>
              <Text size="sm">
                {t('webStudioTools.confirm.bodyCredits', { n: ask.credits ?? creditsOf(ask.usd) ?? '…' })}
              </Text>
              <Text size="xs" c="dimmed">
                {t('webStudioTools.confirm.tool', { tool: ask.label })}
              </Text>
            </Stack>
          </Alert>
          {data?.dryRun && (
            <Badge color="warning" variant="light">
              {t('webStudioProcess.dryRun.badge')}
            </Badge>
          )}
          <Group justify="flex-end" gap="xs">
            <Button variant="default" disabled={busy} onClick={cancelAsk}>
              {t('webStudioTools.cancel')}
            </Button>
            <Button loading={busy} onClick={confirm}>
              {t('webStudioTools.confirm.ok')}
            </Button>
          </Group>
        </Stack>
      ) : (
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t('webStudioTools.intro')}
          </Text>
          {uploadPct !== null && (
            <Stack gap={4}>
              <Text size="xs">{t('webStudioTools.import.uploading', { pct: uploadPct })}</Text>
              <Progress value={uploadPct} size="sm" animated />
            </Stack>
          )}
          {toolsQuery.isLoading ? (
            <Group gap="xs">
              <Loader size="sm" />
              <Text size="sm" c="dimmed">
                {t('webStudioTools.loading')}
              </Text>
            </Group>
          ) : toolsQuery.isError ? (
            <Alert color="danger" p="xs">
              {t('webStudioTools.loadFailed', { error: (toolsQuery.error as Error)?.message ?? '' })}
            </Alert>
          ) : (
            <GenerateWithPicker
              key={slotId ?? ''}
              tools={tools}
              suggestion={slot?.suggestion ?? null}
              currentToolId={slot?.currentToolId ?? null}
              productPhotos={productPhotos}
              veoClips={veoClips}
              busy={busy}
              onChoose={onChoose}
              onCancel={onClose}
            />
          )}
        </Stack>
      )}
    </Modal>
  );
}
