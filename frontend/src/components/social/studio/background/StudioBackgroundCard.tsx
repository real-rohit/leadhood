'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  ColorInput,
  FileButton,
  Group,
  Image,
  Modal,
  SimpleGrid,
  Slider,
  Stack,
  Switch,
  Text,
  Textarea,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPhoto, IconSparkles, IconUpload } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import { cssVar } from '@/theme/tokens.generated';
import {
  videoStudioService,
  type StudioBgChoice,
  type StudioBgCurrent,
  type StudioBgFillKind,
  type StudioBgOptions,
  type StudioBgRemoval,
} from '@/services/video-studio.service';
import { errorText, studioCostToConfirm } from '../review/review.utils';
import {
  BG_COLOR_DEFAULT,
  BG_COLOR_SWATCHES as COLOR_SWATCHES,
  BG_FILLS,
  BG_KEY_DEFAULT,
  BG_KEY_SWATCHES as KEY_SWATCHES,
  BG_REMOVALS,
  bgChoiceProblem,
  bgFillAllowed,
  bgJobErrorKey,
  defaultBgChoice,
} from './background.utils';


/** One option tile: title, help line and its price ("Free" / "about N credits"). */
function OptionTile({
  title,
  help,
  price,
  selected,
  disabled,
  onClick,
  testId,
}: {
  title: string;
  help: string;
  price: string;
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <UnstyledButton
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      aria-pressed={selected}
      style={{
        border: `1px solid ${selected ? cssVar.action.primary : cssVar.border.default}`,
        background: selected ? cssVar.action.primaryFaint : 'transparent',
        borderRadius: 8,
        padding: 10,
        opacity: disabled ? 0.45 : 1,
        cursor: disabled ? 'not-allowed' : 'pointer',
        textAlign: 'left',
      }}
    >
      <Stack gap={2}>
        <Group justify="space-between" gap={4} wrap="nowrap">
          <Text size="sm" fw={600}>
            {title}
          </Text>
          <Badge size="xs" variant="light" color={price ? 'primary' : 'gray'}>
            {price}
          </Badge>
        </Group>
        <Text size="xs" c="dimmed">
          {help}
        </Text>
      </Stack>
    </UnstyledButton>
  );
}

/**
 * Edit step card: change the background behind the speaker (green screen, AI portrait cut-out
 * or soft blur; blur, colour, brand colour, own picture / clip, Studio backdrop or AI picture;
 * AI fine-tune; or let the AI do it all). Every option shows its price before it is picked; a
 * paid choice is confirmed first and never charged above the quote.
 */
