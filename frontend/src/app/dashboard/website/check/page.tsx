'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Accordion,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Group,
  Loader,
  RingProgress,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  ThemeIcon,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconArrowLeft, IconBrandGoogle, IconBrandWhatsapp, IconBulb, IconCheck, IconCircleCheck, IconSearch, IconX } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { APP_MESSAGES, useT, type AppKey } from '@/i18n/app';
import { WebsiteApplyChanges } from '@/components/website/WebsiteApplyChanges';
import { WebsiteFixPack } from '@/components/website/WebsiteFixPack';
import { WebsiteCheckService, type FindingLevel, type WebsiteCheck, type WebsiteFinding } from '@/services/website-check.service';
import { VisibilityCard } from '@/components/scrapingdog-apps/ScrapingdogApps';

const LEVEL_COLOR: Record<FindingLevel, string> = { critical: 'danger', warn: 'warning', tip: 'info' };
const LEVELS: FindingLevel[] = ['critical', 'warn', 'tip'];

/** G7.1: paste a website link, get a score and the fixes that matter, in order. */
export default function WebsiteCheckPage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [url, setUrl] = useState('');
  const [competitors, setCompetitors] = useState(['', '', '']);
  const [openId, setOpenId] = useState<string | null>(null);

  const { data: history = [] } = useQuery({ queryKey: ['website-checks'], queryFn: () => WebsiteCheckService.list() });
  const shownId = openId ?? history[0]?.id ?? null;
  const { data: check } = useQuery({
    queryKey: ['website-check', shownId],
    queryFn: () => WebsiteCheckService.get(shownId!),
    enabled: Boolean(shownId),
    // Poll while it runs; a check takes about a minute.
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 3000 : false),
  });
  // When the shown check finishes, refresh the history list's badge.
  const finished = check && check.status !== 'running' ? check.id : null;
  useEffect(() => {
    if (finished) void queryClient.invalidateQueries({ queryKey: ['website-checks'] });
  }, [finished, queryClient]);

  const start = useMutation({
    mutationFn: () => WebsiteCheckService.start(url, competitors.map((c) => c.trim()).filter(Boolean)),
    onSuccess: (c) => {
      setOpenId(c.id);
      queryClient.setQueryData(['website-check', c.id], c);
      void queryClient.invalidateQueries({ queryKey: ['website-checks'] });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  return (
    <Box maw={1100}>
      <Button component={Link} href="/dashboard/website" variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />} mb="xs">
        {t('webMore.website.visualBack')}
      </Button>
      <Group justify="space-between" wrap="wrap">
        <Title order={2}>{t('webCheck.title')}</Title>
        <Group gap={4}>
          <Button component={Link} href="/dashboard/website/widget" variant="subtle" size="xs" leftSection={<IconBrandWhatsapp size={14} />}>
            {t('webWidget.nav')}
          </Button>
          <Button component={Link} href="/dashboard/website/search" variant="subtle" size="xs" leftSection={<IconBrandGoogle size={14} />}>
            {t('webSearch.open')}
          </Button>
        </Group>
      </Group>
      <Text c="dimmed" mb="md" maw={760}>
        {t('webCheck.subtitle')}
      </Text>

      {/* Live Google and AI visibility, through Scrapingdog. */}
      <Box mb="lg">
        <VisibilityCard />
      </Box>

      <Group align="flex-start" gap="lg" wrap="wrap">
        <Stack style={{ flex: 1, minWidth: 320 }} gap="md">
          <Card withBorder radius="md" p="md">
            <TextInput
              label={t('webCheck.urlLabel')}
              placeholder="www.yourbusiness.com"
              value={url}
              onChange={(e) => setUrl(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && url.trim()) start.mutate();
              }}
            />
            <Text size="sm" fw={500} mt="md">
              {t('webCheck.competitorsLabel')}
            </Text>
            <Text size="xs" c="dimmed" mb={6}>
              {t('webCheck.competitorsHelp')}
            </Text>
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs">
              {competitors.map((c, i) => (
                <TextInput
                  key={i}
                  size="xs"
                  placeholder={`competitor${i + 1}.com`}
                  value={c}
                  onChange={(e) => {
                    const value = e.currentTarget.value;
                    setCompetitors((list) => list.map((x, j) => (j === i ? value : x)));
                  }}
                />
              ))}
            </SimpleGrid>
            <Group mt="md">
              <Button leftSection={<IconSearch size={16} />} loading={start.isPending} disabled={!url.trim()} onClick={() => start.mutate()}>
                {t('webCheck.start')}
              </Button>
            </Group>
          </Card>

          {check && <CheckResult check={check} />}
        </Stack>

        {history.length > 0 && (
          <Card withBorder radius="md" p="sm" w={280}>
            <Text size="sm" fw={600} mb="xs">
              {t('webCheck.history')}
            </Text>
            <Stack gap={4}>
              {history.map((h) => (
                <UnstyledButton key={h.id} onClick={() => setOpenId(h.id)} aria-pressed={h.id === shownId}>
                  <Group justify="space-between" wrap="nowrap" gap="xs" p={6} style={{ borderRadius: 6, background: h.id === shownId ? 'var(--mantine-color-default-hover)' : undefined }}>
                    <div style={{ minWidth: 0 }}>
                      <Text size="sm" truncate>
                        {h.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {dayjs(h.createdAt).format('D MMM, HH:mm')}
                        {h.source === 'weekly' ? ` · ${t('webWidget.weekly')}` : ''}
                      </Text>
                    </div>
                    {h.status === 'done' ? (
                      <Badge variant="light" color={scoreColor(h.score ?? 0)} style={{ flexShrink: 0 }}>
                        {h.score}
                      </Badge>
                    ) : (
                      <Badge variant="light" color={h.status === 'failed' ? 'danger' : 'neutral'} style={{ flexShrink: 0 }}>
                        {h.status === 'failed' ? t('webCheck.statusFailed') : t('webCheck.statusRunning')}
                      </Badge>
                    )}
                  </Group>
                </UnstyledButton>
              ))}
            </Stack>
          </Card>
        )}
      </Group>
    </Box>
  );
}

const scoreColor = (score: number) => (score >= 80 ? 'success' : score >= 50 ? 'warning' : 'danger');

function findingText(t: ReturnType<typeof useT>['t'], f: WebsiteFinding, kind: 'f' | 'fix'): string | null {
  const key = `webCheck.${kind}_${f.id}`;
  return key in APP_MESSAGES ? t(key as AppKey, f.params) : null;
}

function CheckResult({ check }: { check: WebsiteCheck }) {
  const { t } = useT();
  if (check.status === 'running') {
    return (
      <Card withBorder radius="md" p="md">
        <Group gap="sm">
          <Loader size="sm" />
          <Text>{t('webCheck.running')}</Text>
        </Group>
      </Card>
    );
  }
  if (check.status === 'failed' || !check.report) {
    return (
      <Card withBorder radius="md" p="md">
        <Group gap="sm" align="flex-start">
          <ThemeIcon color="danger" variant="light">
            <IconX size={16} />
          </ThemeIcon>
          <div>
            <Text fw={600}>{t('webCheck.failed')}</Text>
            <Text size="sm">{check.error}</Text>
          </div>
        </Group>
      </Card>
    );
  }
  const r = check.report;
  const byLevel = (level: FindingLevel) => r.findings.filter((f) => f.level === level && findingText(t, f, 'f'));

  return (
    <Stack gap="md">
      <Card withBorder radius="md" p="md">
        <Group gap="lg" wrap="wrap">
          <RingProgress
            size={110}
            thickness={10}
            roundCaps
            sections={[{ value: r.score, color: scoreColor(r.score) }]}
            label={
              <Text ta="center" fw={700} size="xl">
                {r.score}
              </Text>
            }
          />
          <Stack gap={4}>
            <Anchor href={r.finalUrl} target="_blank" rel="noopener noreferrer" fw={600}>
              {r.finalUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}
            </Anchor>
            <Text size="sm" c="dimmed">
              {t('webCheck.pagesChecked', { n: r.pagesChecked })} {r.stoppedEarly ? t('webCheck.stoppedEarly') : ''} · {dayjs(r.checkedAt).format('D MMM YYYY, HH:mm')}
            </Text>
            <Text size="sm">
              {t('webCheck.phoneSpeed')}:{' '}
              {r.speed ? (
                <>
                  <Badge variant="light" color={scoreColor(r.speed.score)}>
                    {r.speed.score}/100
                  </Badge>{' '}
                  {r.speed.lcpMs !== null && (
                    <Text span size="xs" c="dimmed">
                      {t('webCheck.lcp', { s: (r.speed.lcpMs / 1000).toFixed(1) })}
                    </Text>
                  )}
                </>
              ) : (
                <Text span c="dimmed">
                  {t('webCheck.speedNotMeasured')}
                </Text>
              )}
            </Text>
            {/* G12.5: ready for AI answers; what to fix is on the AI answers page. */}
            {r.ai ? (
              <Text size="sm">
                {t('webAiAnswers.webScore', { n: r.ai.score })}{' '}
                <Anchor component={Link} href="/dashboard/website/ai-answers?tab=website" size="sm">
                  {t('webAiAnswers.webSee')}
                </Anchor>
              </Text>
            ) : null}
            <Group gap={6}>
              {LEVELS.map((l) => (
                <Badge key={l} variant="light" color={LEVEL_COLOR[l]}>
                  {byLevel(l).length} · {t(l === 'critical' ? 'webCheck.levelCritical' : l === 'warn' ? 'webCheck.levelWarn' : 'webCheck.levelTip')}
                </Badge>
              ))}
            </Group>
          </Stack>
        </Group>
      </Card>

      <Card withBorder radius="md" p="md">
        {r.findings.length === 0 ? (
          <Group gap="xs">
            <IconCircleCheck size={18} />
            <Text>{t('webCheck.nothing')}</Text>
          </Group>
        ) : (
          <Stack gap="md">
            {LEVELS.map((level) =>
              byLevel(level).length ? (
                <div key={level}>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={6}>
                    {t(level === 'critical' ? 'webCheck.levelCritical' : level === 'warn' ? 'webCheck.levelWarn' : 'webCheck.levelTip')}
                  </Text>
                  <Stack gap="sm">
                    {byLevel(level).map((f) => (
                      <Group key={f.id} align="flex-start" wrap="nowrap" gap="sm">
                        <ThemeIcon size={22} radius="xl" variant="light" color={LEVEL_COLOR[f.level]}>
                          {f.level === 'tip' ? <IconBulb size={13} /> : <IconAlertTriangle size={13} />}
                        </ThemeIcon>
                        <div style={{ minWidth: 0 }}>
                          <Text size="sm" fw={600}>
                            {findingText(t, f, 'f')}
                          </Text>
                          <Text size="sm" c="dimmed">
                            {findingText(t, f, 'fix')}
                          </Text>
                          {f.examples && f.examples.length > 0 && (
                            <Text size="xs" c="dimmed" mt={2}>
                              {t('webCheck.examples')}:{' '}
                              {f.examples.map((e, i) => (
                                <React.Fragment key={e}>
                                  {i > 0 && ', '}
                                  {/^https?:/.test(e) ? (
                                    <Anchor href={e} target="_blank" rel="noopener noreferrer" size="xs">
                                      {e.replace(/^https?:\/\/[^/]+/, '') || '/'}
                                    </Anchor>
                                  ) : (
                                    e
                                  )}
                                </React.Fragment>
                              ))}
                            </Text>
                          )}
                        </div>
                      </Group>
                    ))}
                  </Stack>
                </div>
              ) : null,
            )}
          </Stack>
        )}
      </Card>

      <WebsiteFixPack check={check} />

      {check.fixPack && <WebsiteApplyChanges check={check} />}

      {r.competitors.length > 0 && <Competitors check={check} />}

      <Accordion variant="contained" radius="md">
        <Accordion.Item value="pages">
          <Accordion.Control>
            {t('webCheck.pages')} ({r.pages.length})
          </Accordion.Control>
          <Accordion.Panel>
            <Table.ScrollContainer minWidth={560} type="native">
              <Table striped fz="sm">
                <Table.Tbody>
                  {r.pages.map((p) => (
                    <Table.Tr key={p.url}>
                      <Table.Td>
                        <Anchor href={p.url} target="_blank" rel="noopener noreferrer" size="sm">
                          {p.url.replace(/^https?:\/\/[^/]+/, '') || '/'}
                        </Anchor>
                      </Table.Td>
                      <Table.Td>{p.title || '—'}</Table.Td>
                      <Table.Td>
                        <Badge variant="light" color={p.status >= 200 && p.status < 400 ? 'success' : 'danger'}>
                          {p.status || '—'}
                        </Badge>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
    </Stack>
  );
}

function Competitors({ check }: { check: WebsiteCheck }) {
  const { t } = useT();
  const r = check.report!;
  const home = r.pages[0];
  const yesNo = (v: boolean | undefined) =>
    v ? <IconCheck size={16} color="var(--mantine-color-success-6)" /> : <IconX size={16} color="var(--mantine-color-danger-6)" />;
  const ownSchema = r.findings.every((f) => f.id !== 'no_business_schema');
  return (
    <Card withBorder radius="md" p="md">
      <Text fw={600} mb="xs">
        {t('webCheck.competitors')}
      </Text>
      <Table.ScrollContainer minWidth={560} type="native">
        <Table fz="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webCheck.colSite')}</Table.Th>
              <Table.Th>{t('webCheck.colDescription')}</Table.Th>
              <Table.Th>{t('webCheck.colH1')}</Table.Th>
              <Table.Th>{t('webCheck.colSchema')}</Table.Th>
              <Table.Th>{t('webCheck.colWhatsapp')}</Table.Th>
              <Table.Th>{t('webCheck.colWords')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            <Table.Tr>
              <Table.Td fw={600}>{t('webCheck.you')}</Table.Td>
              <Table.Td>{yesNo(!r.findings.some((f) => f.id === 'missing_descriptions' && f.examples?.includes(home?.url ?? '')))}</Table.Td>
              <Table.Td>{yesNo(!r.findings.some((f) => f.id === 'missing_h1' && f.examples?.includes(home?.url ?? '')))}</Table.Td>
              <Table.Td>{yesNo(ownSchema)}</Table.Td>
              <Table.Td>{yesNo(!r.findings.some((f) => f.id === 'no_whatsapp'))}</Table.Td>
              <Table.Td>{home?.words ?? '—'}</Table.Td>
            </Table.Tr>
            {r.competitors.map((c) => (
              <Table.Tr key={c.url}>
                <Table.Td>
                  <Anchor href={c.url} target="_blank" rel="noopener noreferrer" size="sm">
                    {c.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}
                  </Anchor>
                </Table.Td>
                {c.ok ? (
                  <>
                    <Table.Td>{yesNo(c.hasDescription)}</Table.Td>
                    <Table.Td>{yesNo(c.h1)}</Table.Td>
                    <Table.Td>{yesNo((c.schema ?? []).some((s) => /Business|Organization|Store/i.test(s)))}</Table.Td>
                    <Table.Td>{yesNo(c.whatsapp)}</Table.Td>
                    <Table.Td>{c.words ?? '—'}</Table.Td>
                  </>
                ) : (
                  <Table.Td colSpan={5} c="dimmed">
                    {t('webCheck.unreachable')}
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Card>
  );
}
