'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Badge, Button, Card, Divider, Group, Loader, SegmentedControl, SimpleGrid, Stack, Text, TextInput, ThemeIcon } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBrandGoogle, IconCheck, IconExternalLink, IconRadar, IconRefresh, IconSparkles, IconStarFilled, IconTrash, IconX } from '@tabler/icons-react';
import dayjs from 'dayjs';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { errorMessage } from '@/components/email-marketing/types';
import { ENDPOINT_NAME, scoreColor } from '@/components/prospecting/hunts/types';

/** Scrapingdog outside hunts: Leads & Pipeline enrichment, Website Check visibility, Customers review watch. */

type Signal = { type: string; text: string; points: number; sourceUrl: string | null; endpoint: string };
type Enrichment = {
  score: number;
  company: string | null;
  place: { name: string; website: string | null; rating: number | null; reviews: number | null; type: string | null; mapsUrl: string } | null;
  signals: Signal[];
  credits: number;
  updatedAt: string;
};

const SignalRow = ({ s }: { s: Signal }) => (
  <Group gap="xs" wrap="nowrap" align="flex-start">
    <Badge size="sm" variant="light" color={s.points >= 10 ? 'warning' : 'info'} style={{ flexShrink: 0 }}>
      +{s.points}
    </Badge>
    <Text size="sm" style={{ minWidth: 0 }}>
      {s.text}{' '}
      {s.sourceUrl ? (
        <Anchor size="xs" href={s.sourceUrl} target="_blank" rel="noopener noreferrer">
          {ENDPOINT_NAME[s.endpoint] || s.endpoint}
        </Anchor>
      ) : (
        <Text span size="xs" c="dimmed">
          {ENDPOINT_NAME[s.endpoint] || s.endpoint}
        </Text>
      )}
    </Text>
  </Group>
);

