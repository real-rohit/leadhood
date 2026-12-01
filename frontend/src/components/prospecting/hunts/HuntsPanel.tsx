'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ActionIcon, Alert, Anchor, Badge, Button, Card, Group, Loader, Menu, NumberInput, PasswordInput, Select, SimpleGrid, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBell, IconDots, IconKey, IconPlugConnected, IconRadar, IconSparkles, IconTarget } from '@tabler/icons-react';
import { askConfirm } from '@/components/common/ConfirmHost';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { translateServerText } from '@/i18n/languages';
import { errorMessage } from '@/components/email-marketing/types';
import { BASE, StatusBadge, type Settings } from '../shared';
import { scoreColor, type HuntRow } from './types';

const COUNTRIES = [
  { value: 'in', label: 'India' },
  { value: 'us', label: 'United States' },
  { value: 'uk', label: 'United Kingdom' },
  { value: 'ae', label: 'United Arab Emirates' },
  { value: 'sg', label: 'Singapore' },
  { value: 'au', label: 'Australia' },
  { value: 'ca', label: 'Canada' },
];

/** Prospecting → Hunts: start a hunt in plain English (or from suggestions), see past hunts. */
export function HuntsPanel({ settings }: { settings?: Settings }) {
  const { t } = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const [query, setQuery] = useState('');
  const [country, setCountry] = useState('in');
  const [maxCompanies, setMaxCompanies] = useState<number>(20);
  const [creditBudget, setCreditBudget] = useState<number>(400);
  const [goal, setGoal] = useState('');
  const [website, setWebsite] = useState('');
  const [ideas, setIdeas] = useState<string[]>([]);

  const hunts = useQuery<HuntRow[]>({
    queryKey: ['hunts'],
    queryFn: () => api.get(`${BASE}/hunts`),
    refetchInterval: (q) => (q.state.data?.some((h) => h.status === 'building') ? 5_000 : false),
  });

  const create = useMutation({
    mutationFn: () => api.post<HuntRow>(`${BASE}/hunts`, { query: query.trim(), country, maxCompanies, creditBudget }),
    onSuccess: (h) => {
      qc.invalidateQueries({ queryKey: ['hunts'] });
      router.push(`/dashboard/prospecting/hunts/${h.id}`);
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });
  const draft = useMutation({
    mutationFn: () => api.post<{ hunts: string[]; country: string }>(`${BASE}/hunts/draft`, { goal: goal.trim() || undefined, website: website.trim() || undefined }),
    onSuccess: (r) => {
      setIdeas(r.hunts);
      if (r.country) setCountry(r.country);
      if (!r.hunts.length) notifications.show({ color: 'caution', message: t('webLeadhood.hunt.noIdeas') });
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`${BASE}/hunts/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['hunts'] }),
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  const blocked = settings && !settings.scrapingdogKeySet && !settings.demoMode;
  const rows = hunts.data || [];

  return (
    <Stack gap="md">
      {blocked && <ScrapingdogKeyStep hasDemos={rows.some((h) => h.sample)} />}
      <Card withBorder radius="md" padding="md" style={blocked ? { opacity: 0.6 } : undefined}>
        <Stack gap="sm">
          <Group gap="xs">
            <IconTarget size={18} />
            <Text fw={600}>{t('webLeadhood.hunt.newTitle')}</Text>
          </Group>
          <Text size="sm" c="dimmed">{t('webLeadhood.hunt.newHelp')}</Text>
          {settings?.aiProvider === 'none' && <Alert color="info" variant="light">{t('webLeadhood.hunt.needAi')}</Alert>}
          <TextInput
            size="md"
            label={t('webLeadhood.hunt.query')}
            placeholder={t('webLeadhood.hunt.queryPlaceholder')}
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => e.key === 'Enter' && query.trim().length >= 8 && !create.isPending && create.mutate()}
          />
          {!!ideas.length && (
            <Group gap="xs">
              {ideas.map((i) => (
                <Badge key={i} variant="light" color="info" style={{ cursor: 'pointer', textTransform: 'none' }} onClick={() => setQuery(i)}>
                  {i}
                </Badge>
              ))}
            </Group>
          )}
          <SimpleGrid cols={{ base: 1, sm: 3 }}>
            <Select label={t('webLeadhood.hunt.country')} value={country} onChange={(v) => setCountry(v || 'in')} data={COUNTRIES} allowDeselect={false} />
            <NumberInput label={t('webLeadhood.hunt.maxCompanies')} min={5} max={60} value={maxCompanies} onChange={(v) => setMaxCompanies(Number(v) || 20)} />
            <NumberInput label={t('webLeadhood.hunt.budget')} description={t('webLeadhood.hunt.budgetHelp')} min={50} max={2000} step={50} value={creditBudget} onChange={(v) => setCreditBudget(Number(v) || 400)} />
          </SimpleGrid>
          <Group justify="flex-end">
            <Button leftSection={<IconRadar size={16} />} disabled={query.trim().length < 8 || !!blocked} loading={create.isPending} onClick={() => create.mutate()}>
              {t('webLeadhood.hunt.start')}
            </Button>
          </Group>
        </Stack>
      </Card>

      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <Group gap="xs">
            <IconSparkles size={18} />
            <Text fw={600}>{t('webLeadhood.hunt.draftTitle')}</Text>
          </Group>
          <Text size="sm" c="dimmed">{t('webLeadhood.hunt.draftHelp')}</Text>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <Textarea autosize minRows={2} label={t('webLeadhood.hunt.goal')} placeholder={t('webLeadhood.hunt.goalPlaceholder')} value={goal} onChange={(e) => setGoal(e.currentTarget.value)} />
            <TextInput label={t('webLeadhood.hunt.website')} placeholder="https://" value={website} onChange={(e) => setWebsite(e.currentTarget.value)} />
          </SimpleGrid>
          <Group justify="flex-end">
            <Button variant="light" leftSection={<IconSparkles size={16} />} loading={draft.isPending} disabled={!goal.trim() && !website.trim()} onClick={() => draft.mutate()}>
              {t('webLeadhood.hunt.draft')}
            </Button>
          </Group>
        </Stack>
      </Card>

      {hunts.error ? (
        <Alert color="danger">{(hunts.error as Error).message}</Alert>
      ) : hunts.isLoading ? (
        <Group justify="center" p="xl"><Loader /></Group>
      ) : !rows.length ? (
        <Card withBorder padding="xl" radius="md" ta="center">
          <IconRadar size={36} style={{ margin: '0 auto', opacity: 0.5 }} />
          <Text fw={600} mt="sm">{t('webLeadhood.hunt.emptyTitle')}</Text>
          <Text size="sm" c="dimmed">{t('webLeadhood.hunt.emptyHelp')}</Text>
        </Card>
      ) : (
        rows.map((h) => (
          <Card key={h.id} withBorder padding="md" radius="md" style={{ cursor: 'pointer' }} onClick={() => router.push(`/dashboard/prospecting/hunts/${h.id}`)}>
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <Stack gap={4} style={{ minWidth: 0 }}>
                <Group gap="xs">
                  <Text fw={600} truncate>{h.name}</Text>
                  {h.sample ? <Badge variant="light" color="info">{t('webLeadhood.hunt.demoBadge')}</Badge> : <StatusBadge status={h.status} />}
                  {h.monitor?.enabled && (
                    <Badge variant="light" color="info" leftSection={<IconBell size={12} />}>
                      {t('webLeadhood.monitor.every', { n: h.monitor.everyHours })}
                    </Badge>
                  )}
                </Group>
                <Text size="sm" c="dimmed">
                  {t('webLeadhood.hunt.rowSummary', { companies: h.companies, hot: h.hotCompanies, credits: h.hunt?.lastCredits ?? 0 })}
                </Text>
                {h.lastError && <Text size="xs" c="danger">{translateServerText(h.lastError)}</Text>}
              </Stack>
              <Group gap="xs" wrap="nowrap">
                {h.companies > 0 && (
                  <Badge size="lg" variant="light" color={scoreColor(h.topScore)}>
                    {t('webLeadhood.hunt.top', { n: h.topScore })}
                  </Badge>
                )}
                {!h.sample && <Menu withinPortal position="bottom-end">
                  <Menu.Target>
                    <ActionIcon variant="subtle" aria-label={t('app.more')} onClick={(e) => e.stopPropagation()}>
                      <IconDots size={16} />
                    </ActionIcon>
                  </Menu.Target>
                  <Menu.Dropdown onClick={(e) => e.stopPropagation()}>
                    <Menu.Item color="danger" onClick={() => void askConfirm(t('app.areYouSure'), { danger: true }).then((ok) => ok && remove.mutate(h.id))}>
                      {t('app.delete')}
                    </Menu.Item>
                  </Menu.Dropdown>
                </Menu>}
              </Group>
            </Group>
          </Card>
        ))
      )}
    </Stack>
  );
}

/** Before the first hunt: test the account's own Scrapingdog key, and save it only when it works. */
function ScrapingdogKeyStep({ hasDemos }: { hasDemos: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [key, setKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const connect = useMutation({
    mutationFn: () =>
      api.post<{ ok: boolean; code?: string; creditsLeft?: number | null; creditsLimit?: number | null }>(`${BASE}/settings/scrapingdog-key`, { key: key.trim() }),
    onSuccess: (r) => {
      if (!r.ok) {
        setError(t(`webLeadhood.sd.test.${r.code || 'failed'}` as any));
        return;
      }
      setError(null);
      setKey('');
      qc.invalidateQueries({ queryKey: ['prospecting-settings'] });
      notifications.show({
        color: 'success',
        message:
          r.creditsLeft != null && r.creditsLimit != null
            ? t('webLeadhood.sd.testOk', { left: r.creditsLeft, limit: r.creditsLimit })
            : t('webLeadhood.sd.testOkShort'),
      });
    },
    onError: (err) => setError(errorMessage(err, t('app.failed'))),
  });
  return (
    <Card withBorder radius="md" padding="lg" style={{ borderColor: 'var(--mantine-primary-color-filled)' }}>
      <Stack gap="sm">
        <Group gap="xs">
          <IconKey size={18} />
          <Text fw={700}>{t('webLeadhood.keyStep.title')}</Text>
        </Group>
        <Text size="sm" c="dimmed">{t('webLeadhood.keyStep.help')}</Text>
        <Group align="flex-end" gap="sm" wrap="wrap">
          <PasswordInput
            id="scrapingdog-key"
            style={{ flex: '1 1 260px' }}
            label={t('webLeadhood.sd.key')}
            placeholder="sd_…"
            autoComplete="off"
            value={key}
            error={error}
            onChange={(e) => {
              setKey(e.currentTarget.value);
              setError(null);
            }}
            onKeyDown={(e) => e.key === 'Enter' && key.trim().length >= 8 && !connect.isPending && connect.mutate()}
          />
          <Button leftSection={<IconPlugConnected size={16} />} disabled={key.trim().length < 8} loading={connect.isPending} onClick={() => connect.mutate()}>
            {t('webLeadhood.keyStep.save')}
          </Button>
        </Group>
        <Text size="xs" c="dimmed">
          <Anchor href="https://www.scrapingdog.com/" target="_blank" rel="noopener noreferrer" size="xs">{t('webLeadhood.keyStep.getKey')}</Anchor>
          {hasDemos ? ` · ${t('webLeadhood.keyStep.demos')}` : ''}
        </Text>
      </Stack>
    </Card>
  );
}
