import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { useLeadSources } from '@/hooks/useLeadSources';
import {
  MISSING_FILTER_VALUE,
  formatCallingCodeLabel,
  phoneCountryOptions,
} from '@/utils/phone-country';
import { appText, type AppKey, type AppT } from '@/i18n/app';

/** English text for callers that don't pass the reader's `t` yet. */
const EN: AppT = (key, params) => appText('english', key, params);

export type RoutingTrigger = 'lead_created' | 'escalated' | 'stage_changed' | 'ad_hot_lead';
export type RoutingStrategy = 'round_robin' | 'least_loaded';
export type RoutingFilter = Record<string, string>;

export interface RoutingSchedule {
  days?: number[];
  from?: string;
  to?: string;
}

export interface RoutingRuleInput {
  name: string;
  enabled?: boolean;
  triggers: RoutingTrigger[];
  whenFilter: RoutingFilter;
  unlessFilter: RoutingFilter;
  schedule: RoutingSchedule;
  assign: { userIds: string[]; strategy: RoutingStrategy };
  overrideOwner?: boolean;
}

export interface RoutingRule extends Omit<RoutingRuleInput, 'assign'> {
  id: string;
  position: number;
  hitCount: number;
  lastHitAt: string | null;
  createdAt: string;
  updatedAt: string;
  assign: {
    userIds: string[];
    strategy: string;
    agents: { id: string; name: string }[];
  };
}

export interface RoutingRulesResponse {
  rules: RoutingRule[];
  howItWorks: string;
}

export interface RoutingPreview {
  openLeadsMatching: number;
  leadsCreatedLast7DaysMatching: number;
  sample: {
    id: string;
    name: string;
    phone: string | null;
    source: string | null;
  }[];
}

export interface RoutingExplain {
  lead: { id: string; name: string; currentOwnerId: string | null };
  trigger: RoutingTrigger;
  decision: { rule?: string; result: string };
  rules: {
    rule: string;
    ruleId: string;
    trigger: string;
    schedule: string;
    when: string;
    unless: string;
    matched: boolean;
  }[];
}

export interface RoutingHit {
  leadId: string;
  leadName: string | null;
  description: string | null;
  metadata: unknown;
  at: string;
}

export interface AiFilterSpec {
  filters?: unknown[];
  explanation?: string;
  [key: string]: unknown;
}

export const RULES_QUERY_KEY = ['lead-routing-rules'] as const;

const TRIGGER_KEY: Record<RoutingTrigger, AppKey> = {
  lead_created: 'webSales.routing.trigNewLead',
  escalated: 'webSales.routing.trigEscalated',
  stage_changed: 'webSales.routing.trigStageChanged',
  ad_hot_lead: 'webAdAi.routing.trigAdHot',
};

/** "a new lead" / "a lead is escalated" in the reader's language. */
export const triggerLabel = (t: AppT, trigger: RoutingTrigger): string =>
  TRIGGER_KEY[trigger] ? t(TRIGGER_KEY[trigger]) : trigger;

/** English trigger labels (kept for older callers; prefer `triggerLabel`). */
export const TRIGGER_LABEL: Record<RoutingTrigger, string> = {
  lead_created: triggerLabel(EN, 'lead_created'),
  escalated: triggerLabel(EN, 'escalated'),
  stage_changed: triggerLabel(EN, 'stage_changed'),
  ad_hot_lead: triggerLabel(EN, 'ad_hot_lead'),
};

const PRIORITY_KEYS: Array<{ value: string; key: AppKey }> = [
  { value: 'urgent', key: 'webSales.routing.prioUrgent' },
  { value: 'high', key: 'webSales.routing.prioHigh' },
  { value: 'medium', key: 'webSales.routing.prioMedium' },
  { value: 'low', key: 'webSales.routing.prioLow' },
];

export const priorityOptions = (t: AppT) => PRIORITY_KEYS.map((p) => ({ value: p.value, label: t(p.key) }));

export const PRIORITY_OPTIONS = priorityOptions(EN);

