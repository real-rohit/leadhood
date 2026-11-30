'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge, Group, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { errorMessage } from '@/components/email-marketing/types';

/** Shared by Marketing → Prospecting (lists) and one list's page. */
export type Stage = 'found' | 'enriched' | 'verified' | 'no_email' | 'invalid' | 'linkedin' | 'skipped';
export type ListStatus = 'draft' | 'building' | 'ready' | 'paused' | 'failed';

export interface Filters {
  titles?: string[];
  seniorities?: string[];
  locations?: string[];
  companyLocations?: string[];
  industries?: string[];
  employeeRanges?: string[];
  keywords?: string;
  companyDomains?: string[];
}

export interface Settings {
  apolloKeySet: boolean;
  apolloKeyHint: string | null;
  verifier: 'none' | 'zerobounce' | 'hunter';
  verifierKeySet: boolean;
  verifierKeyHint: string | null;
  allowRisky: boolean;
  ready: boolean;
  scrapingdogKeySet: boolean;
  scrapingdogKeyHint: string | null;
  scrapingdogKeySource: 'org' | 'env' | 'none';
  demoMode: boolean;
  aiReady: boolean;
  aiProvider: 'claude' | 'gemini' | 'none';
  outreachMode: 'watch' | 'approve' | 'auto';
  autoDailyCap: number;
}

export interface ListRow {
  id: string;
  name: string;
  /** apollo (search + emails) | linkedin (saved from LinkedIn search pages with the extension) | research (AI web research) */
  source?: 'apollo' | 'linkedin' | 'research';
  /** research lists: what the seller wants and the target profile. */
  brief?: ResearchBrief | null;
  /** research lists: companies per status. */
  companies?: Record<'found' | 'approved' | 'rejected' | 'researched', number>;
  filters: Filters;
  maxPeople: number;
  status: ListStatus;
  /** While building: discover / people (research lists) or check (Check emails). */
  phase?: 'discover' | 'people' | 'check' | 'openers';
  matchedTotal: number | null;
  enrichCalls: number;
  verifyCalls: number;
  lastError: string | null;
  counts: Record<Stage, number>;
  total: number;
  createdAt: string;
}

export interface ResearchBrief {
  goal: string;
  country: string;
  industries: string[];
  companyTypes: string[];
  companySize: string;
  cities: string[];
  buyerTitles: string[];
  keywords: string[];
  exclude: string[];
}

export interface ResearchCompany {
  id: string;
  name: string;
  domain: string | null;
  city: string | null;
  country: string | null;
  industry: string | null;
  fitScore: number;
  fitReason: string | null;
  evidence: Array<{ title: string; url: string }>;
  status: 'found' | 'approved' | 'rejected' | 'researched';
  purchaseEmail: string | null;
  generalEmail: string | null;
  phone?: string | null;
}

export interface Person {
  id: string;
  name: string;
  title: string | null;
  company: string | null;
  companyDomain: string | null;
  city: string | null;
  country: string | null;
  profileUrl: string | null;
  email: string | null;
  emailStatus: 'valid' | 'risky' | 'invalid' | 'unknown' | null;
  /** provider (Apollo) | website (published on the company site) | guess (name pattern) */
  emailSource?: 'provider' | 'website' | 'guess' | 'linkedin' | null;
  /** The company's general address from its website. */
  companyEmail?: string | null;
  /** research lists: how well the title matches the buyer titles (0–100), and the page they were found on. */
  roleMatch?: number | null;
  sourceUrl?: string | null;
  /** The company's purchase team (its purchase@ address), not a person. */
  team?: boolean;
  /** R4: the personal first line for a cold email ({{opener}}); null = not written yet. */
  opener?: string | null;
  /** They answered a cold email and became this lead. */
  repliedAt?: string | null;
  leadId?: string | null;
  stage: Stage;
  sentToLinkedinAt: string | null;
}

export interface Preview {
  total: number;
  maxPeople: number;
  sample: Array<{ ref: string; name: string; title: string | null; company: string | null; hasEmail: boolean }>;
  estimate: { enrichments: number; emailChecks: number };
}

