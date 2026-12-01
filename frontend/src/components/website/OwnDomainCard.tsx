'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, CopyButton, Group, Radio, Stack, Table, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconCopy, IconExternalLink, IconRefresh, IconWorldWww } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { SitesService, type SiteDomain, type SiteDomainStatus } from '@/services/sites.service';
import { BlogPathSteps } from './BlogPathSteps';

const STATUS: Record<SiteDomainStatus, { color: string; key: 'webSiteDomain.stWaiting' | 'webSiteDomain.stCertificate' | 'webSiteDomain.stLive' }> = {
  waiting_dns: { color: 'yellow', key: 'webSiteDomain.stWaiting' },
  certificate: { color: 'blue', key: 'webSiteDomain.stCertificate' },
  live: { color: 'green', key: 'webSiteDomain.stLive' },
};

function Copy({ value }: { value: string }) {
  const { t } = useT();
  return (
    <CopyButton value={value}>
      {({ copied, copy }) => (
        <Button size="compact-xs" variant="subtle" leftSection={copied ? <IconCheck size={12} /> : <IconCopy size={12} />} onClick={copy}>
          {copied ? t('webSiteDomain.copied') : t('webSiteDomain.copy')}
        </Button>
      )}
    </CopyButton>
  );
}

function Records({ d }: { d: SiteDomain }) {
  const { t } = useT();
  if (!d.dns || !d.domain) return null;
  const rows: { type: string; host: string; value: string; copy?: false }[] = d.dns.apex
    ? [
        ...(d.dns.a.values.length
          ? d.dns.a.values.map((ip) => ({ type: 'A', host: '@', value: ip }))
          : [{ type: 'A', host: '@', value: t('webSiteDomain.noIp'), copy: false as const }]),
        { type: 'TXT', host: d.dns.txt.host, value: d.dns.txt.value },
      ]
    : [{ type: 'CNAME', host: d.dns.host, value: d.dns.cname.value ?? '' }];
  return (
    <Stack gap={6}>
      <Text size="sm" fw={500}>
        {t('webSiteDomain.stepsTitle')}
      </Text>
      {d.dns.apex ? (
        <Text size="xs" c="dimmed">
          {t('webSiteDomain.apexHelp', { domain: d.domain })}
        </Text>
      ) : null}
      <Table withTableBorder fz="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('webSiteDomain.type')}</Table.Th>
            <Table.Th>{t('webSiteDomain.host')}</Table.Th>
            <Table.Th>{t('webSiteDomain.value')}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((r) => (
            <Table.Tr key={`${r.type}-${r.value}`}>
              <Table.Td>{r.type}</Table.Td>
              <Table.Td>
                <Group gap={4} wrap="nowrap">
                  <Text size="sm" ff="monospace">
                    {r.host}
                  </Text>
                  <Copy value={r.host} />
                </Group>
              </Table.Td>
              <Table.Td>
                <Group gap={4} wrap="nowrap">
                  <Text size="sm" ff="monospace" style={{ wordBreak: 'break-all' }}>
                    {r.value}
                  </Text>
                  {r.copy === false ? null : <Copy value={r.value} />}
                </Group>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      <Text size="xs" c="dimmed">
        {t('webSiteDomain.cloudflare')} {t('webSiteDomain.timing')}
      </Text>
    </Stack>
  );
}

/** G11.6: the website (and its blog) on the business's own domain. */
export function OwnDomainCard({ approver }: { approver: boolean }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<'host' | 'path'>('host');
  const { data: d } = useQuery({ queryKey: ['site-domain'], queryFn: () => SitesService.domain() });
  const done = (next: SiteDomain) => queryClient.setQueryData(['site-domain'], next);
  const fail = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const set = useMutation({ mutationFn: (v: string) => SitesService.setDomain(v, mode), onSuccess: done, onError: fail });
  const check = useMutation({ mutationFn: () => SitesService.checkDomain(), onSuccess: done, onError: fail });
  const remove = useMutation({
    mutationFn: () => SitesService.removeDomain(),
    onSuccess: (next) => {
      done(next);
      setInput('');
    },
    onError: fail,
  });
  if (!d) return null;
  const status = d.status ? STATUS[d.status] : null;
  const path = d.mode === 'path';
  // In path mode "waiting for DNS" is waiting for the company's server to forward /blog.
  const statusLabel = status ? (path && d.status === 'waiting_dns' ? t('webSiteDomain.pathWaiting') : t(status.key)) : null;
  const shown = path && d.blogUrl ? d.blogUrl.replace(/^https:\/\//, '') : d.domain;

  return (
    <Card withBorder radius="md" p="md" maw={760}>
      <Group gap="xs" mb={4}>
        <IconWorldWww size={18} />
        <Text fw={600}>{t('webSiteDomain.title')}</Text>
        {status ? (
          <Badge color={status.color} variant="light">
            {statusLabel}
          </Badge>
        ) : null}
      </Group>
      {!d.domain ? (
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {t('webSiteDomain.intro')}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webSiteDomain.tipExisting')}
          </Text>
          {approver ? (
            <Radio.Group value={mode} onChange={(v) => setMode(v as 'host' | 'path')}>
              <Stack gap={6}>
                <Radio value="host" label={t('webSiteDomain.modeHost')} description={t('webSiteDomain.modeHostHelp')} />
                <Radio value="path" label={t('webSiteDomain.modePath')} description={t('webSiteDomain.modePathHelp')} />
              </Stack>
            </Radio.Group>
          ) : null}
          {approver ? (
            <Group align="flex-end" wrap="nowrap">
              <TextInput
                label={mode === 'path' ? t('webSiteDomain.pathLabel') : t('webSiteDomain.label')}
                placeholder={mode === 'path' ? 'yourcompany.com' : 'blog.yourcompany.com'}
                value={input}
                maxLength={253}
                style={{ flex: 1 }}
                onChange={(e) => setInput(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && input.trim()) set.mutate(input.trim());
                }}
              />
              <Button loading={set.isPending} disabled={!input.trim()} onClick={() => set.mutate(input.trim())}>
                {t('webSiteDomain.use')}
              </Button>
            </Group>
          ) : (
            <Text size="sm">{t('webSiteDomain.ownerOnly')}</Text>
          )}
        </Stack>
      ) : (
        <Stack gap="sm">
          <Group gap="xs">
            <Text size="lg" fw={600} ff="monospace">
              {shown}
            </Text>
            {d.status === 'live' ? (
              <Button component="a" href={path && d.blogUrl ? d.blogUrl : `https://${d.domain}`} target="_blank" rel="noopener" size="compact-xs" variant="subtle" rightSection={<IconExternalLink size={12} />}>
                {t('webSiteDomain.open')}
              </Button>
            ) : null}
          </Group>
          {d.status === 'live' ? (
            <Alert color="green" variant="light">
              {path && d.blogUrl
                ? t('webSiteDomain.pathLiveHelp', { url: d.blogUrl, sitemap: `${d.blogUrl}/sitemap.xml` })
                : t('webSiteDomain.liveHelp', { domain: d.domain })}
            </Alert>
          ) : (
            <>
              {d.problem ? (
                <Alert color={d.status === 'certificate' ? 'blue' : 'yellow'} variant="light">
                  {d.problem}
                </Alert>
              ) : null}
              {!d.certificatesOn && !path ? (
                <Text size="xs" c="dimmed">
                  {t('webSiteDomain.certsOff')}
                </Text>
              ) : null}
              {path && d.forwardTo && d.blogUrl ? (
                <BlogPathSteps domain={d.domain} forwardTo={d.forwardTo} blogUrl={d.blogUrl} />
              ) : (
                <Records d={d} />
              )}
            </>
          )}
          {!d.published ? (
            <Alert color="gray" variant="light">
              {t('webSiteDomain.publishFirst')}
            </Alert>
          ) : null}
          <Group justify="space-between">
            <Text size="xs" c="dimmed">
              {d.checkedAt ? t('webSiteDomain.checkedAt', { time: dayjs(d.checkedAt).format('D MMM, HH:mm') }) : ''}
            </Text>
            <Group gap="xs">
              <Button size="xs" variant="default" leftSection={<IconRefresh size={14} />} loading={check.isPending} onClick={() => check.mutate()}>
                {t('webSiteDomain.checkNow')}
              </Button>
              {approver ? (
                <Button
                  size="xs"
                  variant="subtle"
                  color="red"
                  loading={remove.isPending}
                  onClick={async () => {
                    if (await askConfirm(t('webSiteDomain.removeConfirm', { domain: shown ?? '' }), { danger: true })) remove.mutate();
                  }}
                >
                  {t('webSiteDomain.remove')}
                </Button>
              ) : null}
            </Group>
          </Group>
        </Stack>
      )}
    </Card>
  );
}
