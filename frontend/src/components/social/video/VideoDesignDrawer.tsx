'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, ColorInput, Drawer, Group, Loader, SegmentedControl, Select, SimpleGrid, Slider, Stack, Text, TextInput } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { VIDEO_DESIGN_KEY, VideosService, type VideoDesign, type VideoLook } from '@/services/videos.service';
import { LOOK_LABEL, LookCards } from './LookCards';
import { VideoMusicSection } from './VideoMusicSection';
import type { AppKey } from '@/i18n/app';

// Colors baked into the rendered video (saved setting values), not UI colors.
// eslint-disable-next-line no-restricted-syntax -- video pixel color
const LOGO_CARD_WHITE = '#ffffff';
// eslint-disable-next-line no-restricted-syntax -- transparency checkerboard preview
const CHECKER = 'repeating-conic-gradient(#ccc 0% 25%, #fff 0% 50%)';

/** The "Match the content" rules, in the order the backend checks them (video-plan.util lookForContent). */
const SMART_RULES: { when: AppKey; look: VideoLook }[] = [
  { when: 'webVideo.design.ruleOffer', look: 'bold_pop' },
  { when: 'webVideo.design.ruleNew', look: 'bold_pop' },
  { when: 'webVideo.design.ruleReview', look: 'showroom_night' },
  { when: 'webVideo.design.ruleMarble', look: 'marble_luxe' },
  { when: 'webVideo.design.ruleGranite', look: 'earth_stone' },
  { when: 'webVideo.design.ruleCatalogue', look: 'clean_white' },
  { when: 'webVideo.design.ruleProject', look: 'showroom_night' },
];

/**
 * Video design (owner/admin): which looks product videos use, and whether automatic videos
 * rotate through them (each one different) or all use one look; "My brand" colours.
 */