export function StudioBackgroundCard({
  projectId,
  beforeRun,
  onDone,
}: {
  projectId: string;
  /** Save pending editor changes first. */
  beforeRun?: () => Promise<void>;
  /** The project changed (reload it). */
  onDone: () => void;
}) {
  const { t } = useT();
  const { cost } = useCreditText();
  const [open, setOpen] = useState(false);

  const options = useQuery({
    queryKey: ['video-studio', 'background', projectId],
    queryFn: () => videoStudioService.backgroundOptions(projectId),
    retry: false,
    refetchInterval: (q) => ((q.state.data as StudioBgOptions | undefined)?.current?.status === 'working' ? 4000 : false),
  });
  const current = options.data?.current ?? null;
  const wasWorking = useRef(false);
  useEffect(() => {
    if (current?.status === 'working') wasWorking.current = true;
    else if (wasWorking.current && current) {
      wasWorking.current = false;
      if (current.status === 'ready') notifications.show({ color: 'success', message: t('webStudioBackground.readyNow') });
      onDone();
    }
  }, [current, onDone, t]);

  const remove = useMutation({
    mutationFn: () => videoStudioService.removeBackground(projectId),
    onSuccess: () => {
      notifications.show({ message: t('webStudioBackground.removed') });
      void options.refetch();
      onDone();
    },
    onError: (e) => notifications.show({ color: 'danger', message: errorText(e) }),
  });

  return (
    <Card withBorder radius="md" p="md" data-testid="studio-background-card">
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
        <Stack gap={2} style={{ flex: 1, minWidth: 220 }}>
          <Group gap="xs">
            <IconPhoto size={18} />
            <Text fw={600}>{t('webStudioBackground.title')}</Text>
            {current && (
              <Badge
                variant="light"
                color={current.status === 'ready' ? 'success' : current.status === 'failed' ? 'danger' : 'warning'}
              >
                {t(`webStudioBackground.status.${current.status}`)}
              </Badge>
            )}
          </Group>
          <Text size="xs" c="dimmed">
            {current ? summary(current, t) : t('webStudioBackground.help')}
          </Text>
          {current?.status === 'failed' && current.error && (
            <Text size="xs" c="danger">
              {t(bgJobErrorKey(current.error))}
            </Text>
          )}
        </Stack>
        <Group gap="xs">
          {current && current.status !== 'working' && (
            <Button variant="subtle" color="gray" size="xs" loading={remove.isPending} onClick={() => remove.mutate()}>
              {t('webStudioBackground.remove')}
            </Button>
          )}
          <Button
            size="xs"
            variant="light"
            onClick={() => setOpen(true)}
            disabled={!options.data?.hasTimeline || current?.status === 'working'}
            data-testid="studio-background-open"
          >
            {current ? t('webStudioBackground.change') : t('webStudioBackground.open')}
          </Button>
        </Group>
      </Group>
      {options.isError && (
        <Text size="xs" c="danger" mt="xs">
          {errorText(options.error)}
        </Text>
      )}
      {open && options.data && (
        <BackgroundPicker
          projectId={projectId}
          options={options.data}
          cost={cost}
          beforeRun={beforeRun}
          onClose={() => setOpen(false)}
          onApplied={(started) => {
            setOpen(false);
            notifications.show({
              color: 'success',
              message: started ? t('webStudioBackground.started') : t('webStudioBackground.saved'),
            });
            void options.refetch();
            onDone();
          }}
        />
      )}
    </Card>
  );
}

function summary(bg: StudioBgCurrent, t: ReturnType<typeof useT>['t']): string {
  if (bg.auto) return t('webStudioBackground.summary.auto');
  return t('webStudioBackground.summary.line', {
    removal: t(`webStudioBackground.removal.${bg.removal}.title`),
    fill: t(`webStudioBackground.fill.${bg.fill.kind}.title`),
  });
}

