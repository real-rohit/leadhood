'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Group,
  Modal,
  MultiSelect,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { IconTrash, IconX } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import analyticsService from '@/services/analytics.service';
import { useTagCatalog } from '@/components/tags/TagPicker';
import { ESCALATION_CATEGORY_LABELS } from '@/types/escalation';
import { formatCallingCodeLabel } from '@/utils/phone-country';
import { nativeDateProps } from '@/utils/native-date-input';
import { useLeadSources, type LeadSourceItem } from '@/hooks/useLeadSources';
import { appText, useT, type AppKey, type AppT } from '@/i18n/app';

export type InboxChannelInstance = {
  id?: string;
  providerInstanceId?: string;
  name?: string | null;
  phoneNumber?: string | null;
  username?: string | null;
};

/** One Lead Field (city, state, country, …) filter — same shape the leads page sends. */
export type InboxLeadFieldFilter = {
  field: string;
  label: string;
  source: string;
  op: 'eq' | 'contains';
  aliases?: string[];
  values: string[];
};

export type InboxFilterValues = {
  /** Empty = all; values are user ids or `unassigned` */
  assigned: string[];
  /** Empty = all */
  aiStatus: string[];
  /** Empty = all */
  escalationCategory: string[];
  /** Empty = all; ids from GET /leads/sources (sent as originInstanceId CSV) */
  leadSource: string[];
  currentChannel: string;
  segment: string;
  /** Empty = all; calling codes or `__na__` */
  phoneCountryCode: string[];
  /** Empty = all; city keys from facets.byCity or `__na__` (sent as city CSV) */
  city: string[];
  /** Empty = all; e.g. crm_incoming, incoming */
  callBucket: string[];
  /** Empty = all; Operations Form ids (forms with a phone question linked to leads) */
  filledForms: string[];
  messagesAfter: string;
  /** Lead's next follow-up: today | overdue | due (today + overdue) | later | none; '' = any */
  followupDue: string;
  sort: string;
  /** Chat tags (any match) */
  tags: string[];
  /** Lead stage ids */
  stages: string[];
  leadFields: InboxLeadFieldFilter[];
};

/** Query params for the tag / stage / Lead Field filters (GET /inbox/conversations + facets). */
export function inboxLeadFilterParams(v: Pick<InboxFilterValues, 'tags' | 'stages' | 'leadFields'>) {
  const params: Record<string, string> = {};
  if (v.tags.length) params.label = v.tags.join(',');
  if (v.stages.length) params.stageId = v.stages.join(',');
  const filters = v.leadFields
    .filter((f) => f.values.length)
    .map((f) =>
      f.values.length === 1
        ? { field: f.field, source: f.source, op: f.op, value: f.values[0], aliases: f.aliases }
        : { field: f.field, source: f.source, op: 'in', value: f.values, aliases: f.aliases },
    );
  if (filters.length) params.filters = JSON.stringify({ filters, logic: 'AND' });
  return params;
}

/** Inbox follow-up date filter values; `due` = today + overdue (the day's call list). */
const FOLLOWUP_DUE_IDS = ['due', 'today', 'overdue', 'later', 'none'] as const;
type FollowupDueId = (typeof FOLLOWUP_DUE_IDS)[number];

export const DEFAULT_INBOX_FILTERS: InboxFilterValues = {
  assigned: [],
  aiStatus: [],
  escalationCategory: [],
  leadSource: [],
  currentChannel: 'all',
  segment: 'all',
  phoneCountryCode: [],
  city: [],
  callBucket: [],
  filledForms: [],
  messagesAfter: '',
  followupDue: '',
  sort: 'human',
  tags: [],
  stages: [],
  leadFields: [],
};

export type InboxFacets = {
  all?: number;
  byStatus?: Record<string, number>;
  newAssigned?: number;
  byAiStatus?: Record<string, number>;
  byEscalation?: Record<string, number>;
  byPhoneCountry?: Record<string, number>;
  /** Top cities of the chat's lead: value = filter key, label = display name */
  byCity?: { value: string; label: string; count: number }[];
  cityMissing?: number;
  byAssignee?: Record<string, number>;
  bySegment?: Record<string, number>;
  bySource?: Record<string, number>;
  byWhatsappInstance?: Record<string, number>;
  byCallBucket?: Record<string, number>;
  withVisits?: number;
  /** Forms linked to leads, with how many chats filled each. */
  byFilledForm?: { formId: string; name: string; isVisitForm: boolean; count: number }[];
};

