'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Anchor,
  Avatar,
  Badge,
  Button,
  Card,
  Checkbox,
  Collapse,
  Group,
  Image,
  Loader,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconRefresh, IconSparkles, IconWand } from '@tabler/icons-react';
import api from '@/utils/api';
import { SocialService } from '@/services/social.service';
import { contentLanguageKey } from './contentLanguage';
import { useT } from '@/i18n/app';

type Look = {
  id: string;
  name: string;
  own: boolean;
  avatarType: string | null;
  previewImageUrl: string | null;
  defaultVoiceId: string | null;
};
type Voice = { id: string; name: string; own: boolean; language: string | null; gender: string | null; previewAudioUrl?: string | null };
export type HeyGenOptions = {
  looks: Look[];
  voices: Voice[];
  credits: { unit: 'credits' | 'usd'; value: number | null } | null;
  plan: string | null;
  usage: { minutesThisMonth: number; monthlyMinuteCap: number | null };
};
type ScriptResult = {
  title: string;
  script: string;
  estimatedSeconds: number;
  unverifiedNumbers: string[];
};
type ProductHit = { id: string; name: string };

type Estimate = { estimatedSeconds: number; estimatedMinutes: number; minutesThisMonth: number; monthlyMinuteCap: number | null };

const errMsg = (e: unknown) => (e as Error)?.message || '';

/** Shared with the video chooser so both read one cached copy of the HeyGen account. */
export const HEYGEN_OPTIONS_KEY = ['heygen-options'];
export const fetchHeyGenOptions = () => api.get<HeyGenOptions>('heygen-videos/options');

/** Values to start from, e.g. "Make again" on a failed avatar video. */
export type HeyGenPrefill = {
  lookId?: string | null;
  voiceId?: string | null;
  aspect?: string | null;
  title?: string | null;
  script?: string | null;
};

const HEYGEN_ASPECTS = ['9:16', '16:9', '1:1'] as const;

/**
 * HeyGen talking-avatar video: pick your avatar and voice, write the script, check the length,
 * then make it on your HeyGen plan. The finished video lands in Marketing Materials and in the
 * video list, ready for posts and WhatsApp Status. Shown inside the Avatar video drawer.
 */
