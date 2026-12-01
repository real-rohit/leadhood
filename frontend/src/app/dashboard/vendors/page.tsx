'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Drawer,
  Group,
  Loader,
  Menu,
  Modal,
  Paper,
  Stack,
  Tabs,
  Text,
  Title,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  IconBuildingStore,
  IconCheck,
  IconChevronDown,
  IconCopy,
  IconDots,
  IconDownload,
  IconPhotoSearch,
  IconPlus,
  IconRefresh,
  IconRobot,
  IconSend,
  IconSettings,
  IconWorldDownload,
  IconX,
} from '@tabler/icons-react';
import { VendorsService, type VendorBulkAction, type VendorListItem, type VendorOutreachFilter, type VendorStats } from '@/services/vendors.service';
import { usePermissions } from '@/hooks/usePermissions';
import { useT } from '@/i18n/app';
import { VendorStatsHeader, type VendorStatKey } from '@/components/vendors/VendorStatsHeader';
import { VendorCategoryChips, VendorFilters } from '@/components/vendors/VendorFilters';
import { VendorRow } from '@/components/vendors/VendorRow';
import { VendorReviewCard } from '@/components/vendors/VendorReviewCard';
import { VendorDetailView } from '@/components/vendors/VendorDetailView';
import { PhotoSearchModal } from '@/components/vendors/PhotoSearchModal';
import { OutreachWizardModal } from '@/components/vendors/OutreachWizardModal';
import { OutreachCampaigns } from '@/components/vendors/OutreachCampaigns';
import { AddVendorModal, DuplicatesModal, VendorSettingsModal } from '@/components/vendors/VendorModals';
import { errText, isVendorAdmin, isVendorManager, skipReasonLabel } from '@/components/vendors/vendor-format';
import {
  EMPTY_VENDOR_STATE,
  listFilters,
  queryFromState,
  stateFromQuery,
  type VendorPageState,
  type VendorPageTab,
} from '@/components/vendors/vendor-url';

const BULK_CHUNK = 200;
const PAGE_SIZE = 25;

