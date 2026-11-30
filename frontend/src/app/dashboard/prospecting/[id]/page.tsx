'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Menu,
  Pagination,
  Progress,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowLeft,
  IconBrandLinkedin,
  IconDownload,
  IconMailCheck,
  IconMail,
  IconMailSearch,
  IconPlayerPause,
  IconPlayerPlay,
  IconSearch,
  IconUserSearch,
  IconWriting,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { translateServerText } from '@/i18n/languages';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import { errorMessage } from '@/components/email-marketing/types';
import {
  BASE,
  EMAIL_COLOR,
  ListStats,
  STAGES,
  STAGE_COLOR,
  StatusBadge,
  listSummary,
  useListActions,
  type ListRow,
  type Person,
} from '@/components/prospecting/shared';
import { ResearchCompanies } from '@/components/prospecting/ResearchCompanies';
import { OpenerEditor } from '@/components/prospecting/OpenerEditor';

const STARTER_BODY =
  'Hi {{first_name|there}},\n\nI saw that you are {{title|leading purchase}} at {{company|your company}}. ';
// Research lists: the AI opening line per contact (R4) starts the email.
const RESEARCH_STARTER_BODY = 'Hi {{first_name|there}},\n\n{{opener}}\n\n';

/** One prospect list: its people, Send to the LinkedIn queue, Download CSV. */
export default function ProspectListPage() {
  const { t } = useT();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  useMcpHintsTab(null);
  const qc = useQueryClient();
  const act = useListActions();
  const [stage, setStage] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const PAGE = 50;
  useEffect(() => {
    const h = setTimeout(() => {
      setSearch(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(h);
  }, [q]);

  const list = useQuery<ListRow>({
    queryKey: ['prospect-list', id],
    queryFn: () => api.get(`${BASE}/lists/${id}`),
    refetchInterval: (qq) =>
      qq.state.data?.status === 'building' ? 5_000 : false,
  });
  const people = useQuery<{ total: number; people: Person[] }>({
    queryKey: ['prospect-people', id, stage, search, page],
    queryFn: () =>
      api.get(
        `${BASE}/lists/${id}/people?limit=${PAGE}&offset=${(page - 1) * PAGE}${stage ? `&stage=${stage}` : ''}${search ? `&q=${encodeURIComponent(search)}` : ''}`,
      ),
    refetchInterval: list.data?.status === 'building' ? 5_000 : false,
  });

  const toLinkedin = useMutation({
    mutationFn: () =>
      api.post<{ people: number; added: number }>(
        `${BASE}/lists/${id}/linkedin`,
        {},
      ),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['prospect-people', id] });
      qc.invalidateQueries({ queryKey: ['prospect-list', id] });
      notifications.show({
        color: 'success',
        message: r.people
          ? t('webProspecting.linkedinDone', { n: r.people })
          : t('webProspecting.linkedinNone'),
      });
    },
    onError: (err) =>
      notifications.show({
        color: 'danger',
        message: errorMessage(err, t('app.failed')),
      }),
  });

  const findPeople = useMutation({
    mutationFn: () => api.post(`${BASE}/lists/${id}/find-people`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['prospect-list', id] });
      qc.invalidateQueries({ queryKey: ['research-companies', id] });
    },
    onError: (err) =>
      notifications.show({
        color: 'danger',
        message: errorMessage(err, t('app.failed')),
      }),
  });

  const emailList = useMutation({
    mutationFn: async () => {
      const name = list.data?.name || '';
      const audience = await api.post<{ id: string }>(
        '/v1/email-marketing/audiences',
        { name, source: 'prospect_list', prospectListId: id },
      );
      return api.post<{ id: string }>('/v1/email-marketing/campaigns', {
        name,
        kind: 'cold',
        audienceId: audience.id,
        // Default content is data, so it is English (repo rule); the owner rewrites it in the editor.
        blocks: [
          {
            type: 'text',
            body:
              list.data?.source === 'research'
                ? RESEARCH_STARTER_BODY
                : STARTER_BODY,
          },
        ],
      });
    },
    onSuccess: (c) =>
      router.push(`/dashboard/email-marketing/campaigns/${c.id}`),
    onError: (err) =>
      notifications.show({
        color: 'danger',
        message: errorMessage(err, t('app.failed')),
      }),
  });

  const download = useMutation({
    mutationFn: (all: boolean) =>
      api.get<{ filename: string; csv: string; rows: number }>(
        `${BASE}/lists/${id}/export${all ? '?all=1' : ''}`,
      ),
    onSuccess: (r) => {
      const url = URL.createObjectURL(
        new Blob([r.csv], { type: 'text/csv;charset=utf-8' }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = r.filename;
      a.click();
      URL.revokeObjectURL(url);
    },
    onError: (err) =>
      notifications.show({
        color: 'danger',
        message: errorMessage(err, t('app.failed')),
      }),
  });

  if (list.error)
    return <Alert color="danger">{(list.error as Error).message}</Alert>;
  if (list.isLoading || !list.data)
    return (
      <Group justify="center" p="xl">
        <Loader />
      </Group>
    );
  const l = list.data;
  const rows = people.data?.people || [];
  const total = people.data?.total || 0;

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-start">
        <Stack gap={0} style={{ minWidth: 0 }}>
          <Anchor
            component="button"
            size="sm"
            onClick={() => router.push('/dashboard/prospecting')}
          >
            <Group gap={4}>
              <IconArrowLeft size={14} />
              {t('webProspecting.back')}
            </Group>
          </Anchor>
          <Group gap="xs">
            <Title order={2}>{l.name}</Title>
            <StatusBadge status={l.status} />
          </Group>
          <Text size="sm" c="dimmed">
            {listSummary(l, t)}
          </Text>
        </Stack>
        <Group gap="xs">
          {l.source === 'research' && l.status !== 'building' && (
            <Button
              leftSection={<IconUserSearch size={16} />}
              loading={findPeople.isPending}
              disabled={!l.companies?.approved}
              onClick={() =>
                void askConfirm(t('webProspecting.research.findPeopleConfirm', { n: l.companies?.approved ?? 0 })).then(
                  (ok) => ok && findPeople.mutate(),
                )
              }
            >
              {t('webProspecting.research.findPeople')}
            </Button>
          )}
          {l.source === 'linkedin' && l.status !== 'building' && (
            <Button
              leftSection={<IconMailSearch size={16} />}
              loading={act.isPending && act.variables?.id === l.id}
              disabled={!l.total}
              onClick={() =>
                void askConfirm(t('webProspecting.findEmailsConfirm')).then((ok) => ok && act.mutate({ id: l.id, action: 'find-emails' }))
              }
            >
              {t('webProspecting.findEmails')}
            </Button>
          )}
          {l.source === 'research' && l.status !== 'building' && l.total > 0 && (
            <Button
              variant="light"
              leftSection={<IconWriting size={16} />}
              loading={act.isPending && act.variables?.id === l.id}
              onClick={() =>
                void askConfirm(t('webProspecting.opener.writeConfirm')).then((ok) => ok && act.mutate({ id: l.id, action: 'write-openers' }))
              }
            >
              {t('webProspecting.opener.write')}
            </Button>
          )}
          {l.status !== 'building' && l.counts.enriched > 0 && (
            <Button
              variant="light"
              leftSection={<IconMailCheck size={16} />}
              loading={act.isPending && act.variables?.id === l.id}
              onClick={() =>
                void askConfirm(t('webProspecting.checkEmailsConfirm', { n: l.counts.enriched })).then(
                  (ok) => ok && act.mutate({ id: l.id, action: 'check-emails' }),
                )
              }
            >
              {t('webProspecting.checkEmails')}
            </Button>
          )}
          {l.source !== 'linkedin' &&
            ['draft', 'paused', 'failed'].includes(l.status) && (
              <Button
                leftSection={<IconPlayerPlay size={16} />}
                loading={act.isPending && act.variables?.id === l.id}
                onClick={() =>
                  void askConfirm(
                    l.source === 'research'
                      ? t('webProspecting.research.startListConfirm')
                      : t('webProspecting.startConfirm', { n: l.maxPeople }),
                  ).then((ok) => ok && act.mutate({ id: l.id, action: 'start' }))
                }
              >
                {l.status === 'draft'
                  ? t('webProspecting.action.start')
                  : t('webProspecting.action.resume')}
              </Button>
            )}
          {l.status === 'building' && (
            <Button
              variant="light"
              color="caution"
              leftSection={<IconPlayerPause size={16} />}
              loading={act.isPending && act.variables?.id === l.id}
              onClick={() => act.mutate({ id: l.id, action: 'pause' })}
            >
              {t('webProspecting.action.pause')}
            </Button>
          )}
          {/* Research lists have no people yet (decision makers come next), so nothing to send or download. */}
          {(l.source !== 'research' || l.total > 0) && (
            <>
              <Button
                variant="light"
                leftSection={<IconMail size={16} />}
                loading={emailList.isPending}
                disabled={!l.counts.verified}
                onClick={() => emailList.mutate()}
              >
                {t('webColdEmail.emailList')}
              </Button>
              <Button
                variant="light"
                leftSection={<IconBrandLinkedin size={16} />}
                loading={toLinkedin.isPending}
                disabled={!l.total}
                onClick={() =>
                  void askConfirm(t('webProspecting.linkedinConfirm')).then((ok) => ok && toLinkedin.mutate())
                }
              >
                {t('webProspecting.action.linkedin')}
              </Button>
              <Menu withinPortal position="bottom-end">
                <Menu.Target>
                  <Button
                    variant="light"
                    leftSection={<IconDownload size={16} />}
                    loading={download.isPending}
                    disabled={!l.total}
                  >
                    {t('webProspecting.action.download')}
                  </Button>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item onClick={() => download.mutate(false)}>
                    {t('webProspecting.download.usable')}
                  </Menu.Item>
                  <Menu.Item onClick={() => download.mutate(true)}>
                    {t('webProspecting.download.all')}
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            </>
          )}
        </Group>
      </Group>

      <Card withBorder padding="md" radius="md">
        <Stack gap={4}>
          {l.status === 'building' && (
            <Progress
              value={l.maxPeople ? (l.total / l.maxPeople) * 100 : 0}
              size="sm"
            />
          )}
          <ListStats list={l} />
          {l.lastError && (
            <Text size="xs" c="danger">
              {translateServerText(l.lastError)}
            </Text>
          )}
        </Stack>
      </Card>

      {l.source === 'research' && (
        <ResearchCompanies listId={l.id} building={l.status === 'building'} />
      )}

      {(l.source !== 'research' || l.total > 0) && (
        <>
          <Group gap="sm">
            <TextInput
              leftSection={<IconSearch size={16} />}
              placeholder={t('webProspecting.searchPeople')}
              value={q}
              onChange={(e) => setQ(e.currentTarget.value)}
              style={{ flex: 1, minWidth: 200 }}
            />
            <Select
              clearable
              placeholder={t('webProspecting.allStages')}
              value={stage}
              onChange={(v) => {
                setStage(v);
                setPage(1);
              }}
              data={STAGES.map((s) => ({
                value: s,
                label: t(`webProspecting.stage.${s}` as any),
              }))}
            />
          </Group>

          {people.error ? (
            <Alert color="danger">{(people.error as Error).message}</Alert>
          ) : people.isLoading ? (
            <Group justify="center" p="xl">
              <Loader />
            </Group>
          ) : !rows.length ? (
            <Card withBorder padding="xl" radius="md" ta="center">
              <IconUserSearch
                size={36}
                style={{ margin: '0 auto', opacity: 0.5 }}
              />
              <Text fw={600} mt="sm">
                {t('webProspecting.noPeople')}
              </Text>
              <Text size="sm" c="dimmed">
                {l.status === 'draft'
                  ? t('webProspecting.noPeopleDraft')
                  : t('webProspecting.noPeopleHelp')}
              </Text>
            </Card>
          ) : (
            <Card withBorder padding={0} radius="md">
              <Table.ScrollContainer minWidth={900}>
                <Table striped highlightOnHover verticalSpacing="xs">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('webProspecting.col.name')}</Table.Th>
                      <Table.Th>{t('webProspecting.col.company')}</Table.Th>
                      <Table.Th>{t('webProspecting.col.place')}</Table.Th>
                      <Table.Th>{t('webProspecting.col.email')}</Table.Th>
                      <Table.Th>{t('webProspecting.col.stage')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {rows.map((p) => (
                      <Table.Tr key={p.id}>
                        <Table.Td>
                          <Group gap="xs" wrap="nowrap">
                            <Text size="sm" fw={500}>
                              {p.team
                                ? t('webProspecting.research.purchaseTeam')
                                : p.name}
                            </Text>
                            {p.profileUrl && (
                              <ActionIcon
                                component="a"
                                href={p.profileUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                variant="subtle"
                                size="sm"
                                aria-label={t('webProspecting.openProfile')}
                              >
                                <IconBrandLinkedin size={14} />
                              </ActionIcon>
                            )}
                          </Group>
                          {(p.team || p.title) && (
                            <Text size="xs" c="dimmed">
                              {p.team
                                ? t('webProspecting.research.purchaseTeamHelp')
                                : p.title}
                            </Text>
                          )}
                          {p.sourceUrl && (
                            <Anchor
                              size="xs"
                              href={p.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {t('webProspecting.research.foundOn')}
                            </Anchor>
                          )}
                          {l.source === 'research' &&
                            p.stage !== 'skipped' &&
                            p.stage !== 'invalid' && (
                              <OpenerEditor person={p} listId={l.id} />
                            )}
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm">{p.company}</Text>
                          {p.companyDomain && (
                            <Text size="xs" c="dimmed">
                              {p.companyDomain}
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm">
                            {[p.city, p.country].filter(Boolean).join(', ')}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          {p.email ? (
                            <Group gap="xs" wrap="nowrap">
                              <Text size="sm">{p.email}</Text>
                              {p.emailStatus && (
                                <Badge
                                  size="xs"
                                  variant="light"
                                  color={
                                    EMAIL_COLOR[p.emailStatus] || 'neutral'
                                  }
                                >
                                  {t(
                                    `webProspecting.email.${p.emailStatus}` as any,
                                  )}
                                </Badge>
                              )}
                            </Group>
                          ) : (
                            <Text size="sm" c="dimmed">
                              —
                            </Text>
                          )}
                          {p.email && p.emailSource && (
                            <Text size="xs" c="dimmed">
                              {t(
                                `webProspecting.emailFrom.${p.emailSource}` as any,
                              )}
                            </Text>
                          )}
                          {p.companyEmail && (
                            <Text size="xs" c="dimmed">
                              {t('webProspecting.companyEmail', {
                                email: p.companyEmail,
                              })}
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td>
                          <Stack gap={4} align="flex-start">
                            <Badge
                              variant="light"
                              color={STAGE_COLOR[p.stage] || 'neutral'}
                            >
                              {t(`webProspecting.stage.${p.stage}` as any)}
                            </Badge>
                            {p.repliedAt && (
                              <Badge
                                variant="filled"
                                color="success"
                                component={p.leadId ? 'a' : undefined}
                                href={
                                  p.leadId
                                    ? `/dashboard/leads/${p.leadId}`
                                    : undefined
                                }
                                style={p.leadId ? { cursor: 'pointer' } : undefined}
                              >
                                {t('webProspecting.replied')}
                              </Badge>
                            )}
                          </Stack>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            </Card>
          )}
          {total > PAGE && (
            <Group justify="center">
              <Pagination
                total={Math.ceil(total / PAGE)}
                value={page}
                onChange={setPage}
              />
            </Group>
          )}
        </>
      )}
    </Stack>
  );
}
