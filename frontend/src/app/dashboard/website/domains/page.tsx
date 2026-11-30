'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ActionIcon, Alert, Badge, Box, Button, Card, Center, Code, CopyButton, Group, Loader, Select, Stack, Table, Text, TextInput, Title, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconCopy, IconRefresh, IconTrash } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { isSocialApprover } from '@/services/social.service';
import { LandingPagesService, SiteDomainsService, type ExtraDomain } from '@/services/site-forms.service';

/** Workstream D: more domains for the website — e.g. offer.company.com opening a landing page. */
export default function SiteDomainsPage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const approver = isSocialApprover(useAuthStore((s) => s.userProfile?.role));
  const { data, isLoading, error } = useQuery({ queryKey: ['site-domains'], queryFn: () => SiteDomainsService.list() });
  const { data: landing } = useQuery({ queryKey: ['landing-pages'], queryFn: () => LandingPagesService.list() });
  const [domain, setDomain] = useState('');
  const [pageId, setPageId] = useState<string | null>(null);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['site-domains'] });
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const add = useMutation({
    mutationFn: () => SiteDomainsService.add(domain, pageId),
    onSuccess: () => {
      setDomain('');
      setPageId(null);
      refresh();
      notifications.show({ color: 'green', message: t('webSiteForms.domains.added') });
    },
    onError,
  });
  const check = useMutation({ mutationFn: (id: string) => SiteDomainsService.check(id), onSuccess: refresh, onError });
  const setPage = useMutation({ mutationFn: (v: { id: string; pageId: string | null }) => SiteDomainsService.setPage(v.id, v.pageId), onSuccess: refresh, onError });
  const remove = useMutation({ mutationFn: (id: string) => SiteDomainsService.remove(id), onSuccess: refresh, onError });
  const pageOptions = [
    { value: '', label: t('webSiteForms.domains.homePage') },
    ...(landing?.pages ?? []).map((p) => ({ value: p.id, label: `${p.title} (${p.path})` })),
  ];
  const statusBadge = (d: ExtraDomain) => (
    <Badge color={d.status === 'live' ? 'green' : d.status === 'certificate' ? 'blue' : 'yellow'} variant="light">
      {d.status === 'live' ? t('webSiteDomain.stLive') : d.status === 'certificate' ? t('webSiteDomain.stCertificate') : t('webSiteDomain.stWaiting')}
    </Badge>
  );
  const copy = (value: string) => (
    <CopyButton value={value}>
      {({ copied, copy: doCopy }) => (
        <Tooltip label={copied ? t('webSiteDomain.copied') : t('webSiteDomain.copy')}>
          <ActionIcon size="sm" variant="subtle" onClick={doCopy} aria-label={t('webSiteDomain.copy')}>
            <IconCopy size={12} />
          </ActionIcon>
        </Tooltip>
      )}
    </CopyButton>
  );

  return (
    <Box maw={1000}>
      <Button component={Link} href="/dashboard/website/landing" variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />} mb="xs">
        {t('webSiteForms.landing.title')}
      </Button>
      <Title order={2}>{t('webSiteForms.domains.title')}</Title>
      <Text c="dimmed" mb="md" maw={720}>
        {t('webSiteForms.domains.subtitle')}
      </Text>

      {isLoading ? (
        <Center h={200}>
          <Loader />
        </Center>
      ) : error ? (
        <Alert color="red">{(error as Error).message}</Alert>
      ) : data ? (
        <Stack>
          <Card withBorder radius="md" p="md">
            <Group justify="space-between">
              <div>
                <Text fw={600}>{t('webSiteForms.domains.main')}</Text>
                <Text size="sm" c="dimmed">
                  {data.main.domain ?? t('webSiteForms.domains.noMain')}
                </Text>
              </div>
              <Button component={Link} href="/dashboard/website" variant="subtle" size="xs">
                {t('webSiteForms.domains.manageMain')}
              </Button>
            </Group>
          </Card>

          {approver ? (
            <Card withBorder radius="md" p="md">
              <Group align="flex-end" gap="xs" wrap="wrap">
                <TextInput
                  label={t('webSiteForms.domains.add')}
                  placeholder="offer.yourcompany.com"
                  value={domain}
                  onChange={(e) => setDomain(e.currentTarget.value)}
                  style={{ flex: '1 1 240px' }}
                />
                <Select label={t('webSiteForms.domains.opens')} data={pageOptions} value={pageId ?? ''} onChange={(v) => setPageId(v || null)} style={{ flex: '1 1 220px' }} />
                <Button disabled={!domain.trim() || data.extra.length >= data.max} loading={add.isPending} onClick={() => add.mutate()}>
                  {t('webSiteDomain.use')}
                </Button>
              </Group>
              <Text size="xs" c="dimmed" mt="xs">
                {t('webSiteForms.domains.limit', { n: data.max })}
              </Text>
            </Card>
          ) : (
            <Alert color="blue">{t('webSiteDomain.ownerOnly')}</Alert>
          )}
          {!data.certificatesOn && <Alert color="yellow">{t('webSiteDomain.certsOff')}</Alert>}

          {!data.extra.length ? (
            <Card withBorder radius="md" p="xl">
              <Text c="dimmed" ta="center">
                {t('webSiteForms.domains.empty')}
              </Text>
            </Card>
          ) : (
            data.extra.map((d) => (
              <Card key={d.id} withBorder radius="md" p="md">
                <Group justify="space-between" wrap="wrap" mb="xs">
                  <Group gap="xs">
                    <Text fw={600}>{d.domain}</Text>
                    {statusBadge(d)}
                  </Group>
                  <Group gap="xs">
                    <Button size="xs" variant="default" leftSection={<IconRefresh size={14} />} loading={check.isPending && check.variables === d.id} onClick={() => check.mutate(d.id)}>
                      {t('webSiteDomain.checkNow')}
                    </Button>
                    {approver && (
                      <ActionIcon
                        variant="subtle"
                        color="red"
                        aria-label={t('webSiteDomain.remove')}
                        onClick={async () => {
                          if (await askConfirm(t('webSiteDomain.removeConfirm', { domain: d.domain }), { danger: true })) remove.mutate(d.id);
                        }}
                      >
                        <IconTrash size={16} />
                      </ActionIcon>
                    )}
                  </Group>
                </Group>
                {d.problem && d.status !== 'live' && (
                  <Text size="sm" c="dimmed" mb="xs">
                    {d.problem}
                  </Text>
                )}
                <Select
                  label={t('webSiteForms.domains.opens')}
                  data={pageOptions}
                  value={d.page?.id ?? ''}
                  disabled={!approver}
                  onChange={(v) => setPage.mutate({ id: d.id, pageId: v || null })}
                  maw={420}
                  mb="sm"
                />
                {d.status !== 'live' && (
                  <>
                    <Text size="sm" fw={600} mb={4}>
                      {t('webSiteDomain.stepsTitle')}
                    </Text>
                    <Table.ScrollContainer minWidth={520}>
                      <Table withTableBorder>
                        <Table.Thead>
                          <Table.Tr>
                            <Table.Th>{t('webSiteDomain.type')}</Table.Th>
                            <Table.Th>{t('webSiteDomain.host')}</Table.Th>
                            <Table.Th>{t('webSiteDomain.value')}</Table.Th>
                          </Table.Tr>
                        </Table.Thead>
                        <Table.Tbody>
                          {d.dns.apex ? (
                            <>
                              <Table.Tr>
                                <Table.Td>A</Table.Td>
                                <Table.Td>@</Table.Td>
                                <Table.Td>{d.dns.a.values.join(', ') || t('webSiteDomain.noIp')}</Table.Td>
                              </Table.Tr>
                              <Table.Tr>
                                <Table.Td>TXT</Table.Td>
                                <Table.Td>{d.dns.txt.host}</Table.Td>
                                <Table.Td>
                                  <Group gap={4} wrap="nowrap">
                                    <Code>{d.dns.txt.value}</Code>
                                    {copy(d.dns.txt.value)}
                                  </Group>
                                </Table.Td>
                              </Table.Tr>
                            </>
                          ) : (
                            <Table.Tr>
                              <Table.Td>CNAME</Table.Td>
                              <Table.Td>{d.dns.host}</Table.Td>
                              <Table.Td>
                                <Group gap={4} wrap="nowrap">
                                  <Code>{d.dns.cname.value ?? '—'}</Code>
                                  {d.dns.cname.value && copy(d.dns.cname.value)}
                                </Group>
                              </Table.Td>
                            </Table.Tr>
                          )}
                        </Table.Tbody>
                      </Table>
                    </Table.ScrollContainer>
                    <Text size="xs" c="dimmed" mt="xs">
                      {t('webSiteDomain.cloudflare')} {t('webSiteDomain.timing')}
                    </Text>
                  </>
                )}
                {d.checkedAt && (
                  <Text size="xs" c="dimmed" mt="xs">
                    {t('webSiteDomain.checkedAt', { time: dayjs(d.checkedAt).format('D MMM, HH:mm') })}
                  </Text>
                )}
              </Card>
            ))
          )}
        </Stack>
      ) : null}
    </Box>
  );
}
