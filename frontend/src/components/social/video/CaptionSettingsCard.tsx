'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Loader, NumberInput, SegmentedControl, Stack, Switch, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  CAPTIONS_KEY,
  CaptionsService,
  type CaptionCorner,
  type CaptionPosition,
  type CaptionSettings,
} from '@/services/videos.service';
import { useT } from '@/i18n/app';
import { CaptionStyleCards } from './CaptionStyleCards';

/**
 * Social Media → Videos → Avatar video → Captions: the one place the owner sets how animated
 * captions are made (automatic on/off, style, position, logo, optional monthly limit).
 */
export function CaptionSettingsCard() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data, isLoading, isError } = useQuery({ queryKey: CAPTIONS_KEY, queryFn: () => CaptionsService.settings() });
  const [form, setForm] = useState<CaptionSettings | null>(null);
  useEffect(() => {
    if (data) setForm(data.settings);
  }, [data]);

  const save = useMutation({
    mutationFn: (patch: Partial<CaptionSettings>) => CaptionsService.updateSettings(patch),
    onSuccess: (res) => {
      queryClient.setQueryData(CAPTIONS_KEY, res);
      notifications.show({ color: 'success', message: t('webVideo.cap.set.saved') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  if (isLoading) return <Loader size="sm" />;
  if (isError || !data || !form) return <Alert color="danger">{t('webVideo.cap.set.loadError')}</Alert>;
  const canEdit = data.canEdit !== false;
  const set = <K extends keyof CaptionSettings>(k: K, v: CaptionSettings[K]) => setForm({ ...form, [k]: v });
  const limitOn = form.monthlyLimit !== null;
  const usage =
    data.settings.monthlyLimit !== null
      ? t('webVideo.cap.set.usageOf', { n: data.usageThisMonth, max: data.settings.monthlyLimit })
      : t('webVideo.cap.set.usage', { n: data.usageThisMonth });

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="md">
        <div>
          <Title order={4}>{t('webVideo.cap.set.title')}</Title>
          <Text size="sm" c="dimmed">{t('webVideo.cap.set.desc')}</Text>
        </div>
        {!canEdit && <Alert color="info" p="xs">{t('webVideo.cap.set.ownerOnly')}</Alert>}

        <Switch
          label={t('webVideo.cap.set.auto')}
          description={t('webVideo.cap.set.autoHelp')}
          checked={form.autoCaptions}
          disabled={!canEdit}
          onChange={(e) => set('autoCaptions', e.currentTarget.checked)}
        />

        <Stack gap={6}>
          <Text size="sm" fw={500}>{t('webVideo.cap.style')}</Text>
          <CaptionStyleCards value={form.style} onChange={(s) => set('style', s)} disabled={!canEdit} />
        </Stack>

        <Stack gap={6}>
          <Text size="sm" fw={500}>{t('webVideo.cap.position')}</Text>
          <SegmentedControl
            maw={360}
            value={form.position}
            disabled={!canEdit}
            onChange={(v) => set('position', v as CaptionPosition)}
            data={[
              { value: 'bottom', label: t('webVideo.cap.position.bottom') },
              { value: 'middle', label: t('webVideo.cap.position.middle') },
            ]}
          />
        </Stack>

        <Switch
          label={t('webVideo.cap.showLogo')}
          description={data?.hasLogo === false ? t('webVideo.cap.noLogo') : undefined}
          checked={form.showLogo}
          disabled={!canEdit}
          onChange={(e) => set('showLogo', e.currentTarget.checked)}
        />
        {form.showLogo && (
          <Stack gap={6}>
            <Text size="sm" fw={500}>{t('webVideo.cap.logoCorner')}</Text>
            <SegmentedControl
              maw={360}
              value={form.logoCorner}
              disabled={!canEdit}
              onChange={(v) => set('logoCorner', v as CaptionCorner)}
              data={[
                { value: 'top_right', label: t('webVideo.cap.corner.top_right') },
                { value: 'top_left', label: t('webVideo.cap.corner.top_left') },
              ]}
            />
          </Stack>
        )}

        <Switch
          label={t('webVideo.cap.set.limit')}
          description={t('webVideo.cap.set.limitHelp')}
          checked={limitOn}
          disabled={!canEdit}
          onChange={(e) => set('monthlyLimit', e.currentTarget.checked ? (data.settings.monthlyLimit ?? 20) : null)}
        />
        {limitOn && (
          <NumberInput
            label={t('webVideo.cap.set.limitNumber')}
            maw={240}
            min={1}
            max={500}
            allowDecimal={false}
            disabled={!canEdit}
            value={form.monthlyLimit ?? 20}
            onChange={(v) => set('monthlyLimit', typeof v === 'number' ? Math.min(500, Math.max(1, Math.round(v))) : 20)}
          />
        )}

        <Text size="sm" c="dimmed">{usage}</Text>
        {canEdit && (
          <Button maw={240} loading={save.isPending} onClick={() => save.mutate(form)}>
            {t('webVideo.cap.set.save')}
          </Button>
        )}
      </Stack>
    </Card>
  );
}