export default function VendorsPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { userRole, isSuperAdmin } = usePermissions();
  const canManage = isVendorManager(userRole, isSuperAdmin);
  const canAdmin = isVendorAdmin(userRole, isSuperAdmin);

  // Filters live in the URL (?tab=&q=&product=…); the Enquiries board links here with ?product=.
  const [state, setState] = useState<VendorPageState>(() => stateFromQuery(new URLSearchParams(searchParams.toString())));
  const [debouncedSearch] = useDebouncedValue(state.search, 400);
  const lastWritten = useRef<string>(queryFromState(state));
  useEffect(() => {
    const qs = queryFromState({ ...state, search: debouncedSearch });
    if (qs === lastWritten.current) return;
    lastWritten.current = qs;
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [state, debouncedSearch, pathname, router]);
  // A link to this page with other params (e.g. a new ?product=) while it is open.
  const urlQs = searchParams.toString();
  useEffect(() => {
    const incoming = queryFromState(stateFromQuery(new URLSearchParams(urlQs)));
    if (incoming === lastWritten.current) return;
    lastWritten.current = incoming;
    setState(stateFromQuery(new URLSearchParams(urlQs)));
  }, [urlQs]);

  const patch = useCallback((p: Partial<VendorPageState>) => setState((s) => ({ ...s, ...p })), []);
  const setTab = (tab: VendorPageTab) => {
    patch({ tab });
    setSelected(new Set());
  };

  const [openVendor, setOpenVendor] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [photoSearch, setPhotoSearch] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [outreach, setOutreach] = useState<{ ids: string[] } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dupesOpen, setDupesOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [confirmBulk, setConfirmBulk] = useState<VendorBulkAction | null>(null);

  const filters = useMemo(() => listFilters(state, debouncedSearch), [state, debouncedSearch]);
  // A new filter, search or sort shows other rows: drop the selection so bulk actions never hit hidden vendors.
  useEffect(() => {
    setSelected(new Set());
  }, [filters]);
  const isListTab = state.tab !== 'campaigns';

  const list = useInfiniteQuery({
    queryKey: ['vendors', 'list', filters],
    queryFn: ({ pageParam }) =>
      VendorsService.list({ ...filters, cursor: pageParam ?? undefined, limit: PAGE_SIZE, withTotal: pageParam == null ? true : undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: isListTab,
  });
  const items: VendorListItem[] = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const total = list.data?.pages[0]?.total ?? null;

  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || !isListTab) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasNextPage && !isFetchingNextPage) fetchNextPage();
      },
      { rootMargin: '600px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isListTab, hasNextPage, isFetchingNextPage, fetchNextPage, items.length]);

  // Tab counts come from the whole-org stats (same cache as the header).
  const { data: stats } = useQuery<VendorStats>({ queryKey: ['vendors', 'stats'], queryFn: () => VendorsService.stats(), staleTime: 30_000 });

  const onStatPick = (key: VendorStatKey) => {
    if (key === 'needsReview') setTab('review');
    else if (key === 'suggestedRemove') setTab('suggested_remove');
    else if (key === 'openOutreach') setTab('campaigns');
    else if (key === 'withPhotos') patch({ tab: 'all', hasPhotos: true });
    else setState({ ...EMPTY_VENDOR_STATE });
  };

  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const allSelected = items.length > 0 && items.every((v) => selected.has(v.id));
  const ids = [...selected];

  // The server takes at most BULK_CHUNK ids per call: send them in order, one call at a time.
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const bulk = useMutation({
    mutationFn: async (action: VendorBulkAction) => {
      const all = [...ids];
      const opts = action === 'not_vendor' ? { clearLeadCustomerType: true } : {};
      let updated = 0;
      const skipped: Array<{ vendorId: string; reason: string }> = [];
      setBulkProgress({ done: 0, total: all.length });
      try {
        for (let i = 0; i < all.length; i += BULK_CHUNK) {
          const chunk = all.slice(i, i + BULK_CHUNK);
          try {
            const r = await VendorsService.bulk(action, chunk, opts);
            updated += r.updated;
            skipped.push(...r.skipped);
          } catch (err) {
            // Say how far it got: the earlier chunks are already saved.
            throw Object.assign(new Error(errText(err, t)), { partial: { updated, done: i, total: all.length } });
          }
          setBulkProgress({ done: Math.min(i + chunk.length, all.length), total: all.length });
        }
      } finally {
        setBulkProgress(null);
      }
      return { updated, skipped };
    },
    onSuccess: (r) => {
      setConfirmBulk(null);
      setSelected(new Set());
      const reasons = r.skipped.length ? ` · ${t('webMore.vendors.skippedN', { n: r.skipped.length })}: ${[...new Set(r.skipped.map((s) => skipReasonLabel(s.reason, t)))].join(', ')}` : '';
      notifications.show({ color: 'success', title: t('app.saved'), message: `${t('webMore.vendors.bulkDone', { n: r.updated })}${reasons}` });
      qc.invalidateQueries({ queryKey: ['vendors'] });
      qc.invalidateQueries({ queryKey: ['vendor'] });
    },
    onError: (err) => {
      const partial = (err as { partial?: { updated: number; done: number; total: number } }).partial;
      notifications.show({
        color: 'danger',
        title: t('app.notSaved'),
        message: partial && partial.done > 0
          ? `${t('webMore.vendors.bulkPartial', { done: partial.done, total: partial.total, n: partial.updated })} · ${errText(err, t)}`
          : errText(err, t),
      });
      if (partial && partial.done > 0) {
        qc.invalidateQueries({ queryKey: ['vendors'] });
        qc.invalidateQueries({ queryKey: ['vendor'] });
      }
    },
  });
  const exportCsv = useMutation({
    mutationFn: (only?: string[]) => VendorsService.exportCsv(filters, only),
    onError: (err) => notifications.show({ color: 'danger', title: t('webMore.vendors.exportFailed'), message: errText(err, t) }),
  });

  const outreachFilter: VendorOutreachFilter = {
    search: filters.search,
    product: filters.product,
    category: filters.category,
    city: filters.city,
    kind: filters.kind,
    hasCatalogue: filters.hasCatalogue,
    hasPhotos: filters.hasPhotos,
    noChat: filters.noChat,
    source: filters.source,
  };

  const tabLabel = (key: 'review' | 'suggested_remove' | 'campaigns') => {
    const n = key === 'review' ? stats?.needsReview : key === 'suggested_remove' ? stats?.suggestedRemove : stats?.openOutreach;
    return n ? (
      <Badge size="xs" variant="light" color={key === 'suggested_remove' ? 'warning' : key === 'review' ? 'caution' : 'primary'} ml={6}>
        {n}
      </Badge>
    ) : null;
  };

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-end" wrap="wrap">
        <div>
          <Title order={2}>{t('webMore.vendors.title')}</Title>
          {/* Long intro: at most three lines, full text on hover. */}
          <Text c="dimmed" size="sm" lineClamp={3} title={t('webMore.vendors.subtitle')}>
            {t('webMore.vendors.subtitle')}
          </Text>
        </div>
        <Group gap="xs">
          <Button variant="light" component={Link} href="/dashboard/vendors/products" leftSection={<IconBuildingStore size={16} />}>
            {t('webMore.vendors.productsPageTitle')}
          </Button>
          <Button variant="light" leftSection={<IconPhotoSearch size={16} />} onClick={() => setPhotoSearch(true)}>
            {t('webMore.vendors.photoSearch')}
          </Button>
          <Button variant="light" leftSection={<IconPlus size={16} />} onClick={() => setAddOpen(true)}>
            {t('webMore.vendors.addVendor')}
          </Button>
          {canManage && (
            <Button leftSection={<IconSend size={16} />} onClick={() => setOutreach({ ids: [] })}>
              {t('webMore.vendors.outreachCampaign')}
            </Button>
          )}
          <Menu position="bottom-end" withinPortal>
            <Menu.Target>
              <Button variant="default" px="xs" aria-label={t('webMore.vendors.more')}>
                <IconDots size={16} />
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item leftSection={<IconDownload size={14} />} onClick={() => exportCsv.mutate(undefined)}>
                {t('webMore.vendors.exportCsv')}
              </Menu.Item>
              <Menu.Item leftSection={<IconCopy size={14} />} onClick={() => setDupesOpen(true)}>
                {t('webMore.vendors.duplicatesTitle')}
              </Menu.Item>
              <Menu.Item leftSection={<IconWorldDownload size={14} />} onClick={() => setCaptureOpen(true)}>
                {t('webMore.vendors.capture.button')}
              </Menu.Item>
              <Menu.Item leftSection={<IconSettings size={14} />} onClick={() => setSettingsOpen(true)}>
                {t('webMore.vendors.settingsTitle')}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </Group>
      </Group>

      <VendorStatsHeader onPick={onStatPick} />

      <Tabs value={state.tab} onChange={(v) => v && setTab(v as VendorPageTab)}>
        <Tabs.List>
          <Tabs.Tab value="all">{t('webMore.vendors.tabAll')}</Tabs.Tab>
          <Tabs.Tab value="review">
            {t('webMore.vendors.tabReview')}
            {tabLabel('review')}
          </Tabs.Tab>
          <Tabs.Tab value="suggested_remove">
            {t('webMore.vendors.tabNotVendor')}
            {tabLabel('suggested_remove')}
          </Tabs.Tab>
          <Tabs.Tab value="campaigns">
            {t('webMore.vendors.tabCampaigns')}
            {tabLabel('campaigns')}
          </Tabs.Tab>
        </Tabs.List>
      </Tabs>

      {state.tab === 'campaigns' ? (
        <OutreachCampaigns canManage={canManage} onNew={() => setOutreach({ ids: [] })} />
      ) : (
        <>
          {state.tab === 'suggested_remove' && (
            <Text size="sm" c="dimmed">
              {t('webMore.vendors.notVendorTabHelp')}
            </Text>
          )}
          {state.tab === 'review' && (
            <Text size="sm" c="dimmed">
              {t('webMore.vendors.reviewTabHelp')}
            </Text>
          )}
          <VendorCategoryChips value={state.category} onChange={(category) => patch({ category })} />
          <VendorFilters state={state} onChange={patch} />

          <Group justify="space-between" wrap="wrap">
            <Group gap="sm">
              <Checkbox
                checked={allSelected}
                indeterminate={!allSelected && selected.size > 0}
                onChange={(e) => setSelected(e.currentTarget.checked ? new Set(items.map((v) => v.id)) : new Set())}
                label={t('webMore.vendors.selectLoaded')}
                disabled={!items.length}
              />
              <Text size="sm" c="dimmed">
                {total != null ? t('webMore.vendors.countOf', { shown: items.length, total }) : t('webMore.vendors.countShown', { n: items.length })}
              </Text>
              {list.isFetching && !list.isFetchingNextPage && <Loader size="xs" />}
            </Group>
          </Group>

          {selected.size > 0 && (
            <Paper withBorder p="xs" radius="md" style={{ position: 'sticky', top: 8, zIndex: 5, background: 'var(--color-bg-card)' }}>
              <Group gap="xs" wrap="wrap">
                <Text size="sm" fw={600}>
                  {t('webMore.vendors.selectedN', { n: selected.size })}
                </Text>
                {bulkProgress && (
                  <Text size="sm" c="dimmed">
                    {t('webMore.vendors.bulkProgress', { done: bulkProgress.done, total: bulkProgress.total })}
                  </Text>
                )}
                <Button size="xs" variant="light" color="success" leftSection={<IconCheck size={14} />} loading={bulk.isPending && bulk.variables === 'verify'} onClick={() => bulk.mutate('verify')}>
                  {t('webMore.vendors.bulkVerify')}
                </Button>
                {canManage && (
                  <>
                    <Button size="xs" variant="light" color="danger" leftSection={<IconX size={14} />} onClick={() => setConfirmBulk('not_vendor')}>
                      {state.tab === 'suggested_remove' ? t('webMore.vendors.acceptNotVendor') : t('webMore.vendors.notAVendor')}
                    </Button>
                    {state.tab !== 'all' && (
                      <Button size="xs" variant="light" color="success" loading={bulk.isPending && bulk.variables === 'keep'} onClick={() => bulk.mutate('keep')}>
                        {t('webMore.vendors.keepVendor')}
                      </Button>
                    )}
                    <Button size="xs" variant="light" leftSection={<IconSend size={14} />} onClick={() => setOutreach({ ids })}>
                      {t('webMore.vendors.startOutreach')}
                    </Button>
                  </>
                )}
                <Button size="xs" variant="light" leftSection={<IconDownload size={14} />} loading={exportCsv.isPending} onClick={() => exportCsv.mutate(ids)}>
                  {t('webMore.vendors.exportCsv')}
                </Button>
                <Menu withinPortal>
                  <Menu.Target>
                    <Button size="xs" variant="default" rightSection={<IconChevronDown size={12} />} loading={bulk.isPending}>
                      {t('webMore.vendors.more')}
                    </Button>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Item leftSection={<IconRobot size={14} />} onClick={() => bulk.mutate('recheck')}>
                      {t('webMore.vendors.bulkRecheck')}
                    </Menu.Item>
                    <Menu.Item leftSection={<IconRefresh size={14} />} onClick={() => bulk.mutate('reprofile')}>
                      {t('webMore.vendors.reprofile')}
                    </Menu.Item>
                    <Menu.Item onClick={() => bulk.mutate('unverify')}>{t('webMore.vendors.bulkUnverify')}</Menu.Item>
                  </Menu.Dropdown>
                </Menu>
                <Button size="xs" variant="subtle" color="neutral" onClick={() => setSelected(new Set())}>
                  {t('webMore.vendors.clearSelection')}
                </Button>
              </Group>
            </Paper>
          )}

          {list.isLoading ? (
            <Group justify="center" py="xl">
              <Loader />
            </Group>
          ) : list.isError ? (
            <Text c="danger">{t('webMore.vendors.loadFailed', { reason: errText(list.error, t) })}</Text>
          ) : items.length === 0 ? (
            <Card withBorder>
              <Text c="dimmed" size="sm">
                {state.tab === 'all' ? t('webMore.vendors.emptyFiltered') : t('webMore.vendors.reviewEmpty')}
              </Text>
            </Card>
          ) : (
            <Stack gap="xs">
              {items.map((v) =>
                state.tab === 'all' ? (
                  <VendorRow key={v.id} vendor={v} selected={selected.has(v.id)} onSelect={(on) => toggle(v.id, on)} onOpen={() => setOpenVendor(v.id)} />
                ) : (
                  <VendorReviewCard
                    key={v.id}
                    vendor={v}
                    selected={selected.has(v.id)}
                    onSelect={(on) => toggle(v.id, on)}
                    onOpen={() => setOpenVendor(v.id)}
                    canDecide={canManage}
                  />
                ),
              )}
            </Stack>
          )}
          <div ref={loadMoreRef} />
          {isFetchingNextPage && (
            <Group justify="center">
              <Loader size="sm" />
            </Group>
          )}
        </>
      )}

      <Drawer opened={!!openVendor} onClose={() => setOpenVendor(null)} position="right" size="xl" title={t('webMore.vendors.vendor')}>
        {openVendor && <VendorDetailView key={openVendor} vendorId={openVendor} inDrawer onOpenVendor={setOpenVendor} />}
      </Drawer>
      <PhotoSearchModal
        opened={photoSearch}
        onClose={() => setPhotoSearch(false)}
        onOpenVendor={(id) => {
          setPhotoSearch(false);
          setOpenVendor(id);
        }}
      />
      <AddVendorModal opened={addOpen} onClose={() => setAddOpen(false)} onAdded={setOpenVendor} />
      <OutreachWizardModal
        opened={!!outreach}
        onClose={() => setOutreach(null)}
        vendorIds={outreach?.ids ?? []}
        initialFilter={outreachFilter}
        onCreated={() => {
          setSelected(new Set());
          setTab('campaigns');
        }}
      />
      <VendorSettingsModal opened={settingsOpen} onClose={() => setSettingsOpen(false)} canEdit={canAdmin} />
      <DuplicatesModal
        opened={dupesOpen}
        onClose={() => setDupesOpen(false)}
        onOpenVendor={(id) => {
          setDupesOpen(false);
          setOpenVendor(id);
        }}
      />
      <Modal opened={confirmBulk === 'not_vendor'} onClose={() => setConfirmBulk(null)} title={t('webMore.vendors.removeQ')} size="sm">
        <Stack gap="sm">
          <Text size="sm">{t('webMore.vendors.bulkNotVendorWarn', { n: selected.size })}</Text>
          <Group justify="flex-end">
            <Button variant="default" size="xs" onClick={() => setConfirmBulk(null)}>
              {t('app.cancel')}
            </Button>
            <Button color="danger" size="xs" loading={bulk.isPending} onClick={() => bulk.mutate('not_vendor')}>
              {t('webMore.vendors.notAVendor')}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Modal opened={captureOpen} onClose={() => setCaptureOpen(false)} title={t('webMore.vendors.capture.title')} size="lg">
        <Stack gap="sm">
          <Text size="sm">{t('webMore.vendors.capture.intro')}</Text>
          <Stack gap={6} component="ol" style={{ paddingLeft: 18, margin: 0 }}>
            {(['step1', 'step2', 'step3', 'step4'] as const).map((k) => (
              <Text key={k} size="sm" component="li">
                {t(`webMore.vendors.capture.${k}`)}
              </Text>
            ))}
          </Stack>
          <Text size="sm" c="dimmed">
            {t('webMore.vendors.capture.after')}
          </Text>
          <Group>
            <Button component="a" href="/downloads/ventaiq-capture.zip" download leftSection={<IconDownload size={16} />}>
              {t('webMore.vendors.capture.download')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
