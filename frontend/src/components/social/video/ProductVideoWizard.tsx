'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Group,
  Loader,
  MultiSelect,
  Select,
  SimpleGrid,
  Slider,
  Stack,
  Stepper,
  Switch,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { useElementSize } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconMovie, IconRefresh } from '@tabler/icons-react';
import { MarketingMaterialsService } from '@/services/marketing-materials.service';
import { SitesService } from '@/services/sites.service';
import {
  ASPECT_SIZE,
  VideoAspect,
  VideoCreateInput,
  VideoInput,
  VIDEO_DESIGN_KEY,
  type VideoLook,
  VideoTemplate,
  VideoTransition,
  VideosService,
} from '@/services/videos.service';
import { LOOK_LABEL, LookCards } from './LookCards';
import { useT } from '@/i18n/app';
import { ASPECT_LABEL, TEMPLATE_TEXT, TRANSITION_LABEL, templateDesc, templateName } from './videoText';

export const VIDEOS_KEY = ['marketing-videos'];
const TEMPLATES_KEY = ['video-templates'];
const LAST_STEP = 3;

function ProductSearch({ value, onChange, max }: { value: string[]; onChange: (ids: string[]) => void; max: number }) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const { data = [] } = useQuery({ queryKey: ['video-products', q], queryFn: () => SitesService.products(q) });
  return (
    <MultiSelect
      label={t('webVideo.content.products')}
      description={`${t('webVideo.content.productsHelp')} ${t('webVideo.content.count', { n: value.length, max })}`}
      placeholder={t('webVideo.content.searchCatalogue')}
      searchable
      searchValue={q}
      onSearchChange={setQ}
      filter={({ options }) => options}
      maxValues={max}
      value={value}
      data={[
        ...value.map((id) => ({ value: id, label: names[id] ?? data.find((p) => p.id === id)?.name ?? t('webVideo.content.selected') })),
        ...data.filter((p) => !value.includes(p.id)).map((p) => ({ value: p.id, label: p.name })),
      ]}
      onChange={(ids) => {
        setNames((n) => ({ ...n, ...Object.fromEntries(data.map((p) => [p.id, p.name])) }));
        onChange(ids);
      }}
    />
  );
}

/** The composition drawn at its real pixel size inside a sandboxed iframe, scaled to fit. */
function PreviewFrame({ html, aspect }: { html: string; aspect: VideoAspect }) {
  const { t } = useT();
  const { ref, width } = useElementSize();
  const size = ASPECT_SIZE[aspect];
  const scale = width > 0 ? width / size.width : 0;
  const maxWidth = size.width > size.height ? 640 : size.width === size.height ? 420 : 320;
  return (
    <Box
      ref={ref}
      mx="auto"
      w="100%"
      maw={maxWidth}
      style={{
        aspectRatio: `${size.width} / ${size.height}`,
        overflow: 'hidden',
        borderRadius: 8,
        background: 'var(--color-overlay-media)',
        position: 'relative',
      }}
    >
      {scale > 0 && (
        <iframe
          title={t('webVideo.preview.title')}
          srcDoc={html}
          sandbox="allow-scripts"
          width={size.width}
          height={size.height}
          style={{
            border: 0,
            position: 'absolute',
            top: 0,
            left: 0,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            pointerEvents: 'none',
          }}
        />
      )}
    </Box>
  );
}

/**
 * Free product video in four steps: style & shape → content → text → live preview, then make it.
 * Templates and their limits come from GET /videos/templates; the preview is the same composition
 * the renderer uses, played in the browser (no render, no cost).
 */
