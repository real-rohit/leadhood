'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconEdit, IconInfoCircle, IconPlus, IconRefresh, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { EXAMPLE_VALUES, STARTER_TEMPLATES } from './doubletick-starter-templates';
import { useT, type AppT } from '@/i18n/app';

export type TemplateButton = { type: string; text?: string; url?: string; phoneNumber?: string; example?: string };

export type WhatsappTemplate = {
  id: string;
  whatsappInstanceId: string;
  name: string;
  language: string;
  category: string;
  status: string;
  rejectedReason: string | null;
  headerFormat: string | null;
  headerText: string | null;
  headerMediaUrl: string | null;
  bodyText: string;
  bodyVariables: string[];
  footerText: string | null;
  buttons: TemplateButton[];
  /** Cloud API numbers: Meta's quality score (GREEN / YELLOW / RED / UNKNOWN). */
  qualityScore?: string | null;
  purpose: string | null;
  variableMap: Record<string, string>;
  autoFollowup: boolean;
};

type Options = {
  purposes: { key: string; label: string }[];
  variableSources: { key: string; label: string; fallback: string }[];
  /** Org-wide product written when a lead has none: saved text, else top category, else null. */
  productFallback?: string | null;
  productFallbackCustom?: boolean;
  productFallbackSource?: 'setting' | 'category' | 'none';
  /** Template languages (Meta codes) from the server. */
  languages?: { code: string; label: string }[];
};

export const TEMPLATE_STATUS_COLOR: Record<string, string> = {
  APPROVED: 'success',
  PENDING: 'caution',
  REJECTED: 'danger',
  PAUSED: 'warning',
  ARCHIVED: 'neutral',
  DISABLED: 'danger',
  IN_APPEAL: 'caution',
  PENDING_DELETION: 'neutral',
  LIMIT_EXCEEDED: 'danger',
};

const LANGUAGES = (t: AppT) => [
  { value: 'en', label: t('webMore.whatsapp.langEn') },
  { value: 'en_US', label: t('webMore.whatsapp.langEnUs') },
  { value: 'hi', label: t('webMore.whatsapp.langHi') },
];

const CATEGORIES = (t: AppT) => [
  { value: 'UTILITY', label: t('webMore.whatsapp.catUtilityLong') },
  { value: 'MARKETING', label: t('webMore.whatsapp.catMarketingLong') },
];

/** Shown name of a Meta template status (the value stays Meta's). */
export function templateStatusLabel(t: AppT, status: string): string {
  const labels: Record<string, string> = {
    APPROVED: t('webMore.whatsapp.tplApproved'),
    PENDING: t('webMore.whatsapp.tplPending'),
    REJECTED: t('webMore.whatsapp.tplRejected'),
    PAUSED: t('webMore.whatsapp.tplPaused'),
    ARCHIVED: t('webMore.whatsapp.tplArchived'),
    DISABLED: t('webWaCloud.tpl.stDisabled'),
    IN_APPEAL: t('webWaCloud.tpl.stInAppeal'),
    PENDING_DELETION: t('webWaCloud.tpl.stPendingDeletion'),
    LIMIT_EXCEEDED: t('webWaCloud.tpl.stLimitExceeded'),
  };
  return labels[status] || status;
}

/** Shown name of a Meta template category. */
export function templateCategoryLabel(t: AppT, category: string): string {
  if (category === 'UTILITY') return t('webMore.whatsapp.catUtility');
  if (category === 'MARKETING') return t('webMore.whatsapp.catMarketing');
  return category;
}

/** Shown name of a starter template (the starter's own `label` is the English one). */
function starterLabel(t: AppT, key: string, fallback: string): string {
  const labels: Record<string, string> = {
    enquiry: t('webMore.whatsapp.stEnquiry'),
    quote: t('webMore.whatsapp.stQuote'),
    visit: t('webMore.whatsapp.stVisit'),
    catalogue: t('webMore.whatsapp.stCatalogue'),
    sample: t('webMore.whatsapp.stSample'),
    order: t('webMore.whatsapp.stOrder'),
    payment: t('webMore.whatsapp.stPayment'),
  };
  return labels[key] || fallback;
}