/** Lead page: check the lead's business on Scrapingdog and show its score and signals. */
export function LeadScrapingdogCard({ leadId }: { leadId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const last = useQuery<Enrichment | null>({ queryKey: ['lead-scrapingdog', leadId], queryFn: () => api.get(`/leads/${leadId}/scrapingdog`) });
  const run = useMutation({
    mutationFn: () => api.post<Enrichment>(`/leads/${leadId}/scrapingdog`, {}),
    onSuccess: (r) => qc.setQueryData(['lead-scrapingdog', leadId], r),
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });
  const e = last.data;
  return (
    <Card withBorder radius="md" padding="md">
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap">
          <Group gap="xs">
            <IconRadar size={18} />
            <Text fw={600}>{t('webLeadhood.sdApps.lead.title')}</Text>
            {e && (
              <Badge size="lg" variant="light" color={scoreColor(e.score)}>
                {t('webLeadhood.brief.score', { n: e.score })}
              </Badge>
            )}
          </Group>
          <Button size="xs" variant={e ? 'light' : 'filled'} leftSection={<IconRadar size={14} />} loading={run.isPending} onClick={() => run.mutate()}>
            {e ? t('webLeadhood.sdApps.lead.again') : t('webLeadhood.sdApps.lead.run')}
          </Button>
        </Group>
        {!e && !last.isLoading && <Text size="sm" c="dimmed">{t('webLeadhood.sdApps.lead.help')}</Text>}
        {last.isLoading && <Loader size="sm" />}
        {e && (
          <>
            {e.place ? (
              <Group gap="md" wrap="wrap">
                <Anchor size="sm" href={e.place.mapsUrl} target="_blank" rel="noopener noreferrer">
                  <Group gap={4}>
                    <IconExternalLink size={14} />
                    {e.place.name}
                  </Group>
                </Anchor>
                {e.place.rating != null && (
                  <Group gap={4}>
                    <IconStarFilled size={14} color="var(--mantine-color-yellow-6)" />
                    <Text size="sm">{e.place.rating} · {e.place.reviews ?? 0}</Text>
                  </Group>
                )}
                {e.place.website && (
                  <Anchor size="sm" href={e.place.website} target="_blank" rel="noopener noreferrer">
                    {e.place.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
                  </Anchor>
                )}
              </Group>
            ) : (
              <Text size="sm" c="dimmed">{t('webLeadhood.sdApps.lead.notFound')}</Text>
            )}
            <Stack gap={6}>
              {e.signals.length ? e.signals.map((s) => <SignalRow key={s.type + s.text} s={s} />) : <Text size="sm" c="dimmed">{t('webLeadhood.sdApps.lead.none')}</Text>}
            </Stack>
            <Text size="xs" c="dimmed">
              {t('webLeadhood.sdApps.checked', { date: dayjs(e.updatedAt).format('D MMM, HH:mm') })} · {t('webLeadhood.sdApps.credits', { n: e.credits })}
            </Text>
          </>
        )}
      </Stack>
    </Card>
  );
}

type Visibility = {
  domain: string;
  query: string;
  audit: { issues: string[]; words: number; title: string | null; mobile: boolean };
  google: { position: number | null; checked: number; competitors: Array<{ title: string; link: string }> };
  aiOverview: { shown: boolean; cited: boolean; sources: Array<{ title: string; link: string }> };
  aiMode: { shown: boolean; cited: boolean; sources: Array<{ title: string; link: string }> };
  credits: number;
};

const Verdict = ({ label, ok, text }: { label: string; ok: boolean | null; text: string }) => (
  <Card withBorder radius="md" padding="sm">
    <Group gap="sm" wrap="nowrap">
      <ThemeIcon variant="light" radius="xl" color={ok == null ? 'neutral' : ok ? 'success' : 'danger'}>
        {ok ? <IconCheck size={16} /> : <IconX size={16} />}
      </ThemeIcon>
      <div style={{ minWidth: 0 }}>
        <Text size="xs" c="dimmed">{label}</Text>
        <Text size="sm" fw={600}>{text}</Text>
      </div>
    </Group>
  </Card>
);

/** Website Check: is the business found on Google and named by Google's AI, for a buyer's search? */
export function VisibilityCard({ defaultUrl = '' }: { defaultUrl?: string }) {
  const { t } = useT();
  const [url, setUrl] = useState(defaultUrl);
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const run = useMutation({
    mutationFn: () => api.post<Visibility>('/website-check/visibility', { url: url.trim(), query: query.trim(), name: name.trim() || undefined }),
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });
  const v = run.data;
  const ai = (a: Visibility['aiMode']) => ({ ok: a.shown ? a.cited : null, text: !a.shown ? t('webLeadhood.sdApps.vis.notShown') : a.cited ? t('webLeadhood.sdApps.vis.cited') : t('webLeadhood.sdApps.vis.notCited') });
  return (
    <Card withBorder radius="md" padding="md">
      <Stack gap="sm">
        <Group gap="xs">
          <IconSparkles size={18} />
          <Text fw={600}>{t('webLeadhood.sdApps.vis.title')}</Text>
          <Badge variant="light" color="info">Scrapingdog</Badge>
        </Group>
        <Text size="sm" c="dimmed">{t('webLeadhood.sdApps.vis.help')}</Text>
        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          <TextInput id="vis-url" label={t('webLeadhood.sdApps.vis.url')} placeholder="https://" value={url} onChange={(e) => setUrl(e.currentTarget.value)} />
          <TextInput id="vis-query" label={t('webLeadhood.sdApps.vis.query')} placeholder="best dental clinic in Pune" value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
          <TextInput id="vis-name" label={t('webLeadhood.sdApps.vis.name')} value={name} onChange={(e) => setName(e.currentTarget.value)} />
        </SimpleGrid>
        <Group justify="flex-end">
          <Button leftSection={<IconBrandGoogle size={16} />} disabled={url.trim().length < 4 || query.trim().length < 3} loading={run.isPending} onClick={() => run.mutate()}>
            {t('webLeadhood.sdApps.vis.run')}
          </Button>
        </Group>
        {v && (
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 3 }}>
              <Verdict
                label={t('webLeadhood.sdApps.vis.google')}
                ok={v.google.position != null}
                text={v.google.position != null ? t('webLeadhood.sdApps.vis.position', { n: v.google.position }) : t('webLeadhood.sdApps.vis.notInTop', { n: v.google.checked })}
              />
              <Verdict label={t('webLeadhood.sdApps.vis.aiOverview')} {...ai(v.aiOverview)} />
              <Verdict label={t('webLeadhood.sdApps.vis.aiMode')} {...ai(v.aiMode)} />
            </SimpleGrid>
            <Divider label={t('webLeadhood.sdApps.vis.issues')} labelPosition="left" />
            {v.audit.issues.length ? (
              <Stack gap={2}>{v.audit.issues.map((i) => <Text key={i} size="sm">• {i}</Text>)}</Stack>
            ) : (
              <Text size="sm" c="dimmed">{t('webLeadhood.sdApps.vis.noIssues')}</Text>
            )}
            {v.google.position == null && v.google.competitors.length > 0 && (
              <>
                <Divider label={t('webLeadhood.sdApps.vis.instead')} labelPosition="left" />
                <Stack gap={2}>
                  {v.google.competitors.map((c) => (
                    <Anchor key={c.link} size="sm" href={c.link} target="_blank" rel="noopener noreferrer" lineClamp={1}>
                      {c.title || c.link}
                    </Anchor>
                  ))}
                </Stack>
              </>
            )}
            <Text size="xs" c="dimmed">{t('webLeadhood.sdApps.credits', { n: v.credits })}</Text>
          </Stack>
        )}
      </Stack>
    </Card>
  );
}

type Watch = {
  id: string;
  label: string;
  kind: 'own' | 'competitor';
  place: { name: string; rating: number | null; reviews: number | null; address: string | null; mapsUrl: string } | null;
  last: { read: number; recentAverage: number | null; low: Array<{ rating: number; text: string; date: string | null; link: string | null }>; credits: number } | null;
  checkedAt: string | null;
};