function BackgroundPicker({
  projectId,
  options,
  cost,
  beforeRun,
  onClose,
  onApplied,
}: {
  projectId: string;
  options: StudioBgOptions;
  cost: (usd: number) => string;
  beforeRun?: () => Promise<void>;
  onClose: () => void;
  onApplied: (started: boolean) => void;
}) {
  const { t } = useT();
  const [choice, setChoice] = useState<StudioBgChoice>(() => defaultBgChoice(options.current));
  const [confirmUsd, setConfirmUsd] = useState<number | null>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const [uploadName, setUploadName] = useState<string | null>(null);
  const price = (usd: number) => (usd > 0 ? t('webStudioBackground.about', { cost: cost(usd) }) : t('webStudioBackground.free'));
  const problem = bgChoiceProblem(choice);

  // The frame as filmed + the key colour guessed from its border (once).
  const frame = useQuery({
    queryKey: ['video-studio', 'background', projectId, 'frame'],
    queryFn: () => videoStudioService.backgroundPreview(projectId),
    retry: false,
    staleTime: 10 * 60_000,
  });
  useEffect(() => {
    const key = frame.data?.keyColor;
    if (key && frame.data?.looksLikeScreen && !options.current?.chroma) {
      setChoice((c) => ({ ...c, removal: c.auto ? c.removal : 'chroma', chroma: { ...(c.chroma ?? { similarity: 0.18, spill: 0.6, color: key }), color: key } }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame.data?.keyColor]);

  // The exact cost of this choice now (parts already made cost 0).
  const choiceKey = JSON.stringify(choice);
  const quote = useQuery({
    queryKey: ['video-studio', 'background', projectId, 'quote', choiceKey],
    queryFn: () => videoStudioService.backgroundQuote(projectId, choice),
    enabled: !problem,
    retry: false,
    staleTime: 30_000,
  });

  const preview = useMutation({
    mutationFn: () => videoStudioService.backgroundPreview(projectId, choice),
    onError: (e) => notifications.show({ color: 'danger', message: errorText(e) }),
  });

  const apply = useMutation({
    mutationFn: async (confirm?: number) => {
      await beforeRun?.();
      return videoStudioService.setBackground(projectId, choice, confirm);
    },
    onSuccess: (r) => onApplied(r.started),
    onError: (e) => {
      const usd = studioCostToConfirm(e);
      if (usd !== null) setConfirmUsd(usd);
      else notifications.show({ color: 'danger', message: errorText(e) });
    },
  });

  const total = quote.data?.totalUsd ?? 0;
  const go = () => {
    if (total > 0) setConfirmUsd(total);
    else apply.mutate(undefined);
  };

  const setRemoval = (removal: StudioBgRemoval) =>
    setChoice((c) => {
      const next: StudioBgChoice = { ...c, auto: false, removal };
      if (!bgFillAllowed(removal, next.fill.kind)) next.fill = removal === 'soft' ? { kind: 'blur', blur: 0.6 } : { kind: 'library', libraryId: options.library[0]?.id };
      if (removal === 'chroma' && !next.chroma) next.chroma = { color: frame.data?.keyColor ?? BG_KEY_DEFAULT, similarity: 0.18, spill: 0.6 };
      if (removal === 'soft') next.polish = false;
      return next;
    });
  const setFill = (kind: StudioBgFillKind) =>
    setChoice((c) => ({
      ...c,
      auto: false,
      fill: {
        kind,
        ...(kind === 'blur' ? { blur: c.fill.blur ?? 0.6 } : {}),
        ...(kind === 'color' ? { color: c.fill.color ?? BG_COLOR_DEFAULT } : {}),
        ...(kind === 'brand' && options.brandColor ? { color: options.brandColor } : {}),
        ...(kind === 'library' ? { libraryId: c.fill.libraryId ?? options.library[0]?.id } : {}),
        ...((kind === 'image' || kind === 'video') && c.fill.mediaKey && (c.fill.kind === 'image' || c.fill.kind === 'video') ? { mediaKey: c.fill.mediaKey } : {}),
        ...(kind === 'ai' ? { prompt: c.fill.prompt ?? '' } : {}),
      },
    }));

  const pickColorFromFrame = (e: React.MouseEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    const rect = img.getBoundingClientRect();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(img, 0, 0);
    const x = Math.round(((e.clientX - rect.left) / rect.width) * img.naturalWidth);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * img.naturalHeight);
    const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
    const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    setChoice((c) => ({ ...c, auto: false, removal: 'chroma', chroma: { similarity: 0.18, spill: 0.6, ...(c.chroma ?? {}), color: hex } }));
  };

  const upload = async (file: File | null) => {
    if (!file) return;
    setUploading(0);
    try {
      const r = await videoStudioService.uploadBackground(projectId, file, file.type || 'application/octet-stream', setUploading);
      setUploadName(file.name);
      setChoice((c) => ({ ...c, auto: false, fill: { kind: r.kind, mediaKey: r.mediaKey } }));
    } catch (e) {
      notifications.show({ color: 'danger', message: errorText(e) });
    } finally {
      setUploading(null);
    }
  };

  const p = options.prices;
  const removalPrice: Record<StudioBgRemoval, number> = {
    chroma: p.removal.chromaUsd,
    portrait: p.removal.portraitUsd,
    soft: p.removal.softUsd,
  };
  const libraryOf = useMemo(() => Object.fromEntries(options.library.map((l) => [l.id, l])), [options.library]);
  const auto = choice.auto === true;

  return (
    <Modal opened onClose={onClose} title={t('webStudioBackground.title')} size="xl" centered>
      <Stack gap="md">
        {options.dryRun && (
          <Text size="xs" c="dimmed">
            {t('webStudioBackground.dryRun')}
          </Text>
        )}

        <OptionTile
          title={t('webStudioBackground.auto.title')}
          help={t('webStudioBackground.auto.help')}
          price={price(p.autoUsd)}
          selected={auto}
          testId="bg-auto"
          onClick={() => setChoice({ removal: 'portrait', fill: { kind: 'ai' }, polish: true, auto: true })}
        />

        <Stack gap={6}>
          <Text size="sm" fw={600}>
            {t('webStudioBackground.section.removal')}
          </Text>
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
            {BG_REMOVALS.map((r) => (
              <OptionTile
                key={r}
                testId={`bg-removal-${r}`}
                title={t(`webStudioBackground.removal.${r}.title`)}
                help={
                  r === 'portrait' && p.mattingSeconds > 0
                    ? t('webStudioBackground.removal.portrait.helpSeconds', { n: p.mattingSeconds })
                    : t(`webStudioBackground.removal.${r}.help`)
                }
                price={price(removalPrice[r])}
                selected={!auto && choice.removal === r}
                onClick={() => setRemoval(r)}
              />
            ))}
          </SimpleGrid>
        </Stack>

        {!auto && choice.removal === 'chroma' && (
          <Card withBorder p="sm" radius="md">
            <Stack gap="xs">
              <Group gap="xs" wrap="wrap">
                <Text size="sm">{t('webStudioBackground.chroma.keyColor')}</Text>
                {[...new Set([frame.data?.keyColor, ...KEY_SWATCHES].filter((c): c is string => !!c))].map((c) => (
                  <UnstyledButton
                    key={c}
                    aria-label={c}
                    onClick={() => setChoice((x) => ({ ...x, chroma: { similarity: 0.18, spill: 0.6, ...(x.chroma ?? {}), color: c } }))}
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 6,
                      background: c,
                      border: `2px solid ${choice.chroma?.color === c ? cssVar.action.primary : cssVar.border.default}`,
                    }}
                  />
                ))}
                <ColorInput
                  size="xs"
                  w={130}
                  value={choice.chroma?.color ?? BG_KEY_DEFAULT}
                  onChange={(v) => /^#[0-9a-f]{6}$/i.test(v) && setChoice((x) => ({ ...x, chroma: { similarity: 0.18, spill: 0.6, ...(x.chroma ?? {}), color: v.toLowerCase() } }))}
                />
              </Group>
              <Text size="xs" c="dimmed">
                {t('webStudioBackground.chroma.pickHint')}
              </Text>
              <Text size="xs">{t('webStudioBackground.chroma.strength')}</Text>
              <Slider
                min={0.02}
                max={0.6}
                step={0.01}
                value={choice.chroma?.similarity ?? 0.18}
                onChange={(v) => setChoice((x) => ({ ...x, chroma: { color: BG_KEY_DEFAULT, spill: 0.6, ...(x.chroma ?? {}), similarity: v } }))}
                label={(v) => v.toFixed(2)}
              />
              <Text size="xs">{t('webStudioBackground.chroma.spill')}</Text>
              <Slider
                min={0}
                max={1}
                step={0.05}
                value={choice.chroma?.spill ?? 0.6}
                onChange={(v) => setChoice((x) => ({ ...x, chroma: { color: BG_KEY_DEFAULT, similarity: 0.18, ...(x.chroma ?? {}), spill: v } }))}
                label={(v) => v.toFixed(2)}
              />
            </Stack>
          </Card>
        )}

        {!auto && (
          <Stack gap={6}>
            <Text size="sm" fw={600}>
              {t('webStudioBackground.section.fill')}
            </Text>
            <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
              {BG_FILLS.map((f) => (
                <OptionTile
                  key={f}
                  testId={`bg-fill-${f}`}
                  title={t(`webStudioBackground.fill.${f}.title`)}
                  help={t(`webStudioBackground.fill.${f}.help`)}
                  price={price(p.fill[`${f}Usd`] ?? 0)}
                  selected={choice.fill.kind === f || (f === 'image' && choice.fill.kind === 'video')}
                  disabled={!bgFillAllowed(choice.removal, f) || (f === 'brand' && !options.brandColor)}
                  onClick={() => setFill(f)}
                />
              ))}
            </SimpleGrid>

            {choice.fill.kind === 'blur' && (
              <Box>
                <Text size="xs">{t('webStudioBackground.fill.blur.strength')}</Text>
                <Slider min={0} max={1} step={0.05} value={choice.fill.blur ?? 0.6} onChange={(v) => setChoice((x) => ({ ...x, fill: { kind: 'blur', blur: v } }))} />
              </Box>
            )}
            {choice.fill.kind === 'color' && (
              <Group gap="xs" wrap="wrap">
                {COLOR_SWATCHES.map((c) => (
                  <UnstyledButton
                    key={c}
                    aria-label={c}
                    onClick={() => setChoice((x) => ({ ...x, fill: { kind: 'color', color: c } }))}
                    style={{ width: 24, height: 24, borderRadius: 6, background: c, border: `2px solid ${choice.fill.color === c ? cssVar.action.primary : cssVar.border.default}` }}
                  />
                ))}
                <ColorInput size="xs" w={130} value={choice.fill.color ?? ''} onChange={(v) => /^#[0-9a-f]{6}$/i.test(v) && setChoice((x) => ({ ...x, fill: { kind: 'color', color: v.toLowerCase() } }))} />
              </Group>
            )}
            {choice.fill.kind === 'brand' && options.brandColor && (
              <Group gap="xs">
                <Box style={{ width: 24, height: 24, borderRadius: 6, background: options.brandColor }} />
                <Text size="xs">{options.brandColor}</Text>
              </Group>
            )}
            {(choice.fill.kind === 'image' || choice.fill.kind === 'video') && (
              <Group gap="xs">
                <FileButton onChange={upload} accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime">
                  {(props) => (
                    <Button {...props} size="xs" variant="light" leftSection={<IconUpload size={14} />} loading={uploading !== null}>
                      {t('webStudioBackground.fill.upload')}
                    </Button>
                  )}
                </FileButton>
                <Text size="xs" c="dimmed">
                  {uploading !== null
                    ? t('webStudioBackground.uploading', { n: Math.round(uploading * 100) })
                    : uploadName ?? (choice.fill.mediaKey ? t('webStudioBackground.fill.uploaded') : t('webStudioBackground.fill.uploadHint'))}
                </Text>
              </Group>
            )}
            {choice.fill.kind === 'library' && (
              <SimpleGrid cols={{ base: 3, sm: 7 }} spacing="xs">
                {options.library.map((l) => (
                  <UnstyledButton
                    key={l.id}
                    onClick={() => setChoice((x) => ({ ...x, fill: { kind: 'library', libraryId: l.id } }))}
                    aria-pressed={choice.fill.libraryId === l.id}
                    style={{ borderRadius: 8, overflow: 'hidden', border: `2px solid ${choice.fill.libraryId === l.id ? cssVar.action.primary : 'transparent'}` }}
                  >
                    <Box style={{ height: 44, background: `linear-gradient(${libraryOf[l.id].from}, ${libraryOf[l.id].to})` }} />
                    <Text size="xs" ta="center" p={2}>
                      {t(`webStudioBackground.library.${l.id}` as AppKey)}
                    </Text>
                  </UnstyledButton>
                ))}
              </SimpleGrid>
            )}
            {choice.fill.kind === 'ai' && (
              <Textarea
                autosize
                minRows={2}
                maxLength={500}
                placeholder={t('webStudioBackground.fill.ai.placeholder')}
                value={choice.fill.prompt ?? ''}
                onChange={(e) => {
                  const prompt = e.currentTarget.value;
                  setChoice((x) => ({ ...x, fill: { kind: 'ai', prompt } }));
                }}
              />
            )}
          </Stack>
        )}

        {!auto && (
          <Group justify="space-between" wrap="nowrap" gap="xs">
            <Stack gap={0}>
              <Switch
                checked={!!choice.polish}
                disabled={choice.removal === 'soft'}
                onChange={(e) => {
                  const polish = e.currentTarget.checked;
                  setChoice((x) => ({ ...x, polish }));
                }}
                label={t('webStudioBackground.polish.title')}
                data-testid="bg-polish"
              />
              <Text size="xs" c="dimmed" ml={46}>
                {t('webStudioBackground.polish.help')}
              </Text>
            </Stack>
            <Badge variant="light">{price(p.polishUsd)}</Badge>
          </Group>
        )}

        <SimpleGrid cols={2} spacing="xs">
          <Stack gap={4}>
            <Text size="xs" c="dimmed">
              {t('webStudioBackground.frame')}
            </Text>
            {frame.data?.frame ? (
              <img
                src={frame.data.frame}
                alt={t('webStudioBackground.frame')}
                onClick={pickColorFromFrame}
                style={{ width: '100%', maxHeight: 280, objectFit: 'contain', cursor: 'crosshair', borderRadius: 8 }}
              />
            ) : (
              <Text size="xs" c="dimmed">
                {frame.isLoading ? t('webStudioBackground.loadingFrame') : t('webStudioBackground.noFrame')}
              </Text>
            )}
          </Stack>
          <Stack gap={4}>
            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                {t('webStudioBackground.previewTitle')}
              </Text>
              <Button size="compact-xs" variant="light" onClick={() => preview.mutate()} loading={preview.isPending} disabled={!!problem || auto}>
                {t('webStudioBackground.previewButton')}
              </Button>
            </Group>
            {preview.data?.preview ? (
              <Image src={preview.data.preview} alt={t('webStudioBackground.previewTitle')} radius="md" mah={280} fit="contain" />
            ) : (
              <Text size="xs" c="dimmed">
                {auto ? t('webStudioBackground.previewAuto') : t('webStudioBackground.previewHint')}
              </Text>
            )}
          </Stack>
        </SimpleGrid>

        {problem && (
          <Alert color="warning" variant="light">
            {t(problem)}
          </Alert>
        )}

        {confirmUsd !== null ? (
          <Alert color="primary" variant="light" icon={<IconSparkles size={16} />}>
            <Stack gap="xs">
              <Text size="sm">{t('webStudioBackground.confirmBody', { cost: cost(confirmUsd) })}</Text>
              {quote.data && quote.data.lines.length > 0 && (
                <Stack gap={0}>
                  {quote.data.lines.map((l) => (
                    <Text size="xs" key={l.item}>
                      {t(`webStudioBackground.line.${l.item}`)} · {cost(l.usd)}
                    </Text>
                  ))}
                </Stack>
              )}
              <Group justify="flex-end" gap="xs">
                <Button variant="default" size="xs" onClick={() => setConfirmUsd(null)}>
                  {t('webStudioBackground.cancel')}
                </Button>
                <Button size="xs" loading={apply.isPending} onClick={() => apply.mutate(confirmUsd)} data-testid="bg-confirm">
                  {t('webStudioBackground.confirm', { cost: cost(confirmUsd) })}
                </Button>
              </Group>
            </Stack>
          </Alert>
        ) : (
          <Group justify="space-between" wrap="wrap">
            <Text size="sm" data-testid="bg-total">
              {quote.isLoading && !problem
                ? '…'
                : total > 0
                  ? t('webStudioBackground.total', { cost: cost(total) })
                  : t('webStudioBackground.totalFree')}
            </Text>
            <Group gap="xs">
              <Button variant="default" onClick={onClose}>
                {t('webStudioBackground.cancel')}
              </Button>
              <Button onClick={go} disabled={!!problem || quote.isLoading || quote.isError} loading={apply.isPending} data-testid="bg-apply">
                {total > 0 ? t('webStudioBackground.applyPaid', { cost: cost(total) }) : t('webStudioBackground.apply')}
              </Button>
            </Group>
          </Group>
        )}
        {quote.isError && (
          <Text size="xs" c="danger">
            {errorText(quote.error)}
          </Text>
        )}
      </Stack>
    </Modal>
  );
}
