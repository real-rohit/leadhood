'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Group,
  List,
  Modal,
  Progress,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconPlus, IconRefresh, IconTrash } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT, type AppKey } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { AiAnswersService, type AiAnswers, type AiQuestionSource } from '@/services/ai-answers.service';
import { SitesService } from '@/services/sites.service';
import { WebsiteAiReadiness } from '@/components/website/ai/WebsiteAiReadiness';
import { AiListings } from '@/components/website/ai/AiListings';

type Tab = 'answers' | 'website' | 'listings';

const SOURCE_KEYS: Record<AiQuestionSource, AppKey> = {
  owner: 'webAiAnswers.srcOwner',
  inbox: 'webAiAnswers.srcInbox',
  search: 'webAiAnswers.srcSearch',
  suggested: 'webAiAnswers.srcSuggested',
};

type Question = AiAnswers['questions'][number];

function Stat({ label, value, help }: { label: string; value: string; help?: string }) {
  return (
    <Card withBorder radius="md" p="md">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} fz={26}>
        {value}
      </Text>
      {help ? (
        <Text size="xs" c="dimmed">
          {help}
        </Text>
      ) : null}
    </Card>
  );
}

/** The latest answer to one question: what Gemini said and the sites it cited. */
function AnswerModal({ question, onClose }: { question: Question | null; onClose: () => void }) {
  const { t } = useT();
  const c = question?.latest;
  return (
    <Modal opened={Boolean(question)} onClose={onClose} title={question?.question} size="lg">
      {c ? (
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            {t('webAiAnswers.askedOn', { date: dayjs(c.checkedAt).format('D MMM YYYY') })}
          </Text>
          {c.error ? (
            <Alert color="warning" variant="light">
              <Text size="sm">{c.error}</Text>
            </Alert>
          ) : (
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
              {c.answer}
            </Text>
          )}
          {c.sources.length ? (
            <div>
              <Text size="sm" fw={500}>
                {t('webAiAnswers.sources')}
              </Text>
              <List size="sm">
                {c.sources.map((s) => (
                  <List.Item key={s.url}>
                    <Anchor href={s.url} target="_blank" rel="noopener noreferrer">
                      {s.domain}
                    </Anchor>
                  </List.Item>
                ))}
              </List>
            </div>
          ) : null}
        </Stack>
      ) : null}
    </Modal>
  );
}

/**
 * G12.4: how often AI answers name the business. The questions it tracks are asked to Gemini
 * with Google Search every week, as a customer would ask them; each shows whether the business
 * was named (and in which place), whether its website was cited, and who was named instead.
 */
