'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Badge, Button, Card, Divider, Drawer, Group, Loader, Select, Stack, Table, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBrandLinkedin, IconBuildingStore, IconCheck, IconExternalLink, IconStarFilled, IconX } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { errorMessage } from '@/components/email-marketing/types';
import { BASE } from '../shared';
import { ENDPOINT_NAME, HOT_SCORE, WARM_SCORE, scoreColor, type HuntCompany, type HuntContact, type Signal } from './types';

const SIGNAL_COLOR: Record<string, string> = {
  hiring: 'success',
  funding: 'success',
  expansion: 'success',
  news: 'neutral',
  weak_website: 'caution',
  no_website: 'caution',
  not_in_search: 'info',
  not_in_ai_answers: 'info',
  reviews_pain: 'danger',
  low_rating: 'danger',
  company_size: 'neutral',
  competitor_pain: 'danger',
};
const OUTREACH_COLOR: Record<string, string> = { draft: 'neutral', approved: 'success', rejected: 'danger', sent: 'info' };

function SignalLine({ s }: { s: Signal }) {
  const { t } = useT();
  return (
    <Group gap={6} wrap="nowrap" align="flex-start">
      <Badge size="xs" variant="light" color={SIGNAL_COLOR[s.type] || 'neutral'} style={{ flexShrink: 0 }}>
        {t(`webLeadhood.signal.${s.type}` as any)}
        {s.points ? ` +${s.points}` : ''}
      </Badge>
      <Text size="xs" style={{ flex: 1 }}>
        {s.text}{' '}
        {s.sourceUrl && (
          <Anchor size="xs" href={s.sourceUrl} target="_blank" rel="noopener noreferrer">
            {ENDPOINT_NAME[s.endpoint] ?? t('webLeadhood.signal.source')}
          </Anchor>
        )}
      </Text>
    </Group>
  );
}