export function VideoDesignDrawer({ opened, onClose, canEdit }: { opened: boolean; onClose: () => void; canEdit: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const isPhone = useMediaQuery('(max-width: 36em)');
  const { data, isLoading, error } = useQuery({ queryKey: VIDEO_DESIGN_KEY, queryFn: () => VideosService.design(), enabled: opened });
  const [form, setForm] = useState<VideoDesign | null>(null);
  useEffect(() => {
    if (opened && data) setForm(data);
  }, [opened, data]);

  const save = useMutation({
    mutationFn: (f: VideoDesign) =>
      VideosService.updateDesign({
        looks: f.looks,
        mode: f.mode,
        singleLook: f.mode === 'single' ? f.singleLook : f.singleLook ?? null,
        brandBg1: f.brandColors.bg1 || null,
        brandBg2: f.brandColors.bg2 || null,
        brandAccent: f.brandColors.accent || null,
        logoCardColor: f.logoCard?.color || LOGO_CARD_WHITE,
        logoCardTransparency: f.logoCard?.transparency ?? 100,
        ctaWhatsappNumber: f.ctaWhatsappNumber?.trim() || null,
      }),
    onSuccess: (fresh) => {
      qc.setQueryData(VIDEO_DESIGN_KEY, fresh);
      notifications.show({ color: 'success', message: t('webVideo.design.saved') });
      onClose();
    },
    onError: (e) => notifications.show({ color: 'danger', message: (e as Error)?.message || t('webVideo.design.failed') }),
  });

  // Make older videos again with today's design (number, look, logo, music); save the design first.
  const remakeAll = useMutation({
    mutationFn: async () => {
      // A failed save (e.g. a wrong number) stops here: nothing is remade with the old design.
      if (form) await save.mutateAsync(form);
      return VideosService.regenerateAll();
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['marketing-videos'] });
      notifications.show({
        color: r.queued ? 'success' : 'warning',
        message: t('webVideo.design.remakeDone', { queued: r.queued, left: r.left }) + (r.note && !r.queued ? ` ${r.note}` : ''),
      });
    },
    onError: (e) => notifications.show({ color: 'danger', message: (e as Error)?.message }),
  });

  const toggle = (look: VideoLook | 'auto') => {
    if (look === 'auto' || !form) return;
    const has = form.looks.includes(look);
    const looks = has ? form.looks.filter((l) => l !== look) : [...form.looks, look];
    if (!looks.length) return; // keep at least one
    setForm({ ...form, looks, singleLook: form.singleLook && looks.includes(form.singleLook) ? form.singleLook : looks[0] });
  };
  const color = (key: 'bg1' | 'bg2' | 'accent', v: string) =>
    form && setForm({ ...form, brandColors: { ...form.brandColors, [key]: v || null } });

  return (
    <Drawer opened={opened} onClose={onClose} position="right" size={isPhone ? "100%" : "lg"} title={t('webVideo.design.title')}>
      {isLoading || !form ? (
        error ? <Alert color="danger">{(error as Error).message}</Alert> : <Loader />
      ) : (
        <Stack gap="md">
          <Text size="sm" c="dimmed">{t('webVideo.design.intro')}</Text>
          <Stack gap={4}>
            <Text size="sm" fw={600}>{t('webVideo.design.howLabel')}</Text>
            <SegmentedControl
              fullWidth
              orientation={isPhone ? 'vertical' : 'horizontal'}
              disabled={!canEdit}
              value={form.mode}
              onChange={(v) => setForm({ ...form, mode: v as VideoDesign['mode'], singleLook: form.singleLook ?? form.looks[0] })}
              data={[
                { value: 'smart', label: t('webVideo.design.smart') },
                { value: 'rotate', label: t('webVideo.design.rotate') },
                { value: 'single', label: t('webVideo.design.single') },
              ]}
            />
            <Text size="xs" c="dimmed">
              {form.mode === 'smart'
                ? t('webVideo.design.smartHelp')
                : form.mode === 'rotate'
                  ? t('webVideo.design.rotateHelp')
                  : t('webVideo.design.singleHelp')}
            </Text>
            {form.mode === 'smart' && (
              <Stack gap={2} mt={4}>
                {SMART_RULES.map((r) => (
                  <Group key={r.look} gap={6} wrap="nowrap">
                    <Text size="xs" style={{ minWidth: 0, flex: 1 }}>{t(r.when)}</Text>
                    <Text size="xs" fw={600}>→ {t(LOOK_LABEL[r.look])}</Text>
                  </Group>
                ))}
                <Text size="xs" c="dimmed">{t('webVideo.design.smartElse')}</Text>
              </Stack>
            )}
          </Stack>
          {form.mode === 'single' ? (
            <Select
              label={t('webVideo.design.singleLabel')}
              disabled={!canEdit}
              value={form.singleLook ?? form.looks[0]}
              onChange={(v) => v && setForm({ ...form, singleLook: v as VideoLook, looks: form.looks.includes(v as VideoLook) ? form.looks : [...form.looks, v as VideoLook] })}
              data={(Object.keys(LOOK_LABEL) as VideoLook[]).map((l) => ({ value: l, label: t(LOOK_LABEL[l]) }))}
              allowDeselect={false}
            />
          ) : (
            <Stack gap={4}>
              <Text size="sm" fw={600}>{t('webVideo.design.looksLabel')}</Text>
              <LookCards swatches={form.swatches} selected={form.looks} onToggle={canEdit ? toggle : () => undefined} />
            </Stack>
          )}
          {/* Only matters when the My brand look is in use. */}
          {(form.mode === 'single' ? form.singleLook === 'my_brand' : form.looks.includes('my_brand')) && (
          <Stack gap={4}>
            <Text size="sm" fw={600}>{t('webVideo.design.brandTitle')}</Text>
            <Text size="xs" c="dimmed">{t('webVideo.design.brandHelp')}</Text>
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
              <ColorInput disabled={!canEdit} label={t('webVideo.design.bg1')} value={form.brandColors.bg1 ?? ''} onChange={(v) => color('bg1', v)} placeholder={form.swatches.my_brand?.bg1} format="hex" />
              <ColorInput disabled={!canEdit} label={t('webVideo.design.bg2')} value={form.brandColors.bg2 ?? ''} onChange={(v) => color('bg2', v)} placeholder={form.swatches.my_brand?.bg2} format="hex" />
              <ColorInput disabled={!canEdit} label={t('webVideo.design.accent')} value={form.brandColors.accent ?? ''} onChange={(v) => color('accent', v)} placeholder={form.swatches.my_brand?.accent} format="hex" />
            </SimpleGrid>
          </Stack>
          )}
          <Stack gap={4}>
            <Text size="sm" fw={600}>{t('webVideo.design.ctaTitle')}</Text>
            <TextInput
              disabled={!canEdit}
              label={t('webVideo.design.ctaNumber')}
              description={t('webVideo.design.ctaNumberHelp')}
              placeholder="919252101111"
              value={form.ctaWhatsappNumber ?? ''}
              onChange={(e) => setForm({ ...form, ctaWhatsappNumber: e.currentTarget.value })}
              maw={320}
            />
            {canEdit && (
              <Group gap="xs" mt={4}>
                <Button
                  size="xs"
                  variant="light"
                  loading={remakeAll.isPending}
                  onClick={() => void askConfirm(t('webVideo.design.remakeConfirm')).then((ok) => ok && remakeAll.mutate())}
                >
                  {t('webVideo.design.remakeAll')}
                </Button>
                <Text size="xs" c="dimmed">{t('webVideo.design.remakeHelp')}</Text>
              </Group>
            )}
          </Stack>
          <Stack gap={4}>
            <Text size="sm" fw={600}>{t('webVideo.design.logoTitle')}</Text>
            <Text size="xs" c="dimmed">{t('webVideo.design.logoHelp')}</Text>
            <Group align="flex-end" gap="md" wrap="wrap">
              <ColorInput
                w={180}
                disabled={!canEdit}
                label={t('webVideo.design.logoCardColor')}
                value={form.logoCard?.color ?? LOGO_CARD_WHITE}
                onChange={(v) => setForm({ ...form, logoCard: { color: v || LOGO_CARD_WHITE, transparency: form.logoCard?.transparency ?? 100 } })}
                format="hex"
              />
              <div style={{ flex: 1, minWidth: 200 }}>
                <Text size="xs" fw={500}>
                  {t('webVideo.design.logoTransparency', { n: form.logoCard?.transparency ?? 100 })}
                </Text>
                <Slider
                  disabled={!canEdit}
                  min={0}
                  max={100}
                  step={5}
                  value={form.logoCard?.transparency ?? 100}
                  onChange={(v) => setForm({ ...form, logoCard: { color: form.logoCard?.color ?? LOGO_CARD_WHITE, transparency: v } })}
                  label={(v) => `${v}%`}
                />
              </div>
              {/* What the end card shows: the card colour at its opacity behind a sample logo. */}
              <div
                style={{
                  width: 72,
                  height: 44,
                  borderRadius: 8,
                  backgroundImage: CHECKER,
                  backgroundSize: '12px 12px',
                  display: 'grid',
                  placeItems: 'center',
                }}
              >
                <div
                  style={{
                    padding: '4px 8px',
                    borderRadius: 6,
                    fontSize: 11,
                    fontWeight: 700,
                    background: `color-mix(in srgb, ${form.logoCard?.color ?? LOGO_CARD_WHITE} ${100 - (form.logoCard?.transparency ?? 100)}%, transparent)`,
                  }}
                >
                  LOGO
                </div>
              </div>
            </Group>
          </Stack>
          <VideoMusicSection canEdit={canEdit} />
          {!canEdit && <Text size="xs" c="dimmed">{t('webVideo.design.ownerOnly')}</Text>}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>{t('app.cancel')}</Button>
            {canEdit && (
              <Button loading={save.isPending} onClick={() => save.mutate(form)}>
                {t('webVideo.design.save')}
              </Button>
            )}
          </Group>
        </Stack>
      )}
    </Drawer>
  );
}
