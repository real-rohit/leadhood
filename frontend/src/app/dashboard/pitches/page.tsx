'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Center,
  CloseButton,
  Group,
  Loader,
  Menu,
  Modal,
  SegmentedControl,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconCopy, IconDots, IconExternalLink, IconPlus, IconSearch } from '@tabler/icons-react';
import {
  PITCHES_KEY,
  PITCH_CONFIG_KEY,
  PitchService,
  type PitchListItem,
  type PitchStatus,
} from '@/services/pitch.service';
import { useT } from '@/i18n/app';
import { STATUS_COLOR, copyPitchLink } from '@/components/pitch/pitch-ui';
import { PitchAiPrompts } from '@/components/pitch/PitchAiPrompts';

function NewPitchModal({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { t } = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const [mode, setMode] = useState<'site' | 'blank'>('site');
  const [siteUrl, setSiteUrl] = useState('');
  const [offer, setOffer] = useState('');
  const [contact, setContact] = useState('');
  const [clientName, setClientName] = useState('');
  const [businessType, setBusinessType] = useState('');
  const done = (p: { id: string }) => {
    qc.invalidateQueries({ queryKey: PITCHES_KEY });
    router.push(`/dashboard/pitches/${p.id}`);
  };
  const create = useMutation({
    mutationFn: () => PitchService.create({ clientName: clientName.trim(), businessType: businessType.trim() || undefined }),
    onSuccess: done,
  });
  const fromSite = useMutation({
    mutationFn: () =>
      PitchService.createFromWebsite({
        url: siteUrl.trim(),
        clientName: clientName.trim() || undefined,
        offer: offer.trim() || undefined,
        contact: contact.trim() || undefined,
      }),
    onSuccess: done,
    onError: (e: Error) => notifications.show({ message: e.message, color: 'red' }),
  });
  const site = mode === 'site';
  const ready = site ? !!siteUrl.trim() : !!clientName.trim();
  const busy = create.isPending || fromSite.isPending;
  return (
    <Modal opened={opened} onClose={busy ? () => {} : onClose} title={t('webPitch.list.new')}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready || busy) return;
          if (site) fromSite.mutate();
          else create.mutate();
        }}
      >
        <Stack>
          <SegmentedControl
            value={mode}
            onChange={(v) => setMode(v as 'site' | 'blank')}
            disabled={busy}
            data={[
              { value: 'site', label: t('webPitch.list.modeSite') },
              { value: 'blank', label: t('webPitch.list.modeBlank') },
            ]}
          />
          {site && (
            <TextInput
              label={t('webPitch.list.siteUrl')}
              placeholder={t('webPitch.list.siteUrlPlaceholder')}
              value={siteUrl}
              onChange={(e) => setSiteUrl(e.currentTarget.value)}
              disabled={busy}
              required
              data-autofocus
            />
          )}
          <TextInput
            label={site ? t('webPitch.list.siteClientName') : t('webPitch.field.clientName')}
            placeholder={t('webPitch.field.clientNamePlaceholder')}
            value={clientName}
            onChange={(e) => setClientName(e.currentTarget.value)}
            disabled={busy}
            required={!site}
            data-autofocus={!site}
          />
          {site ? (
            <>
              <TextInput
                label={t('webPitch.list.siteOffer')}
                placeholder={t('webPitch.list.siteOfferPlaceholder')}
                value={offer}
                onChange={(e) => setOffer(e.currentTarget.value)}
                disabled={busy}
              />
              <TextInput
                label={t('webPitch.list.siteContact')}
                placeholder={t('webPitch.list.siteContactPlaceholder')}
                value={contact}
                onChange={(e) => setContact(e.currentTarget.value)}
                disabled={busy}
              />
              <Text size="sm" c="dimmed">{t('webPitch.list.siteHint')}</Text>
            </>
          ) : (
            <>
              <TextInput
                label={t('webPitch.field.businessType')}
                placeholder={t('webPitch.field.businessTypePlaceholder')}
                value={businessType}
                onChange={(e) => setBusinessType(e.currentTarget.value)}
              />
              <Text size="sm" c="dimmed">{t('webPitch.list.mcpTip')}</Text>
            </>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={busy}>{t('webPitch.common.cancel')}</Button>
            <Button type="submit" loading={busy} disabled={!ready}>
              {busy && site ? t('webPitch.list.siteMaking') : site ? t('webPitch.list.siteCreate') : t('webPitch.list.create')}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function Opens({ p }: { p: PitchListItem }) {
  const { t } = useT();
  if (!p.viewCount) return <Text size="sm" c="dimmed">{t('webPitch.list.notOpened')}</Text>;
  return (
    <Stack gap={0}>
      <Text size="sm" fw={600}>{t('webPitch.list.opens', { n: p.viewCount })}</Text>
      {p.lastViewedAt && (
        <Text size="xs" c="dimmed">{t('webPitch.list.lastOpened', { when: new Date(p.lastViewedAt).toLocaleString() })}</Text>
      )}
    </Stack>
  );
}

export default function PitchesPage() {
  const { t } = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [q] = useDebouncedValue(search.trim(), 300);
  const [status, setStatus] = useState<'all' | PitchStatus>('all');
  const [newOpen, setNewOpen] = useState(false);

  const config = useQuery({ queryKey: PITCH_CONFIG_KEY, queryFn: PitchService.config, staleTime: 5 * 60_000 });
  const enabled = config.data?.enabled === true;

  const list = useInfiniteQuery({
    queryKey: [...PITCHES_KEY, q, status],
    queryFn: ({ pageParam }) =>
      PitchService.list({ search: q || undefined, status: status === 'all' ? undefined : status, cursor: pageParam || undefined }),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
    enabled,
  });

  const duplicate = useMutation({
    mutationFn: (id: string) => PitchService.duplicate(id),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: PITCHES_KEY });
      router.push(`/dashboard/pitches/${p.id}`);
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => PitchService.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: PITCHES_KEY });
      notifications.show({ message: t('webPitch.list.deleted') });
    },
  });

  if (config.isLoading) return <Center p="xl"><Loader /></Center>;
  if (config.isSuccess && !enabled) {
    return (
      <Center p="xl">
        <Alert color="gray" maw={520}>{t('webPitch.list.off')}</Alert>
      </Center>
    );
  }

  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-start" wrap="wrap">
        <div>
          <Title order={2}>{t('webPitch.list.title')}</Title>
          <Text c="dimmed" maw={640}>{t('webPitch.list.subtitle')}</Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={() => setNewOpen(true)}>{t('webPitch.list.new')}</Button>
      </Group>

      {list.isSuccess && <PitchAiPrompts defaultOpen={items.length === 0 && !q && status === 'all'} />}

      <Group wrap="wrap">
        <TextInput
          leftSection={<IconSearch size={16} />}
          rightSection={search ? <CloseButton size="sm" onClick={() => setSearch('')} aria-label={t('webPitch.list.clearSearch')} /> : null}
          placeholder={t('webPitch.list.search')}
          aria-label={t('webPitch.list.search')}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          style={{ flex: '1 1 240px' }}
        />
        <SegmentedControl
          value={status}
          onChange={(v) => setStatus(v as typeof status)}
          data={[
            { value: 'all', label: t('webPitch.status.all') },
            { value: 'live', label: t('webPitch.status.live') },
            { value: 'draft', label: t('webPitch.status.draft') },
            { value: 'archived', label: t('webPitch.status.archived') },
          ]}
        />
      </Group>

      {list.isLoading ? (
        <Center p="xl"><Loader /></Center>
      ) : items.length === 0 ? (
        <Alert color="gray">{q || status !== 'all' ? t('webPitch.list.noMatch') : t('webPitch.list.empty')}</Alert>
      ) : (
        <Table.ScrollContainer minWidth={760}>
          <Table verticalSpacing="sm" highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webPitch.list.colPitch')}</Table.Th>
                <Table.Th>{t('webPitch.field.businessType')}</Table.Th>
                <Table.Th>{t('webPitch.list.colStatus')}</Table.Th>
                <Table.Th>{t('webPitch.list.colOpens')}</Table.Th>
                <Table.Th>{t('webPitch.list.colLink')}</Table.Th>
                <Table.Th aria-label={t('webPitch.list.colActions')} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {items.map((p) => (
                <Table.Tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => router.push(`/dashboard/pitches/${p.id}`)}>
                  <Table.Td>
                    <Text fw={600}>{p.title}</Text>
                    <Text size="sm" c="dimmed">{p.clientName} · {p.hasHtml ? t('webPitch.list.htmlPage') : t('webPitch.list.blocks', { n: p.blockCount })}</Text>
                  </Table.Td>
                  <Table.Td><Text size="sm">{p.businessType || '—'}</Text></Table.Td>
                  <Table.Td><Badge color={STATUS_COLOR[p.status]} variant="light">{t(`webPitch.status.${p.status}`)}</Badge></Table.Td>
                  <Table.Td><Opens p={p} /></Table.Td>
                  <Table.Td onClick={(e) => e.stopPropagation()}>
                    <Group gap={4} wrap="nowrap">
                      <ActionIcon variant="subtle" aria-label={t('webPitch.common.copyLink')} onClick={() => copyPitchLink(p.url, t('webPitch.common.linkCopied'))}>
                        <IconCopy size={16} />
                      </ActionIcon>
                      <ActionIcon variant="subtle" component="a" href={p.status === 'live' ? p.url : `/dashboard/pitches/${p.id}?tab=preview`} target="_blank" rel="noopener noreferrer" aria-label={t('webPitch.common.openLink')}>
                        <IconExternalLink size={16} />
                      </ActionIcon>
                    </Group>
                  </Table.Td>
                  <Table.Td onClick={(e) => e.stopPropagation()}>
                    <Menu position="bottom-end">
                      <Menu.Target>
                        <ActionIcon variant="subtle" aria-label={t('webPitch.list.colActions')}><IconDots size={16} /></ActionIcon>
                      </Menu.Target>
                      <Menu.Dropdown>
                        <Menu.Item onClick={() => router.push(`/dashboard/pitches/${p.id}`)}>{t('webPitch.list.edit')}</Menu.Item>
                        <Menu.Item onClick={() => duplicate.mutate(p.id)}>{t('webPitch.list.duplicate')}</Menu.Item>
                        <Menu.Item
                          color="red"
                          onClick={async () => {
                            if (await askConfirm(t('webPitch.list.deleteConfirm', { name: p.title }), { danger: true })) remove.mutate(p.id);
                          }}
                        >
                          {t('webPitch.list.delete')}
                        </Menu.Item>
                      </Menu.Dropdown>
                    </Menu>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}

      {list.hasNextPage && (
        <Center>
          <Button variant="default" onClick={() => list.fetchNextPage()} loading={list.isFetchingNextPage}>{t('webPitch.list.loadMore')}</Button>
        </Center>
      )}

      {newOpen && <NewPitchModal opened onClose={() => setNewOpen(false)} />}
    </Stack>
  );
}