const DAY_KEYS: AppKey[] = [
  'webSales.routing.daySun',
  'webSales.routing.dayMon',
  'webSales.routing.dayTue',
  'webSales.routing.dayWed',
  'webSales.routing.dayThu',
  'webSales.routing.dayFri',
  'webSales.routing.daySat',
];

export const dayShort = (t: AppT) => DAY_KEYS.map((k) => t(k));

export const DAY_SHORT = dayShort(EN);

const COMMON_PHONE_CODES = [
  '91',
  '971',
  '1',
  '44',
  '966',
  '880',
  '977',
  MISSING_FILTER_VALUE,
];
const COMMON_PHONE_LABELS: Record<string, string> = {
  '91': '+91 India',
  '971': '+971 UAE',
  '1': '+1 US / Canada',
  '44': '+44 UK',
  '966': '+966 Saudi Arabia',
  '880': '+880 Bangladesh',
  '977': '+977 Nepal',
};

export function phoneCodeLabel(code: string, t: AppT = EN): string {
  if (code === MISSING_FILTER_VALUE) return t('webSales.routing.noPhone');
  if (COMMON_PHONE_LABELS[code]) return COMMON_PHONE_LABELS[code];
  return formatCallingCodeLabel(code);
}

/** Common codes first, then every known calling code, plus any extra (custom) values. */
export function phoneCodeSelectData(extra: string[] = [], t: AppT = EN) {
  const rest = phoneCountryOptions()
    .filter(
      (o) => o.value !== 'unknown' && !COMMON_PHONE_CODES.includes(o.value),
    )
    .map((o) => o.value);
  const all = [
    ...new Set([...COMMON_PHONE_CODES, ...extra.filter(Boolean), ...rest]),
  ];
  return all.map((value) => ({ value, label: phoneCodeLabel(value, t) }));
}

export const splitCsv = (value: string | undefined | null): string[] =>
  (value || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

export function parseAiFilter(
  raw: string | undefined | null,
): AiFilterSpec | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as AiFilterSpec)
      : null;
  } catch {
    return null;
  }
}

/** "Mon–Sat", "Mon, Wed, Fri", "Every day". */
export function formatDays(days: number[] | undefined, t: AppT = EN): string {
  if (!days || !days.length || days.length === 7) return t('webSales.routing.everyDay');
  const DAY_SHORT = dayShort(t);
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  const runs: number[][] = [];
  for (const d of sorted) {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1] === d - 1) last.push(d);
    else runs.push([d]);
  }
  return runs
    .map((r) =>
      r.length >= 3
        ? `${DAY_SHORT[r[0]]}–${DAY_SHORT[r[r.length - 1]]}`
        : r.map((d) => DAY_SHORT[d]).join(', '),
    )
    .join(', ');
}

export function formatSchedule(
  schedule: RoutingSchedule | null | undefined,
  t: AppT = EN,
): string | null {
  if (!schedule) return null;
  const hasDays = !!schedule.days?.length && schedule.days.length < 7;
  const hasTime = !!schedule.from && !!schedule.to;
  if (!hasDays && !hasTime) return null;
  const parts: string[] = [];
  if (hasDays) parts.push(formatDays(schedule.days, t));
  else parts.push(t('webSales.routing.everyDay'));
  if (hasTime) parts.push(`${schedule.from}–${schedule.to}`);
  return parts.join(' ');
}

export interface RoutingVocab {
  sources: { value: string; label: string }[];
  segments: { value: string; label: string }[];
  stages: { value: string; label: string }[];
  users: { value: string; label: string }[];
  tags: string[];
  labelOf: (
    kind: 'source' | 'segment' | 'stage' | 'user',
    id: string,
  ) => string;
}

