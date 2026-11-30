'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Checkbox,
  Group,
  Image as MantineImage,
  Loader,
  Modal,
  NumberInput,
  ScrollArea,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconSearch } from '@tabler/icons-react';
import api from '@/utils/api';
import { nativeDateProps } from '@/utils/native-date-input';
import { useLeadSources } from '@/hooks/useLeadSources';
import {
  LeadIntelligenceFilters,
  type AiFilterSpec,
} from '@/components/leads/LeadIntelligenceFilters';
import {
  CAMPAIGN_GAP_UNIT_OPTIONS,
  campaignGapUnitLabel,
  campaignGapToMinutes,
  convertCampaignGapAmount,
  gapAmountBounds,
  splitCampaignGap,
  type CampaignGapUnit,
} from './campaign-gap';
import { useT } from '@/i18n/app';

export type CampaignLeadQuery = {
  search?: string;
  stageId?: string;
  assignedUserId?: string;
  instanceId?: string;
  startDate?: string;
  endDate?: string;
  tag?: string;
  priority?: string;
  segmentId?: string;
  engagementStatusId?: string;
  intentId?: string;
  nurtureDeliveryState?: string;
  metaAdId?: string;
  metaCampaignId?: string;
  metaMatched?: string;
  hasBudget?: string;
  productId?: string;
  leadType?: string;
  phoneCountryCode?: string;
  filters?: string;
  customerSilentMinDays?: string;
};

export type FollowupCampaign = {
  id: string;
  name: string;
  isActive: boolean;
  priority: number;
  leadQuery: CampaignLeadQuery;
  filterSpec: AiFilterSpec | null;
  productSource: 'products' | 'category';
  productIds: string[];
  categoryId: string | null;
  matching?: number;
  stats?: {
    scheduled: number;
    sent: number;
    failed: number;
    replied: number;
  };
  byInstance?: Array<{
    instanceId: string | null;
    instanceName: string;
    leads: number;
    queued: number;
    sent: number;
    failed: number;
  }>;
  kickoffInProgress?: boolean;
  maxFollowupsPerLead?: number;
  gapMinutes?: number;
  /** 'email' sends an Email Marketing template instead of a WhatsApp follow-up. */
  channel?: 'whatsapp' | 'email';
  emailTemplateId?: string | null;
  byRound?: Array<{
    followupsSent: number;
    leads: number;
  }>;
};

type ProductRow = {
  id: string;
  name: string;
  images?: string[] | null;
  categoryName?: string | null;
};

function compactLeadQuery(q: CampaignLeadQuery): CampaignLeadQuery {
  const out: CampaignLeadQuery = {};
  (Object.keys(q) as (keyof CampaignLeadQuery)[]).forEach((key) => {
    const val = q[key];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      (out as any)[key] = val;
    }
  });
  return out;
}

