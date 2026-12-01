'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Alert, Badge, Box, Button, Card, Center, Group, Loader, Pagination, Select, SimpleGrid, Stack, Table, Tabs, Text, Title } from '@mantine/core';
import { IconArrowLeft } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { SiteFormsService } from '@/services/site-forms.service';

const PAGE_SIZE = 50;

/** Workstream D: what visitors sent through the website forms, and how each form / page converts. */
export default function SubmissionsPage() {
  const { t } = useT();
  const [days, setDays] = useState('30');
  const [formId, setFormId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const subs = useQuery({
    queryKey: ['site-submissions', days, formId, page],
    queryFn: () => SiteFormsService.submissions({ days: Number(days), formId: formId ?? undefined, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
  });
  // Conversion numbers are for the owner, admins and managers; agents see their own submissions.
  const conv = useQuery({
    queryKey: ['site-conversion', days],
    queryFn: () => SiteFormsService.conversion(Number(days)),
    enabled: Boolean(subs.data?.seeAll),
    retry: false,
  });

  return (
    <Box maw={1200}>
      <Button component={Link} href="/dashboard/website/forms" variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />} mb="xs">
        {t('webSiteForms.title')}
      </Button>
      <Group justify="space-between" align="flex-end" mb="md" wrap="wrap">
        <div style={{ maxWidth: 720 }}>
          <Title order={2}>{t('webSiteForms.subs.title')}</Title>
          <Text c="dimmed">{subs.data && !subs.data.seeAll ? t('webSiteForms.subs.agentSubtitle') : t('webSiteForms.subs.subtitle')}</Text>
        </div>
        <Group gap="xs">
          <Select
            w={200}
            clearable
            placeholder={t('webSiteForms.subs.allForms')}
            data={(conv.data?.forms ?? []).map((f) => ({ value: f.formId, label: f.name }))}
            value={formId}
            onChange={(v) => {
              setFormId(v);
              setPage(1);
            }}
            aria-label={t('webSiteForms.subs.allForms')}
          />
          <Select
            w={150}
            allowDeselect={false}
            data={['7', '30', '90', '365'].map((d) => ({ value: d, label: t('webSiteForms.subs.lastDays', { n: d }) }))}
            value={days}
            onChange={(v) => {
              setDays(v || '30');
              setPage(1);
            }}
            aria-label={t('webSiteForms.subs.period')}
          />
        </Group>
      </Group>

      {conv.data && (
        <SimpleGrid cols={{ base: 1, sm: 3 }} mb="md">
          <Card withBorder radius="md">
            <Text size="sm" c="dimmed">
              {t('webSiteForms.colViews')}
            </Text>
            <Text fz={28} fw={700}>
              {conv.data.totals.views}
            </Text>
          </Card>
          <Card withBorder radius="md">
            <Text size="sm" c="dimmed">
              {t('webSiteForms.colSubmissions')}
            </Text>
            <Text fz={28} fw={700}>
              {conv.data.totals.submissions}
            </Text>
          </Card>
          <Card withBorder radius="md">
            <Text size="sm" c="dimmed">
              {t('webSiteForms.colRate')}
            </Text>
            <Text fz={28} fw={700}>
              {conv.data.totals.rate.toFixed(1)}%
            </Text>
          </Card>
        </SimpleGrid>
      )}

      <Tabs defaultValue="list" keepMounted={false}>
        <Tabs.List mb="sm">
          <Tabs.Tab value="list">{t('webSiteForms.subs.tabList')}</Tabs.Tab>
          {conv.data && <Tabs.Tab value="forms">{t('webSiteForms.subs.tabForms')}</Tabs.Tab>}
          {conv.data && <Tabs.Tab value="pages">{t('webSiteForms.subs.tabPages')}</Tabs.Tab>}
        </Tabs.List>

        <Tabs.Panel value="list">
          {subs.isLoading ? (
            <Center h={200}>
              <Loader />
            </Center>
          ) : subs.error ? (
            <Alert color="red">{(subs.error as Error).message}</Alert>
          ) : !subs.data?.rows.length ? (
            <Card withBorder radius="md" p="xl">
              <Stack align="center" gap={4}>
                <Text fw={600}>{t('webSiteForms.subs.emptyTitle')}</Text>
                <Text c="dimmed" ta="center" maw={520}>
                  {t('webSiteForms.subs.emptyHelp')}
                </Text>
              </Stack>
            </Card>
          ) : (
            <>
              <Card withBorder radius="md" p={0}>
                <Table.ScrollContainer minWidth={760}>
                  <Table verticalSpacing="sm">
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>{t('webSiteForms.subs.when')}</Table.Th>
                        <Table.Th>{t('webSiteForms.subs.lead')}</Table.Th>
                        <Table.Th>{t('webSiteForms.subs.form')}</Table.Th>
                        <Table.Th>{t('webSiteForms.subs.answers')}</Table.Th>
                        <Table.Th>{t('webSiteForms.subs.campaign')}</Table.Th>
                        <Table.Th>{t('webSiteForms.subs.replies')}</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {subs.data.rows.map((r) => (
                        <Table.Tr key={r.id}>
                          <Table.Td>
                            <Text size="sm">{dayjs(r.createdAt).format('D MMM, HH:mm')}</Text>
                            <Text size="xs" c="dimmed">
                              {r.host ? `${r.host}` : ''}
                              {r.path}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            {r.leadId ? (
                              <Link href={`/dashboard/leads/${r.leadId}`}>{r.leadName || t('webSiteForms.subs.openLead')}</Link>
                            ) : (
                              <Text size="sm" c="dimmed">
                                —
                              </Text>
                            )}
                            {r.outcome === 'existing' && (
                              <Badge ml={4} size="xs" color="gray">
                                {t('webSiteForms.subs.existing')}
                              </Badge>
                            )}
                          </Table.Td>
                          <Table.Td>{r.formName ?? t('webSiteForms.subs.deletedForm')}</Table.Td>
                          <Table.Td>
                            <Stack gap={0}>
                              {Object.entries(r.answers)
                                .slice(0, 6)
                                .map(([k, v]) => (
                                  <Text key={k} size="xs" lineClamp={2}>
                                    <b>{k}</b>: {v}
                                  </Text>
                                ))}
                            </Stack>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{[r.utm.source, r.utm.medium, r.utm.campaign].filter(Boolean).join(' / ') || '—'}</Text>
                          </Table.Td>
                          <Table.Td>
                            <Group gap={4}>
                              {Object.entries(r.replies).map(([ch, st]) => (
                                <Badge key={ch} size="xs" color={st === 'sent' ? 'green' : 'gray'} title={st}>
                                  {ch === 'whatsapp' ? t('webSiteForms.subs.wa') : t('webSiteForms.subs.email')}
                                </Badge>
                              ))}
                            </Group>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              </Card>
              {subs.data.total > PAGE_SIZE && (
                <Pagination mt="sm" total={Math.ceil(subs.data.total / PAGE_SIZE)} value={page} onChange={setPage} />
              )}
            </>
          )}
        </Tabs.Panel>

        <Tabs.Panel value="forms">
          <Card withBorder radius="md" p={0}>
            <Table.ScrollContainer minWidth={560}>
              <Table>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webSiteForms.colName')}</Table.Th>
                    <Table.Th ta="right">{t('webSiteForms.colViews')}</Table.Th>
                    <Table.Th ta="right">{t('webSiteForms.colSubmissions')}</Table.Th>
                    <Table.Th ta="right">{t('webSiteForms.colRate')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(conv.data?.forms ?? []).map((f) => (
                    <Table.Tr key={f.formId}>
                      <Table.Td>{f.name}</Table.Td>
                      <Table.Td ta="right">{f.views}</Table.Td>
                      <Table.Td ta="right">{f.submissions}</Table.Td>
                      <Table.Td ta="right">{f.rate.toFixed(1)}%</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Card>
        </Tabs.Panel>

        <Tabs.Panel value="pages">
          <Card withBorder radius="md" p={0}>
            <Table.ScrollContainer minWidth={560}>
              <Table>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webSiteForms.subs.page')}</Table.Th>
                    <Table.Th ta="right">{t('webSiteForms.colViews')}</Table.Th>
                    <Table.Th ta="right">{t('webSiteForms.colSubmissions')}</Table.Th>
                    <Table.Th ta="right">{t('webSiteForms.colRate')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(conv.data?.pages ?? []).map((p) => (
                    <Table.Tr key={p.pageId}>
                      <Table.Td>
                        <Text size="sm">{p.title}</Text>
                        <Group gap={4}>
                          <Text size="xs" c="dimmed">
                            {p.path}
                          </Text>
                          {p.kind === 'landing' && (
                            <Badge size="xs" variant="light">
                              {t('webSiteForms.landing.badge')}
                            </Badge>
                          )}
                        </Group>
                      </Table.Td>
                      <Table.Td ta="right">{p.views}</Table.Td>
                      <Table.Td ta="right">{p.submissions}</Table.Td>
                      <Table.Td ta="right">{p.rate.toFixed(1)}%</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Card>
        </Tabs.Panel>
      </Tabs>
    </Box>
  );
}
