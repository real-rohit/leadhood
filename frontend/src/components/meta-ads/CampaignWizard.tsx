'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Center,
  Checkbox,
  Divider,
  Group,
  Image,
  Loader,
  Modal,
  NumberInput,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Stepper,
  TagsInput,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconSparkles, IconVideo, IconX } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { GoalReadinessPanel, MessagingGoalNote, useGoalReadiness, type GoalStage } from './MetaGoalPanels';
import '@mantine/dates/styles.css';

export type Objective = 'whatsapp' | 'instant_form' | 'messenger' | 'instagram_dm' | 'catalog';

export type CampaignSpec = {
  objective: Objective;
  pageId: string | null;
  instagramUserId: string | null;
  whatsappNumber: string | null;
  formId: string | null;
  leadGoal: 'quality' | 'volume';
  /** M1: the funnel stage Conversion leads optimises for. */
  conversionStage?: GoalStage;
  catalogId: string | null;
  productSetId: string | null;
  dailyBudget: number;
  startAt: string | null;
  endAt: string | null;
  audience: {
    countries: string[];
    regions: { key: string; name: string }[];
    cities: { key: string; name: string; radiusKm: number }[];
    ageMin: number;
    ageMax: number;
    gender: 'all' | 'male' | 'female';
    include: Array<'seed' | 'lookalike'>;
    excludeCrm: boolean;
    advantageAudience: boolean;
    audienceNetwork: boolean;
  };
  creative: {
    sourceType: 'product' | 'material' | 'video' | 'url' | null;
    sourceId: string | null;
    mediaType: 'image' | 'video';
    mediaUrl: string | null;
    primaryText: string;
    headline: string;
    description: string;
    link: string | null;
  };
};

export type DraftView = {
  id: string;
  name: string;
  objective: Objective;
  status: 'draft' | 'created' | 'published' | 'failed';
  spec: CampaignSpec;
  issues: { field: string; message: string }[];
  /** Settings that do not block publishing but bring poor leads. */
  tips?: { field: string; message: string }[];
  ready: boolean;
  currency: string | null;
  budget: { dailyBudget: number; days: number | null; totalBudget: number | null };
  meta: { campaignId: string | null; adsetId: string | null; adId: string | null; adsManagerUrl: string | null };
  error: string | null;
};

type PreviewView = DraftView & {
  plan: { campaignName: string; objective: string; destination: string };
  previewHtml: string | null;
  previewError: string | null;
};

export type ManagerOptions = {
  connected: true;
  adAccount: { id: string; name: string; currency: string; active: boolean | null; error: string | null };
  pages: { id: string; name: string }[];
  instagram: { id: string; name: string; pageId: string | null }[];
  whatsappNumbers: { id: string; name: string; phoneNumber: string }[];
  forms: { id: string; name: string }[];
  audiences: { enabled: boolean; seed: { ready: boolean; size: number }; lookalike: { ready: boolean }; exclusion: { ready: boolean; size: number } };
  catalog: { id: string | null };
  conversionLeads?: { ready: boolean };
  defaults: CampaignSpec;
};

type Source = { type: 'product' | 'material' | 'video'; id: string; name: string; description: string; mediaType: 'image' | 'video'; mediaUrl: string; moreMedia?: string[] };
type Place = { key: string; name: string; type: string; region: string | null; countryName: string | null };
type Variant = { primaryText: string; headline: string; description: string };

const OBJECTIVES: Objective[] = ['whatsapp', 'instant_form', 'messenger', 'instagram_dm', 'catalog'];
const onError = (e: Error) => notifications.show({ color: 'danger', message: e.message });
const digits = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '');
// Mantine Select throws on duplicate values (several WhatsApp instances can share one number):
// keep the first option per value and drop empty ones.
const uniqueOptions = (items: { value: string; label: string }[]) => {
  const seen = new Set<string>();
  return items.filter((o) => o.value && !seen.has(o.value) && (seen.add(o.value), true));
};

export const moneyText = (n: number | null | undefined, currency: string | null | undefined) =>
  n == null ? '—' : `${currency === 'INR' || !currency ? '₹' : `${currency} `}${Math.round(n).toLocaleString('en-IN')}`;

/**
 * The campaign wizard: goal → audience → ad → budget → preview. The draft is saved in Leadhood when
 * the preview step opens; Meta only hears of it on "Send to Meta, paused" or "Publish and start".
 */