const STATIC_PREFIX = 'static:';

function templateVariables(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

function useTemplateOptions(orgId?: string) {
  return useQuery({
    queryKey: ['whatsapp-template-options', orgId],
    queryFn: () => api.get<Options>(`/organizations/${orgId}/whatsapp-templates/options`),
    enabled: !!orgId,
    staleTime: 10 * 60 * 1000,
  });
}

export function DoubletickTemplatesModal({
  instance,
  onClose,
}: {
  instance: { id: string; name: string; provider?: string } | null;
  onClose: () => void;
}) {
  const { t } = useT();
  const { userProfile } = useAuthStore();
  const orgId = userProfile?.organizationId;
  const queryClient = useQueryClient();
  const queryKey = ['doubletick-templates', instance?.id];
  const [editing, setEditing] = useState<WhatsappTemplate | 'new' | null>(null);
  const options = useTemplateOptions(orgId);

  const { data, isLoading, error } = useQuery({
    queryKey,
    queryFn: () =>
      api.get<{ templates: WhatsappTemplate[] }>(
        `/organizations/${orgId}/whatsapp-templates?instanceId=${instance!.id}`,
      ),
    enabled: !!instance && !!orgId,
  });

  const syncMutation = useMutation({
    mutationFn: () =>
      api.post<{ synced: number; removed: number }>(`/organizations/${orgId}/whatsapp-templates/sync`, {
        instanceId: instance!.id,
      }),
    onSuccess: (r) => {
      notifications.show({
        title: t('webMore.whatsapp.syncedTitle'),
        message:
          t('webMore.whatsapp.nTemplates', { n: r.synced }) +
          (r.removed ? `, ${t('webMore.whatsapp.nRemoved', { n: r.removed })}` : ''),
        color: 'success',
      });
      queryClient.invalidateQueries({ queryKey });
    },
    onError: (err: any) => notifications.show({ title: t('webMore.whatsapp.syncFailed'), message: err?.message, color: 'danger' }),
  });

  // First open of a number: pull its templates from DoubleTick once.
  const autoSynced = useRef<string | null>(null);
  useEffect(() => {
    if (instance && data && autoSynced.current !== instance.id) {
      autoSynced.current = instance.id;
      syncMutation.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instance?.id, !!data]);

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/organizations/${orgId}/whatsapp-templates/${id}`),
    onSuccess: () => {
      notifications.show({ title: t('webMore.whatsapp.templateDeleted'), message: '', color: 'success' });
      queryClient.invalidateQueries({ queryKey });
    },
    onError: (err: any) => notifications.show({ title: t('webMore.productParts.couldNotDelete'), message: err?.message, color: 'danger' }),
  });

  // DoubleTick also reports ARCHIVED templates (not in its docs) — keep them at the bottom.
  const templates = [...(data?.templates || [])].sort(
    (a, b) => Number(a.status === 'ARCHIVED') - Number(b.status === 'ARCHIVED'),
  );
  const autoCount = templates.filter((x) => x.autoFollowup && x.status === 'APPROVED').length;

  const isCloudApi = instance?.provider === 'meta_cloud';
  const syncLabel = isCloudApi ? t('webWaCloud.tpl.sync') : t('webMore.whatsapp.syncFromDt');

  return (
    <Modal
      opened={!!instance}
      onClose={() => {
        setEditing(null);
        onClose();
      }}
      title={<Text fw={600}>{t('webMore.whatsapp.templatesFor', { name: instance?.name })}</Text>}
      size="xl"
      centered
    >
      {editing ? (
        <TemplateForm
          orgId={orgId!}
          instanceId={instance!.id}
          isCloudApi={isCloudApi}
          existing={editing === 'new' ? null : editing}
          options={options.data}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            queryClient.invalidateQueries({ queryKey });
          }}
        />
      ) : (
        <Stack gap="sm">
          <Group justify="space-between" align="flex-start" wrap="nowrap">
            <Text size="sm" c="dimmed">
              {isCloudApi ? t('webWaCloud.tpl.help') : t('webMore.whatsapp.templatesHelp')}
            </Text>
            <Group gap="xs" wrap="nowrap">
              <Tooltip label={syncLabel}>
                <ActionIcon variant="subtle" onClick={() => syncMutation.mutate()} loading={syncMutation.isPending} aria-label={syncLabel}>
                  <IconRefresh size={16} />
                </ActionIcon>
              </Tooltip>
              <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setEditing('new')}>
                {t('webMore.whatsapp.newTemplate')}
              </Button>
            </Group>
          </Group>

          <ProductFallbackSetting orgId={orgId!} options={options.data} />

          {!isLoading && templates.length > 0 && autoCount === 0 && (
            <Alert color="caution" icon={<IconInfoCircle size={16} />} variant="light">
              {t('webMore.whatsapp.noAutoTemplate')}
            </Alert>
          )}

          {isLoading ? (
            <Group justify="center" py="lg">
              <Loader size="sm" />
            </Group>
          ) : error ? (
            <Text c="danger" size="sm">
              {(error as Error).message}
            </Text>
          ) : templates.length === 0 ? (
            <Text c="dimmed" ta="center" py="lg">
              {t('webMore.whatsapp.noTemplatesYet')}
            </Text>
          ) : (
            templates.map((tpl) => (
              <TemplateCard
                key={tpl.id}
                orgId={orgId!}
                template={tpl}
                options={options.data}
                onEdit={() => setEditing(tpl)}
                onDelete={async () => {
                  if (await askConfirm(t(isCloudApi ? 'webWaCloud.tpl.deleteConfirm' : 'webMore.whatsapp.deleteTemplateConfirm', { name: tpl.name }), { danger: true })) {
                    deleteMutation.mutate(tpl.id);
                  }
                }}
                deleting={deleteMutation.isPending && deleteMutation.variables === tpl.id}
                onChanged={() => queryClient.invalidateQueries({ queryKey })}
              />
            ))
          )}
        </Stack>
      )}
    </Modal>
  );
}

/** Org-wide {{product}} text for leads with no product (backend templateProductFallback). */
function ProductFallbackSetting({ orgId, options }: { orgId: string; options?: Options }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [value, setValue] = useState('');
  useEffect(() => {
    setValue(options?.productFallbackCustom ? options.productFallback || '' : '');
  }, [options?.productFallback, options?.productFallbackCustom]);
  const saved = options?.productFallbackCustom ? options.productFallback || '' : '';

  const save = useMutation({
    mutationFn: () =>
      api.patch(`/organizations/${orgId}/whatsapp-templates/settings/product-fallback`, {
        productFallback: value.trim() || null,
      }),
    onSuccess: () => {
      notifications.show({ title: t('webMore.whatsapp.productFallbackSaved'), message: '', color: 'success' });
      queryClient.invalidateQueries({ queryKey: ['whatsapp-template-options', orgId] });
    },
    onError: (err: any) =>
      notifications.show({ title: t('webMore.whatsapp.productFallbackFailed'), message: err?.message, color: 'danger' }),
  });

  return (
    <Group gap="xs" align="flex-end" wrap="nowrap">
      <TextInput
        size="xs"
        label={t('webMore.whatsapp.productFallbackLabel')}
        description={t('webMore.whatsapp.productFallbackHelp', { token: '{{product}}' })}
        placeholder={
          options?.productFallbackCustom
            ? undefined
            : options?.productFallbackSource === 'category' && options.productFallback
              ? t('webMore.whatsapp.productFallbackFromCategory', { name: options.productFallback })
              : t('webMore.whatsapp.productFallbackNone')
        }
        value={value}
        maxLength={60}
        onChange={(e) => setValue(e.currentTarget.value)}
        style={{ flex: 1 }}
      />
      <Button
        size="xs"
        variant="light"
        onClick={() => save.mutate()}
        loading={save.isPending}
        disabled={value.trim() === saved.trim()}
      >
        {t('webMore.whatsapp.productFallbackSave')}
      </Button>
    </Group>
  );
}

function TemplateCard({
  orgId,
  template: tpl,
  options,
  onEdit,
  onDelete,
  deleting,
  onChanged,
}: {
  orgId: string;
  template: WhatsappTemplate;
  options?: Options;
  onEdit: () => void;
  onDelete: () => void;
  deleting: boolean;
  onChanged: () => void;
}) {
  const { t } = useT();
  const settings = useMutation({
    mutationFn: (patch: Partial<Pick<WhatsappTemplate, 'purpose' | 'autoFollowup' | 'variableMap' | 'headerMediaUrl'>>) =>
      api.patch(`/organizations/${orgId}/whatsapp-templates/${tpl.id}/settings`, patch),
    onSuccess: onChanged,
    onError: (err: any) => notifications.show({ title: t('app.notSaved'), message: err?.message, color: 'danger' }),
  });
  const needsMedia = !!tpl.headerFormat && tpl.headerFormat !== 'TEXT';

  return (
    <Card withBorder padding="sm" radius="md">
      <Stack gap={6}>
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <Group gap="xs">
            <Text fw={600}>{tpl.name}</Text>
            <Badge color={TEMPLATE_STATUS_COLOR[tpl.status] || 'neutral'} variant="light">
              {templateStatusLabel(t, tpl.status)}
            </Badge>
            <Badge variant="outline" color={tpl.category === 'MARKETING' ? 'warning' : 'neutral'}>
              {templateCategoryLabel(t, tpl.category)}
            </Badge>
            <Badge variant="outline" color="neutral">
              {tpl.language}
            </Badge>
            {tpl.qualityScore && tpl.qualityScore !== 'UNKNOWN' && (
              <Badge
                variant="light"
                color={tpl.qualityScore === 'GREEN' ? 'success' : tpl.qualityScore === 'YELLOW' ? 'caution' : 'danger'}
              >
                {t('webWaCloud.tpl.quality', { score: tpl.qualityScore })}
              </Badge>
            )}
          </Group>
          <Group gap={4} wrap="nowrap">
            <Tooltip label={t('webMore.whatsapp.editResubmit')}>
              <ActionIcon variant="subtle" onClick={onEdit} aria-label={t('webMore.whatsapp.editName', { name: tpl.name })}>
                <IconEdit size={16} />
              </ActionIcon>
            </Tooltip>
            <ActionIcon color="danger" variant="subtle" aria-label={t('webMore.whatsapp.deleteName', { name: tpl.name })} loading={deleting} onClick={onDelete}>
              <IconTrash size={16} />
            </ActionIcon>
          </Group>
        </Group>
        {tpl.headerText && (
          <Text size="sm" fw={600}>
            {tpl.headerText}
          </Text>
        )}
        <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
          {tpl.bodyText}
        </Text>
        {tpl.footerText && (
          <Text size="xs" c="dimmed">
            {tpl.footerText}
          </Text>
        )}
        {tpl.buttons.length > 0 && (
          <Group gap={4}>
            {tpl.buttons.map((b, i) => (
              <Badge key={`${b.text}-${i}`} variant="default">
                {b.text || b.type}
              </Badge>
            ))}
          </Group>
        )}
        {tpl.rejectedReason && (
          <Text size="xs" c="danger">
            {t('webMore.whatsapp.rejectedReason', { reason: tpl.rejectedReason })}
          </Text>
        )}

        <Group gap="sm" align="flex-end" mt={4}>
          <Select
            size="xs"
            label={t('webMore.whatsapp.followupPurpose')}
            placeholder={t('webMore.whatsapp.notForFollowups')}
            clearable
            data={(options?.purposes || []).map((p) => ({ value: p.key, label: p.label }))}
            value={tpl.purpose}
            onChange={(v) => settings.mutate({ purpose: v })}
            w={220}
          />
          <Tooltip
            label={
              tpl.status !== 'APPROVED'
                ? t('webMore.whatsapp.usedOnceApproved')
                : !tpl.purpose
                  ? t('webMore.whatsapp.setPurposeFirst')
                  : t('webMore.whatsapp.aiSendsWhenClosed')
            }
          >
            <div>
              <Switch
                label={t('webMore.whatsapp.autoFollowup')}
                checked={tpl.autoFollowup}
                disabled={!tpl.purpose}
                onChange={(e) => settings.mutate({ autoFollowup: e.currentTarget.checked })}
              />
            </div>
          </Tooltip>
        </Group>
        {tpl.autoFollowup && tpl.category === 'MARKETING' && (
          <Text size="xs" c="warning">
            {t('webMore.whatsapp.marketingCosts')}
          </Text>
        )}

        {tpl.bodyVariables.length > 0 && (
          <VariableMapEditor
            variables={tpl.bodyVariables}
            value={tpl.variableMap || {}}
            sources={options?.variableSources || []}
            onChange={(variableMap) => settings.mutate({ variableMap })}
          />
        )}
        {needsMedia && (
          <TextInput
            size="xs"
            label={t('webMore.whatsapp.headerLink', { type: tpl.headerFormat?.toLowerCase() })}
            placeholder="https://…"
            defaultValue={tpl.headerMediaUrl || ''}
            onBlur={(e) => {
              const v = e.currentTarget.value.trim();
              if (v !== (tpl.headerMediaUrl || '')) settings.mutate({ headerMediaUrl: v || null });
            }}
            error={!tpl.headerMediaUrl ? t('webMore.whatsapp.neededBeforeSend') : undefined}
          />
        )}
      </Stack>
    </Card>
  );
}

function VariableMapEditor({
  variables,
  value,
  sources,
  onChange,
}: {
  variables: string[];
  value: Record<string, string>;
  sources: Options['variableSources'];
  onChange: (map: Record<string, string>) => void;
}) {
  const { t } = useT();
  const data = [
    ...sources.map((s) => ({ value: s.key, label: s.label })),
    { value: STATIC_PREFIX, label: t('webMore.whatsapp.fixedText') },
  ];
  return (
    <Stack gap={4}>
      <Text size="xs" c="dimmed">
        {t('webMore.whatsapp.filledFromLead')}
      </Text>
      {variables.map((v) => {
        const current = value[v] || '';
        const isStatic = current.startsWith(STATIC_PREFIX);
        return (
          <Group key={v} gap="xs" wrap="nowrap">
            <Text size="xs" w={140} style={{ fontFamily: 'monospace' }}>{`{{${v}}}`}</Text>
            <Select
              size="xs"
              data={data}
              placeholder={t('webMore.whatsapp.chooseValue')}
              value={isStatic ? STATIC_PREFIX : current || null}
              onChange={(src) => onChange({ ...value, [v]: src === STATIC_PREFIX ? `${STATIC_PREFIX} ` : src || '' })}
              w={200}
            />
            {isStatic && (
              <TextInput
                size="xs"
                placeholder={t('webMore.whatsapp.textToSend')}
                defaultValue={current.slice(STATIC_PREFIX.length).trim()}
                onBlur={(e) => onChange({ ...value, [v]: `${STATIC_PREFIX}${e.currentTarget.value.trim()}` })}
                style={{ flex: 1 }}
              />
            )}
          </Group>
        );
      })}
    </Stack>
  );
}

function TemplateForm({
  orgId,
  instanceId,
  isCloudApi = false,
  existing,
  options,
  onCancel,
  onSaved,
}: {
  orgId: string;
  instanceId: string;
  /** WhatsApp Cloud API number: numbered variables, copy-code button, every Meta language. */
  isCloudApi?: boolean;
  existing: WhatsappTemplate | null;
  options?: Options;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { t } = useT();
  const [name, setName] = useState(existing?.name || '');
  const [language, setLanguage] = useState(existing?.language || 'en');
  const [category, setCategory] = useState(existing?.category === 'MARKETING' ? 'MARKETING' : 'UTILITY');
  const [headerFormat, setHeaderFormat] = useState<string>(existing?.headerFormat || 'NONE');
  const [headerText, setHeaderText] = useState(existing?.headerText || '');
  const [headerMediaUrl, setHeaderMediaUrl] = useState(existing?.headerMediaUrl || '');
  const [bodyText, setBodyText] = useState(existing?.bodyText || '');
  const [footerText, setFooterText] = useState(existing?.footerText || '');
  const [quickReplies, setQuickReplies] = useState<string[]>(
    (existing?.buttons || []).filter((b) => b.type === 'QUICK_REPLY').map((b) => b.text || ''),
  );
  const [purpose, setPurpose] = useState<string | null>(existing?.purpose || null);
  const [autoFollowup, setAutoFollowup] = useState(existing ? existing.autoFollowup : true);
  const [examples, setExamples] = useState<Record<string, string>>({});
  const vars = useMemo(() => templateVariables(bodyText), [bodyText]);
  const [otherButtons, setOtherButtons] = useState<TemplateButton[]>(
    (existing?.buttons || []).filter((b) => b.type !== 'QUICK_REPLY'),
  );
  const setButton = (index: number, patch: Partial<TemplateButton>) =>
    setOtherButtons((list) => list.map((b, i) => (i === index ? { ...b, ...patch } : b)));
  const countOf = (type: string) => otherButtons.filter((b) => b.type === type).length;
  const languageOptions =
    isCloudApi && options?.languages?.length
      ? options.languages.map((l) => ({ value: l.code, label: `${l.label} (${l.code})` }))
      : LANGUAGES(t);
  const buttonIncomplete = otherButtons.some(
    (b) =>
      (b.type === 'COPY_CODE' && !String(b.example || '').trim()) ||
      (b.type === 'URL' && (!String(b.text || '').trim() || !/^https?:\/\//.test(String(b.url || '')))) ||
      (b.type === 'PHONE_NUMBER' && (!String(b.text || '').trim() || !String(b.phoneNumber || '').trim())),
  );

  const applyStarter = (key: string | null) => {
    const s = STARTER_TEMPLATES.find((x) => x.key === key);
    if (!s) return;
    setName(s.name);
    setCategory('UTILITY');
    setBodyText(s.bodyText);
    setQuickReplies(s.quickReplies);
    setPurpose(s.purpose);
    setAutoFollowup(true);
  };

  const exampleFor = (v: string) => examples[v] ?? EXAMPLE_VALUES[v] ?? '';
  const insertVariable = (key: string) => setBodyText((b) => `${b}{{${key}}}`);

  const save = useMutation({
    mutationFn: () => {
      const body = {
        category,
        bodyText,
        bodyExamples: Object.fromEntries(vars.map((v) => [v, exampleFor(v)])),
        headerFormat: headerFormat === 'NONE' ? null : headerFormat,
        headerText: headerFormat === 'TEXT' ? headerText : undefined,
        headerMediaUrl: headerFormat !== 'NONE' && headerFormat !== 'TEXT' ? headerMediaUrl : undefined,
        footerText: footerText || undefined,
        buttons: [
          ...quickReplies.filter((q) => q.trim()).map((text) => ({ type: 'QUICK_REPLY', text })),
          ...otherButtons,
        ],
        purpose,
        autoFollowup: !!purpose && autoFollowup,
      };
      return existing
        ? api.patch(`/organizations/${orgId}/whatsapp-templates/${existing.id}`, body)
        : api.post(`/organizations/${orgId}/whatsapp-templates`, { ...body, instanceId, name, language });
    },
    onSuccess: () => {
      notifications.show({
        title: t('webMore.whatsapp.sentForReview'),
        message: t('webMore.whatsapp.sentForReviewMsg'),
        color: 'success',
      });
      onSaved();
    },
    onError: (err: any) => notifications.show({ title: t('webMore.whatsapp.notSubmitted'), message: err?.message, color: 'danger' }),
  });

  const missingExample = vars.some((v) => !exampleFor(v).trim());
  const needsMedia = headerFormat !== 'NONE' && headerFormat !== 'TEXT';

  return (
    <Stack gap="sm">
      {!existing && (
        <Select
          label={t('webMore.whatsapp.startFromStarter')}
          placeholder={t('webMore.whatsapp.pickStarter')}
          data={STARTER_TEMPLATES.map((s) => ({ value: s.key, label: starterLabel(t, s.key, s.label) }))}
          onChange={applyStarter}
          clearable
        />
      )}
      <TextInput
        label={t('webMore.whatsapp.templateName')}
        description={t('webMore.whatsapp.templateNameHelp')}
        value={name}
        onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'))}
        disabled={!!existing}
        required
      />
      <Group grow>
        <Select
          label={t('app.language')}
          description={isCloudApi && !existing ? t('webWaCloud.tpl.languageHelp') : undefined}
          data={languageOptions}
          value={language}
          onChange={(v) => setLanguage(v || 'en')}
          disabled={!!existing}
          searchable={isCloudApi}
        />
        <Select label={t('webMore.products.category')} data={CATEGORIES(t)} value={category} onChange={(v) => setCategory(v || 'UTILITY')} />
      </Group>
      <Stack gap={4}>
        <Text size="sm" fw={500}>
          {t('webMore.whatsapp.headerOptional')}
        </Text>
        <SegmentedControl
          size="xs"
          value={headerFormat}
          onChange={setHeaderFormat}
          data={[
            { value: 'NONE', label: t('app.none') },
            { value: 'TEXT', label: t('webMore.whatsapp.hText') },
            { value: 'IMAGE', label: t('webMore.whatsapp.hImage') },
            { value: 'DOCUMENT', label: t('webMore.whatsapp.hDocument') },
            { value: 'VIDEO', label: t('webMore.whatsapp.hVideo') },
          ]}
        />
        {headerFormat === 'TEXT' && (
          <TextInput value={headerText} onChange={(e) => setHeaderText(e.target.value)} maxLength={60} />
        )}
        {needsMedia && (
          <TextInput
            placeholder={t('webMore.whatsapp.publicLinkPh')}
            description={isCloudApi ? t('webWaCloud.tpl.mediaHelp') : undefined}
            value={headerMediaUrl}
            onChange={(e) => setHeaderMediaUrl(e.target.value)}
          />
        )}
      </Stack>
      <Textarea
        label={t('webMore.whatsapp.body')}
        description={
          isCloudApi
            ? t('webWaCloud.tpl.bodyHelp', { example: '{{customer_name}}', numbered: '{{1}}' })
            : t('webMore.whatsapp.bodyHelp', { example: '{{customer_name}}' })
        }
        value={bodyText}
        onChange={(e) => setBodyText(e.target.value)}
        autosize
        minRows={4}
        maxLength={1024}
        required
      />
      <Group gap={4}>
        <Text size="xs" c="dimmed">
          {t('webMore.whatsapp.insert')}
        </Text>
        {(options?.variableSources || []).map((s) => (
          <Badge key={s.key} variant="default" style={{ cursor: 'pointer' }} onClick={() => insertVariable(s.key)}>
            {s.label}
          </Badge>
        ))}
      </Group>
      {vars.map((v) => (
        <TextInput
          key={v}
          label={t('webMore.whatsapp.exampleFor', { v: `{{${v}}}` })}
          description={t('webMore.whatsapp.exampleHelp')}
          value={exampleFor(v)}
          onChange={(e) => setExamples((prev) => ({ ...prev, [v]: e.target.value }))}
          required
        />
      ))}
      <TextInput label={t('webMore.whatsapp.footerOptional')} value={footerText} onChange={(e) => setFooterText(e.target.value)} maxLength={60} />
      <TagsInput
        label={t('webMore.whatsapp.quickReplies')}
        description={t('webMore.whatsapp.quickRepliesHelp')}
        value={quickReplies}
        onChange={setQuickReplies}
        maxTags={10}
      />
      <Stack gap={6}>
        <Text size="sm" fw={500}>
          {t('webWaCloud.tpl.buttons')}
        </Text>
        <Text size="xs" c="dimmed">
          {t('webWaCloud.tpl.buttonsHelp')}
        </Text>
        {otherButtons.map((b, index) => (
          <Group key={index} gap="xs" align="flex-end" wrap="nowrap">
            <Badge variant="light" color="neutral" style={{ flexShrink: 0 }}>
              {b.type === 'URL'
                ? t('webWaCloud.tpl.btnLink')
                : b.type === 'PHONE_NUMBER'
                  ? t('webWaCloud.tpl.btnCall')
                  : b.type === 'COPY_CODE'
                    ? t('webWaCloud.tpl.btnCopyCode')
                    : b.type}
            </Badge>
            {b.type !== 'COPY_CODE' && (
              <TextInput
                style={{ flex: 1 }}
                size="xs"
                placeholder={t('webWaCloud.tpl.btnText')}
                aria-label={t('webWaCloud.tpl.btnText')}
                maxLength={25}
                value={b.text || ''}
                onChange={(e) => setButton(index, { text: e.target.value })}
              />
            )}
            {b.type === 'URL' && (
              <TextInput
                style={{ flex: 2 }}
                size="xs"
                placeholder={t('webWaCloud.tpl.btnUrl')}
                aria-label={t('webWaCloud.tpl.btnUrl')}
                value={b.url || ''}
                onChange={(e) => setButton(index, { url: e.target.value })}
              />
            )}
            {b.type === 'URL' && isCloudApi && /\{\{1\}\}/.test(b.url || '') && (
              <TextInput
                style={{ flex: 1 }}
                size="xs"
                placeholder={t('webWaCloud.tpl.btnUrlSample')}
                aria-label={t('webWaCloud.tpl.btnUrlSample')}
                value={b.example || ''}
                onChange={(e) => setButton(index, { example: e.target.value })}
              />
            )}
            {b.type === 'PHONE_NUMBER' && (
              <TextInput
                style={{ flex: 2 }}
                size="xs"
                placeholder={t('webWaCloud.tpl.btnPhone')}
                aria-label={t('webWaCloud.tpl.btnPhone')}
                value={b.phoneNumber || ''}
                onChange={(e) => setButton(index, { phoneNumber: e.target.value })}
              />
            )}
            {b.type === 'COPY_CODE' && (
              <TextInput
                style={{ flex: 1 }}
                size="xs"
                placeholder={t('webWaCloud.tpl.btnCode')}
                aria-label={t('webWaCloud.tpl.btnCode')}
                maxLength={15}
                value={b.example || ''}
                onChange={(e) => setButton(index, { example: e.target.value })}
              />
            )}
            <ActionIcon
              color="danger"
              variant="subtle"
              aria-label={t('webWaCloud.tpl.removeButton')}
              onClick={() => setOtherButtons((list) => list.filter((_, i) => i !== index))}
            >
              <IconTrash size={14} />
            </ActionIcon>
          </Group>
        ))}
        <Group gap="xs">
          <Button
            size="compact-xs"
            variant="default"
            disabled={countOf('URL') >= 2}
            onClick={() => setOtherButtons((list) => [...list, { type: 'URL', text: '', url: '' }])}
          >
            {t('webWaCloud.tpl.addLink')}
          </Button>
          <Button
            size="compact-xs"
            variant="default"
            disabled={countOf('PHONE_NUMBER') >= 1}
            onClick={() => setOtherButtons((list) => [...list, { type: 'PHONE_NUMBER', text: '', phoneNumber: '' }])}
          >
            {t('webWaCloud.tpl.addCall')}
          </Button>
          {isCloudApi && (
            <Button
              size="compact-xs"
              variant="default"
              disabled={countOf('COPY_CODE') >= 1}
              onClick={() => setOtherButtons((list) => [...list, { type: 'COPY_CODE', example: '' }])}
            >
              {t('webWaCloud.tpl.addCopyCode')}
            </Button>
          )}
        </Group>
      </Stack>
      <Group grow align="flex-end">
        <Select
          label={t('webMore.whatsapp.followupPurpose')}
          placeholder={t('webMore.whatsapp.notForFollowups')}
          clearable
          data={(options?.purposes || []).map((p) => ({ value: p.key, label: p.label }))}
          value={purpose}
          onChange={setPurpose}
        />
        <Switch
          label={t('webMore.whatsapp.autoOnceApproved')}
          checked={!!purpose && autoFollowup}
          disabled={!purpose}
          onChange={(e) => setAutoFollowup(e.currentTarget.checked)}
        />
      </Group>
      <Group justify="flex-end" mt="sm">
        <Button variant="default" onClick={onCancel}>
          {t('app.cancel')}
        </Button>
        <Button
          onClick={() => save.mutate()}
          loading={save.isPending}
          disabled={!name.trim() || !bodyText.trim() || missingExample || buttonIncomplete || (needsMedia && !headerMediaUrl.trim())}
        >
          {existing ? t('webMore.whatsapp.resubmit') : t('webMore.whatsapp.submit')}
        </Button>
      </Group>
    </Stack>
  );
}