export default function AiAnswersPage() {
  const { t } = useT();
  const { hasPermission } = usePermissions();
  const canEdit = hasPermission(Permission.MANAGE_MARKETING);
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState<Question | null>(null);
  // The tab is kept in the address, so a link can open "Your website" or "Listings".
  const [tab, setTabState] = useState<Tab>('answers');
  useEffect(() => {
    const t0 = new URLSearchParams(window.location.search).get('tab');
    if (t0 === 'website' || t0 === 'listings') setTabState(t0);
  }, []);
  const setTab = (next: Tab) => {
    setTabState(next);
    window.history.replaceState(null, '', next === 'answers' ? window.location.pathname : `${window.location.pathname}?tab=${next}`);
  };
  const { data, isLoading } = useQuery({
    queryKey: ['ai-answers'],
    queryFn: () => AiAnswersService.overview(),
    // While a check runs, the answers come in one by one.
    refetchInterval: (q) => (q.state.data?.running ? 5000 : false),
  });
  const { data: suggestions } = useQuery({
    queryKey: ['ai-answers-suggestions', data?.questions.length ?? 0],
    queryFn: () => AiAnswersService.suggestions(),
    enabled: canEdit && Boolean(data),
  });
  const { data: stats } = useQuery({ queryKey: ['site-stats', 30], queryFn: () => SitesService.stats(30) });

  const set = (next: AiAnswers) => queryClient.setQueryData(['ai-answers'], next);
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const add = useMutation({
    mutationFn: (list: { question: string; source?: AiQuestionSource }[]) => AiAnswersService.add(list),
    onSuccess: (next) => {
      set(next);
      setDraft('');
    },
    onError,
  });
  const remove = useMutation({ mutationFn: (id: string) => AiAnswersService.remove(id), onSuccess: set, onError });
  const check = useMutation({
    mutationFn: () => AiAnswersService.checkNow(),
    onSuccess: () => {
      notifications.show({ color: 'green', message: t('webAiAnswers.checkStarted') });
      void queryClient.invalidateQueries({ queryKey: ['ai-answers'] });
    },
    onError,
  });

  const pct = (n: number | null | undefined) => (n === null || n === undefined ? '–' : `${n}%`);
  const room = data ? data.limit - data.questions.length : 0;

  return (
    <Box maw={1100}>
      <Button component={Link} href="/dashboard/website" variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />} mb="xs">
        {t('webMore.website.visualBack')}
      </Button>
      <Group justify="space-between" align="flex-start">
        <div>
          <Title order={2}>{t('webAiAnswers.title')}</Title>
          <Text c="dimmed" mb="md" maw={760}>
            {t('webAiAnswers.subtitle')}
          </Text>
        </div>
        {canEdit && tab === 'answers' && data?.questions.length ? (
          <Button variant="default" leftSection={<IconRefresh size={16} />} loading={check.isPending || data.running} onClick={() => check.mutate()}>
            {t('webAiAnswers.checkNow')}
          </Button>
        ) : null}
      </Group>

      {/* G12.5 / G12.6: the business's own website, and its listings, for AI answers. */}
      <Tabs value={tab} onChange={(v) => setTab((v as Tab) ?? 'answers')} keepMounted={false} mb="md">
        <Tabs.List>
          <Tabs.Tab value="answers">{t('webAiAnswers.tabAnswers')}</Tabs.Tab>
          <Tabs.Tab value="website">{t('webAiAnswers.tabWebsite')}</Tabs.Tab>
          <Tabs.Tab value="listings">{t('webAiAnswers.tabListings')}</Tabs.Tab>
        </Tabs.List>
      </Tabs>
      {tab === 'website' ? <WebsiteAiReadiness canEdit={canEdit} /> : null}
      {tab === 'listings' ? <AiListings canEdit={canEdit} /> : null}

      {tab !== 'answers' || isLoading || !data ? null : (
        <Stack>
          <Text size="xs" c="dimmed">
            {data.running
              ? t('webAiAnswers.running')
              : data.lastCheckedAt
                ? t('webAiAnswers.schedule', {
                    last: dayjs(data.lastCheckedAt).format('D MMM'),
                    next: dayjs(data.nextCheckAt).format('D MMM'),
                  })
                : data.questions.length
                  ? t('webAiAnswers.firstSoon')
                  : null}
          </Text>

          <SimpleGrid cols={{ base: 2, sm: 4 }}>
            <Stat label={t('webAiAnswers.namedPct')} value={pct(data.summary.namedPct)} help={t('webAiAnswers.ofQuestions', { n: data.summary.answered })} />
            <Stat label={t('webAiAnswers.firstPct')} value={pct(data.summary.firstPct)} />
            <Stat label={t('webAiAnswers.citedPct')} value={pct(data.summary.citedPct)} />
            <Stat
              label={t('webAiAnswers.aiVisits')}
              value={(stats?.ai?.visits ?? 0).toLocaleString()}
              help={t('webAiAnswers.aiVisitsHelp', { n: stats?.ai?.contacts ?? 0 })}
            />
          </SimpleGrid>

          {data.weeks.length > 1 ? (
            <Card withBorder radius="md" p="md">
              <Text fw={500} mb="xs">
                {t('webAiAnswers.trend')}
              </Text>
              <Stack gap={6}>
                {data.weeks.map((w) => (
                  <Group key={w.week} gap="sm" wrap="nowrap">
                    <Text size="xs" w={70}>
                      {dayjs(w.week).format('D MMM')}
                    </Text>
                    <Progress value={w.namedPct ?? 0} style={{ flex: 1 }} aria-label={t('webAiAnswers.namedPct')} />
                    <Text size="xs" w={40} ta="right">
                      {pct(w.namedPct)}
                    </Text>
                  </Group>
                ))}
              </Stack>
            </Card>
          ) : null}

          <Card withBorder radius="md" p="md">
            <Group justify="space-between" mb="xs">
              <Text fw={500}>{t('webAiAnswers.questions')}</Text>
              <Text size="xs" c="dimmed">
                {t('webAiAnswers.count', { n: data.questions.length, max: data.limit })}
              </Text>
            </Group>
            {data.questions.length === 0 ? (
              <Text size="sm" c="dimmed" mb="sm">
                {t('webAiAnswers.empty')}
              </Text>
            ) : (
              <Table.ScrollContainer minWidth={560}>
                <Table verticalSpacing="xs">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('webAiAnswers.colQuestion')}</Table.Th>
                      <Table.Th>{t('webAiAnswers.colCited')}</Table.Th>
                      <Table.Th>{t('webAiAnswers.colInstead')}</Table.Th>
                      <Table.Th />
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {data.questions.map((q) => {
                      const c = q.latest;
                      return (
                        <Table.Tr key={q.id}>
                          <Table.Td>
                            <Text size="sm">{q.question}</Text>
                            <Group gap={6} mt={4}>
                              {!c ? (
                                <Text size="xs" c="dimmed">
                                  {t('webAiAnswers.notYet')}
                                </Text>
                              ) : c.error ? (
                                <Badge color="gray" variant="light">
                                  {t('webAiAnswers.failed')}
                                </Badge>
                              ) : c.mentioned ? (
                                <Badge color="green" variant="light">
                                  {c.rank ? t('webAiAnswers.namedAt', { n: c.rank }) : t('webAiAnswers.named')}
                                </Badge>
                              ) : (
                                <Badge color="red" variant="light">
                                  {t('webAiAnswers.notNamed')}
                                </Badge>
                              )}
                              <Text size="xs" c="dimmed">
                                {t(SOURCE_KEYS[q.source])}
                              </Text>
                            </Group>
                          </Table.Td>
                          <Table.Td>
                            {c && !c.error ? (
                              <Text size="sm">{c.cited ? t('webAiAnswers.yes') : t('webAiAnswers.no')}</Text>
                            ) : null}
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{c?.competitors.slice(0, 3).join(', ')}</Text>
                          </Table.Td>
                          <Table.Td>
                            <Group gap={4} justify="flex-end" wrap="nowrap">
                              {c ? (
                                <Button size="compact-xs" variant="subtle" onClick={() => setOpen(q)}>
                                  {t('webAiAnswers.seeAnswer')}
                                </Button>
                              ) : null}
                              {canEdit ? (
                                <Button
                                  size="compact-xs"
                                  variant="subtle"
                                  color="red"
                                  aria-label={t('webAiAnswers.remove')}
                                  onClick={async () => {
                                    if (await askConfirm(t('webAiAnswers.removeConfirm'), { danger: true })) remove.mutate(q.id);
                                  }}
                                >
                                  <IconTrash size={14} />
                                </Button>
                              ) : null}
                            </Group>
                          </Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
            {canEdit && room > 0 ? (
              <Stack gap="xs" mt="sm">
                <Group align="flex-end" wrap="nowrap">
                  <TextInput
                    style={{ flex: 1 }}
                    label={t('webAiAnswers.addLabel')}
                    placeholder={t('webAiAnswers.addPh')}
                    value={draft}
                    maxLength={300}
                    onChange={(e) => setDraft(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && draft.trim()) add.mutate([{ question: draft }]);
                    }}
                  />
                  <Button leftSection={<IconPlus size={16} />} disabled={!draft.trim()} loading={add.isPending} onClick={() => add.mutate([{ question: draft }])}>
                    {t('webAiAnswers.add')}
                  </Button>
                </Group>
                {suggestions?.length ? (
                  <div>
                    <Text size="xs" c="dimmed" mb={4}>
                      {t('webAiAnswers.suggestions')}
                    </Text>
                    <Group gap={6}>
                      {suggestions.slice(0, room).map((s) => (
                        <Button
                          key={s.question}
                          size="compact-xs"
                          variant="light"
                          leftSection={<IconPlus size={12} />}
                          onClick={() => add.mutate([s])}
                          title={t(SOURCE_KEYS[s.source])}
                        >
                          {s.question}
                        </Button>
                      ))}
                    </Group>
                  </div>
                ) : null}
                <Text size="xs" c="dimmed">
                  {t('webAiAnswers.costNote')}
                </Text>
              </Stack>
            ) : null}
          </Card>

          {data.competitors.length || data.citedSites.length ? (
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <Card withBorder radius="md" p="md">
                <Text fw={500}>{t('webAiAnswers.instead')}</Text>
                <Text size="xs" c="dimmed" mb="xs">
                  {t('webAiAnswers.insteadHelp')}
                </Text>
                <List size="sm">
                  {data.competitors.map((c) => (
                    <List.Item key={c.name}>{t('webAiAnswers.inAnswers', { name: c.name, n: c.answers })}</List.Item>
                  ))}
                </List>
              </Card>
              <Card withBorder radius="md" p="md">
                <Text fw={500}>{t('webAiAnswers.citedSites')}</Text>
                <Text size="xs" c="dimmed" mb="xs">
                  {t('webAiAnswers.citedSitesHelp')}
                </Text>
                <List size="sm">
                  {data.citedSites.map((c) => (
                    <List.Item key={c.name}>{t('webAiAnswers.inAnswers', { name: c.name, n: c.answers })}</List.Item>
                  ))}
                </List>
              </Card>
            </SimpleGrid>
          ) : null}
        </Stack>
      )}
      <AnswerModal question={open} onClose={() => setOpen(null)} />
    </Box>
  );
}
