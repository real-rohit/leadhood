'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Anchor, Button, Card, Group, NumberInput, Stack, Switch, Text } from '@mantine/core';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { OrganizationsService } from '@/services/organizations.service';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

/** Mirrors backend products/product-sharing-settings.util.ts (defaults + ranges). */
type ProductSharing = {
  productsPerReply: number;
  maxPhotosPerProduct: number;
  sendVideos: boolean;
  maxVideosPerProduct: number;
  skipAlreadySent: boolean;
  resendAfterDays: number;
  groupByVariety: boolean;
  lotsPerVariety: number;
  autoDescribeProducts: boolean;
  trackMissingDemand: boolean;
};

const DEFAULTS: ProductSharing = {
  productsPerReply: 3,
  maxPhotosPerProduct: 1,
  sendVideos: true,
  maxVideosPerProduct: 1,
  skipAlreadySent: true,
  resendAfterDays: 30,
  groupByVariety: true,
  lotsPerVariety: 3,
  autoDescribeProducts: true,
  trackMissingDemand: true,
};

/**
 * AI Orchestration → Product sharing: how many products, photos and videos the AI sends per reply,
 * repeats, stone descriptions and lost demand. Saved in organizations.settings.productSharing.
 */
export function ProductSharingSettings() {
  const queryClient = useQueryClient();
  const { t } = useT();
  const { data: settings, isLoading } = useQuery({
    queryKey: ['org-settings'],
    queryFn: OrganizationsService.getSettings,
  });

  const [form, setForm] = useState<ProductSharing>(DEFAULTS);

  useEffect(() => {
    if (settings?.productSharing) setForm({ ...DEFAULTS, ...settings.productSharing });
  }, [settings]);

  const set = <K extends keyof ProductSharing>(key: K, value: ProductSharing[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const num = (key: keyof ProductSharing) => (v: number | string) =>
    set(key, (typeof v === 'number' ? v : Number(v) || DEFAULTS[key]) as never);

  const describeAll = useMutation({
    mutationFn: () =>
      api.post<{ products: number; varietiesWithoutProfile: number }>('/products/catalog-profile-backfill', {}),
    onSuccess: (res) =>
      notifications.show({
        color: 'primary',
        message: t('webSettings.productSharing.describeStarted', { n: res.varietiesWithoutProfile, products: res.products }),
      }),
    onError: (err: any) =>
      notifications.show({
        color: 'danger',
        title: t('webSettings.productSharing.startFailed'),
        message: err?.response?.data?.message || err?.message || t('app.tryAgain'),
      }),
  });

  const save = useMutation({
    mutationFn: () => OrganizationsService.updateSettings({ productSharing: form }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['org-settings'] });
      notifications.show({ color: 'primary', message: t('webSettings.productSharing.saved') });
    },
    onError: (err: any) => {
      notifications.show({
        color: 'danger',
        title: t('app.notSaved'),
        message: err?.response?.data?.message || err?.message || t('app.tryAgain'),
      });
    },
  });

  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        {t('webSettings.productSharing.subtitle')}
      </Text>

      <Card withBorder radius="md" padding="md">
        <Stack gap="md">
          <Text fw={600}>{t('webSettings.productSharing.perReply')}</Text>
          <NumberInput
            label={t('webSettings.productSharing.perReplyLabel')}
            description={t('webSettings.productSharing.perReplyHelp')}
            value={form.productsPerReply}
            onChange={num('productsPerReply')}
            min={1}
            max={5}
            disabled={isLoading}
          />
          <Switch
            label={t('webSettings.productSharing.varietyFirst')}
            description={t('webSettings.productSharing.varietyFirstHelp')}
            checked={form.groupByVariety}
            onChange={(e) => set('groupByVariety', e.currentTarget.checked)}
            disabled={isLoading}
          />
          <NumberInput
            label={t('webSettings.productSharing.lotsPerVariety')}
            description={t('webSettings.productSharing.lotsPerVarietyHelp')}
            value={form.lotsPerVariety}
            onChange={num('lotsPerVariety')}
            min={1}
            max={5}
            disabled={isLoading}
          />
        </Stack>
      </Card>

      <Card withBorder radius="md" padding="md">
        <Stack gap="md">
          <Text fw={600}>{t('webSettings.productSharing.media')}</Text>
          <NumberInput
            label={t('webSettings.productSharing.photosPer')}
            description="1–3"
            value={form.maxPhotosPerProduct}
            onChange={num('maxPhotosPerProduct')}
            min={1}
            max={3}
            disabled={isLoading}
          />
          <Switch
            label={t('webSettings.productSharing.sendVideos')}
            description={t('webSettings.productSharing.sendVideosHelp')}
            checked={form.sendVideos}
            onChange={(e) => set('sendVideos', e.currentTarget.checked)}
            disabled={isLoading}
          />
          <NumberInput
            label={t('webSettings.productSharing.videosPer')}
            description="1–2"
            value={form.maxVideosPerProduct}
            onChange={num('maxVideosPerProduct')}
            min={1}
            max={2}
            disabled={isLoading || !form.sendVideos}
          />
        </Stack>
      </Card>

      <Card withBorder radius="md" padding="md">
        <Stack gap="md">
          <Text fw={600}>{t('webSettings.productSharing.repeats')}</Text>
          <Switch
            label={t('webSettings.productSharing.skipSent')}
            description={t('webSettings.productSharing.skipSentHelp')}
            checked={form.skipAlreadySent}
            onChange={(e) => set('skipAlreadySent', e.currentTarget.checked)}
            disabled={isLoading}
          />
          <NumberInput
            label={t('webSettings.productSharing.resendAfter')}
            description="1–365"
            value={form.resendAfterDays}
            onChange={num('resendAfterDays')}
            min={1}
            max={365}
            disabled={isLoading || !form.skipAlreadySent}
          />
        </Stack>
      </Card>

      <Card withBorder radius="md" padding="md">
        <Stack gap="md">
          <Text fw={600}>{t('webSettings.productSharing.descriptions')}</Text>
          <Switch
            label={t('webSettings.productSharing.autoDescribe')}
            description={t('webSettings.productSharing.autoDescribeHelp')}
            checked={form.autoDescribeProducts}
            onChange={(e) => set('autoDescribeProducts', e.currentTarget.checked)}
            disabled={isLoading}
          />
          <Group>
            <Button
              variant="light"
              onClick={() => describeAll.mutate()}
              loading={describeAll.isPending}
              disabled={isLoading}
            >
              {t('webSettings.productSharing.describeAll')}
            </Button>
            <Text size="xs" c="dimmed">
              {t('webSettings.productSharing.describeAllHelp')}
            </Text>
          </Group>
        </Stack>
      </Card>

      <Card withBorder radius="md" padding="md">
        <Stack gap="md">
          <Text fw={600}>{t('webSettings.productSharing.lostDemand')}</Text>
          <Switch
            label={t('webSettings.productSharing.trackMissing')}
            description={t('webSettings.productSharing.trackMissingHelp')}
            checked={form.trackMissingDemand}
            onChange={(e) => set('trackMissingDemand', e.currentTarget.checked)}
            disabled={isLoading}
          />
          <Anchor component={Link} href="/dashboard/products/missing-demand" size="sm">
            {t('webSettings.productSharing.openReport')}
          </Anchor>
        </Stack>
      </Card>

      <Group justify="space-between">
        <Button variant="subtle" onClick={() => setForm(DEFAULTS)} disabled={isLoading}>
          {t('webSettings.productSharing.resetDefaults')}
        </Button>
        <Button onClick={() => save.mutate()} loading={save.isPending} disabled={isLoading}>
          {t('app.save')}
        </Button>
      </Group>
    </Stack>
  );
}
