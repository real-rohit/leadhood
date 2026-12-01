'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Anchor, Button, Group, Modal, NumberInput, RangeSlider, SegmentedControl, Select, Stack, Switch, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBrandWhatsapp, IconForms, IconRocket } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import type { SocialPost } from '@/services/social.service';
import { MessagingGoalNote } from '@/components/meta-ads/MetaGoalPanels';

type Options =
  | { connected: false; reason: string }
  | {
      connected: true;
      adAccount: { id: string; name: string; currency: string; active: boolean };
      pageId: string | null;
      instagramUserId: string | null;
      forms: { id: string; name: string }[];
      defaults: { goal: 'whatsapp' | 'form'; dailyBudget: number; days: number; ageMin: number; ageMax: number };
      /** M1: Conversion leads for form boosts when the data supports it. */
      goals?: { qualityReady: boolean; recommendedStage: 'qualified' | 'visit' | 'purchase' | null };
    };

/**
 * Boost a post as a Meta ad, set up like the business's own lead ads: WhatsApp chat or an
 * instant form. Shows the total spend before anything is made; "Start now" off makes it paused.
 */
export function BoostPostModal({ post, onClose }: { post: SocialPost | null; onClose: () => void }) {
  const { t } = useT();
  const { data: options, isLoading } = useQuery({
    queryKey: ['social-boost-options'],
    queryFn: () => api.get<Options>('/social/boost/options'),
    enabled: Boolean(post),
    staleTime: 5 * 60_000,
  });
  const [goal, setGoal] = useState<'whatsapp' | 'form'>('whatsapp');
  const [formId, setFormId] = useState<string | null>(null);
  const [quality, setQuality] = useState(false);
  const [daily, setDaily] = useState<number>(500);
  const [days, setDays] = useState<number>(7);
  const [ages, setAges] = useState<[number, number]>([25, 60]);
  const [start, setStart] = useState(true);
  const [done, setDone] = useState<{ adsManagerUrl: string; started: boolean } | null>(null);

  useEffect(() => {
    if (!post) return;
    setDone(null);
    if (options?.connected) {
      setGoal(options.defaults.goal);
      setDaily(options.defaults.dailyBudget);
      setDays(options.defaults.days);
      setAges([options.defaults.ageMin, options.defaults.ageMax]);
      setFormId(options.forms[0]?.id ?? null);
      setQuality(Boolean(options.goals?.qualityReady));
    }
  }, [post, options]);

  const boost = useMutation({
    mutationFn: () =>
      api.post<{ adsManagerUrl: string; started: boolean }>(`/social/boost/posts/${post!.id}`, {
        goal,
        ...(goal === 'form' && formId ? { formId } : {}),
        ...(goal === 'form' ? { leadGoal: quality && options?.connected && options.goals?.qualityReady ? 'quality' : 'volume' } : {}),
        dailyBudget: daily,
        days,
        ageMin: ages[0],
        ageMax: ages[1],
        start,
      }),
    onSuccess: (r) => setDone(r),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const currency = options?.connected ? options.adAccount.currency : 'INR';
  const money = (n: number) => (currency === 'INR' ? `₹${n.toLocaleString('en-IN')}` : `${n.toLocaleString()} ${currency}`);
  const hasMedia = Boolean(post?.media?.length);

  return (
    <Modal opened={Boolean(post)} onClose={onClose} title={t('webMore.social.boostTitle')} size="lg">
      {isLoading ? (
        <Text size="sm" c="dimmed">{t('app.loading')}</Text>
      ) : !options?.connected ? (
        <Alert color="warning">{options?.reason ?? t('webMore.social.boostNoAds')}</Alert>
      ) : done ? (
        <Stack gap="sm">
          <Alert color="success">{done.started ? t('webMore.social.boostStarted') : t('webMore.social.boostPaused')}</Alert>
          <Anchor href={done.adsManagerUrl} target="_blank" rel="noreferrer" size="sm">
            {t('webMore.social.boostOpenAds')}
          </Anchor>
          <Group justify="flex-end">
            <Button onClick={onClose}>{t('app.close')}</Button>
          </Group>
        </Stack>
      ) : (
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t('webMore.social.boostHelp', { account: options.adAccount.name })}
          </Text>
          {!hasMedia && <Alert color="warning">{t('webMore.social.boostNeedsMedia')}</Alert>}
          <div>
            <Text size="sm" fw={500} mb={4}>{t('webMore.social.boostGoal')}</Text>
            <SegmentedControl
              fullWidth
              value={goal}
              onChange={(v) => setGoal(v as 'whatsapp' | 'form')}
              data={[
                { value: 'whatsapp', label: <Group gap={6} justify="center" wrap="nowrap"><IconBrandWhatsapp size={16} />{t('webMore.social.boostGoalWhatsapp')}</Group> },
                { value: 'form', label: <Group gap={6} justify="center" wrap="nowrap"><IconForms size={16} />{t('webMore.social.boostGoalForm')}</Group>, disabled: !options.forms.length },
              ]}
            />
            <Text size="xs" c="dimmed" mt={4}>
              {goal === 'whatsapp' ? t('webMore.social.boostGoalWhatsappHelp') : t('webMore.social.boostGoalFormHelp')}
            </Text>
          </div>
          {goal === 'form' && (
            <Select
              label={t('webMore.social.boostForm')}
              data={options.forms.map((f) => ({ value: f.id, label: f.name }))}
              value={formId}
              onChange={setFormId}
              allowDeselect={false}
            />
          )}
          {goal === 'form' && (
            <Switch
              checked={quality && Boolean(options.goals?.qualityReady)}
              disabled={!options.goals?.qualityReady}
              onChange={(e) => setQuality(e.currentTarget.checked)}
              label={t('webMetaGoals.boostQuality')}
              description={
                options.goals?.qualityReady
                  ? t('webMetaGoals.boostQualityReady', { stage: t(`webMetaGoals.stage.${options.goals.recommendedStage ?? 'qualified'}`) })
                  : t('webMetaGoals.boostQualityNotReady')
              }
            />
          )}
          {goal === 'whatsapp' && <MessagingGoalNote objective="whatsapp" />}
          <Group grow>
            <NumberInput
              label={t('webMore.social.boostDaily', { currency })}
              min={100}
              max={100000}
              step={100}
              thousandSeparator=","
              value={daily}
              onChange={(v) => setDaily(Number(v) || 0)}
            />
            <NumberInput label={t('webMore.social.boostDays')} min={1} max={30} value={days} onChange={(v) => setDays(Number(v) || 1)} />
          </Group>
          <div>
            <Text size="sm" fw={500}>{t('webMore.social.boostAges', { min: ages[0], max: ages[1] })}</Text>
            <RangeSlider min={18} max={65} minRange={5} value={ages} onChange={setAges} mt={6} mb="xs" />
            <Text size="xs" c="dimmed">{t('webMore.social.boostWhere')}</Text>
          </div>
          <Switch
            checked={start}
            onChange={(e) => setStart(e.currentTarget.checked)}
            label={t('webMore.social.boostStartNow')}
            description={start ? t('webMore.social.boostStartNowHelp') : t('webMore.social.boostPausedHelp')}
          />
          <Alert color={start ? 'warning' : 'info'} variant="light">
            <Text size="sm" fw={500}>
              {t('webMore.social.boostTotal', { total: money(daily * days), daily: money(daily), days })}
            </Text>
          </Alert>
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>{t('app.cancel')}</Button>
            <Button
              leftSection={<IconRocket size={16} />}
              loading={boost.isPending}
              disabled={!hasMedia || daily < 100 || (goal === 'form' && !formId)}
              onClick={() => boost.mutate()}
            >
              {start ? t('webMore.social.boostRun') : t('webMore.social.boostCreatePaused')}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
