'use client';

import { Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT, type AppT } from '@/i18n/app';

type FilterSpec = {
  filters?: Array<{ field: string; op: string; value?: unknown }>;
  logic?: 'AND' | 'OR';
  explanation?: string;
} | null;

type LeadQuery = Record<string, string | undefined> | null;

const LEAD_QUERY_LABELS = (t: AppT): Record<string, string> => ({
  search: t('webMore.broadcasts.qSearch'),
  stageId: t('webMore.broadcasts.qStage'),
  assignedUserId: t('webMore.broadcasts.qAssigned'),
  priority: t('webMore.broadcasts.qPriority'),
  productId: t('webMore.broadcasts.qProduct'),
  tag: t('webMore.broadcasts.qTag'),
  startDate: t('webMore.broadcasts.qFrom'),
  endDate: t('webMore.broadcasts.qTo'),
  hasBudget: t('webMore.broadcasts.qBudget'),
  instanceId: t('webMore.broadcasts.qInstance'),
  segmentId: t('webMore.broadcasts.qSegment'),
  engagementStatusId: t('webMore.broadcasts.qEngagement'),
  intentId: t('webMore.broadcasts.qIntent'),
  nurtureDeliveryState: t('webMore.broadcasts.qNurture'),
  metaAdId: t('webMore.broadcasts.qMetaAd'),
  metaCampaignId: t('webMore.broadcasts.qMetaCampaign'),
  metaMatched: t('webMore.broadcasts.qMetaMatched'),
  leadType: t('webMore.broadcasts.qLeadType'),
  phoneCountryCode: t('webMore.broadcasts.qCountry'),
  customerSilentMinDays: t('webMore.broadcasts.qSilent'),
});

/** AI-filter field keys that differ from the lead-list query keys. */
const FILTER_FIELD_ALIASES: Record<string, string> = {
  phoneCountry: 'phoneCountryCode',
  phone_country: 'phoneCountryCode',
  stage: 'stageId',
  stage_id: 'stageId',
  assignee: 'assignedUserId',
  assigned_user_id: 'assignedUserId',
  tags: 'tag',
  segment: 'segmentId',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatFilterValue(value: unknown, names?: Record<string, string>): string {
  const one = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return (names && names[s]) || s;
  };
  if (Array.isArray(value)) return value.map(one).join(', ');
  return one(value);
}

function opWord(t: AppT, op: string): string {
  switch (op) {
    case 'eq':
    case 'in':
      return '=';
    case 'neq':
    case 'not_in':
      return '≠';
    case 'contains':
      return t('webMore.broadcasts.opContains');
    case 'gt':
      return '>';
    case 'gte':
      return '≥';
    case 'lt':
      return '<';
    case 'lte':
      return '≤';
    case 'exists':
      return t('webMore.broadcasts.opFilled');
    case 'is_null':
      return t('webMore.broadcasts.opEmpty');
    default:
      return op;
  }
}

/** There is no saved "segment name" on a broadcast — this reconstructs a readable
 *  summary from whatever filter actually built its audience. */
export function summarizeAudience(
  t: AppT,
  leadQuery?: LeadQuery,
  filterSpec?: FilterSpec,
  /** id → readable name (stages, agents…) so ids never show raw. */
  names?: Record<string, string>,
): string {
  const explanation = filterSpec?.explanation?.trim();
  if (explanation) return explanation;

  if (filterSpec?.filters?.length) {
    const logic = filterSpec.logic === 'OR' ? ` ${t('webMore.broadcasts.or')} ` : ` ${t('webMore.broadcasts.and')} `;
    const labels = LEAD_QUERY_LABELS(t);
    return filterSpec.filters
      .map((f) => {
        const key = FILTER_FIELD_ALIASES[f.field] ?? f.field;
        const label = labels[key] || f.field.replace(/_/g, ' ');
        const value = formatFilterValue(f.value, names);
        // An id we cannot name is noise to the reader; say "(a saved item)" instead of the uuid.
        const shown = UUID_RE.test(value) ? t('webMore.broadcasts.oneSaved') : value;
        return `${label} ${opWord(t, f.op)} ${shown}`.trim();
      })
      .join(logic);
  }

  if (leadQuery) {
    const labels = LEAD_QUERY_LABELS(t);
    const parts = Object.entries(leadQuery)
      .filter(([, v]) => v != null && String(v).trim())
      .map(([key, v]) => {
        const value = formatFilterValue(v, names);
        return `${labels[key] || key}: ${UUID_RE.test(value) ? t('webMore.broadcasts.oneSaved') : value}`;
      });
    if (parts.length) return parts.join(' · ');
  }

  return t('webMore.broadcasts.allLeadsNoFilter');
}

export function BroadcastAudienceSummary({
  leadQuery,
  filterSpec,
}: {
  leadQuery?: LeadQuery;
  filterSpec?: FilterSpec;
}) {
  const { t } = useT();
  const { data: stages = [] } = useQuery<Array<{ id: string; name: string }>>({
    queryKey: ['lead-stages'],
    queryFn: () => api.get('/lead-stages'),
    staleTime: 5 * 60 * 1000,
  });
  const names = Object.fromEntries(stages.map((s) => [s.id, s.name]));
  const who = summarizeAudience(t, leadQuery, filterSpec, names);
  return (
    <Text size="xs" c="dimmed" mb={4} lineClamp={2} title={who}>
      {t('webMore.broadcasts.sentTo', { who })}
    </Text>
  );
}