export function ProductVideoWizard({ onDone }: { onDone: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [active, setActive] = useState(0);
  const [template, setTemplate] = useState<VideoTemplate>('product_spotlight');
  const [aspect, setAspect] = useState<VideoAspect>('9:16');
  // 'auto' = the org's Video design setting picks the look (rotating by default).
  const [look, setLook] = useState<VideoLook | 'auto'>('auto');
  // 'look' = the look's own transition.
  const [transition, setTransition] = useState<VideoTransition | 'look'>('look');
  const [seconds, setSeconds] = useState(3.5);
  const [productIds, setProductIds] = useState<string[]>([]);
  const [materialIds, setMaterialIds] = useState<string[]>([]);
  const [headline, setHeadline] = useState('');
  const [text, setText] = useState('');
  const [ctaText, setCtaText] = useState('');
  const [showPrice, setShowPrice] = useState(true);
  const [showLogo, setShowLogo] = useState(true);
  const [outro, setOutro] = useState(true);

  const { data: templates = [], isLoading: templatesLoading } = useQuery({
    queryKey: TEMPLATES_KEY,
    queryFn: () => VideosService.templates(),
    staleTime: 10 * 60_000,
  });
  const info = templates.find((tp) => tp.id === template) ?? templates[0];
  // The template actually used: the backend's first one when the default isn't offered.
  const tplId: VideoTemplate = info?.id ?? template;
  const uses = (input: VideoInput) => Boolean(info?.uses.includes(input));
  const maxProducts = info?.maxProducts || 6;
  const maxPhotos = info?.maxPhotos || 6;
  const minProducts = info?.minProducts ?? 0;
  const minPhotos = info?.minPhotos ?? 0;
  const pairs = info?.source === 'picked_pairs';

  const { data: design } = useQuery({ queryKey: VIDEO_DESIGN_KEY, queryFn: () => VideosService.design(), staleTime: 60_000 });
  const { data: materials = [], isLoading: materialsLoading } = useQuery({
    queryKey: ['marketing-materials'],
    queryFn: () => MarketingMaterialsService.list(),
  });
  const photoOptions = materials.filter((m) => m.mediaType === 'image').map((m) => ({ value: m.id, label: m.name }));

  // Keep choices valid for the picked template (allowed aspect/style/transition, scene limits).
  useEffect(() => {
    if (!info) return;
    if (!info.aspects.includes(aspect)) setAspect(info.aspects[0]);
    if (transition !== 'look' && !info.transitions.includes(transition)) setTransition('look');
    setProductIds((ids) => (ids.length > maxProducts ? ids.slice(0, maxProducts) : ids));
    setMaterialIds((ids) => (ids.length > maxPhotos ? ids.slice(0, maxPhotos) : ids));
    setSeconds(info.defaultSecondsPerScene);
    // Only a template change can make the current choices invalid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info?.id]);

  const body = (): VideoCreateInput => ({
    template: tplId,
    aspect,
    options: {
      ...(uses('products') && productIds.length ? { productIds } : {}),
      ...(uses('photos') && materialIds.length ? { materialIds } : {}),
      ...(uses('headline') && headline.trim() ? { headline: headline.trim() } : {}),
      ...(uses('text') && text.trim() ? { text: text.trim() } : {}),
      ...(uses('ctaText') && outro && ctaText.trim() ? { ctaText: ctaText.trim() } : {}),
      ...(uses('showPrice') ? { showPrice } : {}),
      ...(uses('secondsPerScene') ? { secondsPerScene: seconds } : {}),
      ...(look !== 'auto' ? { look } : {}),
      ...(transition !== 'look' ? { transition } : {}),
      showLogo,
      outro,
    },
  });
  const bodyKey = JSON.stringify(body());

  const preview = useMutation({ mutationFn: (input: VideoCreateInput) => VideosService.preview(input) });
  const [previewedKey, setPreviewedKey] = useState('');
  const runPreview = () => {
    setPreviewedKey(bodyKey);
    preview.mutate(body());
  };
  // Build the preview when the last step opens, and again only if something changed since.
  useEffect(() => {
    if (active === LAST_STEP && previewedKey !== bodyKey && !preview.isPending) runPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, bodyKey]);

  const create = useMutation({
    mutationFn: () => VideosService.create(body()),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webVideo.making') });
      queryClient.invalidateQueries({ queryKey: VIDEOS_KEY });
      onDone();
    },
    onError: (err: Error) => notifications.show({ color: 'danger', message: err.message }),
  });

  const contentProblem = useMemo(() => {
    if (uses('products') && minProducts > 0 && productIds.length < minProducts) {
      return t('webVideo.content.pickProducts', { n: minProducts });
    }
    if (uses('photos') && minPhotos > 0 && materialIds.length < minPhotos) {
      return t('webVideo.content.pickPhotos', { n: minPhotos });
    }
    if (pairs && materialIds.length % 2 === 1) return t('webVideo.content.pairsOdd');
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info?.id, minProducts, minPhotos, pairs, productIds.length, materialIds.length, t]);
  const canGoNext = active !== 1 || !contentProblem;
  const headlineKey = TEMPLATE_TEXT[tplId]?.headline ?? 'webVideo.text.headline';

  if (templatesLoading || !info) return <Loader size="sm" />;

  return (
    <Stack gap="md">
      <Stepper active={active} onStepClick={setActive} allowNextStepsSelect={false} size="sm">
        <Stepper.Step label={t('webVideo.step.style')}>
          <Stack gap="md" mt="md">
            <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="xs">
              {templates.map((tp) => (
                <UnstyledButton key={tp.id} onClick={() => setTemplate(tp.id)} aria-pressed={tplId === tp.id}>
                  <Card
                    withBorder
                    p="sm"
                    radius="md"
                    h="100%"
                    style={{ outline: tplId === tp.id ? '2px solid var(--mantine-color-primary-6)' : undefined }}
                  >
                    <Text fw={600} size="sm">{templateName(t, tp.id)}</Text>
                    <Text size="xs" c="dimmed">{templateDesc(t, tp.id)}</Text>
                  </Card>
                </UnstyledButton>
              ))}
            </SimpleGrid>
            <Select
              label={t('webVideo.shape')}
              data={info.aspects.map((a) => ({ value: a, label: t(ASPECT_LABEL[a]) }))}
              value={aspect}
              onChange={(v) => v && setAspect(v as VideoAspect)}
              allowDeselect={false}
            />
            <Box>
              <Text size="sm" fw={500} mb={4}>{t('webVideo.look')}</Text>
              <LookCards
                swatches={design?.swatches}
                selected={[look]}
                onToggle={(l) => setLook(l)}
                compact
                auto={{
                  next: design?.nextLook,
                  label: t('webVideo.lookAuto'),
                  hint:
                    design?.mode === 'smart'
                      ? t('webVideo.lookAutoSmart')
                      : design?.nextLook
                        ? t('webVideo.lookAutoNext', { look: t(LOOK_LABEL[design.nextLook]) })
                        : t('webVideo.lookAutoHint'),
                }}
              />
            </Box>
            <Select
              label={t('webVideo.transitionLabel')}
              data={[
                { value: 'look', label: t('webVideo.transitionFromLook') },
                ...info.transitions.map((tr) => ({ value: tr, label: t(TRANSITION_LABEL[tr]) })),
              ]}
              value={transition}
              onChange={(v) => v && setTransition(v as VideoTransition | 'look')}
              allowDeselect={false}
            />
            {uses('secondsPerScene') && (
              <Box>
                <Text size="sm" fw={500}>{t('webVideo.seconds', { n: seconds })}</Text>
                <Slider min={2} max={5} step={0.5} value={seconds} onChange={setSeconds} label={null} />
              </Box>
            )}
          </Stack>
        </Stepper.Step>

        <Stepper.Step label={t('webVideo.step.content')}>
          <Stack gap="md" mt="md">
            {uses('products') && <ProductSearch value={productIds} onChange={setProductIds} max={maxProducts} />}
            {uses('photos') && (
              <MultiSelect
                label={t('webVideo.content.photos')}
                description={`${
                  pairs
                    ? t('webVideo.content.beforeAfterHelp')
                    : minPhotos > 0
                      ? t('webVideo.content.pickPhotos', { n: minPhotos })
                      : t('webVideo.content.photosHelp')
                } ${t('webVideo.content.count', { n: materialIds.length, max: maxPhotos })}`}
                data={photoOptions}
                value={materialIds}
                onChange={setMaterialIds}
                searchable
                maxValues={maxPhotos}
                disabled={materialsLoading}
              />
            )}
            {uses('photos') && !materialsLoading && photoOptions.length === 0 && (
              <Alert color="warning" p="xs">
                <Text size="sm">{t('webVideo.content.noPhotos')}</Text>
              </Alert>
            )}
            {info.source === 'testimonials' && (
              <Text size="sm" c="dimmed">{t('webVideo.content.reviewsNote')}</Text>
            )}
            {!uses('products') && !uses('photos') && (
              <Text size="sm" c="dimmed">{t('webVideo.content.nothing')}</Text>
            )}
            {contentProblem && (
              <Alert color="warning" p="xs">
                <Text size="sm">{contentProblem}</Text>
              </Alert>
            )}
          </Stack>
        </Stepper.Step>

        <Stepper.Step label={t('webVideo.step.text')}>
          <Stack gap="md" mt="md">
            {uses('headline') && (
              <TextInput label={t(headlineKey)} value={headline} maxLength={120} onChange={(e) => setHeadline(e.currentTarget.value)} />
            )}
            {uses('text') && (
              <TextInput label={t('webVideo.text.line')} value={text} maxLength={200} onChange={(e) => setText(e.currentTarget.value)} />
            )}
            {uses('showPrice') && (
              <Switch
                label={t('webVideo.text.showPrice')}
                description={t('webVideo.text.showPriceHelp')}
                checked={showPrice}
                onChange={(e) => setShowPrice(e.currentTarget.checked)}
              />
            )}
            <Switch
              label={t('webVideo.text.showLogo')}
              description={t('webVideo.text.showLogoHelp')}
              checked={showLogo}
              onChange={(e) => setShowLogo(e.currentTarget.checked)}
            />
            <Switch
              label={t('webVideo.text.outro')}
              description={t('webVideo.text.outroHelp')}
              checked={outro}
              onChange={(e) => setOutro(e.currentTarget.checked)}
            />
            {outro && uses('ctaText') && (
              <TextInput
                label={t('webVideo.text.cta')}
                placeholder={t('webVideo.text.ctaPh')}
                value={ctaText}
                maxLength={40}
                onChange={(e) => setCtaText(e.currentTarget.value)}
              />
            )}
          </Stack>
        </Stepper.Step>

        <Stepper.Step label={t('webVideo.step.preview')}>
          <Stack gap="sm" mt="md">
            <Group justify="space-between" gap="xs">
              <Group gap="xs">
                <Badge color="success" variant="light">{t('webVideo.product.badge')}</Badge>
                {preview.data?.durationSeconds != null && (
                  <Badge color="neutral" variant="light">
                    {t('webVideo.preview.duration', { n: Math.round(preview.data.durationSeconds) })}
                  </Badge>
                )}
              </Group>
              <Button
                size="xs"
                variant="subtle"
                leftSection={<IconRefresh size={14} />}
                loading={preview.isPending}
                onClick={runPreview}
              >
                {t('webVideo.preview.refresh')}
              </Button>
            </Group>
            {preview.isPending ? (
              <Group gap="xs" justify="center" py="xl">
                <Loader size="sm" />
                <Text size="sm" c="dimmed">{t('webVideo.preview.loading')}</Text>
              </Group>
            ) : preview.isError ? (
              <Alert color="danger" p="xs">
                <Text size="sm">{t('webVideo.preview.failed', { error: (preview.error as Error)?.message || '' })}</Text>
              </Alert>
            ) : preview.data?.html ? (
              <PreviewFrame html={preview.data.html} aspect={aspect} />
            ) : null}
            <Text size="xs" c="dimmed">{t('webVideo.preview.help')}</Text>
          </Stack>
        </Stepper.Step>
      </Stepper>

      <Group justify="space-between">
        {active > 0 ? (
          <Button variant="default" onClick={() => setActive((s) => s - 1)}>
            {t('app.back')}
          </Button>
        ) : (
          <span />
        )}
        {active < LAST_STEP ? (
          <Button disabled={!canGoNext} onClick={() => setActive((s) => s + 1)}>
            {t('app.next')}
          </Button>
        ) : (
          <Button leftSection={<IconMovie size={16} />} loading={create.isPending} onClick={() => create.mutate()}>
            {t('webVideo.make')}
          </Button>
        )}
      </Group>
    </Stack>
  );
}