/** The hunt's companies, best intent first, each row with its signals; the brief opens in a drawer. */
export function HuntCompanies({ huntId, running, readOnly = false }: { huntId: string; running: boolean; readOnly?: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [minScore, setMinScore] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const data = useQuery<{ companies: HuntCompany[]; insights: Signal[] }>({
    queryKey: ['hunt-companies', huntId, minScore],
    queryFn: () => api.get(`${BASE}/hunts/${huntId}/companies${minScore ? `?minScore=${minScore}` : ''}`),
    refetchInterval: running ? 8_000 : false,
  });
  const review = useMutation({
    mutationFn: (v: { ids: string[]; status: 'approved' | 'rejected' | 'draft' }) => api.post(`${BASE}/hunts/${huntId}/openers/review`, v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['hunt-companies', huntId] }),
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const rows = data.data?.companies || [];
  const insights = data.data?.insights || [];
  const current = rows.find((c) => c.id === open) || null;
  const drafts = rows.flatMap((c) => c.contacts.filter((p) => p.opener && p.outreachStatus === 'draft'));

  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Select
          clearable
          w={220}
          placeholder={t('webLeadhood.companies.all')}
          value={minScore}
          onChange={setMinScore}
          data={[
            { value: String(HOT_SCORE), label: t('webLeadhood.companies.hot', { n: HOT_SCORE }) },
            { value: String(WARM_SCORE), label: t('webLeadhood.companies.warm', { n: WARM_SCORE }) },
          ]}
        />
        {!readOnly && <Button variant="light" leftSection={<IconCheck size={16} />} disabled={!drafts.length} loading={review.isPending} onClick={() => review.mutate({ ids: drafts.map((p) => p.id), status: 'approved' })}>
          {t('webLeadhood.opener.approveAll', { n: drafts.length })}
        </Button>}
      </Group>

      {!!insights.length && (
        <Card withBorder radius="md" padding="md">
          <Text fw={600} size="sm" mb={6}>{t('webLeadhood.companies.competitorPain')}</Text>
          <Stack gap={4}>
            {insights.slice(0, 5).map((s) => <SignalLine key={s.id} s={s} />)}
          </Stack>
        </Card>
      )}

      {data.error ? (
        <Alert color="danger">{(data.error as Error).message}</Alert>
      ) : data.isLoading ? (
        <Group justify="center" p="xl"><Loader /></Group>
      ) : !rows.length ? (
        <Card withBorder padding="xl" radius="md" ta="center">
          <IconBuildingStore size={36} style={{ margin: '0 auto', opacity: 0.5 }} />
          <Text fw={600} mt="sm">{t('webLeadhood.companies.emptyTitle')}</Text>
          <Text size="sm" c="dimmed">{running ? t('webLeadhood.companies.searching') : t('webLeadhood.companies.emptyHelp')}</Text>
        </Card>
      ) : (
        <Card withBorder padding={0} radius="md">
          <Table.ScrollContainer minWidth={900}>
            <Table striped highlightOnHover verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={80}>{t('webLeadhood.companies.intent')}</Table.Th>
                  <Table.Th>{t('webProspecting.col.company')}</Table.Th>
                  <Table.Th>{t('webLeadhood.companies.signals')}</Table.Th>
                  <Table.Th>{t('webLeadhood.companies.opener')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((c) => {
                  const lead = c.contacts.find((p) => p.opener) || c.contacts[0];
                  return (
                    <Table.Tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => setOpen(c.id)}>
                      <Table.Td>
                        <Badge size="lg" variant="light" color={scoreColor(c.intentScore)}>{c.intentScore}</Badge>
                      </Table.Td>
                      <Table.Td maw={260}>
                        <Text size="sm" fw={500}>{c.name}</Text>
                        {c.domain && <Text size="xs" c="dimmed">{c.domain}</Text>}
                        {c.rating != null && (
                          <Group gap={4}>
                            <IconStarFilled size={11} style={{ color: 'var(--mantine-color-caution-6)' }} />
                            <Text size="xs" c="dimmed">{t('webLeadhood.companies.rating', { rating: c.rating.toFixed(1), n: c.reviewCount ?? 0 })}</Text>
                          </Group>
                        )}
                      </Table.Td>
                      <Table.Td maw={420}>
                        <Stack gap={4}>
                          {c.signals.slice(0, 3).map((s) => <SignalLine key={s.id} s={s} />)}
                          {c.signals.length > 3 && <Text size="xs" c="dimmed">{t('webLeadhood.companies.more', { n: c.signals.length - 3 })}</Text>}
                          {!c.signals.length && <Text size="xs" c="dimmed">{t('webLeadhood.companies.noSignals')}</Text>}
                        </Stack>
                      </Table.Td>
                      <Table.Td maw={320}>
                        {lead?.opener ? (
                          <Stack gap={2}>
                            <Text size="xs" fs="italic" lineClamp={2}>{lead.opener}</Text>
                            <Badge size="xs" variant="light" color={OUTREACH_COLOR[lead.outreachStatus || 'draft']}>{t(`webLeadhood.outreach.status.${lead.outreachStatus || 'draft'}` as any)}</Badge>
                          </Stack>
                        ) : (
                          <Text size="xs" c="dimmed">{t('webProspecting.opener.none')}</Text>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}

      <Drawer opened={!!current} onClose={() => setOpen(null)} position="right" size="lg" title={current?.name}>
        {current && <Brief c={current} readOnly={readOnly} onReview={(ids, status) => review.mutate({ ids, status })} reviewing={review.isPending} />}
      </Drawer>
    </Stack>
  );
}

/** The research brief: score, signals with sources, website audit, contacts with openers. */
function Brief({ c, readOnly, onReview, reviewing }: { c: HuntCompany; readOnly: boolean; onReview: (ids: string[], s: 'approved' | 'rejected' | 'draft') => void; reviewing: boolean }) {
  const { t } = useT();
  return (
    <Stack gap="md">
      <Group gap="xs">
        <Badge size="xl" variant="light" color={scoreColor(c.intentScore)}>{t('webLeadhood.brief.score', { n: c.intentScore })}</Badge>
        {c.companySize && <Badge variant="light" color="neutral">{c.companySize}</Badge>}
        {c.industry && <Badge variant="light" color="neutral">{c.industry}</Badge>}
      </Group>
      <Stack gap={2}>
        {c.website && <Anchor size="sm" href={c.website} target="_blank" rel="noopener noreferrer"><Group gap={4}><IconExternalLink size={14} />{c.domain || c.website}</Group></Anchor>}
        {c.linkedinUrl && <Anchor size="sm" href={c.linkedinUrl} target="_blank" rel="noopener noreferrer"><Group gap={4}><IconBrandLinkedin size={14} />LinkedIn</Group></Anchor>}
        {c.phone && <Text size="sm">{c.phone}</Text>}
        {c.email && <Text size="sm">{c.email}</Text>}
        {c.address && <Text size="xs" c="dimmed">{c.address}</Text>}
      </Stack>

      <Divider label={t('webLeadhood.companies.signals')} labelPosition="left" />
      <Stack gap={6}>
        {c.signals.length ? c.signals.map((s) => <SignalLine key={s.id} s={s} />) : <Text size="sm" c="dimmed">{t('webLeadhood.companies.noSignals')}</Text>}
      </Stack>

      {!!c.audit?.issues?.length && <Divider label={t('webLeadhood.brief.website')} labelPosition="left" />}
      {!!c.audit?.issues?.length && (
        <Stack gap={2}>
          {c.audit.issues.map((i) => <Text key={i} size="sm">• {i}</Text>)}
        </Stack>
      )}

      <Divider label={t('webLeadhood.brief.contacts')} labelPosition="left" />
      {!c.contacts.length && <Text size="sm" c="dimmed">{t('webLeadhood.brief.noContacts')}</Text>}
      {c.contacts.map((p) => (
        <ContactCard key={p.id} p={p} signals={c.signals} readOnly={readOnly} onReview={onReview} reviewing={reviewing} />
      ))}
    </Stack>
  );
}

function ContactCard({ p, signals, readOnly, onReview, reviewing }: { p: HuntContact; signals: Signal[]; readOnly: boolean; onReview: (ids: string[], s: 'approved' | 'rejected' | 'draft') => void; reviewing: boolean }) {
  const { t } = useT();
  const cited = signals.find((s) => s.id === p.openerSignalId);
  return (
    <Card withBorder radius="md" padding="sm">
      <Stack gap={6}>
        <Group justify="space-between" wrap="nowrap">
          <div style={{ minWidth: 0 }}>
            <Text size="sm" fw={600}>{p.name}</Text>
            <Text size="xs" c="dimmed">{[p.title, p.email].filter(Boolean).join(' · ') || (p.team ? t('webLeadhood.brief.team') : '')}</Text>
          </div>
          {p.profileUrl && <Anchor size="xs" href={p.profileUrl} target="_blank" rel="noopener noreferrer">LinkedIn</Anchor>}
        </Group>
        {p.opener ? (
          <>
            <Text size="sm" fs="italic">“{p.opener}”</Text>
            {cited && <Text size="xs" c="dimmed">{t('webLeadhood.opener.cites', { signal: cited.text })}</Text>}
            <Group justify="space-between">
              <Badge size="sm" variant="light" color={OUTREACH_COLOR[p.outreachStatus || 'draft']}>{t(`webLeadhood.outreach.status.${p.outreachStatus || 'draft'}` as any)}</Badge>
              {!readOnly && <Group gap="xs">
                {p.outreachStatus !== 'approved' && (
                  <Button size="xs" variant="light" leftSection={<IconCheck size={14} />} loading={reviewing} onClick={() => onReview([p.id], 'approved')}>{t('webLeadhood.opener.approve')}</Button>
                )}
                {p.outreachStatus !== 'rejected' && (
                  <Button size="xs" variant="subtle" color="danger" leftSection={<IconX size={14} />} loading={reviewing} onClick={() => onReview([p.id], 'rejected')}>{t('webLeadhood.opener.reject')}</Button>
                )}
              </Group>}
            </Group>
          </>
        ) : (
          <Text size="xs" c="dimmed">{t('webProspecting.opener.none')}</Text>
        )}
      </Stack>
    </Card>
  );
}
