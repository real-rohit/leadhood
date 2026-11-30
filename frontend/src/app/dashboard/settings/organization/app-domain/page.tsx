'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  ColorInput,
  CopyButton,
  Group,
  Loader,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
  Timeline,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  IconAlertTriangle,
  IconCheck,
  IconCopy,
  IconExternalLink,
  IconPalette,
  IconRefresh,
  IconWorldWww,
} from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import {
  APP_DOMAIN_KEY,
  AppDomainService,
  type AppBrandInput,
  type AppDomain,
  type AppDomainStatus,
} from '@/services/app-domain.service';

type StatusKey = 'webAppDomain.status.waiting' | 'webAppDomain.status.certificate' | 'webAppDomain.status.live';
const STATUS: Record<AppDomainStatus, { color: string; key: StatusKey }> = {
  waiting_dns: { color: 'yellow', key: 'webAppDomain.status.waiting' },
  certificate: { color: 'blue', key: 'webAppDomain.status.certificate' },
  live: { color: 'green', key: 'webAppDomain.status.live' },
};

/** While the page is open and the domain is not live, check again every minute. */
const LIVE_CHECK_MS = 60_000;

function Copy({ value }: { value: string }) {
  const { t } = useT();
  return (
    <CopyButton value={value}>
      {({ copied, copy }) => (
        <Button size="compact-xs" variant="subtle" style={{ flexShrink: 0 }} leftSection={copied ? <IconCheck size={12} /> : <IconCopy size={12} />} onClick={copy}>
          {copied ? t('webAppDomain.copied') : t('webAppDomain.copy')}
        </Button>
      )}
    </CopyButton>
  );
}

function RecordRow({ type, host, value, copyValue = true }: { type: string; host: string; value: string; copyValue?: boolean }) {
  return (
    <Table.Tr>
      <Table.Td>{type}</Table.Td>
      <Table.Td>
        <Group gap={4} wrap="nowrap">
          <Text size="sm" ff="monospace">
            {host}
          </Text>
          <Copy value={host} />
        </Group>
      </Table.Td>
      <Table.Td>
        <Group gap={4} wrap="nowrap">
          <Text size="sm" ff="monospace" style={{ wordBreak: 'break-all' }}>
            {value}
          </Text>
          {copyValue ? <Copy value={value} /> : null}
        </Group>
      </Table.Td>
    </Table.Tr>
  );
}

/** Step-by-step DNS setup with the exact records to add. */
function DnsSteps({ d }: { d: AppDomain }) {
  const { t } = useT();
  if (!d.dns || !d.domain) return null;
  const { dns } = d;
  const pointRows = dns.apex
    ? dns.a.values.length
      ? dns.a.values.map((ip) => <RecordRow key={ip} type="A" host="@" value={ip} />)
      : [<RecordRow key="noip" type="A" host="@" value={t('webAppDomain.dns.noIp')} copyValue={false} />]
    : [<RecordRow key="cname" type="CNAME" host={dns.host} value={dns.cname.value ?? t('webAppDomain.dns.noTarget')} copyValue={Boolean(dns.cname.value)} />];
  const header = (
    <Table.Thead>
      <Table.Tr>
        <Table.Th>{t('webAppDomain.dns.type')}</Table.Th>
        <Table.Th>{t('webAppDomain.dns.host')}</Table.Th>
        <Table.Th>{t('webAppDomain.dns.value')}</Table.Th>
      </Table.Tr>
    </Table.Thead>
  );
  const reached = (s: AppDomainStatus | null) => (s === 'live' ? 4 : s === 'certificate' ? 3 : 1);
  return (
    <Timeline active={reached(d.status)} bulletSize={22} lineWidth={2}>
      <Timeline.Item title={t('webAppDomain.steps.open')}>
        <Text size="sm" c="dimmed">
          {t('webAppDomain.steps.openHelp')}
        </Text>
      </Timeline.Item>
      <Timeline.Item title={dns.apex ? t('webAppDomain.steps.pointApex') : t('webAppDomain.steps.point')}>
        {dns.apex ? (
          <Text size="xs" c="dimmed" mb={4}>
            {t('webAppDomain.steps.apexHelp', { domain: d.domain })}
          </Text>
        ) : null}
        <Table.ScrollContainer minWidth={560} type="native">
          <Table withTableBorder fz="sm" mt={4}>
            {header}
            <Table.Tbody>{pointRows}</Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <Text size="xs" c="dimmed" mt={4}>
          {t('webAppDomain.steps.cloudflare')}
        </Text>
      </Timeline.Item>
      <Timeline.Item title={t('webAppDomain.steps.txt')}>
        <Text size="xs" c="dimmed" mb={4}>
          {t('webAppDomain.steps.txtHelp')}
        </Text>
        <Table.ScrollContainer minWidth={560} type="native">
          <Table withTableBorder fz="sm">
            {header}
            <Table.Tbody>
              <RecordRow type="TXT" host={dns.txt.host} value={dns.txt.value} />
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Timeline.Item>
      <Timeline.Item title={t('webAppDomain.steps.wait')}>
        <Text size="sm" c="dimmed">
          {t('webAppDomain.steps.waitHelp')}
        </Text>
      </Timeline.Item>
    </Timeline>
  );
}

