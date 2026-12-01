'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Accordion,
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  FileButton,
  Group,
  Image,
  Modal,
  MultiSelect,
  NumberInput,
  Select,
  Slider,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { IconPhoto, IconPlus, IconSearch, IconTrash, IconX } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { OrganizationsService } from '@/services/organizations.service';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { DiscoveryChecks } from './DiscoveryChecks';
import { DiscoveryHealth } from './DiscoveryHealth';
import { DiscoveryEngineV2 } from './DiscoveryEngineV2';
import { DiscoveryMerchantControls, type MerchantFields } from './DiscoveryMerchantControls';
import { DiscoveryTuning } from './DiscoveryTuning';
import { DiscoveryMediaPanel } from './DiscoveryMediaPanel';

/** Mirrors backend products/discovery/product-discovery-settings.util.ts (defaults + ranges). */
type Discovery = {
  engine: 'smart' | 'classic';
  categoryPolicy: 'strict' | 'prefer';
  colorPolicy: 'strict' | 'prefer' | 'ignore';
  budgetFallback: 'nearest_in_category' | 'cheaper_category' | 'none';
  browseOrder: 'balanced' | 'cheapest' | 'premium';
  nameWeight: number;
  keywordWeight: number;
  meaningWeight: number;
  memoryWeight: number;
  textStrictness: 'strict' | 'balanced' | 'loose';
  noMatchAction: 'closest_labelled' | 'say_not_available';
  promotedCategories: string[];
  hiddenCategories: string[];
  synonyms: { term: string; means: string }[];
  photoStrictness: 'strict' | 'balanced' | 'loose';
  photosPerProduct: number;
  photoAiCheck: boolean;
  photoAiCandidates: number;
  photoAiMinScore: number;
  logSearches: boolean;
  itemsWithoutPhotos: 'services' | 'all' | 'none';
  aiSpellingHelp: boolean;
} & MerchantFields;

const DEFAULTS: Discovery = {
  engine: 'smart',
  categoryPolicy: 'strict',
  colorPolicy: 'strict',
  budgetFallback: 'nearest_in_category',
  browseOrder: 'balanced',
  nameWeight: 100,
  keywordWeight: 60,
  meaningWeight: 40,
  memoryWeight: 15,
  textStrictness: 'balanced',
  noMatchAction: 'closest_labelled',
  promotedCategories: [],
  hiddenCategories: [],
  synonyms: [],
  photoStrictness: 'balanced',
  photosPerProduct: 15,
  photoAiCheck: true,
  photoAiCandidates: 8,
  photoAiMinScore: 5,
  logSearches: true,
  itemsWithoutPhotos: 'services',
  aiSpellingHelp: true,
  pinRules: [],
  unpricedItems: 'show',
  inStockOnly: false,
  searchableFields: [],
  categoryOverrides: [],
  photoCheckModel: '',
  spellingModel: '',
  photoCrop: false,
  patchEmbeddings: false,
  alertOnDrop: true,
  alertDropPoints: 10,
};

type SaveResult = {
  saved: boolean;
  unchanged?: boolean;
  worse?: boolean;
  warning?: string;
  replay?: { before: { rightPct: number | null }; after: { rightPct: number | null }; broke: number; fixed: number };
};

type TestItem = {
  id: string;
  name: string;
  categoryName: string | null;
  basePrice: string;
  unit: string | null;
  image: string | null;
  score: number | null;
  visualScore: number | null;
  overBudget: boolean;
  why: string[];
};

type TestResult = {
  matchMode: string;
  hint: string | null;
  explain: {
    outcome: string;
    intent: {
      categories: string[];
      colors: string[];
      varietyName: string | null;
      codeTerms: string[];
      textWords: string[];
    };
    stages: { catalog: number; afterChoice: number; afterRelevance: number; afterBudget: number };
    photo: {
      used: boolean;
      candidates: number;
      aiChecked: boolean;
      cropped?: boolean;
      timings?: { readMs: number; embedMs: number; cropMs: number; vectorMs: number; aiCheckMs: number };
    };
    fieldFilters?: { field: string; label: string }[];
    pinned?: string[];
    tookMs: number;
  } | null;
  items: TestItem[];
};