/** Customers → Review watch: your listing and competitors', with new 1–2★ reviews. */
export function ReviewWatch() {
  const { t } = useT();
  const qc = useQueryClient();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'own' | 'competitor'>('own');
  const list = useQuery<Watch[]>({ queryKey: ['review-watch'], queryFn: () => api.get('/review-watch') });
  const done = () => qc.invalidateQueries({ queryKey: ['review-watch'] });
  const onError = (err: unknown) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) });
  const add = useMutation({ mutationFn: () => api.post('/review-watch', { query: query.trim(), kind }), onSuccess: () => { setQuery(''); void done(); }, onError });
  const refresh = useMutation({ mutationFn: (id: string) => api.post(`/review-watch/${id}/refresh`, {}), onSuccess: done, onError });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/review-watch/${id}`), onSuccess: done, onError });
  const rows = list.data || [];
  return (
    <Stack gap="md">
      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <Text size="sm" c="dimmed">{t('webLeadhood.sdApps.reviews.help')}</Text>
          <Group align="flex-end" wrap="wrap">
            <TextInput id="watch-query" style={{ flex: '1 1 280px' }} label={t('webLeadhood.sdApps.reviews.query')} placeholder="Deccan Dental Clinic Pune" value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
            <SegmentedControl
              value={kind}
              onChange={(v) => setKind(v as 'own' | 'competitor')}
              data={[
                { value: 'own', label: t('webLeadhood.sdApps.reviews.own') },
                { value: 'competitor', label: t('webLeadhood.sdApps.reviews.competitor') },
              ]}
            />
            <Button leftSection={<IconRadar size={16} />} disabled={query.trim().length < 3} loading={add.isPending} onClick={() => add.mutate()}>
              {t('webLeadhood.sdApps.reviews.add')}
            </Button>
          </Group>
        </Stack>
      </Card>
      {list.isLoading ? (
        <Group justify="center" p="xl"><Loader /></Group>
      ) : !rows.length ? (
        <Alert color="info" variant="light">{t('webLeadhood.sdApps.reviews.empty')}</Alert>
      ) : (
        <SimpleGrid cols={{ base: 1, md: 2 }}>
          {rows.map((w) => (
            <Card key={w.id} withBorder radius="md" padding="md">
              <Stack gap="xs">
                <Group justify="space-between" wrap="nowrap" align="flex-start">
                  <div style={{ minWidth: 0 }}>
                    <Group gap="xs">
                      <Text fw={600} truncate>{w.place?.name || w.label}</Text>
                      <Badge size="sm" variant="light" color={w.kind === 'own' ? 'info' : 'neutral'}>
                        {w.kind === 'own' ? t('webLeadhood.sdApps.reviews.own') : t('webLeadhood.sdApps.reviews.competitor')}
                      </Badge>
                    </Group>
                    {w.place?.rating != null && (
                      <Text size="sm" c="dimmed">{t('webLeadhood.sdApps.reviews.overall', { rating: w.place.rating, count: w.place.reviews ?? 0 })}</Text>
                    )}
                  </div>
                  <Group gap={4} wrap="nowrap">
                    <Button size="xs" variant="light" leftSection={<IconRefresh size={14} />} loading={refresh.isPending && refresh.variables === w.id} onClick={() => refresh.mutate(w.id)}>
                      {t('webLeadhood.sdApps.reviews.refresh')}
                    </Button>
                    <Button size="xs" variant="subtle" color="danger" aria-label={t('webLeadhood.sdApps.reviews.remove')} onClick={() => remove.mutate(w.id)}>
                      <IconTrash size={14} />
                    </Button>
                  </Group>
                </Group>
                {w.last && (
                  <>
                    {w.last.recentAverage != null && (
                      <Badge variant="light" color={w.last.recentAverage < 3.5 ? 'danger' : w.last.recentAverage < 4.2 ? 'warning' : 'success'} style={{ alignSelf: 'flex-start' }}>
                        {t('webLeadhood.sdApps.reviews.recent', { n: w.last.read, avg: w.last.recentAverage })}
                      </Badge>
                    )}
                    <Text size="xs" fw={600} c="dimmed" tt="uppercase">{t('webLeadhood.sdApps.reviews.low')}</Text>
                    {w.last.low.length ? (
                      w.last.low.map((r, i) => (
                        <Text key={i} size="sm">
                          <Text span fw={700} c="danger">{r.rating}★</Text> “{r.text}”{r.date ? <Text span size="xs" c="dimmed"> · {r.date}</Text> : null}
                        </Text>
                      ))
                    ) : (
                      <Text size="sm" c="dimmed">{t('webLeadhood.sdApps.reviews.noLow')}</Text>
                    )}
                  </>
                )}
                {w.checkedAt && (
                  <Text size="xs" c="dimmed">
                    {t('webLeadhood.sdApps.checked', { date: dayjs(w.checkedAt).format('D MMM, HH:mm') })}
                    {w.last ? ` · ${t('webLeadhood.sdApps.credits', { n: w.last.credits })}` : ''}
                  </Text>
                )}
              </Stack>
            </Card>
          ))}
        </SimpleGrid>
      )}
    </Stack>
  );
}
