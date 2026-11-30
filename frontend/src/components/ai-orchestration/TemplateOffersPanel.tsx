'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Modal,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { IconEdit, IconInfoCircle, IconPlus, IconTrash } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { PreferredProductsPicker } from './PreferredProductsPicker';
import { useT } from '@/i18n/app';

type OfferProduct = { id: string; name: string; available: boolean };
type TemplateOffer = {
  id: string;
  templateName: string;
  title: string;
  brief: string;
  productIds: string[];
  products: OfferProduct[];
  isActive: boolean;
  validUntil: string | null;
  whatsappInstanceId: string | null;
  updatedAt: string;
};

type WhatsAppInstance = { id: string; name: string; provider: string };
type DoubleTickTemplate = { name: string; language: string; category: string; status: string };

type FormState = {
  id: string | null;
  whatsappInstanceId: string; // '' = all numbers
  templateName: string;
  title: string;
  brief: string;
  productIds: string[];
  isActive: boolean;
  validUntil: string; // yyyy-mm-dd or ''
};

const EMPTY_FORM: FormState = {
  id: null,
  whatsappInstanceId: '',
  templateName: '',
  title: '',
  brief: '',
  productIds: [],
  isActive: true,
  validUntil: '',
};

const isExpired = (o: TemplateOffer) => !!o.validUntil && new Date(o.validUntil) < new Date();

/**
 * Template Offers (§10ak) — the new-architecture replacement for DoubleTick template processes.
 * When a customer replies to a broadcast template, the AI gets that template's offer brief as
 * authorized facts, and its linked products are shared first (the full catalog stays searchable).
 */