export type InboxFilterChip = {
  key: keyof InboxFilterValues;
  label: string;
  /** For multi-select chips: clear only this value */
  value?: string;
  color?: string;
};

const FILTER_CHIP_COLORS: Record<keyof InboxFilterValues, string> = {
  assigned: 'primary',
  aiStatus: 'primary',
  escalationCategory: 'warning',
  leadSource: 'primary',
  currentChannel: 'info',
  segment: 'primary',
  phoneCountryCode: 'info',
  city: 'info',
  callBucket: 'success',
  filledForms: 'success',
  messagesAfter: 'neutral',
  followupDue: 'warning',
  sort: 'neutral',
  tags: 'highlight',
  stages: 'primary',
  leadFields: 'primary',
};

type TeamMemberOption = { id: string; name: string };
type SegmentOption = { id: string; label: string; slug?: string };
type StageOption = { id: string; name: string };

const AI_STATUS_LABELS: Record<string, AppKey> = {
  active: 'webWork.inboxUi.aiActive',
  paused_by_human: 'webWork.inboxUi.aiPausedByAgent',
  paused_by_system: 'webWork.inboxUi.aiNeedsAttention',
};

const CALL_BUCKET_LABELS: Record<string, AppKey> = {
  incoming: 'webWork.inboxUi.callIncomingAny',
  outgoing: 'webWork.inboxUi.callOutgoingAny',
  crm_incoming: 'webWork.inboxUi.callCrmIncoming',
  crm_outgoing: 'webWork.inboxUi.callCrmOutgoing',
  non_crm_incoming: 'webWork.inboxUi.callNonCrmIncoming',
  non_crm_outgoing: 'webWork.inboxUi.callNonCrmOutgoing',
};

const englishT: AppT = (key, params) => appText('english', key, params);

const FILTER_COMBO_PROPS = { withinPortal: true };

function withCount(label: string, count?: number): string {
  if (count == null || Number.isNaN(count)) return label;
  return `${label} (${count})`;
}

/** Always write a number once facets have loaded, including 0. */
function withFacetCount(
  label: string,
  count: number | undefined,
  loaded: boolean,
): string {
  if (!loaded) return label;
  return `${label} (${count ?? 0})`;
}

function instanceLabel(
  inst: InboxChannelInstance,
  prefix: 'WA' | 'IG' | 'FB',
): string {
  const name =
    inst.name || inst.phoneNumber || inst.username || inst.providerInstanceId || inst.id;
  return `${prefix}: ${name}`;
}

const CITY_NOT_KNOWN = '__na__';

function cityLabel(t: AppT, value: string, cities?: { value: string; label: string }[]): string {
  if (value === CITY_NOT_KNOWN) return t('webWork.inboxUi.notKnown');
  return (
    cities?.find((c) => c.value === value)?.label ??
    value.replace(/\b\w/g, (ch) => ch.toUpperCase())
  );
}

function formatMessagesAfter(value: string, locale?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(locale);
}

export function countActiveInboxFilters(
  values: InboxFilterValues,
  showAssignee: boolean,
): number {
  let count = 0;
  if (showAssignee && values.assigned.length > 0) count += 1;
  if (values.aiStatus.length > 0) count += 1;
  if (values.escalationCategory.length > 0) count += 1;
  if (values.leadSource.length > 0) count += 1;
  if (values.currentChannel !== 'all') count += 1;
  if (values.segment !== 'all') count += 1;
  if (values.phoneCountryCode.length > 0) count += 1;
  if (values.city.length > 0) count += 1;
  if (values.callBucket.length > 0) count += 1;
  if (values.filledForms.length > 0) count += 1;
  if (values.messagesAfter) count += 1;
  if (values.followupDue) count += 1;
  if (values.sort && values.sort !== 'human') count += 1;
  if (values.tags.length > 0) count += 1;
  if (values.stages.length > 0) count += 1;
  count += values.leadFields.filter((f) => f.values.length > 0).length;
  return count;
}