export function FollowupCampaignModal({
  opened,
  onClose,
  campaign,
  initialLeadQuery,
  initialFilterSpec,
}: {
  opened: boolean;
  onClose: () => void;
  campaign?: FollowupCampaign | null;
  initialLeadQuery?: CampaignLeadQuery;
  initialFilterSpec?: AiFilterSpec | null;
}) {
  const queryClient = useQueryClient();
  const { t } = useT();

  const [name, setName] = useState('');
  const [priority, setPriority] = useState<number | string>(0);
  const [isActive, setIsActive] = useState(true);
  const [search, setSearch] = useState('');
  const [stageId, setStageId] = useState<string | null>(null);
  const [assignedUserId, setAssignedUserId] = useState<string | null>(null);
  const [instanceId, setInstanceId] = useState<string | null>(null);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [aiFilterSpec, setAiFilterSpec] = useState<AiFilterSpec | null>(null);
  const [productSource, setProductSource] = useState<'products' | 'category'>(
    'products',
  );
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [productSearch, setProductSearch] = useState('');
  const [extraLeadQuery, setExtraLeadQuery] = useState<CampaignLeadQuery>({});
  const [maxFollowupsPerLead, setMaxFollowupsPerLead] = useState<number | string>(
    1,
  );
  const [gapAmount, setGapAmount] = useState<number | string>(90);
  const [gapUnit, setGapUnit] = useState<CampaignGapUnit>('minutes');
  const [channel, setChannel] = useState<'whatsapp' | 'email'>('whatsapp');
  const [emailTemplateId, setEmailTemplateId] = useState<string | null>(null);
  const { data: emailTemplates = [] } = useQuery<Array<{ id: string; name: string }>>({
    queryKey: ['email-templates'],
    queryFn: () => api.get('/v1/email-marketing/templates'),
    enabled: opened && channel === 'email',
  });

  useEffect(() => {
    if (!opened) return;
    const src = campaign?.leadQuery || initialLeadQuery || {};
    setName(campaign?.name || '');
    setPriority(campaign?.priority ?? 0);
    setIsActive(campaign ? campaign.isActive : true);
    setSearch(src.search || '');
    setStageId(src.stageId || null);
    setAssignedUserId(src.assignedUserId || null);
    setInstanceId(src.instanceId || null);
    setStartDate(src.startDate ? src.startDate.slice(0, 16) : '');
    setEndDate(src.endDate ? src.endDate.slice(0, 16) : '');
    setAiFilterSpec(campaign?.filterSpec || initialFilterSpec || null);
    setProductSource(campaign?.productSource || 'products');
    setSelectedProductIds(campaign?.productIds || []);
    setCategoryId(campaign?.categoryId || null);
    setProductSearch('');
    setMaxFollowupsPerLead(campaign?.maxFollowupsPerLead ?? 1);
    const split = splitCampaignGap(campaign?.gapMinutes ?? 90);
    setGapAmount(split.amount);
    setGapUnit(split.unit);
    setChannel(campaign?.channel === 'email' ? 'email' : 'whatsapp');
    setEmailTemplateId(campaign?.emailTemplateId || null);
    const {
      search: _s,
      stageId: _st,
      assignedUserId: _a,
      instanceId: _i,
      startDate: _from,
      endDate: _to,
      ...rest
    } = src;
    setExtraLeadQuery(compactLeadQuery(rest));
  }, [opened, campaign, initialLeadQuery, initialFilterSpec]);

  const leadQuery = useMemo(
    () =>
      compactLeadQuery({
        ...extraLeadQuery,
        search: search.trim() || undefined,
        stageId: stageId || undefined,
        assignedUserId: assignedUserId || undefined,
        instanceId: instanceId || undefined,
        startDate: startDate ? new Date(startDate).toISOString() : undefined,
        endDate: endDate ? new Date(endDate).toISOString() : undefined,
      }),
    [
      extraLeadQuery,
      search,
      stageId,
      assignedUserId,
      instanceId,
      startDate,
      endDate,
    ],
  );

  const { data: preview } = useQuery<{ total: number }>({
    queryKey: ['followup-campaign-preview', leadQuery, aiFilterSpec],
    queryFn: () =>
      api.post('/v1/followups/campaigns/preview-query', {
        leadQuery,
        filterSpec: aiFilterSpec,
      }),
    enabled: opened,
    staleTime: 10_000,
  });

  const { data: stages = [] } = useQuery<any[]>({
    queryKey: ['leadStages'],
    queryFn: () => api.get('/lead-stages'),
    enabled: opened,
  });

  const { data: teamUsers = [] } = useQuery<any[]>({
    queryKey: ['usersList'],
    queryFn: () => api.get('/auth/users'),
    enabled: opened,
  });

  // Lead Source options come from data (GET /leads/sources) — never hardcoded.
  const { items: leadSourceItems } = useLeadSources();

  const { data: categories = [] } = useQuery<any[]>({
    queryKey: ['categories'],
    queryFn: () => api.get('/categories'),
    enabled: opened,
  });

  const { data: productsData, isLoading: productsLoading } = useQuery<{
    items: ProductRow[];
  }>({
    queryKey: ['campaign-products', productSearch],
    queryFn: () =>
      api.get('/products', {
        page: 1,
        limit: 50,
        isActive: true,
        ...(productSearch.trim() ? { search: productSearch.trim() } : {}),
      }),
    enabled: opened && productSource === 'products',
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: name.trim(),
        isActive,
        priority: typeof priority === 'number' ? priority : Number(priority) || 0,
        leadQuery,
        filterSpec: aiFilterSpec,
        productSource,
        productIds: productSource === 'products' ? selectedProductIds : [],
        categoryId: productSource === 'category' ? categoryId : null,
        maxFollowupsPerLead:
          typeof maxFollowupsPerLead === 'number'
            ? maxFollowupsPerLead
            : Number(maxFollowupsPerLead) || 1,
        gapMinutes: campaignGapToMinutes(gapAmount, gapUnit),
        channel,
        emailTemplateId: channel === 'email' ? emailTemplateId : null,
      };
      if (campaign?.id) {
        return api.put(`/v1/followups/campaigns/${campaign.id}`, payload);
      }
      return api.post('/v1/followups/campaigns', payload);
    },
    onSuccess: (res: any) => {
      notifications.show({
        color: 'success',
        title: campaign ? t('webWork.fu.campaignUpdated') : t('webWork.fu.campaignCreated'),
        message: campaign
          ? t('app.saved')
          : res?.kickoffStarted
            ? t('webWork.fu.savedQueueing')
            : t('app.saved'),
      });
      queryClient.invalidateQueries({ queryKey: ['followup-campaigns'] });
      onClose();
    },
    onError: (err: any) => {
      notifications.show({
        color: 'danger',
        title: t('webWork.fu.campaignSaveFailed'),
        message: err?.response?.data?.message || err?.message || t('app.failed'),
      });
    },
  });

  const toggleProduct = (id: string) => {
    setSelectedProductIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const products = productsData?.items || [];
  const instanceOptions = leadSourceItems.map((item) => ({
    value: item.id,
    label: item.label,
  }));
  // Keep an older saved value (e.g. bare "instagram") visible when editing.
  if (instanceId && !instanceOptions.some((o) => o.value === instanceId)) {
    instanceOptions.push({ value: instanceId, label: instanceId });
  }

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={campaign ? t('webWork.fu.editCampaign') : t('webWork.fu.newFuCampaign')}
      size="xl"
      radius="md"
    >
      <Stack gap="md">
        <Group grow>
          <TextInput
            label={t('webWork.fu.campaignName')}
            placeholder={t('webWork.fu.campaignNameHint')}
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            required
          />
          <NumberInput
            label={t('webWork.fu.priority')}
            description={t('webWork.fu.priorityHint')}
            min={0}
            max={1000}
            value={priority}
            onChange={setPriority}
          />
        </Group>
        <Checkbox
          label={t('webWork.fu.activeLabel')}
          checked={isActive}
          onChange={(e) => setIsActive(e.currentTarget.checked)}
        />
        <Group grow align="flex-start">
          <NumberInput
            label={t('webWork.fu.perLeadLabel')}
            description={t('webWork.fu.perLeadHint')}
            min={1}
            max={20}
            value={maxFollowupsPerLead}
            onChange={setMaxFollowupsPerLead}
          />
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t('webWork.fu.gapLabel')}
            </Text>
            <Group gap="xs" align="flex-start" wrap="nowrap">
              <NumberInput
                aria-label={t('webWork.fu.gapAmount')}
                min={gapAmountBounds(gapUnit).min}
                max={gapAmountBounds(gapUnit).max}
                value={gapAmount}
                onChange={setGapAmount}
                style={{ flex: 1 }}
              />
              <Select
                aria-label={t('webWork.fu.gapUnit')}
                data={CAMPAIGN_GAP_UNIT_OPTIONS.map((item) => ({
                  value: item.value,
                  label: campaignGapUnitLabel(item.value, t),
                }))}
                value={gapUnit}
                onChange={(value) => {
                  const next = (value as CampaignGapUnit) || 'hours';
                  if (next === gapUnit) return;
                  setGapAmount(convertCampaignGapAmount(gapAmount, gapUnit, next));
                  setGapUnit(next);
                }}
                allowDeselect={false}
                w={140}
                comboboxProps={{ withinPortal: true }}
              />
            </Group>
            <Text size="xs" c="dimmed">
              {t('webWork.fu.gapHint')}
            </Text>
          </Stack>
        </Group>

        <Text size="sm" fw={600}>
          {t('webWork.fu.leadFilters')}
        </Text>
        <Text size="xs" c="dimmed">
          {t('webWork.fu.leadFiltersHint')}
        </Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <TextInput
            label={t('app.search')}
            placeholder={t('webWork.fu.searchLeadHint')}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
          <Select
            label={t('webWork.fu.stage')}
            placeholder={t('webWork.fu.allStages')}
            data={(stages || []).map((s: any) => ({
              value: s.id,
              label: s.name,
            }))}
            value={stageId}
            onChange={setStageId}
            clearable
            searchable
          />
          <Select
            label={t('webWork.fu.assignedAgent')}
            placeholder={t('webWork.fu.allAgents')}
            data={[
              { value: 'unassigned', label: t('webWork.fu.unassigned') },
              ...(Array.isArray(teamUsers) ? teamUsers : []).map((u: any) => ({
                value: u.id,
                label: u.name || u.email,
              })),
            ]}
            value={assignedUserId}
            onChange={setAssignedUserId}
            clearable
            searchable
          />
          <Select
            label={t('webWork.fu.leadSource')}
            placeholder={t('webWork.fu.allSources')}
            data={instanceOptions}
            value={instanceId}
            onChange={setInstanceId}
            clearable
            searchable
          />
          <TextInput
            {...nativeDateProps('datetime-local')}
            label={t('webWork.fu.from')}
            value={startDate}
            onChange={(e) => setStartDate(e.currentTarget.value)}
          />
          <TextInput
            {...nativeDateProps('datetime-local')}
            label={t('webWork.fu.to')}
            value={endDate}
            onChange={(e) => setEndDate(e.currentTarget.value)}
          />
        </SimpleGrid>

        <LeadIntelligenceFilters
          aiFilterSpec={aiFilterSpec}
          onChange={setAiFilterSpec}
          matchedResultTotal={preview?.total}
          subjectLabel="leads"
        />

        <Alert color="primary" variant="light">
          <Text fw={700} size="sm">
            {t('webWork.fu.audienceCount', { n: preview?.total ?? 0 })}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webWork.fu.audienceHint')}
            {Object.keys(extraLeadQuery).length > 0
              ? ` ${t('webWork.fu.audienceExtra')}`
              : ''}
          </Text>
        </Alert>

        <Text size="sm" fw={600}>
          {t('webEmailMarketing.followup.sendBy')}
        </Text>
        <SegmentedControl
          value={channel}
          onChange={(v) => setChannel(v as 'whatsapp' | 'email')}
          data={[
            { value: 'whatsapp', label: t('webEmailMarketing.followup.whatsapp') },
            { value: 'email', label: t('webEmailMarketing.followup.email') },
          ]}
        />
        {channel === 'email' && (
          <Stack gap={4}>
            <Select
              label={t('webEmailMarketing.followup.template')}
              placeholder={t('webEmailMarketing.followup.pickTemplate')}
              data={emailTemplates.map((tpl) => ({ value: tpl.id, label: tpl.name }))}
              value={emailTemplateId}
              onChange={setEmailTemplateId}
              nothingFoundMessage={t('webEmailMarketing.templates.emptyTitle')}
              searchable
              required
            />
            <Text size="xs" c="dimmed">{t('webEmailMarketing.followup.help')}</Text>
          </Stack>
        )}

        {channel === 'whatsapp' && (<>
        <Text size="sm" fw={600}>
          {t('webWork.fu.productsToShare')}
        </Text>
        <SegmentedControl
          value={productSource}
          onChange={(v) => setProductSource(v as 'products' | 'category')}
          data={[
            { value: 'products', label: t('webWork.fu.specificProducts') },
            { value: 'category', label: t('webWork.fu.productCategory') },
          ]}
        />

        {productSource === 'category' ? (
          <Select
            label={t('webWork.fu.category')}
            placeholder={t('webWork.fu.pickCategory')}
            data={(categories || []).map((c: any) => ({
              value: c.id,
              label: c.name,
            }))}
            value={categoryId}
            onChange={setCategoryId}
            searchable
            required
          />
        ) : (
          <Stack gap="xs">
            <TextInput
              placeholder={t('webWork.fu.searchCatalog')}
              leftSection={<IconSearch size={14} />}
              value={productSearch}
              onChange={(e) => setProductSearch(e.currentTarget.value)}
            />
            <Text size="xs" c="dimmed">
              {t('webWork.fu.nSelected', { n: selectedProductIds.length })}
            </Text>
            {productsLoading ? (
              <Loader size="sm" />
            ) : (
              <ScrollArea h={220}>
                <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="xs">
                  {products.map((p) => {
                    const checked = selectedProductIds.includes(p.id);
                    const img = Array.isArray(p.images) ? p.images[0] : null;
                    return (
                      <UnstyledButton
                        key={p.id}
                        onClick={() => toggleProduct(p.id)}
                        style={{
                          border: `1px solid ${checked ? 'var(--mantine-color-primary-5)' : 'var(--color-border-default)'}`,
                          borderRadius: 8,
                          padding: 8,
                          background: checked
                            ? 'var(--mantine-color-primary-light)'
                            : 'var(--color-bg-card)',
                        }}
                      >
                        {img ? (
                          <MantineImage
                            src={img}
                            h={72}
                            radius="sm"
                            fit="cover"
                            alt={p.name}
                          />
                        ) : (
                          <Text size="xs" c="dimmed" ta="center" py="md">
                            {t('webWork.fu.noPhoto')}
                          </Text>
                        )}
                        <Text size="xs" lineClamp={2} mt={6}>
                          {p.name}
                        </Text>
                      </UnstyledButton>
                    );
                  })}
                </SimpleGrid>
              </ScrollArea>
            )}
          </Stack>
        )}
        </>)}

        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button
            loading={saveMutation.isPending}
            disabled={
              !name.trim() ||
              (channel === 'email' && !emailTemplateId) ||
              (channel === 'whatsapp' && productSource === 'products' && selectedProductIds.length === 0) ||
              (channel === 'whatsapp' && productSource === 'category' && !categoryId)
            }
            onClick={() => saveMutation.mutate()}
          >
            {campaign ? t('app.save') : t('webWork.fu.saveAndStart')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