export function CampaignWizard({
  organizationId,
  options,
  draft,
  canManage,
  onClose,
}: {
  organizationId: string;
  options: ManagerOptions;
  draft: DraftView | null;
  canManage: boolean;
  onClose: () => void;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const base = `/organizations/${organizationId}/meta-ads/manager`;
  const currency = options.adAccount.currency;
  const locked = Boolean(draft && draft.status !== 'draft' && draft.status !== 'failed');
  const [step, setStep] = useState(locked ? 4 : 0);
  const [name, setName] = useState(draft?.name ?? '');
  const [spec, setSpec] = useState<CampaignSpec>(draft?.spec ?? options.defaults);
  const [draftId, setDraftId] = useState<string | null>(draft?.id ?? null);
  const [preview, setPreview] = useState<PreviewView | null>(null);

  const patch = (p: Partial<CampaignSpec>) => setSpec((s) => ({ ...s, ...p }));
  // M1: Conversion leads readiness and the stage picker (instant forms on Quality leads).
  const readiness = useGoalReadiness(organizationId, spec.objective === 'instant_form' && spec.leadGoal === 'quality');
  const patchAudience = (p: Partial<CampaignSpec['audience']>) => setSpec((s) => ({ ...s, audience: { ...s.audience, ...p } }));
  const patchCreative = (p: Partial<CampaignSpec['creative']>) => setSpec((s) => ({ ...s, creative: { ...s.creative, ...p } }));

  // --- Goal -----------------------------------------------------------------------------------
  const forms = useQuery({
    queryKey: ['meta-manager-forms', organizationId, spec.pageId],
    queryFn: () => api.get<{ forms: { id: string; name: string }[] }>(`${base}/forms?pageId=${spec.pageId}`),
    enabled: spec.objective === 'instant_form' && !!spec.pageId,
    retry: false,
  });
  const [newForm, setNewForm] = useState({
    open: false,
    name: '',
    privacyPolicyUrl: '',
    city: true,
    email: false,
    introText: '',
    questions: [] as { label: string; options: string[] }[],
    higherIntent: true,
    verifyPhone: false,
    language: 'english' as 'english' | 'hindi',
  });
  const formWhatsapp = spec.whatsappNumber || digits(options.whatsappNumbers[0]?.phoneNumber) || null;
  const createForm = useMutation({
    mutationFn: () =>
      api.post<{ id: string; name: string }>(`${base}/forms`, {
        pageId: spec.pageId,
        name: newForm.name,
        privacyPolicyUrl: newForm.privacyPolicyUrl,
        fields: [newForm.city ? 'city' : null, newForm.email ? 'email' : null].filter(Boolean),
        questions: newForm.questions
          .filter((q) => q.label.trim())
          .map((q) => (q.options.length >= 2 ? { label: q.label.trim(), options: q.options } : q.label.trim())),
        introText: newForm.introText.trim() || null,
        whatsappNumber: formWhatsapp,
        higherIntent: newForm.higherIntent,
        verifyPhone: newForm.verifyPhone,
        language: newForm.language,
      }),
    onSuccess: (f) => {
      notifications.show({ color: 'success', message: t('webAdsManager.formCreated') });
      setNewForm((s) => ({ ...s, open: false }));
      patch({ formId: f.id });
      void forms.refetch();
    },
    onError,
  });

  // --- Audience -------------------------------------------------------------------------------
  const [placeQuery, setPlaceQuery] = useState('');
  const places = useQuery({
    queryKey: ['meta-manager-places', organizationId, placeQuery],
    queryFn: () => api.get<{ locations: Place[] }>(`${base}/locations?q=${encodeURIComponent(placeQuery)}`),
    enabled: placeQuery.trim().length >= 2,
    retry: false,
  });
  const addPlace = (p: Place) => {
    if (p.type === 'city' && !spec.audience.cities.some((c) => c.key === p.key)) {
      patchAudience({ cities: [...spec.audience.cities, { key: p.key, name: p.name, radiusKm: 40 }] });
    } else if (p.type === 'region' && !spec.audience.regions.some((r) => r.key === p.key)) {
      patchAudience({ regions: [...spec.audience.regions, { key: p.key, name: p.name }] });
    } else if (p.type === 'country') {
      patchAudience({ countries: [...new Set([...spec.audience.countries, p.key.toUpperCase()])] });
    }
    setPlaceQuery('');
  };
  const toggleInclude = (k: 'seed' | 'lookalike', on: boolean) =>
    patchAudience({ include: on ? [...new Set([...spec.audience.include, k])] : spec.audience.include.filter((x) => x !== k) });

  // --- Creative -------------------------------------------------------------------------------
  const [sourceType, setSourceType] = useState<'product' | 'material' | 'video'>(
    spec.creative.sourceType === 'material' || spec.creative.sourceType === 'video' ? spec.creative.sourceType : 'product',
  );
  const [mediaSearch, setMediaSearch] = useState('');
  const sources = useQuery({
    queryKey: ['meta-manager-sources', organizationId, sourceType, mediaSearch],
    queryFn: () => api.get<{ items: Source[] }>(`${base}/creative-sources?type=${sourceType}&search=${encodeURIComponent(mediaSearch)}`),
    enabled: step === 2 && spec.objective !== 'catalog',
  });
  const [aiNotes, setAiNotes] = useState('');
  const [aiLanguage, setAiLanguage] = useState<'english' | 'hindi'>('english');
  /** Clock read once when the wizard opens (render must stay pure). */
  const [openedAt] = useState(() => Date.now());
  const [variants, setVariants] = useState<Variant[]>([]);
  const writeCopy = useMutation({
    mutationFn: () =>
      api.post<{ variants: Variant[] }>(`${base}/copy`, {
        objective: spec.objective,
        sourceType: spec.creative.sourceType,
        sourceId: spec.creative.sourceId,
        notes: aiNotes,
        language: aiLanguage,
      }),
    onSuccess: (r) => setVariants(r.variants),
    onError,
  });

  // --- Save, preview, publish -----------------------------------------------------------------
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['meta-manager-drafts', organizationId] });
    void qc.invalidateQueries({ queryKey: ['meta-manager-campaigns', organizationId] });
    void qc.invalidateQueries({ queryKey: ['meta-manager-changes', organizationId] });
  };
  const save = useMutation({
    mutationFn: async () => {
      const body = { name: name.trim() || undefined, spec };
      const saved = draftId ? await api.patch<DraftView>(`${base}/drafts/${draftId}`, body) : await api.post<DraftView>(`${base}/drafts`, body);
      return saved;
    },
    onSuccess: (d) => {
      setDraftId(d.id);
      invalidate();
    },
    onError,
  });
  const loadPreview = useMutation({
    mutationFn: (id: string) => api.get<PreviewView>(`${base}/drafts/${id}/preview`),
    onSuccess: setPreview,
    onError,
  });
  const publish = useMutation({
    mutationFn: (activate: boolean) => api.post<DraftView & { published: boolean }>(`${base}/drafts/${draftId}/publish`, { activate }),
    onSuccess: (d) => {
      notifications.show({ color: 'success', message: t(d.published ? 'webAdsManager.publishedOk' : 'webAdsManager.sentPaused') });
      invalidate();
      if (d.published) onClose();
      else loadPreview.mutate(d.id);
    },
    onError: (e: Error) => {
      onError(e);
      invalidate();
    },
  });

  const openReview = async () => {
    setStep(4);
    setPreview(null);
    if (locked && draftId) return loadPreview.mutate(draftId);
    if (!canManage) return;
    const saved = await save.mutateAsync().catch(() => null);
    if (saved) loadPreview.mutate(saved.id);
  };
  useEffect(() => {
    if (locked && draftId) loadPreview.mutate(draftId);
    // Only when the wizard opens on a campaign that is already on Meta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const goTo = (next: number) => (next === 4 ? void openReview() : setStep(next));
  const view = preview;
  const sentToMeta = Boolean(view?.meta.adId);
  const audienceLine = [
    ...spec.audience.cities.map((c) => c.name),
    ...spec.audience.regions.map((r) => r.name),
    ...(spec.audience.cities.length || spec.audience.regions.length ? [] : spec.audience.countries),
  ].join(', ');

  return (
    <Modal opened onClose={onClose} size="xl" title={<Text fw={600}>{name || t('webAdsManager.wizardTitle')}</Text>} closeOnClickOutside={false}>
      <Stepper active={step} onStepClick={locked ? undefined : goTo} size="sm" allowNextStepsSelect={!locked}>
        <Stepper.Step label={t('webAdsManager.stepGoal')}>
          <Stack gap="md" mt="md">
            <TextInput label={t('webAdsManager.campaignName')} value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={120} />
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              {OBJECTIVES.map((o) => (
                <Card
                  key={o}
                  withBorder
                  padding="sm"
                  radius="md"
                  onClick={() => patch({ objective: o })}
                  style={{ cursor: 'pointer', borderColor: spec.objective === o ? 'var(--mantine-primary-color-filled)' : undefined }}
                >
                  <Group justify="space-between" wrap="nowrap" align="flex-start">
                    <div>
                      <Text fw={600} size="sm">{t(`webAdsManager.goal.${o}`)}</Text>
                      <Text size="xs" c="dimmed">{t(`webAdsManager.goalHelp.${o}`)}</Text>
                    </div>
                    {spec.objective === o && <IconCheck size={18} />}
                  </Group>
                </Card>
              ))}
            </SimpleGrid>
            {(spec.objective === 'whatsapp' || spec.objective === 'messenger' || spec.objective === 'instagram_dm') && (
              <MessagingGoalNote objective={spec.objective} />
            )}
            <Select
              label={t('webAdsManager.page')}
              data={uniqueOptions(options.pages.map((p) => ({ value: p.id, label: p.name })))}
              value={spec.pageId}
              onChange={(v) => patch({ pageId: v, formId: null })}
              allowDeselect={false}
            />
            {spec.objective === 'whatsapp' && (
              <Select
                label={t('webAdsManager.whatsappNumber')}
                data={uniqueOptions(options.whatsappNumbers.map((w) => ({ value: digits(w.phoneNumber), label: `${w.name} · ${w.phoneNumber}` })))}
                value={spec.whatsappNumber ? digits(spec.whatsappNumber) : null}
                onChange={(v) => patch({ whatsappNumber: v })}
              />
            )}
            {spec.objective === 'instagram_dm' && (
              <Select
                label={t('webAdsManager.instagramAccount')}
                data={uniqueOptions(options.instagram.map((i) => ({ value: i.id, label: i.name })))}
                value={spec.instagramUserId}
                onChange={(v) => patch({ instagramUserId: v })}
              />
            )}
            {spec.objective === 'instant_form' && (
              <Stack gap="xs">
                <Select
                  label={t('webAdsManager.form')}
                  data={(forms.data?.forms ?? []).map((f) => ({ value: f.id, label: f.name }))}
                  value={spec.formId}
                  onChange={(v) => patch({ formId: v })}
                  rightSection={forms.isFetching ? <Loader size="xs" /> : undefined}
                />
                {forms.isError && <Alert color="danger">{(forms.error as Error).message}</Alert>}
                {forms.data && forms.data.forms.length === 0 && <Text size="xs" c="dimmed">{t('webAdsManager.noForms')}</Text>}
                <div>
                  <Text size="sm" fw={500}>{t('webAdsManager.leadGoal')}</Text>
                  <SegmentedControl
                    size="xs"
                    mt={4}
                    value={spec.leadGoal}
                    onChange={(v) => patch({ leadGoal: v as CampaignSpec['leadGoal'] })}
                    data={[
                      { value: 'quality', label: t('webAdsManager.leadGoalQuality') },
                      { value: 'volume', label: t('webAdsManager.leadGoalVolume') },
                    ]}
                  />
                  <Text size="xs" c="dimmed" mt={4}>
                    {t(spec.leadGoal === 'quality' ? 'webAdsManager.leadGoalQualityHelp' : 'webAdsManager.leadGoalVolumeHelp')}
                  </Text>
                  {spec.leadGoal === 'quality' && !options.conversionLeads?.ready && (
                    <Alert color="warning" mt="xs">{t('webAdsManager.leadGoalNeedsCapi')}</Alert>
                  )}
                  {spec.leadGoal === 'quality' && (
                    <div style={{ marginTop: 'var(--mantine-spacing-sm)' }}>
                      {readiness.isLoading ? (
                        <Loader size="xs" />
                      ) : readiness.isError ? (
                        <Alert color="danger" title={t('app.loadFailed')}>{(readiness.error as Error).message}</Alert>
                      ) : readiness.data ? (
                        <GoalReadinessPanel
                          view={readiness.data}
                          value={spec.conversionStage ?? readiness.data.recommendedStage ?? 'qualified'}
                          onChange={(stage) => patch({ conversionStage: stage })}
                          disabled={locked}
                        />
                      ) : null}
                    </div>
                  )}
                </div>
                {!newForm.open ? (
                  <Button variant="subtle" size="xs" w="fit-content" disabled={!canManage} onClick={() => setNewForm((s) => ({ ...s, open: true, name: s.name || name }))}>
                    {t('webAdsManager.newForm')}
                  </Button>
                ) : (
                  <Paper withBorder p="sm" radius="md">
                    <Stack gap="xs">
                      <TextInput label={t('webAdsManager.formName')} value={newForm.name} onChange={(e) => setNewForm((s) => ({ ...s, name: e.currentTarget.value }))} />
                      <TextInput
                        label={t('webAdsManager.privacyUrl')}
                        placeholder="https://"
                        value={newForm.privacyPolicyUrl}
                        onChange={(e) => setNewForm((s) => ({ ...s, privacyPolicyUrl: e.currentTarget.value }))}
                      />
                      <Group>
                        <Checkbox label={t('webAdsManager.formAskCity')} checked={newForm.city} onChange={(e) => setNewForm((s) => ({ ...s, city: e.currentTarget.checked }))} />
                        <Checkbox label={t('webAdsManager.formAskEmail')} checked={newForm.email} onChange={(e) => setNewForm((s) => ({ ...s, email: e.currentTarget.checked }))} />
                      </Group>
                      <Text size="xs" c="dimmed">{t('webAdsManager.formAlways')}</Text>
                      <Textarea
                        label={t('webAdsManager.formIntro')}
                        description={t('webAdsManager.formIntroHelp')}
                        placeholder={t('webAdsManager.formIntroPlaceholder')}
                        autosize
                        minRows={2}
                        maxLength={600}
                        value={newForm.introText}
                        onChange={(e) => setNewForm((s) => ({ ...s, introText: e.currentTarget.value }))}
                      />
                      {newForm.questions.map((q, i) => (
                        <Group key={i} align="flex-end" wrap="nowrap" gap="xs">
                          <TextInput
                            style={{ flex: 1 }}
                            label={t('webAdsManager.formQuestion', { n: i + 1 })}
                            maxLength={80}
                            value={q.label}
                            onChange={(e) => {
                              const label = e.currentTarget.value;
                              setNewForm((s) => ({ ...s, questions: s.questions.map((x, j) => (j === i ? { ...x, label } : x)) }));
                            }}
                          />
                          <TagsInput
                            style={{ flex: 1 }}
                            label={t('webAdsManager.formOptions')}
                            placeholder={t('webAdsManager.formOptionsPlaceholder')}
                            maxTags={6}
                            value={q.options}
                            onChange={(v) => setNewForm((s) => ({ ...s, questions: s.questions.map((x, j) => (j === i ? { ...x, options: v } : x)) }))}
                          />
                          <ActionIcon variant="subtle" color="gray" mb={6} onClick={() => setNewForm((s) => ({ ...s, questions: s.questions.filter((_, j) => j !== i) }))}>
                            <IconX size={14} />
                          </ActionIcon>
                        </Group>
                      ))}
                      {newForm.questions.length < 5 && (
                        <Button
                          size="xs"
                          variant="subtle"
                          w="fit-content"
                          onClick={() => setNewForm((s) => ({ ...s, questions: [...s.questions, { label: '', options: [] }] }))}
                        >
                          {t('webAdsManager.formAddQuestion')}
                        </Button>
                      )}
                      <Checkbox
                        label={t('webAdsManager.formHigherIntent')}
                        description={t('webAdsManager.formHigherIntentHelp')}
                        checked={newForm.higherIntent}
                        onChange={(e) => setNewForm((s) => ({ ...s, higherIntent: e.currentTarget.checked }))}
                      />
                      <Checkbox
                        label={t('webAdsManager.formVerifyPhone')}
                        description={t('webAdsManager.formVerifyPhoneHelp')}
                        checked={newForm.verifyPhone}
                        onChange={(e) => setNewForm((s) => ({ ...s, verifyPhone: e.currentTarget.checked }))}
                      />
                      <SegmentedControl
                        size="xs"
                        w="fit-content"
                        value={newForm.language}
                        onChange={(v) => setNewForm((s) => ({ ...s, language: v as 'english' | 'hindi' }))}
                        data={[
                          { value: 'english', label: t('webAdsManager.formLabelsEnglish') },
                          { value: 'hindi', label: t('webAdsManager.formLabelsHindi') },
                        ]}
                      />
                      <Text size="xs" c="dimmed">
                        {formWhatsapp ? t('webAdsManager.formThanksWhatsapp', { number: formWhatsapp }) : t('webAdsManager.formThanksPlain')}
                      </Text>
                      <Group>
                        <Button size="xs" loading={createForm.isPending} onClick={() => createForm.mutate()}>{t('webAdsManager.createForm')}</Button>
                        <Button size="xs" variant="default" onClick={() => setNewForm((s) => ({ ...s, open: false }))}>{t('app.cancel')}</Button>
                      </Group>
                    </Stack>
                  </Paper>
                )}
              </Stack>
            )}
            {spec.objective === 'catalog' &&
              (options.catalog.id ? (
                <TextInput
                  label={t('webAdsManager.catalogLink')}
                  placeholder="https://"
                  value={spec.creative.link ?? ''}
                  onChange={(e) => {
                    patch({ catalogId: options.catalog.id });
                    patchCreative({ link: e.currentTarget.value });
                  }}
                />
              ) : (
                <Alert color="warning">{t('webAdsManager.noCatalog')}</Alert>
              ))}
          </Stack>
        </Stepper.Step>

        <Stepper.Step label={t('webAdsManager.stepAudience')}>
          <Stack gap="md" mt="md">
            <TagsInput
              label={t('webAdsManager.countries')}
              description={t('webAdsManager.countriesHelp')}
              value={spec.audience.countries}
              onChange={(v) => patchAudience({ countries: v.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)) })}
            />
            <div>
              <TextInput
                label={t('webAdsManager.addPlace')}
                placeholder={t('webAdsManager.placePlaceholder')}
                value={placeQuery}
                onChange={(e) => setPlaceQuery(e.currentTarget.value)}
                rightSection={places.isFetching ? <Loader size="xs" /> : undefined}
              />
              {placeQuery.trim().length >= 2 && (places.data?.locations.length ?? 0) > 0 && (
                <Paper withBorder mt={4} radius="md">
                  {places.data!.locations.map((p) => (
                    <Group key={`${p.type}-${p.key}`} px="sm" py={6} justify="space-between" style={{ cursor: 'pointer' }} onClick={() => addPlace(p)}>
                      <Text size="sm">{[p.name, p.region, p.countryName].filter(Boolean).join(', ')}</Text>
                      <Badge size="xs" variant="light" color="neutral">
                        {p.type === 'city' ? t('webAdsManager.placeCity') : p.type === 'region' ? t('webAdsManager.placeRegion') : t('webAdsManager.countries')}
                      </Badge>
                    </Group>
                  ))}
                </Paper>
              )}
              {places.isError && <Text size="xs" c="danger" mt={4}>{(places.error as Error).message}</Text>}
              {spec.objective !== 'catalog' && !spec.audience.cities.length && !spec.audience.regions.length && (
                <Text size="xs" c="warning" mt={4}>{t('webAdsManager.wholeCountryTip')}</Text>
              )}
              <Group gap="xs" mt="xs">
                {spec.audience.cities.map((c) => (
                  <Badge key={c.key} variant="light" rightSection={<ActionIcon size="xs" variant="transparent" onClick={() => patchAudience({ cities: spec.audience.cities.filter((x) => x.key !== c.key) })}><IconX size={10} /></ActionIcon>}>
                    {c.name} · {c.radiusKm} km
                  </Badge>
                ))}
                {spec.audience.regions.map((r) => (
                  <Badge key={r.key} variant="light" color="info" rightSection={<ActionIcon size="xs" variant="transparent" onClick={() => patchAudience({ regions: spec.audience.regions.filter((x) => x.key !== r.key) })}><IconX size={10} /></ActionIcon>}>
                    {r.name}
                  </Badge>
                ))}
              </Group>
            </div>
            <Group grow align="flex-end">
              <NumberInput label={t('webAdsManager.ageFrom')} min={18} max={65} value={spec.audience.ageMin} onChange={(v) => patchAudience({ ageMin: Number(v) || 18 })} />
              <NumberInput label={t('webAdsManager.ageTo')} min={18} max={65} value={spec.audience.ageMax} onChange={(v) => patchAudience({ ageMax: Number(v) || 65 })} />
              <Select
                label={t('webAdsManager.gender')}
                data={[
                  { value: 'all', label: t('webAdsManager.genderAll') },
                  { value: 'male', label: t('webAdsManager.genderMale') },
                  { value: 'female', label: t('webAdsManager.genderFemale') },
                ]}
                value={spec.audience.gender}
                onChange={(v) => v && patchAudience({ gender: v as CampaignSpec['audience']['gender'] })}
                allowDeselect={false}
              />
            </Group>
            <Divider label={t('webAdsManager.crmAudiences')} labelPosition="left" />
            <Checkbox
              label={t('webAdsManager.audExclude', { n: options.audiences.exclusion.size })}
              checked={spec.audience.excludeCrm}
              onChange={(e) => patchAudience({ excludeCrm: e.currentTarget.checked })}
            />
            <Checkbox
              label={t('webAdsManager.audSeed', { n: options.audiences.seed.size })}
              disabled={!options.audiences.seed.ready}
              checked={spec.audience.include.includes('seed')}
              onChange={(e) => toggleInclude('seed', e.currentTarget.checked)}
            />
            <Checkbox
              label={t('webAdsManager.audLookalike')}
              disabled={!options.audiences.lookalike.ready}
              checked={spec.audience.include.includes('lookalike')}
              onChange={(e) => toggleInclude('lookalike', e.currentTarget.checked)}
            />
            {(!options.audiences.seed.ready || !options.audiences.exclusion.ready) && <Text size="xs" c="dimmed">{t('webAdsManager.audNotReady')}</Text>}
            <Checkbox label={t('webAdsManager.advantage')} checked={spec.audience.advantageAudience} onChange={(e) => patchAudience({ advantageAudience: e.currentTarget.checked })} />
            {spec.objective !== 'instagram_dm' && (
              <Checkbox
                label={t('webAdsManager.audienceNetwork')}
                description={t('webAdsManager.audienceNetworkHelp')}
                checked={spec.audience.audienceNetwork}
                onChange={(e) => patchAudience({ audienceNetwork: e.currentTarget.checked })}
              />
            )}
          </Stack>
        </Stepper.Step>

        <Stepper.Step label={t('webAdsManager.stepCreative')}>
          <Stack gap="md" mt="md">
            {spec.objective !== 'catalog' && (
              <>
                <Group justify="space-between" align="flex-end">
                  <SegmentedControl
                    size="xs"
                    value={sourceType}
                    onChange={(v) => setSourceType(v as typeof sourceType)}
                    data={[
                      { value: 'product', label: t('webAdsManager.srcProduct') },
                      { value: 'material', label: t('webAdsManager.srcMaterial') },
                      { value: 'video', label: t('webAdsManager.srcVideo') },
                    ]}
                  />
                  <TextInput size="xs" placeholder={t('webAdsManager.searchMedia')} value={mediaSearch} onChange={(e) => setMediaSearch(e.currentTarget.value)} w={220} />
                </Group>
                {sources.isLoading ? (
                  <Center py="lg"><Loader size="sm" /></Center>
                ) : sources.isError ? (
                  <Alert color="danger" title={t('app.loadFailed')}>{(sources.error as Error).message}</Alert>
                ) : (sources.data?.items.length ?? 0) === 0 ? (
                  <Text size="sm" c="dimmed">{t('webAdsManager.noMedia')}</Text>
                ) : (
                  <SimpleGrid cols={{ base: 3, sm: 5 }} spacing="xs" style={{ maxHeight: 250, overflowY: 'auto' }}>
                    {sources.data!.items.flatMap((s) =>
                      [s.mediaUrl, ...(s.moreMedia ?? []).slice(0, 2)].map((url) => {
                        const picked = spec.creative.mediaUrl === url;
                        return (
                          <Card
                            key={`${s.id}-${url}`}
                            withBorder
                            padding={4}
                            radius="sm"
                            onClick={() => patchCreative({ sourceType: s.type, sourceId: s.id, mediaType: s.mediaType, mediaUrl: url })}
                            style={{ cursor: 'pointer', borderColor: picked ? 'var(--mantine-primary-color-filled)' : undefined, borderWidth: picked ? 2 : 1 }}
                          >
                            {s.mediaType === 'video' ? (
                              <Center h={72}><IconVideo size={28} /></Center>
                            ) : (
                              <Image src={`${url}${url.includes('?') ? '&' : '?'}w=240`} alt={s.name} h={72} fit="cover" radius="sm" />
                            )}
                            <Text size="xs" lineClamp={1} mt={2}>{s.name}</Text>
                          </Card>
                        );
                      }),
                    )}
                  </SimpleGrid>
                )}
                {!spec.creative.mediaUrl && <Text size="xs" c="dimmed">{t('webAdsManager.pickMedia')}</Text>}
              </>
            )}
            <Paper withBorder p="sm" radius="md">
              <Group align="flex-end">
                <TextInput
                  style={{ flex: 1 }}
                  label={t('webAdsManager.aiNotes')}
                  placeholder={t('webAdsManager.aiNotesPlaceholder')}
                  value={aiNotes}
                  onChange={(e) => setAiNotes(e.currentTarget.value)}
                  maxLength={300}
                />
                <SegmentedControl
                  size="xs"
                  value={aiLanguage}
                  onChange={(v) => setAiLanguage(v as typeof aiLanguage)}
                  data={[
                    { value: 'english', label: t('webAdsManager.aiEnglish') },
                    { value: 'hindi', label: t('webAdsManager.aiHindi') },
                  ]}
                />
                <Button variant="light" leftSection={<IconSparkles size={16} />} loading={writeCopy.isPending} onClick={() => writeCopy.mutate()}>
                  {t('webAdsManager.writeWithAi')}
                </Button>
              </Group>
              <Text size="xs" c="dimmed" mt={4}>{t('webAdsManager.aiHelp')}</Text>
              {variants.length > 0 && (
                <Stack gap="xs" mt="sm">
                  {variants.map((v, i) => (
                    <Paper key={i} withBorder p="xs" radius="sm">
                      <Group justify="space-between" align="flex-start" wrap="nowrap">
                        <div>
                          <Text size="sm" fw={600}>{v.headline}</Text>
                          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{v.primaryText}</Text>
                          {v.description && <Text size="xs" c="dimmed">{v.description}</Text>}
                        </div>
                        <Button size="xs" variant="default" onClick={() => patchCreative(v)}>{t('webAdsManager.aiPick')}</Button>
                      </Group>
                    </Paper>
                  ))}
                </Stack>
              )}
            </Paper>
            <Textarea label={t('webAdsManager.primaryText')} autosize minRows={3} maxRows={8} value={spec.creative.primaryText} onChange={(e) => patchCreative({ primaryText: e.currentTarget.value })} />
            <TextInput label={t('webAdsManager.headline')} maxLength={80} value={spec.creative.headline} onChange={(e) => patchCreative({ headline: e.currentTarget.value })} />
            <TextInput label={t('webAdsManager.description')} maxLength={120} value={spec.creative.description} onChange={(e) => patchCreative({ description: e.currentTarget.value })} />
          </Stack>
        </Stepper.Step>

        <Stepper.Step label={t('webAdsManager.stepBudget')}>
          <Stack gap="md" mt="md">
            <NumberInput
              label={t('webAdsManager.dailyBudget', { currency })}
              min={100}
              max={500000}
              step={100}
              thousandSeparator=","
              value={spec.dailyBudget}
              onChange={(v) => patch({ dailyBudget: Number(v) || 0 })}
            />
            <DatePickerInput
              label={t('webAdsManager.endDate')}
              description={t('webAdsManager.endDateHelp')}
              clearable
              minDate={new Date(openedAt + 86400_000)}
              value={spec.endAt ? new Date(spec.endAt) : null}
              onChange={(v) => {
                const d = v ? new Date(v as unknown as string) : null;
                if (d) d.setHours(23, 59, 0, 0);
                patch({ endAt: d ? d.toISOString() : null });
              }}
            />
            <Alert color="neutral">
              {spec.endAt
                ? t('webAdsManager.totalBudget', {
                    amount: moneyText(spec.dailyBudget * Math.max(1, Math.ceil((new Date(spec.endAt).getTime() - openedAt) / 86400_000)), currency),
                    days: Math.max(1, Math.ceil((new Date(spec.endAt).getTime() - openedAt) / 86400_000)),
                  })
                : t('webAdsManager.noEndBudget', { amount: moneyText(spec.dailyBudget, currency) })}
            </Alert>
          </Stack>
        </Stepper.Step>

        <Stepper.Step label={t('webAdsManager.stepReview')}>
          <Stack gap="md" mt="md">
            {(save.isPending || loadPreview.isPending) && <Center py="xl"><Loader /></Center>}
            {!canManage && !locked && <Alert color="neutral">{t('webAdsManager.ownerOnly')}</Alert>}
            {view && !loadPreview.isPending && (
              <>
                {view.error && view.status === 'failed' && <Alert color="danger" title={t('webAdsManager.status.failed')}>{view.error}</Alert>}
                {view.issues.length > 0 ? (
                  <Alert color="warning" title={t('webAdsManager.reviewMissing')}>
                    <Stack gap={2}>{view.issues.map((i) => <Text key={i.field + i.message} size="sm">• {i.message}</Text>)}</Stack>
                  </Alert>
                ) : (
                  <Alert color="success">{t('webAdsManager.reviewReady')}</Alert>
                )}
                {(view.tips?.length ?? 0) > 0 && (
                  <Alert color="info" title={t('webAdsManager.reviewTips')}>
                    <Stack gap={2}>{view.tips!.map((i) => <Text key={i.field + i.message} size="sm">• {i.message}</Text>)}</Stack>
                  </Alert>
                )}
                <SimpleGrid cols={{ base: 1, sm: 2 }}>
                  <Stack gap={6}>
                    <Text size="sm"><Text span c="dimmed">{t('webAdsManager.planGoal')}: </Text>{t(`webAdsManager.goal.${view.objective}`)}</Text>
                    <Text size="sm">
                      <Text span c="dimmed">{t('webAdsManager.planBudget')}: </Text>
                      {t('webAdsManager.perDay', { amount: moneyText(view.budget.dailyBudget, view.currency) })}
                      {view.budget.totalBudget != null && ` · ${t('webAdsManager.totalBudget', { amount: moneyText(view.budget.totalBudget, view.currency), days: view.budget.days })}`}
                    </Text>
                    <Text size="sm">
                      <Text span c="dimmed">{t('webAdsManager.planAudience')}: </Text>
                      {audienceLine} · {t('webAdsManager.planAges', { from: view.spec.audience.ageMin, to: view.spec.audience.ageMax })}
                    </Text>
                    <Divider />
                    <Text size="sm" fw={600}>{view.spec.creative.headline}</Text>
                    <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{view.spec.creative.primaryText}</Text>
                    {view.meta.adsManagerUrl && (
                      <Text size="xs" component="a" href={view.meta.adsManagerUrl} target="_blank" rel="noreferrer" c="info">{t('webAdsManager.openInAdsManager')}</Text>
                    )}
                  </Stack>
                  <div>
                    <Text size="sm" fw={500} mb={4}>{t('webAdsManager.previewTitle')}</Text>
                    {view.previewHtml ? (
                      // Meta's own preview iframe for this ad account.
                      <div style={{ maxHeight: 420, overflow: 'auto' }} dangerouslySetInnerHTML={{ __html: view.previewHtml }} />
                    ) : view.spec.creative.mediaUrl && view.spec.creative.mediaType === 'image' ? (
                      <Image src={view.spec.creative.mediaUrl} alt={view.spec.creative.headline} radius="md" mah={300} fit="contain" />
                    ) : (
                      <Text size="sm" c="dimmed">{view.previewError || t('webAdsManager.noPreview')}</Text>
                    )}
                  </div>
                </SimpleGrid>
              </>
            )}
          </Stack>
        </Stepper.Step>
      </Stepper>

      <Group justify="space-between" mt="lg">
        <Button variant="default" onClick={step === 0 || locked ? onClose : () => setStep(step - 1)}>
          {step === 0 || locked ? t('app.close') : t('app.back')}
        </Button>
        {step < 4 ? (
          <Group>
            {canManage && (
              <Button
                variant="default"
                loading={save.isPending}
                onClick={() => save.mutate(undefined, { onSuccess: () => notifications.show({ color: 'success', message: t('webAdsManager.saved') }) })}
              >
                {t('webAdsManager.saveDraft')}
              </Button>
            )}
            <Button onClick={() => goTo(step + 1)}>{t('app.next')}</Button>
          </Group>
        ) : (
          canManage &&
          view &&
          view.status !== 'published' && (
            <Group>
              {!sentToMeta && (
                <Button variant="default" disabled={!view.ready} loading={publish.isPending && publish.variables === false} onClick={() => publish.mutate(false)}>
                  {t('webAdsManager.sendPaused')}
                </Button>
              )}
              <Button
                disabled={!view.ready}
                loading={publish.isPending && publish.variables === true}
                onClick={() => void askConfirm(t('webAdsManager.publishConfirm', { amount: moneyText(view.budget.dailyBudget, view.currency) })).then((ok) => ok && publish.mutate(true))}
              >
                {t('webAdsManager.publishNow')}
              </Button>
            </Group>
          )
        )}
      </Group>
    </Modal>
  );
}