export function getInboxFilterChips(
  values: InboxFilterValues,
  ctx: {
    showAssignee: boolean;
    teamMembers: TeamMemberOption[];
    whatsappInstances: InboxChannelInstance[];
    instagramInstances: InboxChannelInstance[];
    messengerInstances: InboxChannelInstance[];
    nurtureSegments: SegmentOption[];
    leadStages?: StageOption[];
    leadSources?: LeadSourceItem[];
    cities?: { value: string; label: string }[];
    filledForms?: { formId: string; name: string }[];
    /** Reader's `t()` from useT(); English when left out. */
    t?: AppT;
    locale?: string;
  },
): InboxFilterChip[] {
  const t = ctx.t ?? englishT;
  const chips: InboxFilterChip[] = [];
  const waValue = (inst: InboxChannelInstance) =>
    inst.providerInstanceId || inst.id || '';
  const idValue = (inst: InboxChannelInstance) => inst.id || '';

  if (ctx.showAssignee) {
    for (const id of values.assigned) {
      chips.push({
        key: 'assigned',
        value: id,
        label:
          id === 'unassigned'
            ? t('webWork.inboxUi.unassigned')
            : ctx.teamMembers.find((m) => m.id === id)?.name || t('webWork.inboxUi.assignee'),
      });
    }
  }
  for (const status of values.aiStatus) {
    chips.push({
      key: 'aiStatus',
      value: status,
      label: AI_STATUS_LABELS[status] ? t(AI_STATUS_LABELS[status]) : status,
    });
  }
  for (const cat of values.escalationCategory) {
    chips.push({
      key: 'escalationCategory',
      value: cat,
      label:
        ESCALATION_CATEGORY_LABELS[
          cat as keyof typeof ESCALATION_CATEGORY_LABELS
        ] || cat,
    });
  }
  const namedInstance = (
    value: string,
  ): { inst: InboxChannelInstance; prefix: 'WA' | 'IG' | 'FB' } | null => {
    const wa = ctx.whatsappInstances.find((i) => waValue(i) === value);
    if (wa) return { inst: wa, prefix: 'WA' };
    const ig = ctx.instagramInstances.find((i) => idValue(i) === value);
    if (ig) return { inst: ig, prefix: 'IG' };
    const fb = ctx.messengerInstances.find((i) => idValue(i) === value);
    if (fb) return { inst: fb, prefix: 'FB' };
    return null;
  };

  for (const source of values.leadSource) {
    const match = namedInstance(source);
    chips.push({
      key: 'leadSource',
      value: source,
      label:
        ctx.leadSources?.find((s) => s.id === source)?.label ??
        (match ? instanceLabel(match.inst, match.prefix) : source),
    });
  }
  if (values.currentChannel !== 'all') {
    const match = namedInstance(values.currentChannel);
    const channelLabel =
      values.currentChannel === 'whatsapp'
        ? 'WhatsApp'
        : values.currentChannel === 'instagram'
          ? 'Instagram'
          : values.currentChannel === 'messenger'
            ? 'Messenger'
            : match
              ? instanceLabel(match.inst, match.prefix)
              : values.currentChannel;
    chips.push({ key: 'currentChannel', label: channelLabel });
  }
  if (values.segment !== 'all') {
    const segment = ctx.nurtureSegments.find((s) => s.id === values.segment);
    chips.push({
      key: 'segment',
      label: segment?.label || segment?.slug || t('webWork.inboxUi.segment'),
    });
  }
  for (const code of values.phoneCountryCode) {
    chips.push({
      key: 'phoneCountryCode',
      value: code,
      label: formatCallingCodeLabel(code),
    });
  }
  for (const city of values.city) {
    chips.push({
      key: 'city',
      value: city,
      label: t('webWork.inboxUi.chipCity', { city: cityLabel(t, city, ctx.cities) }),
    });
  }
  for (const bucket of values.callBucket) {
    chips.push({
      key: 'callBucket',
      value: bucket,
      label: CALL_BUCKET_LABELS[bucket] ? t(CALL_BUCKET_LABELS[bucket]) : bucket,
    });
  }
  for (const formId of values.filledForms) {
    const form = ctx.filledForms?.find((f) => f.formId === formId);
    chips.push({ key: 'filledForms', value: formId, label: t('webWork.inboxUi.chipFilled', { form: form?.name || t('webWork.inboxUi.form') }) });
  }
  if (values.messagesAfter) {
    chips.push({
      key: 'messagesAfter',
      label: t('webWork.inboxUi.chipAfter', { time: formatMessagesAfter(values.messagesAfter, ctx.locale) }),
    });
  }
  if (values.followupDue) {
    chips.push({
      key: 'followupDue',
      label: t(`webWork.inboxUi.followupDueChip_${values.followupDue as FollowupDueId}`),
    });
  }
  if (values.sort && values.sort !== 'human') {
    chips.push({
      key: 'sort',
      label: t('webWork.inboxUi.sortAll'),
    });
  }
  for (const tag of values.tags) {
    chips.push({ key: 'tags', value: tag, label: t('webWork.inboxUi.chipTag', { tag }) });
  }
  for (const id of values.stages) {
    chips.push({
      key: 'stages',
      value: id,
      label: ctx.leadStages?.find((s) => s.id === id)?.name || t('webWork.inboxUi.stage'),
    });
  }
  for (const f of values.leadFields) {
    for (const v of f.values) {
      chips.push({ key: 'leadFields', value: `${f.field}\u0000${v}`, label: `${f.label}: ${v}` });
    }
  }
  return chips;
}