/** Name, colour, logo and favicon on the login page and app shell. */
function BrandCard({ d, canEdit }: { d: AppDomain; canEdit: boolean }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [name, setName] = useState(d.brand.name ?? '');
  const [color, setColor] = useState(d.brand.primaryColor ?? '');
  const [logo, setLogo] = useState(d.brand.logoUrl ?? '');
  const [favicon, setFavicon] = useState(d.brand.faviconUrl ?? '');
  useEffect(() => {
    setName(d.brand.name ?? '');
    setColor(d.brand.primaryColor ?? '');
    setLogo(d.brand.logoUrl ?? '');
    setFavicon(d.brand.faviconUrl ?? '');
  }, [d.brand.name, d.brand.primaryColor, d.brand.logoUrl, d.brand.faviconUrl]);
  const save = useMutation({
    mutationFn: (b: AppBrandInput) => AppDomainService.setBrand(b),
    onSuccess: (next) => {
      queryClient.setQueryData(APP_DOMAIN_KEY, next);
      queryClient.invalidateQueries({ queryKey: ['app-branding'] });
      notifications.show({ color: 'green', message: t('webAppDomain.brand.saved') });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const preview = {
    name: name.trim() || d.branding.name,
    color: /^#[0-9a-f]{6}$/i.test(color) ? color : 'var(--mantine-primary-color-filled)',
    logo: logo.trim() || d.branding.logoUrl,
  };
  const dirty =
    name !== (d.brand.name ?? '') ||
    color !== (d.brand.primaryColor ?? '') ||
    logo !== (d.brand.logoUrl ?? '') ||
    favicon !== (d.brand.faviconUrl ?? '');

  return (
    <Card withBorder radius="md" p="md" maw={760}>
      <Group gap="xs" mb={4}>
        <IconPalette size={18} />
        <Text fw={600}>{t('webAppDomain.brand.title')}</Text>
      </Group>
      <Text size="sm" c="dimmed" mb="sm">
        {t('webAppDomain.brand.intro')}
      </Text>
      <Group align="flex-start" gap="lg" wrap="wrap">
        <Stack gap="xs" style={{ flex: 1, minWidth: 260 }}>
          <TextInput
            label={t('webAppDomain.brand.name')}
            placeholder={d.branding.name}
            value={name}
            maxLength={60}
            disabled={!canEdit}
            onChange={(e) => setName(e.currentTarget.value)}
          />
          <ColorInput
            label={t('webAppDomain.brand.color')}
            placeholder={t('webAppDomain.brand.colorPlaceholder')}
            format="hex"
            value={color}
            disabled={!canEdit}
            onChange={setColor}
          />
          <TextInput
            label={t('webAppDomain.brand.logo')}
            description={t('webAppDomain.brand.logoHelp')}
            placeholder="https://"
            value={logo}
            disabled={!canEdit}
            onChange={(e) => setLogo(e.currentTarget.value)}
          />
          <TextInput
            label={t('webAppDomain.brand.favicon')}
            description={t('webAppDomain.brand.faviconHelp')}
            placeholder="https://"
            value={favicon}
            disabled={!canEdit}
            onChange={(e) => setFavicon(e.currentTarget.value)}
          />
          {canEdit ? (
            <Group>
              <Button
                loading={save.isPending}
                disabled={!dirty}
                onClick={() =>
                  save.mutate({
                    name: name.trim() || null,
                    primaryColor: color.trim() || null,
                    logoUrl: logo.trim() || null,
                    faviconUrl: favicon.trim() || null,
                  })
                }
              >
                {t('webAppDomain.brand.save')}
              </Button>
            </Group>
          ) : null}
        </Stack>
        <Card withBorder radius="md" p="md" w={260} aria-label={t('webAppDomain.brand.preview')}>
          <Text size="xs" c="dimmed" mb="xs">
            {t('webAppDomain.brand.preview')}
          </Text>
          <Stack align="center" gap={8}>
            {preview.logo ? (
              <img src={preview.logo} alt="" width={44} height={44} style={{ objectFit: 'contain', borderRadius: 12 }} />
            ) : (
              <span style={{ width: 44, height: 44, borderRadius: 12, background: preview.color, color: 'var(--color-text-on-primary)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700 }}>
                {preview.name.slice(0, 1).toUpperCase()}
              </span>
            )}
            <Text fw={600}>{preview.name}</Text>
            <Text size="xs" c="dimmed" ta="center">
              {t('webAppDomain.login.title', { name: preview.name })}
            </Text>
            <Button size="xs" fullWidth style={{ background: preview.color }}>
              {t('webAppDomain.brand.previewButton')}
            </Button>
          </Stack>
        </Card>
      </Group>
    </Card>
  );
}

/** Settings → App domain: open Leadhood on the business's own domain, like app.yourcompany.com. */
export default function AppDomainPage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const role = useAuthStore((s) => s.userProfile?.role);
  const isSuperAdmin = useAuthStore((s) => Boolean(s.userProfile?.isSuperAdmin));
  const canEdit = isSuperAdmin || role === 'owner' || role === 'admin';
  const [input, setInput] = useState('');

  const q = useQuery({ queryKey: APP_DOMAIN_KEY, queryFn: () => AppDomainService.get(), retry: 1 });
  const d = q.data;
  const done = (next: AppDomain) => {
    queryClient.setQueryData(APP_DOMAIN_KEY, next);
    queryClient.invalidateQueries({ queryKey: ['app-branding'] });
  };
  const fail = (err: Error) => notifications.show({ color: 'red', message: err.message });
  const set = useMutation({ mutationFn: (v: string) => AppDomainService.set(v), onSuccess: done, onError: fail });
  const check = useMutation({ mutationFn: () => AppDomainService.check(), onSuccess: done, onError: fail });
  const remove = useMutation({
    mutationFn: () => AppDomainService.remove(),
    onSuccess: (next) => {
      done(next);
      setInput('');
    },
    onError: fail,
  });

  // Live check: while the page is open and the domain is on its way, check again every minute.
  const pending = Boolean(d?.domain) && d?.status !== 'live';
  const checkNow = check.mutate;
  useEffect(() => {
    if (!pending) return;
    const id = window.setInterval(() => checkNow(), LIVE_CHECK_MS);
    return () => window.clearInterval(id);
  }, [pending, checkNow]);

  const header = (
    <Stack gap={4} mb="md">
      <Title order={3}>{t('webAppDomain.page.title')}</Title>
      <Text size="sm" c="dimmed" maw={760}>
        {t('webAppDomain.page.intro')}
      </Text>
    </Stack>
  );

  if (q.isLoading) {
    return (
      <Stack maw={760}>
        {header}
        <Skeleton height={140} radius="md" />
        <Skeleton height={220} radius="md" />
      </Stack>
    );
  }

  if (q.isError || !d) {
    return (
      <Stack maw={760}>
        {header}
        <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />} title={t('webAppDomain.error.title')}>
          <Text size="sm" mb="xs">
            {(q.error as Error | null)?.message || t('webAppDomain.error.body')}
          </Text>
          <Button size="xs" variant="default" leftSection={<IconRefresh size={14} />} onClick={() => q.refetch()}>
            {t('webAppDomain.error.retry')}
          </Button>
        </Alert>
      </Stack>
    );
  }

  const status = d.status ? STATUS[d.status] : null;
  const submit = () => input.trim() && set.mutate(input.trim());

  return (
    <Stack gap="md">
      {header}
      <Card withBorder radius="md" p="md" maw={760}>
        <Group gap="xs" mb={4}>
          <IconWorldWww size={18} />
          <Text fw={600}>{t('webAppDomain.domain.title')}</Text>
          {status ? (
            <Badge color={status.color} variant="light">
              {t(status.key)}
            </Badge>
          ) : null}
        </Group>
        {!d.domain ? (
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              {t('webAppDomain.empty.body')}
            </Text>
            <Text size="xs" c="dimmed">
              {t('webAppDomain.empty.tip')}
            </Text>
            {canEdit ? (
              <Group align="flex-end" wrap="nowrap">
                <TextInput
                  label={t('webAppDomain.domain.label')}
                  placeholder="app.yourcompany.com"
                  value={input}
                  maxLength={253}
                  style={{ flex: 1 }}
                  onChange={(e) => setInput(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submit();
                  }}
                />
                <Button loading={set.isPending} disabled={!input.trim()} onClick={submit}>
                  {t('webAppDomain.domain.use')}
                </Button>
              </Group>
            ) : (
              <Text size="sm">{t('webAppDomain.ownerOnly')}</Text>
            )}
          </Stack>
        ) : (
          <Stack gap="sm">
            <Group gap="xs">
              <Text size="lg" fw={600} ff="monospace">
                {d.domain}
              </Text>
              {d.status === 'live' && d.url ? (
                <Button component="a" href={d.url} target="_blank" rel="noopener" size="compact-xs" variant="subtle" rightSection={<IconExternalLink size={12} />}>
                  {t('webAppDomain.domain.open')}
                </Button>
              ) : null}
            </Group>
            {d.status === 'live' ? (
              <Alert color="green" variant="light">
                {t('webAppDomain.domain.liveHelp', { url: d.url ?? '' })}
              </Alert>
            ) : (
              <>
                {d.problem ? (
                  <Alert color={d.status === 'certificate' ? 'blue' : 'yellow'} variant="light">
                    {d.problem}
                  </Alert>
                ) : null}
                {!d.certificatesOn ? (
                  <Text size="xs" c="dimmed">
                    {t('webAppDomain.domain.certsOff')}
                  </Text>
                ) : null}
                <DnsSteps d={d} />
              </>
            )}
            <Group justify="space-between">
              <Group gap={6}>
                {check.isPending ? <Loader size="xs" /> : null}
                <Text size="xs" c="dimmed">
                  {d.checkedAt ? t('webAppDomain.domain.checkedAt', { time: dayjs(d.checkedAt).format('D MMM, HH:mm') }) : ''}
                  {pending ? ` · ${t('webAppDomain.domain.autoCheck')}` : ''}
                </Text>
              </Group>
              <Group gap="xs">
                <Button size="xs" variant="default" leftSection={<IconRefresh size={14} />} loading={check.isPending} onClick={() => check.mutate()}>
                  {t('webAppDomain.domain.checkNow')}
                </Button>
                {canEdit ? (
                  <Button
                    size="xs"
                    variant="subtle"
                    color="red"
                    loading={remove.isPending}
                    onClick={async () => {
                      if (await askConfirm(t('webAppDomain.domain.removeConfirm', { domain: d.domain ?? '' }), { danger: true })) remove.mutate();
                    }}
                  >
                    {t('webAppDomain.domain.remove')}
                  </Button>
                ) : null}
              </Group>
            </Group>
          </Stack>
        )}
      </Card>
      {d.domain ? <BrandCard d={d} canEdit={canEdit} /> : null}
    </Stack>
  );
}