type RecentSearch = {
  id: string;
  query: string;
  source: string;
  outcome: string;
  resultCount: number;
  hadPhoto: boolean;
  tookMs: number;
  createdAt: string;
  intent: { categories?: string[]; colors?: string[]; variety?: string | null };
  results: { name: string }[];
};

const P = 'webDiscovery';

/**
 * AI Orchestration → Product Discovery: how the AI finds products for a customer. A test search on
 * top, then every rule and weight of the engine. Saved in organizations.settings.productDiscovery.
 */
export function ProductDiscoverySettings() {
  const queryClient = useQueryClient();
  const { t: translate } = useT();
  // Keys here are built from setting names and outcomes; webDiscovery.ts lists them all.
  const t = translate as unknown as (key: string, vars?: Record<string, string | number>) => string;
  const { hasPermission } = usePermissions();
  // Owner / admin change settings; a manager checks AI matches and reads the numbers.
  const canEdit = hasPermission(Permission.MANAGE_SETTINGS);
  const { data: settings, isLoading } = useQuery({
    queryKey: ['org-settings'],
    queryFn: OrganizationsService.getSettings,
    enabled: canEdit,
  });
  const { data: options } = useQuery({
    queryKey: ['product-discovery-options'],
    queryFn: () =>
      api.get<{
        categories: string[];
        photos: { photos: number; indexed: number };
        health: { outcome: string; count: number }[];
        fieldKeys: { key: string; items: number; examples: string[] }[];
      }>('/products/discovery/options'),
    enabled: canEdit,
  });
  const recent = useQuery({
    queryKey: ['product-discovery-recent'],
    queryFn: () => api.get<RecentSearch[]>('/products/discovery/recent'),
    enabled: canEdit,
  });
  const [worse, setWorse] = useState<SaveResult | null>(null);

  const [form, setForm] = useState<Discovery>(DEFAULTS);
  const [query, setQuery] = useState('');
  const [maxPrice, setMaxPrice] = useState<number | string>('');
  const [cheapest, setCheapest] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const resetPhoto = useRef<() => void>(null);

  useEffect(() => {
    if (settings?.productDiscovery) setForm({ ...DEFAULTS, ...settings.productDiscovery });
  }, [settings]);

  const set = <K extends keyof Discovery>(key: K, value: Discovery[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const choice = <K extends keyof Discovery>(key: K, values: string[]) => ({
    label: t(`${P}.${String(key)}`),
    description: t(`${P}.${String(key)}Help`),
    data: values.map((value) => ({ value, label: t(`${P}.${String(key)}.${value}`) })),
    value: form[key] as string,
    onChange: (v: string | null) => v && set(key, v as Discovery[K]),
    allowDeselect: false,
    disabled: isLoading,
  });

  const weight = (key: 'nameWeight' | 'keywordWeight' | 'meaningWeight' | 'memoryWeight') => (
    <div key={key}>
      <Text size="sm" fw={500}>
        {t(`${P}.${key}`)}
      </Text>
      <Text size="xs" c="dimmed" mb={6}>
        {t(`${P}.${key}Help`)}
      </Text>
      <Slider value={form[key]} onChange={(v) => set(key, v)} min={0} max={100} step={5} disabled={isLoading} />
    </div>
  );

  // Saved through Product Discovery so the checked searches are replayed first and the save is a version.
  const save = useMutation({
    mutationFn: (confirmWorse: boolean) =>
      api.post<SaveResult>('/products/discovery/settings', {
        confirmWorse,
        patch: {
          ...form,
          synonyms: form.synonyms.filter((s) => s.term.trim() && s.means.trim()),
          pinRules: form.pinRules.filter((r) => r.term.trim() && r.productId),
          categoryOverrides: form.categoryOverrides.filter((o) => o.category),
        },
      }),
    onSuccess: (res) => {
      if (res.worse) {
        setWorse(res);
        return;
      }
      setWorse(null);
      queryClient.invalidateQueries({ queryKey: ['org-settings'] });
      queryClient.invalidateQueries({ queryKey: ['discovery-versions'] });
      notifications.show({
        color: 'primary',
        message: res.unchanged
          ? t(`${P}.unchanged`)
          : res.replay
            ? t(`${P}.savedWithReplay`, { before: res.replay.before.rightPct ?? '—', after: res.replay.after.rightPct ?? '—' })
            : t(`${P}.saved`),
      });
    },
    onError: (err: any) =>
      notifications.show({
        color: 'danger',
        title: t('app.notSaved'),
        message: err?.response?.data?.message || err?.message || t('app.tryAgain'),
      }),
  });

  const test = useMutation({
    mutationFn: () =>
      api.post<TestResult>('/products/discovery/test', {
        query,
        ...(maxPrice !== '' ? { maxPrice: Number(maxPrice) } : {}),
        ...(cheapest ? { cheapest: true } : {}),
        ...(photo ? { imageUrl: photo } : {}),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['product-discovery-recent'] }),
    onError: (err: any) =>
      notifications.show({
        color: 'danger',
        message: err?.response?.data?.message || err?.message || t('app.tryAgain'),
      }),
  });

  /** Shrunk in the browser so a phone photo stays well under the request size limit. */
  const readPhoto = async (file: File | null) => {
    if (!file) return;
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    setPhoto(canvas.toDataURL('image/jpeg', 0.85));
  };

  const indexPhotos = useMutation({
    mutationFn: () => api.post<{ products: number }>('/products/discovery/index-photos', {}),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['product-discovery-options'] });
      notifications.show({ color: 'primary', message: t(`${P}.photo.indexStarted`, { n: res.products }) });
    },
    onError: (err: any) =>
      notifications.show({
        color: 'danger',
        message: err?.response?.data?.message || err?.message || t('app.tryAgain'),
      }),
  });

  const synonymSuggestions = useMutation({
    mutationFn: () =>
      api.post<{ suggestions: { term: string; means: string; searches: number }[]; error?: string }>(
        '/products/discovery/synonym-suggestions',
        {},
      ),
    onSuccess: (res) => {
      if (res.error) notifications.show({ color: 'warning', message: res.error });
      else if (!res.suggestions.length) notifications.show({ color: 'primary', message: t(`${P}.synonyms.noSuggestions`) });
    },
    onError: (err: any) =>
      notifications.show({ color: 'danger', message: err?.response?.data?.message || err?.message || t('app.tryAgain') }),
  });
  const acceptSynonym = (term: string, means: string) => {
    set('synonyms', [...form.synonyms.filter((x) => x.term !== term), { term, means }]);
    notifications.show({ color: 'primary', message: t(`${P}.synonyms.accepted`, { term, means }) });
  };

  /** Searches that found nothing or only labelled alternatives: the list worth teaching from. */
  const weak = (recent.data || []).filter((r) => ['closest', 'no_match', 'choice_relaxed'].includes(r.outcome) && r.query);
  const teach = (term: string) =>
    set('synonyms', [...form.synonyms, { term: term.toLowerCase().slice(0, 80), means: '' }]);
  const totalSearches = (options?.health || []).reduce((n, h) => n + h.count, 0);
  const weakSearches = (options?.health || [])
    .filter((h) => ['closest', 'no_match', 'choice_relaxed'].includes(h.outcome))
    .reduce((n, h) => n + h.count, 0);

  const result = test.data;
  const intent = result?.explain?.intent;
  const read = intent
    ? [
        intent.varietyName && `${t(`${P}.read.name`)}: ${intent.varietyName}`,
        intent.codeTerms.length > 0 && `${t(`${P}.read.code`)}: ${intent.codeTerms.join(', ')}`,
        intent.categories.length > 0 && `${t(`${P}.read.material`)}: ${intent.categories.join(', ')}`,
        intent.colors.length > 0 && `${t(`${P}.read.colour`)}: ${intent.colors.join(', ')}`,
        intent.textWords.length > 0 && `${t(`${P}.read.words`)}: ${intent.textWords.join(', ')}`,
      ].filter(Boolean)
    : [];
  const categories = options?.categories || [];

  if (!canEdit) {
    return (
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {t(`${P}.subtitleManager`)}
        </Text>
        <DiscoveryChecks />
        <DiscoveryTuning canEdit={false} onApplied={() => undefined} />
      </Stack>
    );
  }

  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        {t(`${P}.subtitle`)}
      </Text>

      <DiscoveryChecks />
      <DiscoveryTuning canEdit onApplied={() => queryClient.invalidateQueries({ queryKey: ['org-settings'] })} />
      <DiscoveryEngineV2 canEdit />
      <DiscoveryHealth />

      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <Text fw={600}>{t(`${P}.test.title`)}</Text>
          <Text size="xs" c="dimmed">
            {t(`${P}.test.help`)}
          </Text>
          <Group align="flex-end" wrap="wrap">
            <TextInput
              style={{ flex: 1, minWidth: 220 }}
              label={t(`${P}.test.query`)}
              placeholder={options?.categories?.[0] || t(`${P}.test.queryPlaceholder`)}
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => e.key === 'Enter' && test.mutate()}
            />
            <NumberInput
              w={140}
              label={t(`${P}.test.maxPrice`)}
              value={maxPrice}
              onChange={setMaxPrice}
              min={0}
              hideControls
            />
            <FileButton resetRef={resetPhoto} onChange={readPhoto} accept="image/*">
              {(props) => (
                <Button {...props} variant="light" leftSection={<IconPhoto size={16} />}>
                  {t(`${P}.test.photo`)}
                </Button>
              )}
            </FileButton>
            <Button
              leftSection={<IconSearch size={16} />}
              loading={test.isPending}
              disabled={!query.trim() && !photo && maxPrice === '' && !cheapest}
              onClick={() => test.mutate()}
            >
              {t(`${P}.test.run`)}
            </Button>
          </Group>
          <Group>
            <Switch
              label={t(`${P}.test.cheapest`)}
              checked={cheapest}
              onChange={(e) => setCheapest(e.currentTarget.checked)}
            />
            {photo && (
              <Group gap="xs">
                <Image src={photo} alt="" w={40} h={40} radius="sm" />
                <ActionIcon
                  variant="subtle"
                  aria-label={t(`${P}.test.removePhoto`)}
                  onClick={() => {
                    setPhoto(null);
                    resetPhoto.current?.();
                  }}
                >
                  <IconX size={16} />
                </ActionIcon>
              </Group>
            )}
          </Group>

          {result && !result.explain && (
            <Alert color="warning">{t(`${P}.test.classic`)}</Alert>
          )}
          {result?.explain && (
            <Alert color={result.matchMode === 'empty' ? 'warning' : 'primary'} title={t(`${P}.outcome.${result.explain.outcome}`)}>
              <Stack gap={4}>
                {read.length > 0 && <Text size="sm">{read.join(' · ')}</Text>}
                <Text size="xs" c="dimmed">
                  {t(`${P}.test.stages`, {
                    catalog: result.explain.stages.catalog,
                    choice: result.explain.stages.afterChoice,
                    final: result.explain.stages.afterBudget,
                    ms: result.explain.tookMs,
                  })}
                </Text>
                {result.explain.photo.used && (
                  <Text size="xs" c="dimmed">
                    {t(result.explain.photo.aiChecked ? `${P}.test.photoChecked` : `${P}.test.photoVector`, {
                      n: result.explain.photo.candidates,
                    })}
                    {result.explain.photo.cropped ? ` ${t(`${P}.test.cropped`)}` : ''}
                  </Text>
                )}
                {result.explain.photo.timings && (
                  <Text size="xs" c="dimmed">
                    {t(`${P}.test.timings`, {
                      read: result.explain.photo.timings.readMs,
                      embed: result.explain.photo.timings.embedMs,
                      vector: result.explain.photo.timings.vectorMs,
                      ai: result.explain.photo.timings.aiCheckMs,
                    })}
                  </Text>
                )}
                {(result.explain.fieldFilters || []).length > 0 && (
                  <Text size="xs" c="dimmed">
                    {t(`${P}.test.fields`, {
                      fields: (result.explain.fieldFilters || []).map((f) => `${f.field} ${f.label}`).join(', '),
                    })}
                  </Text>
                )}
              </Stack>
            </Alert>
          )}
          {result?.items.map((p, i) => (
            <Group key={p.id} wrap="nowrap" gap="sm" align="flex-start">
              <Text size="sm" c="dimmed" w={18}>
                {i + 1}
              </Text>
              {p.image ? (
                <Image src={p.image} alt="" w={52} h={52} radius="sm" fit="cover" />
              ) : (
                <IconPhoto size={52} stroke={1} />
              )}
              <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                <Text size="sm" fw={500} truncate>
                  {p.name}
                </Text>
                <Text size="xs" c="dimmed">
                  {[p.categoryName, Number(p.basePrice) > 0 ? `${p.basePrice}/${p.unit || ''}` : t(`${P}.test.onRequest`)]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                <Group gap={4}>
                  {p.visualScore !== null && (
                    <Badge size="xs" variant="light">
                      {t(`${P}.test.visual`, { n: p.visualScore })}
                    </Badge>
                  )}
                  {p.why.map((w) => (
                    <Badge key={w} size="xs" variant="light" color={w === 'over_budget' || w === 'other_category' ? 'warning' : 'gray'}>
                      {t(`${P}.why.${w}`)}
                    </Badge>
                  ))}
                </Group>
              </Stack>
            </Group>
          ))}
        </Stack>
      </Card>

      <Card withBorder radius="md" padding="md">
        <Stack gap="md">
          <Text fw={600}>{t(`${P}.choice.title`)}</Text>
          <Select {...choice('categoryPolicy', ['strict', 'prefer'])} />
          <Select {...choice('colorPolicy', ['strict', 'prefer', 'ignore'])} />
          <Select {...choice('browseOrder', ['balanced', 'cheapest', 'premium'])} />
          <Select {...choice('noMatchAction', ['closest_labelled', 'say_not_available'])} />
          <Select {...choice('itemsWithoutPhotos', ['services', 'all', 'none'])} />
          <Switch
            label={t(`${P}.aiSpellingHelp`)}
            description={t(`${P}.aiSpellingHelpHelp`)}
            checked={form.aiSpellingHelp}
            onChange={(e) => set('aiSpellingHelp', e.currentTarget.checked)}
            disabled={isLoading}
          />
        </Stack>
      </Card>

      <Card withBorder radius="md" padding="md">
        <Stack gap="md">
          <Text fw={600}>{t(`${P}.budget.title`)}</Text>
          <Select {...choice('budgetFallback', ['nearest_in_category', 'cheaper_category', 'none'])} />
        </Stack>
      </Card>

      <DiscoveryMerchantControls
        form={form}
        set={set}
        categories={categories}
        fieldKeys={options?.fieldKeys || []}
        disabled={isLoading}
      />

      <Accordion variant="contained" radius="md">
        <Accordion.Item value="advanced">
          <Accordion.Control>{t(`${P}.ranking.title`)}</Accordion.Control>
          <Accordion.Panel>
            <Stack gap="lg">
              <Text size="xs" c="dimmed">
                {t(`${P}.ranking.help`)}
              </Text>
              {weight('nameWeight')}
              {weight('keywordWeight')}
              {weight('meaningWeight')}
              {weight('memoryWeight')}
              <Select {...choice('textStrictness', ['strict', 'balanced', 'loose'])} />
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>

      <Card withBorder radius="md" padding="md">
        <Stack gap="md">
          <Text fw={600}>{t(`${P}.categories.title`)}</Text>
          <MultiSelect
            label={t(`${P}.promoted`)}
            description={t(`${P}.promotedHelp`)}
            data={categories}
            value={form.promotedCategories}
            onChange={(v) => set('promotedCategories', v)}
            searchable
            disabled={isLoading}
          />
          <MultiSelect
            label={t(`${P}.hidden`)}
            description={t(`${P}.hiddenHelp`)}
            data={categories}
            value={form.hiddenCategories}
            onChange={(v) => set('hiddenCategories', v)}
            searchable
            disabled={isLoading}
          />
        </Stack>
      </Card>

      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <Text fw={600}>{t(`${P}.synonyms.title`)}</Text>
          <Text size="xs" c="dimmed">
            {t(`${P}.synonyms.help`)}
          </Text>
          {form.synonyms.map((s, i) => (
            <Group key={i} wrap="nowrap" align="flex-end">
              <TextInput
                style={{ flex: 1 }}
                label={i === 0 ? t(`${P}.synonyms.term`) : undefined}
                placeholder={t(`${P}.synonyms.termPlaceholder`)}
                value={s.term}
                onChange={(e) => {
                  const term = e.currentTarget.value;
                  set('synonyms', form.synonyms.map((x, j) => (j === i ? { ...x, term } : x)));
                }}
              />
              <TextInput
                style={{ flex: 1 }}
                label={i === 0 ? t(`${P}.synonyms.means`) : undefined}
                placeholder={t(`${P}.synonyms.meansPlaceholder`)}
                value={s.means}
                onChange={(e) => {
                  const means = e.currentTarget.value;
                  set('synonyms', form.synonyms.map((x, j) => (j === i ? { ...x, means } : x)));
                }}
              />
              <ActionIcon
                variant="subtle"
                color="danger"
                size="lg"
                aria-label={t(`${P}.synonyms.remove`)}
                onClick={() => set('synonyms', form.synonyms.filter((_, j) => j !== i))}
              >
                <IconTrash size={16} />
              </ActionIcon>
            </Group>
          ))}
          <Group>
            <Button
              variant="light"
              size="xs"
              leftSection={<IconPlus size={14} />}
              onClick={() => set('synonyms', [...form.synonyms, { term: '', means: '' }])}
            >
              {t(`${P}.synonyms.add`)}
            </Button>
            <Button
              variant="subtle"
              size="xs"
              loading={synonymSuggestions.isPending}
              onClick={() => synonymSuggestions.mutate()}
            >
              {t(`${P}.synonyms.suggest`)}
            </Button>
          </Group>
          {(synonymSuggestions.data?.suggestions || [])
            .filter((x) => !form.synonyms.some((y) => y.term === x.term))
            .map((x) => (
              <Group key={x.term} justify="space-between" wrap="nowrap">
                <Text size="sm">
                  {t(`${P}.synonyms.suggestion`, { term: x.term, means: x.means, n: x.searches })}
                </Text>
                <Button size="compact-xs" variant="light" onClick={() => acceptSynonym(x.term, x.means)}>
                  {t(`${P}.synonyms.accept`)}
                </Button>
              </Group>
            ))}
        </Stack>
      </Card>

      <Card withBorder radius="md" padding="md">
        <Stack gap="md">
          <Text fw={600}>{t(`${P}.photo.title`)}</Text>
          <Group justify="space-between" align="center">
            <Text size="sm">
              {t(`${P}.photo.coverage`, {
                indexed: options?.photos?.indexed ?? 0,
                photos: options?.photos?.photos ?? 0,
              })}
            </Text>
            <Button variant="light" size="xs" loading={indexPhotos.isPending} onClick={() => indexPhotos.mutate()}>
              {t(`${P}.photo.indexAll`)}
            </Button>
          </Group>
          <NumberInput
            label={t(`${P}.photosPerProduct`)}
            description={t(`${P}.photosPerProductHelp`)}
            value={form.photosPerProduct}
            onChange={(v) => set('photosPerProduct', Number(v) || DEFAULTS.photosPerProduct)}
            min={1}
            max={15}
            disabled={isLoading}
          />
          <Select {...choice('photoStrictness', ['strict', 'balanced', 'loose'])} />
          <Switch
            label={t(`${P}.photoAiCheck`)}
            description={t(`${P}.photoAiCheckHelp`)}
            checked={form.photoAiCheck}
            onChange={(e) => set('photoAiCheck', e.currentTarget.checked)}
            disabled={isLoading}
          />
          <NumberInput
            label={t(`${P}.photoAiCandidates`)}
            description={t(`${P}.photoAiCandidatesHelp`)}
            value={form.photoAiCandidates}
            onChange={(v) => set('photoAiCandidates', Number(v) || DEFAULTS.photoAiCandidates)}
            min={4}
            max={12}
            disabled={isLoading || !form.photoAiCheck}
          />
          <NumberInput
            label={t(`${P}.photoAiMinScore`)}
            description={t(`${P}.photoAiMinScoreHelp`)}
            value={form.photoAiMinScore}
            onChange={(v) => set('photoAiMinScore', Number(v) || DEFAULTS.photoAiMinScore)}
            min={1}
            max={10}
            disabled={isLoading || !form.photoAiCheck}
          />
        </Stack>
      </Card>

      <DiscoveryMediaPanel canEdit={canEdit} />

      <Card withBorder radius="md" padding="md">
        <Stack gap="md">
          <Text fw={600}>{t(`${P}.engine.title`)}</Text>
          <Select {...choice('engine', ['smart', 'classic'])} />
          <Switch
            label={t(`${P}.logSearches`)}
            description={t(`${P}.logSearchesHelp`)}
            checked={form.logSearches}
            onChange={(e) => set('logSearches', e.currentTarget.checked)}
            disabled={isLoading}
          />
        </Stack>
      </Card>

      <Group justify="space-between">
        <Button variant="subtle" onClick={() => setForm(DEFAULTS)} disabled={isLoading}>
          {t(`${P}.resetDefaults`)}
        </Button>
        <Button onClick={() => save.mutate(false)} loading={save.isPending} disabled={isLoading}>
          {t('app.save')}
        </Button>
      </Group>

      <Modal opened={!!worse} onClose={() => setWorse(null)} title={t(`${P}.worse.title`)}>
        <Stack gap="sm">
          <Text size="sm">
            {t(`${P}.worse.body`, {
              broke: worse?.replay?.broke ?? 0,
              fixed: worse?.replay?.fixed ?? 0,
              before: worse?.replay?.before.rightPct ?? '—',
              after: worse?.replay?.after.rightPct ?? '—',
            })}
          </Text>
          <Group justify="flex-end">
            <Button variant="subtle" onClick={() => setWorse(null)}>
              {t(`${P}.worse.keepEditing`)}
            </Button>
            <Button color="warning" loading={save.isPending} onClick={() => save.mutate(true)}>
              {t(`${P}.worse.saveAnyway`)}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <Text fw={600}>{t(`${P}.recent.title`)}</Text>
          {totalSearches > 0 && (
            <Text size="sm" c="dimmed">
              {t(`${P}.recent.health`, { total: totalSearches, weak: weakSearches })}
            </Text>
          )}
          {weak.length > 0 && (
            <Stack gap={4}>
              <Text size="sm" fw={500}>
                {t(`${P}.recent.weakTitle`)}
              </Text>
              {[...new Set(weak.map((r) => r.query))].slice(0, 8).map((q) => (
                <Group key={q} justify="space-between" wrap="nowrap">
                  <Text size="sm" truncate>
                    {q}
                  </Text>
                  <Button size="compact-xs" variant="light" onClick={() => teach(q)}>
                    {t(`${P}.recent.teach`)}
                  </Button>
                </Group>
              ))}
            </Stack>
          )}
          {(recent.data || []).length === 0 ? (
            <Text size="sm" c="dimmed">
              {t(`${P}.recent.empty`)}
            </Text>
          ) : (
            <Table.ScrollContainer minWidth={640}>
              <Table verticalSpacing="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t(`${P}.recent.asked`)}</Table.Th>
                    <Table.Th>{t(`${P}.recent.outcome`)}</Table.Th>
                    <Table.Th>{t(`${P}.recent.found`)}</Table.Th>
                    <Table.Th>{t(`${P}.recent.when`)}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(recent.data || []).map((r) => (
                    <Table.Tr key={r.id}>
                      <Table.Td>
                        <Text size="sm">
                          {r.query || (r.hadPhoto ? t(`${P}.recent.photo`) : [...(r.intent.categories || []), ...(r.intent.colors || [])].join(' ') || '—')}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Badge size="sm" variant="light" color={r.resultCount === 0 ? 'warning' : 'primary'}>
                          {t(`${P}.outcome.${r.outcome}`)}
                        </Badge>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" lineClamp={2}>
                          {r.results.slice(0, 3).map((x) => x.name.split(' (')[0]).join(', ') || '—'}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" c="dimmed">
                          {new Date(r.createdAt).toLocaleString()}
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          )}
        </Stack>
      </Card>
    </Stack>
  );
}