/** Remove one chip's value (multi-value keys) — Lead Field chips carry "field\0value". */
export function clearInboxFilterChip(
  values: InboxFilterValues,
  key: keyof InboxFilterValues,
  value?: string,
): InboxFilterValues {
  if (key === 'leadFields' && value != null) {
    const [field, v] = value.split('\u0000');
    return {
      ...values,
      leadFields: values.leadFields
        .map((f) => (f.field === field ? { ...f, values: f.values.filter((x) => x !== v) } : f))
        .filter((f) => f.values.length > 0),
    };
  }
  const current = values[key];
  if (value != null && Array.isArray(current)) {
    return { ...values, [key]: (current as string[]).filter((v) => v !== value) };
  }
  return { ...values, [key]: DEFAULT_INBOX_FILTERS[key] };
}

export function InboxFiltersModal({
  opened,
  onClose,
  onApply,
  values,
  showAssignee,
  isMobile,
  teamMembers,
  whatsappInstances,
  instagramInstances,
  messengerInstances,
  nurtureSegments,
  leadStages = [],
  facets,
}: {
  opened: boolean;
  onClose: () => void;
  onApply: (next: InboxFilterValues) => void;
  values: InboxFilterValues;
  showAssignee: boolean;
  isMobile?: boolean;
  teamMembers: TeamMemberOption[];
  whatsappInstances: InboxChannelInstance[];
  instagramInstances: InboxChannelInstance[];
  messengerInstances: InboxChannelInstance[];
  nurtureSegments: SegmentOption[];
  leadStages?: StageOption[];
  facets?: InboxFacets | null;
}) {
  const { t } = useT();
  const [draft, setDraft] = useState<InboxFilterValues>(values);
  const { data: tagCatalog = [] } = useTagCatalog();
  // Lead Fields with their values + counts — the same widgets the leads page filters on.
  const { data: insights } = useQuery({
    queryKey: ['leads-extraction-insights-full', 'inbox-filters'],
    queryFn: () => analyticsService.getLeadsExtractionInsights({ full: true }),
    enabled: opened,
    staleTime: 5 * 60 * 1000,
  });
  // City has its own chat-count filter below.
  const fieldWidgets = (insights?.widgets || []).filter(
    (w) => w.values?.length && w.role !== 'city',
  );
  const setFieldValues = (w: (typeof fieldWidgets)[number], picked: string[]) =>
    setDraft((prev) => {
      const rest = prev.leadFields.filter((f) => f.field !== w.fieldKey);
      return {
        ...prev,
        leadFields: picked.length
          ? [
              ...rest,
              {
                field: w.fieldKey,
                label: w.label,
                source: w.source,
                op: w.filterOp,
                aliases: w.aliases,
                values: picked,
              },
            ]
          : rest,
      };
    });

  useEffect(() => {
    if (opened) setDraft(values);
    // Snapshot applied filters only when the modal opens so parent re-renders
    // do not wipe in-progress draft changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const sourceLoaded = facets?.bySource != null;
  const segmentLoaded = facets?.bySegment != null;
  const assigneeLoaded = facets?.byAssignee != null;
  const waLoaded = facets?.byWhatsappInstance != null;
  const waAnyCount = waLoaded
    ? whatsappInstances.reduce((sum, inst) => {
        const id = inst.providerInstanceId || inst.id || '';
        return sum + (facets?.byWhatsappInstance?.[id] || 0);
      }, 0)
    : undefined;

  // Lead Source options come from data (GET /leads/sources) — never hardcoded.
  const { items: leadSourceItems } = useLeadSources();
  const leadSourceData = useMemo(
    () =>
      leadSourceItems.map((item) => {
        // Inbox facets count conversations per channel instance (+ IndiaMART);
        // Manual / Import have no conversation facet, so show no number there
        // (item.count is a lead count, not a chat count).
        const hasFacet =
          item.kind !== 'source' ||
          facets?.bySource?.[item.id] != null ||
          item.id === 'indiamart';
        return {
          value: item.id,
          label: hasFacet
            ? withFacetCount(item.label, facets?.bySource?.[item.id], sourceLoaded)
            : item.label,
        };
      }),
    [leadSourceItems, facets?.bySource, sourceLoaded],
  );

  const currentChannelData = useMemo(
    () => [
      { value: 'all', label: t('webWork.inboxUi.allChannels') },
      {
        value: 'whatsapp',
        label: withFacetCount(t('webWork.inboxUi.anyChannel', { channel: 'WhatsApp' }), waAnyCount, waLoaded),
      },
      { value: 'instagram', label: t('webWork.inboxUi.anyChannel', { channel: 'Instagram' }) },
      { value: 'messenger', label: t('webWork.inboxUi.anyChannel', { channel: 'Messenger' }) },
      ...whatsappInstances.map((inst) => {
        const id = inst.providerInstanceId || inst.id || '';
        return {
          value: id,
          label: withFacetCount(
            instanceLabel(inst, 'WA'),
            facets?.byWhatsappInstance?.[id],
            waLoaded,
          ),
        };
      }),
      ...instagramInstances.map((inst) => ({
        value: inst.id || '',
        label: instanceLabel(inst, 'IG'),
      })),
      ...messengerInstances.map((inst) => ({
        value: inst.id || '',
        label: instanceLabel(inst, 'FB'),
      })),
    ],
    [
      whatsappInstances,
      instagramInstances,
      messengerInstances,
      facets?.byWhatsappInstance,
      waAnyCount,
      waLoaded,
      t,
    ],
  );

  const phoneCountryData = useMemo(() => {
    const entries = Object.entries(facets?.byPhoneCountry || {});
    if (entries.length === 0) {
      return [
        { value: '91', label: formatCallingCodeLabel('91') },
        { value: '971', label: formatCallingCodeLabel('971') },
        { value: '1', label: formatCallingCodeLabel('1') },
        { value: '__na__', label: formatCallingCodeLabel('__na__') },
      ];
    }
    return entries
      .sort((a, b) => b[1] - a[1])
      .map(([key, count]) => ({
        value: key,
        label: withCount(formatCallingCodeLabel(key), count),
      }));
  }, [facets?.byPhoneCountry]);

  const cityLoaded = facets?.byCity != null;
  const cityData = useMemo(() => {
    const options = (facets?.byCity || []).map((c) => ({
      value: c.value,
      label: withCount(c.label, c.count),
    }));
    for (const picked of draft.city) {
      if (picked !== CITY_NOT_KNOWN && !options.some((o) => o.value === picked)) {
        options.push({ value: picked, label: cityLabel(t, picked) });
      }
    }
    options.push({
      value: CITY_NOT_KNOWN,
      label: withFacetCount(t('webWork.inboxUi.notKnown'), facets?.cityMissing, cityLoaded),
    });
    return options;
  }, [facets?.byCity, facets?.cityMissing, cityLoaded, draft.city, t]);

  const callBucketData = useMemo(
    () =>
      Object.entries(CALL_BUCKET_LABELS).map(([value, key]) => ({
        value,
        label: withCount(t(key), facets?.byCallBucket?.[value]),
      })),
    [facets?.byCallBucket, t],
  );

  const filledFormData = useMemo(() => {
    const options = (facets?.byFilledForm ?? []).map((f) => ({
      value: f.formId,
      label: withCount(`${f.name}${f.isVisitForm ? ` · ${t('webWork.inboxUi.visit')}` : ''}`, f.count),
    }));
    // Keep a picked form visible even when this facet set no longer lists it.
    for (const id of draft.filledForms) {
      if (!options.some((o) => o.value === id)) options.push({ value: id, label: t('webWork.inboxUi.formCap') });
    }
    return options;
  }, [facets?.byFilledForm, draft.filledForms, t]);

  const applyAndClose = (next: InboxFilterValues) => {
    onApply(next);
    onClose();
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t('webWork.inboxUi.inboxFilters')}
      size="lg"
      radius="lg"
      fullScreen={isMobile}
    >
      <Stack gap="md">
        <Text size="xs" c="dimmed">
          {t('webWork.inboxUi.filtersHint')}
        </Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <MultiSelect
            label={t('webWork.inboxUi.tags')}
            size="sm"
            placeholder={t('webWork.inboxUi.anyTag')}
            clearable
            searchable
            hidePickedOptions={false}
            comboboxProps={FILTER_COMBO_PROPS}
            data={[...new Set([...tagCatalog, ...draft.tags])]}
            value={draft.tags}
            onChange={(val) => setDraft((prev) => ({ ...prev, tags: val }))}
          />
          <MultiSelect
            label={t('webWork.inboxUi.leadStage')}
            size="sm"
            placeholder={t('webWork.inboxUi.allStages')}
            clearable
            searchable
            hidePickedOptions={false}
            comboboxProps={FILTER_COMBO_PROPS}
            data={leadStages.map((s) => ({ value: s.id, label: s.name }))}
            value={draft.stages}
            onChange={(val) => setDraft((prev) => ({ ...prev, stages: val }))}
          />
          {fieldWidgets.map((w) => {
            const picked = draft.leadFields.find((f) => f.field === w.fieldKey)?.values || [];
            const options = w.values.map((v) => ({
              value: v.value ?? v.label,
              label: withCount(v.label, v.count),
            }));
            for (const p of picked) {
              if (!options.some((o) => o.value === p)) options.push({ value: p, label: p });
            }
            return (
              <MultiSelect
                key={w.fieldKey}
                label={w.label}
                size="sm"
                placeholder={t('webWork.inboxUi.anyField', { field: w.label.toLowerCase() })}
                clearable
                searchable
                hidePickedOptions={false}
                comboboxProps={FILTER_COMBO_PROPS}
                data={options}
                value={picked}
                onChange={(val) => setFieldValues(w, val)}
              />
            );
          })}
          {showAssignee && (
            <MultiSelect
              label={t('webWork.inboxUi.assignee')}
              size="sm"
              placeholder={t('webWork.inboxUi.allAssignees')}
              clearable
              searchable
              hidePickedOptions={false}
              comboboxProps={FILTER_COMBO_PROPS}
              data={[
                {
                  value: 'unassigned',
                  label: withFacetCount(
                    t('webWork.inboxUi.unassignedOnly'),
                    facets?.byAssignee?.unassigned,
                    assigneeLoaded,
                  ),
                },
                ...teamMembers.map((m) => ({
                  value: m.id,
                  label: withFacetCount(
                    m.name,
                    facets?.byAssignee?.[m.id],
                    assigneeLoaded,
                  ),
                })),
              ]}
              value={draft.assigned}
              onChange={(val) =>
                setDraft((prev) => ({ ...prev, assigned: val }))
              }
            />
          )}
          <MultiSelect
            label={t('webWork.inboxUi.aiStatus')}
            size="sm"
            placeholder={t('webWork.inboxUi.allAiStatuses')}
            clearable
            hidePickedOptions={false}
            comboboxProps={FILTER_COMBO_PROPS}
            data={[
              {
                value: 'active',
                label: withCount(
                  t('webWork.inboxUi.aiActive'),
                  facets?.byAiStatus?.active,
                ),
              },
              {
                value: 'paused_by_human',
                label: withCount(
                  t('webWork.inboxUi.aiPausedByAgent'),
                  facets?.byAiStatus?.paused_by_human,
                ),
              },
              {
                value: 'paused_by_system',
                label: withCount(
                  t('webWork.inboxUi.aiNeedsAttention'),
                  facets?.byAiStatus?.paused_by_system,
                ),
              },
            ]}
            value={draft.aiStatus}
            onChange={(val) =>
              setDraft((prev) => ({ ...prev, aiStatus: val }))
            }
          />
          <MultiSelect
            label={t('webWork.inboxUi.escalationType')}
            size="sm"
            placeholder={t('webWork.inboxUi.allEscalationTypes')}
            clearable
            hidePickedOptions={false}
            comboboxProps={FILTER_COMBO_PROPS}
            data={[
              {
                value: 'stall',
                label: withCount(
                  ESCALATION_CATEGORY_LABELS.stall,
                  facets?.byEscalation?.stall,
                ),
              },
              {
                value: 'max_retries',
                label: withCount(
                  ESCALATION_CATEGORY_LABELS.max_retries,
                  facets?.byEscalation?.max_retries,
                ),
              },
              {
                value: 'llm',
                label: withCount(
                  ESCALATION_CATEGORY_LABELS.llm,
                  facets?.byEscalation?.llm,
                ),
              },
              {
                value: 'angry',
                label: withCount(
                  ESCALATION_CATEGORY_LABELS.angry,
                  facets?.byEscalation?.angry,
                ),
              },
              {
                value: 'api_failure',
                label: withCount(
                  ESCALATION_CATEGORY_LABELS.api_failure,
                  facets?.byEscalation?.api_failure,
                ),
              },
            ]}
            value={draft.escalationCategory}
            onChange={(val) =>
              setDraft((prev) => ({
                ...prev,
                escalationCategory: val,
              }))
            }
          />
          <MultiSelect
            label={t('webWork.inboxUi.leadSource')}
            size="sm"
            placeholder={t('webWork.inboxUi.allLeadSources')}
            clearable
            searchable
            hidePickedOptions={false}
            comboboxProps={FILTER_COMBO_PROPS}
            data={leadSourceData}
            value={draft.leadSource}
            onChange={(val) =>
              setDraft((prev) => ({ ...prev, leadSource: val }))
            }
          />
          <Select
            label={t('webWork.inboxUi.currentChannel')}
            size="sm"
            searchable
            data={currentChannelData}
            value={draft.currentChannel}
            onChange={(val) =>
              setDraft((prev) => ({ ...prev, currentChannel: val || 'all' }))
            }
          />
          <Select
            label={t('webWork.inboxUi.leadType')}
            size="sm"
            searchable
            data={[
              { value: 'all', label: t('webWork.inboxUi.allTypes') },
              ...nurtureSegments.map((s) => ({
                value: s.id,
                label: withFacetCount(
                  s.label || s.slug || s.id,
                  facets?.bySegment?.[s.id],
                  segmentLoaded,
                ),
              })),
            ]}
            value={draft.segment}
            onChange={(val) =>
              setDraft((prev) => ({ ...prev, segment: val || 'all' }))
            }
          />
          <MultiSelect
            label={t('webWork.inboxUi.phoneCountry')}
            size="sm"
            placeholder={t('webWork.inboxUi.allCountries')}
            clearable
            searchable
            hidePickedOptions={false}
            comboboxProps={FILTER_COMBO_PROPS}
            data={phoneCountryData}
            value={draft.phoneCountryCode}
            onChange={(val) =>
              setDraft((prev) => ({ ...prev, phoneCountryCode: val }))
            }
          />
          <MultiSelect
            label={t('webWork.inboxUi.city')}
            size="sm"
            placeholder={t('webWork.inboxUi.allCities')}
            clearable
            searchable
            hidePickedOptions={false}
            comboboxProps={FILTER_COMBO_PROPS}
            nothingFoundMessage={t('webWork.inboxUi.noCityFound')}
            data={cityData}
            value={draft.city}
            onChange={(val) => setDraft((prev) => ({ ...prev, city: val }))}
          />
          <MultiSelect
            label={t('webWork.inboxUi.callBucket')}
            size="sm"
            placeholder={t('webWork.inboxUi.allCallTypes')}
            clearable
            searchable
            hidePickedOptions={false}
            comboboxProps={FILTER_COMBO_PROPS}
            data={callBucketData}
            value={draft.callBucket}
            onChange={(val) =>
              setDraft((prev) => ({ ...prev, callBucket: val }))
            }
          />
          <Select
            label={t('webWork.inboxUi.sortChats')}
            size="sm"
            data={[
              { value: 'human', label: t('webWork.inboxUi.sortHuman') },
              { value: 'all', label: t('webWork.inboxUi.sortAll') },
            ]}
            value={draft.sort || 'human'}
            onChange={(val) =>
              setDraft((prev) => ({ ...prev, sort: val || 'human' }))
            }
          />
        </SimpleGrid>

        <MultiSelect
          label={t('webWork.inboxUi.filledForm')}
          description={t('webWork.inboxUi.filledFormHint')}
          size="sm"
          placeholder={filledFormData.length ? t('webWork.inboxUi.anyForm') : t('webWork.inboxUi.noLinkedForm')}
          clearable
          searchable
          hidePickedOptions={false}
          comboboxProps={FILTER_COMBO_PROPS}
          data={filledFormData}
          value={draft.filledForms}
          onChange={(val) => setDraft((prev) => ({ ...prev, filledForms: val }))}
        />

        <Select
          label={t('webWork.inboxUi.followupDue')}
          description={t('webWork.inboxUi.followupDueHint')}
          size="sm"
          data={[
            { value: '', label: t('webWork.inboxUi.followupDue_any') },
            ...FOLLOWUP_DUE_IDS.map((id) => ({
              value: id,
              label: t(`webWork.inboxUi.followupDue_${id}`),
            })),
          ]}
          value={draft.followupDue}
          onChange={(val) =>
            setDraft((prev) => ({ ...prev, followupDue: val || '' }))
          }
        />

        <TextInput
          label={t('webWork.inboxUi.messagesAfter')}
          size="sm"
          {...nativeDateProps('datetime-local')}
          value={draft.messagesAfter}
          onChange={(e) =>
            setDraft((prev) => ({
              ...prev,
              messagesAfter: e.currentTarget.value,
            }))
          }
          rightSection={
            draft.messagesAfter ? (
              <ActionIcon
                size="xs"
                variant="subtle"
                color="neutral"
                onClick={() =>
                  setDraft((prev) => ({ ...prev, messagesAfter: '' }))
                }
              >
                <IconTrash size={12} />
              </ActionIcon>
            ) : null
          }
        />

        <Group justify="space-between" mt="xs">
          <Button
            variant="subtle"
            color="neutral"
            onClick={() => applyAndClose(DEFAULT_INBOX_FILTERS)}
          >
            {t('webWork.inboxUi.clearAll')}
          </Button>
          <Group gap="xs">
            <Button variant="default" onClick={onClose}>
              {t('app.cancel')}
            </Button>
            <Button onClick={() => applyAndClose(draft)}>{t('webWork.inboxUi.applyFilters')}</Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}

export function InboxFilterChips({
  chips,
  onClearOne,
  onClearAll,
}: {
  chips: InboxFilterChip[];
  onClearOne: (key: keyof InboxFilterValues, value?: string) => void;
  onClearAll: () => void;
}) {
  const { t } = useT();
  if (chips.length === 0) return null;
  return (
    <Group gap={4} wrap="wrap">
      {chips.map((chip) => {
        const color = chip.color || FILTER_CHIP_COLORS[chip.key] || 'primary';
        return (
          <Badge
            key={`${chip.key}:${chip.value ?? chip.label}`}
            variant="light"
            color={color}
            size="sm"
            radius="sm"
            tt="none"
            fw={600}
            rightSection={
              <ActionIcon
                size={12}
                variant="transparent"
                color={color}
                aria-label={t('webWork.inboxUi.clearChip', { label: chip.label })}
                onClick={() => onClearOne(chip.key, chip.value)}
              >
                <IconX size={10} />
              </ActionIcon>
            }
          >
            {chip.label}
          </Badge>
        );
      })}
      {chips.length > 1 && (
        <Button
          variant="subtle"
          size="compact-xs"
          color="neutral"
          onClick={onClearAll}
        >
          {t('app.clear')}
        </Button>
      )}
    </Group>
  );
}