export function HeyGenVideoMaker({ prefill, onMade }: { prefill?: HeyGenPrefill; onMade?: () => void } = {}) {
  const { t } = useT();
  const qc = useQueryClient();
  const [lookId, setLookId] = useState<string | null>(prefill?.lookId || null);
  const [voiceId, setVoiceId] = useState<string | null>(prefill?.voiceId || null);
  const [aspect, setAspect] = useState<'9:16' | '16:9' | '1:1'>(
    HEYGEN_ASPECTS.find((a) => a === prefill?.aspect) ?? '9:16',
  );
  const [title, setTitle] = useState(prefill?.title || '');
  const [script, setScript] = useState(prefill?.script || '');
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  // AI script writer
  const [aiOpen, setAiOpen] = useState(false);
  const [productId, setProductId] = useState<string | null>(null);
  const [productSearch, setProductSearch] = useState('');
  const [searchFor, setSearchFor] = useState('');
  const [idea, setIdea] = useState('');
  const [language, setLanguageState] = useState<'hinglish' | 'hindi' | 'english'>('hinglish');
  const [languageTouched, setLanguageTouched] = useState(false);
  const setLanguage = (v: 'hinglish' | 'hindi' | 'english') => {
    setLanguageTouched(true);
    setLanguageState(v);
  };
  // Starts in the org's Content language (Social → AI planner), like the posts.
  const { data: contentProfile } = useQuery({
    queryKey: ['social-ai-profile'],
    queryFn: () => SocialService.ai.profile(),
    staleTime: 5 * 60_000,
  });
  useEffect(() => {
    if (!languageTouched && contentProfile?.strategy?.language) {
      setLanguageState(contentLanguageKey(contentProfile.strategy.language));
    }
  }, [contentProfile?.strategy?.language, languageTouched]);
  const [seconds, setSeconds] = useState<'15' | '30' | '60'>('30');
  const [mentionPrice, setMentionPrice] = useState(false);
  const [unverified, setUnverified] = useState<string[]>([]);
  useEffect(() => {
    const h = setTimeout(() => setSearchFor(productSearch.trim()), 300);
    return () => clearTimeout(h);
  }, [productSearch]);
  const { data: productHits } = useQuery({
    queryKey: ['heygen-product-search', searchFor],
    queryFn: () =>
      api.get<{ items?: ProductHit[] }>('/products', { limit: 15, isActive: true, ...(searchFor ? { search: searchFor } : {}) }),
    enabled: aiOpen,
    staleTime: 60_000,
  });
  const writeScript = useMutation({
    mutationFn: () =>
      api.post<ScriptResult>('heygen-videos/script', {
        productId,
        idea: idea.trim() || null,
        language,
        seconds: Number(seconds),
        mentionPrice,
      }),
    onSuccess: (r) => {
      setScript(r.script);
      if (!title.trim()) setTitle(r.title);
      setUnverified(r.unverifiedNumbers || []);
      setEstimate(null);
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });

  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: HEYGEN_OPTIONS_KEY,
    queryFn: fetchHeyGenOptions,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const reload = useMutation({
    mutationFn: () => api.get<HeyGenOptions>('heygen-videos/options?refresh=true'),
    onSuccess: (fresh) => qc.setQueryData(HEYGEN_OPTIONS_KEY, fresh),
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });

  const look = useMemo(() => data?.looks.find((l) => l.id === lookId) ?? null, [data, lookId]);
  const lookById = useMemo(() => new Map((data?.looks || []).map((l) => [l.id, l])), [data]);
  const voice = useMemo(
    () => data?.voices.find((v) => v.id === (voiceId || look?.defaultVoiceId)) ?? null,
    [data, voiceId, look],
  );
  const body = () => ({
    lookId,
    voiceId: voiceId || look?.defaultVoiceId || null,
    script,
    aspect,
    title: title.trim() || undefined,
  });
  const check = useMutation({
    mutationFn: () => api.post<Estimate>('heygen-videos', { ...body(), dryRun: true }),
    onSuccess: (e) => setEstimate(e),
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });
  const make = useMutation({
    mutationFn: () => api.post('heygen-videos', { ...body(), dryRun: false }),
    onSuccess: () => {
      setEstimate(null);
      setScript('');
      setTitle('');
      setUnverified([]);
      qc.invalidateQueries({ queryKey: ['marketing-videos'] });
      qc.invalidateQueries({ queryKey: HEYGEN_OPTIONS_KEY });
      notifications.show({ color: 'success', message: t('webMore.heygen.started') });
      onMade?.();
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });

  if (isLoading) return <Loader size="sm" />;
  if (error || !data) {
    return (
      <Stack gap="xs">
        <Text size="sm" c="dimmed">{errMsg(error) || t('webMore.heygen.notReady')}</Text>
        <Anchor component={Link} href="/dashboard/settings/organization/connected-apps" size="sm">
          {t('webMore.heygen.openConnectedApps')}
        </Anchor>
      </Stack>
    );
  }

  const lookOptions = [
    { group: t('webMore.heygen.yourAvatars'), items: data.looks.filter((l) => l.own).map((l) => ({ value: l.id, label: l.name })) },
    { group: t('webMore.heygen.stockAvatars'), items: data.looks.filter((l) => !l.own).map((l) => ({ value: l.id, label: l.name })) },
  ].filter((g) => g.items.length);
  const voiceOptions = [
    { group: t('webMore.heygen.yourVoices'), items: data.voices.filter((v) => v.own).map((v) => ({ value: v.id, label: v.name })) },
    {
      group: t('webMore.heygen.stockVoices'),
      items: data.voices.filter((v) => !v.own).map((v) => ({ value: v.id, label: [v.name, v.language].filter(Boolean).join(' · ') })),
    },
  ].filter((g) => g.items.length);
  const cap = data.usage.monthlyMinuteCap;

  return (
    <Stack gap={0}>
      <Group justify="space-between" align="flex-start">
        <Text size="sm" c="dimmed" style={{ flex: 1, minWidth: 200 }}>{t('webMore.heygen.subtitle')}</Text>
        <Button variant="subtle" size="xs" leftSection={<IconRefresh size={14} />} loading={reload.isPending || isFetching} onClick={() => reload.mutate()}>
          {t('webMore.heygen.reload')}
        </Button>
      </Group>
      <Group gap="xs" mt="xs">
        {data.credits?.value != null && (
          <Badge variant="light" color="info">
            {data.credits.unit === 'usd'
              ? t('webMore.heygen.balanceUsd', { n: data.credits.value })
              : t('webMore.heygen.credits', { n: data.credits.value })}
          </Badge>
        )}
        <Badge variant="light" color="neutral">
          {cap == null
            ? t('webMore.heygen.minutesNoCap', { used: data.usage.minutesThisMonth })
            : t('webMore.heygen.minutesCap', { used: data.usage.minutesThisMonth, cap })}
        </Badge>
      </Group>

      <Stack gap="sm" mt="md">
        <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm">
          <Select
            label={t('webMore.heygen.avatar')}
            placeholder={t('webMore.heygen.pickAvatar')}
            data={lookOptions}
            value={lookId}
            onChange={(v) => {
              setLookId(v);
              setEstimate(null);
            }}
            searchable
            maxDropdownHeight={360}
            leftSection={look?.previewImageUrl ? <Avatar src={look.previewImageUrl} size={22} radius="xl" /> : undefined}
            renderOption={({ option }) => {
              const l = lookById.get(option.value);
              return (
                <Group gap="sm" wrap="nowrap">
                  <Avatar src={l?.previewImageUrl || undefined} size={44} radius="md">
                    {(l?.name || '?').slice(0, 1)}
                  </Avatar>
                  <Text size="sm">{option.label}</Text>
                </Group>
              );
            }}
          />
          <Select
            label={t('webMore.heygen.voice')}
            placeholder={look?.defaultVoiceId ? t('webMore.heygen.defaultVoice') : t('webMore.heygen.pickVoice')}
            data={voiceOptions}
            value={voiceId}
            onChange={setVoiceId}
            searchable
            clearable
          />
        </SimpleGrid>
        {(look?.previewImageUrl || voice?.previewAudioUrl) && (
          <Group gap="md" align="center" wrap="nowrap">
            {look?.previewImageUrl && (
              <Image src={look.previewImageUrl} alt={look.name} h={140} w="auto" fit="contain" radius="md" />
            )}
            {voice?.previewAudioUrl && (
              <div>
                <Text size="xs" c="dimmed" mb={4}>{t('webMore.heygen.voicePreview', { name: voice.name })}</Text>
                <audio controls preload="none" src={voice.previewAudioUrl} style={{ height: 32 }} />
              </div>
            )}
          </Group>
        )}
        <SegmentedControl
          value={aspect}
          onChange={(v) => setAspect(v as typeof aspect)}
          data={[
            { value: '9:16', label: t('webMore.heygen.aspectReel') },
            { value: '16:9', label: t('webMore.heygen.aspectWide') },
            { value: '1:1', label: t('webMore.heygen.aspectSquare') },
          ]}
        />
        <Card withBorder radius="sm" p="sm">
          <Group justify="space-between">
            <div>
              <Text size="sm" fw={500}>{t('webMore.heygen.aiTitle')}</Text>
              <Text size="xs" c="dimmed">{t('webMore.heygen.aiHelp')}</Text>
            </div>
            <Button size="xs" variant="light" leftSection={<IconWand size={14} />} onClick={() => setAiOpen((o) => !o)}>
              {aiOpen ? t('webMore.heygen.aiHide') : t('webMore.heygen.aiOpen')}
            </Button>
          </Group>
          <Collapse expanded={aiOpen}>
            <Stack gap="xs" mt="sm">
              <Select
                label={t('webMore.heygen.aiProduct')}
                placeholder={t('webMore.heygen.aiProductPh')}
                data={(productHits?.items || []).map((p) => ({ value: p.id, label: p.name }))}
                value={productId}
                onChange={setProductId}
                searchable
                clearable
                searchValue={productSearch}
                onSearchChange={setProductSearch}
                nothingFoundMessage={t('webMore.heygen.aiNoProducts')}
              />
              <Textarea
                label={t('webMore.heygen.aiIdea')}
                placeholder={t('webMore.heygen.aiIdeaPh')}
                value={idea}
                onChange={(e) => setIdea(e.currentTarget.value)}
                maxLength={600}
                autosize
                minRows={2}
              />
              <Group gap="md" align="flex-end">
                <SegmentedControl
                  size="xs"
                  value={language}
                  onChange={(v) => setLanguage(v as typeof language)}
                  data={[
                    { value: 'hinglish', label: t('webMore.heygen.langHinglish') },
                    { value: 'hindi', label: t('webMore.heygen.langHindi') },
                    { value: 'english', label: t('webMore.heygen.langEnglish') },
                  ]}
                />
                <SegmentedControl
                  size="xs"
                  value={seconds}
                  onChange={(v) => setSeconds(v as typeof seconds)}
                  data={[
                    { value: '15', label: t('webMore.heygen.secs', { n: 15 }) },
                    { value: '30', label: t('webMore.heygen.secs', { n: 30 }) },
                    { value: '60', label: t('webMore.heygen.secs', { n: 60 }) },
                  ]}
                />
                <Checkbox
                  label={t('webMore.heygen.aiPrice')}
                  checked={mentionPrice}
                  disabled={!productId}
                  onChange={(e) => setMentionPrice(e.currentTarget.checked)}
                />
              </Group>
              <Text size="xs" c="dimmed">{t('webMore.heygen.aiCost')}</Text>
              <Group justify="flex-end">
                <Button
                  size="xs"
                  leftSection={<IconWand size={14} />}
                  loading={writeScript.isPending}
                  disabled={!productId && !idea.trim()}
                  onClick={() => writeScript.mutate()}
                >
                  {script.trim() ? t('webMore.heygen.aiRewrite') : t('webMore.heygen.aiWrite')}
                </Button>
              </Group>
            </Stack>
          </Collapse>
        </Card>
        <TextInput label={t('webMore.heygen.videoTitle')} value={title} maxLength={120} onChange={(e) => setTitle(e.currentTarget.value)} />
        <Textarea
          label={t('webMore.heygen.script')}
          description={t('webMore.heygen.scriptHelp')}
          value={script}
          onChange={(e) => {
            const v = e.currentTarget.value;
            setScript(v);
            setEstimate(null);
            // Keep warning about a flagged number only while it is still in the script.
            setUnverified((u) => u.filter((n) => v.toLowerCase().includes(n.toLowerCase())));
          }}
          maxLength={5000}
          autosize
          minRows={4}
        />
        {unverified.length > 0 && (
          <Alert color="warning" p="xs">
            <Text size="sm">{t('webMore.heygen.aiUnverified', { numbers: unverified.join(', ') })}</Text>
          </Alert>
        )}
        {estimate && (
          <Alert color="info" p="xs">
            <Text size="sm">
              {t('webMore.heygen.estimate', { seconds: estimate.estimatedSeconds, minutes: estimate.estimatedMinutes })}
            </Text>
          </Alert>
        )}
        <Group justify="flex-end">
          {!estimate ? (
            <Button variant="light" loading={check.isPending} disabled={!lookId || !script.trim()} onClick={() => check.mutate()}>
              {t('webMore.heygen.check')}
            </Button>
          ) : (
            <Button leftSection={<IconSparkles size={16} />} loading={make.isPending} onClick={() => make.mutate()}>
              {t('webMore.heygen.make')}
            </Button>
          )}
        </Group>
      </Stack>
    </Stack>
  );
}