/** Option lists the rule editor and the rule sentences share. */
export function useRoutingVocab(): RoutingVocab {
  const { items: sourceItems } = useLeadSources();
  const { data: segmentsRaw = [] } = useQuery<{ id: string; label: string }[]>({
    queryKey: ['vocabSegments'],
    queryFn: () => api.get('/v1/nurture/vocab/segments'),
  });
  const { data: stagesRaw = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ['leadStages'],
    queryFn: () => api.get('/lead-stages'),
  });
  const { data: usersRaw = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ['usersList'],
    queryFn: () => api.get('/auth/users'),
  });
  const { data: tagsData } = useQuery<{ tags: string[] }>({
    queryKey: ['lead-tags'],
    queryFn: () => api.get('/leads/tags'),
  });

  return useMemo(() => {
    const sources = sourceItems.map((s) => ({ value: s.id, label: s.label }));
    const segments = (Array.isArray(segmentsRaw) ? segmentsRaw : []).map(
      (s) => ({ value: s.id, label: s.label }),
    );
    const stages = (Array.isArray(stagesRaw) ? stagesRaw : []).map((s) => ({
      value: s.id,
      label: s.name,
    }));
    const users = (Array.isArray(usersRaw) ? usersRaw : []).map((u) => ({
      value: u.id,
      label: u.name,
    }));
    const maps = {
      source: new Map(sources.map((o) => [o.value, o.label])),
      segment: new Map(segments.map((o) => [o.value, o.label])),
      stage: new Map(stages.map((o) => [o.value, o.label])),
      user: new Map(users.map((o) => [o.value, o.label])),
    };
    return {
      sources,
      segments,
      stages,
      users,
      tags: tagsData?.tags ?? [],
      labelOf: (kind, id) => maps[kind].get(id) ?? id,
    };
  }, [sourceItems, segmentsRaw, stagesRaw, usersRaw, tagsData]);
}


/** Human pieces for one filter object, e.g. ["Lead source: IndiaMART", "Phone country: +91"]. */
export function describeFilter(
  filter: RoutingFilter | null | undefined,
  vocab: RoutingVocab,
  t: AppT = EN,
): string[] {
  if (!filter) return [];
  const PRIORITY_LABEL: Record<string, string> = Object.fromEntries(
    priorityOptions(t).map((p) => [p.value, p.label]),
  );
  const out: string[] = [];
  for (const [key, value] of Object.entries(filter)) {
    if (value == null || value === '') continue;
    const list = splitCsv(String(value));
    switch (key) {
      case 'instanceId':
        out.push(
          t('webSales.routing.dLeadSource', { list: list.map((v) => vocab.labelOf('source', v)).join(', ') }),
        );
        break;
      case 'phoneCountryCode':
        out.push(t('webSales.routing.dPhoneCountry', { list: list.map((c) => phoneCodeLabel(c, t)).join(', ') }));
        break;
      case 'segmentId':
        out.push(
          t('webSales.routing.dLeadType', { list: list.map((v) => vocab.labelOf('segment', v)).join(', ') }),
        );
        break;
      case 'excludeSegmentId':
        out.push(
          t('webSales.routing.dLeadTypeNot', { list: list.map((v) => vocab.labelOf('segment', v)).join(', ') }),
        );
        break;
      case 'leadType':
        out.push(t('webSales.routing.dLeadType', { list: list.join(', ') }));
        break;
      case 'stageId':
        out.push(
          t('webSales.routing.dStage', { list: list.map((v) => vocab.labelOf('stage', v)).join(', ') }),
        );
        break;
      case 'priority':
        out.push(
          t('webSales.routing.dPriority', { list: list.map((v) => PRIORITY_LABEL[v] ?? v).join(', ') }),
        );
        break;
      case 'tag':
        out.push(t('webSales.routing.dTag', { list: list.join(', ') }));
        break;
      case 'hasBudget':
        out.push(value === 'true' ? t('webSales.routing.dHasBudget') : t('webSales.routing.dNoBudget'));
        break;
      case 'filters': {
        const spec = parseAiFilter(String(value));
        out.push(spec?.explanation ? `AI: ${spec.explanation}` : t('webSales.routing.dAiFilter'));
        break;
      }
      default:
        out.push(`${key}: ${list.join(', ')}`);
    }
  }
  return out;
}

/** Drop empty keys so the backend never sees "" values. */
export function cleanFilter(filter: RoutingFilter): RoutingFilter {
  const out: RoutingFilter = {};
  for (const [k, v] of Object.entries(filter)) {
    if (v != null && String(v).trim() !== '') out[k] = String(v).trim();
  }
  return out;
}