export const BASE = '/marketing/prospecting';
export const STAGES: Stage[] = ['verified', 'no_email', 'invalid', 'linkedin', 'skipped', 'enriched', 'found'];
export const STATUS_COLOR: Record<ListStatus, string> = {
  draft: 'neutral',
  building: 'primary',
  ready: 'success',
  paused: 'caution',
  failed: 'danger',
};
export const STAGE_COLOR: Record<Stage, string> = {
  found: 'neutral',
  enriched: 'info',
  verified: 'success',
  no_email: 'neutral',
  invalid: 'danger',
  linkedin: 'info',
  skipped: 'caution',
};
export const EMAIL_COLOR: Record<string, string> = { valid: 'success', risky: 'caution', invalid: 'danger', unknown: 'neutral' };
export const SENIORITIES = ['owner', 'founder', 'c_suite', 'partner', 'vp', 'head', 'director', 'manager', 'senior', 'entry'];
export const EMPLOYEE_RANGES = ['1,10', '11,20', '21,50', '51,100', '101,200', '201,500', '501,1000', '1001,5000', '5001,10000', '10001,1000000'];

export function rangeLabel(r: string) {
  const [a, b] = r.split(',');
  return b === '1000000' ? `${a}+` : `${a}–${b}`;
}

export function StatusBadge({ status }: { status: ListStatus }) {
  const { t } = useT();
  return <Badge color={STATUS_COLOR[status] || 'neutral'}>{t(`webProspecting.status.${status}` as any)}</Badge>;
}

export function useListActions() {
  const { t } = useT();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'start' | 'pause' | 'delete' | 'find-emails' | 'check-emails' | 'write-openers' }) =>
      action === 'delete' ? api.delete(`${BASE}/lists/${id}`) : api.post(`${BASE}/lists/${id}/${action}`),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ['prospect-lists'] });
      qc.invalidateQueries({ queryKey: ['prospect-list', v.id] });
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });
}

export function ListStats({ list }: { list: ListRow }) {
  const { t } = useT();
  const c = list.counts;
  if (list.source === 'research') {
    const k = list.companies;
    return (
      <Group gap="lg">
        <Text size="xs">{t('webProspecting.research.companiesFound')}: <b>{(k?.found ?? 0) + (k?.approved ?? 0) + (k?.rejected ?? 0) + (k?.researched ?? 0)}</b> / {list.maxPeople}</Text>
        <Text size="xs">{t('webProspecting.company.approved')}: <b>{k?.approved ?? 0}</b></Text>
        <Text size="xs">{t('webProspecting.company.rejected')}: <b>{k?.rejected ?? 0}</b></Text>
        <Text size="xs" c="dimmed">{t('webProspecting.research.searchesDone', { n: list.enrichCalls })}</Text>
        {list.total > 0 && (
          <>
            <Text size="xs">{t('webProspecting.research.peopleFound')}: <b>{list.total}</b></Text>
            <Text size="xs">{t('webProspecting.stage.verified')}: <b>{c.verified}</b></Text>
            <Text size="xs">{t('webProspecting.stage.enriched')}: <b>{c.enriched}</b></Text>
          </>
        )}
        {list.status === 'building' && list.phase === 'check' && <Text size="xs" c="primary">{t('webProspecting.checkingEmails')}</Text>}
        {list.status === 'building' && list.phase === 'openers' && <Text size="xs" c="primary">{t('webProspecting.writingOpeners')}</Text>}
      </Group>
    );
  }
  return (
    <Group gap="lg">
      <Text size="xs">{t('webProspecting.stats.people')}: <b>{list.total}</b> / {list.maxPeople}</Text>
      <Text size="xs">{t('webProspecting.stage.verified')}: <b>{c.verified}</b></Text>
      <Text size="xs">{t('webProspecting.stage.no_email')}: <b>{c.no_email}</b></Text>
      <Text size="xs">{t('webProspecting.stage.invalid')}: <b>{c.invalid}</b></Text>
      <Text size="xs">{t('webProspecting.stage.linkedin')}: <b>{c.linkedin}</b></Text>
      {c.enriched > 0 && <Text size="xs">{t('webProspecting.stage.enriched')}: <b>{c.enriched}</b></Text>}
      <Text size="xs" c="dimmed">{t('webProspecting.stats.calls', { enrich: list.enrichCalls, verify: list.verifyCalls })}</Text>
      {list.status === 'building' && list.phase === 'check' && <Text size="xs" c="primary">{t('webProspecting.checkingEmails')}</Text>}
    </Group>
  );
}

/** What a list looks for, in one line. */
export function listSummary(l: ListRow, t: (k: any) => string): string {
  if (l.source === 'linkedin') return t('webProspecting.fromLinkedin');
  if (l.source === 'research') return l.brief?.goal || '';
  return filterSummary(l.filters);
}

export function filterSummary(f: Filters): string {
  return [f.titles?.join(', '), f.locations?.join(', '), f.industries?.join(', '), f.keywords].filter(Boolean).join(' · ');
}