export function TemplateOffersPanel() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState | null>(null);

  const orgId = useAuthStore((st) => st.userProfile?.organizationId);

  // Template names come straight from DoubleTick (same source the old process trigger picker used).
  const { data: instances = [] } = useQuery<WhatsAppInstance[]>({
    queryKey: ['template-offer-instances', orgId],
    queryFn: async () =>
      ((await api.get<WhatsAppInstance[]>(`/organizations/${orgId}/whatsapp-instances`)) || []).filter(
        (i) => i.provider === 'doubletick' || i.provider === 'meta_cloud',
      ),
    enabled: !!orgId,
  });

  const templateInstanceIds = form?.whatsappInstanceId ? [form.whatsappInstanceId] : instances.map((i) => i.id);
  const { data: templates = [], isFetching: loadingTemplates, isError: templatesFailed } = useQuery<
    DoubleTickTemplate[]
  >({
    queryKey: ['template-offer-dt-templates', orgId, templateInstanceIds.join(',')],
    queryFn: async () => {
      const lists = await Promise.all(
        templateInstanceIds.map((id) =>
          api
            .get<{ templates: DoubleTickTemplate[] }>(`/organizations/${orgId}/whatsapp-instances/${id}/doubletick-templates`)
            .then((r) => r?.templates || []),
        ),
      );
      const byName = new Map<string, DoubleTickTemplate>();
      for (const tpl of lists.flat()) if (!byName.has(tpl.name)) byName.set(tpl.name, tpl);
      return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
    },
    enabled: !!orgId && !!form && templateInstanceIds.length > 0,
    staleTime: 5 * 60_000,
  });

  const selectedTemplateName = form?.templateName || '';
  const templateOptions = useMemo(() => {
    const opts = templates.map((tpl) => ({
      value: tpl.name,
      label: `${tpl.name}  ·  ${tpl.category}${tpl.status && tpl.status !== 'APPROVED' ? ` · ${tpl.status}` : ''}`,
    }));
    // Keep an offer's saved template selectable even if DoubleTick no longer lists it.
    if (selectedTemplateName && !opts.some((o) => o.value === selectedTemplateName)) {
      opts.unshift({ value: selectedTemplateName, label: `${selectedTemplateName}  ·  ${t('webAi.offers.notInList')}` });
    }
    return opts;
  }, [templates, selectedTemplateName, t]);

  const instanceName = (id: string | null) => instances.find((i) => i.id === id)?.name;

  const { data: offers = [], isLoading } = useQuery<TemplateOffer[]>({
    queryKey: ['template-offers'],
    queryFn: () => api.get('/ai/template-offers'),
  });

  const saveMutation = useMutation({
    mutationFn: (f: FormState) => {
      const body = {
        whatsappInstanceId: f.whatsappInstanceId || null,
        templateName: f.templateName,
        title: f.title,
        brief: f.brief,
        productIds: f.productIds,
        isActive: f.isActive,
        validUntil: f.validUntil ? new Date(`${f.validUntil}T23:59:59`).toISOString() : null,
      };
      return f.id ? api.patch(`/ai/template-offers/${f.id}`, body) : api.post('/ai/template-offers', body);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['template-offers'] });
      setForm(null);
      notifications.show({ title: t('app.saved'), message: t('webAi.offers.saved'), color: 'success' });
    },
    onError: (err: any) =>
      notifications.show({ title: t('app.notSaved'), message: err?.message || t('app.tryAgain'), color: 'danger' }),
  });

  const toggleMutation = useMutation({
    mutationFn: (o: TemplateOffer) => api.patch(`/ai/template-offers/${o.id}`, { isActive: !o.isActive }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['template-offers'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/ai/template-offers/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['template-offers'] });
      notifications.show({ title: t('app.done'), message: t('webAi.offers.deleted'), color: 'success' });
    },
  });

  const openEdit = (o?: TemplateOffer) => {
    if (!o) {
      setForm({ ...EMPTY_FORM });
    } else {
      setForm({
        id: o.id,
        whatsappInstanceId: o.whatsappInstanceId || '',
        templateName: o.templateName,
        title: o.title,
        brief: o.brief,
        productIds: o.productIds,
        isActive: o.isActive,
        validUntil: o.validUntil ? o.validUntil.slice(0, 10) : '',
      });
    }
  };

  const canSave = !!form && !!form.templateName.trim() && !!form.title.trim() && !!form.brief.trim();

  return (
    <Stack gap="md">
      <Alert variant="light" color="info" icon={<IconInfoCircle size={16} />}>
        {t('webAi.offers.intro')}
      </Alert>

      <Group justify="space-between">
        <Text fw={600}>{t('webAi.offers.title')}</Text>
        <Button leftSection={<IconPlus size={16} />} onClick={() => openEdit()}>
          {t('webAi.offers.new')}
        </Button>
      </Group>

      {isLoading && <Text c="dimmed">{t('app.loading')}</Text>}
      {!isLoading && offers.length === 0 && (
        <Text c="dimmed">{t('webAi.offers.empty')}</Text>
      )}

      {offers.map((o) => (
        <Card key={o.id} withBorder radius="md" padding="md">
          <Group justify="space-between" align="flex-start" wrap="nowrap">
            <Stack gap={4} style={{ minWidth: 0 }}>
              <Group gap="xs">
                <Text fw={600}>{o.title}</Text>
                <Badge variant="light">{o.templateName}</Badge>
                {!o.isActive && <Badge color="neutral">{t('webAi.pricing.inactive')}</Badge>}
                {isExpired(o) && <Badge color="warning">{t('webAi.offers.expired')}</Badge>}
                <Badge variant="outline" color="neutral">
                  {o.whatsappInstanceId ? instanceName(o.whatsappInstanceId) || t('webAi.offers.oneNumber') : t('webAi.offers.allNumbers')}
                </Badge>
              </Group>
              <Text size="sm" c="dimmed" lineClamp={2}>
                {o.brief}
              </Text>
              <Group gap={6}>
                {o.products.length === 0 ? (
                  <Text size="xs" c="dimmed">
                    {t('webAi.offers.noProducts')}
                  </Text>
                ) : (
                  o.products.map((p) => (
                    <Badge key={p.id} size="sm" variant="dot" color={p.available ? 'primary' : 'danger'}>
                      {p.name}
                      {p.available ? '' : ` ${t('webAi.offers.unavailable')}`}
                    </Badge>
                  ))
                )}
              </Group>
              {o.validUntil && (
                <Text size="xs" c="dimmed">
                  {t('webAi.offers.validUntilDate', { date: o.validUntil.slice(0, 10) })}
                </Text>
              )}
            </Stack>
            <Group gap="xs" wrap="nowrap">
              <Switch
                checked={o.isActive}
                onChange={() => toggleMutation.mutate(o)}
                aria-label={o.isActive ? t('webAi.offers.deactivate') : t('webAi.offers.activate')}
              />
              <ActionIcon variant="subtle" onClick={() => openEdit(o)} aria-label={t('webAi.offers.edit')}>
                <IconEdit size={18} />
              </ActionIcon>
              <ActionIcon
                variant="subtle"
                color="danger"
                aria-label={t('webAi.offers.delete')}
                onClick={async () => {
                  if (await askConfirm(t('webAi.offers.confirmDelete', { title: o.title }), { danger: true })) deleteMutation.mutate(o.id);
                }}
              >
                <IconTrash size={18} />
              </ActionIcon>
            </Group>
          </Group>
        </Card>
      ))}

      <Modal
        opened={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? t('webAi.offers.editTitle') : t('webAi.offers.newTitle')}
        size="xl"
      >
        {form && (
          <Stack gap="sm">
            <Select
              label={t('webAi.offers.number')}
              description={t('webAi.offers.numberHint')}
              data={[{ value: '', label: t('webAi.offers.allNumbers') }, ...instances.map((i) => ({ value: i.id, label: i.name }))]}
              value={form.whatsappInstanceId}
              onChange={(v) => setForm({ ...form, whatsappInstanceId: v || '', templateName: '' })}
              allowDeselect={false}
              comboboxProps={{ withinPortal: true }}
            />
            {templatesFailed || (!loadingTemplates && instances.length === 0) ? (
              <TextInput
                label={t('webAi.offers.templateName')}
                description={t('webAi.offers.templateNameHint')}
                required
                value={form.templateName}
                onChange={(e) => setForm({ ...form, templateName: e.currentTarget.value })}
              />
            ) : (
              <Select
                label={t('webAi.offers.template')}
                description={t('webAi.offers.templateHint')}
                placeholder={loadingTemplates ? t('webAi.offers.loadingTemplates') : t('webAi.offers.selectTemplate')}
                required
                searchable
                data={templateOptions}
                value={form.templateName || null}
                onChange={(v) => setForm({ ...form, templateName: v || '' })}
                disabled={loadingTemplates && templateOptions.length === 0}
                nothingFoundMessage={t('webAi.offers.noMatch')}
                comboboxProps={{ withinPortal: true }}
              />
            )}
            <TextInput
              label={t('webAi.offers.offerTitle')}
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.currentTarget.value })}
            />
            <Textarea
              label={t('webAi.offers.brief')}
              description={t('webAi.offers.briefHint')}
              required
              autosize
              minRows={6}
              maxRows={18}
              value={form.brief}
              onChange={(e) => setForm({ ...form, brief: e.currentTarget.value })}
            />
            <PreferredProductsPicker
              value={form.productIds}
              onChange={(ids) => setForm({ ...form, productIds: ids })}
            />
            <TextInput
              type="date"
              label={t('webAi.offers.validUntil')}
              description={t('webAi.offers.validUntilHint')}
              value={form.validUntil}
              onChange={(e) => setForm({ ...form, validUntil: e.currentTarget.value })}
            />
            <Switch
              label={t('webAi.pricing.active')}
              checked={form.isActive}
              onChange={(e) => setForm({ ...form, isActive: e.currentTarget.checked })}
            />
            <Group justify="flex-end" mt="sm">
              <Button variant="default" onClick={() => setForm(null)}>
                {t('app.cancel')}
              </Button>
              <Button disabled={!canSave} loading={saveMutation.isPending} onClick={() => saveMutation.mutate(form)}>
                {t('webAi.offers.save')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
